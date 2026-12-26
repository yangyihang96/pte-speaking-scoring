# PTE 口语评分（pte-speaking-scoring）

对着麦克风答一道 PTE 口语题，停录后几秒到半分钟得到一个 90 分制的练习分：内容 34 + 发音 28 + 流利度 28，并能点开逐处回听。

这个仓库同时是两样东西：

- **一个能直接跑的项目**：Cloudflare Worker + 网页，不需要前端构建步骤，带自编样题和 57 项离线测试。
- **一个 Agent Skill**：装进 Claude Code 后，可以让 AI 照着它搭建、移植、改规则、排查问题。

> **这是练习参考分，不是官方分。** 没有对照过真人评分或官方成绩，适合看进步和找问题，不适合预测考试成绩。

![演示模式下的成绩单](docs/demo.png)

（截图是演示模式，分数由假服务给出，只说明页面和流程。）

## 三分钟试一遍

不用密钥，不调用付费服务。需要 Node 22.13 以上。

```bash
git clone https://github.com/yangyihang96/pte-speaking-scoring.git
```

```bash
node pte-speaking-scoring/scripts/new-project.mjs my-speaking-app
```

```bash
cd my-speaking-app && npm install && npm test && npm run demo
```

打开终端里显示的地址，选一道题，点“用示例录音试流程”。每一步该看到什么，见[使用说明](docs/usage.md#第一次打开本机演示)。

## 装成 Claude Code 的 skill

```bash
git clone https://github.com/yangyihang96/pte-speaking-scoring.git ~/.claude/skills/pte-speaking-scoring
```

新开一个会话，直接说要做什么，例如“用 pte-speaking-scoring 给我的网站加口语评分”。

## 文档

| 想知道什么 | 看哪里 |
|---|---|
| **怎么用**：试流程、录音、看懂成绩单、没出分怎么办 | [docs/usage.md](docs/usage.md) |
| **怎么搭**：里面怎么工作、从零怎么写、怎么一步步部署 | [docs/build.md](docs/build.md) |
| **怎么打分**：每一档的标准和例子、什么扣分、换算表 | [docs/scoring.md](docs/scoring.md) |
| **为什么这样设计**，附一分钟看懂 | [docs/guide.md](docs/guide.md) |
| 接口、环境变量、文件清单 | [references/architecture.md](references/architecture.md) |
| 计分规则速查（给改代码的人和 AI 看） | [references/scoring-rules.md](references/scoring-rules.md) |
| 给模型的说明怎么写、怎么改 | [references/prompts.md](references/prompts.md) |
| 型号、价格、失败处理 | [references/providers.md](references/providers.md) |
| 题库格式、看图题要点 | [references/materials.md](references/materials.md) |
| 踩过的坑 | [references/pitfalls.md](references/pitfalls.md) |
| 测试和校准 | [references/testing-calibration.md](references/testing-calibration.md) |

## 支持的题型

DI 看图说话、RA 朗读、RS 跟读、RL 复述讲座、SGD 总结小组讨论、RTS 情景回应、ASQ 短问答，另有一个数字朗读专项。

## 限制

- 没有校准过；总分换算方法是自己定的，Pearson 没有公布单题怎样换算成 90 分制。
- 真实评分要用 Azure 语音和 OpenAI 的密钥，建议再加 Claude；OpenAI 和 Claude 按量收费。型号和价格会变，用之前先查官方文档。
- 默认只给一个人用。开放给别人之前，要先加按人的次数和花费上限。
- 听力题只评分，不放原音频。题库、音频和图片要自己准备，并确认版权。

## 许可和来源

代码和文档用 [MIT](LICENSE) 许可。样题和样图都是自编的，仓库里没有真题或机构题库。

评分档位转述自 Pearson《PTE Academic Test Taker Score Guide》（2026），教学讲法概括自 B 站“飞凡 PTE”的公开课，出处见 [references/prompts.md](references/prompts.md)。本项目和 Pearson、“飞凡 PTE”没有关系，也没有得到他们的认可；PTE 是 Pearson 的商标，上述资料的权利归各自所有者。

---

**English summary.** An unofficial, uncalibrated practice scorer for PTE Academic speaking tasks. The browser streams audio to Azure Speech for word timing and phoneme evidence; an audio-capable model transcribes the whole recording blind and rates pronunciation and fluency; an LLM rates content against paraphrased official descriptors, and every quote it cites is checked in code. Runs on Cloudflare Workers + D1. `npm run demo` works offline with mocked providers. Documentation is in Chinese; the scoring prompts are in English. MIT licensed. Not affiliated with or endorsed by Pearson.
