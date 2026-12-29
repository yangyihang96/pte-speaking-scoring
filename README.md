# PTE 口语评分（pte-speaking-scoring）

对着麦克风答一道 PTE 口语题，停录后几秒到半分钟得到一个 90 分制的练习分：内容 34 + 发音 28 + 流利度 28。每一分都说得清来历；停顿、没念清的词、说错的地方，直接标在你说的那段话上，点一下就能听。

![演示模式下的看图题，像一张批改过的试卷：柱状图题面、录音的波形，红字写着 62 分，原话上标着波浪线、停顿和对勾](docs/img/demo.png)

（截图是演示模式，分数由假服务给出，只说明页面和流程。）

这个仓库同时是两样东西：

- **一个能直接跑的项目**：Cloudflare Worker + 网页，没有前端框架，改完刷新就能看，带自编样题和 94 项离线测试。
- **一个 Agent Skill**：装进 Claude Code 后，可以让 AI 照着它搭建、移植、改规则、排查问题。

> **这是练习参考分，不是官方分。** 没有对照过真人评分或官方成绩，适合看进步和找问题，不适合预测考试成绩。

## 两种评分做法

| | 三家分工（默认） | 只用 GPT-6.3 Astra |
|---|---|---|
| 要开的服务 | Azure 语音、OpenAI，建议加 Claude | 只要 OpenAI |
| 怎么评 | Azure 认词 → `gpt-6.3-astra` 听整段 → Claude Haiku 5.5 评内容，高档再请 `gpt-6.2-sol` 复核 | 录音和题目一次交给 `gpt-6.3-astra`，听写、发音、流利度、内容一起回来 |
| 好处 | 能点单个词回听；高档有另一家复核；一家出故障有备用 | 少开两个账号，少写 545 行代码；不搭网站也能评一段录音 |
| 看图题一次 | 约 0.024–0.06 美元 | 约 0.04–0.09 美元 |
| 详细说明 | [docs/build.md](docs/build.md) | [docs/astra.md](docs/astra.md) |

![两种做法并排对照：各连几家服务、几把密钥、几次请求，省下什么、换掉什么](docs/img/compare.png)

加一行设置就能切换，历史成绩不会丢。“只用 Astra”一次评完用合成录音真跑过，还没有用真密钥和真人录音跑过，哪些验证过写在[这里](docs/astra.md#哪些验证过哪些没有)。

## 用哪个模型

能用到的五十个型号都试过，评的是同一批回答。**贵的和便宜的，准不准差别很小**：最好的 Claude Opus 5.6 全对，花费只有它二十分之一的 Claude Haiku 5.5，平均 23 段错 1 段，而且只差一档。所以默认用便宜的。

![同一批回答，十六个常用型号各自有多少落在应得范围、多少次不出分、评 100 次多少美元](docs/img/models-price.png)

图里是常用的十六行，全部型号的结果在[这张表](docs/models.md#评内容全部型号的结果)。

| 你想要 | 怎么设 | 看图题一次 |
|---|---|---|
| 够准又便宜（默认） | 不用改：Claude Haiku 5.5 首评，GPT-6.2 Sol 复核 | 0.024–0.06 美元 |
| 最稳 | `CLAUDE_MODEL=claude-opus-5-6` 和 `CLAUDE_EFFORT=low` | 0.07–0.10 美元 |
| 只开一个账号 | `SCORING_MODE=astra`，全部交给 GPT-6.3 Astra | 0.04–0.09 美元 |

怎么测的、只有某一家的密钥该选哪个、不同调用方式的差别、怎么拿自己的题再比一遍，都在 [docs/models.md](docs/models.md)。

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

打开终端里显示的地址，选一道题，点“用示例录音试流程”。每一步该看到什么、不一样怎么办，见[使用说明](docs/usage.md#第一次打开本机演示)。

**只想评一段自己的录音？** 有一把 OpenAI 密钥就行，不用装依赖，不用搭网站：[一条命令评一段录音](docs/astra.md#最快的试法一条命令评一段录音)。

## 文档

| 想知道什么 | 看哪里 |
|---|---|
| **怎么用**：试流程、录音、看懂成绩单、没出分怎么办、花多少钱 | [docs/usage.md](docs/usage.md) |
| **怎么搭**：里面怎么工作、从零怎么写、怎么一步步部署 | [docs/build.md](docs/build.md) |
| **怎么打分**：每一档的标准和例子、什么扣分、换算表、自己动手打一次 | [docs/scoring.md](docs/scoring.md) |
| **用哪个模型**：五十个型号的对比、推荐、每次花多少、怎么自己比 | [docs/models.md](docs/models.md) |
| **只用 GPT-6.3 Astra**：省掉什么、代价是什么、怎么开、最短代码 | [docs/astra.md](docs/astra.md) |
| **为什么这样设计**，和它怎么一步步改到现在 | [docs/guide.md](docs/guide.md) |

给改代码的人和 AI 看的：

| 想知道什么 | 看哪里 |
|---|---|
| 接口、环境变量、文件清单、接进已有网站 | [references/architecture.md](references/architecture.md) |
| 计分规则速查 | [references/scoring-rules.md](references/scoring-rules.md) |
| 只用 Astra 的走法和不能动的地方 | [references/astra-only.md](references/astra-only.md) |
| 给模型的说明怎么写、怎么改 | [references/prompts.md](references/prompts.md) |
| 型号、价格、对比结论、缓存、失败处理 | [references/providers.md](references/providers.md) |
| 题库格式、看图题要点 | [references/materials.md](references/materials.md) |
| 踩过的坑 | [references/pitfalls.md](references/pitfalls.md) |
| 测试和校准 | [references/testing-calibration.md](references/testing-calibration.md) |

## 支持的题型

| 题型 | 内容怎么评 |
|---|---|
| DI 看图说话、RL 复述讲座、SGD 总结小组讨论、RTS 情景回应 | 模型按官方 0–6 档描述判断，每条依据都要引用你的原话 |
| RA 朗读、RS 跟读 | 程序逐词对齐数错词，模型只判断每处不同算不算错 |
| ASQ 短问答 | 对或错 |
| 数字朗读专项（自己加的练习） | 程序核对每个数字的读法 |

## 装成 Claude Code 的 skill

```bash
git clone https://github.com/yangyihang96/pte-speaking-scoring.git ~/.claude/skills/pte-speaking-scoring
```

新开一个会话，直接说要做什么，例如“用 pte-speaking-scoring 给我的网站加口语评分”。能让它做的事，[这里有一张表](docs/usage.md#当成-skill-用)。

## 限制

- 没有校准过；总分换算方法是自己定的，Pearson 没有公布单题怎样换算成 90 分制。
- 真实评分要花钱：OpenAI 和 Claude 按量收费，Azure 有每月 5 小时的免费档。型号和价格会变，用之前先查官方文档。
- 这个模板是从一直在用的旧系统整理出来的，整理后还没有真的部署上线过。
- 默认只给一个人用。开放给别人之前，要先加按人的次数和花费上限。
- 听力题只评分，不放原音频。题库、音频和图片要自己准备，并确认版权。

## 许可和来源

代码和文档用 [MIT](LICENSE) 许可。样题和样图都是自编的，仓库里没有真题或机构题库。

评分档位转述自 Pearson《PTE Academic Test Taker Score Guide》（2026），教学讲法概括自 B 站“飞凡 PTE”的公开课，出处见 [references/prompts.md](references/prompts.md)。本项目和 Pearson、“飞凡 PTE”没有关系，也没有得到他们的认可；PTE 是 Pearson 的商标，上述资料的权利归各自所有者。

---

**English summary.** An unofficial, uncalibrated practice scorer for PTE Academic speaking tasks. By default the browser streams audio to Azure Speech for word timing and phoneme evidence; an audio-capable model transcribes the whole recording blind and rates pronunciation and fluency; an LLM rates content against paraphrased official descriptors, and every quote it cites is checked in code. An optional mode (`SCORING_MODE=astra`) sends the recording and the task to GPT-6.3 Astra in a single request and needs only an OpenAI key; it has been run on synthetic recordings through a subscription gateway, not yet with a real API key or human speech. Some forty models were compared on the same 23 answers: cheap ones were nearly as accurate as expensive ones, so the defaults are Claude Haiku 5.5 with GPT-6.2 Sol as second opinion (see `docs/models.md`). Runs on Cloudflare Workers + D1. `npm run demo` works offline with mocked providers. Documentation is in Chinese; the scoring prompts are in English. MIT licensed. Not affiliated with or endorsed by Pearson.
