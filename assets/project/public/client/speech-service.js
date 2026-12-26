// Azure 语音识别 + 发音评测。浏览器直接连 Azure，用的是几分钟就过期的授权，看不到密钥。
// 边录边识别（live-take.js）和整段识别共用 openRecognition()：设置完全一样，两条路的结果才能用同一套标准检查。
import { analyzeSamples } from '../shared/audio-activity.js';
import { assessEvidence } from '../shared/speech-evidence.js';
import { TASK_TYPES } from '../shared/policy.js';
import { BYTES_PER_SECOND, SAMPLE_RATE, toFloats, wavFile } from './pcm.js';

let sdkPromise = null;
export function loadSdk() {
  if (globalThis.SpeechSDK) return Promise.resolve(globalThis.SpeechSDK);
  sdkPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/speech-sdk.js'; // npm run sdk 复制过来的
    script.onload = () => (globalThis.SpeechSDK ? resolve(globalThis.SpeechSDK) : reject(new Error('发音组件没有加载成功。')));
    script.onerror = () => { sdkPromise = null; reject(new Error('发音组件没有加载成功，请检查网络后重试。')); };
    document.head.append(script);
  });
  return sdkPromise;
}

// 开一次连续识别。出错、中断、超时都记进 processing 而不抛错，由完整性检查统一拦下。
export function openRecognition(sdk, { token, region }, audioConfig, { mode, unthrottledMs = 0, onHeard = () => {} } = {}) {
  const config = sdk.SpeechConfig.fromAuthorizationToken(token, region);
  config.speechRecognitionLanguage = 'en-US';
  config.outputFormat = sdk.OutputFormat.Detailed;
  // SDK 默认用 data: 脚本开计时线程，会被内容安全策略拦下，识别就永远不结束。关掉它，不要去放宽策略。
  config.setProperty(sdk.PropertyId.WebWorkerLoadType, 'off');
  config.setProperty(sdk.PropertyId.Recognizer_StopTimeoutMs, '3000');
  if (unthrottledMs) config.setProperty('SPEECH-TransmitLengthBeforThrottleMs', String(unthrottledMs)); // 官方就是这么拼的
  sdk.SpeechRecognizer.enableTelemetry(false);

  const recognizer = new sdk.SpeechRecognizer(config, audioConfig);
  // 参考文本留空（自由说话）、精确到音素、不算漏读多读。不加韵律和内容附加项：要另外收费，也和自己的评分重复。
  new sdk.PronunciationAssessmentConfig('', sdk.PronunciationAssessmentGradingSystem.HundredMark, sdk.PronunciationAssessmentGranularity.Phoneme, false).applyTo(recognizer);

  const events = [], processing = { mode, started: false, endedNormally: false, submittedSeconds: 0, sessionId: null, termination: null, error: null };
  let ended = false, settle;
  const done = new Promise(resolve => { settle = resolve; });
  const finish = (error, termination) => {
    if (ended) return;
    ended = true;
    Object.assign(processing, { endedNormally: !error, error: error || null, termination });
    try { recognizer.stopContinuousRecognitionAsync(() => recognizer.close(), () => recognizer.close()); } catch { /* 已经关了 */ }
    settle({ events, processing });
  };
  recognizer.recognized = (_, { result }) => {
    const heard = result.reason === sdk.ResultReason.RecognizedSpeech;
    if (ended || (!heard && result.reason !== sdk.ResultReason.NoMatch)) return;
    try {
      const raw = result.properties.getProperty(sdk.PropertyId.SpeechServiceResponse_JsonResult);
      const payload = raw ? JSON.parse(raw) : { Id: result.resultId, Offset: result.offset, Duration: result.duration, RecognitionStatus: 'NoMatch' };
      events.push({ type: heard ? 'final' : 'nomatch', sessionId: processing.sessionId, resultId: result.resultId, payload });
      onHeard((payload.Offset + payload.Duration) / 1e7);
    } catch { finish('invalid-response', 'invalid-response'); }
  };
  recognizer.canceled = (_, event) => {
    const reachedEnd = event.reason === sdk.CancellationReason.EndOfStream;
    finish(reachedEnd ? null : 'canceled:' + event.errorCode, reachedEnd ? 'end-of-stream' : 'canceled');
  };
  recognizer.sessionStarted = (_, event) => { processing.started = true; processing.sessionId = event?.sessionId || null; };
  recognizer.sessionStopped = () => finish(null, 'session-stopped');
  recognizer.startContinuousRecognitionAsync(() => {}, () => finish('start-failed', 'start-failed'));
  return { events, processing, done, finish };
}

// ---------- 整段识别 ----------

function recognizeWhole(sdk, authorization, pcm, onStage, fast) {
  const seconds = pcm.byteLength / BYTES_PER_SECOND, ms = seconds * 1000, isLong = ms > 45000;
  // 快速通道卡住时要尽快改回标准速度，等待时间设得短。
  const firstWait = fast ? Math.max(30000, ms * 0.7 + 10000) : Math.max(100000, ms + 60000);
  let timer = null, furthest = 0;
  const wait = limit => { clearTimeout(timer); timer = setTimeout(() => recognition.finish('timeout', 'timeout'), limit); };
  const recognition = openRecognition(sdk, authorization, sdk.AudioConfig.fromWavFileInput(wavFile(pcm)), {
    mode: fast ? 'fast' : 'standard',
    // SDK 默认只有前 5 秒不限速，之后按 2 倍实时上传，40 秒录音光上传就要约 17 秒；快速通道让整段都不限速。
    unthrottledMs: fast ? Math.ceil(ms) + 1000 : 0,
    onHeard: end => {
      // 标签页切到后台时长录音会传得慢：有进展就续时，另有封顶时间防止一直挂着。
      if (isLong && end > furthest && end <= seconds + 0.25) { furthest = end; wait(fast ? firstWait : 100000); }
      onStage(`已识别到第 ${Math.round(end)} 秒…`);
    },
  });
  recognition.processing.submittedSeconds = seconds;
  wait(firstWait);
  const cap = isLong ? setTimeout(() => recognition.finish('timeout', 'hard-timeout'), ms * 3 + 60000) : null;
  return recognition.done.finally(() => { clearTimeout(timer); clearTimeout(cap); });
}

// 服务器最后还会用同一段代码再检查一遍；这里先查，是为了结果不完整时能马上重新识别，不用等用户点。
export function passesIntegrity(speech, { pcm, hash }, taskType) {
  if (!speech?.processing?.endedNormally || !speech.events?.length) return false;
  const { maxSeconds, contentOnly } = TASK_TYPES[taskType];
  const audio = { ...analyzeSamples(toFloats(pcm), SAMPLE_RATE), duration: pcm.byteLength / BYTES_PER_SECOND };
  const evidence = assessEvidence({ ...speech, audio, runId: 'check', audioHash: hash, maxSeconds, shortAnswer: taskType === 'asq', diagnosticOnly: !!contentOnly });
  return evidence.status === 'scored' && !evidence.paidExtrasReturned;
}

// 快速通道累计两次“它没通过、标准速度通过了”，说明是它自己的问题：7 天内不再用。只记在这台设备上。
const OFF_UNTIL = 'speaking-fast-lane-off-until', STRIKES = 'speaking-fast-lane-strikes';
const store = { get: key => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } }, set: (key, value) => { try { localStorage.setItem(key, String(value)); } catch { /* 无痕模式 */ } } };

export async function recognizeRecording(sdk, authorization, prepared, taskType, onStage = () => {}) {
  const fastAllowed = store.get(OFF_UNTIL) <= Date.now();
  if (fastAllowed) {
    const fast = await recognizeWhole(sdk, authorization, prepared.pcm, onStage, true);
    if (passesIntegrity(fast, prepared, taskType)) { store.set(STRIKES, 0); return fast; }
    onStage('快速识别的结果不完整，改用标准速度重新识别…');
    await new Promise(resolve => setTimeout(resolve, 500)); // 免费档同一时间只允许一路识别，等上一路关干净
  }
  const standard = await recognizeWhole(sdk, authorization, prepared.pcm, onStage, false);
  if (fastAllowed && passesIntegrity(standard, prepared, taskType)) {
    const secondStrike = store.get(STRIKES) >= 1;
    store.set(STRIKES, secondStrike ? 0 : 1);
    if (secondStrike) store.set(OFF_UNTIL, Date.now() + 7 * 86400000);
  }
  return standard;
}
