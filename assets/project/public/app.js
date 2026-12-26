// 演示页面：选题 → 录音 → 自动评分 → 回听、改听写、恢复中断的评测。照着改成自己的页面即可。
// 这里只管“什么时候做什么”。画批改那一栏在 client/result-view.js，录音条、气泡、便签、换题面板、拖文件各在 ui/ 里一个文件。
import { TASK_TYPES, scoreTotal, soundBands } from './shared/policy.js';
import { monthUsage } from './client/api.js';
import { prepareLiveTake } from './client/live-take.js';
import { escapeHtml, outcome, renderResult, scoreTable } from './client/result-view.js';
import { rescoreContent, resumeScoring, runScoring } from './client/scoring-client.js';
import { allTakes, deleteTake, saveTake } from './client/take-store.js';
import { wavFile } from './client/pcm.js';
import { acceptDrops, checkAudio } from './ui/drop-audio.js';
import { createFinder } from './ui/find-task.js';
import { numbersIn, rollNumbers } from './ui/number.js';
import { createStrip } from './ui/strip.js';
import { hideTip, showTip } from './ui/tip.js';
import { toast } from './ui/toast.js';

const $ = id => document.getElementById(id), AUTO = 'speaking-auto-score', player = $('player');
// 题型的缩写和中文叫法。
const NAMES = { di: ['DI', '看图描述'], ra: ['RA', '朗读'], rs: ['RS', '跟读句子'], rl: ['RL', '复述讲座'], sgd: ['SGD', '总结讨论'], rts: ['RTS', '情景应答'], asq: ['ASQ', '简短回答'], numbers: ['数字', '数字专项'] };
const HEARD = ['rs', 'rl', 'sgd', 'rts', 'asq']; // 考试时只能听、看不到原文的题型
const state = { tasks: [], mock: false, engine: 'standard', takes: [], task: null, takeId: null, recording: null, busy: null, status: { text: '', task: null } };
const keyOf = task => `${task.type}:${task.id}`;
const taskOf = key => state.tasks.find(task => keyOf(task) === key);
const takesOf = task => state.takes.filter(take => take.task === keyOf(task));
const scoreOf = take => (take?.result ? scoreTotal(take.result).score : null);
const bestOf = task => { const scores = takesOf(task).map(scoreOf).filter(score => score !== null); return scores.length ? Math.max(...scores) : null; };
const currentTake = () => takesOf(state.task).find(take => take.id === state.takeId) || takesOf(state.task)[0] || null;
const autoScore = () => { try { return localStorage.getItem(AUTO) !== 'off'; } catch { return true; } };

// ---------- 启动和登录 ----------

async function start() {
  const response = await fetch('/api/tasks');
  if (response.status === 401) { $('login').hidden = false; $('access-key').focus(); return; }
  const data = await response.json();
  if (!response.ok) { document.body.append(data.error || '题目没有读出来，请刷新重试。'); return; }
  Object.assign(state, data);
  try { state.takes = await allTakes(); } catch (error) { say(error.message); }
  [state.task] = state.tasks;
  $('login').hidden = true;
  $('app').hidden = false;
  $('mock-note').hidden = !state.mock;
  $('engine-note').hidden = state.engine !== 'astra';
  $('logout').hidden = state.mock;
  $('find').hidden = false;
  $('find').querySelector('kbd').textContent = /Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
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

// 内容真的变了才重画：不然评分每进一步，都会合上展开的说明、打断滚到一半的分数。重画后焦点还给同一个按钮，没有了就给同一个位置上的（“开始录音”变成“停止录音”）。
const drawn = new Map();
function put(id, html) {
  if (drawn.get(id) === html) return false;
  const box = $(id), focused = box.contains(document.activeElement) ? document.activeElement : null, all = () => [...box.querySelectorAll('button, [tabindex], summary, input')];
  const [name, value] = Object.entries(focused?.dataset || {})[0] || [], at = focused ? all().indexOf(focused) : -1;
  drawn.set(id, html);
  box.innerHTML = html;
  if (at >= 0) (name && box.querySelector(`[data-${name}="${CSS.escape(value)}"]`) || all()[at])?.focus({ preventScroll: true });
  return true;
}

function render() {
  const { task } = state, type = TASK_TYPES[task.type], [code, name] = NAMES[task.type], at = state.tasks.indexOf(task);
  put('tasks', state.tasks.map(t => {
    const best = bestOf(t);
    return `<li><button type="button" data-task="${escapeHtml(keyOf(t))}" aria-current="${t === task}"><span class="code">${NAMES[t.type][0]}</span><span class="title">${escapeHtml(t.title).replace(/（[^（）]+）$/, '<wbr><span class="aside">$&</span>')}</span>${best === null ? '' : `<span class="best">最高 ${best}</span>`}</button></li>`;
  }).join(''));
  put('heading', `<h2>${escapeHtml(task.title)}</h2><p><span>${name}${/[A-Z]/.test(code) ? `（${code}）` : ''}</span><span>限时 ${type.maxSeconds} 秒</span><span>满分 90 分</span></p>`);
  const prompt = task.image ? `<img src="${escapeHtml(task.image)}" alt="${escapeHtml(task.title)}">` : `<p lang="en" class="prompt">${escapeHtml(task.prompt)}</p>`;
  put('question', `<h3>一、题目</h3>${HEARD.includes(task.type) ? `<details class="fold"><summary>看原文（考试时只能听）</summary><div class="fold-body">${prompt}</div></details>` : prompt}`);
  const turn = (step, label) => { const other = state.tasks[at + step]; return `<button type="button" class="link" ${other ? `data-task="${escapeHtml(keyOf(other))}"` : 'disabled'}>${label}</button>`; };
  put('pager', `${turn(-1, '上一题')}<span>第 ${at + 1} 题，共 ${state.tasks.length} 题</span>${turn(1, '下一题')}`);
  renderMarking();
  renderAnswer(); // 录音条上的气泡要用批改那一栏写好的说明，所以排在后面
}

function renderAnswer() {
  const { task, recording, busy } = state, takes = takesOf(task), take = currentTake(), working = recording || busy ? 'disabled' : '';
  const usage = state.engine === 'astra' ? null : monthUsage();
  put('controls', `<button type="button" class="primary" data-do="${recording ? 'stop' : 'record'}" ${busy ? 'disabled' : ''}>${recording ? '停止录音' : '开始录音'}</button>
    ${recording ? `<output id="timer">0 / ${TASK_TYPES[task.type].maxSeconds} 秒</output>` : `
    ${state.mock && task.sampleAnswer ? `<button type="button" data-do="sample" ${working}>用示例录音试流程</button>` : ''}
    <button type="button" data-do="file" ${working}>选录音文件</button>`}
    <label class="fill"><input type="checkbox" data-do="auto" ${autoScore() ? 'checked' : ''}>录完自动评分</label>
    ${usage ? `<span class="usage">本月识别 ${Math.round(usage.usedSeconds / 60)} / ${Math.round(usage.limitSeconds / 60)} 分钟</span>` : ''}`);
  renderStatus();
  put('takes', !takes.length ? '' : `<h4>本题录音</h4><ul class="takes">${takes.map((t, i) => {
    const score = scoreOf(t), before = scoreOf(takes.slice(i + 1).find(x => scoreOf(x) !== null)), change = score !== null && before !== null ? score - before : 0;
    return `<li><button type="button" data-take="${t.id}" aria-current="${t === take}"><time>${new Date(t.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time>
      <span>${Math.round(t.seconds)} 秒</span>${change ? `<span class="change" data-direction="${change > 0 ? 'up' : 'down'}">${change > 0 ? '+' : '−'}${Math.abs(change)}</span>` : '<span></span>'}${score === null ? '<span class="unrated">未评</span>' : `<b>${score}</b>`}</button></li>`;
  }).join('')}</ul>
    <div class="actions">${take.checkpoint && !busy ? `<button type="button" class="primary" data-do="resume" ${working}>恢复本轮评测</button>` : ''}
      <button type="button" data-do="score" ${working}>${take.result ? '重新评测' : 'AI 评测这段录音'}</button>
      <button type="button" class="link" data-do="delete" ${working}>删除录音</button></div>`);
  renderStrip();
}

let onStrip = '';
const strip = createStrip($('strip'), {
  onToggle: () => (player.paused ? play() : player.pause()),
  onSeek: seconds => play(seconds),
  onSpot: spot => { play(Number(spot.dataset.from) - (spot.dataset.kind === 'pause' ? 0.7 : 0), Number(spot.dataset.to) + (spot.dataset.kind === 'pause' ? 0.7 : 0)); showTip(spot); },
});
function renderStrip() {
  if (state.recording) return;
  // 读得差的词，气泡和点原话里那个词一样，有分数和每个音；停顿、重复用自带的一句说明。
  const tip = s => (s.kind === 'pronunciation' && spoken.find(w => Math.abs(w.from - s.start) < 0.05)?.element.dataset.tip) || `${s.summary}\n${s.start.toFixed(1)}–${s.end.toFixed(1)} 秒`;
  const take = currentTake(), marks = (soundBands(take?.result)?.replay || []).map(s => ({ from: s.start, to: s.end, kind: s.kind, tip: tip(s) }));
  const wanted = JSON.stringify([keyOf(state.task), take?.id, marks]);
  if (wanted === onStrip) return;
  onStrip = wanted;
  if (player.dataset.take && player.dataset.take !== take?.id) unload();
  if (take) strip.show(take, marks); else strip.blank(TASK_TYPES[state.task.type].maxSeconds);
}

let markingOf = null, spoken = [];
function renderMarking() {
  const { task, busy, recording } = state, takes = takesOf(task), take = currentTake(), result = take?.result, box = $('marking');
  const previous = scoreOf(takes.slice(takes.indexOf(take) + 1).find(t => scoreOf(t) !== null)), now = scoreOf(take);
  const before = markingOf === task ? numbersIn(box) : null; // 同一道题换一段录音、重评，分数从原来的数滚过去；换题就直接显示
  markingOf = task;
  const empty = take ? '这段录音还没有评。' : '评完以后，得分填在这张表里；读得差的词、停顿和说错的地方，直接标在你说的话上，点一下就能听。';
  // “正在批改”和按钮能不能按不写进这段网页：它们一变就要整栏重画，刚开始滚的分数会被打断。
  box.toggleAttribute('data-busy', !!take && busy === take.id);
  const fresh = put('marking', `<h3>三、批改<small>正在批改…</small></h3>
    ${result ? renderResult(result, { change: now !== null && previous !== null ? now - previous : null }) : `${scoreTable(task.type)}<p class="note empty">${empty}</p>`}
    ${result?.evidence?.status === 'scored' ? `<details class="fold"><summary>听写有错？改好后只重评内容</summary><form class="fold-body revise">
      <label for="transcript">你实际说的</label><textarea id="transcript" lang="en" rows="5" maxlength="10000">${escapeHtml(result.content?.transcript || result.evidence.transcript)}</textarea>
      <label class="fill"><input type="checkbox" id="confirmed" required>已经回听核对过</label><button type="submit">重评内容</button></form></details>` : ''}`), revise = box.querySelector('.revise button');
  if (revise) revise.disabled = !!(recording || busy);
  if (!fresh) return;
  hideTip();
  spoken = [...box.querySelectorAll('.script .word[data-from]')].map(element => ({ element, from: Number(element.dataset.from), to: Number(element.dataset.to) }));
  if (before) rollNumbers(box, before);
}

// 状态行只有一条。别的题还在评时，写清楚说的是哪一道。
function say(text, task = state.task && keyOf(state.task)) { state.status = { text, task }; renderStatus(); }
function renderStatus() {
  const { text, task } = state.status, other = task && state.task && task !== keyOf(state.task) ? `“${taskOf(task)?.title}”：` : '';
  $('status').textContent = text ? other + text : '';
}

function go(key, takeId = null) {
  if (state.recording || asking) { toast('正在录音，先停下再换题。'); return; }
  if (document.activeElement?.closest('#marking, #takes')) document.activeElement.blur(); // 重画时焦点会还给同一个位置，换了题那里已经是别的词了
  state.task = taskOf(key);
  state.takeId = takeId;
  if (!state.busy) state.status = { text: '', task: null };
  render();
  $('heading').scrollIntoView({ block: 'nearest' });
}

// ---------- 录音 ----------

let asking = false; // 正在等浏览器问麦克风权限：这时再点一下不能录出两路来，也不能换题

async function record() {
  if (asking || state.recording) return;
  const { task } = state, { maxSeconds } = TASK_TYPES[task.type];
  let stream;
  player.pause();
  asking = true;
  // 关掉浏览器的降噪和自动增益：它们会吞掉弱读和句尾，影响发音判断。
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); }
  catch { say('没有拿到麦克风，请在浏览器地址栏旁边允许使用麦克风。'); return; }
  finally { asking = false; }
  // 边录边识别只有 Azure 用得上；只用 Astra 时等录完再整段交过去。
  const live = autoScore() && !state.mock && state.engine !== 'astra' ? prepareLiveTake({ stream, maxSeconds }) : null;
  const recorder = new MediaRecorder(stream), parts = [], started = Date.now();
  recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
  recorder.onerror = () => live?.cancel();
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  recorder.start(250);
  live?.begin();
  state.recording = { finish: null };
  const stopDrawing = strip.live(stream, maxSeconds);
  onStrip = 'live';
  say('正在录音…');
  render();
  const ticking = setInterval(() => { const timer = $('timer'); if (timer) timer.textContent = `${Math.floor((Date.now() - started) / 1000)} / ${maxSeconds} 秒`; }, 250);
  const limit = setTimeout(() => state.recording?.finish(), maxSeconds * 1000 - 200); // 提前一点停，免得编码尾巴超出上限
  state.recording.finish = async () => {
    clearInterval(ticking); clearTimeout(limit);
    state.recording = null;
    const take = live?.stop(); // 必须先收尾这一路，再停录音和麦克风，不然会丢掉最后一小段
    recorder.stop();
    stopDrawing();
    await stopped;
    if (take) await Promise.race([take, new Promise(resolve => setTimeout(resolve, 400))]);
    stream.getTracks().forEach(track => track.stop());
    await keep(task, new Blob(parts, { type: recorder.mimeType }), (Date.now() - started) / 1000, autoScore() ? take : null, autoScore());
  };
}

// 演示模式的假录音：同一道题、同一个编号，永远造出同一段。编号记在录音上，重新评测时才能再造一份一样的识别结果。
async function sampleLive(task, salt) {
  const { sampleFlaws, sampleLiveResult } = await import('./dev/sample-take.js'); // 只有演示模式才会加载
  return sampleLiveResult(task.sampleAnswer, { ...sampleFlaws(task.sampleAnswer), salt });
}

async function sample() {
  const { task } = state, sampleSalt = 1 + Math.floor(Math.random() * 30000), live = await sampleLive(task, sampleSalt);
  await keep(task, wavFile(live.pcm), live.audio.duration, live, true, { sampleSalt });
}

async function addFile(file, count = 1) {
  const { task } = state, checked = await checkAudio(file, TASK_TYPES[task.type].maxSeconds);
  if (checked.problem) { toast(checked.problem, { seconds: 10 }); return; }
  if (count > 1) toast(`一次收一个，这次收下的是“${file.name}”。`);
  await keep(task, new Blob([file], { type: file.type }), checked.seconds, null, autoScore());
}
acceptDrops($('app'), { ready: () => !state.recording && !state.busy, onFile: addFile });
$('file').addEventListener('change', event => { const [file] = event.target.files; event.target.value = ''; if (file) addFile(file); });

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
  if (state.mock && !take.sampleSalt) { say('演示模式只能评“用示例录音试流程”录的那些；这一段已经保存，可以回听。'); return; }
  const again = state.mock && !live ? sampleLive(taskOf(take.task), take.sampleSalt) : live;
  await evaluate(take, options => runScoring({ ...options, engine: state.engine, live: again, getBlob: async () => take.blob }));
}

async function evaluate(take, run) {
  if (state.busy) return;
  const [type, ...rest] = take.task.split(':'), tell = text => say(text, take.task);
  state.busy = take.id;
  const save = () => saveTake(take).catch(error => tell(error.message));
  render();
  try {
    const result = await run({
      taskType: type, questionId: rest.join(':'), onStage: tell, isCurrent: () => state.busy === take.id,
      onCheckpoint: checkpoint => { take.checkpoint = checkpoint; save(); },
      // 重评没评完时，不要用半截结果盖掉上一次完整的成绩。
      onResult: value => { if (value.status !== 'complete' && take.result?.status === 'complete') return; take.result = value; save(); render(); },
    });
    const line = outcome(result);
    if (line) tell(line); // 没有新结论时留着流程自己写的那句，比如“内容还在评，过一会儿再点恢复”
    if (line && keyOf(state.task) !== take.task) {
      // 评的时候已经去做别的题了：在角落说一声，点一下就回来看。
      const score = scoreOf(take);
      say('');
      toast(`“${taskOf(take.task).title}”评完了：${score === null ? '没有总分' : `${score} 分`}`, { action: '去看', onAction: () => go(take.task, take.id) });
    }
  } catch (error) {
    tell(error.message);
  } finally {
    state.busy = null;
    render();
  }
}

// ---------- 回听 ----------

let playFrom = 0, stopAt = Infinity, following = 0, lit = null;

function unload() {
  if (!player.dataset.take) return;
  player.pause();
  URL.revokeObjectURL(player.src);
  player.removeAttribute('src');
  delete player.dataset.take;
}

async function play(from = null, to = Infinity) {
  const take = currentTake();
  if (!take?.blob?.size) { say('这台设备上没有这段录音。'); return; }
  if (player.dataset.take !== take.id) {
    unload();
    player.src = URL.createObjectURL(take.blob);
    player.dataset.take = take.id;
  }
  [playFrom, stopAt] = [to === Infinity ? 0 : from, to];
  if (from !== null) player.currentTime = Math.max(0, from - (to === Infinity ? 0 : 0.12));
  await player.play().catch(error => { if (error.name !== 'AbortError') say('没有播放成功，请再点一次。'); }); // 还没响就被下一次点击打断不算失败
}

// 放到哪里，录音条和你说的那段话就走到哪里。
function follow() {
  cancelAnimationFrame(following);
  const at = player.currentTime, playing = !player.paused && !player.ended;
  if (playing && at >= stopAt + 0.15) { player.pause(); return; }
  strip.playhead(player.ended ? 0 : at, playing);
  // 只听一个词时前后各多放了一点，那一点里已经是旁边的词了，别亮错。
  const inside = Math.min(Math.max(at, playFrom), stopAt - 0.01), word = playing ? spoken.find(w => inside >= w.from && inside < w.to)?.element : null;
  if (word !== lit) { lit?.classList.remove('now'); word?.classList.add('now'); lit = word; }
  if (playing) following = requestAnimationFrame(follow);
}
for (const type of ['play', 'pause', 'ended', 'seeked']) player.addEventListener(type, follow);
player.addEventListener('timeupdate', () => { if (document.hidden) follow(); }); // 页面在后台时浏览器不跑动画，靠它按时停下

// ---------- 点击和键盘 ----------

const actions = {
  record, sample,
  stop: () => state.recording?.finish?.(),
  file: () => $('file').click(),
  score: () => scoreTake(currentTake()),
  resume: () => { const take = currentTake(); evaluate(take, options => resumeScoring({ ...options, checkpoint: take.checkpoint })); },
  delete: async () => {
    const take = currentTake();
    try { await deleteTake(take.id); } catch (error) { say(error.message); return; }
    state.takes = state.takes.filter(t => t !== take);
    state.takeId = null;
    say('');
    render();
    toast('录音和它的成绩已删除。', {
      action: '撤销',
      onAction: async () => {
        state.takes = [...state.takes, take].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        if (keyOf(state.task) === take.task) state.takeId = take.id;
        render();
        try { await saveTake(take); } catch (error) { say(error.message); }
      },
    });
  },
};

const finder = createFinder({
  items: () => state.tasks.map(task => ({ key: keyOf(task), code: NAMES[task.type][0], group: NAMES[task.type][1], title: task.title, best: bestOf(task), current: task === state.task })),
  onPick: key => go(key),
});
$('find').addEventListener('click', finder.open);

function press(target) {
  const element = target.closest('[data-task], [data-take], [data-do], [data-tip], [data-from]');
  if (!element || element.disabled || element.matches('.spot, input')) return false;
  const { task, take, from, to, tip } = element.dataset;
  if (task) go(task);
  else if (take) { state.takeId = take; render(); }
  else if (element.dataset.do) actions[element.dataset.do]?.();
  else { if (from !== undefined) play(Number(from), Number(to)); if (tip) showTip(element); }
  return true;
}
$('app').addEventListener('click', event => press(event.target));
$('app').addEventListener('keydown', event => {
  if (event.target.getAttribute('role') !== 'button') return; // 原话里的词不是真按钮，回车、空格和左右键要自己接
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); press(event.target); }
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (step) { const all = [...event.target.closest('.script')?.querySelectorAll('[role=button]') || []]; event.preventDefault(); all[all.indexOf(event.target) + step]?.focus(); }
});
$('controls').addEventListener('change', event => { if (event.target.dataset.do === 'auto') try { localStorage.setItem(AUTO, event.target.checked ? 'on' : 'off'); } catch { /* 无痕模式 */ } });
$('marking').addEventListener('submit', event => {
  event.preventDefault();
  const take = currentTake(), transcript = $('transcript').value;
  evaluate(take, options => rescoreContent({ ...options, previous: take.result, transcript }));
});

start();
