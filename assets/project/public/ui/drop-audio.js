// 把录好的音频拖进来，或者点按钮选一个。做法照 React Dropzone（它只有 React 版）：收之前先查类型、大小、时长，不收就说清楚为什么；
// 拖到页面别的地方松手也不会让浏览器打开那个文件，正在做的事不会丢。
const TYPES = /\.(?:m4a|mp3|wav|webm|ogg|opus|aac|flac|mp4)$/i, MAX_BYTES = 12000000; // 和 scoring-client.js 送评前的上限一致

async function secondsOf(file) {
  const context = new AudioContext();
  try { return (await context.decodeAudioData(await file.arrayBuffer())).duration; } finally { context.close(); }
}

// 返回 { file, seconds } 或 { problem }。
export async function checkAudio(file, maxSeconds) {
  const refuse = why => ({ problem: `没有收下“${file.name}”：${why}` });
  if (!/^(?:audio|video)\//.test(file.type) && !TYPES.test(file.name)) return refuse('它不是音频。');
  if (file.size > MAX_BYTES) return refuse(`文件有 ${(file.size / 1000000).toFixed(1)} MB，最多 12 MB。`);
  const seconds = await secondsOf(file).catch(() => 0);
  if (!seconds) return refuse('读不出里面的声音，换成 m4a、mp3 或 wav 再试。');
  if (seconds < 1 || seconds > maxSeconds) return refuse(`录音长 ${seconds.toFixed(1)} 秒，这道题收 1–${maxSeconds} 秒。`);
  return { file, seconds };
}

export function acceptDrops(zone, { ready, onFile }) {
  let depth = 0; // 拖过里面的小元素会反复进出，数着层数才知道是不是真的离开了
  const carriesFile = event => [...(event.dataTransfer?.types || [])].includes('Files'), leave = () => { depth = 0; delete zone.dataset.dropping; };
  zone.addEventListener('dragenter', event => { if (carriesFile(event) && ready()) { depth++; zone.dataset.dropping = ''; } });
  zone.addEventListener('dragleave', event => { if (carriesFile(event) && --depth <= 0) leave(); });
  zone.addEventListener('drop', event => {
    const { files } = event.dataTransfer, waiting = 'dropping' in zone.dataset;
    leave();
    if (waiting && files.length) onFile(files[0], files.length);
  });
  for (const type of ['dragover', 'drop']) document.addEventListener(type, event => { if (carriesFile(event)) { event.preventDefault(); if (type === 'dragover') event.dataTransfer.dropEffect = zone.contains(event.target) && ready() ? 'copy' : 'none'; } });
}
