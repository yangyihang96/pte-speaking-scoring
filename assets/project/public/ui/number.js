// 分数滚动（NumberFlow）。库没装好就直接显示数字；系统开了“减少动态效果”时它自己不滚。
let loading = null;
const load = () => (loading ??= import('../vendor/number-flow.js').then(() => true, () => false));

// box 里每个 [data-roll="名字"] 从 before[名字]（没有就从 0）滚到它写着的数。
export async function rollNumbers(box, before) {
  const spots = [...box.querySelectorAll('[data-roll]')].map(spot => ({ spot, to: Number(spot.textContent), from: before[spot.dataset.roll] ?? 0 })).filter(({ from, to }) => from !== to);
  if (!spots.length || !await load()) return;
  for (const { spot, from, to } of spots) {
    if (!spot.isConnected) continue; // 加载库的工夫已经换了画面
    const flow = document.createElement('number-flow');
    spot.replaceChildren(flow);
    flow.update(from);
    requestAnimationFrame(() => requestAnimationFrame(() => flow.update(to)));
  }
}

export const numbersIn = box => Object.fromEntries([...box.querySelectorAll('[data-roll]')].map(spot => [spot.dataset.roll, spot.querySelector('number-flow')?.value ?? Number(spot.textContent)]));
