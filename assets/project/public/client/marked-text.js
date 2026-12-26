// 把三样东西对到同一段话上：听写出来的文字、Azure 的逐词时间和发音分、内容核对的结论。
// 只负责“这个标记该放在哪个词上”，不改分数、不下结论；画成网页在 result-view.js。
import { soundBands } from '../shared/policy.js';
import { align, tokenize } from '../shared/text-alignment.js';

export const WEAK_BELOW = 60; // 发音分低于它就标出来，和 speech-bands.js 挑“可以回听的位置”用的是同一条线
const FILLER = /^(?:u+m+|u+h+|e+r+m*|h+m+|m{2,})$/;

const endOf = w => w.offset + w.duration;
const lastIndex = (list, test) => { for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) return i; return -1; };

// 每个词在文字里的起止位置。切法和 tokenize 一样，这样各处的“第几个词”才对得上。
const wordsIn = text => [...text.matchAll(/[A-Za-z0-9]+(?:['‘’ʼ][A-Za-z0-9]+)*/g)]
  .map(m => ({ start: m.index, end: m.index + m[0].length, text: m[0], token: m[0].toLowerCase().replace(/[‘’ʼ]/g, "'") }));

// 给听写文字里的每个词找时间。两家写法常常不同（44 和 forty four），对不上的那一小段按整段的起止算。
function addTimes(words, heard) {
  const tokens = heard.flatMap(w => tokenize(w.word).map(token => ({ token, w })));
  if (!words.length || !tokens.length) return;
  let operations;
  try { ({ operations } = align(tokens.map(t => t.token).join(' '), words.map(w => w.token).join(' '))); } catch { return; } // 太长就不标时间，文字照样能看
  let run = { heard: [], said: [] }, previous = null;
  const settle = next => {
    const inside = [...new Set(run.heard)];
    for (const word of run.said) {
      if (inside.length) {
        const scores = inside.map(w => w.accuracy).filter(Number.isFinite);
        Object.assign(word, { from: inside[0].offset, to: endOf(inside.at(-1)), accuracy: scores.length ? Math.min(...scores) : null, heardAs: inside.map(w => w.word).join(' ') });
      } else {
        // 听写模型听到、Azure 没听到的词（多半是 um）：就在前后两个词之间。空当太小时把前后的词也放进来，不然点了听不到东西。
        const from = previous ? endOf(previous) : 0, to = next ? next.offset : from + 1, tight = to - from < 0.15;
        Object.assign(word, { from: tight && previous ? previous.offset : from, to: tight && next ? endOf(next) : Math.max(to, from + 0.15), heardAs: '' });
      }
    }
    run = { heard: [], said: [] };
  };
  for (const o of operations) {
    const w = o.referenceIndex === null ? null : tokens[o.referenceIndex].w, word = o.spokenIndex === null ? null : words[o.spokenIndex];
    if (o.type === 'match') {
      settle(w);
      Object.assign(word, { from: w.offset, to: endOf(w), accuracy: w.accuracy ?? null, sounds: w.phonemes || [] });
      previous = w;
    } else {
      if (w) run.heard.push(w);
      if (word) run.said.push(word);
    }
  }
  settle(null);
}

// 朗读、跟读：读成别的词就划掉、写上原文；漏读的补在原来的位置；多读的划掉。判定为写法不同、同音的不扣分，也不标。
// 对不上号（比如旧版本存下来的结果）就返回 false，由页面改用列表来写。
function addReading(words, { alignment, reading }, after) {
  if (!alignment.spokenTokens?.every((token, i) => words[i]?.token === token)) return false;
  let nth = 0, previous = -1;
  for (const o of alignment.operations) {
    if (o.spokenIndex !== null) previous = o.spokenIndex;
    if (o.type === 'match') continue;
    const verdict = reading?.verdicts?.[nth++]?.verdict || 'counted';
    if (verdict !== 'counted' && verdict !== 'uncertain') continue;
    const unsure = verdict === 'uncertain';
    if (o.type === 'deletion') after(previous, { kind: 'missing', text: o.reference, unsure });
    else words[o.spokenIndex].slip = { kind: o.type === 'insertion' ? 'extra' : 'misread', source: o.reference, unsure };
  }
  return true;
}

// 引用的话在原话的哪几个词上。服务器已经核对过引用是真的；模型引用时会去掉 um 和重复的词，所以中间可以隔几个词，取隔得最少的那一处。
function findQuote(words, quote) {
  let best = null;
  if (quote.length) words.forEach((word, first) => {
    if (word.token !== quote[0]) return;
    let at = first + 1, matched = 1, skipped = 0;
    for (; matched < quote.length && at < words.length && skipped <= 6; at++) if (words[at].token === quote[matched]) matched++; else skipped++;
    if (matched === quote.length && (!best || skipped < best.skipped)) best = { first, last: at - 1, skipped };
  });
  return best;
}

// 看图、复述这类：每一条说法引用的是你的原话，就在那几个词后面打 ✓、✗、？。
function addClaims(words, claims, after) {
  const loose = [];
  for (const claim of claims) {
    const place = findQuote(words, tokenize(claim.quote));
    if (!place) { loose.push(claim); continue; }
    const { first, last } = place;
    if (claim.status !== 'supported') for (let i = first; i <= last; i++) words[i].doubted = claim.status === 'contradicted' ? 'wrong' : 'unsure';
    after(last, { kind: 'check', claim });
  }
  return loose;
}

function addSound(words, spots, after) {
  for (const word of words) {
    if (Number.isFinite(word.accuracy) && word.accuracy < WEAK_BELOW) word.weak = true;
    if (FILLER.test(word.token)) word.wasted = '填充音';
  }
  for (const spot of spots) {
    if (spot.kind === 'pause') {
      const i = lastIndex(words, w => w.to <= spot.start + 0.05);
      if (i >= 0) after(i, { kind: 'pause', from: spot.start, to: spot.end, summary: spot.summary });
    } else if (spot.kind === 'fluency') {
      const i = lastIndex(words, w => w.from >= spot.start - 0.02 && w.to <= spot.end + 0.02);
      if (i >= 0) words[i].wasted ||= spot.summary;
    }
  }
}

// 返回按顺序排好的小块：
//   text     词和词之间的空格、标点
//   word     一个词；有 from/to 就能单独听。weak 发音差；wasted um、重复；slip 读错或多读；doubted 说得不对
//   missing  漏读的原文    pause  停顿    check  内容核对的一条结论
// 和两样放不进这段话的：loose（引用在原话里找不到的说法）、readingShown（朗读的差异有没有标进来）。
export function markText({ text, evidence, content, spots = [] }) {
  const words = wordsIn(text), marks = new Map(), after = (i, mark) => marks.set(i, [...(marks.get(i) || []), mark]);
  addTimes(words, evidence?.words || []);
  addSound(words, spots, after);
  const readingShown = content?.alignment ? addReading(words, content, after) : false, loose = addClaims(words, content?.claims || [], after);
  const pieces = (marks.get(-1) || []).slice();
  let at = 0;
  const gap = to => { if (to > at) pieces.push({ kind: 'text', text: text.slice(at, to) }); at = to; };
  words.forEach((word, i) => {
    gap(word.start);
    const { start, end, token, ...rest } = word;
    pieces.push({ kind: 'word', ...rest });
    at = end;
    // 标记放在紧跟着的标点后面：“cars.✓”，不是“cars✓.”。
    if (marks.has(i)) { gap(end + /^[^\sA-Za-z0-9]*/.exec(text.slice(end))[0].length); pieces.push(...marks.get(i)); }
  });
  gap(text.length);
  return { pieces, loose, readingShown };
}

// 这一轮拿来评内容的文字：用户改过就用改过的，否则用听写出来的。
export const spokenText = ({ evidence, content }) => String((content?.transcriptSource === 'manual' ? content.transcript : evidence?.transcript) || '').trim();

export const markResult = result => markText({ text: spokenText(result), evidence: result.evidence, content: result.content, spots: soundBands(result)?.replay || [] });
