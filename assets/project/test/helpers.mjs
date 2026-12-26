// 测试用的一整套假环境：内存里的 SQLite 当 D1，假的供应商，假的登录。跑测试不联网、不花钱。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createScoringApi } from '../src/scoring/api.js';
import { HttpError } from '../src/lib/http.js';
import { findTask, publicTasks } from '../src/materials.js';
import { claudeReply, mockFetch, mockJudgement, openaiReply } from '../src/dev/mock-providers.js';
import { sampleTake } from '../public/dev/sample-take.js';
import { EVIDENCE_VERSION, RUBRIC_VERSION, scoreTotal } from '../public/shared/policy.js';

export { claudeReply, findTask, mockJudgement, openaiReply, sampleTake };

// 测试只用自带的这 9 道样题：在 materials.js 里加多少自己的题都不影响。样题本身别删，删了相关测试就没有材料可用。
const SAMPLES = ['di:riverton-commute', 'ra:rooftop-gardens', 'rs:library-hours', 'rl:shipping-container', 'sgd:campus-cups', 'sgd:study-rooms', 'rts:borrowed-textbook', 'asq:flies-aeroplanes', 'numbers:mixed-1'];
export function sampleTasks() {
  const all = new Map(publicTasks({ samples: true }).map(task => [task.type + ':' + task.id, task]));
  return SAMPLES.map(key => all.get(key) || assert.fail(`测试要用的样题 ${key} 不在 src/materials.js 里了。`));
}

// 测试会故意弄坏各家服务，日志很吵：想看就加 VERBOSE=1。
if (!process.env.VERBOSE) console.error = () => {};

export function memoryD1() {
  const db = new DatabaseSync(':memory:');
  for (const file of fs.readdirSync(new URL('../migrations/', import.meta.url)).sort()) db.exec(fs.readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  const prepare = sql => {
    const statement = args => ({
      bind: (...values) => statement(values),
      first: async () => db.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    });
    return statement([]);
  };
  return { prepare, raw: db };
}

export const listenSays = (transcript, over = {}) => ({ speech: 'english', transcript, unclear: [], pronunciationBand: 3.5, fluencyBand: 4, pronunciationReason: '个别元音偏短', fluencyReason: '整体连贯', ...over });

// 建一个可以随意指定各家怎么回答的接口。listen / claude / openai 都可以是值、Response，或 (请求正文, 第几次) => 值 / Response。
// lifetime 是 Worker 入口的第三个参数（带 waitUntil 的那个）。
export function scoringApp({ env = {}, listen = null, claude = null, openai = null, account = { id: 'owner', isOwner: true }, lifetime = null } = {}) {
  const calls = { listen: [], claude: [], openai: [], azure: 0 }, DB = memoryD1();
  const answer = async (reply, wrap, body, n) => {
    const out = typeof reply === 'function' ? await reply(body, n) : reply;
    return out instanceof Response ? out.clone() : wrap(out);
  };
  const fetchImpl = async (url, init) => {
    const address = String(url);
    if (address.includes('issueToken')) { calls.azure++; return mockFetch(url, init); }
    if (address.includes('/v1/models/') || address.includes('count_tokens')) return mockFetch(url, init);
    const body = JSON.parse(init.body);
    if (address.includes('api.openai.com') && Array.isArray(body.input) && body.input.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'input_audio'))) {
      calls.listen.push(body);
      if (listen === null) return Response.json({ error: { message: 'down' } }, { status: 503 });
      return answer(listen, openaiReply, body, calls.listen.length);
    }
    const kind = address.includes('api.anthropic.com') ? 'claude' : 'openai', reply = kind === 'claude' ? claude : openai;
    calls[kind].push(body);
    return reply === null ? mockFetch(url, init) : answer(reply, kind === 'claude' ? claudeReply : openaiReply, body, calls[kind].length);
  };
  const image = fs.readFileSync(new URL('../public/images/riverton-commute.png', import.meta.url));
  const api = createScoringApi({ getAccount: async () => account, findTask, fetchImpl, loadImage: async () => new Response(image, { headers: { 'content-type': 'image/png' } }) });
  const fullEnv = { DB, SCORING_ENABLED: 'true', AZURE_SPEECH_KEY: 'fixture', OPENAI_API_KEY: 'fixture', ANTHROPIC_API_KEY: 'fixture', ...env };
  const solo = fullEnv.SCORING_MODE === 'astra'; // 只用 Astra 时页面不交识别事件

  async function call(route, body, { method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) {
    const request = new Request('https://app.test/api/speaking/' + route, { method, headers: { 'content-type': 'application/json', origin: 'https://app.test', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    try {
      const response = await api.handle(request, fullEnv, lifetime);
      return { status: response.status, data: await response.json() };
    } catch (error) {
      if (error instanceof HttpError) return { status: error.status, data: { error: error.message } };
      throw error;
    }
  }
  const startBody = (taskType, questionId, take, extra = {}) => ({ scoringPolicy: RUBRIC_VERSION, evidenceVersion: EVIDENCE_VERSION, requestId: crypto.randomUUID(), taskType, questionId, duration: take.seconds, audioHash: hashOf(take), tokenless: true, ...(solo ? { engine: 'astra' } : {}), ...extra });

  // 从头到尾评一次：登记 → 交录音 → 评内容 → 算总分。
  async function score(taskType, questionId, take, { transcript, confirmed = false } = {}) {
    const started = await call('start', startBody(taskType, questionId, take));
    if (started.status !== 200) return { started };
    const id = started.data.id;
    const speech = await call('speech', { id, pcm: Buffer.from(take.pcm).toString('base64'), ...(solo ? { events: [], processing: { mode: 'astra' } } : { events: take.events, processing: take.processing }) });
    const evidence = speech.data, base = { scoringPolicy: RUBRIC_VERSION, taskType, questionId, jobId: id, audioHash: hashOf(take), evidence, content: null };
    if (speech.status !== 200 || evidence.status !== 'scored') return { id, speech, evidence, total: scoreTotal({ ...base, status: 'needs-evidence-review' }) };
    const content = await call('content', { id, transcript: transcript ?? evidence.transcript, ...(confirmed ? { transcriptSource: 'manual', transcriptConfirmed: true } : {}) });
    const result = { ...base, content: content.status === 200 ? content.data : null, status: content.status === 200 ? 'complete' : 'speech-only' };
    return { id, speech, evidence, content, result, total: scoreTotal(result) };
  }
  const errors = () => DB.raw.prepare("SELECT provider, purpose, response_json FROM speaking_provider_responses WHERE provider LIKE '%-error'").all().map(r => ({ provider: r.provider, purpose: r.purpose, ...JSON.parse(r.response_json) }));
  return { call, score, startBody, calls, env: fullEnv, DB, errors };
}

let salt = 0;
// 每次都造一段不同哈希的录音。
export const take = (text, options = {}) => sampleTake(text, { salt: ++salt, ...options });
export const hashOf = recording => createHash('sha256').update(Buffer.from(recording.pcm)).digest('hex');
