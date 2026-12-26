// 单人使用的最小登录：一把长随机钥匙换一个签名 Cookie。没有注册、没有密码库。
// 已经有账号系统的话，把 getAccount 换成你自己的：返回 { id, isOwner } 或 null 就行，别的地方不用改。
//
// 需要两个密钥（用 wrangler secret put 设，不写进代码和配置文件）：
//   APP_ACCESS_KEY   登录钥匙，用 openssl rand -hex 32 生成；够长，所以不怕被猜
//   SESSION_SECRET   给 Cookie 签名，同样随机生成；换掉它，所有登录立刻失效
import { HttpError, base64Url, json, readJson, requireSameOrigin } from './http.js';

const COOKIE = 'speaking_session', DAYS = 30, MIN_KEY_LENGTH = 32;
const encoder = new TextEncoder();

async function sign(secret, text) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text))));
}

// 比较两段签名时不提前退出，免得从耗时里猜出前几位。
function same(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

const ready = env => String(env.APP_ACCESS_KEY || '').length >= MIN_KEY_LENGTH && String(env.SESSION_SECRET || '').length >= MIN_KEY_LENGTH;
const cookie = (request, value, seconds) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;

export async function getAccount(request, env) {
  if (!ready(env)) return null;
  const value = (request.headers.get('cookie') || '').split(/;\s*/).find(part => part.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
  const [expires, signature] = value.split('.');
  if (!signature || !(Number(expires) > Date.now()) || !same(await sign(env.SESSION_SECRET, 'session|' + expires), signature)) return null;
  return { id: 'owner', isOwner: true };
}

export async function login(request, env) {
  requireSameOrigin(request);
  if (!ready(env)) throw new HttpError(503, '还没有设置登录钥匙。');
  const { key } = await readJson(request, 2000);
  // 两边都先做一次 HMAC 再比，长度和内容都不会从耗时里漏出来。
  if (typeof key !== 'string' || !same(await sign(env.SESSION_SECRET, 'key|' + key), await sign(env.SESSION_SECRET, 'key|' + env.APP_ACCESS_KEY))) throw new HttpError(401, '钥匙不对。');
  const expires = String(Date.now() + DAYS * 86400000);
  return json({ ok: true }, 200, { 'set-cookie': cookie(request, expires + '.' + await sign(env.SESSION_SECRET, 'session|' + expires), DAYS * 86400) });
}

export function logout(request) {
  requireSameOrigin(request);
  return json({ ok: true }, 200, { 'set-cookie': cookie(request, '', 0) });
}
