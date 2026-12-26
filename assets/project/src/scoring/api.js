// 打分接口。浏览器按顺序调用：start → speech → content；中途断了用 result 读回已存的部分。
//
//   GET  /api/speaking/status        能不能用、今天还剩几次
//   GET  /api/speaking/claude-check  免费自检：Claude 密钥、型号、请求格式还对不对
//   POST /api/speaking/token         Azure 短期授权 + 本月免费时长用了多少（开口前先取，录音时才能边录边识别）
//   POST /api/speaking/start         登记一次评测，锁定录音哈希和题目快照
//   POST /api/speaking/speech        交录音和识别事件，换回声音证据（含发音、流利度档位）
//   POST /api/speaking/content       按听写文字评内容，写入最终结果
//   POST /api/speaking/result        只读已存的结果，绝不会触发新的模型调用
//
// 一次评测的状态：speech（等声音）→ content（正在评内容）→ complete；出错是 failed，授权都没拿到是 unstarted（不占次数）。
// 停在 content 太久的（评到一半页面断开了），读结果时按 failed 算，用户就能沿用声音证据重评内容。
//
// 只用 gpt-6.3-astra 时（SCORING_MODE=astra）接口不变，只是不发 Azure 授权，speech 那一步连内容也一起评了（见 astra.js）。
import { EVIDENCE_VERSION, RUBRIC_VERSION, TASK_TYPES } from '../../public/shared/policy.js';
import { HttpError, base64, json, readJson, requireSameOrigin, sha256Id } from '../lib/http.js';
import { copyEvidence, getEvidence, publicEvidence, receiveSpeech } from './evidence-store.js';
import { scoreContent } from './content.js';
import { azureToken, checkClaude } from './providers.js';
import { describeImageInstructions } from './prompts.js';
import { DESCRIBE_IMAGE_SCHEMA } from './schemas.js';
import { astraOnly, azureRegion, engineOf, scoringReady } from './versions.js';

const PREFIX = '/api/speaking/';
const ID = /^[a-zA-Z0-9-]{16,80}$/, HASH = /^[a-f0-9]{64}$/;
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
// 评内容最慢的一种是两家首评、复核、裁定各等满 60 秒，也不到 5 分钟；超过这么久还没结果，就是中途断了。
const CONTENT_STALLED_MS = 5 * 60 * 1000;
const SWITCHED = '评分方式已经更换，请刷新页面再评测；录音和历史成绩都会保留。';

// getAccount(request, env) → { id, isOwner } 或 null，换成你自己的登录系统。
// findTask(type, id)       → 题目材料，格式见 references/materials.md。
// loadImage(task, env, request) → 图片的 Response（只有 DI 用）。
export function createScoringApi({ getAccount, findTask, loadImage, fetchImpl = (...args) => fetch(...args) }) {
  const isScoringPath = path => path.startsWith(PREFIX);

  // lifetime 是 Worker 入口的第三个参数（带 waitUntil 的那个）。
  async function handle(request, env, lifetime = null) {
    const path = new URL(request.url).pathname.slice(PREFIX.length);
    const ctx = { env, fetch: fetchImpl };
    const account = await getAccount(request, env);
    if (!account) throw new HttpError(401, '请先登录后再评测。');
    // 每评一次都在花钱：默认只给站主用。要开放给别人，先做好按人限额。
    if (!account.isOwner) throw new HttpError(403, 'AI 评测目前仅向站主开放。');

    if (request.method === 'GET') {
      if (path === 'status') return json({ enabled: scoringReady(env), engine: engineOf(env), ...await usage(env, account.id), reason: scoringReady(env) ? '' : 'AI 评分还没有开启，录音照常保存。' });
      if (path === 'claude-check') return json(await checkClaude(ctx, describeImageInstructions({ facts: true }), DESCRIBE_IMAGE_SCHEMA));
      throw new HttpError(404, 'Not Found');
    }
    if (request.method !== 'POST') throw new HttpError(405, 'Method Not Allowed');
    requireSameOrigin(request);
    if (path === 'result') return readResult(env, await readJson(request), account);
    if (!scoringReady(env)) throw new HttpError(503, 'AI 评分暂不可用，请保留录音。');
    if (path === 'token') return issueToken(ctx, account);
    if (path === 'start') return start(ctx, await readJson(request), account);
    // 用户关页面、断网时，没回完的请求可能马上被掐掉：模型的钱花了，结果却没存。登记给 waitUntil，断开后最多还能跑 30 秒，多数能评完存好。
    const keepGoing = work => { lifetime?.waitUntil(work.catch(() => {})); return work; };
    if (path === 'speech') return keepGoing(receiveSpeech(ctx, request, account, { loadTask: id => savedTask(env, id), loadPicture: (id, task) => readImage(env, id, task, request) }));
    if (path === 'content') return keepGoing(content(ctx, await readJson(request), account, request));
    throw new HttpError(404, 'Not Found');
  }

  // ---------- token ----------

  async function issueToken(ctx, account) {
    if (astraOnly(ctx.env)) throw new HttpError(409, SWITCHED); // 只有没刷新的旧页面才会来要
    const token = await azureToken(ctx, azureRegion(ctx.env));
    if (!token) throw new HttpError(502, '发音服务暂未连接；录音照常保存，录完后会改用整段识别。');
    // Azure 免费档每月 5 小时。同一份录音只识别一次，所以按“不同录音”的时长相加估算本月用量。
    const month = new Date().toISOString().slice(0, 7) + '-01';
    const used = await ctx.env.DB.prepare("SELECT COALESCE(SUM(seconds), 0) AS seconds FROM (SELECT MAX(duration) AS seconds FROM speaking_jobs WHERE user_id = ? AND created_at >= ? AND status <> 'unstarted' GROUP BY audio_hash)")
      .bind(account.id, month).first();
    return json({ token, region: azureRegion(ctx.env), azureMonth: { usedSeconds: Math.round(Number(used?.seconds || 0)), limitSeconds: 5 * 3600 } });
  }

  // ---------- start ----------

  async function start(ctx, body, account) {
    const { env } = ctx;
    // 开着没刷新的旧页面发的是旧规则：在占次数、连 Azure 之前就挡下来。
    if (body.scoringPolicy !== RUBRIC_VERSION || body.evidenceVersion !== EVIDENCE_VERSION) throw new HttpError(409, '评分页面已更新，请刷新页面再评测；原录音和历史成绩都会保留。');
    // 只重评内容不受影响：声音证据是哪种方式评出来的都能接着用。
    if (body.contentOnly !== true && (body.engine || 'standard') !== engineOf(env)) throw new HttpError(409, SWITCHED);
    const type = TASK_TYPES[body.taskType], task = type && typeof body.questionId === 'string' ? findTask(body.taskType, body.questionId) : null;
    if (!task) throw new HttpError(400, '题目不在本站题库中。');
    const questionKey = body.taskType + ':' + body.questionId, contentOnly = body.contentOnly === true;
    if (!ID.test(body.requestId || '') || !HASH.test(body.audioHash || '')) throw new HttpError(400, '录音或请求编号无效。');

    // 只重评内容（用户改了听写文字）：必须是同一个人、同一题、同一段录音，而且声音证据已经通过检查。
    let previousJob = null, material = task;
    if (contentOnly) {
      previousJob = await env.DB.prepare('SELECT * FROM speaking_jobs WHERE id = ? AND user_id = ?').bind(String(body.previousJobId || ''), account.id).first();
      if (!previousJob || previousJob.question_key !== questionKey || previousJob.audio_hash !== body.audioHash) throw new HttpError(409, '原录音评测身份不一致，请重新评测。');
      if ((await getEvidence(env, previousJob.id))?.status !== 'scored') throw new HttpError(409, '原评测声音证据尚未通过完整性检查。');
      material = await savedTask(env, previousJob.id);
    }
    const duration = previousJob ? previousJob.duration : body.duration;
    if (!Number.isFinite(duration) || duration < 1 || duration > type.maxSeconds) throw new HttpError(400, `本题支持 1–${type.maxSeconds} 秒录音。`);

    // 编号由“谁 + 哪次请求”算出来：断网重发同一个请求，拿到的还是同一次评测。
    const id = await sha256Id(account.id + '|' + body.requestId);
    const previous = await env.DB.prepare('SELECT * FROM speaking_jobs WHERE id = ? AND user_id = ?').bind(id, account.id).first();
    if (previous) {
      if (previous.question_key !== questionKey || previous.audio_hash !== body.audioHash || previous.duration !== duration) throw new HttpError(409, '本次请求的录音已变化，请新建评测。');
      return json(previous.status === 'complete' ? { id, cached: true, result: JSON.parse(previous.result_json) } : { id, resume: true });
    }

    // 一条语句里同时查次数、查重复、占位：两个标签页同时点，也只会登记一次。
    const now = new Date(), limits = quota(env), since = new Date(now.getTime() - DUPLICATE_WINDOW_MS).toISOString();
    const inProgress = `SELECT id FROM speaking_jobs WHERE user_id = ? AND question_key = ? AND audio_hash = ? AND created_at >= ? AND content_only = 0
      AND (status = 'content' OR (status = 'speech' AND NOT EXISTS (SELECT 1 FROM speaking_evidence e WHERE e.job_id = speaking_jobs.id AND json_extract(e.evidence_json, '$.status') <> 'scored')))`;
    const reserved = await env.DB.prepare(`INSERT OR IGNORE INTO speaking_jobs (id, user_id, question_key, audio_hash, duration, status, content_only, created_at)
      SELECT ?, ?, ?, ?, ?, 'speech', ?, ?
      WHERE (SELECT COUNT(*) FROM speaking_jobs WHERE user_id = ? AND created_at >= ? AND status <> 'unstarted') < ? AND (? = 1 OR NOT EXISTS (${inProgress}))`)
      .bind(id, account.id, questionKey, body.audioHash, duration, contentOnly ? 1 : 0, now.toISOString(), account.id, now.toISOString().slice(0, 10), limits.daily, contentOnly ? 1 : 0, account.id, questionKey, body.audioHash, since).run();
    if (!reserved.meta?.changes) {
      // 只重评内容时，同一段录音的另一轮不算重复：只认同一个请求。
      const existing = await (contentOnly ? env.DB.prepare('SELECT id FROM speaking_jobs WHERE id = ?').bind(id)
        : env.DB.prepare(`SELECT id FROM speaking_jobs WHERE id = ? UNION ALL ${inProgress} LIMIT 1`).bind(id, account.id, questionKey, body.audioHash, since)).first();
      if (existing) return json({ id: existing.id, resume: true });
      throw new HttpError(429, `今天的评测次数已用完（每天 ${limits.daily} 次），录音已保留，明天可以继续评。`);
    }

    // 存一份题目快照：以后题库改了，旧成绩仍然知道当时是照什么评的。
    await env.DB.prepare('INSERT INTO speaking_task_snapshots (job_id, task_type, material_json) VALUES (?, ?, ?)').bind(id, body.taskType, JSON.stringify(material)).run();
    if (previousJob) {
      await copyEvidence(env, previousJob.id, id);
      return json({ id, contentOnly: true });
    }
    // 边录边识别时声音已经识别完了，不用再取授权，省一次往返；只用 Astra 时根本不需要。
    if (body.tokenless === true || astraOnly(env)) return json({ id, tokenless: true });
    const token = await azureToken(ctx, azureRegion(env));
    if (!token) return fail(env, id, '发音服务暂不可用，还没有开始评分；本轮不占次数。', 'unstarted');
    return json({ id, token, region: azureRegion(env) });
  }

  // ---------- content ----------

  async function content(ctx, body, account, request) {
    const { env } = ctx, transcript = body.transcript;
    if (typeof body.id !== 'string' || typeof transcript !== 'string' || !/[a-z0-9]/i.test(transcript) || transcript.length > 10000) throw new HttpError(400, '识别文本不足或过长，无法评测内容。');
    const job = await env.DB.prepare('SELECT * FROM speaking_jobs WHERE id = ? AND user_id = ?').bind(body.id, account.id).first();
    if (!job) throw new HttpError(404, '未找到本次评测。');
    const manual = body.transcriptSource === 'manual', confirmed = manual && body.transcriptConfirmed === true;
    if (manual && !confirmed) throw new HttpError(400, '请先回听并确认修正文字。');
    if (job.status === 'complete') {
      const saved = JSON.parse(job.result_json);
      if (saved.transcript !== transcript) throw new HttpError(409, '识别文本已经变化，请新建内容评测。');
      return json(saved);
    }
    if (job.status !== 'speech') throw new HttpError(409, '本次评测已处理，请读取已保存结果；没有重复调用。');
    const evidence = await getEvidence(env, job.id);
    if (evidence?.status !== 'scored') throw new HttpError(409, '本轮声音证据尚未通过完整性检查，请先回听待核对位置。');
    // 不是用户改过的文字，就必须和证据里存的一字不差：防止页面拿别的文字来评分。
    if (!manual && transcript !== evidence.transcript) throw new HttpError(409, '内容转写与本轮声音证据不一致。');
    const claimed = await env.DB.prepare("UPDATE speaking_jobs SET status = 'content', result_json = ? WHERE id = ? AND status = 'speech'")
      .bind(JSON.stringify({ startedAt: new Date().toISOString() }), job.id).run();
    if (!claimed.meta?.changes) throw new HttpError(409, '本次内容正在评测，请勿重复提交。');

    try {
      const task = await savedTask(env, job.id), image = task.type === 'di' ? await readImage(env, job.id, task, request) : null;
      const result = await scoreContent(ctx, { job, task, evidence, image, transcript, confirmed });
      await env.DB.prepare("UPDATE speaking_jobs SET status = 'complete', result_json = ? WHERE id = ?").bind(JSON.stringify(result), job.id).run();
      return json(result);
    } catch (error) {
      console.error('content scoring failed', error);
      return fail(env, job.id, error?.message || '内容评测未完成；声音证据已保留。');
    }
  }

  async function readImage(env, jobId, task, request) {
    const response = await loadImage(task, env, request).catch(() => null), type = (response?.headers.get('content-type') || '').split(';')[0];
    if (!response?.ok || !/^image\/(webp|png|jpeg)$/.test(type)) throw new HttpError(502, '本题图片没有读出来，没有调用模型；录音已保留。');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > 1500000) throw new HttpError(502, '本题图片是空的或超过 1.5 MB，请先处理图片。');
    const image = { type, data: base64(bytes) };
    await env.DB.prepare('INSERT OR IGNORE INTO speaking_image_snapshots (job_id, mime, image_base64) VALUES (?, ?, ?)').bind(jobId, image.type, image.data).run();
    return image;
  }

  // ---------- result ----------

  async function readResult(env, body, account) {
    const id = typeof body.id === 'string' ? body.id : ID.test(body.requestId || '') ? await sha256Id(account.id + '|' + body.requestId) : '';
    if (!id || id.length > 100) throw new HttpError(400, '缺少有效评测编号。');
    const job = await env.DB.prepare('SELECT * FROM speaking_jobs WHERE id = ? AND user_id = ?').bind(id, account.id).first();
    if (!job) throw new HttpError(404, '没有找到本轮评测。若提交前已断网，可重新评测原录音。');
    const saved = JSON.parse(job.result_json || '{}');
    const stalled = job.status === 'content' && Date.now() - Date.parse(saved.startedAt || job.created_at) > CONTENT_STALLED_MS, jobStatus = stalled ? 'failed' : job.status;
    const evidence = await getEvidence(env, id), done = jobStatus === 'complete', broken = ['failed', 'unstarted'].includes(jobStatus);
    const [taskType, questionId] = [job.question_key.slice(0, job.question_key.indexOf(':')), job.question_key.slice(job.question_key.indexOf(':') + 1)];
    return json({
      scoringPolicy: RUBRIC_VERSION, taskType, questionId, jobId: id, jobStatus, audioHash: job.audio_hash, duration: job.duration,
      status: done ? 'complete' : evidence ? (evidence.status === 'scored' ? 'speech-only' : 'needs-evidence-review') : broken ? 'failed' : 'pending',
      assessedAt: job.created_at, evidence: evidence ? publicEvidence(evidence) : null, content: done ? saved : null,
      error: stalled ? '上次评内容时连接断开了，没有存下结果；声音证据已保留。' : broken ? saved.error || '此轮服务未完成；已有声音证据保留。' : null,
    });
  }

  return { isScoringPath, handle };
}

// ---------- 小工具 ----------

const quota = env => ({ daily: Number(env.DAILY_LIMIT) > 0 ? Number(env.DAILY_LIMIT) : 200 });

async function usage(env, userId) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS today FROM speaking_jobs WHERE user_id = ? AND created_at >= ? AND status <> 'unstarted'").bind(userId, new Date().toISOString().slice(0, 10)).first();
  return { todayRemaining: Math.max(0, quota(env).daily - Number(row?.today || 0)) };
}

async function savedTask(env, jobId) {
  const row = await env.DB.prepare('SELECT material_json FROM speaking_task_snapshots WHERE job_id = ?').bind(jobId).first();
  if (!row) throw new HttpError(409, '缺少本轮题目快照，请重新评测。');
  return JSON.parse(row.material_json);
}

async function fail(env, id, message, status = 'failed') {
  await env.DB.prepare("UPDATE speaking_jobs SET status = ?, result_json = ? WHERE id = ? AND status <> 'complete'").bind(status, JSON.stringify({ error: message }), id).run();
  throw new HttpError(502, message);
}
