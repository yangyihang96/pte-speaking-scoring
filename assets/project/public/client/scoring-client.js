// 评分流程（浏览器端）：准备声音 → 识别 → 交证据 → 评内容。
// 每一步的结果都存在服务器上，断在哪一步都能用 resumeScoring() 接着评，不重复识别、不重复收费。
//
// 三个入口：runScoring 评一次；resumeScoring 接着评上次没评完的；rescoreContent 用户改了听写文字后只重评内容。
// 回调：onStage(文字) 进度；onResult(结果) 每有新进展就给一次；onCheckpoint(记录或 null) 存下来就能断点续评，null 表示不用续了。
// isCurrent() 返回 false（换题了、退出登录了）就停下，不再往下花钱。
import { analyzeSamples } from '../shared/audio-activity.js';
import { EVIDENCE_VERSION, RUBRIC_VERSION, TASK_TYPES } from '../shared/policy.js';
import { SAMPLE_RATE, sha256Hex, toBase64, toPcm16 } from './pcm.js';
import { api, authorize } from './api.js';
import { loadSdk, passesIntegrity, recognizeRecording } from './speech-service.js';

const nothing = () => {};
const versions = { scoringPolicy: RUBRIC_VERSION, evidenceVersion: EVIDENCE_VERSION };

// 声音太短、没说话、爆音，都在花钱之前拦下。短答题本来就只有一两个词，门槛低一些。
function goodEnough(audio, taskType) {
  const { maxSeconds } = TASK_TYPES[taskType];
  if (!(audio?.duration >= 1 && audio.duration <= maxSeconds)) return false;
  return taskType === 'asq' ? audio.rms > 0.003 && audio.speechSeconds >= 0.1 && audio.clippingRatio < 0.1 : audio.reliable && audio.speechSeconds >= 0.5;
}

// 把录音文件（webm、m4a、mp3……）解码成统一的 16 kHz 单声道。
export async function prepareRecording(blob, taskType) {
  const { maxSeconds } = TASK_TYPES[taskType];
  if (!blob?.size || blob.size > 12000000) throw new Error('没有可读取的录音，或录音太大。');
  const context = new AudioContext();
  let decoded;
  try { decoded = await context.decodeAudioData(await blob.arrayBuffer()); } finally { await context.close(); }
  if (!(decoded.duration >= 1 && decoded.duration <= maxSeconds)) throw new Error(`本题支持 1–${maxSeconds} 秒的录音；超长的不会截断送评。`);
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * SAMPLE_RATE), SAMPLE_RATE), source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0), pcm = toPcm16(samples).buffer;
  const audio = { ...analyzeSamples(samples, SAMPLE_RATE), duration: samples.length / SAMPLE_RATE };
  if (!goodEnough(audio, taskType)) throw new Error('没有检测到足够的说话声，请检查麦克风后重录；这次没有调用 AI。');
  return { pcm, audio, hash: await sha256Hex(pcm) };
}

// engine 是服务器用的评分方式（/api/tasks 会告诉页面）：standard 要先由 Azure 识别；astra 只用 gpt-6.3-astra，录音直接交给服务器，这里不加载识别服务。
export async function runScoring({ taskType, questionId, engine = 'standard', live = null, getBlob = null, requestId = crypto.randomUUID(), onStage = nothing, onResult = nothing, onCheckpoint = nothing, isCurrent = () => true }) {
  const started = Date.now(), solo = engine === 'astra';
  let prepared = null, speech = solo ? { events: [], processing: { mode: 'astra' } } : null;
  // live 来自“录完自动评分”。免费识别快用完时停在这里：录音照存，要不要评由用户自己点。
  const take = await Promise.resolve(live).catch(() => null);
  if (take?.quotaLow) throw new Error('本月免费识别快用完了，这一轮没有自动评分；需要时可以手动点评测。');
  if (take?.ok && goodEnough(take.audio, taskType)) {
    prepared = take;
    if (!solo && passesIntegrity(take.speech, take, taskType)) speech = take.speech;
  }
  if (!prepared) {
    onStage('正在读取录音…');
    prepared = await prepareRecording(await getBlob(), taskType);
  }
  if (!isCurrent()) return null;

  let sdk = null;
  if (!speech) {
    const [loaded, status] = await Promise.all([loadSdk(), api('status')]);
    if (!status.enabled) throw new Error(status.reason || 'AI 评分还没有开启。');
    sdk = loaded;
    if (!isCurrent()) return null;
  }
  const identity = { taskType, questionId, audioHash: prepared.hash, duration: prepared.audio.duration };
  const checkpoint = { ...identity, requestId };
  onCheckpoint(checkpoint);
  onStage(solo ? '正在登记这一轮…' : speech ? '录音已识别，正在保存声音证据…' : '正在识别整段录音…');
  const job = await api('start', { ...versions, ...identity, requestId, engine, ...(speech ? { tokenless: true } : {}) });
  checkpoint.jobId = job.id;
  onCheckpoint(checkpoint);
  if (!isCurrent()) return null;
  if (job.cached || job.resume) {
    // 这段录音 10 分钟内已经登记过一轮。声音证据存下来了就接着评；还没有（多半是上次交录音时断网了），就用同一个编号把录音再交一次。
    const saved = await api('result', { id: job.id });
    if (saved.evidence || saved.jobStatus !== 'speech') return resumeScoring({ checkpoint, saved, onStage, onResult, onCheckpoint, isCurrent });
    if (!isCurrent()) return null;
  }

  speech ??= await recognizeRecording(sdk, job.token ? job : await authorize(), prepared, taskType, onStage);
  if (!isCurrent()) return null;
  onStage(solo ? '录音已交给模型，正在听写和评分…' : '正在听整段录音：听写文字，评发音和流利度…');
  let evidence;
  try { evidence = await api('speech', { id: job.id, pcm: toBase64(prepared.pcm), ...speech }); } catch (error) {
    // 502 是服务器明说这一步没做成、什么都没存：没有可恢复的东西，别留着“恢复”按钮。再点评测会接着同一轮。
    if (error.status === 502) onCheckpoint(null);
    throw error;
  }
  const heard = Date.now();
  const result = {
    scoringPolicy: RUBRIC_VERSION, ...identity, jobId: job.id, jobStatus: 'speech', assessedAt: new Date().toISOString(),
    status: evidence.status === 'scored' ? 'speech-only' : 'needs-evidence-review', evidence, content: null, error: null,
  };
  if (!isCurrent()) return null;
  onResult(result);
  if (evidence.status !== 'scored') { onCheckpoint(null); return result; }

  onStage('声音证据已保存，正在核对回答内容…');
  const done = await judgeContent(result, { transcript: evidence.transcript });
  done.timing = { engine, live: !solo && !sdk, soundMs: heard - started, contentMs: Date.now() - heard }; // 本机计时，用来核对快慢
  if (isCurrent()) { onResult(done); if (done.status === 'complete') onCheckpoint(null); }
  return done;
}

// 评内容失败时保留声音证据和原因，不抛错：页面上仍然能看到已经评好的部分。
async function judgeContent(result, payload) {
  try {
    return { ...result, content: await api('content', { id: result.jobId, ...payload }), status: 'complete', jobStatus: 'complete', error: null };
  } catch (error) {
    return { ...result, error: error.message };
  }
}

// saved：刚读过这一轮的结果就传进来，省一次往返。
export async function resumeScoring({ checkpoint, saved = null, onStage = nothing, onResult = nothing, onCheckpoint = nothing, isCurrent = () => true }) {
  onStage('正在读取已经保存的结果…');
  saved ??= await api('result', checkpoint.jobId ? { id: checkpoint.jobId } : { requestId: checkpoint.requestId });
  if (saved.taskType !== checkpoint.taskType || saved.questionId !== checkpoint.questionId || saved.audioHash !== checkpoint.audioHash) throw new Error('保存的结果和这段录音对不上，已停止恢复。');
  if (!saved.evidence) throw new Error(saved.error || '声音结果还没有存下来。如果原来的页面还在评，请等一下；否则请重新评测这段录音，会接着这一轮再交一次。');
  let result = saved;
  const corrected = checkpoint.transcript; // 用户改过听写文字的那种
  // 上次内容没评成：沿用已存的声音证据另开一轮，只重评内容。
  if (saved.jobStatus === 'failed' && saved.evidence.status === 'scored') {
    const requestId = crypto.randomUUID();
    const job = await api('start', { ...versions, requestId, contentOnly: true, previousJobId: saved.jobId, taskType: saved.taskType, questionId: saved.questionId, audioHash: saved.audioHash });
    onCheckpoint({ ...checkpoint, requestId, jobId: job.id });
    result = { ...saved, jobId: job.id, jobStatus: 'speech', status: 'speech-only', error: null };
  }
  if (result.jobStatus === 'speech' && result.evidence.status === 'scored' && isCurrent()) {
    onStage('声音证据已找回，正在核对回答内容…');
    result = await judgeContent(result, corrected ? { transcript: corrected, transcriptSource: 'manual', transcriptConfirmed: true } : { transcript: result.evidence.transcript });
  }
  if (isCurrent()) {
    onResult(result);
    if (result.status === 'complete' || result.evidence.status !== 'scored') onCheckpoint(null);
    else if (result.jobStatus === 'content') onStage('内容还在评，过一会儿再点恢复；不会重复提交。');
  }
  return result;
}

// 听写有错时：用户回听、改好、勾选确认，然后只重评内容。声音分沿用原录音的，不再识别一次。
export async function rescoreContent({ previous, transcript, onStage = nothing, onResult = nothing, onCheckpoint = nothing, isCurrent = () => true }) {
  const text = String(transcript || '').trim(), { taskType, questionId, audioHash, duration } = previous;
  if (!/[a-z0-9]/i.test(text) || text.length > 10000) throw new Error('请填写录音里实际说出的英文。');
  if (previous.evidence?.status !== 'scored') throw new Error('这次评测没有可用的声音证据，请先重新评测这段录音。');
  onStage('按改过的文字重新核对内容；声音沿用原来的…');
  const identity = { taskType, questionId, audioHash }, requestId = crypto.randomUUID();
  const checkpoint = { ...identity, duration, requestId, transcript: text };
  onCheckpoint(checkpoint);
  const job = await api('start', { ...versions, ...identity, requestId, contentOnly: true, previousJobId: previous.jobId });
  checkpoint.jobId = job.id;
  onCheckpoint(checkpoint);
  const result = await judgeContent({ ...previous, jobId: job.id, jobStatus: 'speech', status: 'speech-only', content: null, assessedAt: new Date().toISOString() },
    { transcript: text, transcriptSource: 'manual', transcriptConfirmed: true });
  if (isCurrent()) { onResult(result); if (result.status === 'complete') onCheckpoint(null); }
  return result;
}
