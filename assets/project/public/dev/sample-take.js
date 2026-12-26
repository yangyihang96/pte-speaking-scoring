// 造一段“假录音”：一段有声音的 PCM，加上和它对得上的识别事件。只用于离线测试和本机演示，不需要麦克风，也不花钱。
// 声音是一串嘟嘟声，每个词 0.3 秒、词间 0.05 秒，有轻有重；对打分程序来说，它和真录音走的是同一条路。
import { analyzeSamples } from '../shared/audio-activity.js';

const RATE = 16000, ticks = seconds => Math.round(seconds * 1e7);
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'x x twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const under100 = n => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''));

function spoken(token) {
  const percent = /%$/.test(token) ? ' percent' : '', plain = token.replace(/[,%]/g, '');
  if (!/^\d+(\.\d+)?$/.test(plain)) return token;
  const [whole, fraction] = plain.split('.'), n = Number(whole);
  let words;
  if (!token.includes(',') && n >= 1100 && n < 2100 && n % 100 >= 10) words = under100(Math.floor(n / 100)) + ' ' + under100(n % 100);
  else if (n < 100) words = under100(n);
  else if (n < 1000) words = ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' and ' + under100(n % 100) : '');
  else words = under100(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + spoken(String(n % 1000)) : '');
  return words + (fraction ? ' point ' + [...fraction].map(d => ONES[d]).join(' ') : '') + percent;
}

// Azure 的逐词结果是小写单词，数字写成英文：这里照着做。
export const spokenWords = text => String(text).replace(/[;:!?"()]|[.,](?=\s|$)/g, ' ').split(/\s+/).filter(Boolean).flatMap(token => spoken(token).toLowerCase().split(' '));

// 选项都是用来造“出毛病的录音”的：
//   pauses     {词序号: 秒}  在这个词后面停顿（没有声音）
//   gap        {after, seconds}  在这个词后面有一段“有声音、没识别出词”的空当，像拖长的 um
//   accuracy   每个词的发音分，可以是数字，也可以是 (词, 序号) => 数字
//   confidence 识别可信度；ended: false 表示识别中途断了；clipped 表示整段爆音
export function sampleTake(text, { pauses = {}, gap = null, accuracy = 92, confidence = 0.95, ended = true, clipped = false, salt = 0 } = {}) {
  const list = Array.isArray(text) ? text : spokenWords(text), words = [], loud = [];
  let at = 0.3;
  list.forEach((word, i) => {
    const score = typeof accuracy === 'function' ? accuracy(word, i) : accuracy;
    words.push({ Word: word, Offset: ticks(at), Duration: ticks(0.3), PronunciationAssessment: { AccuracyScore: score, ErrorType: 'None' },
      Phonemes: [...word].slice(0, 3).map(p => ({ Phoneme: p, PronunciationAssessment: { AccuracyScore: score } })) });
    loud.push([at - 0.03, at + 0.33]);
    at += 0.35 + (pauses[i] || 0);
    if (gap?.after === i) { loud.push([at - 0.03, at + gap.seconds]); at += gap.seconds; }
  });
  const end = at - 0.05, seconds = Math.max(2, Math.ceil(end + 0.4)), pcm = new Int16Array(seconds * RATE);
  loud.forEach(([from, to], n) => {
    const start = Math.max(0, Math.round(from * RATE)), stop = Math.min(pcm.length, to * RATE), peak = 2600 + 6400 * Math.abs(Math.sin(n * 2.4)); // 每个词轻重不同，波形才像说话
    for (let i = start; i < stop; i++) pcm[i] = clipped ? (i % 40 < 20 ? 32767 : -32767) : Math.round(Math.sin(i * 2 * Math.PI * 180 / RATE) * peak * (0.45 + 0.55 * Math.sin(Math.PI * (i - start) / (stop - start))));
  });
  pcm.set([12, 8, 4, 0].map(shift => (salt >> shift) & 15), pcm.length - 4); // 让两段内容相同的录音也有不同的哈希；拆成四个很小的数，听不见，波形上也看不出
  const payload = { Id: 'segment-1', RecognitionStatus: 'Success', Offset: ticks(0.2), Duration: ticks(end - 0.1),
    NBest: [{ Confidence: confidence, Lexical: list.join(' '), Display: list.join(' '), PronunciationAssessment: { FluencyScore: 88 }, Words: words }] };
  return {
    pcm: pcm.buffer, seconds,
    events: [{ type: 'final', sessionId: 'sample-session', resultId: 'segment-1', payload }],
    processing: { mode: 'live', started: true, endedNormally: ended, submittedSeconds: seconds, sessionId: 'sample-session', termination: ended ? 'session-stopped' : 'canceled', error: ended ? null : 'canceled' },
  };
}

// 演示用的小毛病：中间停一下，最长的两个词读得差。不然成绩单上看不到停顿和差音是怎么标的。只看文字本身，同一道题每次都一样。
export function sampleFlaws(text) {
  const words = spokenWords(text);
  if (words.length < 12) return {};
  const hard = [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 2);
  return { pauses: { [Math.floor(words.length * 0.4)]: 1.4 }, accuracy: (word, i) => (word === hard[0] ? 46 : word === hard[1] ? 55 : 84 + (i * 5) % 13) };
}

// 包成“边录边识别”模块的返回格式，可以直接交给 runScoring({ live })。
export async function sampleLiveResult(text, options) {
  const take = sampleTake(text, options), samples = Float32Array.from(new Int16Array(take.pcm), v => v / 32768);
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', take.pcm)), b => b.toString(16).padStart(2, '0')).join('');
  return { ok: true, pcm: take.pcm, hash, audio: { ...analyzeSamples(samples, RATE), duration: take.seconds }, speech: { events: take.events, processing: take.processing } };
}
