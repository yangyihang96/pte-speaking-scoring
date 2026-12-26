// Worker 入口：登录、权限、演示模式只认本机。
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import worker from '../src/worker.js';
import { memoryD1 } from './helpers.mjs';

const KEY = randomBytes(32).toString('hex'), env = { APP_ACCESS_KEY: KEY, SESSION_SECRET: randomBytes(32).toString('hex'), SCORING_ENABLED: 'true', AZURE_SPEECH_KEY: 'x', OPENAI_API_KEY: 'x', DB: memoryD1() };
const call = (path, { body, cookie, origin = 'https://app.test', host = 'https://app.test', extra = {} } = {}) => worker.fetch(new Request(host + path, {
  method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json', origin } : {}), ...(cookie ? { cookie } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
}), { ...env, ...extra });

test('没登录什么都看不到；钥匙对了才给 Cookie', async () => {
  for (const path of ['/api/tasks', '/api/speaking/status']) assert.equal((await call(path)).status, 401);
  assert.equal((await call('/api/login', { body: { key: 'wrong' } })).status, 401);
  assert.equal((await call('/api/login', { body: { key: KEY }, origin: 'https://evil.test' })).status, 403);
  const response = await call('/api/login', { body: { key: KEY } }), header = response.headers.get('set-cookie');
  assert.match(header, /HttpOnly; SameSite=Strict; Max-Age=2592000; Secure/);
  const cookie = header.split(';')[0], tasks = await (await call('/api/tasks', { cookie })).json();
  assert.equal(tasks.mock, false);
  assert.ok(tasks.tasks.length >= 8 && !tasks.tasks.some(t => 'sampleAnswer' in t));
  assert.equal((await call('/api/speaking/status', { cookie })).status, 200);
  const [name, value] = cookie.split('='), [expires, signature] = value.split('.');
  for (const forged of [`${Number(expires) + 1}.${signature}`, `${expires}.${signature.slice(1)}`, `1.${signature}`, expires]) assert.equal((await call('/api/tasks', { cookie: `${name}=${forged}` })).status, 401);
});

test('钥匙太短等于没设：谁都进不来，而不是谁都能进', async () => {
  const extra = { APP_ACCESS_KEY: 'short' };
  assert.equal((await call('/api/login', { body: { key: 'short' }, extra })).status, 503);
  assert.equal((await call('/api/tasks', { extra })).status, 401);
});

test('演示模式只在本机打开，部署后就算误开了也没用', async () => {
  const extra = { MOCK_PROVIDERS: 'true' };
  assert.equal((await call('/api/tasks', { extra })).status, 401);
  assert.equal((await (await call('/api/tasks', { extra, host: 'http://localhost:8787' })).json()).mock, true);
  assert.equal((await call('/api/tasks', { host: 'http://localhost:8787' })).status, 401);
});
