# 只用 gpt-6.3-astra 评分

`SCORING_MODE=astra` 时，听写、发音、流利度、内容全部交给 `gpt-6.3-astra`，只要一把 OpenAI 密钥。这一份写给改代码的人：走哪条路、哪些不能动、为什么。

**“一次评完”跑到了哪一步**：2026-12-26 经订阅通道，用 7 段电脑合成的录音真跑过 17 次，都出了分，和分开评（先盲听、再只看文字）最多差一档。**没用真密钥、没用真人录音、没对过真账单**，对用户介绍时要说清楚。

目录：什么时候选它 · 开关和密钥 · 流程 · 哪些题一次评完 · 请求 · 返回字段的顺序 · 本地核对 · 定档的不同 · 失败怎么处理 · 费用和缓存 · 命令行脚本 · 改动前先看这里

## 什么时候选它

| 情况 | 选 |
|---|---|
| 只想先看看能评成什么样 | Astra，用 `scripts/astra-one-call.mjs`，不用搭网站 |
| 不想开 Azure、Claude 两个账号；或者不想把录音和文字发给好几家 | Astra |
| 要点单个词回听、要看音素、停顿在第几秒 | 三家分工。Astra 不给逐词时间，改不出来 |
| 高档分要有独立复核；一家出故障时要有备用 | 三家分工 |
| 主要练朗读、跟读；或者在意花费 | 三家分工，更便宜（见下面“费用和缓存”） |

用户没说的时候，按默认的三家分工搭，同时告诉用户有这个选项。

## 开关和密钥

- 本机：`.dev.vars` 里写 `SCORING_MODE=astra`。上线：`wrangler.jsonc` 的 `vars` 里写 `"SCORING_MODE": "astra"`。
- 密钥只要三个：`APP_ACCESS_KEY`、`SESSION_SECRET`、`OPENAI_API_KEY`。
- `npm run demo:astra` 看假演示，不用密钥。
- 可以改的：`ASTRA_MODEL`（默认 gpt-6.3-astra）、`ASTRA_EFFORT`（low）、`ASTRA_TIER`（default，普通价；写 fast 快一些，价格两倍）。这时 `LISTEN*`、`CLAUDE*`、`CONTENT_PROVIDER`、`BACKUP_*`、`REVIEW_*` 都不起作用。
- `ASTRA_MODEL` 不能随便换。到 2026-12-26 为止，Responses API 里只有 gpt-6.3-astra 收音频（https://developers.openai.com/api/docs/guides/audio-understanding ）。

`/api/speaking/status` 和 `/api/tasks` 会返回 `engine`（`astra` 或 `standard`），页面照它决定走哪条路。`start` 要求页面交的 `engine` 和服务器一致，不一致就回 409，请用户刷新，不占次数。

## 流程

```
浏览器：录完 → 转 16 kHz 单声道 → 算 SHA-256 → 检查有没有说话
  → start   登记（tokenless，带 engine: 'astra'）
  → speech  交录音，events 是空数组，processing 是 { mode: 'astra' }
            服务器重算哈希和时长 → assessWithAstra()
  → content 开放题：直接核对 speech 那步带回来的内容初稿，不再请求模型
            RA/RS/ASQ：按听写文字判断对错；数字：本地核对
  → 页面用 policy.js 合成总分（公式和三家分工完全一样）
```

不加载 Azure 组件，不要授权，`/token` 会直接回 409。代码在 `src/scoring/astra.js`（114 行），其余都是共用的。

## 哪些题一次评完

`inOneCall(task)`：DI；有原文的 RL、SGD、RTS；有预测笔记的 SGD。

RA、RS、ASQ、数字**必须先盲听**：它们有唯一的标准答案，把答案和录音一起给，模型会照着答案“听”，读错的也听成读对。不要为了省一次请求把它们合进来。

没有原文也没有笔记的题，只盲听，给声音两项。

## 请求

顺序不能乱，`directRequest()` 已经排好：

1. 评分说明，放在 `input` 最前面的 `developer` 消息里，打 `prompt_cache_breakpoint`；
2. 题目材料（JSON）→ 题图（有图片要点用 `low`，没有用 `high`）→ 题型和时长（JSON）→ 录音，都在一条 `user` 消息里，录音放最后。

其余参数：`store: false`；`prompt_cache_options: { mode: 'explicit' }`；`max_output_tokens: 8000`；超时 60 秒加每秒录音 0.25 秒；`service_tier` 不许用 fast 时自动换 `default` 再发一次。

录音是 16 kHz、16 位、单声道的裸 PCM，用 `encodeRecording()` 边编码边拼进请求，不要先拼成一个大字符串再 `JSON.stringify`，125 秒的录音会多花好几倍 CPU。

## 返回字段的顺序

结构化输出按 schema 里字段的先后往下写，前面写的会影响后面，所以顺序是特意排的，改 `directSchema()` 时不要打乱：

`speech` → `transcript` → `unclear` → `pronunciationReason` → `pronunciationBand` → `fluencyReason` → `fluencyBand` → `content`（`rubricEvidence` → `contentBand` → `answerStatus` → `claims` → `uncertainties` → `uncertaintyAssessment`）

- 先听写，再判分：后面都以听写为准。
- 先理由，后档位：低推理档常常不先想就写，倒过来排容易出现“理由写 4 档，档位填 3”。
- 声音在内容前面：免得“说得有道理”带高声音分。

## 本地核对

没有第二份识别可以对照，能查的只有这些，一条都不要删：

- 发出去之前：`audio.reliable`、说话至少 0.5 秒。不过就停，不花钱。
- `paceProblem()`：每秒超过 6.5 个词，多半照着题目补了没说的话；说了 5 秒以上却不到每秒 0.6 个词，多半漏听一大段。两条线放得很宽，只拦明显不可能的，悄悄改对一两个词查不出来。
- 引文、档位依据、自相矛盾：和三家分工共用 `checks.js`。

## 定档的不同

- **5–6 档不复核**，直接定。没有第二家可问，拿同一个模型再问一遍不算独立复核。
- **0 档**：先要用户回听确认文字，再让它只看文字重判一次，两次都是 0 才归零（`same-model-zero`）。
- **听不清的词**：没有时间，只列出是哪几个词；会改变分数的，要用户自己确认。
- **改了听写后重评内容**：发一次纯文字请求（看图题带图），用 `CONTENT` 那套说明，不再听录音。
- **RA/RS 逐处判断**：由 Astra 按同一份 `READING_RULES` 做（方法记 `astra-reading`），失败就退回逐词对齐直接数。

## 失败怎么处理

分两种，处理相反：

| 情况 | 怎么处理 | 用户再点一次 |
|---|---|---|
| 没连上、限流、余额不足、图没读出来 | 回 502，证据什么都不存 | 同一轮，补交录音 |
| 听成了但不能用（没写完、不是英语、听不清、词数不合理……） | 存成 `needs-review`，写明原因 | 新的一轮 |

三家分工时，听写失败可以退回 Azure；这里没得退，所以第一种必须什么都不存，不然那一轮就永远卡住了。

## 费用和缓存

价格（2026-12-26，每百万 token，美元）：输入 8、读缓存 0.4、写缓存 10（30 分钟）或 20（12 小时）、输出 40；Fast 全部两倍。录音每分钟按 1,200 输入 token 算。

40 秒看图题，实测 token 乘官方单价：说明 5,070，题目和图 441，录音 800，返回格式 433，写回约 590。首次约 0.09 美元，30 分钟内再评约 0.04。RL、SGD、RTS 约 0.08 / 0.035。RA、RS 两次请求约 0.035。

**几乎总比三家分工贵**：那边听完录音就换成便宜型号，看图题 1–4 档约 0.024，5–6 档 0.04–0.06。选只用 Astra 的理由是少两个账号、少一半代码，不是省钱。

缓存三条：

- 说明必须放在 `input` 开头的 `developer` 消息里。写进顶层 `instructions`，gpt-6.2 以后的型号会把它接在 `input` 后面，每次都按原价收。
- 必须用 `explicit`。默认做法会把最后一条消息也写进缓存，录音和图白付 1.25 倍。
- 说明不能带会变的东西（日期、题号、随机数），差一个字就全部重写。

查有没有命中：`speaking_provider_responses` 里 `usage.input_tokens_details.cached_tokens`。

来源：https://developers.openai.com/api/docs/models/gpt-6.3-astra 、https://developers.openai.com/api/docs/guides/prompt-caching

## 命令行脚本

```bash
node --env-file=.dev.vars scripts/astra-one-call.mjs 我的回答.m4a rl:shipping-container
```

加 `--dry-run` 只看请求，不联网。不用 `npm install`，不用数据库；收 m4a、mp4、mp3、wav、webm、ogg；只收 DI、RL、SGD、RTS。请求、核对、算分和网页用的是同一份代码，所以改了 `prompts.js` 可以先用它试一段。

## 改动前先看这里

- 改 `prompts.js` 的 `LISTEN_HOW`：盲听和一次评完共用，两种做法的声音标准会一起变。
- 改返回格式或说明：把 `versions.js` 里的 `POLICY.direct` 加一，旧成绩才看得出是哪一版评的。
- 想加字段：输出单价是输入的 5 倍，先算值不值。
- 改完跑 `node --test test/astra.test.mjs`（18 项）。
- 换型号、改说明之后，拿几段自己的旧录音重评一遍，看分有没有整体变高或变低。这一步要花钱，先问用户。
