// 定档流程（看图题和其他开放题共用）：谁先评、什么时候要第二意见、两家不一致怎么办。
//
//   首评        Claude；它连不上就由 OpenAI 的备用型号顶上，并记下原因
//   1–4 档      首评过了本地核对就定分，不再花第二次钱
//   5–6 档      另一家独立再评一次；一致就定分，不一致再请 OpenAI 的复核型号看着原题和两边依据裁定
//   0 档        内容 0 分会让整题归零：先要用户回听确认文字，再要另一家也判 0，才算数
//
// 裁定时不取平均、不自动取低的那个：取低等于把“拿不准”变成扣分。
//
// 只用 gpt-6.3-astra 时（SCORING_MODE=astra）没有另一家：5–6 档不复核（同一个模型再问一遍多半还是同一个答案，白花一份钱），
// 0 档仍要用户确认，再让它只看文字重判一次，两次都是 0 才算数。
import { ProviderError } from './providers.js';
import { astraOnly, claudeReady, modelSettings } from './versions.js';
import { normalize } from './checks.js';

const ADJUDICATE = 'Resolve the disputed rubric criteria using the actual source material and response; do not average or automatically choose the lower band.';

// ask(who, purpose, adjudication) 做一次独立判档，who 是 'anthropic'、'openai' 或 'openai-review'。
// check(value) 返回没过的核对项；confirmed 表示用户已经回听并确认了识别文字。
// draft 是听录音那次请求顺带给出的内容判档（只有“只用 Astra”才有）：直接当首评，不再问一次。
export async function decideContent({ env, ask, check, confirmed, draft = null }) {
  const claude = claudeReady(env), solo = astraOnly(env);
  const order = !claude ? ['openai'] : modelSettings(env).openaiFirst ? ['openai', 'anthropic'] : ['anthropic', 'openai'];
  const usage = [];
  const take = ({ value, ...meta }, purpose, extra = {}) => {
    usage.push({ purpose, provider: meta.provider, model: meta.model, tier: meta.profile.tier, ...meta.usage, ...extra });
    return { ...value, provider: meta.provider, model: meta.model, profile: meta.profile };
  };
  const run = async (who, purpose, adjudication = null) => take(await ask(who, purpose, adjudication), purpose);

  let first, claudeDown = false, fallbackReason = null;
  if (draft) first = take(draft, 'content', { sharedWithListening: true }); // 用量是听写和内容合在一起的那一次，别重复加
  else try {
    first = await run(order[0], 'content');
  } catch (error) {
    if (!(error instanceof ProviderError) || !error.switchable || !order[1]) throw error;
    claudeDown = order[0] === 'anthropic';
    fallbackReason = order[0] + '-' + error.reason;
    first = await run(order[1], 'content');
  }

  // 第二意见尽量来自另一家：同一家的两个模型容易犯同样的错。
  const second = async purpose => {
    if (first.provider === 'openai' && claude && !claudeDown) {
      try { return await run('anthropic', purpose); } catch (error) {
        if (!(error instanceof ProviderError) || !error.switchable) throw error; // 余额、花费上限这类照实报告，不拿另一家顶
      }
    }
    return run('openai-review', purpose);
  };

  const issues = check(first), band = first.contentBand;
  const decision = { state: issues.length ? 'needs-review' : 'finalized', method: 'single-model', reasons: issues, candidateBand: band };
  let final = first;

  if (!issues.length && band === 0) {
    Object.assign(decision, { state: 'needs-review', method: 'zero-review', reasons: ['疑似内容零分：请回听并确认识别文字，再重评内容。漏识别也会看起来像零分。'] });
    if (confirmed) {
      try {
        const review = await second('zero-review');
        decision.review = { provider: review.provider, model: review.model, contentBand: review.contentBand };
        if (review.contentBand === 0 && !check(review).length && !contradicts(first, review)) Object.assign(decision, { state: 'finalized', method: solo ? 'same-model-zero' : 'two-model-zero', reasons: [] });
        else decision.reasons = ['两次内容判断不一致，本轮暂不合成总分。'];
      } catch (error) {
        console.error('zero review failed', error);
        decision.reasons = ['独立零分复核未完成，原声音证据保留。', ...cause(error)];
      }
    }
  }

  if (!issues.length && band >= 5 && !solo) {
    Object.assign(decision, { state: 'needs-review', method: 'high-band-review', reasons: ['高档内容的独立核对没有完成，原音和已有证据保留。'] });
    try {
      const review = await second('high-band-review');
      decision.review = { provider: review.provider, model: review.model, contentBand: review.contentBand, rubricEvidence: review.rubricEvidence };
      if (check(review).length) decision.reasons = ['高档复核的依据不完整，请核对内容。'];
      else if (review.contentBand === band) Object.assign(decision, { state: 'finalized', method: 'two-model-high-band', reasons: [] });
      else {
        const judged = await run('openai-review', 'band-adjudication', {
          first: { band, evidence: first.rubricEvidence }, second: { band: review.contentBand, evidence: review.rubricEvidence }, instruction: ADJUDICATE,
        });
        decision.adjudicatedBand = judged.contentBand;
        if (judged.contentBand > 0 && !check(judged).length) {
          final = judged;
          Object.assign(decision, { state: 'finalized', method: 'evidence-adjudication', reasons: [] });
        } else decision.reasons = ['分歧复核没有得到可靠的正分，不能用分歧直接判低。'];
      }
    } catch (error) {
      console.error('high band review failed', error);
      decision.reasons = [...decision.reasons, ...cause(error)];
    }
  }

  return { ...final, contentBand: decision.state === 'finalized' ? final.contentBand : null, decision, fallbackReason, usage };
}

// 复核没做成的具体原因（余额不足、超时……）。代码自己出的错只进日志，不给用户看。
const cause = error => (error instanceof ProviderError ? [error.message] : []);

// 同一句话，一家说有依据、另一家说与原题不符：零分站不住。
function contradicts(a, b) {
  const sure = c => c.status !== 'uncertain';
  return a.claims.some(x => sure(x) && b.claims.some(y => sure(y) && x.status !== y.status && normalize(x.quote) === normalize(y.quote)));
}
