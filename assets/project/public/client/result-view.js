// 把评分结果画成“三、批改”那一栏：计分表、标好记号的原话、哪里不对。只负责显示：分数由 shared/policy.js 算，这里不做任何加减。
// 只放结果和出问题的位置，不放“建议”和“判分理由”——用户练题时要的是分数和哪里出了问题，不是一段评语。
// 能单独听的地方带 data-from / data-to（秒），细节写在 data-tip 里（一行一条，第一行是标题），点击由页面统一处理。
// 所有来自模型和用户的文字都要过 escapeHtml。
import { POINTS, TASK_TYPES, readAloudExam, scoreTotal, soundBands } from '../shared/policy.js';
import { WEAK_BELOW, markResult, spokenText } from './marked-text.js';

export const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneDecimal = n => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1));
const clock = n => Number(n).toFixed(1);
const span = (from, to) => `${clock(from)}–${clock(to)} 秒`;

const timed = ({ from, to }) => Number.isFinite(from) && Number.isFinite(to);
// 能点的标记。只是普通文字的词也能点着听，但不占 Tab 键的停靠点，不然键盘要按几十下才走得出这段话。
const mark = (classes, inner, { from, to, tip = [], label = '', stop = true }) => `<span class="${classes}" role="button" tabindex="${stop ? 0 : -1}"${timed({ from, to }) ? ` data-from="${from.toFixed(2)}" data-to="${to.toFixed(2)}"` : ''}`
  + ` data-tip="${escapeHtml(tip.filter(Boolean).join('\n'))}"${label ? ` aria-label="${escapeHtml(label)}"` : ''}>${inner}</span>`;

// 评完以后，状态行该写什么。没有分数时不能只说“评完了”。
// 声音没过检查要把原因直接写出来：重评时成绩单上留的还是上一次的成绩，原因只有这一行看得到。
export function outcome(result) {
  if (!result) return '';
  if (result.error) return result.error;
  const total = scoreTotal(result);
  if (Number.isFinite(total.score)) return '评完了。';
  if (result.status === 'complete') return '评完了，但这一轮没有总分，原因写在成绩单里。';
  return result.status === 'needs-evidence-review' ? '这一轮没有分数。' + total.reason : '';
}

const fold = (title, body) => (body ? `<details class="fold"><summary>${title}</summary><div class="fold-body">${body}</div></details>` : '');

// ---------- 计分表 ----------

function readAloudRange({ scope, readWords, sentencesRead, extraWords }) {
  return scope === 'sentence' ? '第一句' : scope === 'prefix' ? `前 ${extraWords ? `${readWords} 词` : `${sentencesRead} 句`}` : '';
}

// 没评的时候也画出来，得分那一行空着：一眼看得出每项多少分、评完会填在哪里。change：比上一次高多少，没有上一次就不写。
export function scoreTable(taskType, result = null, change = null) {
  const type = TASK_TYPES[taskType], total = result && scoreTotal(result), parts = total?.contributions || {}, content = result?.content, bands = result && soundBands(result), zero = total?.score === 0;
  const range = content?.raScope ? readAloudRange(content.raScope) : '', band = trait => (bands && !zero ? `${oneDecimal(bands[trait])} / 5` : '');
  const columns = [{
    key: 'content', title: type.contentOnly ? '答案正确性' : '内容', full: type.contentOnly ? POINTS.total : POINTS.content, score: parts.content,
    empty: content?.decision?.state === 'source-unavailable' ? '无原文' : '未完成', raw: content?.contentBand == null ? '' : `${content.contentBand} / ${content.contentMax}${range ? `<small>${range}</small>` : ''}`,
  }];
  if (!type.contentOnly) {
    const empty = zero ? '不计分' : '未完成';
    columns.push({ key: 'pronunciation', title: '发音', full: POINTS.pronunciation, score: parts.pronunciation, empty, raw: band('pronunciationBand') },
      { key: 'fluency', title: '口语<wbr>流利度', full: POINTS.fluency, score: parts.fluency, empty, raw: band('fluencyBand') });
  }
  const row = (name, cells, attributes = '') => `<tr${attributes}><th scope="row">${name}</th>${cells.join('')}</tr>`;
  const got = c => (Number.isFinite(c.score) ? `<b data-roll="${c.key}">${c.score}</b>` : result ? `<span class="unrated">${c.empty}</span>` : '');
  // 总分没有原始分，所以那一格往下占两行，分数底下写“估分”和跟上一次的差别。
  const raw = columns.some(c => c.raw), compared = Number.isFinite(total?.score) && Number.isFinite(change) ? `<small class="change">${change > 0 ? `比上次高 ${change}` : change < 0 ? `比上次低 ${-change}` : '和上次一样'}</small>` : '';
  const sum = `<td class="total"${raw ? ' rowspan="2"' : ''}>${got({ key: 'total', score: total?.score, empty: '未完成' })}${total?.estimate ? '<span class="tag">估分</span>' : ''}${compared}</td>`;
  return `<table class="scores"><thead><tr><td></td>${[...columns.map(c => c.title), '练习总分'].map(title => `<th scope="col">${title}</th>`).join('')}</tr></thead><tbody>
    ${row('满分', [...columns.map(c => c.full), POINTS.total].map(full => `<td>${full}</td>`))}
    ${row('得分', [...columns.map(c => `<td>${got(c)}</td>`), sum], ' class="got"')}
    ${raw ? row('原始分', columns.map(c => `<td>${c.raw}</td>`), ' class="raw"') : ''}</tbody></table>`;
}

function scoreNotes(result, total) {
  const exam = readAloudExam(result, total), notes = [];
  if (exam?.score != null) notes.push(`真考试（整段）约 ${exam.score} / 90：内容按整段 ${exam.band} / ${exam.max} 算，发音、流利度照用这次的分。`);
  if (result.taskType === 'rs' && result.content?.contentBand === 2 && Number.isFinite(total.contributions.content)) notes.push('内容原始分 2 / 3：原句说出一半以上，RS 总分里内容按满分计。');
  return notes.map(note => `<p class="note">${note}</p>`).join('');
}

// 没出总分时，把内容核对没过的每一条都写出来：只写“待核对”，用户不知道该回听、改听写还是重评。
function blockers(content, shown) {
  const reasons = [...new Set(content?.decision?.reasons || [])].filter(text => text && !shown.includes(text));
  return reasons.length ? `<ul class="reasons">${reasons.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>` : '';
}

// ---------- 标好记号的原话 ----------

const CLAIM = { supported: '有依据', contradicted: '与原题不符', uncertain: '待核对' };
const CHANGE = { substitution: '读成了别的词', deletion: '漏读', insertion: '多读' };
const FORGIVEN = { 'number-or-symbol-format': '数字写法不同', 'spelling-or-compound': '拼写或连写不同', homophone: '同音词', 'azure-check': '听不清，但 Azure 听到了原词' };
const statusOf = claim => (CLAIM[claim.status] ? claim.status : 'uncertain');

const draw = {
  text: piece => escapeHtml(piece.text),
  pause: ({ from, to, summary }) => mark('pause', `<small>${escapeHtml(summary.replace('停顿 ', ''))}</small>`, { from: Math.max(0, from - 0.7), to: to + 0.7, tip: [summary, span(from, to)], label: summary }), // 前后多放一点，不然点了只听到一片安静
  missing: ({ text, unsure }) => mark(`missing${unsure ? ' unsure' : ''}`, escapeHtml(text), { tip: [text, unsure ? '好像漏读了，听不太清' : '漏读了这个词'], label: `漏读 ${text}` }),
  check: ({ claim }) => mark('check ' + statusOf(claim), '\u2060', { tip: [CLAIM[statusOf(claim)], `“${claim.quote}”`, statusOf(claim) === 'supported' ? '' : claim.evidence], label: CLAIM[statusOf(claim)] }),
  word(w) {
    const { slip } = w, classes = [w.wasted && 'wasted', slip?.kind, slip?.unsure && 'unsure', w.doubted].filter(Boolean);
    // 一个元素只画得出一种线。发音差的词又被划掉、或者落在说错的句子里时，波浪线另画在里面一层，不然只看得见一种。
    const text = w.weak && classes.length ? `<span class="weak">${escapeHtml(w.text)}</span>` : escapeHtml(w.text);
    if (w.weak && !classes.length) classes.push('weak');
    if (!timed(w) && !classes.length) return text;
    const sounds = (w.sounds || []).filter(p => Number.isFinite(p.accuracy)).map(p => `${p.phoneme} ${Math.round(p.accuracy)}`).join('，');
    const tip = [w.text, slip?.kind === 'misread' ? `原文是 ${slip.source}` : slip ? '原文里没有这个词' : '', slip?.unsure ? '听不太清，请回听核对' : '', w.wasted || '', Number.isFinite(w.accuracy) ? `发音 ${Math.round(w.accuracy)} 分${sounds ? `：${sounds}` : ''}` : '',
      w.heardAs === '' ? 'Azure 没有听到这个词' : w.heardAs ? `Azure 听到的是 ${w.heardAs}` : '', timed(w) ? span(w.from, w.to) : ''];
    return mark(['word', ...classes].join(' '), text, { ...w, tip, stop: classes.length > 0 }) + (slip?.kind === 'misread' ? `<ins>${escapeHtml(slip.source)}</ins>` : '');
  },
};

// ✓、✗、？里那个 \u2060 是看不见的“这里不许换行”：图形画在它的边距上，就会和前面的词一起换行，不会单独掉到下一行。

// 图例只写这段话里真出现了的记号。
function legend(pieces) {
  const has = test => pieces.some(test), items = [];
  if (has(p => p.weak)) items.push(`<span class="weak">波浪线</span>发音不到 ${WEAK_BELOW} 分`);
  if (has(p => p.kind === 'pause')) items.push('<span class="pause"></span>停了 1 秒以上');
  const struck = [has(p => p.wasted) && 'um、uh 和重复的词', has(p => p.slip && !p.slip.unsure) && '读错、多读的词'].filter(Boolean);
  if (struck.length) items.push(`<span class="wasted">划掉</span>${struck.join('，')}`);
  if (has(p => p.slip?.kind === 'misread' || p.kind === 'missing')) items.push('<ins>红字</ins>原文');
  if (has(p => p.slip?.unsure || p.unsure)) items.push('<span class="unsure">点线</span>听不清，待核对');
  for (const [status, name] of Object.entries(CLAIM)) if (has(p => p.kind === 'check' && statusOf(p.claim) === status)) items.push(`<span class="check ${status}"></span>${name}`);
  return items.length ? `<ul class="legend">${items.map(item => `<li>${item}</li>`).join('')}</ul>` : '';
}

const row = (status, title, body) => `<li data-status="${status}"><b>${title}</b> ${body}</li>`;

// 要看文字才明白的毛病：说错的事实、读错的数字，还有没能标进原话里的那些。
function mistakes({ content }, { loose, readingShown }) {
  if (!content) return '';
  const rows = [];
  for (const x of content.numberCheck?.items || []) if (x.status !== 'correct') rows.push(row('contradicted', escapeHtml(x.expected), x.heard ? `听到的是 <span lang="en">${escapeHtml(x.heard)}</span>` : '没有读到'));
  for (const c of content.claims || []) if (statusOf(c) !== 'supported') rows.push(row(statusOf(c), CLAIM[statusOf(c)], `<q lang="en">${escapeHtml(c.quote)}</q><p>${escapeHtml(c.evidence)}</p>`));
  // 说有依据、却对不上你原话的那几句，正是出不了总分的原因之一；已经出了总分的不用管它。
  if (content.decision?.state !== 'finalized') for (const c of loose) if (statusOf(c) === 'supported') rows.push(row('uncertain', '没对上你的原话', `<q lang="en">${escapeHtml(c.quote)}</q>`));
  if (content.alignment && !readingShown) for (const o of content.reading?.verdicts || content.alignment.operations.filter(o => o.type !== 'match')) {
    if (FORGIVEN[o.verdict]) continue;
    rows.push(row(o.verdict === 'uncertain' ? 'uncertain' : 'contradicted', CHANGE[o.type], `<span lang="en">${escapeHtml(o.reference || '—')} → ${escapeHtml(o.spoken || '—')}</span>`));
  }
  if (rows.length) return `<h4>哪里不对</h4><ul class="mistakes">${rows.join('')}</ul>`;
  if (content.numberCheck) return '<p class="note">全部读对。</p>';
  return content.alignment && !content.alignment.errors ? '<p class="note">和原文逐词一致。</p>' : '';
}

function forgiven({ content }) {
  const list = (content?.reading?.verdicts || []).filter(v => FORGIVEN[v.verdict]);
  return fold(`${list.length} 处和原文写法不同，没有扣分`, list.length ? `<ul class="mistakes">${list.map(v => row('supported', FORGIVEN[v.verdict], `<span lang="en">${escapeHtml(v.reference || '—')} → ${escapeHtml(v.spoken || '—')}</span>`)).join('')}</ul>` : '');
}

function script(result, marked) {
  if (!spokenText(result)) return '';
  const canListen = marked.pieces.some(timed);
  return `<h4>你说的<small>${result.content?.transcriptSource === 'manual' ? '你改过的文字' : '听写出来的'}${canListen ? '，点一个词就能听' : ''}</small></h4>
    <p class="script" lang="en">${marked.pieces.map(piece => draw[piece.kind](piece)).join('')}</p>${legend(marked.pieces)}`;
}

// ---------- 声音 ----------

const LISTEN_FAILED = {
  timeout: '等太久超时了', connection: '连接中断', 'rate-limit': '请求太频繁', 'credits-exhausted': '额度不足', 'service-unavailable': '服务暂不可用', incomplete: '回复不完整', 'invalid-output': '回复格式不对',
  'speech-no-speech': '没听到说话', 'speech-not-english': '听着不是英语', 'speech-unintelligible': '听不清说的内容', 'empty-transcript': '没写出文字', 'transcript-too-long': '写出的文字过长', 'low-agreement': '和 Azure 听到的差太多',
};

function listenNote({ listen, status, soundBands: bands, coverage }, manual) {
  if (!listen || listen.status === 'skipped') return '';
  const basis = manual ? '你改过的文字' : '听写模型的文字';
  const why = LISTEN_FAILED[listen.reason] || `请求没有成功：${escapeHtml(listen.reason)}`;
  if (status !== 'scored') return `<p>有一段说话没有对上识别词，听写模型也没补上${listen.status === 'ok' ? '' : `（${why}）`}，所以这一轮没有分数；可以稍后重新评测。</p>`;
  if (listen.status !== 'ok') return `<p>听写模型这次没听成（${why}），${manual ? '内容按你改过的文字评，' : '文字和'}发音、流利度都按 Azure。</p>`;
  const gap = coverage?.speechRepresented === 'listened' ? 'Azure 有一小段没对上识别词（常见于拖长的 um），由听写模型听整段录音补上。' : '';
  const azure = bands?.azure ? `（Azure 参考：发音 ${oneDecimal(bands.azure.pronunciationBand)}，流利度 ${oneDecimal(bands.azure.fluencyBand)}）` : '';
  return `<p>${gap}内容按${basis}评；发音、流利度${azure ? `由听写模型听整段录音定档${azure}` : '仍按 Azure'}。单个词的时间和发音分来自 Azure，只用来回听。</p>`;
}

// 只用 Astra 评的没有逐词时间。放模型写的两句依据，不然发音、流利度两个数看不出从哪来。
function soundBasis({ evidence, content }) {
  if (!evidence) return '';
  if (evidence.engine !== 'astra') return fold('发音、流利度是怎么评的', listenNote(evidence, content?.transcriptSource === 'manual'));
  const bands = evidence.soundBands, line = (label, band, reason) => (bands ? `<p><b>${label} ${oneDecimal(band)} / 5</b>　${escapeHtml(reason || '模型没有写依据')}</p>` : '');
  return fold('发音、流利度是怎么评的', line('发音', bands?.pronunciationBand, bands?.reasons?.pronunciation) + line('流利度', bands?.fluencyBand, bands?.reasons?.fluency)
    + '<p>这一轮只用了 gpt-6.3-astra，没有逐词时间，不能点单个词回听；要核对就听整段录音。</p>');
}

function unclearSpots(evidence) {
  const spots = evidence?.transcription?.status === 'needs-review' ? evidence.transcription.segments.slice(0, 3) : [];
  if (!spots.length) return '';
  const said = s => (s.text ? `“<span lang="en">${escapeHtml(String(s.text).slice(0, 24))}</span>”` : '');
  // 有时间的给按钮，点了直接回听那一小段；只用 Astra 评的没有时间，只能写出是哪几个词。
  const canListen = spots.every(s => Number.isFinite(s.start) && Number.isFinite(s.end));
  return `<div class="unclear"><p>有 ${evidence.transcription.segments.length} 处听不太清，${canListen ? '点一下回听核对' : '回听整段时留意这几个词'}：</p><ul>${spots
    .map(s => `<li>${canListen ? `<button type="button" class="replay" data-from="${Number(s.start)}" data-to="${Number(s.end)}">${span(s.start, s.end)}${s.text ? ' ' + said(s) : ''}</button>` : said(s)}</li>`).join('')}</ul></div>`;
}

// ---------- 整栏 ----------

// marked 由页面先算好传进来：录音条上的红线用的是同一份。
export function renderResult(result, { change = null, marked = markResult(result) } = {}) {
  const total = scoreTotal(result), scored = Number.isFinite(total.score);
  return `${scoreTable(result.taskType, result, change)}${scoreNotes(result, total)}
    ${total.reason && (!scored || total.estimate) ? `<p class="note">${escapeHtml(total.reason)}</p>` : ''}
    ${scored ? '' : blockers(result.content, total.reason)}
    ${result.error ? `<p class="problem" role="status">${escapeHtml(result.error)}</p>` : ''}
    ${unclearSpots(result.evidence)}${script(result, marked)}${mistakes(result, marked)}${forgiven(result)}${soundBasis(result)}`;
}
