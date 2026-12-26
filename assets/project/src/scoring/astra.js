// 只用 gpt-6.3-astra 评分（SCORING_MODE=astra）：不要 Azure，也不要 Claude，录音直接交给它。
//
//   看图题、复述、讨论总结、情景回应   一次请求：听写 + 发音、流利度档位 + 内容判档
//   朗读、跟读、短答、数字             先盲听（不给原文和答案），再照听写的文字核对内容
//
// 后四种为什么不合成一次：它们有唯一的标准答案，差一个词就差一分。把答案和录音一起给，它会照着答案去“听”，读错了也听成读对。
//
// 没有 Azure 可以退回，所以失败分两种处理：
//   没连上、限流、余额不足   什么都不存，直接报错；用户再点一次，沿用同一轮重新交录音
//   听成了但结果不能用       存成“待核对”并写明原因；用户再评就是新的一轮，原始回复留着可以查
import { TASK_TYPES } from '../../public/shared/policy.js';
import { HttpError } from '../lib/http.js';
import { validDescribeImage, validOral } from './checks.js';
import { RECORDING_PART, encodeRecording, listenBrief, readListening } from './listen.js';
import { LISTEN_RULES, directInstructions } from './prompts.js';
import { ProviderError, askOpenAI } from './providers.js';
import { DESCRIBE_IMAGE_SCHEMA, LISTEN_SCHEMA, ORAL_SCHEMA, directSchema } from './schemas.js';
import { POLICY, modelSettings } from './versions.js';

const EVIDENCE = 'astra-direct-evidence-1';

const usesNotes = task => task.type === 'sgd' && !task.source && !!task.notes;
// 能不能一次评完。没有原文的题评不了内容，只盲听给声音两项。
export const inOneCall = task => task.type === 'di' || (['rl', 'sgd', 'rts'].includes(task.type) && !!(task.source || usesNotes(task)));

// 一次评完的请求：说明 → 材料 → 图 → 题型和时长 → 录音。前面不变的说明能吃缓存价，每次不同的录音放最后。
// recording 是录音那一段，不写就用占位（真正的数据由 encodeRecording 最后接进去）。
export function directRequest({ task, image = null, seconds = null, recording = RECORDING_PART }) {
  const { type, facts = null } = task, notes = usesNotes(task);
  const material = {
    task: type, maximumContent: TASK_TYPES[type].maxContent,
    ...(type === 'di' ? (facts ? { imageFacts: facts } : {}) : notes ? { predictedNotes: task.notes } : { originalSource: task.source }),
  };
  return {
    instructions: directInstructions({ type, facts: !!facts, notes }),
    schemaName: 'astra_direct_v1', schema: directSchema(type === 'di' ? DESCRIBE_IMAGE_SCHEMA : ORAL_SCHEMA),
    input: [{ role: 'user', content: [
      { type: 'input_text', text: JSON.stringify(material) },
      ...(image ? [{ type: 'input_image', image_url: `data:${image.type};base64,${image.data}`, detail: facts ? 'low' : 'high' }] : []),
      { type: 'input_text', text: JSON.stringify(listenBrief(type, seconds)) },
      recording,
    ] }],
  };
}

const listenRequest = (type, seconds) => ({
  instructions: LISTEN_RULES, schemaName: 'speech_listen_v1', schema: LISTEN_SCHEMA,
  input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify(listenBrief(type, seconds)) }, RECORDING_PART] }],
});

// 没有第二份识别可以对照，只剩一个不花钱的办法能发现“写了没说的话”或“漏听一大段”：词数和说话时长对不对得上。
// 正常说话每秒 2–4 个词。上限 6.5、下限 0.6 放得很宽，只拦明显不可能的；数字题一个词要念好几个音节，不查下限。
export function paceProblem(wordCount, speechSeconds, type) {
  if (wordCount > 6.5 * Math.max(speechSeconds, 1)) return 'too-many-words';
  return type !== 'numbers' && speechSeconds >= 5 && wordCount < 0.6 * speechSeconds ? 'too-few-words' : null;
}

const PROBLEMS = {
  signal: '录音信号不足以可靠判断，请检查原录音；这次没有调用模型。',
  incomplete: '模型的回复没有写完，这一轮不出分，可以重新评测。',
  'invalid-output': '模型的回复格式不对，这一轮不出分，可以重新评测。',
  'speech-no-speech': '模型没有听到说话。请先回听；确实说了话就重新评测。',
  'speech-not-english': '模型听着不是英语，没有评分。',
  'speech-unintelligible': '模型听不清说的内容，没有评分。请先回听，必要时重录。',
  'empty-transcript': '模型没有写出听写文字，可以重新评测。',
  'transcript-too-long': '听写的文字长得不合常理，没有采用，请重新评测。',
  'too-many-words': '听写的词数多得不像这段录音，可能照着题目补了没说的话，没有采用，请重新评测。',
  'too-few-words': '说了很久却只写出几个词，可能漏听了一大段，没有采用，请回听后重新评测。',
};

export async function assessWithAstra(ctx, { job, task, loadPicture, body, audio, seconds }) {
  const { type } = task, together = inOneCall(task), purpose = together ? 'direct' : 'listen', started = Date.now();
  const { model, effort } = modelSettings(ctx.env).listen, alignmentRevision = job.audio_hash + ':astra-1';
  const evidence = {
    version: EVIDENCE, engine: 'astra', status: 'needs-review', reason: '', issues: [], runId: job.id, audioHash: job.audio_hash, alignmentRevision,
    audio, words: [], rawEvents: body.events, processing: body.processing, listen: { policy: together ? POLICY.direct : POLICY.listen, status: 'failed', model, effort, ms: 0 },
  };
  const stop = problem => Object.assign(evidence, { reason: PROBLEMS[problem], issues: [PROBLEMS[problem]], listen: { ...evidence.listen, reason: problem, ms: Date.now() - started } });

  // 没说话、声音太小、爆音：花钱之前就停下。
  if (!(type === 'asq' ? audio.rms > 0.003 && audio.speechSeconds >= 0.1 && audio.clippingRatio < 0.1 : audio.reliable && audio.speechSeconds >= 0.5)) return stop('signal');

  const image = type === 'di' ? await loadPicture(job.id, task) : null;
  let answer;
  try {
    answer = await askOpenAI(ctx, {
      jobId: job.id, purpose, ...modelSettings(ctx.env).listen, ...(together ? directRequest({ task, image, seconds }) : listenRequest(type, seconds)),
      maxOutputTokens: 8000, timeoutMs: Math.round(60000 + 250 * seconds), encode: encodeRecording(body.pcm), kept: '录音已保留，可以重新评测。',
    });
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    if (error.reason === 'incomplete') return stop('incomplete');
    throw new HttpError(502, error.message);
  }

  const { value, provider, model: returnedModel, profile, usage } = answer, { problem, transcript, heard, unclear, bands } = readListening(value);
  Object.assign(evidence.listen, { tier: profile.tier, returnedModel, usage });
  if (problem) return stop(problem);
  const pace = paceProblem(heard.length, audio.speechSeconds, type);
  if (pace) return stop(pace);
  if (!bands && !TASK_TYPES[type].contentOnly) return stop('invalid-output'); // 没有别家的档位可以顶

  // 听不清的地方没有时间，只能标出是哪几个词，回听要听整段。
  const segments = unclear.map((u, k) => ({ segmentId: 'listen-' + (k + 1), start: null, end: null, ...u, wordIds: [], source: 'listen' }));
  const drafted = together && (type === 'di' ? validDescribeImage(value.content) : validOral(value.content, type));
  return Object.assign(evidence, {
    status: 'scored', transcript, transcriptSource: 'listen',
    transcription: { status: segments.length ? 'needs-review' : 'screen-passed', method: 'listen-unclear-1', notPronunciationScore: true, segments },
    ...(bands ? { soundBands: { ...bands, audioHash: job.audio_hash, alignmentRevision, replay: [] } } : {}),
    // 内容初稿：下一步 content 会按同一套规则核对它。格式不对就不留，由 content 那步按文字单独评一次。
    ...(drafted ? { draft: { value: value.content, provider, model: returnedModel, profile, usage } } : {}),
    listen: { ...evidence.listen, status: 'ok', ms: Date.now() - started, unclear: segments.length, bands: bands ? 'listen' : 'none' },
  });
}
