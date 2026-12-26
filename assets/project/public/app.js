// 演示页面：选题 → 录音 → 自动评分 → 回听、改听写、恢复中断的评测。照着改成自己的页面即可。
import { TASK_TYPES, scoreTotal } from './shared/policy.js';
import { monthUsage } from './client/api.js';
import { prepareLiveTake } from './client/live-take.js';
import { escapeHtml, outcome, renderResult } from './client/result-view.js';
import { rescoreContent, resumeScoring, runScoring } from './client/scoring-client.js';
import { allTakes, deleteTake, saveTake } from './client/take-store.js';
import { wavFile } from './client/pcm.js';

const $ = id => document.getElementById(id), AUTO = 'speaking-auto-score';
const state = { tasks: [], mock: false, engine: 'standard', takes: [], task: null, takeId: null, recording: null, busy: null, status: '' };
const keyOf = task => `${task.type}:${task.id}`;
const takesOf = task => state.takes.filter(take => take.task === keyOf(task));
const scoreOf = take => (take?.result ? scoreTotal(take.result).score : null);
const currentTake = () => takesOf(state.task).find(take => take.id === state.takeId) || takesOf(state.task)[0] || null;
const autoScore = () => { try { return localStorage.getItem(AUTO) !== 'off'; } catch { return true; } };

// ---------- 启动和登录 ----------

async function start() {
  const response = await fetch('/api/tasks');
  if (response.status === 401) { $('login').hidden = false; $('access-key').focus(); return; }
  const data = await response.json();
  if (!response.ok) { document.body.append(data.error || '题目没有读出来，请刷新重试。'); return; }
  Object.assign(state, data);
  try { state.takes = await allTakes(); } catch (error) { state.status = error.message; }
  [state.task] = state.tasks;
  $('login').hidden = true;
  $('app').hidden = false;
  $('mock-note').hidden = !state.mock;
  $('engine-note').hidden = state.engine !== 'astra';
  $('logout').hidden = state.mock;
  render();
}

$('login').addEventListener('submit', async event => {
  event.preventDefault();
  const response = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: $('access-key').value }) });
  $('login-problem').hidden = response.ok;
  if (!response.ok) { $('login-problem').textContent = (await response.json().catch(() => ({}))).error || '没有登录成功，请重试。'; return; }
  $('access-key').value = '';
  start();
});
$('logout').addEventListener('click', async () => { await fetch('/api/logout', { method: 'POST' }); location.reload(); });

// ---------- 画面 ----------

function render() {
  $('tasks').innerHTML = state.tasks.map(task => {
    const best = Math.max(-1, ...takesOf(task).map(take => scoreOf(take) ?? -1));
    return `<li><button type="button" data-task="${escapeHtml(keyOf(task))}" aria-current="${task === state.task}"><span class="type">${escapeHtml(task.type === 'numbers' ? '数字' : task.type.toUpperCase())}</span>
      <span class="title">${escapeHtml(task.title)}</span>${best >= 0 ? `<span class="best">最高 ${best}</span>` : ''}</button></li>`;
  }).join('');
  renderPractice();
}

function renderPractice() {
  const { task, recording, busy } = state, type = TASK_TYPES[task.type], takes = takesOf(task), take = currentTake(), index = takes.indexOf(take);
  const heard = ['rs', 'rl', 'sgd', 'rts', 'asq'].includes(task.type), working = !!(recording || busy);
  const previous = scoreOf(takes.slice(index + 1).find(t => scoreOf(t) !== null)), now = scoreOf(take);
  const usage = state.engine === 'astra' ? null : monthUsage(), unfinished = take?.checkpoint && !busy;
  const prompt = task.image ? `<img src="${escapeHtml(task.image)}" alt="${escapeHtml(task.title)}">` : `<p lang="en" class="prompt">${escapeHtml(task.prompt)}</p>`;
  $('practice').innerHTML = `
    <h2>${escapeHtml(task.title)} <small>${escapeHtml(type.label)} · 最长 ${type.maxSeconds} 秒</small></h2>
    ${heard ? `<details class="detail"><summary>看原文（考试时只能听）</summary><div class="detail-body">${prompt}</div></details>` : prompt}
    <div class="recorder">
      <button type="button" class="primary" data-do="${recording ? 'stop' : 'record'}" ${busy ? 'disabled' : ''}>${recording ? '停止录音' : '开始录音'}</button>
      ${recording ? '<output id="timer">0 秒</output>' : ''}
      ${state.mock && task.sampleAnswer && !recording ? `<button type="button" data-do="sample" ${busy ? 'disabled' : ''}>用示例录音试流程</button>` : ''}
      <label class="auto"><input type="checkbox" data-do="auto" ${autoScore() ? 'checked' : ''}> 录完自动评分</label>
      ${usage ? `<span class="usage">本月识别 ${Math.round(usage.usedSeconds / 60)} / ${Math.round(usage.limitSeconds / 60)} 分钟</span>` : ''}
    </div>
    <p class="status" role="status" id="status">${escapeHtml(state.status)}</p>
    ${takes.length ? `<ul class="takes" aria-label="本题录音">${takes.map((t, i) => {
      const score = scoreOf(t), before = scoreOf(takes.slice(i + 1).find(x => scoreOf(x) !== null)), diff = score !== null && before !== null ? score - before : null;
      return `<li><button type="button" data-take="${t.id}" aria-current="${t === take}"><time>${new Date(t.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
        <span>${Math.round(t.seconds)} 秒</span><strong>${score ?? '未评'}</strong>${diff ? `<span class="change" data-direction="${diff > 0 ? 'up' : 'down'}">${diff > 0 ? '+' : ''}${diff}</span>` : '<span></span>'}</button></li>`;
    }).join('')}</ul>` : ''}
    ${take ? `<div class="actions">
      <button type="button" data-do="play">回听</button>
      ${unfinished ? `<button type="button" class="primary" data-do="resume" ${working ? 'disabled' : ''}>恢复本轮评测</button>` : ''}
      <button type="button" data-do="score" ${working ? 'disabled' : ''}>${take.result ? '重新评测' : 'AI 评测这段录音'}</button>
      <button type="button" class="quiet" data-do="delete" ${working ? 'disabled' : ''}>删除录音</button></div>` : ''}
    ${take?.result ? renderResult(take.result, { change: now !== null && previous !== null ? now - previous : null }) : ''}
    ${take?.result?.evidence?.status === 'scored' ? `<details class="detail" id="revise"><summary>听写有错？改好后只重评内容</summary><form class="detail-body revise">
      <label for="transcript">你实际说的</label><textarea id="transcript" lang="en" rows="4" maxlength="10000">${escapeHtml(take.result.content?.transcript || take.result.evidence.transcript)}</textarea>
      <label class="auto"><input type="checkbox" id="confirmed" required> 已经回听核对过</label><button type="submit" ${working ? 'disabled' : ''}>重评内容</button></form></details>` : ''}`;
}

function say(text) { state.status = text; const line = $('status'); if (line) line.textContent = text; }

// ---------- 录音 ----------

async function record() {
  const { task } = state, { maxSeconds } = TASK_TYPES[task.type];
  let stream;
  // 关掉浏览器的降噪和自动增益：它们会吞掉弱读和句尾，影响发音判断。
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch { say('没有拿到麦克风，请在浏览器地址栏旁边允许使用麦克风。'); return; }
  // 边录边识别只有 Azure 用得上；只用 Astra 时等录完再整段交过去。
  const live = autoScore() && !state.mock && state.engine !== 'astra' ? prepareLiveTake({ stream, maxSeconds }) : null;
  const recorder = new MediaRecorder(stream), parts = [], started = Date.now();
  recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
  recorder.onerror = () => live?.cancel();
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  recorder.start(250);
  live?.begin();
  state.recording = { finish: null };
  say('正在录音…');
  renderPractice();
  const ticking = setInterval(() => { const timer = $('timer'); if (timer) timer.textContent = `${Math.floor((Date.now() - started) / 1000)} / ${maxSeconds} 秒`; }, 250);
  const limit = setTimeout(() => state.recording?.finish(), maxSeconds * 1000 - 200); // 提前一点停，免得编码尾巴超出上限
  state.recording.finish = async () => {
    clearInterval(ticking); clearTimeout(limit);
    state.recording = null;
    const take = live?.stop(); // 必须先收尾这一路，再停录音和麦克风，不然会丢掉最后一小段
    recorder.stop();
    await stopped;
    if (take) await Promise.race([take, new Promise(resolve => setTimeout(resolve, 400))]);
    stream.getTracks().forEach(track => track.stop());
    await keep(task, new Blob(parts, { type: recorder.mimeType }), (Date.now() - started) / 1000, autoScore() ? take : null, autoScore());
  };
}

// 演示模式的假录音：同一道题、同一个编号，永远造出同一段。编号记在录音上，重新评测时才能再造一份一样的识别结果。
async function sampleLive(task, salt) {
  const { sampleLiveResult } = await import('./dev/sample-take.js'); // 只有演示模式才会加载
  return sampleLiveResult(task.sampleAnswer, { salt });
}

async function sample() {
  const { task } = state, sampleSalt = 1 + Math.floor(Math.random() * 30000), live = await sampleLive(task, sampleSalt);
  await keep(task, wavFile(live.pcm), live.audio.duration, live, true, { sampleSalt });
}

async function keep(task, blob, seconds, live, score, extra = {}) {
  const take = { id: crypto.randomUUID(), task: keyOf(task), createdAt: new Date().toISOString(), seconds, blob, result: null, checkpoint: null, ...extra };
  state.takes.unshift(take);
  state.takeId = take.id;
  say('录音已保存在这台设备上。');
  try { await saveTake(take); } catch (error) { say(error.message); }
  render();
  if (score) await scoreTake(take, live);
}

// ---------- 评分 ----------

async function scoreTake(take, live = null) {
  // 演示模式没有真的识别服务，麦克风录的声音没人听得懂；示例录音能照原样再造一份识别结果，所以可以反复评。
  if (state.mock && !take.sampleSalt) { say('演示模式只能评“用示例录音试流程”录的那些；麦克风录的已经保存，可以回听。'); return; }
  const again = state.mock && !live ? sampleLive(state.tasks.find(task => keyOf(task) === take.task), take.sampleSalt) : live;
  await evaluate(take, options => runScoring({ ...options, engine: state.engine, live: again, getBlob: async () => take.blob }));
}

async function evaluate(take, run) {
  if (state.busy) return;
  const [type, ...rest] = take.task.split(':');
  state.busy = take.id;
  const save = () => saveTake(take).catch(error => say(error.message));
  render();
  try {
    const result = await run({
      taskType: type, questionId: rest.join(':'), onStage: say, isCurrent: () => state.busy === take.id,
      onCheckpoint: checkpoint => { take.checkpoint = checkpoint; save(); },
      // 重评没评完时，不要用半截结果盖掉上一次完整的成绩。
      onResult: value => { if (value.status !== 'complete' && take.result?.status === 'complete') return; take.result = value; save(); render(); },
    });
    const line = outcome(result);
    if (line) say(line); // 没有新结论时留着流程自己写的那句，比如“内容还在评，过一会儿再点恢复”
  } catch (error) {
    say(error.message);
  } finally {
    state.busy = null;
    render();
  }
}

// ---------- 点击 ----------

async function play(from = 0, to = Infinity) {
  const take = currentTake(), player = $('player');
  if (!take?.blob?.size) { say('这台设备上没有这段录音。'); return; }
  if (player.dataset.take !== take.id) {
    if (player.src) URL.revokeObjectURL(player.src);
    player.src = URL.createObjectURL(take.blob);
    player.dataset.take = take.id;
  }
  player.ontimeupdate = () => { if (player.currentTime >= to + 0.15) player.pause(); };
  player.currentTime = Math.max(0, from - 0.12);
  await player.play().catch(() => say('没有播放成功，请再点一次。'));
}

const actions = {
  record, sample, play: () => play(),
  stop: () => state.recording?.finish?.(),
  score: () => scoreTake(currentTake()),
  resume: () => { const take = currentTake(); evaluate(take, options => resumeScoring({ ...options, checkpoint: take.checkpoint })); },
  delete: async () => {
    const take = currentTake();
    if (!confirm('删除这段录音和它的成绩？删除后找不回来。')) return;
    await deleteTake(take.id);
    state.takes = state.takes.filter(t => t !== take);
    state.takeId = null;
    render();
  },
};

$('tasks').addEventListener('click', event => {
  const button = event.target.closest('[data-task]');
  if (!button || state.recording) return;
  state.task = state.tasks.find(task => keyOf(task) === button.dataset.task);
  state.takeId = null;
  if (!state.busy) state.status = '';
  render();
});
$('practice').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.from !== undefined) play(Number(button.dataset.from), Number(button.dataset.to));
  else if (button.dataset.take) { state.takeId = button.dataset.take; renderPractice(); }
  else actions[button.dataset.do]?.();
});
$('practice').addEventListener('change', event => { if (event.target.dataset.do === 'auto') try { localStorage.setItem(AUTO, event.target.checked ? 'on' : 'off'); } catch { /* 无痕模式 */ } });
$('practice').addEventListener('submit', event => {
  event.preventDefault();
  const take = currentTake(), transcript = $('transcript').value;
  evaluate(take, options => rescoreContent({ ...options, previous: take.result, transcript }));
});

start();
