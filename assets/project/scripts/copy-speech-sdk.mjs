// 把 Azure 语音 SDK 的浏览器版复制到 public/vendor/。放在自己站上，是因为内容安全策略只允许同源脚本，也免得 CDN 换版本。
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const at = path => fileURLToPath(new URL('../' + path, import.meta.url));
const from = at('node_modules/microsoft-cognitiveservices-speech-sdk/distrib/browser/microsoft.cognitiveservices.speech.sdk.bundle-min.js'), to = at('public/vendor/speech-sdk.js');
await mkdir(at('public/vendor'), { recursive: true });
await copyFile(from, to);
console.log(`已复制到 public/vendor/speech-sdk.js（${Math.round((await stat(to)).size / 1024)} KB）`);
