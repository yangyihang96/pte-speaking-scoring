// 数字专项：把“听到的文字”切成一个个数字，再和题目逐个对。
// twenty nineteen = 2019，forty percent = 40%，three point five = 3.5；认不出的写法宁可当“没认出”，不往答案上猜。
const SMALL = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const values = new Map([...SMALL.map((w, i) => [w, i]), ...TENS.map((w, i) => [w, i * 10]).filter(([w]) => w), ['oh', 0], ['o', 0], ['nought', 0]]);
const scales = { thousand: 1000, million: 1000000, billion: 1000000000, trillion: 1000000000000 };
// 数字会合法地连着重复（twenty twenty、two two five），流利度规则靠这份词表不把它们当成卡顿。
export const NUMBER_WORDS = new Set([...values.keys(), 'hundred', ...Object.keys(scales)]);
let cachedVocabulary, cachedTrie;
function tokenize(text) {
  return (String(text || '').normalize('NFKC').toLowerCase()
    .replace(/\d{1,3}(?:,\d{3})+(?:\.\d+)?/g, n => n.replace(/,/g, ''))
    .replace(/[–—]/g, ' to ')
    .match(/[$£€]?-?(?:\d+(?:\.\d+)?|\.\d+)(?:st|nd|rd|th)?%?|[a-z]+|[%$£€]|[|;,!?]|\.(?!\d)/g) || [])
    .map(w => /^[|;,!?\.]$/.test(w) ? '|' : w);
}
export function canonical(text) {
  return String(text || '').normalize('NFKC').toLowerCase().replace(/,/g, '')
    .replace(/[–—]/g, 'to').replace(/\s+/g, '')
    .replace(/^(\d{4})to(\d{1,2})$/, (_, a, b) => a + 'to' + (a.slice(0, 4 - b.length) + b))
    .replace(/^\$(.+)$/, '$1dollar').replace(/^£(.+)$/, '$1pound').replace(/^€(.+)$/, '$1euro')
    .replace(/per?cent/g, '%').replace(/met(?:er|re)s?/g, 'metre').replace(/dollars?/g, 'dollar')
    .replace(/pounds?/g, 'pound').replace(/euros?/g, 'euro').replace(/degrees?/g, 'degree')
    .replace(/^minus/, '-').replace(/^positive/, '').replace(/^(\-?)\./, (_, sign) => sign + '0.')
    .replace(/^(-?\d+(?:\.\d+)?)(thousand|million|billion|trillion)$/, (_, value, unit) => String(Number(value) * scales[unit]));
}
function smallWords(n) {
  if (n < 20) return SMALL[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + SMALL[n % 10] : '');
  if (n < 1000) return SMALL[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' and ' + smallWords(n % 100) : '');
  return smallWords(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + smallWords(n % 1000) : '');
}
function trieFor(vocabulary) {
  if (cachedVocabulary === vocabulary && cachedTrie) return cachedTrie;
  const trie = new Map();
  function add(phrase, key) {
    const words = tokenize(phrase).filter(w => w !== '|');
    if (!words.length) return;
    let node = trie;
    for (const word of words) { if (!node.has(word)) node.set(word, new Map()); node = node.get(word); }
    // Ambiguous source variants stay unrecognized rather than choosing an expected answer.
    const keys = node.get('$') || new Set(); keys.add(key); node.set('$', keys);
  }
  for (const entry of vocabulary || []) {
    const key = canonical(entry.display);
    add(entry.reading, key); add(String(entry.reading || '').replace(/\band\b/g, ' '), key); add(entry.display, key);
  }
  for (let year = 1000; year <= 2099; year += 1) {
    const century = Math.floor(year / 100), rest = year % 100;
    add(smallWords(century) + (rest === 0 ? ' hundred' : rest < 10 ? ' oh ' + SMALL[rest] : ' ' + smallWords(rest)), String(year));
    add(smallWords(year), String(year));
    add(smallWords(year).replace(/\band\b/g, ' '), String(year));
  }
  cachedVocabulary = vocabulary; cachedTrie = trie; return trie;
}
function lookup(words, offset, trie) {
  let node = trie, best = null;
  for (let j = offset; j < Math.min(words.length, offset + 35) && words[j] !== '|'; j += 1) {
    node = node.get(words[j]); if (!node) break;
    const keys = node.get('$');
    if (keys?.size === 1) best = { key: [...keys][0], end: j + 1 };
  }
  return best;
}
function under100(words, start) {
  let n = values.get(words[start]); if (n === undefined) return null;
  let end = start + 1;
  if (n >= 20 && n % 10 === 0 && values.get(words[end]) > 0 && values.get(words[end]) < 10) n += values.get(words[end++]);
  return { value: n, end };
}
function integer(words, start) {
  let part = under100(words, start); if (!part) return null;
  let total = 0, group = part.value, end = part.end;
  for (let count = 0; count < 12; count += 1) {
    if (words[end] === 'hundred' && group < 100) {
      group *= 100; end += 1;
      const next = under100(words, words[end] === 'and' ? end + 1 : end);
      if (next) { group += next.value; end = next.end; }
    }
    const scale = scales[words[end]];
    if (!scale) break;
    total += group * scale; end += 1;
    const next = under100(words, words[end] === 'and' ? end + 1 : end);
    if (!next) { group = 0; break; }
    group = next.value; end = next.end;
  }
  return { key: String(total + group), end };
}
function numeric(words, start) {
  let i = start, sign = '';
  if (['minus', 'negative'].includes(words[i])) { sign = '-'; i += 1; }
  let result;
  if (/^[$£€]?-?(?:\d+(?:\.\d+)?|\.\d+)(?:st|nd|rd|th)?%?$/.test(words[i] || '')) result = { key: words[i], end: i + 1 };
  else if (words[i] === 'point') result = { key: '0', end: i };
  else result = integer(words, i);
  if (!result) return null;
  if (words[result.end] === 'point') {
    let fraction = '', end = result.end + 1;
    while (!scales[words[end + 1]]) {
      const word = words[end], digit = values.get(word);
      if (digit !== undefined && digit < 10) fraction += String(digit);
      else if (/^\d+$/.test(word || '')) fraction += word;
      else break;
      end += 1;
    }
    if (!fraction) return null;
    result = { key: result.key + '.' + fraction, end };
  }
  if (words[result.end] === '%' || words[result.end] === 'percent') { result.key += '%'; result.end += 1; }
  else if (words[result.end] === 'per' && words[result.end + 1] === 'cent') { result.key += '%'; result.end += 2; }
  // Units are part of what was said, not borrowed from the expected number.
  const unit = words[result.end];
  if (/^(?:dollars?|pounds?|euros?|metres?|meters?|billion|million|thousand|degrees?)$/.test(unit || '')) {
    result.key += unit; result.end += 1;
    if (words[result.end] === 'celsius') { result.key += 'celsius'; result.end += 1; }
  }
  result.key = canonical(sign + result.key); return result;
}
function observedNumbers(transcript, vocabulary) {
  const words = tokenize(transcript), trie = trieFor(vocabulary), numbers = [], unknown = [];
  for (let i = 0; i < words.length;) {
    if (words[i] === '|' || ['um', 'uh', 'erm'].includes(words[i])) { i += 1; continue; }
    const parsed = numeric(words, i), known = lookup(words, i, trie);
    let result = parsed;
    if (known && (!parsed || known.end >= parsed.end)) result = known;
    if (!result) { unknown.push(words[i++]); continue; }
    numbers.push({ key: result.key, heard: words.slice(i, result.end).join(' '), end: result.end });
    i = result.end;
  }
  return { numbers, unknown, words };
}
export function checkNumbers(entries, transcript, vocabulary, options) {
  const partial = Boolean(options?.partial), target = Array.isArray(entries) ? entries : [];
  const { numbers: said, unknown } = observedNumbers(transcript, vocabulary || target);
  const n = target.length, m = said.length;
  if (!m) return { version: 1, status: partial ? 'listening' : 'unrecognized', transcript: String(transcript || ''), correct: 0, total: n, allCorrect: false, items: [], extras: [], unknown };
  const dp = Array.from({ length: n + 1 }, () => Array(m + 1).fill(Infinity));
  const trace = Array.from({ length: n + 1 }, () => Array(m + 1)); dp[0][0] = 0;
  for (let i = 0; i <= n; i += 1) for (let j = 0; j <= m; j += 1) {
    function relax(a, b, cost, action) { if (cost < dp[a][b]) { dp[a][b] = cost; trace[a][b] = [i, j, action]; } }
    if (i < n && j < m) relax(i + 1, j + 1, dp[i][j] + (canonical(target[i].display) === said[j].key ? 0 : 1), 'pair');
    if (i < n) relax(i + 1, j, dp[i][j] + (partial && j === m ? 0 : 1), 'missing');
    if (j < m) relax(i, j + 1, dp[i][j] + 1, 'extra');
  }
  const items = target.map((e, index) => ({ index, id: e.id, expected: e.display, heard: '', status: 'missing' })), extras = [];
  let i = n, j = m;
  while (i || j) {
    const [a, b, action] = trace[i][j];
    if (action === 'pair') { items[a].heard = said[b].heard; items[a].status = canonical(target[a].display) === said[b].key ? 'correct' : 'wrong'; }
    if (action === 'extra') extras.unshift(said[b].heard);
    i = a; j = b;
  }
  if (partial) {
    // The most recent spoken number may still be an interim prefix (e.g. 19 -> 1989).
    let last = -1; for (let k = 0; k < items.length; k += 1) if (items[k].heard) last = k;
    for (let k = last; k < items.length; k += 1) if (k >= 0 && items[k].status !== 'correct') items[k].status = 'pending';
  }
  const correct = items.filter(e => e.status === 'correct').length;
  return { version: 1, status: partial ? 'listening' : 'done', transcript: String(transcript || ''), correct, total: n, allCorrect: !partial && n > 0 && correct === n && extras.length === 0 && unknown.length === 0, items, extras, unknown };
}
