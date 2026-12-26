// 只用 gpt-6.3-astra 评分（SCORING_MODE=astra）：只要一把密钥、一次请求；没有第二家时，哪些结论不能下、出错怎么收场。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { mockFetch } from '../src/dev/mock-providers.js';
import { paceProblem } from '../src/scoring/astra.js';
import { scoreFile } from '../scripts/astra-one-call.mjs';
import { outcome, renderResult } from '../public/client/result-view.js';
import { resumeScoring, runScoring } from '../public/client/scoring-client.js';
import { sampleLiveResult } from '../public/dev/sample-take.js';
import { scoreTotal } from '../public/shared/policy.js';
import { findTask, listenSays, mockJudgement, sampleTasks, scoringApp, take } from './helpers.mjs';

// 只配 OpenAI 一把密钥：哪里偷偷用到 Azure 或 Claude，测试就会失败。
const ONE_KEY = { SCORING_MODE: 'astra', AZURE_SPEECH_KEY: undefined, ANTHROPIC_API_KEY: undefined };
const demo = body => mockFetch('https://api.openai.com/v1/responses', { body: JSON.stringify(body) });
const solo = ({ env = {}, ...options } = {}) => scoringApp({ listen: demo, ...options, env: { ...ONE_KEY, ...env } });
const sample = type => sampleTasks().find(t => t.type === type).sampleAnswer;
const DI = ['di', 'riverton-commute'], DI_TEXT = sample('di'), RL = ['rl', 'shipping-container'], RL_TEXT = sample('rl');
// 一次评完的回复：听写和声音两项 + 内容判档。
const says = (transcript, { band = 4, content = {}, ...over } = {}) => ({ ...listenSays(transcript, over), content: { ...mockJudgement({ transcript, band }), ...content } });
const userText = body => { const { content } = body.input.find(m => m.role === 'user'); return typeof content === 'string' ? content : content.at(-1).text; };
const withoutAudio = body => JSON.stringify(body, (key, value) => (key === 'audio_url' ? '' : value));
const refuse = (status, error) => Response.json({ error }, { status });
const rows = (app, table) => app.DB.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('只有一把 OpenAI 密钥，九道样题都能出总分；四种开放题只发一次请求', async () => {
  // 朗读、跟读读错了词，要再用文字核对一次；短答核对一次；数字在本地核对。
  const extra = { di: 0, rl: 0, sgd: 0, rts: 0, ra: 1, rs: 1, asq: 1, numbers: 0 };
  const method = { di: 'single-model', rl: 'single-model', sgd: 'single-model', rts: 'single-model', ra: 'astra-reading', rs: 'astra-reading', asq: 'single-model', numbers: 'word-alignment' };
  for (const { type, id, sampleAnswer, estimate } of sampleTasks()) {
    const app = solo(), { total, content, evidence } = await app.score(type, id, take(sampleAnswer));
    assert.ok(Number.isInteger(total.score) && total.score > 0 && total.score <= 90, `${type}/${id}: ${total.reason}`);
    assert.equal(content.data.decision.method, method[type], type);
    assert.deepEqual([app.calls.listen.length, app.calls.openai.length, app.calls.claude.length, app.calls.azure], [1, extra[type], 0, 0], type);
    assert.deepEqual([evidence.engine, evidence.words.length, !!total.estimate], ['astra', 0, !!estimate]);
    for (const body of [...app.calls.listen, ...app.calls.openai]) assert.deepEqual([body.model, body.service_tier, body.reasoning.effort, body.store], ['gpt-6.3-astra', 'default', 'low', false]);
  }
});

test('有标准答案的题照样盲听；开放题才把材料和录音一起给', async () => {
  for (const { type, id, sampleAnswer } of sampleTasks()) {
    const app = solo(), task = findTask(type, id);
    await app.score(type, id, take(sampleAnswer));
    const [body] = app.calls.listen, sent = withoutAudio(body), blind = ['ra', 'rs', 'asq', 'numbers'].includes(type);
    assert.equal(body.text.format.name, blind ? 'speech_listen_v1' : 'astra_direct_v1', type);
    const secret = JSON.stringify(task.source || task.notes || task.facts.keyFacts[0]).slice(1, -1);
    assert.equal(sent.includes(secret) || (type !== 'di' && sent.includes(JSON.stringify(secret).slice(1, -1))), !blind, type);
    if (task.answer) assert.ok(!sent.includes(task.answer));
  }
});

test('请求的样子：长说明在最前面并打缓存标记，录音原样放最后', async () => {
  const app = solo(), recording = take(DI_TEXT);
  await app.score(...DI, recording);
  const [body] = app.calls.listen, [rules, user] = body.input;
  assert.ok(!('instructions' in body), '6.2 以后的型号，顶层 instructions 吃不到缓存价');
  assert.deepEqual([body.prompt_cache_options, rules.role, rules.content[0].prompt_cache_breakpoint], [{ mode: 'explicit' }, 'developer', { mode: 'explicit' }]);
  assert.deepEqual(user.content.map(p => p.type), ['input_text', 'input_image', 'input_text', 'input_audio']);
  assert.equal(user.content.at(-1).audio_url, 'data:audio/pcm;base64,' + Buffer.from(recording.pcm).toString('base64'));
  assert.equal(JSON.parse(user.content[2].text).seconds, recording.seconds);
  // 先听写、再声音（依据在前）、最后内容：结构化输出按这个顺序生成。
  assert.deepEqual(Object.keys(body.text.format.schema.properties), ['speech', 'transcript', 'unclear', 'pronunciationReason', 'pronunciationBand', 'fluencyReason', 'fluencyBand', 'content']);
});

test('5–6 档没有第二家可以复核：直接定分，不拿同一个模型再问一遍', async () => {
  const app = solo({ listen: says(DI_TEXT, { band: 6 }) }), { content, total } = await app.score(...DI, take(DI_TEXT));
  assert.deepEqual([content.data.contentBand, content.data.decision.method, app.calls.openai.length], [6, 'single-model', 0]);
  assert.equal(total.contributions.content, 34);
  assert.deepEqual([content.data.usage.length, content.data.usage[0].sharedWithListening], [1, true]);
});

test('0 档：先要用户确认，再只看文字重判一次，两次都是 0 才归零', async () => {
  const none = { claims: [], answerStatus: 'off-topic' }, zero = says(DI_TEXT, { band: 0, content: none }), again = band => ({ ...mockJudgement({ transcript: DI_TEXT, band }), ...(band ? {} : none) });
  const first = await solo({ listen: zero }).score(...DI, take(DI_TEXT));
  assert.deepEqual([first.total.score, first.content.data.decision.method], [null, 'zero-review']);
  const app = solo({ listen: zero, openai: again(0) }), confirmed = await app.score(...DI, take(DI_TEXT), { confirmed: true });
  assert.deepEqual([confirmed.total.score, confirmed.content.data.decision.method, app.calls.openai.length], [0, 'same-model-zero', 1]);
  assert.equal(withoutAudio(app.calls.openai[0]).includes('input_audio'), false);
  const disputed = await solo({ listen: zero, openai: again(3) }).score(...DI, take(DI_TEXT), { confirmed: true });
  assert.equal(disputed.total.score, null);
});

test('照样过本地核对：引述在听写里找不到，不出总分', async () => {
  const { total, content } = await solo({ listen: says(DI_TEXT, { content: { claims: [{ quote: 'trains are the most popular', status: 'supported', evidence: 'x' }] } }) }).score(...DI, take(DI_TEXT));
  assert.equal(total.score, null);
  assert.ok(content.data.decision.reasons.length > 0);
});

test('改听写文字：按新文字只评一次内容，不再听录音', async () => {
  const app = solo({ openai: body => mockJudgement({ transcript: JSON.parse(userText(body)).candidateTranscript, band: 3 }) }), fixed = DI_TEXT.replace('second place', 'the second place');
  const { content, total } = await app.score(...DI, take(DI_TEXT), { transcript: fixed, confirmed: true });
  assert.deepEqual([content.data.contentBand, content.data.transcript, app.calls.listen.length, app.calls.openai.length], [3, fixed, 1, 1]);
  assert.ok(total.score > 0);
});

test('有听不清的词：标出是哪几个词；用户确认后，那份带着疑点的内容初稿就不算数了', async () => {
  const unclear = [{ text: 'second place', heardAs: ['second plays'] }];
  const doubt = { uncertainties: ['second place 听不清'], uncertaintyAssessment: { scope: 'localized', bandStable: true, reason: '不影响主要信息' } };
  const app = solo({ listen: says(DI_TEXT, { unclear, content: doubt }) }), first = await app.score(...DI, take(DI_TEXT));
  assert.deepEqual([first.evidence.transcription.status, first.evidence.transcription.segments[0].start, app.calls.openai.length], ['needs-review', null, 0]);
  assert.ok(first.total.score > 0);
  const html = renderResult(first.result);
  assert.match(html, /回听整段时留意这几个词/);
  assert.ok(html.includes('second place') && !html.includes('data-from'), '没有时间就没有逐处回听按钮');
  const sure = solo({ listen: says(DI_TEXT, { unclear, content: doubt }) }), confirmed = await sure.score(...DI, take(DI_TEXT), { confirmed: true });
  assert.equal(sure.calls.openai.length, 1);
  assert.ok(confirmed.total.score > 0);
});

test('余额不足、限流、连不上：什么都不存，同一轮可以再交一次', async () => {
  const down = [[() => refuse(429, { code: 'credit_balance_exhausted', type: 'insufficient_quota' }), /余额或额度不足/], [() => refuse(503, { code: 'server_is_overloaded' }), /暂不可用（503）/], [() => { throw new TypeError('network'); }, /超时或连接中断/]];
  for (const [broken, message] of down) {
    const app = solo({ listen: (body, n) => (n === 1 ? broken() : demo(body)) }), recording = take(DI_TEXT), start = app.startBody(...DI, recording);
    const { data: { id } } = await app.call('start', start), pcm = Buffer.from(recording.pcm).toString('base64'), send = () => app.call('speech', { id, pcm, events: [], processing: { mode: 'astra' } });
    const failed = await send();
    assert.equal(failed.status, 502);
    assert.match(failed.data.error, message);
    assert.match(failed.data.error, /录音已保留/);
    assert.deepEqual([rows(app, 'speaking_evidence'), app.errors().length], [0, 1]);
    assert.equal((await send()).data.status, 'scored');
    assert.equal(rows(app, 'speaking_jobs'), 1, '还是同一轮，不多占次数');
  }
});

test('听成了但不能用：存成待核对并写明原因，不出分', async () => {
  const long = `${DI_TEXT} ${DI_TEXT} ${DI_TEXT} ${DI_TEXT}`;
  const cases = [
    [says('', { speech: 'no-speech' }), /没有听到说话/], [says(DI_TEXT, { speech: 'not-english' }), /不是英语/], [says(DI_TEXT, { pronunciationBand: 7 }), /格式不对/],
    [says(long), /词数多得不像/], [says('The bar chart'), /漏听了一大段/], [() => Response.json({ status: 'incomplete', output: [], usage: {} }), /没有写完/],
  ];
  for (const [listen, message] of cases) {
    const app = solo({ listen }), { evidence, total } = await app.score(...DI, take(DI_TEXT));
    assert.deepEqual([evidence.status, total.score, app.calls.openai.length], ['needs-review', null, 0]);
    assert.match(evidence.reason, message);
    assert.match(total.reason, message, '原因要能显示到成绩单上');
  }
});

test('没说话的录音：调用模型之前就停下', async () => {
  const app = solo(), silent = { pcm: new ArrayBuffer(3 * 32000), seconds: 3 }, { evidence } = await app.score(...DI, silent);
  assert.match(evidence.reason, /没有调用模型/);
  assert.equal(app.calls.listen.length, 0);
});

test('词数和时长对不对得上：正常语速都放行，只拦明显不可能的', () => {
  assert.deepEqual([[60, 40], [150, 40], [20, 30], [1, 1.2], [3, 4]].map(([n, s]) => paceProblem(n, s, 'di')), [null, null, null, null, null]);
  assert.deepEqual([paceProblem(280, 40, 'di'), paceProblem(8, 30, 'di'), paceProblem(5, 20, 'numbers')], ['too-many-words', 'too-few-words', null]);
});

test('内容初稿不发给页面；只重评内容时，两种评分方式的声音证据可以互相接着用', async () => {
  const app = solo(), { speech, id } = await app.score(...DI, take(DI_TEXT)), saved = await app.call('result', { id });
  for (const data of [speech.data, saved.data.evidence]) assert.deepEqual([data.draft, data.rawEvents], [undefined, undefined]);
  for (const [before, after] of [[solo(), {}], [scoringApp({ listen: listenSays(sample('rs')) }), ONE_KEY]]) {
    const recording = take(sample('rs')), first = await before.score('rs', 'library-hours', recording);
    const next = scoringApp({ listen: demo, env: { ...after, DB: before.DB } }), started = await next.call('start', { ...next.startBody('rs', 'library-hours', recording), contentOnly: true, previousJobId: first.id });
    const content = await next.call('content', { id: started.data.id, transcript: findTask('rs', 'library-hours').source, transcriptSource: 'manual', transcriptConfirmed: true });
    assert.equal(content.data.contentBand, 3);
  }
});

test('页面和服务器的评分方式不一致：占次数之前就请用户刷新', async () => {
  const recording = take(DI_TEXT);
  for (const [app, engine] of [[solo(), undefined], [scoringApp(), 'astra']]) {
    const { status, data } = await app.call('start', app.startBody(...DI, recording, { engine }));
    assert.equal(status, 409);
    assert.match(data.error, /刷新页面/);
    assert.equal(rows(app, 'speaking_jobs'), 0);
  }
  assert.equal((await solo().call('token', {})).status, 409);
  assert.deepEqual([(await solo().call('status')).data.engine, (await scoringApp().call('status')).data.engine], ['astra', 'standard']);
  assert.equal((await solo().call('status')).data.enabled, true, '没有 Azure 密钥也算开通');
});

// ---------- 页面 ----------

function connect(app, { drop = [] } = {}) {
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    const route = String(url).replace('/api/speaking/', '');
    seen.push(route);
    if (drop.includes(route)) { drop.splice(drop.indexOf(route), 1); throw new TypeError('network'); }
    const { status, data } = await app.call(route, init.body ? JSON.parse(init.body) : undefined);
    return Response.json(data, { status });
  };
  return seen;
}
const live = salt => sampleLiveResult(RL_TEXT, { salt }), run = (salt, options = {}) => runScoring({ taskType: RL[0], questionId: RL[1], engine: 'astra', live: live(salt), ...options });

test('页面流程：不要授权、不加载识别服务，三个请求就完；成绩单有听写文字和两句声音依据', async () => {
  const seen = connect(solo()), result = await run(301), html = renderResult(result);
  assert.deepEqual(seen, ['start', 'speech', 'content']);
  assert.equal(outcome(result), '评完了。');
  assert.ok(html.includes(`<b data-roll="total">${scoreTotal(result).score}</b>`));
  for (const text of ['你说的', RL_TEXT.slice(0, 40), '个别元音偏短', '整体连贯', '没有逐词时间']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('class="word'));
  const nasty = structuredClone(result);
  nasty.evidence.transcript = nasty.evidence.soundBands.reasons.pronunciation = '<img src=x onerror=alert(1)>';
  assert.ok(!renderResult(nasty).includes('<img'));
});

test('页面流程：交录音时断网，重新评测接着同一轮；内容没评完，恢复时不用再听一遍', async () => {
  const app = solo();
  connect(app, { drop: ['speech'] });
  await assert.rejects(run(302), /恢复本轮评测/);
  let seen = connect(app);
  assert.ok(scoreTotal(await run(302)).score > 0);
  assert.deepEqual([seen, rows(app, 'speaking_jobs')], [['start', 'result', 'speech', 'content'], 1]);
  let checkpoint = null;
  connect(app, { drop: ['content'] });
  await run(303, { onCheckpoint: c => { checkpoint = c; } });
  seen = connect(app);
  assert.ok(scoreTotal(await resumeScoring({ checkpoint })).score > 0);
  assert.deepEqual([seen, app.calls.listen.length], [['result', 'content'], 2]);
});

test('页面流程：模型没接这一单（余额不足），什么都没存，就不留“恢复本轮评测”', async () => {
  const app = solo({ listen: (body, n) => (n === 1 ? refuse(429, { type: 'insufficient_quota' }) : demo(body)) }), checkpoints = [];
  connect(app);
  await assert.rejects(run(304, { onCheckpoint: c => checkpoints.push(c) }), /余额或额度不足/);
  assert.equal(checkpoints.at(-1), null);
  assert.ok(scoreTotal(await run(304)).score > 0);
  assert.equal(rows(app, 'speaking_jobs'), 1);
});

// ---------- 命令行：一段录音、一把密钥、一次请求 ----------

test('命令行评一段录音：原文件直接发，过了本地核对才给总分', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'astra-')), 'answer.m4a'), sent = [];
  fs.writeFileSync(file, 'not a real recording');
  const reply = value => async (url, init) => {
    sent.push(JSON.parse(init.body));
    return Response.json({ status: 'completed', model: 'gpt-6.3-astra', service_tier: 'priority', usage: { input_tokens: 6700, output_tokens: 800, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 5200 } }, output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] });
  };
  const options = value => ({ env: { OPENAI_API_KEY: 'fixture' }, fetch: reply(value) });
  const good = await scoreFile(file, DI.join(':'), options(says(DI_TEXT)));
  assert.deepEqual([good.points, good.sound, good.total, good.usage.cacheWriteTokens], [23, { pronunciation: 20, fluency: 22 }, 65, 5200]);
  const { content } = sent[0].input[1];
  assert.equal(content.at(-1).audio_url, 'data:audio/mp4;base64,' + Buffer.from('not a real recording').toString('base64'));
  assert.ok(!('seconds' in JSON.parse(content.at(-2).text)), '不知道时长就不写');
  const made = await scoreFile(file, DI.join(':'), options(says(DI_TEXT, { content: { claims: [{ quote: 'made up words', status: 'supported', evidence: 'x' }] } })));
  assert.equal(made.total, null);
  await assert.rejects(scoreFile(file, 'ra:rooftop-gardens', options({})), /先盲听再核对/);
  await assert.rejects(scoreFile(file, 'di:nothing', options({})), /题库里没有/);
  assert.equal(sent.length, 2, '题目不对时不发请求');
  fs.rmSync(path.dirname(file), { recursive: true });
});
