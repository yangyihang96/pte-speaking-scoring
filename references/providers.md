# 用到的服务、型号和花费

**先查再用**：型号会下架，参数和价格会变。下面是 2026-12-26 的默认设置；重建时先查官方文档确认型号还在、参数没变，再动手。

目录：谁做什么 · 用哪个型号 · 为什么这么分工 · 缓存怎么放 · 失败了怎么办 · 花费和速度 · 开通和存密钥

## 谁做什么

| 用途 | 型号 | 关键参数 |
|---|---|---|
| 边录边识别、逐词时间、音素分 | Azure 语音，免费档 F0 | 浏览器 SDK `microsoft-cognitiveservices-speech-sdk` 1.53.0；无参考文本的发音评测，精确到音素 |
| 听写 + 发音流利度档位 | `gpt-6.3-astra` | Responses API，`input_audio` 直接收 16 kHz PCM；effort `low`；输出上限 6000；超时 45 秒 + 每秒录音 0.25 秒 |
| 内容首评、RA/RS 逐处判断 | `claude-haiku-5-5` | Messages API；`output_config` 里放 effort `medium` 和 JSON 结构；`max_tokens` 16000（思考也算在里面）；说明放 `system` 并打缓存标记；超时 60 秒 |
| 没有 Claude，或它连不上时的首评 | `gpt-6.2-sol` | effort `low`，输出上限 3000，超时 60 秒 |
| 5–6 档和零分的第二意见、裁定 | `gpt-6.2-sol` | effort `low`（看图题裁定用 `medium`），其余同上 |
| 只用 Astra 时：听写、声音、内容一次写完 | `gpt-6.3-astra` | effort `low`；输出上限 8000；超时 60 秒 + 每秒录音 0.25 秒；说明吃缓存。见 [astra-only.md](astra-only.md) |

- 型号、effort、档位都能用环境变量换，不用改代码，名字见 [architecture.md](architecture.md)。
- OpenAI 的 `_TIER` 默认都是 `default`（普通价）。写 `fast` 是同一个型号处理得快一些，价格两倍。
- 代码里只接了 OpenAI 和 Claude 两家。要用 Gemini、Grok、DeepSeek，得照 `askClaude` 的样子自己加一个函数，返回同样的字段。
- 这里用的都是**按量付费的官方 API 密钥**，和 ChatGPT、Claude 的网页订阅是两回事，订阅不能抵扣。

## 用哪个型号

2026-12-26 和 12-29 拿五十个型号评同一批回答，比完把默认换成了便宜的。用户没有特别要求，就用默认；下面几种情况才换：

| 用户的情况 | 怎么设 |
|---|---|
| 分数越稳越好，多花点没关系 | `CLAUDE_MODEL=claude-opus-5-6`、`CLAUDE_EFFORT=low` |
| 没有 Claude 密钥 | 不用设，自动由 `gpt-6.2-sol` 首评。准头略差，见下表 |
| 只想开一个账号 | `SCORING_MODE=astra`，见 [astra-only.md](astra-only.md) |
| 嫌慢 | `LISTEN_TIER=fast`、`REVIEW_TIER=fast`，价格两倍；首评嫌慢换 `claude-sonnet-5-6`，也写 `CLAUDE_EFFORT=low` |

换成 Sonnet、Opus 时一定写 `CLAUDE_EFFORT=low`。默认的 `medium` 是给 Haiku 用的，贵的型号用不着，白多花钱。

**怎么比的**：23 段写好的回答（看图 7、复述 6、讨论 5、情景 5），从“说得全”到“答非所问”，有三段故意把事实说反。应得几档，是跑之前照官方逐档描述定好的，不是真人评分。说明、材料、返回格式、本地核对都和线上一样；走的是订阅的命令行和网关，没用 API 密钥。

首评单独比。每段两遍，共 46 次；注明“一遍”的是 23 次：

| 型号 | 在应得范围 | 不出分 | 每 100 次（美元） |
|---|---|---|---|
| Claude Opus 5.6，low | 46 | 0 | 4.19 |
| **Claude Haiku 5.5，medium（默认）** | **44** | **0** | **0.19** |
| Claude Sonnet 5.6 / 5.5，low | 44 / 44 | 0 | 2.25 / 1.98 |
| `gpt-6.3-astra`，low | 44 | 0 | 4.75 |
| `grok-4.7`，low | 44 | 1 | 1.63 |
| `gpt-6-astra`，low | 43 | 0 | 6.38 |
| Claude Haiku 5.5，low | 42 | 1 | 0.16 |
| `gpt-6.2-sol`，low（默认的复核） | 42 | 0 | 1.31 |
| `gpt-6-luna`，low | 42 | 7 | 0.06 |
| `gpt-6.1-terra`，low | 37 | 0 | 0.58 |
| 四个 Gemini（4 Carbon、4 Neon、4 Hydrogen、Helium），low，各一遍 | 23 次里各对 22 次 | 0 | 约 1.9–5.1 |
| DeepSeek V4.1 Flash，最高档推理，一遍，看图题没看原图 | 23 次里对 21 次 | 1 | 约 0.34 |
| Claude Opus 5.5、Fable 5.2、Mythos 5.2、Fable 5，low，各一遍 | 全对 | 0 | 4.29、8.82、8.83、11.35 |
| `gpt-6.1-sol` / `gpt-6-sol`，low，各一遍 | 23 次里对 22 / 21 次 | 0 / 1 | 1.30 / 1.19 |

其余的（Fable 5.1、Mythos 5.1、Opus 5 和更早的 Claude，`gpt-6.2-astra`，GPT-5.6 三个，其余的 Grok）要么更贵，要么更常偏、更常不出分，没有值得换的。完整的四十行见公开仓库的 `docs/models.md`。

照真实流程走完（首评 → 核对 → 复核 → 裁定），也是 46 次：

| 首评 + 复核 | 在应得范围 | 偏一档 | 不出分 |
|---|---|---|---|
| Opus 5.6 + `gpt-6.2-sol` | 46 | 0 | 0 |
| Sonnet 5.5 + `gpt-6-astra`（以前的默认） | 44 | 0 | 2 |
| **Haiku 5.5 medium + `gpt-6.2-sol`（默认）** | **43** | **1** | **2** |
| `gpt-6.2-sol` + `gpt-6.2-sol`（没有 Claude 时） | 41 | 3 | 2 |
| Haiku 5.5 low + `gpt-6.2-sol` | 40 | 3 | 3 |
| `gpt-6.1-terra` + `gpt-6.2-sol` | 36 | 9 | 1 |
| `gpt-6-luna` + `gpt-6.2-sol` | 35 | 3 | 8 |

从这里得出的几条：

- **贵的和便宜的，准头差别很小**，价格能差几十倍。同一个型号自己评两遍，都会有 0–5 段换档，所以差两三次不算差别。
- **便宜型号的问题在“不出分”**：档位对，写的依据前后对不上。把字段讲死以后基本没了，做法见 [prompts.md](prompts.md)。
- **别用 Luna 和 Terra 首评**：一个常不出分，一个常给高。**Haiku 别用 `low`**，省不下几个钱，多错 3 次。
- **复核用不着贵的**：`gpt-6.2-sol` 换成 `gpt-6.3-astra` 来复核，结果一样。
- **同一家里挑新的。** 旧型号多半更贵，还常不出分：Claude Haiku 4.5 花费是 5.5 的二十多倍，四次有一次不出分；`claude-opus-4-5` 2027-01-22 下架。
- RA、RS 的 44 处差异，33 个商用型号里只有 Luna 错了几处。这一步用最便宜的就行。
- 开源的还不能用。试了十二个，最好的 Mistral Small 3.1，8 段对 7 段，但一半的依据过不了核对。经中转调用会丢数字和 `true`、`false`，要直接调用。

**听录音能选的很少。** 试过的里面，能直接收录音的只有 `gpt-6.3-astra` 和四个 Gemini。7 段合成录音，发音和内容五家都没问题；有长停顿的那段，四个 Gemini 流利度都给高了半档到一档；大量读错音的那段，有三个 Gemini 把读错的词写成了正确的词。所以默认还是 `gpt-6.3-astra`。

**没测到的**：真密钥、真人录音、真账单；听写本身有错时便宜型号会不会更容易拿不准；`fast` 快多少。

型号更新了，或者改了判档说明，用 `npm run compare` 自己再比一遍，做法和怎么看结果见 [testing-calibration.md](testing-calibration.md)。

## 为什么这么分工

- **听写给能直接听音频的模型**：识别服务会把拖长的 um、吞掉的小词漏掉，也会“顺手”改成通顺的句子；模型听整段更接近人的判断。Azure 仍然保留，因为只有它给逐词时间和音素分，而且是独立的第二份证据。
- **内容给 Claude 首评，复核给另一家**：两家的毛病不一样。实测里 GPT 看“事情办没办成”，容易松一档；Claude 看“有没有自己的话”，容易严一档。5–6 档和 0 档正好是这两种毛病出现的地方。两家互查，46 次里偏 1 次；同一个 GPT 自己查自己，偏 3 次。
- **盲听**：听写模型只知道题型和时长。给它题目原文，它就会往标准答案上靠。

## 缓存怎么放

不变的说明吃到缓存，这部分只收原价的二十分之一左右。两家放法不一样：

- **Claude**：说明放 `system`，打 `cache_control: { type: 'ephemeral' }`，5 分钟内再评就能用上。代码里已经这样写。
- **OpenAI**：`gpt-6.2` 以后的型号，会把顶层 `instructions` 接在 `input` 后面。录音每次不同，后面的说明就永远吃不到缓存。要吃缓存，得放进 `input` 最前面的 `developer` 消息，打上 `prompt_cache_breakpoint: { mode: 'explicit' }`，请求里再加 `prompt_cache_options: { mode: 'explicit' }`。不写 `explicit`，录音和图也会被写进缓存，白付 1.25 倍。写法见 `providers.js` 的 `cachedRules`。
- 现在只有“只用 Astra”那条路开了 `cachedRules`：它每次都带五千多 token 的说明，不缓存就太贵。三家分工里，OpenAI 的听写和复核没有开。
- 说明里不能有会变的东西（日期、题号、随机数）。差一个字，就全部重写。
- 有没有命中，看 `speaking_provider_responses` 里的用量：OpenAI 是 `input_tokens_details.cached_tokens`，Claude 是 `cache_read_input_tokens`。

来源：https://developers.openai.com/api/docs/guides/prompt-caching 、https://platform.claude.com/docs/en/build-with-claude/prompt-caching

## 失败了怎么办

| 情况 | 处理 |
|---|---|
| 听写模型没听成（超时、断线、限流、格式不对、和 Azure 差太多） | 整轮退回 Azure 的文字和档位，照常出分，页面写明原因 |
| Claude 连不上、限流、密钥失效、拒答 | 换 `gpt-6.2-sol` 首评，结果里记 `fallbackReason` |
| 余额、付款、花费上限 | **不换另一家**，照实报告。换了等于替用户多花另一家的钱 |
| 输出被截断、格式不对 | 不重试、不换。重跑多半还是错，只是再花一次钱 |
| `fast` 没开通（400） | 换普通档再发一次，只此一次 |
| 复核没完成 | 标“待核对”，不拿首评的高档凑数，页面写明是连不上、限流还是没钱 |

只用 Astra 时没有别家可退，处理不一样，见 [astra-only.md](astra-only.md)。

**怎么认出是哪一种**：先看状态码、错误类型和错误码，不去猜错误文字。有两处例外，都踩过：

- **OpenAI 的 429 里混着“限流”和“没钱”。** 要看 `code` 和 `type`：带 `quota`、`credit`、`billing`、`spend_limit`、`usage_limit` 的是没钱，其余是限流，等一会儿就好。
- **Claude 自己设的花费上限到顶、预付余额用完，返回的是普通的 400**，没有专门的错误码，只能认官方写明的两句固定开头。写法见 `providers.js` 的 `OUT_OF_MONEY`。

来源：https://developers.openai.com/api/docs/guides/error-codes 、https://platform.claude.com/docs/en/api/rate-limits

## 花费和速度

花费是 2026-12-26 实测的 token 数乘官方标准价，**没有对过真账单**：

| 一步 | 花费（美元） | 时间 |
|---|---|---|
| 听一段 40 秒录音 | 约 0.022 | 约 7–9 秒 |
| 内容首评 | 约 0.002 | 约 11 秒 |
| RA / RS 逐处判断 | 约 0.0006 | 约 3 秒 |
| 5–6 档、零分再评一次 | 约 0.016 | 没量准 |
| 裁定 | 约 0.018 | 没量准 |

合起来：

| 一次评测 | 现在 | 12 月 26 日以前的默认 |
|---|---|---|
| 朗读、跟读 | 0.022 | 0.05 |
| 看图等开放题，1–4 档 | 0.024 | 0.07 |
| 5–6 档，两家一致 | 0.04 | 0.23 |
| 5–6 档，走到裁定 | 0.06 | 0.40 |

时间是在一台很忙的电脑上、经订阅通道量的，只能互相比。首评比以前慢：Haiku 要先想两千多个 token 再答，Sonnet 5.5 是 5 秒左右。

算花费用的单价（每百万 token，美元；输入 / 输出 / 读缓存）：`gpt-6.3-astra` 8 / 40 / 0.40，`gpt-6.2-sol` 2 / 10 / 0.10，Claude Haiku 5.5 0.10 / 0.50 / 0.01，Opus 5.6 4 / 20 / 0.20，Sonnet 5.6 和 5.5 都是 2 / 10 / 0.10。录音每分钟按 1,200 输入 token 算。来源：https://developers.openai.com/api/docs/pricing 、https://platform.claude.com/docs/en/about-claude/pricing

Azure F0 每月免费 5 小时，约等于 400 次 45 秒的录音，用完就停、不会自动扣费；同一时间只允许一路识别。页面在用到 95% 时停掉自动评分，留给用户自己点。

省钱省时间最有效的三件事：输出的字段越少越好（慢和贵主要在输出）；不变的说明吃缓存；一轮只听一次。

## 开通和存密钥

由用户自己在各家后台建密钥，再用下面的命令一个个粘贴进去；不要让用户把密钥发到聊天里，也不要打印、写进文件或提交。

```bash
npx wrangler secret put AZURE_SPEECH_KEY
```

- Azure：建“语音服务”资源，选 F0 免费档，地区要和 `AZURE_SPEECH_REGION` 一致。
- OpenAI、Claude：在后台设好每月花费上限。
- **密钥有效期**：记下到期日。以前踩过：Claude 密钥过期一周，没人发现，只看到“高档复核未完成”。打开 `/api/speaking/claude-check` 可以免费查密钥、型号、请求格式（看不到余额）。
- `APP_ACCESS_KEY`、`SESSION_SECRET` 用 `openssl rand -hex 32` 各生成一个。
