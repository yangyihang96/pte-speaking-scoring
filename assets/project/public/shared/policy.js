// 计分规则：把内容、发音、流利度合成 90 分制的练习分。浏览器和 Worker 共用这一份，两边不会算出两个数。
// 这是练习参考分，不是 Pearson 官方分数。每条规则的来历见 skill 的 references/scoring-rules.md。

// 评分规则版本。改了计分方式或说明就换版本号：旧页面会被要求刷新，旧成绩也看得出是哪一版评的。
export const RUBRIC_VERSION = 'oral-rubric-v4';
// 声音证据版本（speech-evidence.js）。
export const EVIDENCE_VERSION = 'v320-integrity-1';
// 发音、流利度档位的两种来源：听写模型听整段录音给的，或由 Azure 逐音素证据算出来的。旧版本也要留着，不然以前的成绩会变成“没有分”。
export const SOUND_BAND_VERSIONS = ['azure-bands-v2', 'azure-bands-v1', 'astra-bands-v1'];

// maxContent 没写的，满分由题目决定：RA 是原文词数，数字专项是数字个数。
// contentOnly：只看答得对不对，声音只供回听，不计分。
export const TASK_TYPES = {
  di: { label: 'Describe Image', maxSeconds: 45, maxContent: 6 },
  ra: { label: 'Read Aloud', maxSeconds: 45 },
  rs: { label: 'Repeat Sentence', maxSeconds: 40, maxContent: 3 },
  rl: { label: 'Retell Lecture', maxSeconds: 45, maxContent: 6 },
  sgd: { label: 'Summarize Group Discussion', maxSeconds: 125, maxContent: 6 },
  rts: { label: 'Respond to a Situation', maxSeconds: 45, maxContent: 6 },
  asq: { label: 'Answer Short Question', maxSeconds: 15, maxContent: 1, contentOnly: true },
  numbers: { label: '数字专项', maxSeconds: 125, contentOnly: true },
};

// 内容 34 + 发音 28 + 流利度 28 = 90，由官方原始满分 6 : 5 : 5 取整得来。
export const POINTS = { content: 34, pronunciation: 28, fluency: 28, total: 90 };

// RS 换算成 90 分制时内容到 2 档就给满：原句的词按顺序说出一半以上就算够。原档仍按官方 0–3 显示。
const RS_FULL_BAND = 2;

export function contentPoints(type, band, max) {
  if (type === 'rs') return Math.round(POINTS.content * Math.min(band, RS_FULL_BAND) / RS_FULL_BAND);
  return Math.round(POINTS.content * band / max);
}

const isBand = n => Number.isFinite(n) && n >= 0 && n <= 5 && Math.abs(n * 10 - Math.round(n * 10)) < 1e-6;

// 取本轮声音档位。档位必须和这一轮的录音、对齐版本绑在一起，防止拿别的录音的档位来计分。
export function soundBands(result) {
  const evidence = result?.evidence, bands = evidence?.soundBands;
  const ok = bands && SOUND_BAND_VERSIONS.includes(bands.version) && bands.scale === 5 && bands.status === 'scored'
    && evidence.status === 'scored' && isBand(bands.pronunciationBand) && isBand(bands.fluencyBand)
    && bands.audioHash === result.audioHash
    && typeof evidence.alignmentRevision === 'string' && evidence.alignmentRevision.length > 0
    && bands.alignmentRevision === evidence.alignmentRevision;
  return ok ? bands : null;
}

export function soundPoints(bands) {
  return {
    pronunciation: Math.round(POINTS.pronunciation * bands.pronunciationBand / 5),
    fluency: Math.round(POINTS.fluency * bands.fluencyBand / 5),
  };
}

// 最后一种只在“只用 Astra”时出现：没有第二家，由同一个模型只看文字再判一次。
const ZERO_METHODS = ['two-model-zero', 'confirmed-alignment-zero', 'same-model-zero'];
const EMPTY = { content: null, pronunciation: null, fluency: null };

function baseTotal(result) {
  const type = TASK_TYPES[result?.taskType], content = result?.content, evidence = result?.evidence;
  const none = (reason, contributions = EMPTY) => ({ max: POINTS.total, score: null, official: false, contributions, reason });

  if (!type || !content || ['pending', 'failed'].includes(result.status)) {
    if (evidence?.status && evidence.status !== 'scored') return none('声音待核对：' + (evidence.reason || '请回听原录音后重新评测。'));
    return none(evidence?.status === 'scored' ? '声音结果已保存，内容评测尚未完成，可继续本轮评测。' : '评测尚未完成');
  }
  if (content.scoringPolicy !== result.scoringPolicy) return none('内容与声音的评分版本不一致');

  // 内容结论必须属于这一轮录音、这一道题，而且已经定下来了。
  const { contentBand: band, contentMax: max, decision } = content;
  const bandOk = Number.isInteger(band) && Number.isInteger(max) && max > 0 && band >= 0 && band <= max
    && (type.maxContent === undefined || max === type.maxContent);
  if (content.taskType !== result.taskType || content.input?.audioHash !== result.audioHash
    || (result.questionId && content.input?.questionId !== result.questionId)
    || decision?.state !== 'finalized' || !bandOk) {
    if (decision?.state === 'source-unavailable') return none('原材料待补，暂不生成内容分和总分');
    if (decision?.method === 'transcript-review') return none('识别文字有待确认片段，请回听后仅重评内容');
    return none('内容或输入待核对');
  }

  // 内容 0 分会让整题归零，所以门槛最高：用户确认过识别文字，且有第二次独立判断。
  if (band === 0) {
    if (!content.transcriptConfirmed || !ZERO_METHODS.includes(decision.method)) return none('内容零分待回听确认');
    return { ...none('内容确认零分，声音不参与本题计分', { content: 0, pronunciation: null, fluency: null }), score: 0 };
  }
  if (['off-topic', 'empty', 'uncertain'].includes(content.answerStatus)) return none('内容结论与档位不一致，需核对');

  // 有几处识别不清时：用户确认过文字，或内容评分已说明“不管怎么认都是这一档”，才能计分。
  const settled = (content.transcriptSource === 'manual' && content.transcriptConfirmed)
    || (!type.contentOnly && content.transcriptionReview?.status === 'model-reviewed'
      && content.uncertaintyAssessment?.scope === 'localized' && content.uncertaintyAssessment?.bandStable === true);
  if (evidence?.transcription?.status === 'needs-review' && !settled) return none('识别疑点尚未完成内容核对');

  if (type.contentOnly) {
    const score = Math.round(POINTS.total * band / max);
    return { ...none('本题按答案正确性计分，声音仅供诊断', { content: score, pronunciation: null, fluency: null }), score };
  }
  if (evidence?.status !== 'scored') return none('声音证据尚未通过检查');

  const points = contentPoints(result.taskType, band, max), bands = soundBands(result);
  if (!bands) return none('本轮声音档位没有随证据保存，请重新评测本轮录音。', { ...EMPTY, content: points });
  const contributions = { content: points, ...soundPoints(bands) };
  return { ...none('', contributions), score: contributions.content + contributions.pronunciation + contributions.fluency };
}

const ESTIMATE = '估分（按预测笔记）';

// 总分。没有原讨论原文、按预测笔记估的 SGD，结果带 estimate 标记，页面必须把“估分”写出来。
export function scoreTotal(result) {
  const out = baseTotal(result);
  if (!(result?.taskType === 'sgd' && result?.content?.contentBasis === 'predicted-notes')) return out;
  const reason = out.score !== null && !out.reason
    ? ESTIMATE + '：本题没有原讨论录音和原文，内容分按预测的三人发言笔记估算，仅供练习参考。'
    : ESTIMATE + '：' + out.reason;
  return { ...out, estimate: true, reason };
}

// RA 没读完整段时，另算“真考试（按整段）约多少分”：内容按整段算，声音照用本次的分。
export function readAloudExam(result, total = scoreTotal(result)) {
  const exam = result?.content?.raScope?.exam;
  if (!exam || !Number.isInteger(exam.band) || !(exam.max > 0)) return null;
  const content = Math.round(POINTS.content * exam.band / exam.max);
  const known = Number.isFinite(total?.score) && Number.isFinite(total?.contributions?.content);
  return { band: exam.band, max: exam.max, content, score: known ? total.score - total.contributions.content + content : null };
}
