// 换题面板。做法照 cmdk（它只有 React 版）：打开就能打字，边打边筛；上下键选、回车去、Esc 关；第一条自动选中。手机上它代替左边的题目列表。
import { escapeHtml } from '../client/result-view.js';

// 整段包含最好，越靠前越好；其次是每个字按顺序都出现，比如打“顶园”也找得到“屋顶花园”。0 表示不符合。
function score(text, query) {
  if (!query) return 1;
  const at = text.indexOf(query);
  if (at >= 0) return 100 - Math.min(50, at);
  let from = 0;
  for (const letter of query) { if (letter === ' ') continue; from = text.indexOf(letter, from) + 1; if (!from) return 0; }
  return 10;
}

// items()：[{ key, code, group, title, best, current }]，每次打开都重新要一份。
export function createFinder({ items, onPick }) {
  const dialog = Object.assign(document.createElement('dialog'), { className: 'finder' });
  dialog.setAttribute('aria-label', '换题');
  dialog.innerHTML = `<input type="text" role="combobox" aria-expanded="true" aria-controls="finder-list" aria-autocomplete="list" aria-label="找题" placeholder="题目名或题型，比如“花园”“RA”“看图”" autocomplete="off" spellcheck="false">
    <ul id="finder-list" role="listbox" aria-label="题目"></ul>`;
  document.body.append(dialog);
  const input = dialog.querySelector('input'), list = dialog.querySelector('ul');
  let all = [], shown = [], active = 0;

  function select(i, scroll = true) {
    active = shown.length ? (i + shown.length) % shown.length : 0;
    for (const option of list.querySelectorAll('[role=option]')) option.setAttribute('aria-selected', String(option.id === `finder-${active}`));
    const option = document.getElementById(`finder-${active}`);
    if (option) input.setAttribute('aria-activedescendant', option.id); else input.removeAttribute('aria-activedescendant');
    if (scroll) option?.scrollIntoView({ block: 'nearest' });
  }

  function draw() {
    const query = input.value.trim().toLowerCase();
    shown = all.map(item => ({ ...item, rank: Math.max(score(item.title.toLowerCase(), query), score(`${item.code} ${item.group}`.toLowerCase(), query)) })).filter(item => item.rank);
    if (query) shown.sort((a, b) => b.rank - a.rank); // 打了字按相关程度排，没打字就是原来的顺序
    list.innerHTML = shown.map((item, i) => `<li role="option" id="finder-${i}" data-i="${i}"><span class="code">${escapeHtml(item.code)}</span><span class="title">${escapeHtml(item.title)}<small>${escapeHtml(item.group)}${item.current ? '，正在做' : ''}</small></span>${item.best === null ? '' : `<span class="best">最高 ${item.best}</span>`}</li>`).join('')
      || `<li role="presentation" class="none">没有叫“${escapeHtml(input.value.trim())}”的题。</li>`;
    const current = shown.findIndex(item => item.current);
    select(query || current < 0 ? 0 : current);
  }

  const pick = i => { const item = shown[i]; if (!item) return; dialog.close(); onPick(item.key); };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', event => {
    if (event.isComposing) return; // 正在用拼音选字，方向键和回车是给输入法的
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move) { event.preventDefault(); select(active + move); } else if (event.key === 'Enter') { event.preventDefault(); pick(active); }
  });
  list.addEventListener('pointermove', event => { const option = event.target.closest('[data-i]'); if (option && Number(option.dataset.i) !== active) select(Number(option.dataset.i), false); });
  list.addEventListener('click', event => { const option = event.target.closest('[data-i]'); if (option) pick(Number(option.dataset.i)); });
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); }); // 点面板外面

  const open = () => { all = items(); if (dialog.open || !all.length) return; input.value = ''; draw(); dialog.showModal(); input.focus(); };
  document.addEventListener('keydown', event => {
    const typing = /^(?:INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) && document.activeElement.type !== 'range' && document.activeElement.type !== 'checkbox';
    if ((event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey)) {
      event.preventDefault();
      if (dialog.open) dialog.close(); else open();
    }
  });
  return { open };
}
