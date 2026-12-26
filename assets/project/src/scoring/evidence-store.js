// 声音证据的接收和读取。浏览器交上来的只有录音和 Azure 的原始事件，结论全部在这里重新算。
import { analyzeSamples } from '../../public/shared/audio-activity.js';
import { assessEvidence } from '../../public/shared/speech-evidence.js';
import { assessBands } from '../../public/shared/speech-bands.js';
import { TASK_TYPES } from '../../public/shared/policy.js';
import { HttpError, fromBase64, json, readJson, sha256Hex } from '../lib/http.js';
import { assessWithAstra } from './astra.js';
import { acceptListenedGap, listenToRecording, onlyMissedSpeech } from './listen.js';
import { astraOnly } from './versions.js';

const BYTES_PER_SECOND = 32000; // 16 kHz、16 位、单声道

export async function getEvidence(env, jobId) {
  const row = await env.DB.prepare('SELECT evidence_json FROM speaking_evidence WHERE job_id = ?').bind(jobId).first();
  return row ? JSON.parse(row.evidence_json) : null;
}

// 原始事件、还没核对过的内容初稿只留在库里，不发回页面。
export function publicEvidence({ rawEvents, draft, ...evidence }) {
  return evidence;
}

// 只重评内容时沿用原录音的证据，不再识别一次。
export async function copyEvidence(env, fromJobId, toJobId) {
  const saved = await env.DB.prepare('INSERT INTO speaking_evidence (job_id, evidence_json, created_at) SELECT ?, evidence_json, ? FROM speaking_evidence WHERE job_id = ?')
    .bind(toJobId, new Date().toISOString(), fromJobId).run();
  if (!saved.meta?.changes) throw new HttpError(409, '原评测缺少声音证据，请重新评测原录音。');
}

async function readRecording(body, job, maxSeconds) {
  const { pcm } = body;
  if (typeof pcm !== 'string' || !pcm || pcm.length > Math.ceil(maxSeconds * BYTES_PER_SECOND / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(pcm)) throw new HttpError(400, '缺少完整录音数据。');
  let bytes;
  try { bytes = fromBase64(pcm); } catch { throw new HttpError(400, '录音格式无效。'); }
  const seconds = bytes.length / BYTES_PER_SECOND;
  // 哈希在开始评测时就定下了：中途换一段录音交上来会被挡住。
  if (bytes.length % 2 || seconds < 1 || seconds > maxSeconds || Math.abs(seconds - job.duration) > 0.04 || await sha256Hex(bytes) !== job.audio_hash) throw new HttpError(409, '声音数据与本轮录音不一致。');
  return bytes;
}

// 三家分工：先看 Azure 的识别事件完不完整，过了再请模型听整段录音。
async function assessWithAzure(ctx, { job, taskType, body, audio, seconds }) {
  const { maxSeconds, contentOnly } = TASK_TYPES[taskType];
  const evidence = assessEvidence({ events: body.events, processing: body.processing, audio, runId: job.id, audioHash: job.audio_hash, maxSeconds, shortAnswer: taskType === 'asq', diagnosticOnly: !!contentOnly });
  // 只开了免费的基础评测；冒出韵律、内容这类附加项，说明设置被改过，可能在计费，先停下来。
  if (evidence.paidExtrasReturned) Object.assign(evidence, { status: 'needs-review', accuracy: null, fluency: null, reason: '返回了未启用的附加声音功能，本轮停止计分。' });
  if (evidence.status === 'scored') evidence.soundBands = assessBands(evidence);

  const missedSpeech = onlyMissedSpeech(evidence);
  if (evidence.status === 'scored' || missedSpeech) {
    await listenToRecording(ctx, { evidence, pcmBase64: body.pcm, seconds, taskType, jobId: job.id });
    if (missedSpeech) acceptListenedGap(evidence);
  }
  return evidence;
}

// loadTask(评测编号) 取本轮题目快照，loadPicture(评测编号, 题目) 取看图题的图：只有“只用 Astra”时在这一步就要用到。
export async function receiveSpeech(ctx, request, account, { loadTask, loadPicture }) {
  const { env } = ctx, body = await readJson(request, 7000000);
  if (typeof body.id !== 'string') throw new HttpError(400, '缺少评测编号。');
  const job = await env.DB.prepare('SELECT * FROM speaking_jobs WHERE id = ? AND user_id = ?').bind(body.id, account.id).first();
  if (!job) throw new HttpError(404, '没有找到本轮录音。');
  if (Date.now() - Date.parse(job.created_at) > 24 * 3600000) throw new HttpError(409, '本轮请求已经过期，请重新评测录音。');
  if (job.status !== 'speech') throw new HttpError(409, '本轮声音证据已经封存。');

  const taskType = job.question_key.split(':')[0];
  const bytes = await readRecording(body, job, TASK_TYPES[taskType].maxSeconds), seconds = bytes.length / BYTES_PER_SECOND;
  if (!Array.isArray(body.events) || body.events.length > 600 || !body.processing || JSON.stringify(body.events).length > 1200000) throw new HttpError(400, '声音事件数据不完整或过大。');

  // 断网重发同一份数据：直接给回已存的结果，不重复听、不重复收费。
  const existing = await getEvidence(env, job.id);
  if (existing) {
    if (JSON.stringify([existing.rawEvents, existing.processing]) !== JSON.stringify([body.events, body.processing])) throw new HttpError(409, '重复请求的声音事件不同。');
    return json(publicEvidence(existing));
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), samples = new Float32Array(bytes.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
  const audio = { ...analyzeSamples(samples, 16000), duration: seconds };
  const evidence = astraOnly(env)
    ? await assessWithAstra(ctx, { job, task: await loadTask(job.id), loadPicture, body, audio, seconds })
    : await assessWithAzure(ctx, { job, taskType, body, audio, seconds });
  const saved = await env.DB.prepare('INSERT OR IGNORE INTO speaking_evidence (job_id, evidence_json, created_at) VALUES (?, ?, ?)').bind(job.id, JSON.stringify(evidence), new Date().toISOString()).run();
  if (!saved.meta?.changes) throw new HttpError(409, '本轮声音证据已被另一请求保存，请重新读取记录。');
  return json(publicEvidence(evidence));
}
