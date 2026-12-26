// 边录边识别：开口时就把声音实时送去识别，停录后约 1 秒就有完整结果，不用再把整段录音传一遍（省 15 秒以上）。
// 同时在本机留一份 16 kHz、16 位的同一份声音：哈希、上传、回听位置都以它为准。
// 哪一步失败都不影响录音本身：stop() 给出 speech: null，评分流程会改用整段识别。
//
//   const live = prepareLiveTake({ stream, maxSeconds });  // 拿到麦克风后马上建声音通路，先不收
//   recorder.start(); live?.begin();                       // 真正开录时开始收
//   const take = live?.stop();                             // 停录时收尾，返回 Promise，交给 runScoring({ live: take })
import { analyzeSamples } from '../shared/audio-activity.js';
import { SAMPLE_RATE, resampler, sha256Hex, toFloats, toPcm16 } from './pcm.js';
import { authorize, quotaIsLow } from './api.js';
import { loadSdk, openRecognition } from './speech-service.js';

// 最多等这么久；先等到了就把计时器清掉。
const within = (ms, promise) => {
  let timer;
  return Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, ms); })]).finally(() => clearTimeout(timer));
};
const MAX_FINALIZE_MS = 10000; // 停录后最多等识别服务收尾这么久

export function prepareLiveTake({ stream, maxSeconds }) {
  if (!stream || !globalThis.AudioContext || !globalThis.AudioWorkletNode) return null; // 老浏览器：录完再整段识别
  const chunks = [];
  let samples = 0, capturing = false, stopped = false;
  let context, source, node, sink, resample = null, flushed = null;
  let push = null, recognition = null, problem = null, quotaLow = false;
  // 开头对齐：录音文件和这份声音必须从同一刻开始，回听位置才准。startFrame 是开录那一刻在声音时钟上的帧号。
  let startFrame = NaN, beganAt = 0, aligned = false;

  const graph = (async () => {
    try {
      context = new AudioContext({ sampleRate: SAMPLE_RATE });
      source = context.createMediaStreamSource(stream);
    } catch { // 有的浏览器不允许麦克风和 AudioContext 采样率不同：退回默认采样率，自己换算
      await context?.close().catch(() => {});
      context = new AudioContext();
      source = context.createMediaStreamSource(stream);
    }
    if (context.sampleRate !== SAMPLE_RATE) resample = resampler(context.sampleRate);
    if (context.state === 'suspended') await context.resume().catch(() => {});
    await context.audioWorklet.addModule('/client/capture-worklet.js');
    node = new AudioWorkletNode(context, 'speaking-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = ({ data }) => (data.type === 'audio' ? receive(data.samples, data.frame) : flushed?.());
    sink = context.createGain(); // 必须接到输出才会运转；音量调到 0，不会听到自己的声音
    sink.gain.value = 0;
    source.connect(node); node.connect(sink); sink.connect(context.destination);
    // 通路比开录晚建好：按已经过去的时间倒推开录的帧号，第一段前面会补上相应的静音。
    if (capturing && Number.isNaN(startFrame)) startFrame = context.currentTime * context.sampleRate - (performance.now() - beganAt) / 1000 * context.sampleRate;
  })();
  graph.catch(() => {});
  const connection = Promise.all([authorize(), loadSdk()]); // 准备阶段就取好授权和组件，开口时不用等
  connection.catch(() => {});

  function receive(floats, frame) {
    if (!capturing || stopped) return;
    if (!aligned && Number.isFinite(startFrame)) {
      const lead = Math.round(startFrame - frame); // 正数：这段开头是开录之前的声音，裁掉；负数：漏了开头，补静音
      if (lead >= floats.length) return;
      if (lead > 0) floats = floats.subarray(lead);
      else if (lead < 0) {
        const padded = new Float32Array(Math.min(-lead, context.sampleRate * 2) + floats.length);
        padded.set(floats, padded.length - floats.length);
        floats = padded;
      }
      aligned = true;
    }
    const pcm = toPcm16(resample ? resample(floats) : floats);
    if (!pcm.length || samples + pcm.length > (maxSeconds + 1) * SAMPLE_RATE) return;
    chunks.push(pcm);
    samples += pcm.length;
    push?.write(pcm.buffer);
  }

  async function connect() {
    const [authorization, sdk] = await connection;
    if (stopped) return;
    if (quotaIsLow(authorization)) { quotaLow = true; throw new Error('本月免费识别时长快用完了'); }
    push = sdk.AudioInputStream.createPushStream(sdk.AudioStreamFormat.getWaveFormatPCM(SAMPLE_RATE, 16, 1));
    for (const pcm of chunks) push.write(pcm.buffer); // 连上之前已经录到的部分补送
    recognition = openRecognition(sdk, authorization, sdk.AudioConfig.fromStreamInput(push), { mode: 'live' });
  }

  function begin() {
    if (capturing || stopped) return;
    capturing = true;
    beganAt = performance.now();
    if (node) startFrame = context.currentTime * context.sampleRate;
    connect().catch(error => { problem = error?.message || '识别没有连上'; });
  }

  function teardown() {
    stopped = true;
    capturing = false;
    for (const part of [source, node, sink]) try { part?.disconnect(); } catch { /* 还没接上 */ }
    if (node) node.port.onmessage = null;
    context?.close().catch(() => {});
  }

  function cancel() {
    teardown();
    try { push?.close(); } catch { /* 已经关了 */ }
    recognition?.finish('cancelled', 'cancelled');
  }

  let stopping = null;
  const stop = () => (stopping ??= collect());
  async function collect() {
    if (!capturing) { cancel(); return null; }
    if (node) { // 取回音频线程里还没交出来的最后一小段，最多等 0.3 秒
      const flushing = new Promise(resolve => { flushed = resolve; });
      node.port.postMessage('flush');
      await within(300, flushing);
    }
    teardown();
    let speech = null;
    if (recognition) {
      recognition.processing.submittedSeconds = samples / SAMPLE_RATE;
      push.close();
      await within(MAX_FINALIZE_MS, recognition.done);
      recognition.finish('timeout', 'timeout'); // 已经正常结束的话，这句不起作用
      problem ??= recognition.processing.error;
      if (recognition.processing.endedNormally && recognition.events.length) speech = { events: recognition.events, processing: recognition.processing };
    }
    if (samples < SAMPLE_RATE) return { ok: false, quotaLow, reason: 'too-short' };
    const pcm = new Int16Array(samples);
    let at = 0;
    for (const chunk of chunks) { pcm.set(chunk, at); at += chunk.length; }
    return {
      ok: true, pcm: pcm.buffer, hash: await sha256Hex(pcm.buffer), quotaLow, speech, problem: speech ? null : problem || '识别没有连上',
      audio: { ...analyzeSamples(toFloats(pcm.buffer), SAMPLE_RATE), duration: samples / SAMPLE_RATE },
    };
  }

  return { begin, stop, cancel };
}
