// 向 OpenAI 和 Claude 发请求的公共部分：发请求、存原始回复、把失败归类。
//
// 失败分三类，按状态码、错误类型和错误码判断（只有 Claude 的两种“钱的问题”没有错误码，要认官方写明的固定开头）：
//   连不上、限流、服务忙、密钥失效、拒答  → switchable：调用方可以换另一家，并在结果里记下原因
//   余额、付款、花费上限                 → 照实报告，不换：换了等于替用户多花另一家的钱
//   输出被截断、格式不对                 → 不重试也不换：重跑只会再花一次钱，多半是说明或上限的问题
//
// 每次失败都存进 speaking_provider_responses（provider 带 -error 后缀）。别写 catch {} 就算了：
// 以前密钥过期一周没人发现，就是因为错误被吞掉了，页面上只看到“高档复核未完成”。
import { claudeSchema } from './schemas.js';
import { claudeReady, modelSettings } from './versions.js';

export class ProviderError extends Error {
  constructor(message, { reason = '', switchable = false } = {}) {
    super(message);
    this.reason = reason;
    this.switchable = switchable;
  }
}

const count = n => (Number.isFinite(n) && n >= 0 ? n : null);
const KEPT = '声音证据已保留。';

export async function saveResponse(env, jobId, provider, purpose, data) {
  await env.DB.prepare('INSERT OR IGNORE INTO speaking_provider_responses (job_id, provider, purpose, response_json) VALUES (?, ?, ?, ?)')
    .bind(jobId, provider, purpose, JSON.stringify(data)).run();
}
// 存失败记录本身出错时不能盖掉真正的失败原因。
const saveFailure = (env, jobId, provider, purpose, failure) => {
  console.error('provider failed', { provider, purpose, ...failure });
  return saveResponse(env, jobId, provider + '-error', purpose, failure).catch(() => {});
};

// ---------- OpenAI（Responses API） ----------

export async function postOpenAI({ env, fetch }, payload, { timeoutMs, encode = JSON.stringify }) {
  const send = () => fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: encode(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let response = await send();
  // 加速档没开通时请求会被直接拒绝（不计费）：换回标准档再发一次，只此一次。
  if (response.status === 400 && payload.service_tier !== 'default') {
    const error = await response.clone().json().catch(() => ({}));
    if (/service_tier|priority|fast/i.test(JSON.stringify(error?.error || ''))) {
      payload.service_tier = 'default';
      response = await send();
    }
  }
  return response;
}

export const openaiText = data => (data?.output || []).flatMap(o => o.content || []).filter(c => c.type === 'output_text').map(c => c.text).join('');

export function openaiUsage(data, response) {
  const u = data?.usage || {};
  return {
    requestId: response.headers.get('x-request-id') || null,
    inputTokens: count(u.input_tokens), cachedInputTokens: count(u.input_tokens_details?.cached_tokens), cacheWriteTokens: count(u.input_tokens_details?.cache_write_tokens), audioTokens: count(u.input_tokens_details?.audio_tokens),
    outputTokens: count(u.output_tokens), reasoningTokens: count(u.output_tokens_details?.reasoning_tokens),
  };
}

// OpenAI 把余额用完、花费上限到顶也放在 429 里，和真正的限流混在一起，要看 code 和 type 才分得开：
//   credit_balance_exhausted、organization / project / api_key_spend_limit_exceeded、organization_usage_limit_exceeded、insufficient_quota → 钱的问题
//   rate_limit_exceeded、slow_down → 限流，等一会儿就好
const OPENAI_BILLING = /quota|credit|billing|spend_limit|usage_limit/i;
export function openaiFailure(status, error) {
  const { code, type } = error?.error || {};
  if (status === 402 || OPENAI_BILLING.test(`${code || ''} ${type || ''}`)) return 'credits-exhausted';
  return status === 429 ? 'rate-limit' : status >= 500 ? 'service-unavailable' : 'http-' + status;
}

// gpt-6.2 以后的型号（包括 6.3 Astra）把顶层 instructions 接在 input 后面，每次都按原价算。
// 想让长说明吃到缓存价，得把它放进 input 最前面的 developer 消息，再打上标记；mode: explicit 表示只缓存打了标记的这一段。
// 不写 mode 的话，录音和图也会被写进缓存，这部分按 1.25 倍收，下次又用不上。https://developers.openai.com/api/docs/guides/prompt-caching
const cachedRules = (instructions, input) => ({
  prompt_cache_options: { mode: 'explicit' },
  input: [{ role: 'developer', content: [{ type: 'input_text', text: instructions, prompt_cache_breakpoint: { mode: 'explicit' } }] }, ...(typeof input === 'string' ? [{ role: 'user', content: input }] : input)],
});

export async function askOpenAI(ctx, { jobId, purpose, model, effort, tier, cacheRules = false, instructions, input, schemaName, schema, maxOutputTokens = 3000, timeoutMs = 60000, encode, kept = KEPT }) {
  const payload = {
    model, reasoning: { effort }, service_tier: tier, store: false, max_output_tokens: maxOutputTokens, ...(cacheRules ? cachedRules(instructions, input) : { instructions, input }),
    text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } },
  };
  let response;
  try {
    response = await postOpenAI(ctx, payload, { timeoutMs, encode });
  } catch (error) {
    await saveFailure(ctx.env, jobId, 'openai', purpose, { stage: 'connection', type: String(error?.name || '') });
    throw new ProviderError('内容服务超时或连接中断，' + kept, { reason: 'connection', switchable: true });
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const reason = openaiFailure(response.status, error), broke = reason === 'credits-exhausted';
    await saveFailure(ctx.env, jobId, 'openai', purpose, { stage: 'http', status: response.status, reason, code: String(error?.error?.code || ''), type: String(error?.error?.type || '') });
    throw new ProviderError(broke ? 'OpenAI 余额或额度不足，未改用其他来源；' + kept : `OpenAI 内容服务暂不可用（${response.status}），` + kept, { reason, switchable: !broke });
  }
  let data = null, value = null;
  try {
    data = await response.json();
    await saveResponse(ctx.env, jobId, 'openai', purpose, data);
    value = JSON.parse(openaiText(data));
  } catch { /* 下面按“没有完整返回”处理 */ }
  if (data?.status !== 'completed' || !value) throw new ProviderError('内容结果没有完整返回，不显示猜测分数，也没有自动重试。', { reason: 'incomplete' });
  return { value, provider: 'openai', model: data.model || model, profile: { model, effort, tier: data.service_tier || payload.service_tier }, usage: openaiUsage(data, response) };
}

// ---------- Claude（Messages API） ----------

const claudeHeaders = env => ({ 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': env.ANTHROPIC_API_KEY });
const systemBlock = instructions => [{ type: 'text', text: instructions, cache_control: { type: 'ephemeral' } }];
const outputFormat = schema => ({ type: 'json_schema', schema: claudeSchema(schema) });
// 付款失败是 402，每月层级上限是 429 加错误码；自己设的花费上限和预付余额用完却是普通的 400，没有错误码，只能认这两句开头：
//   https://platform.claude.com/docs/en/api/rate-limits#setting-your-own-spend-limit
//   https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers
const OUT_OF_MONEY = /^(You have reached your specified (workspace )?API usage limits|Your credit balance is too low)/i;
const BILLING = f => f.status === 402 || f.type === 'billing_error' || f.code === 'enforced_spend_limit_reached' || ([400, 429].includes(f.status) && OUT_OF_MONEY.test(f.message));

export async function askClaude(ctx, { jobId, purpose, instructions, content, schema }) {
  const { env, fetch } = ctx, { model, effort } = modelSettings(env).claude;
  const fail = async (failure, message, options) => {
    await saveFailure(env, jobId, 'anthropic', purpose, failure);
    throw new ProviderError(message, options);
  };
  let response;
  try {
    response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: claudeHeaders(env), signal: AbortSignal.timeout(60000),
      // 长说明放 system 并打缓存标记：5 分钟内再评，这一大段按缓存价算，也更快。
      // max_tokens 给足 16000：思考也算在里面，给少了会在正文写完之前截断。
      body: JSON.stringify({ model, max_tokens: 16000, system: systemBlock(instructions), messages: [{ role: 'user', content }], output_config: { effort, format: outputFormat(schema) } }),
    });
  } catch (error) {
    return fail({ stage: 'connection', type: String(error?.name || '') }, 'Claude 内容服务连接中断，' + KEPT, { reason: 'connection', switchable: true });
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const failure = { stage: 'http', status: response.status, type: String(error?.error?.type || ''), code: String(error?.error?.details?.error_code || ''), message: String(error?.error?.message || '').slice(0, 300) };
    if (BILLING(failure)) return fail(failure, `Claude 账户余额、付款或花费上限受限（${response.status}），未改用其他来源；` + KEPT, { reason: 'quota' });
    return fail(failure, `Claude 内容服务暂不可用（${response.status}），` + KEPT, { reason: 'http-' + response.status, switchable: true });
  }
  let data = null, value = null;
  try {
    data = await response.json();
    await saveResponse(env, jobId, 'anthropic', purpose, data);
    if (data.stop_reason === 'end_turn') value = JSON.parse((data.content || []).filter(c => c.type === 'text').map(c => c.text).join(''));
  } catch { /* 下面按“没有完整返回”处理 */ }
  if (data?.stop_reason === 'refusal') return fail({ stage: 'refusal', status: 200 }, 'Claude 拒绝作答，' + KEPT, { reason: 'refusal', switchable: true });
  if (!value) return fail({ stage: 'incomplete', status: 200, type: String(data?.stop_reason || '') }, 'Claude 内容结果没有完整返回，未自动重试。', { reason: 'incomplete' });
  const u = data.usage || {};
  return {
    value, provider: 'anthropic', model: data.model || model, profile: { model, effort, tier: u.service_tier || null },
    usage: { requestId: response.headers.get('request-id') || null, inputTokens: count(u.input_tokens), cachedInputTokens: count(u.cache_read_input_tokens), cacheWriteTokens: count(u.cache_creation_input_tokens), outputTokens: count(u.output_tokens) },
  };
}

// 免费自检：查一次型号、数一次 token，不生成内容。密钥过期、型号下架、请求格式不对都能在这里看出来；看不到账户余额。
export async function checkClaude({ env, fetch }, instructions, schema) {
  if (!claudeReady(env)) return { configured: false };
  const { model } = modelSettings(env).claude;
  const call = async (url, init) => {
    try {
      const response = await fetch(url, { ...init, headers: claudeHeaders(env), signal: AbortSignal.timeout(20000) });
      const body = await response.json().catch(() => ({}));
      return { ok: response.ok, status: response.status, type: String(body?.error?.type || ''), message: String(body?.error?.message || '').slice(0, 300), ...(response.ok && body.input_tokens ? { inputTokens: body.input_tokens } : {}) };
    } catch (error) {
      return { ok: false, status: 0, type: String(error?.name || ''), message: '' };
    }
  };
  return {
    configured: true, model,
    modelLookup: await call('https://api.anthropic.com/v1/models/' + model, { method: 'GET' }),
    requestShape: await call('https://api.anthropic.com/v1/messages/count_tokens', { method: 'POST', body: JSON.stringify({ model, system: systemBlock(instructions), messages: [{ role: 'user', content: 'check' }], output_config: { format: outputFormat(schema) } }) }),
  };
}

// Azure 的短期授权（约 10 分钟有效）。浏览器拿它直接连识别服务，真正的密钥不出 Worker。
export async function azureToken({ env, fetch }, region) {
  try {
    const response = await fetch(`https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY }, signal: AbortSignal.timeout(15000) });
    const token = response.ok ? await response.text() : '';
    return token && token.length <= 20000 ? token : null;
  } catch {
    return null;
  }
}
