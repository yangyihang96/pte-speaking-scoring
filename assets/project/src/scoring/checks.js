// 模型给出判档结果后，本地逐条核对：格式对不对、引述是不是真的出自原话、说法有没有前后矛盾。
// 有任何一条没过，这次就标“待核对”，不出总分；宁可不出分，也不出一个说不清依据的分。
import { TASK_TYPES } from '../../public/shared/policy.js';

const isText = (value, max) => typeof value === 'string' && value.length <= max;
const STATUSES = ['supported', 'contradicted', 'uncertain'];
const RUBRIC_TEXTS = ['coverage', 'relationships', 'expression', 'organization', 'taskFulfilment', 'limitingFactors', 'bandJustification'];
const ZERO_BASES = ['none', 'no-response', 'off-topic', 'relevant-but-too-limited', 'memorized-only'];

export const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const containsPhrase = (all, part) => !!normalize(part) && (' ' + normalize(all) + ' ').includes(' ' + normalize(part) + ' ');

// ---------- 引述核对 ----------

// 只收不会是正经词的填充词：mm 可能是毫米，er、ah 可能是缩写或正词，不收。
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'hmm']);

// 引述必须逐字取自学员的原话。只额外容忍口吃留下的三种痕迹（模型引述时常顺手去掉口误，这不算编造）：
//   断开的半个词（“proces- cess”）、填充词、把刚说完的一到三个词又说了一遍。
// 改词、补词、换顺序、改语法，一律算对不上。
export function quoteFound(quote, transcript) {
  if (!normalize(quote)) return false;
  if (containsPhrase(transcript, quote)) return true;
  const want = normalize(quote).split(' '), text = String(transcript).toLowerCase(), said = [];
  for (const m of text.matchAll(/[a-z0-9]+/g)) {
    const end = m.index + m[0].length;
    said.push({ word: m[0], cut: text[end] === '-' && !/[a-z0-9]/.test(text[end + 1] || '') });
  }
  const failed = new Set();
  // 引述从第 i 个词起，能不能从原话第 j 个词起一路对上。
  const from = (i, j) => {
    if (i === want.length) return true;
    if (j >= said.length || failed.has(i * 100000 + j)) return false;
    const now = said[j], next = said[j + 1];
    if (now.word === want[i] && from(i + 1, j + 1)) return true;
    // 半个词 + 后半截 = 那个整词（两段连起来要盖住整个词）
    if (now.cut && next && next.word !== want[i] && want[i].startsWith(now.word) && want[i].endsWith(next.word)
      && now.word.length + next.word.length >= want[i].length && from(i + 1, j + 2)) return true;
    if (i > 0 && (now.cut || FILLERS.has(now.word)) && from(i, j + 1)) return true;
    for (let k = 1; k <= Math.min(3, i) && j + k <= said.length; k++) {
      if (said.slice(j, j + k).every((x, t) => x.word === want[i - k + t]) && from(i, j + k)) return true;
    }
    failed.add(i * 100000 + j);
    return false;
  };
  for (let j = 0; j < said.length; j++) if (from(0, j)) return true;
  return false;
}

// ---------- 格式 ----------

function validShape(value, { maxBand, statuses, maxUncertainties, claimTexts }) {
  const u = value?.uncertaintyAssessment;
  return !!value && Number.isInteger(value.contentBand) && value.contentBand >= 0 && value.contentBand <= maxBand
    && statuses.includes(value.answerStatus)
    && Array.isArray(value.claims) && value.claims.length <= 5
    && value.claims.every(c => c && claimTexts.every(key => isText(c[key], 4000)) && STATUSES.includes(c.status))
    && Array.isArray(value.uncertainties) && value.uncertainties.length <= maxUncertainties && value.uncertainties.every(t => isText(t, 3000))
    && !!u && ['none', 'localized', 'material'].includes(u.scope) && typeof u.bandStable === 'boolean' && isText(u.reason, 4000);
}

export const validDescribeImage = value => validShape(value, {
  maxBand: 6, statuses: ['relevant', 'off-topic', 'empty', 'generic', 'word-list', 'uncertain'], maxUncertainties: 3, claimTexts: ['quote', 'evidence'],
}) && value.pteOverall === null;

export const validOral = (value, type) => validShape(value, {
  maxBand: TASK_TYPES[type].maxContent, statuses: ['on-topic', 'partial', 'off-topic', 'empty', 'uncertain'], maxUncertainties: 5, claimTexts: ['quote', 'sourceQuote', 'evidence'],
});

// ---------- 判档依据 ----------

export function rubricIssues(value) {
  const r = value?.rubricEvidence;
  if (!r || !RUBRIC_TEXTS.every(key => isText(r[key], 2400) && r[key].trim()) || typeof r.highBandSupported !== 'boolean' || !ZERO_BASES.includes(r.zeroBasis)) {
    return ['缺少完整的分项判档依据，请继续核对内容。'];
  }
  const issues = [];
  if (value.contentBand >= 5 && !r.highBandSupported) issues.push('高档内容与表达证据不一致，暂不定分。');
  if ((value.contentBand === 0) === (r.zeroBasis === 'none')) issues.push('内容零分边界与判档依据不一致。');
  return issues;
}

// ---------- 看图题 ----------

// 模型把听得清、只是说得笼统的一句标成“不确定”，没列任何识别疑点、影响范围写“无”、档位稳定：
// 等于它自己说这条不影响档位。别只因为措辞不一致就整次不出分。看图题和口语题都按这条放宽。
const onlyVague = ({ uncertaintyAssessment: u, uncertainties, contentBand }, transcriptEvidence) => u.scope === 'none' && u.bandStable && !uncertainties.length && !transcriptEvidence && contentBand > 0;

export function describeImageIssues(value, transcript, transcriptEvidence = null) {
  const issues = [], u = value.uncertaintyAssessment, band = value.contentBand;
  const uncertain = value.uncertainties.length > 0 || value.claims.some(c => c.status === 'uncertain');
  if (value.answerStatus === 'uncertain') issues.push('图片或识别内容存在关键不确定信息。');
  if (transcriptEvidence?.segments?.length && (!uncertain || u.scope === 'none')) issues.push('低可信度识别位置尚未纳入内容核对，请回听确认该段文字。');
  if (u.scope === 'material' || !u.bandStable) issues.push('不确定信息可能改变内容档位，需要核对后再给总分。');
  if (u.scope === 'localized' && (!uncertain || !u.reason.trim())) issues.push('局部不确定信息缺少可核对的档位依据。');
  if (u.scope === 'none' && uncertain && !onlyVague(value, transcriptEvidence)) issues.push('不确定信息的影响范围尚未说明。');
  if (band === 0 && (uncertain || u.scope !== 'none')) issues.push('内容零分仍有不确定信息，不能定分。');
  if (band > 0 && ['empty', 'off-topic'].includes(value.answerStatus)) issues.push('内容档位与回答状态矛盾。');
  if (band > 0 && !value.claims.length) issues.push('缺少可核对的回答证据。');
  if (band > 0 && value.claims.length && !value.claims.some(c => c.status === 'supported')) issues.push('正分结果缺少受图片支持的事实，请核对内容证据。');
  if (band >= 4 && ['generic', 'word-list'].includes(value.answerStatus)) issues.push('内容档位与模板化或词语列表的判断不一致。');
  if (value.claims.some(c => !quoteFound(c.quote, transcript) || !c.evidence.trim())) issues.push('部分引述或图像依据未通过核对。');
  return [...issues, ...rubricIssues(value)];
}

// ---------- RL / SGD / RTS / ASQ ----------

export function oralIssues(value, task, transcript, transcriptEvidence = null) {
  const issues = [], u = value.uncertaintyAssessment, band = value.contentBand;
  const uncertain = value.uncertainties.length > 0 || value.claims.some(c => c.status === 'uncertain');
  const source = task.source + '\n' + (task.answer || '');
  if (value.answerStatus === 'uncertain' || u.scope === 'material' || !u.bandStable) issues.push('内容依据或转写存在可能改变档位的疑点。');
  if (uncertain && !onlyVague(value, transcriptEvidence) && !(u.scope === 'localized' && u.bandStable && u.reason.trim())) issues.push('内容依据或转写疑点尚未完成影响范围核对。');
  if (u.scope === 'localized' && !uncertain) issues.push('局部疑点缺少对应的核对内容。');
  if (transcriptEvidence?.segments?.length && (!uncertain || u.scope === 'none')) issues.push('低可信度识别位置尚未纳入内容核对。');
  if (band === 0 && (uncertain || u.scope !== 'none')) issues.push('内容零分仍有未解决疑点，不能定分。');
  if (value.claims.some(c => !quoteFound(c.quote, transcript) || !containsPhrase(source, c.sourceQuote))) issues.push('内容反馈的引述没有在本轮原材料或回答中找到。');
  if (band > 0 && (!value.claims.some(c => c.status === 'supported') || ['off-topic', 'empty'].includes(value.answerStatus))) issues.push('正分与有效内容证据不一致。');
  if (band === 0 && value.claims.some(c => c.status === 'supported') && value.rubricEvidence?.zeroBasis !== 'relevant-but-too-limited') issues.push('零分与已支持的有效内容不一致。');
  return [...issues, ...rubricIssues(value)];
}
