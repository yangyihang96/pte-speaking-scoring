// 录音条。录音时照本题最长秒数一格格往右长，看得出还剩多少时间；录完换成整段波形，点哪里就从哪里听，红线是停顿、重复和读得差的词。
// 波形只是画给人看的，和评分用的那一路声音没有关系：这里出任何错都不影响录音和评分。
const BINS = 150, MIDDLE = 50; // 条数：大屏上一条约 3 像素宽，手机上 2 像素，都看得清是一条一条的

// 声音大小差别很大，开方以后轻声也看得见。
const height = (level, loudest) => Math.min(1, Math.sqrt(level / loudest)) * 44;
const drawPath = (levels, loudest, upTo = levels.length) => {
  let d = '';
  for (let i = 0; i < upTo; i++) { const h = Math.max(0.6, height(levels[i], loudest)); d += `M${i + 0.5} ${(MIDDLE - h).toFixed(1)}V${(MIDDLE + h).toFixed(1)}`; }
  return d;
};

const cache = new Map(); // 录音编号 → { levels, seconds }，切来切去不用反复解码
async function levelsOf(take) {
  if (cache.has(take.id)) return cache.get(take.id);
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await take.blob.arrayBuffer()), samples = audio.getChannelData(0), size = samples.length / BINS;
    const levels = Float32Array.from({ length: BINS }, (_, i) => { let top = 0; for (let k = Math.floor(i * size); k < (i + 1) * size; k++) top = Math.max(top, Math.abs(samples[k] || 0)); return top; });
    const shape = { levels, seconds: audio.duration };
    cache.set(take.id, shape);
    return shape;
  } finally { context.close(); }
}

export function createStrip(root, { onToggle, onSeek, onSpot }) {
  root.innerHTML = `<button type="button" class="play" aria-label="回听"></button>
    <div class="track"><svg class="wave" viewBox="0 0 ${BINS} 100" preserveAspectRatio="none" aria-hidden="true"><path class="rest"/><path class="done"/></svg>
      <input type="range" min="0" step="0.1" value="0" aria-label="从哪里开始听"><div class="spots"></div><svg class="ruler" aria-hidden="true"></svg></div>`;
  const $ = selector => root.querySelector(selector), rest = $('.rest'), done = $('.done'), seek = $('input'), spots = $('.spots'), button = $('.play');
  let shape = null, wanted = null, length = 0;

  // 尺子：一秒一格，长录音五秒一格；数字之间至少隔 54 像素，手机上就写得稀一点。
  function rule(seconds) {
    const room = $('.track').clientWidth / seconds, small = seconds <= 70 ? 1 : 5, big = [1, 2, 5, 10, 20, 30].find(step => step * room >= 54 && step % small === 0) || 60;
    let marks = '';
    length = seconds;
    for (let s = 0; s <= seconds; s += small) {
      const x = (s / seconds) * 100, labelled = s % big === 0;
      marks += `<line x1="${x}%" x2="${x}%" y1="0" y2="${labelled ? 8 : 4}"/>`;
      if (labelled) marks += `<text x="${x}%" y="22" text-anchor="${s === 0 ? 'start' : x > 96 ? 'end' : 'middle'}">${s}${s === 0 ? ' 秒' : ''}</text>`;
    }
    $('.ruler').innerHTML = marks;
    seek.max = seconds;
  }

  function reset(mode, seconds) {
    root.dataset.mode = mode;
    shape = null;
    rest.setAttribute('d', mode === 'take' ? '' : drawPath(new Float32Array(BINS), 1)); // 还没有声音的地方是一条点线
    done.setAttribute('d', '');
    spots.replaceChildren();
    button.disabled = seek.disabled = mode !== 'take';
    button.classList.remove('playing');
    root.classList.remove('started');
    seek.value = 0;
    rule(seconds);
  }

  new ResizeObserver(() => { if (length) rule(length); }).observe($('.track'));
  button.addEventListener('click', onToggle);
  seek.addEventListener('input', () => onSeek(Number(seek.value)));
  spots.addEventListener('click', event => { const spot = event.target.closest('.spot'); if (spot) onSpot(spot); });

  return {
    blank(seconds) { wanted = null; reset('blank', seconds); },

    // 录音时的样子。返回“停”。
    live(stream, seconds) {
      wanted = null;
      reset('live', seconds);
      let context, ticking;
      try {
        context = new AudioContext();
        const meter = context.createAnalyser(), samples = new Float32Array(meter.fftSize), levels = new Float32Array(BINS), started = performance.now();
        context.createMediaStreamSource(stream).connect(meter);
        ticking = setInterval(() => {
          const at = Math.min(BINS - 1, Math.floor((performance.now() - started) / 1000 / seconds * BINS));
          meter.getFloatTimeDomainData(samples);
          levels[at] = Math.max(levels[at], ...samples.map(Math.abs));
          done.setAttribute('d', drawPath(levels, 0.4, at + 1));
        }, 50);
      } catch (error) { console.warn('录音照常进行，只是画不出波形：', error); }
      return () => { clearInterval(ticking); context?.close(); };
    },

    // 一段录好的录音。marks：[{ from, to, kind, tip }]
    async show(take, marks = []) {
      wanted = take.id;
      reset('take', Math.max(1, take.seconds));
      const found = await levelsOf(take).catch(() => null);
      if (wanted !== take.id || !found) return; // 解码时已经换了一段，或者浏览器解不开（照样能播放）
      shape = found;
      rule(shape.seconds);
      rest.setAttribute('d', drawPath(shape.levels, Math.max(0.02, ...shape.levels)));
      spots.replaceChildren(...marks.map(({ from, to, kind, tip }) => {
        const spot = document.createElement('button');
        Object.assign(spot, { type: 'button', className: 'spot' });
        Object.assign(spot.dataset, { kind, tip, from, to });
        spot.setAttribute('aria-label', tip.split('\n').join('，'));
        spot.style.left = `${(from / shape.seconds) * 100}%`;
        spot.style.width = `${((to - from) / shape.seconds) * 100}%`;
        return spot;
      }));
    },

    playhead(seconds, playing) {
      button.classList.toggle('playing', playing);
      root.classList.toggle('started', playing || seconds > 0);
      button.setAttribute('aria-label', playing ? '停下' : '回听');
      seek.value = seconds;
      seek.setAttribute('aria-valuetext', `${seconds.toFixed(1)} 秒`);
      if (shape) done.setAttribute('d', drawPath(shape.levels, Math.max(0.02, ...shape.levels), Math.round((seconds / shape.seconds) * BINS)));
    },
  };
}
