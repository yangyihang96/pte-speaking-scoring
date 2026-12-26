// 标在原话上的记号：哪个词能点着听、标记放在哪个词后面。放错地方，用户会去改一个本来没错的词。
import assert from 'node:assert/strict';
import test from 'node:test';
import { markText } from '../public/client/marked-text.js';

// 每个词 0.4 秒，词间 0.1 秒；写成“词:发音分”就用那个分，写成“~1.5”表示停 1.5 秒。
function heard(line) {
  const words = [];
  let at = 0;
  for (const item of line.split(' ')) {
    if (item[0] === '~') { at += Number(item.slice(1)); continue; }
    const [word, accuracy = 90] = item.split(':');
    words.push({ word, offset: at, duration: 0.4, accuracy: Number(accuracy) });
    at += 0.5;
  }
  return { words };
}
const mark = (text, line, extra = {}) => markText({ text, evidence: line ? heard(line) : null, ...extra });
const find = (pieces, text) => pieces.find(p => p.kind === 'word' && p.text === text);
// 看顺序时把词以外的标记写成 <种类>
const outline = pieces => pieces.map(p => (p.kind === 'word' || p.kind === 'text' ? p.text : `<${p.kind}>`)).join('');

test('时间对位：数字两家写法不同按整段算，Azure 没听到的 um 落在前后两个词之间，标点原样留着', () => {
  const { pieces } = mark('It rose, um, to 44 percent.', 'it rose ~0.6 to forty:70 four:50 percent');
  assert.equal(outline(pieces), 'It rose, um, to 44 percent.');
  assert.deepEqual([find(pieces, 'rose').from, find(pieces, 'rose').to], [0.5, 0.9]);
  const [um, number] = ['um', '44'].map(text => find(pieces, text));
  assert.ok(um.from >= 0.9 && um.to <= 1.6 + 1e-9 && um.to - um.from >= 0.15);
  assert.deepEqual([um.heardAs, um.wasted], ['', '填充音']);
  assert.deepEqual([number.from.toFixed(1), number.to.toFixed(1), number.accuracy, number.weak, number.heardAs], ['2.1', '3.0', 50, true, 'forty four']);
});

test('没有逐词时间（只用 Astra 评）也照样标内容，只是词不能点着听', () => {
  const { pieces } = mark('Cars fell.', null, { content: { claims: [{ quote: 'Cars fell', status: 'supported' }] } });
  assert.equal(outline(pieces), 'Cars fell.<check>');
  assert.equal(find(pieces, 'Cars').from, undefined);
});

test('停顿放在前一个词和它的标点后面；重复的词划掉后一个', () => {
  const spots = [{ kind: 'pause', start: 0.9, end: 2.5, summary: '停顿 1.6 秒' }, { kind: 'fluency', start: 2.5, end: 3.4, summary: '重复“the”' }];
  const { pieces } = mark('Cars fell, the the bus rose.', 'cars fell ~1.5 the the bus rose', { spots });
  assert.equal(outline(pieces), 'Cars fell,<pause> the the bus rose.');
  assert.deepEqual(pieces.filter(p => p.text === 'the').map(p => p.wasted), [undefined, '重复“the”']);
});

test('内容核对：记号跟在引用的那几个词后面，说错的整句标出来；去掉 um 和重复词的引用也找得到，找不到的单独交出来', () => {
  const claims = [{ quote: 'the bus rose', status: 'contradicted' }, { quote: 'Cars fell', status: 'supported' }, { quote: 'trains doubled', status: 'supported' }];
  const { pieces, loose } = mark('Cars fell. The um the bus rose!', '', { content: { claims } });
  assert.equal(outline(pieces), 'Cars fell.<check> The um the bus rose!<check>');
  assert.deepEqual(pieces.filter(p => p.doubted).map(p => p.text), ['the', 'bus', 'rose']);
  assert.deepEqual(loose, [claims[2]]);
});

test('朗读：读错的写上原文，漏读的补在原位，多读的划掉；判定为写法不同的不标', () => {
  const op = (type, referenceIndex, spokenIndex, reference = null) => ({ type, referenceIndex, spokenIndex, reference });
  const alignment = { spokenTokens: ['a', 'building', 'colour', 'is', 'very', 'tall'], operations: [op('deletion', 0, null, 'so'), op('match', 1, 0), op('substitution', 2, 1, 'buildings'), op('substitution', 3, 2, 'color'), op('match', 4, 3), op('insertion', null, 4), op('match', 5, 5)] };
  const reading = { verdicts: ['counted', 'counted', 'spelling-or-compound', 'uncertain'].map(verdict => ({ verdict })) };
  const { pieces, readingShown } = mark('A building colour is very tall', '', { content: { alignment, reading } });
  assert.equal(outline(pieces), '<missing>A building colour is very tall');
  assert.deepEqual([pieces[0].text, find(pieces, 'building').slip, find(pieces, 'colour').slip, find(pieces, 'very').slip], ['so', { kind: 'misread', source: 'buildings', unsure: false }, undefined, { kind: 'extra', source: null, unsure: true }]);
  assert.equal(readingShown, true);
  // 旧版本存下来的结果对不上号：不乱标，让页面改用列表写
  assert.equal(mark('Something else entirely', '', { content: { alignment, reading } }).readingShown, false);
});
