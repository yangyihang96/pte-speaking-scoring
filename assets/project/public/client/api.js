// 和 Worker 说话。超时要比服务端最慢的情况长：两家模型加裁定最坏要三次调用。
const TIMEOUT = { content: 280000, speech: 150000 };
const QUOTA_GUARD = 0.95;

export async function api(path, payload) {
  let response, data;
  try {
    response = await fetch('/api/speaking/' + path, {
      method: payload ? 'POST' : 'GET', credentials: 'same-origin', signal: AbortSignal.timeout(TIMEOUT[path] || 30000),
      ...(payload ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) } : {}),
    });
  } catch {
    throw new Error('连接中断或等太久了。录音和已有成绩都在，点“恢复本轮评测”接着评。');
  }
  try { data = await response.json(); } catch { throw new Error('评测结果没有完整传回来，点“恢复本轮评测”重新读取。'); }
  if (!response.ok) throw Object.assign(new Error(data?.error || 'AI 评测暂不可用，录音已保留。'), { status: response.status });
  return data;
}

// Azure 授权 10 分钟有效，留 2 分钟余量。准备录音时就先取好，开口时不用等。
let cached = null;
export async function authorize() {
  if (cached && Date.now() - cached.at < 8 * 60000) return cached;
  cached = { ...await api('token', {}), at: Date.now() };
  return cached;
}

// Azure 免费档每月 5 小时。快用完时不再自动评分，改成用户自己点，免得月底突然没得用。
export const quotaIsLow = ({ azureMonth }) => azureMonth?.limitSeconds > 0 && azureMonth.usedSeconds >= QUOTA_GUARD * azureMonth.limitSeconds;
export const monthUsage = () => cached?.azureMonth || null;
