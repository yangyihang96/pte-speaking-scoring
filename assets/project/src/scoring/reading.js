// RA / RS / 数字专项的内容分：分数永远由这里按逐词对齐数出来，模型不给分。
//
// 官方的 RA、RS 内容分本来就是数错词。难点是听写会把同样的读音写成别的样子（1990 / nineteen ninety、colour / color、their / there），
// 直接数会冤枉人。所以每处差异交给 Claude 下结论（真读错 / 写法不同 / 同音 / 听不清），再由这里重新数一遍。
// 只用 gpt-6.3-astra 时由它来下结论，规则、说明、重数的办法完全一样；只是没有 Azure 可以核定“听不清”，要用户自己回听确认。
//   一个差异都没有 → 不调用模型
//   Claude 没开、失败、答得不合格、差异超过 80 处 → 按原始对齐直接数，并写明原因
//   Claude 说“听不清”而且会差一档 → 拿本轮 Azure 的独立识别对一下：Azure 也没听到原文词才扣分
import { align, tokenize } from '../../public/shared/text-alignment.js';
import { checkNumbers } from '../../public/shared/number-reading.js';
import { READING_RULES } from './prompts.js';
import { READING_SCHEMA, READING_VERDICTS } from './schemas.js';
import { askClaude, askOpenAI } from './providers.js';
import { POLICY, astraOnly, claudeReady, modelSettings } from './versions.js';

const MAX_DIFFERENCES = 80;
const alignFor = (task, transcript) => align(task.source, transcript, { ignoreBoundary: task.type === 'rs', ignoreFillers: true });

// RA：原文词数 − 错误数，最低 0。RS：全对且顺序对 3 档，至少一半 2 档，不到一半 1 档，一个词都没对上 0 档。
function bandOf(task, words, errors, matches) {
  if (task.type === 'ra') return Math.max(0, words - errors);
  return matches >= words && errors === 0 ? 3 : matches >= words / 2 ? 2 : matches > 0 ? 1 : 0;
}

// ---------- 直接数（不经过模型） ----------

export function countDirectly(task, transcript, confirmed) {
  let contentBand, contentMax, alignment, numberCheck;
  if (task.type === 'numbers') {
    numberCheck = checkNumbers(task.entries, transcript, task.entries);
    contentBand = numberCheck.correct;
    contentMax = numberCheck.total;
  } else {
    alignment = alignFor(task, transcript);
    contentMax = task.type === 'ra' ? alignment.referenceTokens.length : 3;
    contentBand = bandOf(task, alignment.referenceTokens.length, alignment.errors, alignment.matches);
  }
  const zero = contentBand === 0;
  return {
    contentBand, contentMax, alignment, numberCheck, provider: 'local-alignment', model: null, claims: [], uncertainties: [],
    answerStatus: zero ? 'off-topic' : 'on-topic',
    rationale: task.type === 'numbers' ? '按本组实际数字读法核对，声音只作诊断。' : '根据原题与听写文字逐词按顺序对齐。',
    decision: {
      state: zero && !confirmed ? 'needs-review' : 'finalized', method: zero ? 'confirmed-alignment-zero' : 'word-alignment',
      reasons: zero && !confirmed ? ['识别对齐为零，请先回听确认转写，不能自动认定你没有有效作答。'] : [],
    },
  };
}

// 逐词、数字、短答这类题，差一个词就差一分：有听不清的片段又没法核对时，请用户回听，不猜。
export function askForTranscript(task) {
  const contentMax = task.type === 'ra' ? tokenize(task.source).length : task.type === 'numbers' ? task.entries.length : task.type === 'rs' ? 3 : 1;
  return {
    contentBand: null, contentMax, provider: 'none', model: null, claims: [], uncertainties: ['局部识别疑点可能改变本题正确数量。'], answerStatus: 'uncertain',
    rationale: '识别存在待确认片段，需要先回听确认实际文字。',
    decision: { state: 'needs-review', method: 'transcript-review', reasons: ['请先回听并确认识别文字；没有把识别疑点当成答错。'] },
  };
}

// ---------- 模型逐处判定 + 本地重数 ----------

export function recount(task, alignment, differences, verdicts) {
  const verdictOf = new Map(verdicts.map(v => [v.op, v.verdict]));
  let counted = 0, uncertain = 0, forgiven = 0, regained = 0, unsure = 0;
  differences.forEach((d, i) => {
    const verdict = verdictOf.get(i), hasReference = d.type !== 'insertion';
    if (verdict === 'counted') counted++;
    else if (verdict === 'uncertain') { uncertain++; if (hasReference) unsure++; }
    else { forgiven++; if (hasReference) regained++; }
  });
  const words = alignment.referenceTokens.length;
  return {
    counted, uncertain, forgiven,
    low: bandOf(task, words, counted + uncertain, alignment.matches + regained),          // 听不清的都算错
    high: bandOf(task, words, counted, alignment.matches + regained + unsure),            // 听不清的都算对
  };
}

export function verdictIssues(value, differences, transcriptEvidence) {
  if (!Array.isArray(value?.verdicts) || value.verdicts.length !== differences.length || typeof value.minimalResponse !== 'boolean') return ['逐处判定不完整。'];
  const seen = new Set();
  for (const v of value.verdicts) {
    if (!v || !Number.isInteger(v.op) || v.op < 0 || v.op >= differences.length || seen.has(v.op) || !READING_VERDICTS.includes(v.verdict) || typeof v.note !== 'string' || v.note.length > 600) return ['逐处判定的编号或结论无效。'];
    seen.add(v.op);
    if (v.verdict === 'homophone' && differences[v.op].type !== 'substitution') return ['同音词只能用于替换。'];
    if (v.verdict === 'uncertain' && !transcriptEvidence?.segments?.length) return ['没有低可信度识别片段时不能标识别不清。'];
  }
  return [];
}

// 用 Azure 的独立识别核定“听不清”的几处。原文词：Azure 听到了就不扣，没听到就扣；多出来的词：Azure 在同一处也多听到词才扣。
function settleWithAzure(task, alignment, differences, verdicts, azureTranscript) {
  const heard = new Set(), extraAfter = new Set(), positionOf = new Map();
  let previous = -1;
  for (const o of alignFor(task, azureTranscript).operations) {
    if (o.type === 'match') heard.add(o.referenceIndex);
    if (Number.isInteger(o.referenceIndex)) previous = o.referenceIndex; else extraAfter.add(previous);
  }
  previous = -1;
  for (const o of alignment.operations) {
    if (Number.isInteger(o.referenceIndex)) previous = o.referenceIndex; else positionOf.set(o, previous);
  }
  let counted = 0, forgiven = 0;
  const settled = verdicts.map(v => {
    if (v.verdict !== 'uncertain') return v;
    const d = differences[v.op], wrong = d.type === 'insertion' ? extraAfter.has(positionOf.get(d)) : !heard.has(d.referenceIndex);
    if (wrong) counted++; else forgiven++;
    return { ...v, verdict: wrong ? 'counted' : 'azure-check', resolvedFrom: 'uncertain', secondOpinion: 'azure' };
  });
  return { verdicts: settled, counted, forgiven, resolved: counted + forgiven };
}

const WHY = {
  off: '内容评分未开启', connection: '连接中断', quota: '账户余额、付款或花费上限受限', 'credits-exhausted': '账户余额、付款或花费上限受限', 'rate-limit': '请求太频繁', refusal: '拒绝作答',
  incomplete: '结果不完整', invalid: '结果没有通过核对',
};

export async function scoreReading(ctx, { task, transcript, jobId, confirmed, transcriptEvidence, azureTranscript = null }) {
  const solo = astraOnly(ctx.env), judge = solo ? modelSettings(ctx.env).backup.model : 'Claude';
  const direct = reason => {
    const result = transcriptEvidence ? askForTranscript(task) : countDirectly(task, transcript, confirmed);
    const why = reason === 'too-many' ? `差异超过 ${MAX_DIFFERENCES} 处，未送 ${judge}` : `${judge} ` + (WHY[reason] || `内容服务暂不可用（${String(reason).replace('http-', '')}）`);
    return { ...result, readingFallback: reason, rationale: why + (transcriptEvidence ? '；识别有待确认片段，请回听核对后重评内容。' : '；本次按逐词对齐出分，未改用其他付费来源。') };
  };
  if (!solo && (!claudeReady(ctx.env) || modelSettings(ctx.env).openaiFirst)) return direct('off');

  const alignment = alignFor(task, transcript), words = alignment.referenceTokens.length;
  const differences = alignment.operations.filter(o => o.type !== 'match');
  if (!differences.length) {
    const result = countDirectly(task, transcript, confirmed);
    return {
      ...result, rationale: '识别文字与原文逐词一致，内容不扣分（未调用模型）。', decision: { ...result.decision, method: 'exact-alignment' },
      ...(transcriptEvidence ? { uncertaintyAssessment: { scope: 'localized', bandStable: true, reason: '低可信度片段的文字也与原文逐词一致。' } } : {}),
    };
  }
  if (differences.length > MAX_DIFFERENCES) return direct('too-many');

  const question = {
    task: task.type, referenceText: task.source, actualTranscript: transcript, referenceWordCount: words,
    differences: differences.map((d, op) => ({ op, type: d.type, reference: d.reference, spoken: d.spoken, referenceIndex: d.referenceIndex, spokenIndex: d.spokenIndex })),
    ...(alignment.ignoredBoundary.length ? { ignoredLeadingOrTrailing: alignment.ignoredBoundary.map(x => x.word) } : {}),
    ...(transcriptEvidence?.segments?.length ? { lowConfidenceSegments: transcriptEvidence.segments.map(({ text, start, end, confidence }) => ({ text, start, end, confidence })) } : {}),
  };
  let answer;
  try {
    const request = { jobId, purpose: 'reading-content', instructions: READING_RULES, schema: READING_SCHEMA }, content = JSON.stringify(question);
    answer = solo ? await askOpenAI(ctx, { ...request, ...modelSettings(ctx.env).backup, schemaName: 'reading_verdicts_v1', input: content }) : await askClaude(ctx, { ...request, content });
  } catch (error) {
    if (!error.reason) console.error('reading check failed', error); // 服务方的失败已经记过了，这里只记代码自己的错
    return direct(error.reason || 'invalid');
  }
  const { value } = answer;
  if (verdictIssues(value, differences, transcriptEvidence).length) return direct('invalid');

  const range = recount(task, alignment, differences, value.verdicts), minimal = task.type === 'rs' && value.minimalResponse;
  const settled = range.low !== range.high && typeof azureTranscript === 'string' ? settleWithAzure(task, alignment, differences, value.verdicts, azureTranscript) : null;
  const final = settled ? recount(task, alignment, differences, settled.verdicts) : range;
  let band = final.low === final.high ? final.low : null;
  if (minimal && band === 1) band = 0;

  const verdictOf = new Map((settled?.verdicts || value.verdicts).map(v => [v.op, v]));
  const verdicts = differences.map((d, op) => {
    const v = verdictOf.get(op);
    return { op, type: d.type, reference: d.reference, spoken: d.spoken, verdict: v.verdict, note: v.note.slice(0, 120), ...(v.resolvedFrom ? { resolvedFrom: v.resolvedFrom, secondOpinion: v.secondOpinion } : {}) };
  });
  const zero = band === 0, pending = band === null || (zero && !confirmed), forgivenByForm = final.forgiven - (settled?.forgiven || 0);
  return {
    contentBand: band, contentMax: task.type === 'ra' ? words : 3, alignment, claims: [],
    provider: answer.provider, model: answer.model, profile: answer.profile, usage: [{ purpose: 'reading-content', provider: answer.provider, model: answer.model, tier: answer.profile.tier, ...answer.usage }],
    reading: {
      policy: POLICY.reading, verdicts, counted: final.counted, forgiven: final.forgiven, uncertain: final.uncertain, bandRange: [range.low, range.high], minimalResponse: minimal,
      ...(settled ? { secondOpinion: { source: 'azure', resolved: settled.resolved, counted: settled.counted, forgiven: settled.forgiven } } : {}),
    },
    rationale: `${judge} 逐处核对：扣分 ${final.counted} 处`
      + (forgivenByForm > 0 ? `，识别写法不同、不扣分 ${forgivenByForm} 处` : '') + (final.uncertain ? `，识别不清 ${final.uncertain} 处` : '')
      + (settled ? `；其中 ${settled.resolved} 处识别不清，按 Azure 的独立识别核定：扣分 ${settled.counted} 处、不扣分 ${settled.forgiven} 处` : '')
      + (minimal && zero ? '；几乎没有按顺序复述出原句内容' : '') + '。',
    uncertainties: verdicts.filter(v => v.verdict === 'uncertain' || v.resolvedFrom).map(v => `${v.reference || '—'} → ${v.spoken || '—'}：${v.note}`.slice(0, 200)),
    answerStatus: band === null ? 'uncertain' : zero ? 'off-topic' : 'on-topic',
    uncertaintyAssessment: transcriptEvidence
      ? { scope: band === null ? 'material' : 'localized', bandStable: band !== null, reason: band === null ? '识别不清处可能改变内容分。' : settled ? '识别不清处已按 Azure 的独立识别核定内容分。' : '识别疑点不改变内容分。' }
      : { scope: 'none', bandStable: true, reason: '' },
    decision: {
      state: pending ? 'needs-review' : 'finalized',
      method: band === null ? 'transcript-review' : zero ? 'confirmed-alignment-zero' : solo ? 'astra-reading' : 'claude-reading',
      reasons: band === null ? [`识别不清的 ${final.uncertain} 处可能改变内容分（${final.low}–${final.high}），请回听后核对识别文字再重评内容。`]
        : pending ? ['内容判为零分，请先回听确认识别文字，不能自动认定你没有有效作答。'] : [],
    },
  };
}
