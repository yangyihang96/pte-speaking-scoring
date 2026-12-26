// 内容评分：按题型选做法，把结果整理成一份能存、能显示、能复查的记录。
//   di             看图题：图 + 图片要点 → 判档流程（judge.js）
//   rl sgd rts asq 开放题：原文 + 听写文字 → 判档流程
//   ra rs          逐词对齐 + 逐处判定（reading.js）
//   numbers        本地逐个核对，不用模型
import { RUBRIC_VERSION, TASK_TYPES } from '../../public/shared/policy.js';
import { raScope } from '../../public/shared/text-alignment.js';
import { sha256Id } from '../lib/http.js';
import { describeImageIssues, oralIssues, validDescribeImage, validOral } from './checks.js';
import { decideContent } from './judge.js';
import { ProviderError, askClaude, askOpenAI } from './providers.js';
import { describeImageInstructions, oralInstructions } from './prompts.js';
import { askForTranscript, countDirectly, scoreReading } from './reading.js';
import { DESCRIBE_IMAGE_SCHEMA, ORAL_SCHEMA } from './schemas.js';
import { POLICY, astraOnly, modelSettings } from './versions.js';

// 谁来评 → 用哪个型号、多深的推理、哪个处理档。
function openaiProfile(env, who, purpose, taskType) {
  const { backup, review } = modelSettings(env);
  if (who === 'openai' || astraOnly(env)) return backup;
  return { ...review, effort: purpose === 'band-adjudication' && taskType === 'di' ? 'medium' : 'low' };
}

const INVALID = () => new ProviderError('内容结果格式不完整，未生成猜测分数，也没有自动重试。', { reason: 'invalid' });

async function scoreDescribeImage(ctx, { task, image, transcript, transcriptEvidence, confirmed, jobId, draft }) {
  const facts = task.facts || null, instructions = describeImageInstructions({ facts: !!facts });
  const answer = adjudication => JSON.stringify({ candidateTranscript: transcript, ...(adjudication ? { adjudication } : {}), ...(transcriptEvidence ? { transcriptEvidence } : {}) });
  // 顺序：不变的说明 → 本题图片要点 → 图 → 本轮回答。前面相同的部分能吃缓存。
  const ask = async (who, purpose, adjudication) => {
    const out = who === 'anthropic'
      ? await askClaude(ctx, { jobId, purpose, instructions, schema: DESCRIBE_IMAGE_SCHEMA, content: [
        ...(facts ? [{ type: 'text', text: JSON.stringify({ imageFacts: facts }) }] : []),
        { type: 'image', source: { type: 'base64', media_type: image.type, data: image.data } },
        { type: 'text', text: answer(adjudication) },
      ] })
      : await askOpenAI(ctx, { jobId, purpose, ...openaiProfile(ctx.env, who, purpose, 'di'), instructions, schemaName: 'di_content_fast_v1', schema: DESCRIBE_IMAGE_SCHEMA, input: [{ role: 'user', content: [
        ...(facts ? [{ type: 'input_text', text: JSON.stringify({ imageFacts: facts }) }] : []),
        { type: 'input_image', image_url: `data:${image.type};base64,${image.data}`, detail: facts ? 'low' : 'high' },
        { type: 'input_text', text: answer(adjudication) },
      ] }] });
    if (!validDescribeImage(out.value)) throw INVALID();
    return out;
  };
  const result = await decideContent({ env: ctx.env, ask, confirmed, draft, check: value => describeImageIssues(value, transcript, transcriptEvidence) });
  delete result.pteOverall;
  return { ...result, contentMax: 6, policyVersion: POLICY.describeImage, imageFacts: facts ? { revision: facts.revision || null, reviewedBy: facts.reviewedBy || null } : null };
}

async function scoreOpenAnswer(ctx, { task, transcript, transcriptEvidence, confirmed, jobId, draft, notes = false }) {
  const instructions = oralInstructions({ notes });
  const question = adjudication => JSON.stringify({
    task: task.type, maximumContent: TASK_TYPES[task.type].maxContent, ...(notes ? { predictedNotes: task.source } : { originalSource: task.source }),
    canonicalAnswer: task.answer || null, actualTranscript: transcript, ...(adjudication ? { adjudication } : {}), ...(transcriptEvidence ? { transcriptEvidence } : {}),
  });
  const ask = async (who, purpose, adjudication) => {
    const out = who === 'anthropic'
      ? await askClaude(ctx, { jobId, purpose, instructions, schema: ORAL_SCHEMA, content: question(adjudication) })
      : await askOpenAI(ctx, { jobId, purpose, ...openaiProfile(ctx.env, who, purpose, task.type), instructions, schemaName: 'oral_content_fast_v1', schema: ORAL_SCHEMA, input: question(adjudication) });
    if (!validOral(out.value, task.type)) throw INVALID();
    return out;
  };
  const result = await decideContent({ env: ctx.env, ask, confirmed, draft, check: value => oralIssues(value, task, transcript, transcriptEvidence) });
  return { ...result, contentMax: TASK_TYPES[task.type].maxContent, policyVersion: POLICY.oral };
}

// 没有听写结果时，数字专项按停顿切开：两个词之间停 0.35 秒以上，当成下一个数字。
const splitByPauses = words => words.map((w, i, all) => (i && w.offset - all[i - 1].offset - all[i - 1].duration >= 0.35 ? '; ' : ' ') + w.word).join('').trim();

async function scoreReadAloud(ctx, input) {
  const { task, transcript } = input;
  // RA 允许只读第一句、或读到一半：按实际读到的位置截原文和听写，再逐词评；另记整段的“真考试”内容分。
  let scope = null;
  if (task.sentence) try { scope = raScope(task.source, task.sentence, transcript); } catch { scope = null; }
  const result = await scoreReading(ctx, scope ? { ...input, task: { ...task, source: scope.text }, transcript: scope.transcript } : input);
  if (!scope) return result;
  const { scope: kind, sentenceWords, passageWords, readWords, sentencesRead, extraWords, laterRead } = scope;
  const exam = kind === 'passage' ? null : { band: Number.isInteger(result.contentBand) ? Math.min(passageWords, result.contentBand + scope.beyondCredit) : null, max: passageWords };
  return { ...result, raScope: { scope: kind, sentenceWords, passageWords, readWords, sentencesRead, extraWords, laterRead, ...(exam ? { exam } : {}) } };
}

export async function scoreContent(ctx, { job, task, evidence, image, transcript, confirmed }) {
  const { type } = task, listened = evidence.listen?.status === 'ok';
  const transcriptEvidence = !confirmed && evidence.transcription?.status === 'needs-review' ? evidence.transcription : null;
  // 只用 Astra 时，听录音那次已经顺带判了内容。文字没改过、也没有“听不清”后来被用户确认掉，那份就还算数；否则按现在的文字重判。
  const draft = evidence.draft && transcript === evidence.transcript && (!confirmed || evidence.transcription?.status !== 'needs-review') ? evidence.draft : null;
  const input = { task, transcript, transcriptEvidence, confirmed, jobId: job.id, draft };
  const notes = type === 'sgd' && !task.source && !!task.notes;
  let result;
  if (type === 'di') result = await scoreDescribeImage(ctx, { ...input, image });
  else if ((!task.source && !notes) || (type === 'asq' && !task.answer)) {
    result = {
      contentBand: null, contentMax: TASK_TYPES[type].maxContent || 1, provider: 'none', model: null, claims: [], uncertainties: [], answerStatus: 'uncertain',
      decision: { state: 'source-unavailable', method: 'source-gate', reasons: ['本题还没有可靠的完整原文；参考笔记或范文不能替代原文。'] },
    };
  } else if (type === 'ra') result = await scoreReadAloud(ctx, { ...input, azureTranscript: listened ? evidence.azure?.transcript ?? null : null });
  else if (type === 'rs') result = await scoreReading(ctx, { ...input, azureTranscript: listened ? evidence.azure?.transcript ?? null : null });
  else if (transcriptEvidence && ['numbers', 'asq'].includes(type)) result = askForTranscript(task);
  else if (type === 'numbers') {
    const text = confirmed || listened ? transcript : splitByPauses(evidence.words);
    result = { ...countDirectly(task, text, confirmed), numberTranscript: text };
  } else if (notes) result = { ...await scoreOpenAnswer(ctx, { ...input, task: { ...task, source: task.notes }, notes: true }), policyVersion: POLICY.notesEstimate, contentBasis: 'predicted-notes' };
  else result = await scoreOpenAnswer(ctx, input);

  const { facts, ...material } = task;
  return {
    policyVersion: ['ra', 'rs'].includes(type) ? POLICY.reading : POLICY.oral, ...result, ...(draft ? { policyVersion: POLICY.direct } : {}),
    scoringPolicy: RUBRIC_VERSION, taskType: type, jobId: job.id, assessedAt: new Date().toISOString(),
    transcript, transcriptSource: confirmed ? 'manual' : listened ? 'listen' : 'azure', transcriptConfirmed: confirmed, evidenceVersion: evidence.version,
    transcriptionReview: { status: confirmed ? 'user-confirmed' : !transcriptEvidence ? 'not-required' : result.decision.method === 'transcript-review' ? 'required' : 'model-reviewed', intervals: transcriptEvidence?.segments || [] },
    // 这几个哈希把结果和“哪段录音、哪份题目、哪段文字”钉在一起，算总分前会核对。
    input: { questionId: task.id, audioHash: job.audio_hash, transcriptHash: await sha256Id(transcript), sourceHash: await sha256Id(JSON.stringify(material)), ...(image ? { imageHash: await sha256Id(image.data) } : {}) },
  };
}
