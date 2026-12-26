// 点一个记号弹出的小条：写这个词哪里不对、多少分、在第几秒。
// 开关用浏览器自带的 popover（点别处、按 Esc 就关），位置交给 Floating UI：贴着记号，放不下就翻到另一边，不出屏幕，页面滚动时跟着走。
let loading = null;
const load = () => (loading ??= import('../vendor/floating-ui.js').catch(() => null));

const box = document.createElement('div'), arrowBox = document.createElement('i'), text = document.createElement('div');
box.className = 'tip';
box.popover = 'auto';
text.setAttribute('aria-live', 'polite');
box.append(text, arrowBox);
let current = null, unfollow = () => {}; // 现在说的是哪个记号；停止跟着它走
const release = () => { unfollow(); unfollow = () => {}; current = null; };
box.addEventListener('toggle', event => { if (event.newState === 'closed') release(); });

export async function showTip(anchor, lines = anchor.dataset.tip) {
  if (!lines || !box.togglePopover) return; // 太旧的浏览器没有 popover：不弹小条，点着听不受影响
  if (!box.isConnected) document.body.append(box);
  const [title, ...rest] = lines.split('\n');
  text.replaceChildren(...[title, ...rest].map((line, i) => Object.assign(document.createElement(i ? 'p' : 'b'), { textContent: line })));
  // 英文词用衬线体，中文标题（停顿、有依据）用正文字体。
  text.firstChild.lang = /^[\x20-\x7e‘’]+$/.test(title) ? 'en' : 'zh-CN';
  release();
  current = anchor;
  box.togglePopover(true);
  const ui = await load();
  if (current !== anchor) return;
  if (!ui) { const at = anchor.getBoundingClientRect(); Object.assign(box.style, { left: `${Math.max(8, at.left)}px`, top: `${at.bottom + 8}px` }); return; }
  const place = async () => {
    const { x, y, placement, middlewareData } = await ui.computePosition(anchor, box, { strategy: 'fixed', placement: anchor.matches('.spot') ? 'bottom' : 'top', middleware: [ui.offset(12), ui.flip({ padding: 8 }), ui.shift({ padding: 8 }), ui.arrow({ element: arrowBox, padding: 8 })] });
    Object.assign(box.style, { left: `${x}px`, top: `${y}px` });
    box.dataset.side = placement;
    arrowBox.style.left = `${middlewareData.arrow?.x ?? 0}px`;
  };
  unfollow = ui.autoUpdate(anchor, box, place);
}

export const hideTip = () => { if (current) box.hidePopover(); };
