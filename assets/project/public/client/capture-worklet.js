// 跑在音频线程里：把麦克风声音混成单声道，约 0.1 秒交一段给页面，附上这段第一个采样的帧号，页面据此和录音文件对齐开头。
// 必须是同源的独立文件：内容安全策略只允许 'self' 的脚本，不能用 blob: 或 data: 现造。
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.parts = [];
    this.size = 0;
    this.startFrame = 0;
    this.port.onmessage = event => {
      if (event.data !== 'flush') return;
      this.send();
      this.port.postMessage({ type: 'flushed' });
    };
  }

  send() {
    if (!this.size) return;
    const samples = new Float32Array(this.size);
    let at = 0;
    for (const part of this.parts) { samples.set(part, at); at += part.length; }
    this.parts = [];
    this.size = 0;
    this.port.postMessage({ type: 'audio', samples, frame: this.startFrame }, [samples.buffer]);
  }

  process([channels]) {
    if (channels?.[0]?.length) {
      const mono = new Float32Array(channels[0].length);
      for (const channel of channels) for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / channels.length;
      if (!this.size) this.startFrame = currentFrame;
      this.parts.push(mono);
      this.size += mono.length;
      if (this.size >= sampleRate / 10) this.send();
    }
    return true;
  }
}
registerProcessor('speaking-capture', CaptureProcessor);
