// 定档流程（看图题和其他开放题共用）：谁先评、什么时候要第二意见、两家不一致怎么办。
//
//   首评        Claude；它连不上就由 gpt-6.1-terra 顶上，并记下原因
//   1–4 档      首评过了本地核对就定分，不再花第二次钱
//   5–6 档      另一家独立再评一次；一致就定分，不一致由 gpt-6-astra 看着原题和两边依据裁定
//   0 档        内容 0 分会让整题归零：先要用户回听确认文字，再要另一家也判 0，才算数
//
// 裁定时不取平均、不自动取低的那个：取低等于把“拿不准”变成扣分。
import { ProviderError } from './providers.js';
import { claudeReady, modelSettings } from './versions.js';
import { normalize } from './checks.js';

const ADJUDICATE = 'Resolve the disputed rubric criteria using the actual source material and response; do not average or automatically choose the lower band.';

// ask(who, purpose, adjudication) 做一次独立判档，who 是 'anthropic'、'openai' 或 'openai-review'。
// check(value) 返回没过的核对项；confirmed 表示用户已经回听并确认了识别文字。
export async function decideContent({ env, ask, check, confirmed }) {
  const claude = claudeReady(env);
  const order = !claude ? ['openai'] : modelSettings(env).openaiFirst ? ['openai', 'anthropic'] : ['anthropic', 'openai'];
  const usage = [];
  const run = async (who, purpose, adjudication = null) => {
    const { value, ...meta } = await ask(who, purpose, adjudication);
    usage.push({ purpose, provider: meta.provider, model: meta.model, tier: meta.profile.tier, ...meta.usage });
    return { ...value, provider: meta.provider, model: meta.model, profile: meta.profile };
  };

  let first, claudeDown = false, fallbackReason = null;
  try {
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
      try { return await run('anthropic', purpose); } catch { /* 原因已存进 speaking_provider_responses，改由 gpt-6-astra 评 */ }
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
        if (review.contentBand === 0 && !check(review).length && !contradicts(first, review)) Object.assign(decision, { state: 'finalized', method: 'two-model-zero', reasons: [] });
        else decision.reasons = ['两次内容判断不一致，本轮暂不合成总分。'];
      } catch (error) {
        console.error('zero review failed', error);
        decision.reasons = ['独立零分复核未完成，原声音证据保留。'];
      }
    }
  }

  if (!issues.length && band >= 5) {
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
      console.error('high band review failed', error); // 页面上仍是上面写好的“没有完成”
    }
  }

  return { ...final, contentBand: decision.state === 'finalized' ? final.contentBand : null, decision, fallbackReason, usage };
}

// 同一句话，一家说有依据、另一家说与原题不符：零分站不住。
function contradicts(a, b) {
  const sure = c => c.status !== 'uncertain';
  return a.claims.some(x => sure(x) && b.claims.some(y => sure(y) && x.status !== y.status && normalize(x.quote) === normalize(y.quote)));
}
