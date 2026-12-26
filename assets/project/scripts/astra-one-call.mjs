// 最短的用法：一段录音、一把 OpenAI 密钥、一次请求，直接出分。不用搭网站，也不用 Azure 和 Claude。
//
//   node --env-file=.dev.vars scripts/astra-one-call.mjs 我的回答.m4a rl:shipping-container
//   node scripts/astra-one-call.mjs 我的回答.m4a rl:shipping-container --dry-run     只看要发什么，不联网、不花钱
//
// .dev.vars 里只要一行 OPENAI_API_KEY=…（这个文件已经被 .gitignore 挡住，不会传上去）。
// 录音直接发原文件，支持 m4a、mp3、wav、webm、ogg。“题型:题号”就是 src/materials.js 里的那些题。
// 只收能一次评完的四种题：di、rl、sgd、rts。朗读、跟读、短答、数字有标准答案，要先盲听再核对，请用网页评。
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { POINTS, TASK_TYPES, contentPoints, soundPoints } from '../public/shared/policy.js';
import { findTask } from '../src/materials.js';
import { directRequest, inOneCall } from '../src/scoring/astra.js';
import { describeImageIssues, oralIssues, validDescribeImage, validOral } from '../src/scoring/checks.js';
import { decideContent } from '../src/scoring/judge.js';
import { readListening } from '../src/scoring/listen.js';
import { askOpenAI } from '../src/scoring/providers.js';
import { modelSettings } from '../src/scoring/versions.js';

const AUDIO = { '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webm': 'audio/webm', '.ogg': 'audio/ogg' };
const IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

async function buildRequest(file, question) {
  const at = question.indexOf(':'), task = findTask(question.slice(0, at), question.slice(at + 1)), mime = AUDIO[extname(file).toLowerCase()];
  if (!task) throw new Error(`题库里没有 ${question}。写法是“题型:题号”，例如 rl:shipping-container。`);
  if (!inOneCall(task)) throw new Error('这种题有标准答案，要先盲听再核对，不能一次评完，请用网页评。');
  if (!mime) throw new Error('录音格式不支持，请换成 m4a、mp3、wav、webm 或 ogg。');
  const image = task.image ? { type: IMAGE[extname(task.image).toLowerCase()], data: (await readFile(new URL('../public' + task.image, import.meta.url))).toString('base64') } : null;
  const recording = { type: 'input_audio', audio_url: `data:${mime};base64,` + (await readFile(file)).toString('base64') };
  return { task, request: directRequest({ task, image, recording }) };
}

export async function scoreFile(file, question, { env, fetch }) {
  const { task, request } = await buildRequest(file, question), started = Date.now();
  // 没有数据库：原始回复不存。网页版会存，方便事后查。
  const nowhere = { prepare: () => ({ bind: () => ({ run: async () => {} }) }) }, solo = { ...env, SCORING_MODE: 'astra', DB: nowhere };
  const answer = await askOpenAI({ env: solo, fetch }, { purpose: 'direct', ...modelSettings(solo).listen, ...request, maxOutputTokens: 8000, timeoutMs: 120000, kept: '录音文件没有动，可以再跑一次。' });
  const { problem, transcript, unclear, bands } = readListening(answer.value), draft = { ...answer, value: answer.value.content };
  if (problem || !bands) throw new Error(`模型的回复不能用（${problem || '档位超出 0–5'}），没有出分。`);
  if (!(task.type === 'di' ? validDescribeImage(draft.value) : validOral(draft.value, task.type))) throw new Error('内容判档的格式不对，没有出分。');
  // 内容照样要过本地核对：引述得在听写里找得到，说法不能前后矛盾，对不上就不给总分。
  const evidence = unclear.length ? { segments: unclear } : null, source = task.source || task.notes;
  const content = await decideContent({ env: solo, draft, confirmed: false, check: value => (task.type === 'di' ? describeImageIssues(value, transcript, evidence) : oralIssues(value, { ...task, source }, transcript, evidence)) });
  const sound = soundPoints(bands), max = TASK_TYPES[task.type].maxContent, points = content.contentBand ? contentPoints(task.type, content.contentBand, max) : null;
  return { transcript, unclear, bands, sound, max, content, points, total: points === null ? null : points + sound.pronunciation + sound.fluency, usage: answer.usage, tier: answer.profile.tier, seconds: (Date.now() - started) / 1000 };
}

function report({ transcript, unclear, bands, sound, max, content, points, total, usage, tier, seconds }) {
  return [
    `听写：${transcript}`,
    ...(unclear.length ? [`听不清：${unclear.map(u => u.text).join('、')}`] : []),
    `内容　　${content.decision.candidateBand} / ${max} 档 → ${points ?? '待核对'} / ${POINTS.content}`,
    `发音　　${bands.pronunciationBand} / 5 档 → ${sound.pronunciation} / ${POINTS.pronunciation}　${bands.reasons.pronunciation}`,
    `流利度　${bands.fluencyBand} / 5 档 → ${sound.fluency} / ${POINTS.fluency}　${bands.reasons.fluency}`,
    `练习总分　${total ?? '不出总分'}${total === null ? '' : ` / ${POINTS.total}`}（不是官方分）`,
    ...content.decision.reasons.map(reason => `　原因：${reason}`),
    `用时 ${seconds.toFixed(1)} 秒，处理档 ${tier}；输入 ${usage.inputTokens} token（缓存命中 ${usage.cachedInputTokens ?? '未知'}，写入缓存 ${usage.cacheWriteTokens ?? '未知'}），输出 ${usage.outputTokens} token`,
  ].join('\n');
}

async function main([file, question, flag]) {
  if (!file || !question) throw new Error('用法：node --env-file=.dev.vars scripts/astra-one-call.mjs 录音文件 题型:题号 [--dry-run]');
  if (flag === '--dry-run') {
    const { request } = await buildRequest(file, question);
    const short = (key, value) => (typeof value === 'string' && value.startsWith('data:') ? value.slice(0, 40) + `…（共 ${value.length} 个字符）` : value);
    return console.log(JSON.stringify(request, short, 2));
  }
  if (!process.env.OPENAI_API_KEY) throw new Error('没有读到 OPENAI_API_KEY：写进 .dev.vars，并在 node 后面加上 --env-file=.dev.vars。');
  console.log(report(await scoreFile(file, question, { env: process.env, fetch: globalThis.fetch })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
