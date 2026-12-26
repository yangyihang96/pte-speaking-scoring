// 右下角的便签消息。做法照 Sonner（它只有 React 版）：最多叠三张，新的在最下面；鼠标移上去、键盘走到里面、切到别的标签页时都不倒计时；可以带一个按钮，比如“撤销”。
let list = null;

export function toast(message, { action = '', onAction = null, seconds = action ? 8 : 5 } = {}) {
  if (!list) {
    list = Object.assign(document.createElement('ol'), { className: 'toasts' });
    list.setAttribute('aria-live', 'polite');
    list.setAttribute('aria-label', '消息');
    document.body.append(list);
  }
  const note = document.createElement('li'), text = Object.assign(document.createElement('p'), { textContent: message }), close = Object.assign(document.createElement('button'), { type: 'button', className: 'close' });
  close.setAttribute('aria-label', '关掉这条消息');
  note.append(text);
  if (action) {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: action });
    button.addEventListener('click', () => { remove(); onAction(); });
    note.append(button);
  }
  note.append(close);
  list.append(note);
  while (list.children.length > 3) list.firstElementChild.remove();

  let left = seconds * 1000, last = performance.now();
  const ticking = setInterval(() => {
    const now = performance.now(), waiting = document.hidden || list.matches(':hover, :focus-within');
    if (!waiting) left -= now - last;
    last = now;
    if (left <= 0) remove();
  }, 200);
  function remove() {
    clearInterval(ticking);
    if (!note.isConnected || note.classList.contains('leaving')) return;
    note.classList.add('leaving');
    note.addEventListener('transitionend', () => note.remove(), { once: true });
    setTimeout(() => note.remove(), 400); // 关了动态效果时不会有 transitionend
  }
  close.addEventListener('click', remove);
  return remove;
}
