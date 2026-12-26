// 浏览器端：把真的客户端代码接到真的接口代码上跑，只有麦克风、Azure SDK 和三家模型是假的。
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { TASK_TYPES, scoreTotal } from '../public/shared/policy.js';
import { sampleFlaws, sampleLiveResult, sampleTake } from '../public/dev/sample-take.js';
import { rescoreContent, resumeScoring, runScoring } from '../public/client/scoring-client.js';
import { prepareLiveTake } from '../public/client/live-take.js';
import { escapeHtml, outcome, renderResult } from '../public/client/result-view.js';
import { resampler } from '../public/client/pcm.js';
import { mockFetch } from '../src/dev/mock-providers.js';
import { hashOf, listenSays, mockJudgement, sampleTasks, scoringApp, take } from './helpers.mjs';

const DI = { taskType: 'di', questionId: 'riverton-commute' };
const TEXT = sampleTasks().find(t => t.type === 'di').sampleAnswer;
const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
beforeEach(() => storage.clear());

// 让页面代码里的 fetch('/api/speaking/…') 直接打到测试里的接口。两种断网各断一次：
// lose 里的路径“服务器处理完了，回复丢在路上”；drop 里的路径“请求根本没送到”。
function connect(app, { lose = [], drop = [] } = {}) {
  const seen = [], cut = (list, path) => { if (list.includes(path)) { list.splice(list.indexOf(path), 1); throw new TypeError('network'); } };
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace('/api/speaking/', '');
    seen.push(path);
    cut(drop, path);
    const { status, data } = await app.call(path, init.body ? JSON.parse(init.body) : undefined);
    cut(lose, path);
    return Response.json(data, { status });
  };
  return seen;
}

// 假的 Azure SDK：听到什么由 script 决定，一次识别用掉一份。
function fakeSdk(script) {
  const log = { modes: [], pushed: 0 };
  const deliver = recognizer => {
    const { events = [], processing } = script.shift() || { processing: { endedNormally: false } };
    for (const event of events) recognizer.recognized(null, { result: { reason: 1, resultId: event.resultId, properties: { getProperty: () => JSON.stringify(event.payload) } } });
    if (processing.endedNormally) recognizer.sessionStopped(); else recognizer.canceled(null, { reason: 9, errorCode: 4 });
  };
  let active = null;
  globalThis.SpeechSDK = {
    SpeechConfig: { fromAuthorizationToken: () => ({ setProperty: (key, value) => { if (key === 'SPEECH-TransmitLengthBeforThrottleMs') log.fast = value; } }) },
    PropertyId: {}, OutputFormat: {}, ResultReason: { RecognizedSpeech: 1, NoMatch: 2 }, CancellationReason: { EndOfStream: 3 },
    PronunciationAssessmentGradingSystem: {}, PronunciationAssessmentGranularity: {}, PronunciationAssessmentConfig: class { applyTo() {} },
    AudioStreamFormat: { getWaveFormatPCM: () => ({}) },
    AudioInputStream: { createPushStream: () => ({ write: buffer => { log.pushed += buffer.byteLength; }, close: () => { if (script.length) queueMicrotask(() => deliver(active)); } }) },
    AudioConfig: { fromWavFileInput: file => ({ file }), fromStreamInput: () => ({}) },
    SpeechRecognizer: class {
      static enableTelemetry() {}
      constructor(config, audio) { this.audio = audio; active = this; }
      startContinuousRecognitionAsync() {
        this.sessionStarted(null, { sessionId: 'fake' });
        if (this.audio.file) { log.modes.push(log.fast ? 'fast' : 'standard'); log.fast = null; queueMicrotask(() => deliver(this)); }
      }
      stopContinuousRecognitionAsync(done) { done(); }
      close() {}
    },
  };
  return log;
}

test('边录边识别成功：start → speech → content 三步就完，不用再传一遍录音', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) }), seen = connect(app), checkpoints = [], shown = [];
  const result = await runScoring({ ...DI, live: sampleLiveResult(TEXT), getBlob: () => assert.fail('不该读录音文件'), onCheckpoint: c => checkpoints.push(c), onResult: r => shown.push(r.status) });
  assert.deepEqual(seen, ['start', 'speech', 'content']);
  assert.deepEqual(shown, ['speech-only', 'complete']);
  assert.equal(checkpoints.at(-1), null);
  assert.ok(scoreTotal(result).score > 0);
  assert.equal(result.timing.live, true);
});

test('内容那一步断网：声音结果还在，恢复时直接读到已评好的结果，不重复收费', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) });
  connect(app, { lose: ['content'] });
  let checkpoint = null;
  const broken = await runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 2 }), onCheckpoint: c => { checkpoint = c; } });
  assert.match(broken.error, /恢复本轮评测/);
  assert.equal(scoreTotal(broken).score, null);
  const seen = connect(app), result = await resumeScoring({ checkpoint, onCheckpoint: c => { checkpoint = c; } });
  assert.deepEqual(seen, ['result']);
  assert.ok(scoreTotal(result).score > 0);
  assert.equal(checkpoint, null);
  assert.deepEqual([app.calls.listen.length, app.calls.claude.length], [1, 1]);
});

test('声音那一步断网、评测编号也没留住：凭请求编号照样找回来', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) });
  connect(app, { lose: ['speech'] });
  let checkpoint = null;
  await assert.rejects(runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 3 }), onCheckpoint: c => { checkpoint = c; } }), /恢复本轮评测/);
  const seen = connect(app), result = await resumeScoring({ checkpoint: { ...checkpoint, jobId: undefined } });
  assert.deepEqual(seen, ['result', 'content']);
  assert.ok(scoreTotal(result).score > 0);
  assert.equal(app.calls.listen.length, 1);
});

test('录音在路上断了、服务器没收到：重新评测就接着同一轮补交，不会卡在“声音结果还没有存下来”', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) }), live = () => sampleLiveResult(TEXT, { salt: 8 });
  connect(app, { drop: ['speech'] });
  await assert.rejects(runScoring({ ...DI, live: live() }), /恢复本轮评测/);
  const seen = connect(app), result = await runScoring({ ...DI, live: live() });
  assert.deepEqual(seen, ['start', 'result', 'speech', 'content']);
  assert.ok(scoreTotal(result).score > 0);
  assert.equal(app.calls.listen.length, 1);
  assert.equal(app.DB.raw.prepare('SELECT COUNT(*) AS n FROM speaking_jobs').get().n, 1, '还是同一轮，不多占次数');
});

test('评内容评到一半断了：5 分钟内先等着，过了就沿用声音证据只重评内容', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) }), stages = [];
  connect(app, { lose: ['content'] });
  let checkpoint = null;
  await runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 9 }), onCheckpoint: c => { checkpoint = c; } });
  // 改成“还停在评内容”的样子，就像 Worker 跑到一半被掐掉。
  const stuckFor = minutes => app.DB.raw.prepare("UPDATE speaking_jobs SET status = 'content', result_json = ? WHERE id = ?")
    .run(JSON.stringify({ startedAt: new Date(Date.now() - minutes * 60000).toISOString() }), checkpoint.jobId);
  stuckFor(4);
  let seen = connect(app), result = await resumeScoring({ checkpoint, onStage: text => stages.push(text) });
  assert.deepEqual([seen, scoreTotal(result).score, outcome(result)], [['result'], null, '']);
  assert.match(stages.at(-1), /还在评/);
  stuckFor(6);
  seen = connect(app);
  result = await resumeScoring({ checkpoint });
  assert.deepEqual(seen, ['result', 'start', 'content']);
  assert.ok(scoreTotal(result).score > 0);
  assert.equal(app.calls.listen.length, 1);
});

test('内容评分失败后恢复：沿用声音证据，只重评内容', async () => {
  let down = true;
  const app = scoringApp({ listen: listenSays(TEXT), claude: () => (down ? Response.json({ error: { type: 'billing_error' } }, { status: 402 }) : undefined) });
  connect(app);
  let checkpoint = null;
  const failed = await runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 4 }), onCheckpoint: c => { checkpoint = c; } });
  assert.match(failed.error, /余额/);
  down = false;
  const next = scoringApp({ listen: listenSays(TEXT) }); // 同一个库，换成正常的 Claude
  next.env.DB = app.env.DB;
  const seen = connect(next), result = await resumeScoring({ checkpoint });
  assert.deepEqual(seen, ['result', 'start', 'content']);
  assert.ok(scoreTotal(result).score > 0);
  assert.equal(next.calls.listen.length, 0);
});

test('改听写文字：只重评内容，声音分不变', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) }), seen = connect(app);
  const first = await runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 5 }) }), fixed = TEXT.replace('second place', 'the second place');
  seen.length = 0;
  const second = await rescoreContent({ previous: first, transcript: fixed });
  assert.deepEqual(seen, ['start', 'content']);
  assert.deepEqual([second.content.transcriptSource, second.content.transcript], ['manual', fixed]);
  assert.deepEqual([scoreTotal(second).contributions.pronunciation, app.calls.listen.length], [scoreTotal(first).contributions.pronunciation, 1]);
});

test('边录识别不完整：改用整段识别；快速通道没通过就换标准速度，两次之后停用 7 天', async () => {
  for (const round of [1, 2, 3]) {
    const good = take(TEXT), bad = { ...good, processing: { ...good.processing, endedNormally: false } }, live = await sampleLiveResult(TEXT, { salt: 100 + round });
    const matching = { events: live.speech.events, processing: live.speech.processing };
    const log = fakeSdk(round < 3 ? [bad, matching] : [matching]);
    connect(scoringApp({ listen: listenSays(TEXT) }));
    const result = await runScoring({ ...DI, live: { ...live, speech: null } });
    assert.deepEqual(log.modes, round < 3 ? ['fast', 'standard'] : ['standard'], `第 ${round} 次`);
    assert.ok(scoreTotal(result).score > 0);
  }
});

test('整段识别的录音在路上断了：补交时另取一次授权，重新识别后接着评', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) }), live = { ...await sampleLiveResult(TEXT, { salt: 110 }) }, { events, processing } = live.speech;
  fakeSdk([{ events, processing }, { events, processing }]);
  connect(app, { drop: ['speech'] });
  await assert.rejects(runScoring({ ...DI, live: { ...live, speech: null } }), /恢复本轮评测/);
  const seen = connect(app), result = await runScoring({ ...DI, live: { ...live, speech: null } });
  assert.deepEqual(seen, ['status', 'start', 'result', 'token', 'speech', 'content']);
  assert.ok(scoreTotal(result).score > 0);
});

test('免费识别快用完：自动评分停下来，一次服务都不调用', async () => {
  const seen = connect(scoringApp());
  await assert.rejects(runScoring({ ...DI, live: { ok: true, quotaLow: true } }), /没有自动评分/);
  assert.deepEqual(seen, []);
});

test('中途换题或退出：不再往下花钱', async () => {
  const app = scoringApp({ listen: listenSays(TEXT) }), seen = connect(app);
  assert.equal(await runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 6 }), isCurrent: () => seen.length < 1 }), null);
  assert.deepEqual([seen, app.calls.listen.length], [['start'], 0]);
});

// ---------- 录音通路 ----------

let clock = 0, usedSeconds = 0, shift = 0;
performance.now = () => clock;
const realNow = Date.now;
Date.now = () => realNow() + shift; // 授权在页面里缓存 8 分钟：往后拨钟就会重新取
const contexts = [], nodes = [];
globalThis.AudioContext = class {
  constructor({ sampleRate = 48000 } = {}) { Object.assign(this, { sampleRate, currentTime: 0, state: 'running', destination: {}, audioWorklet: { addModule: async () => {} } }); contexts.push(this); }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
  async close() {}
};
globalThis.AudioWorkletNode = class {
  constructor() { this.port = { onmessage: null, postMessage: () => queueMicrotask(() => this.port.onmessage?.({ data: { type: 'flushed' } })) }; nodes.push(this); }
  connect() {}
  disconnect() {}
};
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const feed = (node, frame, count, value = 0.25) => node.port.onmessage({ data: { type: 'audio', samples: new Float32Array(count).fill(value), frame } });
function microphone(script = []) {
  shift += 10 * 60000;
  const log = fakeSdk(script);
  globalThis.fetch = async () => Response.json({ token: 't', region: 'australiaeast', azureMonth: { usedSeconds, limitSeconds: 18000 } });
  return log;
}
const heard = { events: [{ resultId: 'r', payload: { Id: 'r' } }], processing: { endedNormally: true } };

test('开头对齐：通路早建好就裁掉开录前的声音，晚建好就补静音', async () => {
  const log = microphone([heard]), live = prepareLiveTake({ stream: {}, maxSeconds: 45 });
  await settle();
  contexts.at(-1).currentTime = 2;
  live.begin();
  await settle();
  feed(nodes.at(-1), 31900, 1600);
  for (let frame = 33500; frame < 65500; frame += 1600) feed(nodes.at(-1), frame, 1600);
  const result = await live.stop();
  assert.equal(new Int16Array(result.pcm).length, 1500 + 32000);
  assert.deepEqual([log.pushed, result.speech.processing.submittedSeconds, result.hash], [result.pcm.byteLength, result.audio.duration, hashOf(result)]);

  microphone([heard]);
  clock = 5000;
  const late = prepareLiveTake({ stream: {}, maxSeconds: 45 });
  late.begin();
  clock = 5100; // 通路晚了 0.1 秒
  await settle();
  feed(nodes.at(-1), 0, 32000);
  const pcm = new Int16Array((await late.stop()).pcm);
  assert.equal(pcm.length, 1600 + 32000);
  assert.ok(pcm.subarray(0, 1600).every(v => v === 0) && pcm[1600] !== 0);
});

test('额度快用完时不送识别，录音照留；太短的不评；没开录就停等于取消', async () => {
  usedSeconds = 17500;
  const log = microphone(), live = prepareLiveTake({ stream: {}, maxSeconds: 45 });
  await settle();
  live.begin();
  await settle();
  feed(nodes.at(-1), 0, 48000);
  const result = await live.stop();
  assert.deepEqual([result.ok, result.quotaLow, result.speech, log.pushed], [true, true, null, 0]);
  usedSeconds = 0;
  microphone([heard]);
  const short = prepareLiveTake({ stream: {}, maxSeconds: 45 });
  await settle();
  short.begin();
  feed(nodes.at(-1), 0, 8000);
  assert.equal((await short.stop()).reason, 'too-short');
  assert.equal(await prepareLiveTake({ stream: {}, maxSeconds: 45 }).stop(), null);
});

test('48 kHz 换算成 16 kHz：长度按比例，电平不变', () => {
  const convert = resampler(48000), out = [];
  for (const size of [...Array(37).fill(128), 64]) out.push(...convert(new Float32Array(size).fill(0.5)));
  assert.ok(Math.abs(out.length - 1600) <= 1);
  assert.ok(out.every(v => Math.abs(v - 0.5) < 1e-6));
});

// ---------- 成绩单 ----------

test('成绩单：该标的都标出来，模型和用户的文字不会变成网页代码', async () => {
  for (const { type, id, sampleAnswer, estimate } of sampleTasks()) {
    connect(scoringApp({ listen: listenSays(sampleAnswer) }));
    const result = await runScoring({ taskType: type, questionId: id, live: sampleLiveResult(sampleAnswer, { salt: 7 }) }), html = renderResult(result, { change: 3 });
    assert.ok(html.includes(`<b data-roll="total">${scoreTotal(result).score}</b>`), type);
    assert.equal(html.includes('估分</span>'), !!estimate);
    assert.match(html, /比上次高 3/);
    assert.deepEqual([outcome(result), html.includes('class="reasons"')], ['评完了。', false]);
    if (type === 'ra') {
      assert.match(html, /真考试（整段）约 \d+ \/ 90/);
      // 听不清的词还没定算不算错：打点线，不和读错的混在一起
      const unsure = structuredClone(result);
      unsure.content.reading.verdicts[0].verdict = 'uncertain';
      assert.deepEqual([html, renderResult(unsure)].map(text => [/读错、多读的词/.test(text), /点线<\/span>听不清/.test(text)]), [[true, false], [false, true]]);
    }
    if (type === 'rs') assert.match(html, /按满分计/);
    if (type === 'di') {
      // 发音差的词又落在说错的句子里：两种记号都要在，不能只剩一种
      const wrong = structuredClone(result);
      wrong.evidence.words.find(w => w.word === 'chart').accuracy = 40;
      wrong.content.claims[0] = { ...wrong.content.claims[0], quote: 'chart', status: 'contradicted' };
      assert.match(renderResult(wrong), /class="word wrong"[^>]*><span class="weak">chart<\/span>/);
    }
    const nasty = structuredClone(result);
    nasty.error = nasty.evidence.transcript = nasty.evidence.words[0].word = '<img src=x onerror=alert(1)>';
    if (nasty.content.claims[0]) nasty.content.claims[0].quote = '<script>1</script>';
    assert.ok(!/<img|<script/.test(renderResult(nasty)));
  }
});

test('没出总分：状态行不说“评完了。”，成绩单把原因一条条列出来', async () => {
  const claude = { ...mockJudgement({ transcript: TEXT }), claims: [{ quote: 'trains are the most popular', status: 'supported', evidence: 'x' }] };
  connect(scoringApp({ listen: listenSays(TEXT), claude }));
  const result = await runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 10 }) }), html = renderResult(result), { reasons } = result.content.decision;
  assert.equal(outcome(result), '评完了，但这一轮没有总分，原因写在成绩单里。');
  assert.ok(reasons.length > 0);
  for (const reason of reasons) assert.ok(html.includes(`<li>${escapeHtml(reason)}</li>`), reason);
  const unheard = { ...result, status: 'needs-evidence-review', content: null, evidence: { ...result.evidence, status: 'needs-review', reason: '识别没有正常完整结束。' } };
  assert.equal(outcome(unheard), '这一轮没有分数。声音待核对：识别没有正常完整结束。');
  assert.deepEqual([outcome(null), outcome({ ...result, error: '余额不足' })], ['', '余额不足']);
});

test('演示模式重新评测：同一道题、同一个编号造出同一段录音，可以反复评', async () => {
  connect(scoringApp({ listen: listenSays(TEXT) }));
  const again = () => runScoring({ ...DI, live: sampleLiveResult(TEXT, { salt: 11 }) }), first = await again(), second = await again();
  assert.equal(first.audioHash, second.audioHash);
  assert.notEqual(first.jobId, second.jobId);
  assert.ok(scoreTotal(second).score > 0);
});

test('演示用的假听写：带不带小毛病的示例录音都认得出是哪道题，档位和说明里的对照表一致', async () => {
  const listen = async (task, seconds) => {
    const input = [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify({ task, seconds }) }, { type: 'input_audio', audio_url: 'data:audio/pcm;base64,AAAA' }] }];
    const reply = await (await mockFetch('https://api.openai.com/v1/responses', { body: JSON.stringify({ input, text: { format: { name: 'listen' } } }) })).json();
    return JSON.parse(reply.output[0].content[0].text);
  };
  for (const { type, sampleAnswer } of sampleTasks()) for (const flaws of [{}, sampleFlaws(sampleAnswer)]) {
    const heard = await listen(type === 'numbers' ? 'Number reading drill' : TASK_TYPES[type].label, sampleTake(sampleAnswer, flaws).seconds);
    assert.deepEqual([heard.speech, heard.transcript, heard.pronunciationBand, heard.fluencyBand], ['english', sampleAnswer, 3.6, 3.4], type);
  }
});
