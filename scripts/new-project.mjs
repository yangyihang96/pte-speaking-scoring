#!/usr/bin/env node
// 从模板建一个能跑的新项目：node scripts/new-project.mjs <目标文件夹>
// 只复制文件，不装依赖、不联网。目标文件夹必须不存在或是空的，免得盖掉别的东西。
import { cp, mkdir, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const target = process.argv[2] && resolve(process.argv[2]);
if (!target) { console.error('用法：node scripts/new-project.mjs <目标文件夹>'); process.exit(1); }
const existing = await readdir(target).catch(() => []);
if (existing.length) { console.error(`${target} 不是空的，换一个文件夹。`); process.exit(1); }
await mkdir(target, { recursive: true });
await cp(fileURLToPath(new URL('../assets/project', import.meta.url)), target, { recursive: true });
console.log(`已建好：${target}

接下来（在这个文件夹里）：
  npm install     装依赖
  npm test        跑离线测试，不联网、不花钱
  npm run demo    本机试完整流程：假的服务、不用密钥、不用登录`);
