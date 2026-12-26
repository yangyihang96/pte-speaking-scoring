// 让能直接听音频的模型（gpt-6.3-astra）听整段录音：逐字听写、标出听不清的地方、给发音和流利度两项 0–5 档。
//
// 盲听：只告诉它题型和时长，不给题目原文、参考答案，也不给 Azure 的转写。给了它就会往标准答案上靠，听不出学员真正说了什么。
// 听成了：听写替换 Azure 的文字，档位替换 Azure 的档位；Azure 的原结果留在 evidence.azure 和 soundBands.azure 里作对照。
// 没听成（超时、断线、额度不足、格式不对、和 Azure 差得离谱）：整轮退回 Azure 的文字和档位，原因写进 evidence.listen.reason。
import { LISTEN_RULES } from './prompts.js';
import { LISTEN_SCHEMA, LISTEN_SPEECH } from './schemas.js';
import { openaiFailure, openaiText, openaiUsage, postOpenAI, saveResponse } from './providers.js';
import { POLICY, modelSettings } from './versions.js';

export const LISTEN_BANDS_VERSION = 'astra-bands-v1';
const TASK_NAMES = {
  di: 'Describe Image', ra: 'Read Aloud', rs: 'Repeat Sentence', rl: 'Retell Lecture', sgd: 'Summarize Group Discussion',
  rts: 'Respond to a Situation', asq: 'Answer Short Question', numbers: 'Number reading drill',
};
const PCM_MARK = '@@listen-pcm@@';
const round1 = n => Math.round(n * 10) / 10, round2 = n => Math.round(n * 100) / 100;
const isBand = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 5;
export const words = text => String(text || '').toLowerCase().replace(/[‘’ʼ]/g, "'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g) || [];

// 听写按要求用数字写数（2019、40%），Azure 写成英文单词（twenty nineteen）：算两份文字像不像时，两边都不计数字。
const NUMBER_WORDS = new Set('zero oh nought one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion trillion point percent per cent'.split(' '));
const isNumber = word => /\d/.test(word) || NUMBER_WORDS.has(word);

// 两份文字的最长公共子序列：算一致程度，也用来把“听不清的地方”对到 Azure 的词时间上。
function commonWords(a, b) {
  const n = a.length, m = b.length;
  if (!n || !m) return [];
  if (n * m > 400000) return null;
  const width = m + 1, best = new Uint16Array((n + 1) * width), pairs = [];
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i * width + j] = a[i] === b[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

// 听不清的每一处大概在第几秒：听写模型不给时间，用 Azure 的词时间估，只用来回听。
function locate(unclear, transcript, azureWords, owner, pairs) {
  const said = words(transcript), timed = azureWords.filter(w => Number.isFinite(w.offset) && Number.isFinite(w.duration));
  const first = timed.length ? Math.min(...timed.map(w => w.offset)) : 0, last = timed.length ? Math.max(...timed.map(w => w.offset + w.duration)) : 0;
  const azureWordOf = new Map((pairs || []).map(([i, j]) => [i, owner[j]]));
  let cursor = 0;
  return unclear.map((item, k) => {
    const phrase = words(item.text);
    const find = from => { for (let p = from; p + phrase.length <= said.length; p++) if (phrase.every((w, x) => said[p + x] === w)) return p; return -1; };
    let at = phrase.length ? find(cursor) : -1;
    if (at < 0 && phrase.length) at = find(0);
    let start = first, end = last;
    const wordIds = [];
    if (at >= 0) {
      cursor = at + phrase.length;
      const inside = [...new Set([...Array(phrase.length).keys()].map(x => azureWordOf.get(at + x)).filter(x => x !== undefined))].map(x => azureWords[x]);
      if (inside.length) {
        start = Math.min(...inside.map(w => w.offset));
        end = Math.max(...inside.map(w => w.offset + w.duration));
        wordIds.push(...inside.map(w => w.id).filter(Boolean));
      } else {
        let before = null, after = null;
        for (const [i, j] of pairs || []) { if (i < at) before = owner[j]; else if (i >= at + phrase.length && after === null) after = owner[j]; }
        if (before !== null) start = azureWords[before].offset + azureWords[before].duration;
        if (after !== null) end = azureWords[after].offset;
      }
    }
    if (!(end > start)) end = Math.min(last || start + 0.6, start + 0.6);
    return { segmentId: 'listen-' + (k + 1), start: round2(start), end: round2(Math.max(end, start)), text: item.text, heardAs: item.heardAs, wordIds, source: 'listen', timing: 'estimated' };
  });
}

// ---------- 请求里和录音有关的部分、听写结果的整理：和“只用 Astra”（astra.js）共用 ----------

export const listenBrief = (taskType, seconds) => ({
  task: TASK_NAMES[taskType] || 'Speaking practice', ...(Number.isFinite(seconds) ? { seconds: round1(seconds) } : {}),
  ...(taskType === 'numbers' ? { note: 'The speaker reads separate numbers one after another; separate the numbers in the transcript with "; ".' } : {}),
});

export const RECORDING_PART = { type: 'input_audio', audio_url: 'data:audio/pcm;base64,' + PCM_MARK, format: { type: 'audio/pcm', sample_rate: 16000 } };

// Workers 免费版每次请求只有 10 毫秒 CPU，JSON.stringify 逐字扫一遍整段录音（40 秒约 1.7 MB）就用掉大半。
// 所以先序列化不带录音的部分，再把 base64 原文直接接进占位处（它的字符都不需要转义，上传时已经核对过）。
export const encodeRecording = pcmBase64 => body => {
  const text = JSON.stringify(body), at = text.indexOf(PCM_MARK);
  return text.slice(0, at) + pcmBase64 + text.slice(at + PCM_MARK.length);
};

// 听写结果能不能用：不能用就给出 problem，能用就整理成统一的样子。bands 为 null 表示档位超出 0–5，不能采用。
export function readListening(value) {
  if (typeof value?.transcript !== 'string' || !Array.isArray(value.unclear) || !LISTEN_SPEECH.includes(value.speech)) return { problem: 'invalid-output' };
  if (value.speech !== 'english') return { problem: 'speech-' + value.speech };
  const transcript = value.transcript.replace(/\s+/g, ' ').trim(), heard = words(transcript);
  if (!heard.length || transcript.length > 8000) return { problem: heard.length ? 'transcript-too-long' : 'empty-transcript' };
  const unclear = value.unclear.filter(u => typeof u?.text === 'string' && u.text.trim() && transcript.includes(u.text.trim())).slice(0, 12)
    .map(u => ({ text: u.text.trim(), heardAs: (Array.isArray(u.heardAs) ? u.heardAs : []).filter(x => typeof x === 'string' && x.trim()).slice(0, 3).map(x => x.trim().slice(0, 120)) }));
  const reason = x => (typeof x === 'string' ? x.trim().slice(0, 120) : '');
  const bands = isBand(value.pronunciationBand) && isBand(value.fluencyBand) ? {
    version: LISTEN_BANDS_VERSION, scale: 5, status: 'scored', pronunciationBand: round1(value.pronunciationBand), fluencyBand: round1(value.fluencyBand),
    reasons: { pronunciation: reason(value.pronunciationReason), fluency: reason(value.fluencyReason) },
  } : null;
  return { transcript, heard, unclear, bands };
}

export async function listenToRecording(ctx, { evidence, pcmBase64, seconds, taskType, jobId }) {
  const { env } = ctx, { model, effort, tier, off } = modelSettings(env).listen, started = Date.now();
  const done = (status, extra = {}) => {
    evidence.listen = { policy: POLICY.listen, status, model, effort, ms: Date.now() - started, ...extra };
    return evidence;
  };
  if (off) return done('skipped', { reason: 'disabled', ms: 0 });

  const payload = {
    model, reasoning: { effort }, service_tier: tier, store: false, max_output_tokens: 6000, instructions: LISTEN_RULES,
    input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify(listenBrief(taskType, seconds)) }, RECORDING_PART] }],
    text: { format: { type: 'json_schema', name: 'speech_listen_v1', strict: true, schema: LISTEN_SCHEMA } },
  };

  let response, data = null, value = null;
  try {
    response = await postOpenAI(ctx, payload, { timeoutMs: Math.round(45000 + 250 * seconds), encode: encodeRecording(pcmBase64) });
  } catch (error) {
    return done('fallback', { reason: ['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'connection' });
  }
  if (!response.ok) return done('fallback', { reason: openaiFailure(response.status, await response.json().catch(() => ({}))), tier: payload.service_tier });
  try {
    data = await response.json();
    await saveResponse(env, jobId, 'openai', 'listen', data);
    value = JSON.parse(openaiText(data));
  } catch { /* 下面按格式不对处理 */ }

  const meta = { tier: data?.service_tier || payload.service_tier, returnedModel: data?.model || model, usage: openaiUsage(data, response) };
  if (data?.status !== 'completed') return done('fallback', { reason: 'incomplete', ...meta });
  const { problem, transcript, heard, unclear, bands } = readListening(value);
  if (problem) return done('fallback', { reason: problem, ...meta });

  // 和 Azure 几乎对不上（只回了几个词，或写出录音里没有的内容）：这一轮不信它。
  const azureWords = evidence.words || [], azure = [], owner = [];
  azureWords.forEach((w, k) => { for (const t of words(w.word)) { azure.push(t); owner.push(k); } });
  const pairs = commonWords(heard, azure), longest = Math.max(heard.filter(w => !isNumber(w)).length, azure.filter(w => !isNumber(w)).length);
  const agreement = pairs && longest ? Math.round(100 * pairs.filter(([i]) => !isNumber(heard[i])).length / longest) / 100 : null;
  if (agreement !== null && longest >= 6 && agreement < 0.3) return done('fallback', { reason: 'low-agreement', agreement, ...meta });

  const segments = locate(unclear, transcript, azureWords, owner, pairs);
  evidence.azure = { transcript: evidence.transcript, transcription: evidence.transcription };
  evidence.transcript = transcript;
  evidence.transcriptSource = 'listen';
  evidence.transcription = { status: segments.length ? 'needs-review' : 'screen-passed', method: 'listen-unclear-1', notPronunciationScore: true, segments };

  if (bands) {
    const before = evidence.soundBands;
    evidence.soundBands = {
      ...bands, audioHash: evidence.audioHash, alignmentRevision: evidence.alignmentRevision, replay: before?.replay || [],
      ...(before ? { metrics: before.metrics, azure: { version: before.version, pronunciationBand: before.pronunciationBand, fluencyBand: before.fluencyBand } } : {}),
    };
  }
  return done('ok', { ...meta, agreement, unclear: segments.length, bands: bands ? 'listen' : 'azure' });
}

// Azure 只差“有一段说话没对上词”（多半是拖长的 um 或吞掉的小词）时，也请模型听一遍；听成了就由它补上，照常计分。
// 识别中断、时间错乱、录音不可靠这些问题不走这条路：那是证据本身坏了，换谁听都补不回来。
const GAP_ISSUES = ['疑似说话区域没有充分对应识别词语，需要声音证据复核。', '疑似说话区域返回了未识别事件，与完整识别结论不一致，请回听核对。'];
export const onlyMissedSpeech = e => e?.status === 'needs-review' && !e.paidExtrasReturned && e.audio?.reliable === true && e.words?.length > 0
  && e.issues?.length > 0 && e.issues.every(issue => GAP_ISSUES.includes(issue));

export function acceptListenedGap(evidence) {
  if (evidence.listen?.status !== 'ok' || evidence.soundBands?.version !== LISTEN_BANDS_VERSION) return evidence;
  evidence.azure = { ...evidence.azure, status: evidence.status, reason: evidence.reason, issues: evidence.issues };
  Object.assign(evidence, { status: 'scored', issues: [], reason: '', coverage: { ...evidence.coverage, speechRepresented: 'listened' } });
  return evidence;
}
