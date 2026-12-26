// 把界面用的两个开源库打成单个文件，放到 public/vendor/：浏览器不认识 npm 的包名，内容安全策略也只许同源脚本。
// npm install 之后自动跑一次；换了库的版本再跑一次 npm run vendor。
// 没有这两个文件页面也能用：分数直接显示，不滚动；小条贴着标记下面弹出，不会自己避开屏幕边。
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const at = path => fileURLToPath(new URL('../' + path, import.meta.url));
const LIBRARIES = [
  { name: 'number-flow', license: 'LICENSE.md', file: 'number-flow.js', code: "export { default } from 'number-flow';" },
  { name: '@floating-ui/dom', license: 'LICENSE', file: 'floating-ui.js', code: "export { arrow, autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom';" },
];

const esbuild = await import('esbuild').catch(() => null);
if (!esbuild) {
  console.log('没有 esbuild（可能是用 --omit=dev 装的），跳过打包；页面照常能用。');
} else {
  for (const { name, license, file, code } of LIBRARIES) {
    const { version } = JSON.parse(await readFile(at(`node_modules/${name}/package.json`), 'utf8'));
    // MIT 要求每份拷贝都带着版权声明，所以把许可证原文放在文件开头。
    const banner = `/*! ${name} ${version}\n${(await readFile(at(`node_modules/${name}/${license}`), 'utf8')).trim()}\n*/`;
    const { metafile } = await esbuild.build({
      stdin: { contents: code, resolveDir: at('.') }, bundle: true, minify: true, format: 'esm', target: 'es2022', legalComments: 'none', metafile: true, banner: { js: banner }, outfile: at('public/vendor/' + file),
    });
    console.log(`${name} ${version} → public/vendor/${file}（${Math.round(Object.values(metafile.outputs)[0].bytes / 1024)} KB）`);
  }
  // number-flow 会在自己的影子节点里放一段 <style>。内容安全策略只放行这一段的哈希；版本一换，哈希就得跟着换。
  const { buildStyles } = await import('number-flow/csp'), css = buildStyles('number-flow').find(text => text.startsWith(':host') && text.includes('isolation'));
  const hash = `'sha256-${createHash('sha256').update(css).digest('base64')}'`;
  if (!(await readFile(at('public/_headers'), 'utf8')).includes(hash)) console.warn(`注意：number-flow 的样式变了，请把 public/_headers 里 style-src 后面的 'sha256-…' 换成 ${hash}，不然分数会挤成一团。`);
}
