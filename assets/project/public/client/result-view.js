// 把评分结果画成 HTML。只负责显示：分数由 shared/policy.js 算，这里不做任何加减。
// 只放结果和能回听的位置，不放“建议”和“判分理由”——用户练题时要的是分数和哪里出了问题，不是一段评语。
// 回听按钮带 data-from / data-to（秒），点击由页面统一处理。所有来自模型和用户的文字都要过 escapeHtml。
import { POINTS, TASK_TYPES, readAloudExam, scoreTotal, soundBands } from '../shared/policy.js';

export const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const oneDecimal = n => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1));
const clock = n => Number(n).toFixed(1);

const replayButton = (from, to, label = '') => `<button type="button" class="replay" data-from="${Number(from)}" data-to="${Number(to)}">${label || `${clock(from)}–${clock(to)} 秒`}</button>`;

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

const section = (title, count, body) => (body ? `<details class="detail"><summary>${title}${count ? `<span class="count">${count}</span>` : ''}</summary><div class="detail-body">${body}</div></details>` : '');

// ---------- 分数 ----------

function partCard(label, score, max, note, unrated) {
  const rated = Number.isFinite(score);
  return `<div class="part"><span class="part-label">${label}</span><strong${rated ? '' : ' class="unrated"'}>${rated ? `${score}<small> / ${max}</small>` : unrated}</strong>`
    + (rated ? `<meter min="0" max="${max}" value="${score}" aria-label="${label} ${score} / ${max}"></meter>` : '') + (note ? `<small class="part-note">${note}</small>` : '') + '</div>';
}

function readAloudRange({ scope, readWords, sentencesRead, extraWords }) {
  return scope === 'sentence' ? '第一句' : scope === 'prefix' ? (extraWords ? `前 ${readWords} 词` : `前 ${sentencesRead} 句`) : '整段';
}

function scoreParts(result, total) {
  const { content } = result, type = TASK_TYPES[result.taskType], parts = total.contributions, zero = total.score === 0, bands = soundBands(result);
  const band = trait => (bands && !zero ? `原档 ${oneDecimal(bands[trait])} / 5` : ''), unrated = zero ? '不计分' : '未完成';
  let contentNote = content?.contentBand == null ? '' : `原分 ${content.contentBand} / ${content.contentMax}`;
  if (content?.raScope) contentNote += ` · ${readAloudRange(content.raScope)}`;
  const contentCard = partCard(type.contentOnly ? '答案正确性' : '内容', parts.content, type.contentOnly ? POINTS.total : POINTS.content, contentNote, content?.decision?.state === 'source-unavailable' ? '无原文' : '未完成');
  if (type.contentOnly) return contentCard;
  return contentCard + partCard('发音', parts.pronunciation, POINTS.pronunciation, band('pronunciationBand'), unrated) + partCard('口语流利度', parts.fluency, POINTS.fluency, band('fluencyBand'), unrated);
}

function scoreNotes(result, total) {
  const exam = readAloudExam(result, total), notes = [];
  if (exam?.score != null) notes.push(`真考试（整段）约 ${exam.score} / 90：内容按整段 ${exam.band} / ${exam.max} 算，发音、流利度照用这次的分。`);
  if (result.taskType === 'rs' && result.content?.contentBand === 2 && Number.isFinite(total.contributions.content)) notes.push('内容原分 2 / 3：原句说出一半以上，RS 总分里内容按满分计。');
  return notes.map(note => `<p class="note">${note}</p>`).join('');
}

// 没出总分时，把内容核对没过的每一条都写出来：只写“待核对”，用户不知道该回听、改听写还是重评。
function blockers(content, shown) {
  const reasons = [...new Set(content?.decision?.reasons || [])].filter(text => text && !shown.includes(text));
  return reasons.length ? `<ul class="reasons">${reasons.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>` : '';
}

// ---------- 内容核对 ----------

const CLAIM = { supported: '有依据', contradicted: '与原题不符', uncertain: '待核对' };
const CHANGE = { substitution: '读成了别的词', deletion: '漏读', insertion: '多读' };
const VERDICT = { counted: '扣分', 'number-or-symbol-format': '数字写法不同，不扣分', 'spelling-or-compound': '拼写或连写不同，不扣分', homophone: '同音词，不扣分', uncertain: '听不清，待回听', 'azure-check': '听不清，另一家听到了原词，不扣分' };

function contentCheck(content) {
  if (!content) return '';
  if (content.numberCheck) {
    const wrong = content.numberCheck.items.filter(x => x.status !== 'correct');
    return section('内容核对', `${content.numberCheck.correct} / ${content.numberCheck.total} 对`, wrong.length
      ? `<ul class="checks">${wrong.map(x => `<li data-status="contradicted"><b>${escapeHtml(x.expected)}</b> <span lang="en">${x.heard ? `听到的是 ${escapeHtml(x.heard)}` : '没有读到'}</span></li>`).join('')}</ul>` : '<p>全部读对。</p>');
  }
  if (content.alignment) {
    const changes = content.reading?.verdicts || content.alignment.operations.filter(o => o.type !== 'match');
    return section('内容核对', `${changes.length} 处不同`, changes.length ? `<ul class="checks">${changes.map(o => {
      const status = !o.verdict || o.verdict === 'counted' ? 'contradicted' : o.verdict === 'uncertain' ? 'uncertain' : 'supported';
      return `<li data-status="${status}"><b>${CHANGE[o.type]}</b> <span lang="en">${escapeHtml(o.reference || '—')} → ${escapeHtml(o.spoken || '—')}</span>${o.verdict ? `<span class="verdict">${VERDICT[o.verdict] || '待核对'}</span>` : ''}</li>`;
    }).join('')}</ul>` : '<p>和原文逐词一致。</p>');
  }
  const claims = content.claims || [];
  return section('内容核对', claims.length ? `${claims.length} 条` : '', claims.length ? `<ul class="checks">${claims.map(c => `<li data-status="${CLAIM[c.status] ? c.status : 'uncertain'}"><b>${CLAIM[c.status] || CLAIM.uncertain}</b> <q lang="en">${escapeHtml(c.quote)}</q>${c.status === 'supported' ? '' : `<p>${escapeHtml(c.evidence)}</p>`}</li>`).join('')}</ul>` : '');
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
  if (status !== 'scored') return `<p class="note">有一段说话没有对上识别词，听写模型也没补上${listen.status === 'ok' ? '' : `（${why}）`}，所以这一轮没有分数；可以稍后重新评测。</p>`;
  if (listen.status !== 'ok') return `<p class="note">听写模型这次没听成（${why}），${manual ? '内容按你改过的文字评，' : '文字和'}发音、流利度都按 Azure。</p>`;
  const gap = coverage?.speechRepresented === 'listened' ? 'Azure 有一小段没对上识别词（常见于拖长的 um），由听写模型听整段录音补上。' : '';
  const azure = bands?.azure ? `（Azure 参考：发音 ${oneDecimal(bands.azure.pronunciationBand)}，流利度 ${oneDecimal(bands.azure.fluencyBand)}）` : '';
  return `<p class="note">${gap}内容按${basis}评；发音、流利度${azure ? `由听写模型听整段录音定档${azure}` : '仍按 Azure'}。下面的逐词按钮是 Azure 的识别，用来回听。</p>`;
}

// 只用 Astra 评的没有逐词时间，也就没有逐词按钮。改放听写文字和模型写的两句依据，不然发音、流利度两个数看不出从哪来。
function listenedText({ evidence, content }) {
  const text = content?.transcriptSource === 'manual' ? content.transcript : evidence.transcript, bands = evidence.soundBands;
  if (!text) return '';
  const basis = (label, band, reason) => (bands ? `<p><b>${label} ${oneDecimal(band)} / 5</b>　${escapeHtml(reason || '模型没有写依据')}</p>` : '');
  return section('听写文字和声音依据', `${text.trim().split(/\s+/).length} 词`, `<p class="transcript" lang="en">${escapeHtml(text)}</p>`
    + basis('发音', bands?.pronunciationBand, bands?.reasons?.pronunciation) + basis('流利度', bands?.fluencyBand, bands?.reasons?.fluency)
    + '<p class="note">这一轮只用了 gpt-6.3-astra，没有逐词时间，不能点单个词回听；要核对就用上面的“回听”听整段。</p>');
}

function voiceCheck({ evidence, content }) {
  if (evidence?.engine === 'astra') return listenedText({ evidence, content });
  if (!evidence?.words?.length) return '';
  const manual = content?.transcriptSource === 'manual';
  const words = evidence.words.map(w => {
    const weak = Number.isFinite(w.accuracy) && w.accuracy < 60, sounds = (w.phonemes || []).map(p => `${p.phoneme} ${Math.round(p.accuracy)}`).join(' · ');
    return `<button type="button" class="word${weak ? ' weak' : ''}" lang="en" data-from="${w.offset}" data-to="${w.offset + w.duration}" title="${escapeHtml(sounds)}">${escapeHtml(w.word)}</button>`;
  }).join('');
  return section('识别文字与逐词回听', `${evidence.words.length} 词`, `${listenNote(evidence, manual)}<p class="transcript" lang="en">${escapeHtml(manual ? content.transcript : evidence.transcript)}</p><div class="words">${words}</div>`);
}

function replaySpots(result) {
  const spots = soundBands(result)?.replay || [];
  return section('发音和流利度可以回听的位置', spots.length ? `${spots.length} 处` : '', spots.length ? `<ul class="spots">${spots.map(s => `<li>${replayButton(s.start, s.end)}<span>${escapeHtml(s.summary)}</span></li>`).join('')}</ul>` : '');
}

function unclearSpots(evidence) {
  const spots = evidence?.transcription?.status === 'needs-review' ? evidence.transcription.segments.slice(0, 3) : [];
  if (!spots.length) return '';
  const said = s => (s.text ? `“<span lang="en">${escapeHtml(String(s.text).slice(0, 24))}</span>”` : '');
  // 有时间的给按钮，点了直接回听那一小段；只用 Astra 评的没有时间，只能写出是哪几个词。
  const timed = spots.every(s => Number.isFinite(s.start) && Number.isFinite(s.end));
  return `<div class="unclear"><strong>有 ${evidence.transcription.segments.length} 处听不太清，${timed ? '可以回听核对' : '回听整段时留意这几个词'}</strong><div>${spots
    .map(s => (timed ? replayButton(s.start, s.end, `${clock(s.start)}–${clock(s.end)} 秒${s.text ? ' ' + said(s) : ''}`) : `<span>${said(s)}</span>`)).join('')}</div></div>`;
}

// ---------- 整张成绩单 ----------

export function renderResult(result, { change = null } = {}) {
  const total = scoreTotal(result), scored = Number.isFinite(total.score);
  const compared = scored && Number.isFinite(change) ? `<span class="change" data-direction="${change > 0 ? 'up' : change < 0 ? 'down' : 'same'}">${change > 0 ? `比上次高 ${change}` : change < 0 ? `比上次低 ${-change}` : '和上次一样'}</span>` : '';
  return `<section class="result" aria-label="评分结果">
    <div class="total"><h3>练习总分</h3><p class="total-score">${scored ? `${total.score}<small> / ${total.max}</small>` : '<span class="unrated">未完成</span>'}</p>${total.estimate ? '<span class="tag">估分</span>' : ''}${compared}</div>
    <div class="parts">${scoreParts(result, total)}</div>
    ${scoreNotes(result, total)}
    ${total.reason && (!scored || total.estimate) ? `<p class="note">${escapeHtml(total.reason)}</p>` : ''}
    ${scored ? '' : blockers(result.content, total.reason)}
    ${result.error ? `<p class="problem" role="status">${escapeHtml(result.error)}</p>` : ''}
    ${unclearSpots(result.evidence)}
    ${contentCheck(result.content)}${voiceCheck(result)}${replaySpots(result)}
  </section>`;
}
