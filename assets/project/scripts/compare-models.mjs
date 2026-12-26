// 换型号之前自己比一比：拿 23 段写好的回答走一遍内容评分，看准不准、几题出不了分、用了多少 token。
// 会真的调用接口、会花钱。只比内容，不听录音；分工、复核、裁定、本地核对都和网页上真评时一样。
//
//   node --env-file=.dev.vars scripts/compare-models.mjs                                                   现在的设置
//   node --env-file=.dev.vars scripts/compare-models.mjs CLAUDE_MODEL=claude-opus-5-6 CLAUDE_EFFORT=low     换一个型号再跑
//   node --env-file=.dev.vars scripts/compare-models.mjs --only=di-1,rl-3                                  先试两题
//
// 型号的变量名见 src/scoring/versions.js。同一套设置至少跑两遍，差一两题多半是运气，别急着下结论。
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { findTask } from '../src/materials.js';
import { scoreContent } from '../src/scoring/content.js';
import { CASES } from './model-cases.mjs';

export async function compare({ env, fetch, cases = CASES, atOnce = 3, onDone = () => {} }) {
  const nowhere = { prepare: () => ({ bind: () => ({ run: async () => {} }) }) }, ctx = { env: { ...env, DB: nowhere }, fetch }; // 不连数据库，失败记录不存
  const todo = [...cases], rows = [];
  const worker = async () => { for (let c; (c = todo.shift());) {
    const task = findTask(c.type, c.qid), started = Date.now(), row = { ...c, band: null, reasons: [], usage: [] };
    const image = task.image ? { type: 'image/png', data: (await readFile(new URL('../public' + task.image, import.meta.url))).toString('base64') } : null;
    const evidence = { listen: { status: 'ok' }, transcript: c.text, transcription: { status: 'ok' }, words: [], version: '-' };
    try {
      // confirmed：当作已经回听确认过文字，0 档才会走到“另一家也判 0”那一步。
      const { contentBand, decision, usage } = await scoreContent(ctx, { job: { id: c.id, audio_hash: '-' }, task, evidence, image, transcript: c.text, confirmed: true });
      Object.assign(row, { band: contentBand, method: decision.method, reasons: decision.reasons, usage });
    } catch (error) {
      row.reasons = [error.message];
      if (['quota', 'credits-exhausted'].includes(error.reason)) todo.length = 0; // 余额或花费上限到了：剩下的不再问
    }
    row.seconds = (Date.now() - started) / 1000; rows.push(row); onDone(row);
  } };
  await Promise.all(Array.from({ length: atOnce }, worker));
  return rows;
}

const verdict = ({ band, lo, hi }) => (band === null ? '不出分' : band < lo ? '偏低' : band > hi ? '偏高' : '对');

export function summary(rows) {
  const count = what => rows.filter(r => verdict(r) === what).length, spent = {};
  for (const u of rows.flatMap(r => r.usage)) {
    const s = (spent[`${u.model}（${u.tier}）`] ??= { calls: 0, input: 0, cached: 0, output: 0 });
    s.calls++; s.input += u.inputTokens || 0; s.cached += u.cachedInputTokens || 0; s.output += u.outputTokens || 0;
  }
  return [
    `${rows.length} 段：落在应得范围 ${count('对')}，偏高 ${count('偏高')}，偏低 ${count('偏低')}，不出分 ${count('不出分')}`,
    ...Object.entries(spent).map(([model, s]) => `${model}：${s.calls} 次，输入 ${s.input} token（其中读缓存 ${s.cached}），输出 ${s.output} token`),
    '花多少钱：拿这些数乘官方价格页上的单价。',
  ].join('\n');
}

async function main(args) {
  const settings = Object.fromEntries(args.filter(a => /^[A-Z_]+=/.test(a)).map(a => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]));
  const only = args.find(a => a.startsWith('--only='))?.slice(7).split(','), env = { ...process.env, ...settings };
  if (!env.OPENAI_API_KEY && !env.ANTHROPIC_API_KEY) throw new Error('没有读到密钥：写进 .dev.vars，并在 node 后面加上 --env-file=.dev.vars。');
  const show = r => console.log(`${r.id.padEnd(6)} 应得 ${r.lo}–${r.hi}　给 ${r.band ?? '－'}　${verdict(r)}　${r.what}${r.reasons.length ? `　（${r.reasons[0]}）` : ''}`);
  console.log(summary(await compare({ env, fetch: globalThis.fetch, cases: only ? CASES.filter(c => only.includes(c.id)) : CASES, onDone: show })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
