// 声音数据的小工具。全程只有一种格式：16 kHz、单声道、16 位整数（每秒 32000 字节）。
export const SAMPLE_RATE = 16000;
export const BYTES_PER_SECOND = SAMPLE_RATE * 2;

export function toPcm16(floats) {
  const out = new Int16Array(floats.length);
  for (let i = 0; i < floats.length; i++) {
    const v = Math.max(-1, Math.min(1, floats[i]));
    out[i] = Math.round(v * (v < 0 ? 32768 : 32767));
  }
  return out;
}

export const toFloats = pcm => Float32Array.from(new Int16Array(pcm), v => v / 32768);

// 麦克风不是 16 kHz 时逐段换算：按比例取窗口平均（顺带压掉大部分混叠），跨段的零头留到下一段。
export function resampler(fromRate) {
  const ratio = fromRate / SAMPLE_RATE;
  let carry = new Float32Array(0), position = 0;
  return chunk => {
    const data = new Float32Array(carry.length + chunk.length), out = [];
    data.set(carry);
    data.set(chunk, carry.length);
    while (position + ratio <= data.length) {
      const from = Math.floor(position), to = Math.max(from + 1, Math.floor(position + ratio));
      let sum = 0;
      for (let i = from; i < to; i++) sum += data[i];
      out.push(sum / (to - from));
      position += ratio;
    }
    const used = Math.floor(position);
    carry = data.slice(used);
    position -= used;
    return Float32Array.from(out);
  };
}

export async function sha256Hex(buffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), b => b.toString(16).padStart(2, '0')).join('');
}

export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

// 加上 44 字节的 WAV 头：整段识别时喂给 SDK，也能直接拿来播放。
export function wavFile(pcm) {
  const header = new DataView(new ArrayBuffer(44)), tag = (at, text) => { for (let i = 0; i < text.length; i++) header.setUint8(at + i, text.charCodeAt(i)); };
  tag(0, 'RIFF'); header.setUint32(4, 36 + pcm.byteLength, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, SAMPLE_RATE, true); header.setUint32(28, BYTES_PER_SECOND, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true);
  tag(36, 'data'); header.setUint32(40, pcm.byteLength, true);
  return new File([header, pcm], 'recording.wav', { type: 'audio/wav' });
}
