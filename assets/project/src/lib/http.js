// Worker 里到处要用的小工具：带状态码的错误、JSON 回应、读请求、同源检查、哈希。

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
});

export async function readJson(request, maxBytes = 40000) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) throw new HttpError(415, '请求格式无效。');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, '请求内容过大。');
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* 下面统一报错 */ }
  throw new HttpError(400, '请求内容无效。');
}

// 只收自己页面发来的 POST，别的网站借用登录状态发请求会被挡下。
export function requireSameOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, '来源不匹配。');
  if (!origin && !['same-origin', null].includes(request.headers.get('sec-fetch-site'))) throw new HttpError(403, '来源不匹配。');
}

const digest = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
export const sha256Hex = async bytes => Array.from(await digest(bytes), b => b.toString(16).padStart(2, '0')).join('');
export const base64Url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const sha256Id = async text => base64Url(await digest(new TextEncoder().encode(text)));

// 大块二进制转 base64：分段拼，避免一次展开几十万个参数。
export function base64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(out);
}

// base64 转回二进制。别写成 Uint8Array.from(atob(text), c => c.charCodeAt(0))：那样会逐个字符走迭代器，
// 一段 40 秒的录音要 100 毫秒左右，这样写只要 3 毫秒上下；Workers 是按 CPU 时间算配额的。
export function fromBase64(text) {
  const binary = atob(text), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
