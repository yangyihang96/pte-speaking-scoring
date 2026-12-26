// 纯计算部分：总分公式、声音档位、证据检查、逐词对齐、数字核对、引述核对。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { RUBRIC_VERSION, contentPoints, readAloudExam, scoreTotal } from '../public/shared/policy.js';
import { assessEvidence, subtract, union } from '../public/shared/speech-evidence.js';
import { AZURE_BANDS_VERSION, assessBands, bandsReady } from '../public/shared/speech-bands.js';
import { analyzeSamples } from '../public/shared/audio-activity.js';
import { align, raScope } from '../public/shared/text-alignment.js';
import { checkNumbers } from '../public/shared/number-reading.js';
import { fromBase64 } from '../src/lib/http.js';
import { quoteFound } from '../src/scoring/checks.js';
import { findTask, hashOf, take } from './helpers.mjs';

const HASH = 'a'.repeat(64);
const scored = (taskType, band, max, pronunciation, fluency, over = {}) => ({
  scoringPolicy: RUBRIC_VERSION, taskType, questionId: 'q', status: 'complete', audioHash: HASH,
  evidence: { status: 'scored', alignmentRevision: 'r', soundBands: { version: AZURE_BANDS_VERSION, scale: 5, status: 'scored', pronunciationBand: pronunciation, fluencyBand: fluency, audioHash: HASH, alignmentRevision: 'r' }, ...over.evidence },
  content: { scoringPolicy: RUBRIC_VERSION, taskType, contentBand: band, contentMax: max, answerStatus: 'on-topic', decision: { state: 'finalized', method: 'single-model' }, input: { audioHash: HASH, questionId: 'q' }, ...over.content },
});

test('总分：内容 34 + 发音 28 + 流利度 28，三项之和就是总分', () => {
  for (const [args, expected] of [[['di', 6, 6, 5, 5], 90], [['di', 5, 6, 4, 4], 72], [['di', 4, 6, 3.5, 3], 60], [['rl', 6, 6, 3, 3], 68], [['ra', 16, 16, 5, 5], 90], [['di', 3, 6, 0, 3], 34]]) {
    const total = scoreTotal(scored(...args));
    assert.equal(total.score, expected, args.join(' '));
    assert.equal(total.contributions.content + total.contributions.pronunciation + total.contributions.fluency, expected);
    assert.equal(total.official, false);
  }
});

test('RS 内容到 2 档就给满；ASQ 和数字专项只看答得对不对', () => {
  assert.deepEqual([3, 2, 1].map(band => scoreTotal(scored('rs', band, 3, 5, 5)).score), [90, 90, 73]);
  assert.equal(scoreTotal(scored('rs', 2, 3, 4, 3.5)).score, 76);
  assert.equal(contentPoints('rs', 2, 3), 34);
  assert.deepEqual(scoreTotal(scored('asq', 1, 1, 2, 2)).contributions, { content: 90, pronunciation: null, fluency: null });
  assert.equal(scoreTotal(scored('numbers', 3, 5, 2, 2)).score, 54);
});

test('内容 0 分：没经过用户确认和第二份判断，绝不把整题归零', () => {
  assert.equal(scoreTotal(scored('di', 0, 6, 5, 5)).score, null);
  assert.equal(scoreTotal(scored('di', 0, 6, 5, 5, { content: { transcriptConfirmed: true, decision: { state: 'finalized', method: 'single-model' } } })).score, null);
  assert.equal(scoreTotal(scored('di', 0, 6, 5, 5, { content: { transcriptConfirmed: true, decision: { state: 'finalized', method: 'two-model-zero' } } })).score, 0);
});

test('拿别的录音、别的题、别的规则版本来凑，一律不出分', () => {
  assert.equal(scoreTotal({ ...scored('di', 4, 6, 4, 4), audioHash: 'b'.repeat(64) }).score, null);
  assert.equal(scoreTotal({ ...scored('di', 4, 6, 4, 4), questionId: 'other' }).score, null);
  assert.equal(scoreTotal({ ...scored('di', 4, 6, 4, 4), scoringPolicy: 'old' }).score, null);
  assert.equal(scoreTotal(scored('di', 4, 6, 4.25, 4)).score, null, '档位最多一位小数');
  assert.equal(scoreTotal(scored('di', 7, 6, 4, 4)).score, null, '超出满分');
});

test('声音档位的规则升级后，旧成绩照样算得出总分；不认识的版本不算', () => {
  const total = version => { const result = scored('di', 4, 6, 4, 4); result.evidence.soundBands.version = version; return scoreTotal(result).score; };
  for (const version of ['azure-bands-v1', 'azure-bands-v2', 'astra-bands-v1']) assert.equal(total(version), 67, version);
  assert.equal(total('azure-bands-v0'), null);
});

test('有听不清的地方：说明清楚“不影响档位”才计分', () => {
  const unsure = { evidence: { transcription: { status: 'needs-review' } } };
  assert.equal(scoreTotal(scored('di', 4, 6, 4, 4, unsure)).score, null);
  const settled = { ...unsure, content: { transcriptionReview: { status: 'model-reviewed' }, uncertaintyAssessment: { scope: 'localized', bandStable: true } } };
  assert.equal(scoreTotal(scored('di', 4, 6, 4, 4, settled)).score, 67);
  assert.equal(scoreTotal(scored('di', 4, 6, 4, 4, { ...unsure, content: { transcriptSource: 'manual', transcriptConfirmed: true } })).score, 67);
});

const evidenceOf = (recording, options = {}) => {
  const samples = Float32Array.from(new Int16Array(recording.pcm), v => v / 32768);
  return assessEvidence({ events: recording.events, processing: recording.processing, audio: { ...analyzeSamples(samples, 16000), duration: recording.seconds }, runId: 'job', audioHash: hashOf(recording), maxSeconds: 45, ...options });
};
const TEXT = 'the chart shows that the number of students in the city rose from ten to forty percent over the period and it is clear that the north was higher than the south';

test('完整的录音能过检查；中断、爆音、漏识别的都不计分，并说明原因', () => {
  assert.equal(evidenceOf(take(TEXT)).status, 'scored');
  assert.match(evidenceOf(take(TEXT, { ended: false })).reason, /没有正常完整结束/);
  assert.match(evidenceOf(take(TEXT, { clipped: true })).reason, /录音信号不足/);
  assert.match(evidenceOf(take(TEXT, { gap: { after: 9, seconds: 1.4 } })).reason, /没有充分对应识别词语/);
  assert.equal(evidenceOf(take(TEXT, { gap: { after: 9, seconds: 0.4 } })).status, 'scored', '很短的空当不拦');
});

test('识别可信度低只说明文字可能认错，不算发音差，也不拦计分', () => {
  const recording = take(TEXT), clear = take(TEXT);
  const second = structuredClone(recording.events[0]);
  recording.events[0].payload.NBest[0].Words.splice(16);
  recording.events[0].payload.Duration = recording.events[0].payload.NBest[0].Words.at(-1).Offset + 3e6 - recording.events[0].payload.Offset;
  second.payload.NBest[0].Words.splice(0, 16);
  Object.assign(second, { resultId: 'segment-2' });
  Object.assign(second.payload, { Id: 'segment-2', Offset: second.payload.NBest[0].Words[0].Offset, Duration: clear.events[0].payload.Offset + clear.events[0].payload.Duration - second.payload.NBest[0].Words[0].Offset });
  second.payload.NBest[0].Confidence = 0.2;
  recording.events.push(second);
  const evidence = evidenceOf(recording);
  assert.equal(evidence.status, 'scored');
  assert.equal(evidence.transcription.status, 'needs-review');
  assert.equal(evidence.transcription.segments.length, 1);
  assert.equal(assessBands(evidence).pronunciationBand, assessBands(evidenceOf(clear)).pronunciationBand);
});

test('Azure 冒出付费附加项时能认出来', () => {
  const recording = take(TEXT);
  recording.events[0].payload.NBest[0].PronunciationAssessment.ProsodyScore = 80;
  assert.equal(evidenceOf(recording).paidExtrasReturned, true);
});

test('声音档位：同一份证据永远同一档，越清楚、越连贯档位越高', () => {
  const good = evidenceOf(take(TEXT, { accuracy: 96 }));
  assert.deepEqual(assessBands(good), assessBands(structuredClone(good)));
  assert.equal(bandsReady(assessBands(good), good), true);
  assert.equal(bandsReady(assessBands(good), { ...good, audioHash: 'x' }), false);
  const mumbled = assessBands(evidenceOf(take(TEXT, { accuracy: (_, i) => (i % 3 ? 90 : 55) })));
  const halting = assessBands(evidenceOf(take(TEXT, { pauses: { 4: 1.4, 9: 1.2, 15: 2.2, 21: 1.3 } })));
  assert.ok(assessBands(good).pronunciationBand - mumbled.pronunciationBand > 2);
  assert.ok(assessBands(good).fluencyBand - halting.fluencyBand > 1);
  assert.ok(halting.replay.some(r => /停顿/.test(r.summary)), '给出可以回听的位置');
});

test('年份和数字连着读不算卡顿，真的重复照样算', () => {
  const metrics = text => { const { repeats, restarts } = assessBands(evidenceOf(take(text))).metrics.fluency; return [repeats, restarts]; };
  assert.deepEqual(metrics('in twenty twenty the share was two two five and in twenty twenty five it was ten percent'), [0, 0]);
  assert.deepEqual(metrics('in in twenty twenty the share the share was two two five and it was ten percent'), [1, 1]);
});

test('录音的 base64 解回来一个字节都不差；不是 base64 就报错', () => {
  const bytes = randomBytes(40001);
  for (const length of [0, 1, 2, 3, 40001]) assert.deepEqual(Buffer.from(fromBase64(bytes.subarray(0, length).toString('base64'))), bytes.subarray(0, length));
  assert.throws(() => fromBase64('@@@'));
});

test('时间段运算', () => {
  assert.deepEqual(union([{ start: 2, end: 3 }, { start: 0, end: 1 }, { start: 0.5, end: 2.5 }]), [{ start: 0, end: 3 }]);
  assert.deepEqual(subtract([{ start: 0, end: 5 }], [{ start: 1, end: 2 }, { start: 3, end: 4 }]), [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }]);
});

test('逐词对齐：替换、漏读、多读各算一处；RS 不算句子前后多说的词', () => {
  const a = align('the cat sat on the mat', 'the cat sits on mat today');
  assert.deepEqual([a.matches, a.substitutions, a.deletions, a.insertions], [4, 1, 1, 1]);
  const rs = align('the library is open', 'um okay the library is open thanks', { ignoreBoundary: true, ignoreFillers: true });
  assert.deepEqual([rs.matches, rs.errors], [4, 0]);
});

test('RA 读到哪里评到哪里，同时给出整段的真考试分', () => {
  const { source, sentence } = findTask('ra', 'rooftop-gardens');
  const first = raScope(source, sentence, sentence);
  assert.equal(first.scope, 'sentence');
  const partial = raScope(source, sentence, 'Rooftop gardens are becoming common in crowded cities. They keep buildings cooler in summer');
  assert.deepEqual([partial.scope, partial.readWords, partial.extraWords], ['prefix', 14, 6]);
  assert.equal(raScope(source, sentence, source).scope, 'passage');
  const result = scored('ra', 14, 14, 5, 5, { content: { raScope: { exam: { band: 14, max: 40 } } } });
  assert.deepEqual(readAloudExam(result), { band: 14, max: 40, content: 12, score: 68 });
});

test('数字专项：不同读法认成同一个数，读错的指出来', () => {
  const { entries } = findTask('numbers', 'mixed-1');
  const right = checkNumbers(entries, 'two thousand and nineteen; forty percent; three point five; one thousand two hundred and fifty; nineteen ninety', entries);
  assert.deepEqual([right.correct, right.total, right.allCorrect], [5, 5, true]);
  const wrong = checkNumbers(entries, '2019; 14%; 3.5; 1,250; 1990', entries);
  assert.equal(wrong.correct, 4);
  assert.equal(wrong.items[1].status, 'wrong');
});

test('引述必须出自原话：口吃可以容忍，改词、补词、换顺序不行', () => {
  const said = 'the the proces- cess starts with um heavy rain and the water flows down';
  for (const quote of ['process starts with heavy rain', 'the process starts', 'water flows down']) assert.equal(quoteFound(quote, said), true, quote);
  for (const quote of ['process started with heavy rain', 'rain heavy', 'the water flows quickly down', '']) assert.equal(quoteFound(quote, said), false, quote);
});
