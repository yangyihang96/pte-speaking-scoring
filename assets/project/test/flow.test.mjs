// 接口全流程：八种题型都从“交录音”走到“出总分”，再逐个弄坏一环，看它怎么收场。供应商全是假的。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicTasks } from '../src/materials.js';
import { openaiFailure } from '../src/scoring/providers.js';
import { compare, summary } from '../scripts/compare-models.mjs';
import { CASES } from '../scripts/model-cases.mjs';
import { claudeReply, findTask, hashOf, listenSays, mockJudgement, openaiReply, sampleTasks, scoringApp, take } from './helpers.mjs';

const sample = (type, id) => sampleTasks().find(t => t.type === type && t.id === id).sampleAnswer;
const DI = ['di', 'riverton-commute'], DI_TEXT = sample(...DI);
const judge = (transcript, band = 4, over = {}) => ({ ...mockJudgement({ transcript, band }), ...over });
const refuse = (status, error) => () => Response.json({ type: 'error', error }, { status });
const down = status => refuse(status, { type: 'overloaded_error', message: 'down' });

test('八种题型都能出总分', async () => {
  const expected = { di: 'single-model', ra: 'claude-reading', rs: 'claude-reading', rl: 'single-model', sgd: 'single-model', rts: 'single-model', asq: 'single-model', numbers: 'word-alignment' };
  for (const { type, id, sampleAnswer, estimate } of sampleTasks()) {
    const app = scoringApp({ listen: listenSays(sampleAnswer) });
    const { total, content, evidence } = await app.score(type, id, take(sampleAnswer));
    assert.ok(Number.isInteger(total.score) && total.score > 0 && total.score <= 90, `${type}/${id}: ${total.reason}`);
    assert.equal(content.data.decision.method, expected[type], type);
    assert.equal(evidence.listen.status, 'ok');
    assert.equal(!!total.estimate, !!estimate);
    if (estimate) assert.match(total.reason, /^估分/);
    assert.equal(app.calls.listen.length, 1, '一段录音只听一次');
    assert.equal(app.errors().length, 0);
  }
});

test('听写请求是盲听：不带题目、参考答案，也不带 Azure 的转写', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT) }), recording = take(DI_TEXT);
  await app.score(...DI, recording);
  const [body] = app.calls.listen, [text, audio] = body.input[0].content;
  assert.deepEqual(JSON.parse(text.text), { task: 'Describe Image', seconds: recording.seconds });
  assert.equal(audio.audio_url, 'data:audio/pcm;base64,' + Buffer.from(recording.pcm).toString('base64'));
  assert.equal(body.store, false);
  assert.ok(!JSON.stringify({ ...body, input: [text] }).includes('Riverton'));
});

test('看图题请求：图片要点和原图都发出去，录音文字放最后', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT) });
  await app.score(...DI, take(DI_TEXT));
  const [body] = app.calls.claude, content = body.messages[0].content;
  assert.deepEqual(content.map(c => c.type), ['text', 'image', 'text']);
  assert.equal(JSON.parse(content[0].text).imageFacts.title, findTask(...DI).facts.title);
  assert.equal(JSON.parse(content[2].text).candidateTranscript, DI_TEXT);
  assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' });
  assert.deepEqual([body.model, body.output_config.effort], ['claude-haiku-5-5', 'medium']);
  assert.equal(app.calls.openai.length, 0, '1–4 档只评一次');
});

test('发到浏览器的题目：不带答案、图片要点和预测笔记；只有按笔记估分的题才写估分提示', () => {
  const sent = publicTasks(), allowed = ['type', 'id', 'title', 'image', 'prompt', 'estimate'];
  for (const task of sent) {
    assert.deepEqual(Object.keys(task).filter(key => !allowed.includes(key)), [], task.type + ':' + task.id);
    assert.equal(task.prompt.includes('估分'), task.estimate === true, task.type + ':' + task.id);
  }
  const text = (type, id) => JSON.stringify(sent.find(t => t.type === type && t.id === id));
  assert.ok(!text('asq', 'flies-aeroplanes').includes('pilot'), '答案');
  assert.ok(!text('sgd', 'study-rooms').includes('two hour limit for each group'), '预测笔记');
});

test('听写模型没听成：整轮退回 Azure 的文字和档位，照样出分，写明原因', async () => {
  const cases = [[null, 'service-unavailable'], [down(429), 'rate-limit'], [() => Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 }), 'credits-exhausted'],
    [() => { throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); }, 'timeout'], [openaiReply('not json'), 'invalid-output'], [listenSays('', { speech: 'no-speech' }), 'speech-no-speech'],
    [listenSays('completely different words that nobody said in this recording at all today'), 'low-agreement']];
  for (const [listen, reason] of cases) {
    const app = scoringApp({ listen });
    const { total, evidence, content } = await app.score(...DI, take(DI_TEXT));
    assert.deepEqual([evidence.listen.status, evidence.listen.reason], ['fallback', reason]);
    assert.equal(evidence.soundBands.version, 'azure-bands-v2');
    assert.equal(content.data.transcriptSource, 'azure');
    assert.ok(total.score > 0, reason);
  }
});

test('档位无效时只丢档位，听写照用', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT, { pronunciationBand: 7 }) });
  const { evidence, total } = await app.score(...DI, take(DI_TEXT));
  assert.deepEqual([evidence.listen.bands, evidence.soundBands.version, evidence.transcript], ['azure', 'azure-bands-v2', DI_TEXT]);
  assert.ok(total.score > 0);
});

test('Azure 漏了一段拖长的 um：听写模型补上就照常计分，没补上就待核对', async () => {
  const gap = { after: 12, seconds: 1.3 };
  const ok = await scoringApp({ listen: listenSays(DI_TEXT) }).score(...DI, take(DI_TEXT, { gap }));
  assert.equal(ok.evidence.coverage.speechRepresented, 'listened');
  assert.equal(ok.evidence.azure.status, 'needs-review');
  assert.ok(ok.total.score > 0);
  const failed = await scoringApp().score(...DI, take(DI_TEXT, { gap }));
  assert.equal(failed.evidence.status, 'needs-review');
  assert.equal(failed.total.score, null);
  assert.match(failed.total.reason, /^声音待核对/);
});

test('录音本身坏了（识别中断、爆音）不去问听写模型', async () => {
  for (const options of [{ ended: false }, { clipped: true }]) {
    const app = scoringApp({ listen: listenSays(DI_TEXT) }), { evidence } = await app.score(...DI, take(DI_TEXT, options));
    assert.equal(evidence.status, 'needs-review');
    assert.equal(app.calls.listen.length, 0);
  }
});

test('Claude 挂了：换 OpenAI 的备用型号顶上，记下原因，失败记录留得住', async () => {
  for (const [claude, reason] of [[down(400), 'http-400'], [down(401), 'http-401'], [down(529), 'http-529'], [() => { throw new Error('reset'); }, 'connection'], [claudeReply('', { stop_reason: 'refusal' }), 'refusal']]) {
    const app = scoringApp({ listen: listenSays(DI_TEXT), claude });
    const { total, content } = await app.score(...DI, take(DI_TEXT));
    assert.equal(content.data.fallbackReason, 'anthropic-' + reason);
    assert.deepEqual([app.calls.openai[0].model, app.calls.openai[0].service_tier], ['gpt-6.2-sol', 'default']);
    assert.ok(total.score > 0);
    assert.equal(app.errors()[0].provider, 'anthropic-error');
  }
});

test('余额或花费上限的问题：照实报告，不偷偷换一家花钱', async () => {
  const plain = message => refuse(400, { type: 'invalid_request_error', message }); // 官方没给错误码，只有这几句固定开头
  for (const claude of [
    refuse(402, { type: 'billing_error' }),
    refuse(429, { type: 'rate_limit_error', details: { error_code: 'enforced_spend_limit_reached' } }),
    plain('You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.'),
    plain('You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.'),
    plain('Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.'),
  ]) {
    const app = scoringApp({ listen: listenSays(DI_TEXT), claude });
    const { content, total } = await app.score(...DI, take(DI_TEXT));
    assert.equal(content.status, 502);
    assert.match(content.data.error, /余额、付款或花费上限/);
    assert.equal(app.calls.openai.length, 0);
    assert.equal(total.score, null);
  }
});

test('OpenAI 的 429 分得清：是没钱了，还是请求太快', () => {
  for (const code of ['credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded', 'insufficient_quota']) {
    assert.equal(openaiFailure(429, { error: { code } }), 'credits-exhausted', code);
  }
  assert.equal(openaiFailure(429, { error: { type: 'insufficient_quota', code: null } }), 'credits-exhausted');
  for (const code of ['rate_limit_exceeded', 'slow_down']) assert.equal(openaiFailure(429, { error: { type: 'tokens', code } }), 'rate-limit', code);
  assert.equal(openaiFailure(503, { error: { code: 'server_is_overloaded' } }), 'service-unavailable');
});

test('先用 OpenAI 评、轮到 Claude 复核时没钱了：不让 OpenAI 自己核自己，原因写进结果', async () => {
  const app = scoringApp({ env: { CONTENT_PROVIDER: 'openai' }, listen: listenSays(DI_TEXT), openai: judge(DI_TEXT, 5), claude: refuse(402, { type: 'billing_error' }) });
  const { content, total } = await app.score(...DI, take(DI_TEXT));
  assert.deepEqual([app.calls.openai.length, app.calls.claude.length, total.score], [1, 1, null]);
  assert.match(content.data.decision.reasons.join(), /独立核对没有完成.*余额、付款或花费上限/);
});

test('回复被截断或格式不对：不重试，也不换一家重跑', async () => {
  for (const claude of [claudeReply('{"cont', { stop_reason: 'max_tokens' }), { contentBand: 9 }]) {
    const app = scoringApp({ listen: listenSays(DI_TEXT), claude });
    const { content } = await app.score(...DI, take(DI_TEXT));
    assert.equal(content.status, 502);
    assert.deepEqual([app.calls.claude.length, app.calls.openai.length], [1, 0]);
  }
});

test('设了加速档但没开通：换回标准档再发一次', async () => {
  const app = scoringApp({ env: { LISTEN_TIER: 'fast' }, listen: (body, n) => (n === 1 ? Response.json({ error: { param: 'service_tier' } }, { status: 400 }) : listenSays(DI_TEXT)) });
  const { evidence } = await app.score(...DI, take(DI_TEXT));
  assert.equal(evidence.listen.status, 'ok');
  assert.deepEqual(app.calls.listen.map(b => b.service_tier), ['fast', 'default']);
});

test('5–6 档：另一家同意才定；不一致由裁定模型看依据决定', async () => {
  const agree = scoringApp({ listen: listenSays(DI_TEXT), claude: judge(DI_TEXT, 5), openai: judge(DI_TEXT, 5) });
  const a = await agree.score(...DI, take(DI_TEXT));
  assert.deepEqual([a.content.data.contentBand, a.content.data.decision.method, agree.calls.openai[0].model], [5, 'two-model-high-band', 'gpt-6.2-sol']);
  const split = scoringApp({ listen: listenSays(DI_TEXT), claude: judge(DI_TEXT, 6), openai: (body, n) => judge(DI_TEXT, n === 1 ? 4 : 5) });
  const b = await split.score(...DI, take(DI_TEXT));
  assert.deepEqual([b.content.data.contentBand, b.content.data.decision.method, split.calls.openai.length], [5, 'evidence-adjudication', 2]);
  assert.match(split.calls.openai[1].input[0].content.at(-1).text, /do not average or automatically choose the lower band/);
  const broken = await scoringApp({ listen: listenSays(DI_TEXT), claude: judge(DI_TEXT, 5), openai: down(500) }).score(...DI, take(DI_TEXT));
  assert.equal(broken.total.score, null);
  assert.equal(broken.content.data.decision.state, 'needs-review');
});

test('0 档：没确认文字先不问第二家；确认后两家都判 0 才归零', async () => {
  const zero = { ...judge(DI_TEXT, 0), claims: [], answerStatus: 'off-topic' };
  const app = scoringApp({ listen: listenSays(DI_TEXT), claude: zero, openai: zero }), first = await app.score(...DI, take(DI_TEXT));
  assert.deepEqual([first.total.score, app.calls.openai.length], [null, 0]);
  const confirmed = await scoringApp({ listen: listenSays(DI_TEXT), claude: zero, openai: zero }).score(...DI, take(DI_TEXT), { confirmed: true });
  assert.deepEqual([confirmed.total.score, confirmed.content.data.decision.method], [0, 'two-model-zero']);
  const disputed = await scoringApp({ listen: listenSays(DI_TEXT), claude: zero, openai: judge(DI_TEXT, 3) }).score(...DI, take(DI_TEXT), { confirmed: true });
  assert.equal(disputed.total.score, null);
});

test('编造的引述、正分却没依据：待核对，不出总分', async () => {
  const claim = { quote: 'trains are the most popular', status: 'supported', evidence: 'x' };
  for (const over of [{ claims: [claim] }, { claims: [] }, { answerStatus: 'off-topic' }, { uncertaintyAssessment: { scope: 'material', bandStable: false, reason: '看不清' } }]) {
    const { total, content } = await scoringApp({ listen: listenSays(DI_TEXT), claude: judge(DI_TEXT, 4, over) }).score(...DI, take(DI_TEXT));
    assert.equal(total.score, null);
    assert.ok(content.data.decision.reasons.length > 0);
  }
});

test('只把说得笼统的一句标成“不确定”，没列识别疑点、档位也稳：看图题和口语题都照常出分', async () => {
  const RL = ['rl', 'shipping-container'], text = sample(...RL), { source } = await findTask(...RL);
  for (const [task, said, reply] of [[DI, DI_TEXT, judge(DI_TEXT)], [RL, text, mockJudgement({ transcript: text, source })]]) {
    const vague = { ...reply, claims: [...reply.claims, { ...reply.claims[0], status: 'uncertain' }] };
    const { total, content } = await scoringApp({ listen: listenSays(said), claude: vague }).score(...task, take(said));
    assert.deepEqual([content.data.decision.state, content.data.decision.reasons, total.score > 0], ['finalized', [], true]);
  }
});

test('换型号前的对比脚本：按设置里的型号去问，汇总得出准头、不出分和用量；没钱了就不再往下问', async () => {
  const asked = [], env = { ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', CLAUDE_MODEL: 'some-cheaper-model' }, cases = CASES.filter(c => ['di-3', 'di-4', 'rl-2'].includes(c.id));
  const reply = body => { const said = CASES.find(c => JSON.stringify(body.messages).includes(c.text.slice(0, 40))); return claudeReply(mockJudgement({ transcript: said.text, source: said.type === 'di' ? null : findTask(said.type, said.qid).source, band: 4 })); };
  const rows = await compare({ env, cases, fetch: async (url, init) => { const body = JSON.parse(init.body); asked.push(body.model); return reply(body); } });
  assert.deepEqual([rows.length, new Set(asked).size, asked[0]], [3, 1, 'some-cheaper-model']);
  assert.match(summary(rows), /^3 段：落在应得范围 2，偏高 1，偏低 0，不出分 0\n.*3 次，输入 900 token/);
  const broke = await compare({ env, cases, atOnce: 1, fetch: async () => Response.json({ type: 'error', error: { type: 'billing_error', message: 'x' } }, { status: 402 }) });
  assert.deepEqual([broke.length, broke[0].band], [1, null]);
});

// ---------- RA / RS ----------

const reading = verdict => body => ({ verdicts: JSON.parse(body.messages[0].content).differences.map(d => ({ op: d.op, verdict, note: '说明' })), minimalResponse: false });

test('RA：分数由服务器数，写法不同不扣，逐字全对就不调用模型', async () => {
  const { source, sentence } = findTask('ra', 'rooftop-gardens'), said = sentence.replace('common', 'commons');
  const wrong = await scoringApp({ listen: listenSays(said), claude: reading('counted') }).score('ra', 'rooftop-gardens', take(said));
  assert.deepEqual([wrong.content.data.contentBand, wrong.content.data.contentMax], [7, 8]);
  const form = await scoringApp({ listen: listenSays(said), claude: reading('homophone') }).score('ra', 'rooftop-gardens', take(said));
  assert.equal(form.content.data.contentBand, 8);
  const app = scoringApp({ listen: listenSays(source) }), exact = await app.score('ra', 'rooftop-gardens', take(source));
  assert.deepEqual([exact.content.data.decision.method, exact.content.data.raScope.scope, app.calls.claude.length], ['exact-alignment', 'passage', 0]);
});

test('RA 只读第一句：按第一句评，另给整段的真考试原分', async () => {
  const { sentence } = findTask('ra', 'rooftop-gardens');
  const { content } = await scoringApp({ listen: listenSays(sentence) }).score('ra', 'rooftop-gardens', take(sentence));
  assert.deepEqual([content.data.contentBand, content.data.contentMax, content.data.raScope.scope, content.data.raScope.exam], [8, 8, 'sentence', { band: 8, max: 40 }]);
});

test('RS：Claude 没开或答错格式，直接按逐词对齐出分并写明原因', async () => {
  const said = 'the library will stay open later during examination period';
  for (const [options, reason] of [[{ env: { CLAUDE: 'off' } }, 'off'], [{ claude: down(500) }, 'http-500'], [{ claude: { verdicts: [], minimalResponse: false } }, 'invalid']]) {
    const { content, total } = await scoringApp({ listen: listenSays(said), ...options }).score('rs', 'library-hours', take(said));
    assert.deepEqual([content.data.readingFallback, content.data.contentBand], [reason, 2]);
    assert.ok(total.score > 0);
  }
});

test('听不清又会差一档的词，用 Azure 的独立识别核定，不让用户白等', async () => {
  const { source } = findTask('rs', 'library-hours'), heard = source.replace('examination', 'exam nation');
  const unclear = [{ text: 'exam nation', heardAs: ['examination'] }];
  const same = await scoringApp({ listen: listenSays(heard, { unclear }), claude: reading('uncertain') }).score('rs', 'library-hours', take(source));
  assert.deepEqual([same.content.data.contentBand, same.content.data.reading.secondOpinion.counted], [3, 0], 'Azure 听到了原词：不扣');
  const also = await scoringApp({ listen: listenSays(heard, { unclear }), claude: reading('uncertain') }).score('rs', 'library-hours', take(heard));
  assert.equal(also.content.data.contentBand, 2, 'Azure 也没听到原词：扣');
});

test('数字专项：不用模型，听写按分号切开', async () => {
  const text = sample('numbers', 'mixed-1'), app = scoringApp({ listen: listenSays(text) });
  const { content, total } = await app.score('numbers', 'mixed-1', take(text));
  assert.deepEqual([content.data.contentBand, content.data.contentMax, total.score], [4, 5, 72]);
  assert.deepEqual([app.calls.claude.length, app.calls.openai.length], [0, 0]);
});

// ---------- 防重复、防串、权限 ----------

test('断网重发不会重复收费；同一段录音正在评时不会再开一次', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT) }), recording = take(DI_TEXT), start = app.startBody(...DI, recording);
  const { data: { id } } = await app.call('start', start), speech = { id, pcm: Buffer.from(recording.pcm).toString('base64'), events: recording.events, processing: recording.processing };
  assert.deepEqual((await app.call('start', start)).data, { id, resume: true });
  assert.deepEqual((await app.call('start', { ...start, requestId: crypto.randomUUID() })).data, { id, resume: true });
  const first = await app.call('speech', speech);
  assert.deepEqual((await app.call('speech', speech)).data, first.data);
  assert.equal(app.calls.listen.length, 1);
  assert.equal((await app.call('speech', { ...speech, events: [] })).status, 409);
  const content = { id, transcript: first.data.transcript }, done = await app.call('content', content);
  assert.deepEqual((await app.call('content', content)).data, done.data);
  assert.equal(app.calls.claude.length, 1);
  assert.equal((await app.call('content', { id, transcript: 'something else entirely' })).status, 409);
  assert.equal((await app.call('start', start)).data.cached, true);
});

test('页面中途断开：交录音和评内容都登记给 waitUntil，尽量评完存好；失败了也不会变成没人接的异常', async () => {
  for (const claude of [null, refuse(402, { type: 'billing_error' })]) {
    const waiting = [], app = scoringApp({ listen: listenSays(DI_TEXT), claude, lifetime: { waitUntil: work => waiting.push(work) } });
    await app.score(...DI, take(DI_TEXT));
    assert.equal(waiting.length, 2);
    await Promise.all(waiting);
  }
});

test('录音被换掉、文字对不上、旧页面、不认识的题，都挡在花钱之前', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT) }), recording = take(DI_TEXT), other = take(DI_TEXT);
  const { data: { id } } = await app.call('start', app.startBody(...DI, recording));
  assert.equal((await app.call('speech', { id, pcm: Buffer.from(other.pcm).toString('base64'), events: other.events, processing: other.processing })).status, 409);
  assert.equal((await app.call('content', { id, transcript: DI_TEXT })).status, 409, '还没有声音证据');
  assert.equal((await app.call('start', app.startBody(...DI, other, { scoringPolicy: 'oral-rubric-v3' }))).status, 409);
  assert.equal((await app.call('start', app.startBody('di', 'nope', other))).status, 400);
  assert.equal((await app.call('start', app.startBody('constructor', 'nope', other))).status, 400);
  assert.equal((await app.call('start', app.startBody(...DI, other, { duration: 46 }))).status, 400);
  assert.equal(app.calls.listen.length + app.calls.claude.length + app.calls.openai.length, 0);
});

test('改听写文字重评：沿用原录音的证据，不再识别一次；没勾确认不行', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT) }), recording = take(DI_TEXT), first = await app.score(...DI, recording);
  const again = await app.call('start', app.startBody(...DI, recording, { contentOnly: true, previousJobId: first.id }));
  assert.equal(again.data.contentOnly, true);
  const fixed = DI_TEXT.replace('second place', 'the second place');
  assert.equal((await app.call('content', { id: again.data.id, transcript: fixed, transcriptSource: 'manual' })).status, 400);
  const { data } = await app.call('content', { id: again.data.id, transcript: fixed, transcriptSource: 'manual', transcriptConfirmed: true });
  assert.deepEqual([data.transcriptSource, data.transcript], ['manual', fixed]);
  assert.equal(app.calls.listen.length, 1);
  assert.equal((await app.call('start', app.startBody('rl', 'shipping-container', recording, { contentOnly: true, previousJobId: first.id }))).status, 409);
});

test('读结果只读库，不触发任何调用；别人的评测读不到', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT) }), done = await app.score(...DI, take(DI_TEXT)), before = JSON.stringify(app.calls);
  const { data } = await app.call('result', { id: done.id });
  assert.deepEqual([data.status, data.content.contentBand, data.taskType, data.questionId], ['complete', 4, ...DI]);
  assert.equal(data.evidence.rawEvents, undefined);
  assert.equal(JSON.stringify(app.calls), before);
  assert.equal((await app.call('result', { id: 'x'.repeat(43) })).status, 404);
});

test('没登录、不是站主、跨站请求、没开评分、次数用完', async () => {
  const recording = take(DI_TEXT);
  const status = async (options, extra) => { const app = scoringApp(options); return (await app.call('start', app.startBody(...DI, recording), extra)).status; };
  assert.equal(await status({ account: null }), 401);
  assert.equal(await status({ account: { id: 'x', isOwner: false } }), 403);
  assert.equal(await status({}, { headers: { origin: 'https://evil.test' } }), 403);
  assert.equal(await status({ env: { SCORING_ENABLED: 'false' } }), 503);
  const app = scoringApp({ env: { DAILY_LIMIT: '1' }, listen: listenSays(DI_TEXT) });
  await app.score(...DI, take(DI_TEXT));
  assert.equal((await app.call('start', app.startBody(...DI, recording))).status, 429);
  assert.equal((await app.call('status')).data.todayRemaining, 0);
});

test('Azure 授权：密钥不出服务器，附带本月用量；拿不到授权不占次数', async () => {
  const app = scoringApp({ listen: listenSays(DI_TEXT) }), recording = take(DI_TEXT);
  await app.score(...DI, recording);
  const { data } = await app.call('token', {});
  assert.deepEqual(data, { token: 'mock-token', region: 'australiaeast', azureMonth: { usedSeconds: recording.seconds, limitSeconds: 18000 } });
  const { data: health } = await app.call('claude-check');
  assert.deepEqual([health.configured, health.modelLookup.ok, health.requestShape.ok], [true, true, true]);
});

test('哈希由服务器重算', async () => {
  const recording = take(DI_TEXT), app = scoringApp({ listen: listenSays(DI_TEXT) }), { content } = await app.score(...DI, recording);
  assert.equal(content.data.input.audioHash, hashOf(recording));
});
