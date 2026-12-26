// 要求模型按什么结构回答。字段顺序也有讲究：结构化输出按顺序生成，判档依据在前、档位在后。
// 只留判档真正用到的字段：输出的字越少，出分越快、越省钱。

const text = { type: 'string' };
const bool = { type: 'boolean' };
const oneOf = (...values) => ({ type: 'string', enum: values });
const list = (items, maxItems) => ({ type: 'array', items, ...(maxItems ? { maxItems } : {}) });
const object = properties => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });

const rubricEvidence = object({
  coverage: text, relationships: text, expression: text, organization: text, taskFulfilment: text, limitingFactors: text, bandJustification: text,
  highBandSupported: bool,
  zeroBasis: oneOf('none', 'no-response', 'off-topic', 'relevant-but-too-limited', 'memorized-only'),
});
const uncertaintyAssessment = object({ scope: oneOf('none', 'localized', 'material'), bandStable: bool, reason: text });
const band = { type: 'integer', minimum: 0, maximum: 6 };
const claimStatus = oneOf('supported', 'contradicted', 'uncertain');

export const DESCRIBE_IMAGE_SCHEMA = object({
  rubricEvidence,
  contentBand: band,
  answerStatus: oneOf('relevant', 'off-topic', 'empty', 'generic', 'word-list', 'uncertain'),
  claims: list(object({ quote: text, status: claimStatus, evidence: text }), 5),
  uncertainties: list(text, 3),
  uncertaintyAssessment,
  pteOverall: { type: 'null' },
});

export const ORAL_SCHEMA = object({
  rubricEvidence,
  contentBand: band,
  answerStatus: oneOf('on-topic', 'partial', 'off-topic', 'empty', 'uncertain'),
  claims: list(object({ quote: text, sourceQuote: text, status: claimStatus, evidence: text }), 5),
  uncertainties: list(text, 5),
  uncertaintyAssessment,
});

export const READING_VERDICTS = ['counted', 'number-or-symbol-format', 'spelling-or-compound', 'homophone', 'uncertain'];
export const READING_SCHEMA = object({
  verdicts: list(object({ op: { type: 'integer' }, verdict: oneOf(...READING_VERDICTS), note: text })),
  minimalResponse: bool,
});

export const LISTEN_SPEECH = ['english', 'no-speech', 'not-english', 'unintelligible'];
export const LISTEN_SCHEMA = object({
  speech: oneOf(...LISTEN_SPEECH),
  transcript: text,
  unclear: list(object({ text, heardAs: list(text) })),
  pronunciationBand: { type: 'number' },
  fluencyBand: { type: 'number' },
  pronunciationReason: text,
  fluencyReason: text,
});

// 只用 gpt-6.3-astra 时一次评完（astra.js）：先听写，再声音两项（依据在前、档位在后），最后才是内容。
export const directSchema = content => object({
  speech: oneOf(...LISTEN_SPEECH),
  transcript: text,
  unclear: list(object({ text, heardAs: list(text) })),
  pronunciationReason: text,
  pronunciationBand: { type: 'number' },
  fluencyReason: text,
  fluencyBand: { type: 'number' },
  content,
});

// Claude 的结构化输出不收 minimum / maximum / maxItems：去掉，改写成文字说明，数值范围由 checks.js 在本地核对。
export function claudeSchema(value) {
  if (Array.isArray(value)) return value.map(claudeSchema);
  if (!value || typeof value !== 'object') return value;
  const limits = ['minimum', 'maximum', 'maxItems'].filter(key => Object.hasOwn(value, key));
  const out = Object.fromEntries(Object.entries(value).filter(([key]) => !limits.includes(key)).map(([key, item]) => [key, claudeSchema(item)]));
  if (limits.length) out.description = [out.description, ...limits.map(key => `${key}: ${value[key]}`)].filter(Boolean).join('; ');
  return out;
}
