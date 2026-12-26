# 搭建说明

这份回答三个问题：它里面是怎么工作的；想自己从零写，按什么顺序；直接用现成的模板，怎么一步步上线。

- 只想知道怎么用：看[使用说明](usage.md)
- 每一档是什么标准、什么会扣分：看[打分参考](scoring.md)
- 只用一把 OpenAI 密钥的做法：看[只用 GPT-6.3 Astra](astra.md)
- 每个决定为什么这样做、代价是什么：看[设计原因](guide.md#设计原因)

目录：

- [第一部分：它是怎么搭起来的](#第一部分它是怎么搭起来的)
  - [用了哪些东西](#用了哪些东西)
  - [一次评分，从头到尾](#一次评分从头到尾)
  - [每一步要多久](#每一步要多久)
  - [代码在哪](#代码在哪)
  - [数据库里存什么](#数据库里存什么)
  - [怎么防着出错和多花钱](#怎么防着出错和多花钱)
- [第二部分：从零自己搭，按什么顺序](#第二部分从零自己搭按什么顺序)
- [第三部分：照模板部署](#第三部分照模板部署)
  - [1. 准备三家服务](#1-准备三家服务)
  - [2. 建项目，在本机跑通](#2-建项目在本机跑通)
  - [3. 换成自己的题](#3-换成自己的题)
  - [4. 建数据库](#4-建数据库)
  - [5. 改设置](#5-改设置)
  - [6. 存密钥](#6-存密钥)
  - [7. 检查和部署](#7-检查和部署)
  - [8. 上线后验一次](#8-上线后验一次)
  - [更新和回退](#更新和回退)
  - [备份和清空数据](#备份和清空数据)
  - [出错速查](#出错速查)
- [第四部分：接进已有网站](#第四部分接进已有网站)
- [第五部分：改规则、换模型](#第五部分改规则换模型)
- [还知道的小问题](#还知道的小问题)

---

## 第一部分：它是怎么搭起来的

先一口气说完：浏览器一边录音，一边让 Azure 认出每个词；服务器核对录音和识别结果，请一个能听声音的模型把整段听一遍，再请语言模型评内容；最后由一段普通代码把三项合成 90 分。

**模型只给档位和依据，从不直接给总分。** 这是整套设计的核心：同一个档位永远换成同一个分，哪一项扣了多少，说得清楚。

这里讲的是默认的**三家分工**。另一种做法是[只用 GPT-6.3 Astra](astra.md)：第 2、4、5 步省掉或合并，第 1、3、7、8 步两种完全共用。

### 用了哪些东西

| 部分 | 用的是什么 | 为什么选它 |
|---|---|---|
| 页面 | 普通的 HTML 和 JavaScript，没有框架，改完刷新就能看 | 浏览器和服务器能直接共用同一份计分代码，不会两边算出两个数 |
| 服务器 | Cloudflare Worker | 一个人用，不需要养一台服务器 |
| 数据库 | Cloudflare D1（就是 SQLite） | 和 Worker 一起部署，按编号存取足够了 |
| 录音 | 存在浏览器自带的 IndexedDB 里 | 服务器不留录音 |
| 认词 | Azure 语音，浏览器直接连 | 给得出每个词的时间、每个音的分，还有免费档 |
| 听录音 | OpenAI 的 `gpt-6.3-astra` | 能直接听音频，不只是认字 |
| 评内容 | Claude 的 `claude-haiku-5-5`；连不上时用 OpenAI 的 `gpt-6.2-sol`；复核也用它 | 首评和复核来自两家，互相核对。这两个是拿四十多个型号比过以后挑的，和贵的差不多准，见[型号对比](models.md) |

代码量，测试除外一共约 4,700 行：

| 部分 | 行数 |
|---|---|
| 页面（按钮、录音、流程、成绩单、样式） | 约 1,880 |
| 浏览器和服务器共用的规则（计分、对齐、核对） | 约 640 |
| 服务器（接口、登录、向模型发请求、定档） | 约 1,770 |
| 假服务和假录音，只给测试和演示用 | 约 150 |
| 命令行脚本和建表语句 | 约 290 |
| 测试，94 项 | 约 1,320 |

第三方的东西很少：

| 用在哪 | 是什么 | 没有它会怎样 |
|---|---|---|
| 评分 | Azure 的语音组件 | 三家分工评不了；只用 Astra 的用不到 |
| 页面 | [NumberFlow](https://github.com/barvian/number-flow)，评完时分数从旧的数滚到新的数 | 直接显示数字 |
| 页面 | [Floating UI](https://github.com/floating-ui/floating-ui)，点一个词弹出的小条贴着那个词，靠边时自动换一侧 | 小条固定在下面弹出 |
| 开发 | wrangler，Cloudflare 的命令行工具 | 本机跑不起来，也部署不了 |
| 开发 | esbuild，把上面两个页面组件各打成一个文件，`npm install` 时自动跑 | 页面照常能用，同上两行 |

### 一次评分，从头到尾

<img src="img/flow-standard.png" width="860" alt="三家分工评一次的六步：Azure 边录边识别，服务器核对声音证据，gpt-6.3-astra 盲听整段，Claude 评内容，程序核对依据，最后按 23+20+19 合成 62 分">

用演示模式里那道“集装箱”复述题当例子：录音 21 秒，最后得 62 分。下面每一步都写：收到什么，做什么，交出什么，没做成怎么办。

#### 第 1 步：录音

麦克风的声音同时走两条路：

- 浏览器录成一个普通录音文件，存在本机，给你回听。
- 音频线程每 0.1 秒交出一小段，换算成 16 kHz、16 位、单声道的原始声音，用来计分。40 秒大约 1.3 MB。

后面这份是“标准件”：送识别、算指纹、交给服务器、定位回听，用的都是它，所以时间处处对得上。

四个关键点：

- **关掉浏览器的降噪、回声消除、自动增益。** 它们会吞掉弱读和句尾，录音听着更干净，发音却被改了。
- **两份声音要从同一刻开始。** 按声音时钟的帧号裁掉或补上开头，不然点一个词会播到旁边去。
- **停录时先收尾识别，再停录音和麦克风。** 顺序反了会丢最后一小段。
- **先存录音，再评分。** 停录那一刻就写进 IndexedDB，后面哪一步失败都不用重录。

没做成：拿不到麦克风、太短、太轻、爆音，都在这里停下，不花钱。

#### 第 2 步：认词

浏览器先向自己的服务器要一张大约 10 分钟有效的通行证（`/token`），再直接连 Azure。真正的密钥一直留在服务器上。

识别的几个关键设置：

```js
config.speechRecognitionLanguage = 'en-US';
config.outputFormat = sdk.OutputFormat.Detailed;               // 要每个词的时间和可信度
config.setProperty(sdk.PropertyId.WebWorkerLoadType, 'off');   // 不关会被内容安全策略拦下，识别永远不结束
new sdk.PronunciationAssessmentConfig('', sdk.PronunciationAssessmentGradingSystem.HundredMark,
  sdk.PronunciationAssessmentGranularity.Phoneme, false).applyTo(recognizer);
```

发音评测的第一个参数是参考文本，**故意留空**：把题目原文告诉它，它就会往原文上靠，没说对的词也可能认成对的。`Phoneme` 表示精确到每个音。韵律、内容这些附加功能不开，因为要另外收费。

每个词拿到的是这样的数据（时间单位是千万分之一秒，3000000 就是 0.3 秒）：

```json
{
  "Word": "the", "Offset": 3000000, "Duration": 3000000,
  "PronunciationAssessment": { "AccuracyScore": 92 },
  "Phonemes": [{ "Phoneme": "t", "PronunciationAssessment": { "AccuracyScore": 92 } }]
}
```

没做成：边录边识别连不上，或者中途断了，改成录完再识别。先走不限速的快速通道，结果不完整就换标准速度重来。两次都不行，才报错。

#### 第 3 步：登记（`/start`）

花大钱之前，服务器先记一笔：谁、哪道题、录音指纹（SHA-256）、多长。浏览器交上来的是：

```json
{
  "scoringPolicy": "oral-rubric-v4", "evidenceVersion": "v320-integrity-1",
  "requestId": "浏览器为这一轮生成的编号", "taskType": "rl", "questionId": "shipping-container",
  "duration": 21.0, "audioHash": "64 位十六进制"
}
```

一条数据库语句里同时做三件事：查今天还有没有次数、查这段录音是不是正在评、占一个位置。大意是：

```sql
INSERT INTO speaking_jobs (…)
SELECT …
WHERE 今天已用次数 < 每天上限
  AND NOT EXISTS (同一段录音，10 分钟内正在评)
```

写在一条里，两个标签页同时点也只会登记一次。登记时还会把题目存一份快照：以后题库改了，旧成绩仍然知道当时是照什么评的。

没做成：次数用完、页面太旧、评分方式换了，都在这里停下，不占次数，也还没花钱。

#### 第 4 步：核对录音和识别结果（`/speech`）

**浏览器交上来的东西一律不信**，服务器自己重算：

1. 重新算录音的指纹和时长，和登记时对不上就拒收。
2. 只看声音大小，找出哪些时间段像在说话。每 20 毫秒算一次响度，200 毫秒以内的空隙当成说话中的自然间隔。
3. 和 Azure 认出的词对账。每个词前后各放宽 0.15 秒，剩下“有声音却没有词”的地方，就是可能漏认了。
4. 查识别是不是正常结束、词的时间有没有重叠或超出录音。

<img src="img/evidence.png" width="860" alt="声音波形和 Azure 认出的词上下对齐，5.2 到 6.5 秒有声音却没有词，超过 0.8 秒，所以不能直接采用">

漏认的地方，连续 0.8 秒以上，或者合计满 3 秒而且超过说话时间的 20%，就不直接采用。

通过以后，先用固定公式从音素分和停顿算出一份**备用**的发音、流利度档位，公式在[打分参考](scoring.md#没有听写模型时声音怎么打分)。

没做成：如果**只差**“有一段声音没对上词”，还有补救：下一步请听写模型听整段，听成了就由它补上，照常出分。识别中断、时间错乱、录音不可靠这些不补救，那是证据本身坏了，换谁听都补不回来，直接判“声音待核对”。

#### 第 5 步：听一遍

服务器把整段录音发给能听音频的模型，让它做三件事：

- 逐字写下听到的话，um 和口误都要写。
- 标出听不清的地方，以及它还可能是什么。
- 给发音、流利度各一个 0–5 档，可以带一位小数。

**它是盲听的。** 除了录音和听写要求，它只知道这么一点：

```json
{ "task": "Retell Lecture", "seconds": 21 }
```

不给题目原文，也不给 Azure 的结果。它一旦知道标准答案，就会把没说对的词也“听”成对的。

它回的是这样：

```json
{
  "speech": "english",
  "transcript": "The lecture was about the shipping container. In the past loading a ship took about a week …",
  "unclear": [{ "text": "trade", "heardAs": ["trades"] }],
  "pronunciationBand": 3.6, "fluencyBand": 3.4,
  "pronunciationReason": "个别元音偏短", "fluencyReason": "整体连贯，有几处小停顿"
}
```

回来以后也要核对：写完没有、格式对不对、是不是英语、和 Azure 认出的词差得远不远。两边一致的词不到三成（而且至少有 6 个词），就不信它，因为不知道哪边对，只能选有时间依据的那边。

没做成：整轮退回 Azure 的文字和备用档位，照常出分，并写明原因。等待上限是 45 秒加每秒录音 0.25 秒。

#### 第 6 步：评内容（`/content`）

按题型分三种做法：

| 题型 | 做法 |
|---|---|
| RA、RS | 程序逐词对齐，找出每处不同；模型只回答“这处算不算错”；程序再数一遍，得出分数 |
| DI、RL、SGD、RTS、ASQ | 把题目、听写文字和评分标准发给语言模型，让它给档位，并引用原话当依据 |
| 数字专项 | 全部由程序核对，不用模型 |

**朗读的例子。** 自带的“屋顶花园”题，示例只读了前两句，共 24 个词，其中 buildings 读成了 building。模型收到的是（长文字略去）：

```json
{
  "task": "ra",
  "referenceText": "… They keep buildings cooler in summer …",
  "actualTranscript": "… They keep building cooler in summer …",
  "referenceWordCount": 24,
  "differences": [{ "op": 0, "type": "substitution", "reference": "buildings", "spoken": "building" }]
}
```

它只回答这么一点：

```json
{ "verdicts": [{ "op": 0, "verdict": "counted", "note": "少读复数 s" }], "minimalResponse": false }
```

程序算出 24 − 1 = 23，内容原分就是 23 / 24。没读到的后半段怎么算，看[打分参考](scoring.md#ra-朗读数错词)。一处不同都没有时，连模型也不调。

**为什么不让模型自己数。** 模型数数会错，40 个词里它可能数出 38 个或 41 个；而“1990 和 nineteen ninety 是不是一回事”，程序又很难写全。所以各做各擅长的。

**开放题的例子。** 模型要按固定结构回答，下面是缩短了的样子：

```json
{
  "rubricEvidence": { "coverage": "…", "relationships": "…", "bandJustification": "…", "highBandSupported": false, "zeroBasis": "none" },
  "contentBand": 4,
  "claims": [{
    "quote": "loading a ship took about a week",
    "sourceQuote": "loading a cargo ship could take a week",
    "status": "supported", "evidence": "时间和原文一致"
  }],
  "uncertaintyAssessment": { "scope": "none", "bandStable": true, "reason": "" }
}
```

依据写在档位前面是故意的。模型按顺序往下写，先填数字再写理由，会出现“理由写 4 档，档位填 3”。

没做成：Claude 连不上或对方故障，换 OpenAI 的 `gpt-6.2-sol` 再问一次；余额不足、花费上限到了，就停下，不换别家花钱。声音证据已经存好，恢复时只重做这一步。

#### 第 7 步：核对依据，定档

模型说的话不能直接信。程序会逐条查：

- 引用的话是不是真的在听写文字里。只容忍半截词、um、刚说过又重复的词；改词、补词、换顺序都不算。
- 得了正分，至少要有一条“有依据”。
- 5–6 档要明说高档的依据够；0 分要说清为什么是 0。
- 有听不清的地方，要说明它会不会改变档位。会改变，就不能定。

有一条没过，就不出总分，页面会写明是哪一条。全过了，再看是几档。下图说的是开放题和短问答；朗读、跟读和数字由程序算，不走这张图，但它们的 0 分同样要你先确认文字。

```mermaid
flowchart TD
    A[第一家给出档位和依据] --> B{依据核对}
    B -- 没过 --> X[待核对，不出总分]
    B -- 过了 --> C{几档}
    C -- 1 到 4 档 --> OK[定分]
    C -- 5 到 6 档 --> D[另一家独立再评]
    D -- 一样 --> OK
    D -- 不一样 --> E[看着两边依据裁定]
    E -- 依据过关 --> OK
    E -- 没过 --> X
    C -- 0 档 --> F{你确认过文字吗}
    F -- 没有 --> X
    F -- 确认了 --> G[再判一次]
    G -- 也是 0 --> Z[0 分，整题归零]
    G -- 不是 0 --> X
```

“另一家”指首评用 Claude、复核用 OpenAI。没配 Claude 时，两次都是 OpenAI 的模型，只是型号不同，独立性会差一些。只用 Astra 时，5–6 档直接定，不走右边那一支。

两家不一致时，**不取平均，也不自动取低的**。两个站不住的依据，平均后还是站不住；自动取低，等于把“拿不准”变成扣分。

#### 第 8 步：合成总分

内容 34 分、发音 28 分、流利度 28 分，按比例换算：

```
内容    4 / 6   → round(34 × 4 ÷ 6)   = 23
发音    3.6 / 5 → round(28 × 3.6 ÷ 5) = 20
流利度  3.4 / 5 → round(28 × 3.4 ÷ 5) = 19
总分                                  = 62
```

这段代码只有一份（`public/shared/policy.js`），浏览器和服务器都用它。算之前还会再核对一次：内容、声音、录音指纹、题号是不是同一轮的，防止张冠李戴。

### 每一步要多久

下面是 2026 年 11–12 月在旧系统上量到的。旧系统和这个模板流程相同，网络和题目不同，只作参考。

<img src="img/timing.png" width="860" alt="停录以后要等多久：12 月 7 日旧做法整轮 57 秒；12 月 9 日改加速档前 52.5 秒，改后 32.4 秒；12 月 18 日听整段 7.1 秒；朗读跟读 3.8 到 6.6 秒">

三次主要的提速，分别砍掉了什么：

| 改了什么 | 为什么有用 | 省了多少 |
|---|---|---|
| 边录边识别 | 停录时已经认完了，不用再上传一遍、再等一遍 | 中位数 20 秒的“识别和上传”降到约 1 秒 |
| 减少模型写的字 | 出字速度是固定的，写得越多等得越久。原来写的反馈大半没人看 | 首评从 37 秒左右降到 5–9 秒（当时用的 Claude Sonnet 5.5；现在默认的 Haiku 5.5 约 11 秒） |
| 复核和裁定用 Fast 档 | 同一个模型，处理得快，价格两倍 | 复核加裁定从约 32 秒降到约 15 秒 |

第三条现在默认不用了：12 月 26 日起全部改回普通价，花费省下一大半，代价是会慢一些，慢多少没有在真密钥上量过。嫌慢，把 `REVIEW_TIER` 和 `LISTEN_TIER` 写成 `fast` 就换回来。

试过但没用的：首评和复核同时跑（普通档位白花复核的钱）；不让模型想就直接写（档位会忽高忽低）。

### 代码在哪

以下都在模板 [`assets/project/`](../assets/project/) 里。

<img src="img/code-map.png" width="860" alt="代码地图：上面是浏览器里的文件，中间是服务器上的文件，下面是两边共用的规则，每个框里写着文件名、做什么和行数，虚线框是只用 Astra 时不走的">

| 哪一步 | 文件 |
|---|---|
| 录音、边录边传 | `public/app.js`、`public/client/live-take.js`、`capture-worklet.js`、`pcm.js` |
| 认词 | `public/client/speech-service.js` |
| 串起整个流程、断线续评 | `public/client/scoring-client.js` |
| 登记、限次数、防重复 | `src/scoring/api.js` |
| 收录音、重算、存证据 | `src/scoring/evidence-store.js`、`public/shared/speech-evidence.js`、`audio-activity.js` |
| 备用声音档位 | `public/shared/speech-bands.js` |
| 听一遍 | `src/scoring/listen.js` |
| 只用 Astra 时一次评完 | `src/scoring/astra.js`；不搭网站、一条命令评一段录音用 `scripts/astra-one-call.mjs` |
| 评内容 | `src/scoring/content.js`；朗读和跟读在 `reading.js`；对齐在 `public/shared/text-alignment.js`；数字在 `number-reading.js` |
| 核对依据、定档 | `src/scoring/checks.js`、`judge.js` |
| 合成总分 | `public/shared/policy.js`，**计分只在这一处** |
| 画批改那一栏 | `public/client/result-view.js`；停顿、发音、对错该标在原话的哪个词上，在 `marked-text.js` |
| 页面上的小零件 | `public/ui/`：录音条 `strip.js`、分数滚动 `number.js`、点词弹出的小条 `tip.js`、便签 `toast.js`、换题面板 `find-task.js`、拖录音文件 `drop-audio.js` |
| 把录音和成绩存在本机 | `public/client/take-store.js` |
| 打包两个页面组件 | `scripts/build-vendor.mjs` |
| 给模型的说明、输出格式、型号和版本号 | `src/scoring/prompts.js`、`schemas.js`、`versions.js` |
| 向 OpenAI、Claude、Azure 发请求，给失败归类 | `src/scoring/providers.js` |
| 题目 | `src/materials.js` |
| 登录 | `src/lib/auth.js` |

`public/shared/` 是浏览器和服务器都用的，`public/client/` 只在浏览器里跑，`public/ui/` 只管样子和操作、和评分无关，`src/` 只在服务器上跑。接口的参数和返回值见 [architecture.md](../references/architecture.md#接口)。

想读代码，建议从这四个文件开始，按顺序读完就懂了大半：`policy.js`（分怎么算）→ `scoring-client.js`（流程怎么串）→ `api.js`（服务器怎么接）→ `judge.js`（档位怎么定）。

### 数据库里存什么

<img src="img/data-where.png" width="860" alt="录音只留在浏览器；录音、文字、题目分别发给哪几家；服务器数据库里存哪些东西">

| 表 | 一行是什么 |
|---|---|
| `speaking_jobs` | 一次评测：谁、哪题、录音指纹、时长、走到哪一步、最后的内容结果 |
| `speaking_evidence` | 声音证据：每个词的时间和分数、停顿、听写文字、两项档位、Azure 的原始数据 |
| `speaking_task_snapshots` | 评分当时的题目 |
| `speaking_image_snapshots` | 看图题当时用的图 |
| `speaking_provider_responses` | 各家模型的原始回复；失败的记录，`provider` 以 `-error` 结尾 |

一次评测有五种状态：

| 状态 | 意思 |
|---|---|
| `speech` | 等声音；或者声音已经存好，还没评内容 |
| `content` | 正在评内容。停在这里超过 5 分钟，按 `failed` 处理 |
| `complete` | 评完了。不代表一定有总分，可能是“待核对” |
| `failed` | 出错了，声音证据还在 |
| `unstarted` | 连 Azure 通行证都没拿到，不占当天次数 |

每一步做完都存下来，所以断网后能接着评，不用从头再来：

<img src="img/resume.png" width="860" alt="断在四个位置时服务器存下了什么、怎么接着评、会不会多花钱">

### 怎么防着出错和多花钱

| 怕什么 | 怎么防 |
|---|---|
| 密钥泄露 | 只放在服务器上；浏览器只拿到短期通行证 |
| 页面被改，交假数据 | 指纹、时长、证据、档位全部由服务器重算 |
| 同一段录音重复收费 | 评测编号由“账号 + 请求编号”算出，重发多少次都是同一轮 |
| 传录音时断网，录音白录 | 同一轮可以补交，次数不多算 |
| 关掉页面，花了钱没存下 | 评分的两步都登记了 `waitUntil`，断开后最多再跑 30 秒 |
| 拿别的录音、别的文字来凑分 | 结果和录音指纹、题号绑在一起；没有人工改过的文字，必须和证据里的一字不差 |
| 旧页面发来旧规则 | 登记时核对规则版本和评分方式，不一致就请你刷新 |
| 别的网站借你的登录状态发请求 | 只收同一个网站发来的请求；登录 Cookie 设了 `HttpOnly` 和 `SameSite=Strict` |
| 一天花太多 | 每天最多 200 次；Azure 免费时长用到 95% 停掉自动评分；真正兜底的是[各家后台的花费上限](#1-准备三家服务) |
| 一家服务挂了 | 听写失败退回 Azure；Claude 连不上换 OpenAI；余额不足、花费上限到了就停下，不替你换一家花钱 |
| 出错了没人知道 | 没出分的原因逐条写在页面上；每次失败都存进数据库；另有一个免费自检接口 |

---

## 第二部分：从零自己搭，按什么顺序

想换一套技术、改成别的考试，或者就想弄明白，可以照这个顺序自己写。这是**建议的顺序**，不是当初的开发记录。

原则只有一条：**每一步做完都能单独验证，再往下走。** 一上来就接模型，最后出了怪分，你分不清是录音、识别、提示词还是公式的问题。

| 步骤 | 做什么 | 做完应该看到 | 对应模板里的文件 |
|---|---|---|---|
| 1 | 定规则 | 一张自己拿着就能打分的表 | [打分参考](scoring.md) |
| 2 | 定题目格式 | 每种题一道自编样题 | `materials.js` |
| 3 | 写计分和对齐 | 测试通过 | `policy.js`、`text-alignment.js` |
| 4 | 录音 | 能录、能回听，同一段声音的指纹每次一样 | `app.js`、`pcm.js`、`live-take.js` |
| 5 | 接 Azure | 能打印出每个词和它的时间 | `speech-service.js` |
| 6 | 证据检查、备用档位 | 断网或只录噪音时，不出分 | `speech-evidence.js`、`speech-bands.js` |
| 7 | 接口和数据库 | **朗读、跟读能出分：最小可用版** | `api.js`、`evidence-store.js` |
| 8 | 听写模型 | 关掉它也照样能出分 | `listen.js` |
| 9 | 内容判档 | 开放题能出分，引述都能在原话里找到 | `content.js`、`judge.js`、`checks.js`、`prompts.js` |
| 10 | 页面 | 分数、依据、回听位置都看得到 | `result-view.js`、`marked-text.js` |
| 11 | 假服务和离线测试 | 不联网、不花钱就能跑完整个流程 | `src/dev/`、`test/` |
| 12 | 上线 | 用真录音评出一次分 | `wrangler.jsonc` |

**可以在哪里停：**

- 做到第 7 步，就有了一个完全不用大模型的朗读、跟读评分器。只想练这两种题，到这里就够了。
- 只用 GPT-6.3 Astra 的话，第 5、6 步整个跳过，第 8、9 步合成一步，工作量少一半左右。最短的样子只有 50 行，[在这里](astra.md#从零自己写最短-50-行)，再照那张“还缺什么”的表往上补。

### 1. 定规则

**做什么。** 先不写代码。找到官方公开的评分说明，用自己的话逐档写下来，标上页码。然后把规则分成两类：

- **程序能数的**：错几个词、对几个数字。
- **必须判断的**：说没说清关系、连不连贯、合不合场合。

再定总分怎么合成。这份项目的结果就是[打分参考](scoring.md)。

**怎么算做好。** 找一段自己的录音，不看任何工具，照着这张表打一次分。打得出来、说得出理由，就是写清楚了；犹豫的地方，就是规则没写明白，机器也会犹豫。

**坑。** 官方没公布的，比如单题怎么换算成 90 分，自己定可以，但要写明是自己定的。

### 2. 定题目格式

**做什么。** 想清楚每种题评分时要用到什么：朗读要原文，短问答要答案，看图题要图和“图片要点”。同时定好**哪些能发到浏览器**：答案和图片要点不能。

**怎么算做好。** 每种题自己编一道样题，不要用真题，这样代码可以放心公开。

**坑。** 没有可靠的原文，就不要评内容。范文不能当原文用：你说的和范文不一样，不等于说错了。

### 3. 写计分和对齐

**做什么。** 都是纯函数，不联网，最容易测，也最该先写对。计分就三行：

```js
const total = ({ content, contentMax, pronunciation, fluency }) =>
  Math.round(34 * content / contentMax) + Math.round(28 * pronunciation / 5) + Math.round(28 * fluency / 5);

total({ content: 4, contentMax: 6, pronunciation: 3.6, fluency: 3.4 }); // 62
```

逐词对齐就是经典的“编辑距离”，算的是最少有几处不同：

```js
const words = text => text.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/)
  .filter(w => w && !/^(um|uh|erm|hmm)$/.test(w));          // 填充音不算词

function errors(reference, spoken) {
  const a = words(reference), b = words(spoken);
  const d = a.concat('').map((_, i) => [i]);                 // d[i][j]：原文前 i 个词，对上听写前 j 个词
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(
      d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),     // 一样，或读成了别的词
      d[i - 1][j] + 1,                                       // 漏读
      d[i][j - 1] + 1);                                      // 多读
  return d[a.length][b.length];
}

errors('They keep buildings cooler in summer', 'They keep building cooler in summer'); // 1
```

模板里的版本多做了几件事：记下每一处是哪种不同，好显示在成绩单上；几种对法一样小时，取对上的词最多的那种；跟读时，句子前后多说的词不算错；朗读时，先找出读到哪里为止。

**怎么算做好。** 自己编十几个例子写成测试：全对、漏一个、多一个、读错一个、只读一半、重复一个词、一个词都没有。

**坑。** `1990` 和 `nineteen ninety`、`colour` 和 `color` 读音一样、写法不同，直接数会冤枉人。先记下这个问题，第 9 步再解决。

### 4. 录音

**做什么。** 两份声音：给人听的录音文件，和给机器用的 16 kHz 单声道原始声音。

```js
const stream = await navigator.mediaDevices.getUserMedia({
  audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
});
```

给机器用的那份，算一个 SHA-256，它就是这段录音的身份证：

```js
const sha256 = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(b => b.toString(16).padStart(2, '0')).join('');
```

**怎么算做好。** 录一段，回听没问题；关掉页面再打开，同一段录音算出来的指纹还是一样。

**坑。**

- 有的浏览器不允许把采样率直接设成 16 kHz，要用默认采样率录，自己换算。
- 音频线程的代码必须是独立文件，不然会被内容安全策略拦下。
- 麦克风只能在 `https` 或 `localhost` 的页面上用，用局域网地址打开是拿不到的。

### 5. 接 Azure

**做什么。** 服务器写一个接口发短期通行证：

```js
const response = await fetch(`https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
  method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY },
});
return Response.json({ token: await response.text(), region });
```

浏览器拿它连 Azure，把声音一小段一小段推过去：

```js
const config = sdk.SpeechConfig.fromAuthorizationToken(token, region);
const push = sdk.AudioInputStream.createPushStream(sdk.AudioStreamFormat.getWaveFormatPCM(16000, 16, 1));
const recognizer = new sdk.SpeechRecognizer(config, sdk.AudioConfig.fromStreamInput(push));
recognizer.recognized = (_, { result }) => {
  const raw = result.properties.getProperty(sdk.PropertyId.SpeechServiceResponse_JsonResult);
  console.log(JSON.parse(raw).NBest[0].Words);
};
recognizer.startContinuousRecognitionAsync();
```

其余设置见[上面第 2 步](#第-2-步认词)。

**怎么算做好。** 说一句 The library will stay open later，控制台里能看到六个词，每个词有开始时间、长度和分数。

**坑。**

- 语音组件放在自己站上，不要从别处引用。
- 组件默认限速上传，40 秒录音光上传就要约 17 秒，所以要边录边传。
- 免费档同一时间只能识别一路，换下一路之前要把上一路关干净。
- 停录后要等它说“识别结束”，再去取结果，不然会少最后一句。

### 6. 证据检查和备用档位

**做什么。** 写两样东西：判断“这份识别结果完不完整”的检查，和一个从音素分、停顿算出声音档位的固定公式。检查的核心是一次对账：

1. 只看声音大小，得到“哪几段像在说话”；
2. 把每个认出的词前后放宽 0.15 秒，从上面那些段里扣掉；
3. 剩下的就是“有声音没有词”。连续 0.8 秒以上，或合计满 3 秒且超过两成，就不能直接用。

<img src="img/evidence.png" width="860" alt="声音波形和认出的词对账，中间有一段有声音却没有词">

**怎么算做好。** 拿这几种录音去试，都**不应该**出分：什么都不说、只有噪音、说到一半断网、声音大到爆音。

**坑。** 识别可信度低，只说明文字可能认错了，**不要拿来扣发音分**。

### 7. 接口和数据库

**做什么。** 三个接口：登记、交录音、评内容。再加一个只读结果的，给断线续评用。

登记这一句最关键，查次数、查重复、占位写在一起（表名和字段换成自己的）：

```sql
INSERT INTO jobs (id, owner, audio_hash, day, created_at)
SELECT ?1, ?2, ?3, ?4, ?5
WHERE (SELECT COUNT(*) FROM jobs WHERE owner = ?2 AND day = ?4) < 200
  AND NOT EXISTS (SELECT 1 FROM jobs WHERE owner = ?2 AND audio_hash = ?3 AND status IN ('speech', 'content') AND created_at > ?6);
```

返回“改动了 1 行”才算占到。

**怎么算做好。** 同一个请求连发两次，只多一行；第 201 次被拒绝；传录音时把网断掉，恢复后能接着交。

**坑。**

- 查次数和占位要写在同一条语句里，分成两条就会被同时点两次钻空子。
- 重发同一个请求，要拿到同一个结果，不能再收一次费。
- Cloudflare 上，用户一关页面，没做完的活可能被取消。要登记 `ctx.waitUntil(…)`，断开后还能再跑最多 30 秒。
- 正在评的那一步要记下开始时间。不记的话，被打断的那一轮会永远显示“正在评”。

### 8. 听写模型

**做什么。** 把录音转成 base64 发过去，要求它按固定结构回答。请求的骨架：

```js
{
  model: 'gpt-6.3-astra', reasoning: { effort: 'low' }, store: false, max_output_tokens: 6000,
  instructions: LISTEN_RULES,          // 听写要求和 0–5 档的描述
  input: [{ role: 'user', content: [
    { type: 'input_text', text: '{"task":"Retell Lecture","seconds":21}' },
    { type: 'input_audio', audio_url: 'data:audio/pcm;base64,…', format: { type: 'audio/pcm', sample_rate: 16000 } },
  ] }],
  text: { format: { type: 'json_schema', name: 'speech_listen_v1', strict: true, schema: LISTEN_SCHEMA } },
}
```

**怎么算做好。** 故意读错几个词，看它是不是照实写下来；把密钥改错，看是不是退回第 6 步的结果照样出分。

**坑。**

- 不要给题目原文，见[第 5 步：听一遍](#第-5-步听一遍)。
- 一定要有退路：超时、额度不足、答非所问时，退回第 6 步的结果。
- 同一段录音，它每次给的档会有浮动。所以每段录音只听一次，把档位存下来。
- 录音很大，`JSON.stringify` 会把它逐字扫一遍。先序列化其余部分，再把 base64 直接接进去，125 秒的录音能从约 6 毫秒 CPU 降到约 1.4 毫秒。Workers 免费版每次请求只有 10 毫秒，这点差别很要紧。

### 9. 内容判档

最花时间的一步。

**做什么。** 提示词按权威程度分四层，后面的不能推翻前面的：

1. 官方档位描述（用自己的话转述，带页码）
2. 判档步骤：先列事实，逐条核对，再判断，最后和上下两档比较
3. 教学经验：只收和官方不冲突的
4. 证据规则：引述必须是原话；估读合理就算对；拿不准要说清影响哪里

然后写三样东西：

- **输出格式**：依据在前，档位在后。字段越少越快、越省钱。
- **本地核对**：引述找不找得到、有没有自相矛盾。最基本的一条：

  ```js
  const plain = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const isQuoted = (quote, transcript) => (' ' + plain(transcript) + ' ').includes(' ' + plain(quote) + ' ');
  ```

- **定档流程**：什么时候要第二家，不一致怎么办。

朗读和跟读在这一步补上“逐处判断”，解决第 3 步留下的问题：每处不同交给模型说“算不算错”，分数仍然由程序数。

**怎么算做好。** 拿三段回答去评：一段完整的、一段只列数字没有关系的、一段完全跑题的。档位应该明显拉开，而且每条依据你都能在回答里找到。

**坑。**

- 低推理档加 JSON 输出时，模型容易先填数字。提示词最后加一句 `Think the problem through before you answer.`，会好一些，不能根治。
- 各家用同一份提示词。不然复核比的是措辞，不是判断。
- 每次失败都要存下来，不要写空的 `catch {}`。曾经因此一周没发现密钥过期。
- 余额不足和限流要分开。Claude 自己设的花费上限到了，返回的是 400，不是 429，只看状态码会当成“对方故障”，悄悄换到另一家去花钱。

提示词怎么写、怎么改，见 [prompts.md](../references/prompts.md)。

### 10. 页面

**做什么。** 只放三样东西：分数、依据、可以回听的位置。大段建议没人看，还会让出分变慢。

没出分的时候，**一定要把原因逐条写出来**，并且告诉用户下一步点哪里。只写一句“待核对”，用户只会反复点重新评测，白花钱。

**把毛病直接标在学员说的那段话上。** 一开始是分开列的：一段文字、一排逐词按钮、一张“可以回听的位置”、一张内容核对，看一个问题要在四处来回找。后来改成像老师批卷子：文字只有一份，发音差的词画波浪线，停顿写上秒数，说对说错跟在那句话后面，点哪里就听哪里。

难在“标在哪个词上”，因为三份东西写法不一样：

| 谁写的 | 有什么 | 和文字对不上的地方 |
|---|---|---|
| 听写模型 | 学员说的全文 | 就以它为准 |
| Azure | 每个词的时间、发音分 | 文字写 `44`，Azure 写 `forty four`；um 它常常听不到 |
| 评内容的模型 | 引用学员的原话，下结论 | 引用时会去掉 um 和重复的词 |

所以先逐词对齐，对不上的那一小段按整段的起止时间算；引用的话允许中间隔几个词，取隔得最少的那一处。这些都在 `marked-text.js`，只决定“标在哪”，不改分，也不下结论。

**坑。**

- 模型写的文字和用户改过的文字，显示前都要转义，不能直接当网页代码插进去。
- 评分每进一步，页面都会重画。内容没变就不要重画，不然用户刚点开的说明会自己合上，键盘焦点也会丢。
- 内容安全策略不许在网页代码里直接写 `style="…"`，会动的位置要在 JavaScript 里用 `element.style` 设。
- NumberFlow 会自己往页面里插一段样式，要在 `_headers` 的 `style-src` 里写上那段样式的哈希，不然数字会挤成一团。换了它的版本，跑一次 `npm run vendor`，哈希变了它会告诉你新的是什么。

### 11. 假服务和离线测试

**做什么。** 写一套假的 Azure、OpenAI、Claude，让整个流程不联网也能跑。重点测**坏的情况**：断网、密钥失效、余额不足、回复被截断、编造的引述、两家不一致、重复点击。

模板里的 94 项测试，分在七个文件里，全部跑一遍十秒左右：

| 文件 | 项数 | 测什么 |
|---|---|---|
| `rules.test.mjs` | 17 | 计分公式、对齐、证据检查、数字读法、备用档位公式 |
| `flow.test.mjs` | 32 | 接口全流程和各种失败，换型号用的对比脚本 |
| `client.test.mjs` | 18 | 浏览器里的流程、断线续评、成绩单 |
| `marked-text.test.mjs` | 5 | 停顿、发音、对错该标在哪个词上 |
| `astra.test.mjs` | 18 | 只用 Astra 时的请求、核对、失败处理、命令行脚本 |
| `worker.test.mjs` | 3 | 登录、演示模式只在本机生效 |
| `prompts.test.mjs` | 1 | 提示词变了却没换版本号，会报错 |

测试固定用自带的 9 道样题，你加多少新题都不影响。

**坑。** 测试全过，只说明流程没坏，**证明不了评得准**。

### 12. 上线

照第三部分做。

---

## 第三部分：照模板部署

要准备：Node 22.13 以上，以及下面几个账号。

| 做法 | 要开的账号 | 密钥 |
|---|---|---|
| 三家分工（默认） | Cloudflare、Azure、OpenAI，建议再加 Claude | 5 个 |
| 只用 Astra | Cloudflare、OpenAI | 3 个 |

> **先说清楚两件事。**
>
> 1. 这个模板还没有真的部署上线过。命令和提示语对照了官方文档和 wrangler 4.177 的源码；各家后台的步骤来自官方文档（2026-12-26 查），没有实际点过。页面变了，以官方为准。
> 2. Cloudflare 免费版每次请求只有 10 毫秒 CPU，这个项目压着线。旧系统的评分接口在免费版上评成过 60 多次，没发现因此失败的，但长录音、大图会更接近上限。先用免费版试；日志里出现 `Exceeded CPU Limit`（错误 1102），再换 Workers Paid（每月 5 美元起）。

整个过程大约这样走，每一步做完都有东西可以核对：

```mermaid
flowchart LR
    A[1 开账号<br>设花费上限] --> B[2 本机跑通<br>看到演示分]
    B --> C[3 换自己的题]
    C --> D[4 建数据库]
    D --> E[5 改设置]
    E --> F[6 存密钥]
    F --> G[7 检查和部署]
    G --> H[8 用真录音<br>评一次]
```

### 1. 准备三家服务

| 服务 | 用来做什么 | 必须吗 | 收费 |
|---|---|---|---|
| Azure 语音 | 认词、每个词的时间、每个音的分 | 三家分工必须；只用 Astra 不要 | 免费档每月 5 小时 |
| OpenAI API | 听录音、复核内容；只用 Astra 时全部由它做 | 必须 | 按量 |
| Claude API | 评内容、判断朗读差异 | 三家分工建议有；只用 Astra 不要 | 按量 |

ChatGPT、Claude 的网页会员**不能**抵 API 的费用，API 要另外开通、另外付费。

拿到的密钥先存进密码管理器。不要写进代码，不要提交到 GitHub，也不要贴进聊天。

#### Azure 语音

1. 打开[创建语音服务](https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices)，登录。没有 Azure 账号的，会先让你注册。
2. 地区选离你近的，例如悉尼 `australiaeast`、香港 `eastasia`、新加坡 `southeastasia`。发音评测在[所有支持语音转文字的地区](https://learn.microsoft.com/azure/ai-services/speech-service/regions)都能用。**记下括号里那种英文地区名**，后面要填两次。
3. 价格档选 **Free F0**。
4. 建好后点 Go to resource，在 Resource Management › Keys and Endpoint 里复制一个密钥。两个密钥随便用哪个，另一个留着以后轮换。

注意：

- 官方教程现在默认引导你建 Foundry 资源，按微软问答里的答复，那种没有 F0 免费档。要免费，就得像上面这样单独建“语音服务”。
- 新账号有一段免费试用，**试用到期后，不升级成按量付费，所有资源都会停**，连免费档也用不了。升级以后，F0 仍然是免费的。这个坑踩过一次：试用一到期，评分整个停了。

F0 的限制：每月 5 小时，用完就停，不会自动扣费；同一时间只能识别一路。见[官方额度说明](https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits)。

#### OpenAI

1. 在 [platform.openai.com](https://platform.openai.com) 开通 API 并充值。先少充一点：按现在的花费，5 美元大约够评 90–230 道，只用 Astra 是 55–140 道。
2. **设硬上限。** 打开[组织上限页](https://platform.openai.com/settings/organization/limits)，在 Spend 里点 Edit spend limit，填每月金额，并打开 **Enforce a hard limit**。不打开这个开关，到了金额只发提醒，不会停。
3. 在 [API keys](https://platform.openai.com/api-keys) 建一个密钥。这里还能单独给这个密钥设每月上限，建议也设上。

上限生效有延迟，可能略微超出。见[官方说明](https://developers.openai.com/api/docs/guides/spend-limits)。

建好以后，可以不花钱先查一下密钥和型号能不能用，命令在[这里的第 4 步](astra.md#最快的试法一条命令评一段录音)。

#### Claude

1. 打开 [API keys](https://platform.claude.com/keys/api-keys)，点 Create key。如果弹窗先推荐别的方式，选 Somewhere else。
2. 起名字，选到期时间。**到期时间建好以后不能改，记进日历。** 过期以后，页面不会提醒你，只会看到内容评分失败。
3. **Scope 选某一个 workspace，不要选 Organization。** 选 Organization 的密钥，每个请求都要多带一个 workspace 编号，这个项目没有带，会失败。
4. 密钥只显示一次，马上存好。
5. 在[花费上限页](https://platform.claude.com/spending/spend-limits)设每月上限。

#### 上限到了会怎样

两家的上限到了，评分会停下来，页面写明是哪一家、什么原因，**不会换另一家接着花钱**。录音和已经评好的声音都留着，调高上限以后点“恢复本轮评测”接着评。

有一个例外：三家分工里，“听一遍”那步遇到 OpenAI 余额不足，会退回 Azure 的备用档位，照样出分。这时状态行仍写“评完了。”，要点开“发音、流利度是怎么评的”才看得到“额度不足”。所以上限到了的那几天，要多看一眼。

#### 核对型号和价格

型号会下架，价格会变。打开 `src/scoring/versions.js` 看默认用哪几个型号，到两家官网确认还在，再往下走。价格参考见 [providers.md](../references/providers.md)。

### 2. 建项目，在本机跑通

照[使用说明的“第一次打开”](usage.md#第一次打开本机演示)做，看到演示模式出分。

想先在本机用真服务试一次，照[给自己的录音打分](usage.md#给自己的录音打分)建 `.dev.vars`，再运行 `npm run dev`。这样能先确认密钥都是好的，再去折腾部署。这一步会花一点钱，用跟读题试最省。

### 3. 换成自己的题

题目都在 `src/materials.js` 的 `TASKS` 里。新题加在自带样题的后面。样题留着、删掉都行，删掉的话，离线测试会有几项不过，因为它们用样题来测。

`type` 和 `id` 合起来不能重复，`id` 里不要用冒号。每种题最少要写这些：

| 题型 | `type` | 必须有 | 可以有 |
|---|---|---|---|
| 朗读 | `ra` | `source` 完整原文 | `sentence` 第一句。有它才能“只读第一句，也按第一句评” |
| 跟读 | `rs` | `source` 原句 | |
| 看图说话 | `di` | `image` 图的路径 | `facts` 图片要点，强烈建议写 |
| 复述讲座 | `rl` | `source` 讲座原文 | |
| 小组讨论 | `sgd` | `source` 讨论原文，或 `notes` 预测笔记 | |
| 情景回应 | `rts` | `source` 情景 | |
| 短问答 | `asq` | `source` 问题、`answer` 答案 | |
| 数字专项 | `numbers` | `source` 显示的数字、`entries` 每个怎么读 | |

每种题都要写 `title`，显示在左边列表里。

**朗读 RA**

```js
{
  type: 'ra', id: 'my-first', title: '我的第一题',
  source: 'First sentence here. Second sentence here.',   // 完整原文
  sentence: 'First sentence here.',                       // 第一句，必须和 source 开头一字不差
}
```

**跟读 RS、复述 RL、情景 RTS**：只要 `source`。

```js
{ type: 'rs', id: 'my-rs', title: '一句话', source: 'The meeting has been moved to Thursday afternoon.' }
```

**小组讨论 SGD**：`source` 写成一行一个人。没有原文、只有预测笔记的，改用 `notes`，评出来会标“估分”。

```js
{ type: 'sgd', id: 'my-sgd', title: '讨论', source: 'Speaker 1: …\nSpeaker 2: …\nSpeaker 3: …' }
```

**短问答 ASQ**：要 `source` 和 `answer`。

```js
{ type: 'asq', id: 'my-asq', title: '一个问题', source: 'What do we call a doctor for animals?', answer: 'vet' }
```

**看图说话 DI**：图放进 `public/images/`，再写图片要点 `facts`。

```js
{
  type: 'di', id: 'my-di', title: '一张图', image: '/images/my-di.png',
  facts: {
    title: 'Coffee sales by city', figureType: 'bar',
    overview: 'Bar chart comparing coffee sales in three cities in 2025.',
    elements: ['Sydney: 40', 'Perth: 25', 'Hobart: 10'],
    keyFacts: ['Sydney sells the most.', 'Hobart sells a quarter of what Sydney sells.'],
    units: 'thousand cups per day', unreadable: [], revision: '1', reviewedBy: '谁核对的',
  },
}
```

**图片要点最值得花时间。** 评分以它为准，图只用来看布局。对着自带的样图看，每个字段对应图上哪里：

<img src="img/facts.png" width="860" alt="样图上的五个编号，分别对应图片要点里的 title、units、elements、keyFacts 和 unreadable">

怎么写：

1. 先让能看图的模型抽一遍，让它把看不清的写进 `unreadable`，不要猜。
2. 由人对着图逐条核对，尤其是数字和单位。
3. `elements` 写图上直接能读到的，`keyFacts` 写要想一下才知道的：最大最小、涨跌、倍数、例外。
4. 改过以后把 `revision` 加一，旧成绩才看得出是照哪一版评的。

没有 `facts` 也能评，只是更慢、更贵、小字容易认错。

图尽量压到几百 KB。每评一次看图题，数据库里就会存一份图；而且 D1 一行最多 2 MB，接近 1.5 MB 的图转码后会放不下。

**题图是公开的。** `public/` 里的文件不用登录，知道地址就能打开。有版权的图不要这样放到网上。

**数字专项**：`entries` 写每个数字怎么显示、怎么读。一道题至少放三四个数字，说话不到 2 秒的录音会被当成“信号不足”。

```js
{
  type: 'numbers', id: 'my-numbers', title: '数字', source: '40%, 1990, 3.5, 1,250',
  entries: [
    { id: 'n1', display: '40%', reading: 'forty percent', category: 'percent' },
    { id: 'n2', display: '1990', reading: 'nineteen ninety', category: 'year' },
    { id: 'n3', display: '3.5', reading: 'three point five', category: 'decimal' },
    { id: 'n4', display: '1,250', reading: 'one thousand two hundred and fifty', category: 'integer' },
  ],
}
```

**加完怎么检查：**

1. `npm test`，应该还是全部通过。
2. `npm run demo` 打开，看题目显示得对不对，图出不出得来。
3. 想在演示模式里走一遍新题的流程，给它临时加一行 `sampleAnswer: '示例回答的英文'`，就会出现“用示例录音试流程”按钮。不加，按钮就不显示。这一行只给演示模式用，不会带进真的评分。

字段的完整说明见 [materials.md](../references/materials.md)。真题、机构预测题、教学视频文字稿都有版权，不要放进公开的仓库或网站。

### 4. 建数据库

以下命令都在新项目的文件夹里运行。

**先登录：**

```bash
npx wrangler login
```

- **应该看到**：浏览器自动打开 Cloudflare 的授权页，点允许；终端显示登录成功。

**建库**，并让它自动把编号填进 `wrangler.jsonc`：

```bash
npx wrangler d1 create speaking-scoring --binding DB
```

- **应该看到**：返回一段带 `database_id` 的内容。
- **再核对一次**：打开 `wrangler.jsonc`，`database_id` 应该已经从一串 0 变成新编号。没变的话，把命令返回的编号手工填进去。文件的缩进会被重排，不影响使用。

想放在离你近的地方，命令后面加 `--location oc`（大洋洲）或 `--location apac`（亚太）。

**建表：**

```bash
npx wrangler d1 migrations apply DB --remote
```

- **应该看到**：它会问 `About to apply 1 migration(s)…`，确认以后显示已应用。
- **漏了 `--remote`**，表只会建在你自己电脑上，线上一评就报错。

### 5. 改设置

`wrangler.jsonc` 里有几处可能要改：

| 设置 | 默认 | 什么时候改 |
|---|---|---|
| `name` | `speaking-scoring` | 它会变成网址的一部分，想换就换 |
| `SCORING_ENABLED` | `"true"` | 总开关，改成别的就停止评分 |
| `AZURE_SPEECH_REGION` | `"australiaeast"` | Azure 资源不在悉尼时 |
| `SCORING_MODE` | 没有这一项 | 加上 `"astra"` 就只用 GPT-6.3 Astra |

**改地区要改两个地方**，两处要一模一样：

1. `wrangler.jsonc` 里的 `AZURE_SPEECH_REGION`；
2. `public/_headers` 里 `connect-src` 后面那个地址，把 `wss://australiaeast.stt.speech.microsoft.com` 开头的地区名换掉。

漏了第二处，浏览器会拦下识别连接，每次都是“声音待核对”。

只用 Astra 的，地区不用管，在 `vars` 里加一项就行：

```jsonc
"vars": { "SCORING_ENABLED": "true", "AZURE_SPEECH_REGION": "australiaeast", "SCORING_MODE": "astra" }
```

其他能改的，加在同一个 `vars` 里，值都要用引号括起来：

| 名字 | 默认 | 作用 |
|---|---|---|
| `DAILY_LIMIT` | `"200"` | 每天最多评多少次，按 UTC 日算 |
| `LISTEN` | 开 | 写 `"off"` 就不用听写模型，声音档位改用公式算 |
| `CLAUDE` | 开 | 写 `"off"` 就不用 Claude |
| `CONTENT_PROVIDER` | Claude 先评 | 写 `"openai"` 就先用 OpenAI 评内容 |
| `LISTEN_TIER`、`REVIEW_TIER`、`BACKUP_TIER` | `"default"` | 写 `"fast"` 处理得快一些，价格两倍 |
| `LISTEN_MODEL` | `gpt-6.3-astra` | 听录音的型号，必须能直接收音频 |
| `CLAUDE_MODEL`、`CLAUDE_EFFORT` | `claude-haiku-5-5`、`medium` | 内容首评。换成 Sonnet、Opus 时，推理档写 `low` 就够 |
| `BACKUP_MODEL`、`REVIEW_MODEL` | 都是 `gpt-6.2-sol` | Claude 连不上时的首评；5–6 档和 0 档的复核、裁定 |
| `ASTRA_MODEL`、`ASTRA_EFFORT`、`ASTRA_TIER` | `gpt-6.3-astra`、`low`、`default` | 只在 `SCORING_MODE` 是 `astra` 时有用 |

完整列表见 [architecture.md](../references/architecture.md#环境变量)。**密钥不要写在这里**，这个文件会被提交。

### 6. 存密钥

三家分工要存五个；只用 Astra 只要存前两个和 `OPENAI_API_KEY`，一共三个。

**先生成访问密码**，存进密码管理器，这就是以后登录用的那一串。Windows 上没有 `openssl` 的话，用密码管理器生成一个 32 位以上的随机密码也行：

```bash
openssl rand -hex 32
```

**然后逐个存。** 每条命令都会停下来等你粘贴，粘贴时屏幕上只显示星号：

```bash
npx wrangler secret put APP_ACCESS_KEY
```

第一次会问 `There doesn't seem to be a Worker called "speaking-scoring". Do you want to create a new Worker with that name and add secrets to it?`，选是。

下面这个不用记，直接生成、直接存进去：

```bash
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET
```

```bash
npx wrangler secret put OPENAI_API_KEY
```

三家分工再加这两个：

```bash
npx wrangler secret put AZURE_SPEECH_KEY
```

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```

**看看存齐了没有**（只列名字，不显示内容）：

```bash
npx wrangler secret list
```

- **应该看到**：三家分工五个名字，只用 Astra 三个。
- `APP_ACCESS_KEY` 和 `SESSION_SECRET` 都至少要 32 个字符。太短等于没设，谁都登录不了。

### 7. 检查和部署

**把 Azure 的语音组件复制到自己站上。** 三家分工漏了这步就不能识别；只用 Astra 的不用跑：

```bash
npm run sdk
```

- **应该看到**：`public/vendor/` 里多出一个 `speech-sdk.js`。原来就有的 `number-flow.js`、`floating-ui.js` 是 `npm install` 时打包好的；没有的话，跑一次 `npm run vendor`。

**跑测试，再做一次预检。** 预检只打包检查，不会发布：

```bash
npm run check
```

- **应该看到**：`pass 94`、`fail 0`；然后是预检，最后一行类似 `--dry-run: exiting now.`。

**部署：**

```bash
npx wrangler deploy
```

第一次用 Workers 的账号，会问 `Would you like to register a workers.dev subdomain now?`，选是，再给自己起一个名字。

- **应该看到**：一个网址，形如 `https://speaking-scoring.你的名字.workers.dev`。刚上线的一两分钟里可能打不开，等一下再试。

网址谁都能打开，但不登录只看得到登录页，看不到题目、答案和成绩。例外是页面代码和 `public/images/` 里的题图：它们是普通的公开文件，知道地址就能直接打开。

### 8. 上线后验一次

| 做什么 | 应该看到 | 花钱吗 |
|---|---|---|
| 1. 打开网址，用访问密码登录 | 题目列表。只用 Astra 的，顶部有“只用 gpt-6.3-astra 评分” | 不花 |
| 2. 打开 `/api/speaking/status` | `enabled` 是 `true`，`engine` 是你选的那种 | 不花 |
| 3. 打开 `/api/speaking/claude-check`（用了 Claude 才查） | `modelLookup.ok` 和 `requestShape.ok` 都是 `true` | 不花 |
| 4. 录一道跟读 | 几秒后出总分 | 花一点 |
| 5. 录一道看图题。它会用到所有服务，最能说明问题 | 有总分，三项都有 | 花 |
| 6. 点开“发音、流利度是怎么评的” | **没有**写“听写模型这次没听成”。写了，说明 OpenAI 那边有问题，分数是用备用办法算的 | 不花 |
| 7. 到各家后台看用量 | 和[花多少钱](usage.md#花多少钱能评多少次)里的数差不多 | |

**看到真的分数，才算部署成功。** 只看到页面能打开，不算。

### 更新和回退

改之前，先记下线上现在的版本编号：

```bash
npx wrangler deployments list
```

改完代码，照[第 7 步](#7-检查和部署)重新检查一遍，再部署：

```bash
npx wrangler deploy
```

出了问题，退回刚才记下的版本，把 `版本编号` 换掉：

```bash
npx wrangler rollback 版本编号
```

回退只换代码，**数据库里的数据不会跟着退**。所以改表结构要先在本机试，再对线上做，而且只加字段，不改旧字段。

换密钥：再运行一次同一条 `secret put`，马上生效。换掉 `SESSION_SECRET`，所有登录立刻失效。

**想用这个仓库的新版本：** 重新下载，再建一个新项目，把你的 `materials.js`、`public/images/`、`wrangler.jsonc` 复制过去。`public/_headers` 不要整个盖掉，只在新的那份里把 `connect-src` 的地区改成你的，因为新版本可能多放行了别的东西。跑一遍 `npm run check`，再部署。数据库不用动。

### 备份和清空数据

导出一份。里面有你的听写文字和分数，不要提交到 GitHub：

```bash
npx wrangler d1 export speaking-scoring --remote --output backup.sql
```

看数据库现在多大：

```bash
npx wrangler d1 info speaking-scoring
```

免费版一个库最多 500 MB。快满了先清图片快照，程序不会再读它们，只是复查旧成绩时看不到当时那张图：

```bash
npx wrangler d1 execute speaking-scoring --remote --command "DELETE FROM speaking_image_snapshots"
```

清空服务器上的全部评分记录。**清之前先导出一份**，清了以后，旧录音不能再“重评内容”，要重新评测：

```bash
npx wrangler d1 execute speaking-scoring --remote --command "DELETE FROM speaking_provider_responses; DELETE FROM speaking_image_snapshots; DELETE FROM speaking_task_snapshots; DELETE FROM speaking_evidence; DELETE FROM speaking_jobs"
```

清空以后，当天次数和“本月识别多少分钟”也会从零算起，但 Azure 那边实际用掉的时长不会变。

误删了可以找回：D1 能把整个库退到过去某个时间点，免费版 7 天内，付费版 30 天内。那个时间以后的新记录会一起没有，先导出一份再退。时间写成 `2026-12-26T10:00:00Z` 这样，末尾的 Z 表示世界标准时间，不是本地时间：

```bash
npx wrangler d1 time-travel restore speaking-scoring --timestamp 2026-12-26T10:00:00Z
```

浏览器里的录音和成绩列表是另一份，要在页面上一条条删，或者清掉这个网站的浏览器数据。

### 出错速查

页面上的提示怎么处理，看[使用说明的“没出分怎么办”](usage.md#没出分怎么办)。这里只列部署时的：

| 现象 | 多半是 | 怎么办 |
|---|---|---|
| 建表或部署时说找不到数据库 | `database_id` 还是一串 0 | 填上建库返回的编号 |
| 登录时说“还没有设置登录钥匙。” | 两个密钥没存，或者短于 32 个字符 | 重新存 |
| “AI 评分还没有开启，录音照常保存。” | `SCORING_ENABLED` 不是 `"true"`，或缺密钥 | 用 `secret list` 看缺哪个。三家分工至少要 Azure 和 OpenAI，只用 Astra 要 OpenAI |
| 明明设了 `SCORING_MODE`，页面顶部却没有标签 | 写错了位置，或没有重新部署 | 要写在 `vars` 里面，值是 `"astra"` |
| “发音组件没有加载成功” | 部署前漏了 `npm run sdk` | 跑一次，重新部署 |
| “发音服务暂不可用” | Azure 密钥不对、地区没对上，或试用到期、资源被停 | 核对密钥和 `AZURE_SPEECH_REGION`；到 Azure 后台看订阅状态 |
| 每次都是“声音待核对：录音处理没有正常完整结束。” | `public/_headers` 里的地区没改 | 改成和 `AZURE_SPEECH_REGION` 一样 |
| 页面说“服务出错了，请稍后再试。”，日志里有 `no such table` | 没对线上建表 | `npx wrangler d1 migrations apply DB --remote` |
| 页面说“评测结果没有完整传回来”，日志里有 `Exceeded CPU Limit` | 超出免费版的 CPU 时间 | 换 Workers Paid；或者录短一点、把题图压小 |
| 看图题“服务出错了”，日志里有 `SQLITE_TOOBIG` 或 `too big` | 题图接近 1.5 MB，转码后超过 D1 一行 2 MB | 把图压到 1 MB 以内 |
| “Claude 内容服务暂不可用（401）” | 密钥过期或贴错 | 打开 `/api/speaking/claude-check` 看 |
| “Claude 内容服务暂不可用（400）” | 密钥的 Scope 选成了 Organization，或型号不支持某个参数 | 重建一个选了 workspace 的密钥 |
| 总是写“听写模型这次没听成” | OpenAI 密钥、余额或型号有问题 | 看括号里的原因 |

看线上的实时日志：运行下面这条，再去页面上评一次，出错信息会打印在终端里。

```bash
npx wrangler tail
```

---

## 第四部分：接进已有网站

不用整个照搬，登录和题库用你原来的。

**1. 复制文件。** `public/shared/`、`public/client/`、`src/scoring/`、`src/lib/http.js`、`migrations/`、`test/`，以及 `scripts/copy-speech-sdk.mjs`。只用 Astra 的，最后那个不用。

`/client/capture-worklet.js` 和 `/vendor/speech-sdk.js` 这两个地址写死在代码里。放到别的目录，要改 `live-take.js` 和 `speech-service.js`。

成绩单的样子在 `public/style.css` 里“三、批改”那一段，颜色和字体是最上面那段变量；两段一起复制过去，或者照类名自己写。`public/ui/` 里的录音条、便签、换题面板和评分无关，想用哪个拿哪个。

**2. 服务器接上三个函数。**

```js
import { createScoringApi } from './scoring/api.js';
import { HttpError, json } from './lib/http.js';

const scoring = createScoringApi({
  getAccount,  // (request, env) → { id, isOwner } 或 null，用你自己的登录
  findTask,    // (type, id) → 题目材料，格式同上；没有就返回 null
  loadImage,   // (task, env, request) → 题图的 Response
});

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (scoring.isScoringPath(pathname)) {
      try {
        return await scoring.handle(request, env, ctx);   // ctx 别漏：页面关掉后，正在评的那步还能再跑 30 秒
      } catch (error) {
        if (error instanceof HttpError) return json({ error: error.message }, error.status);
        throw error;
      }
    }
    // …你原来的路由
  },
};
```

**3. 页面接上录音和评分。** 三家分工最小的样子：

```js
import { prepareLiveTake } from '/client/live-take.js';
import { runScoring } from '/client/scoring-client.js';
import { renderResult, outcome } from '/client/result-view.js';

const audio = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const stream = await navigator.mediaDevices.getUserMedia({ audio });
const live = prepareLiveTake({ stream, maxSeconds: 45 });
const recorder = new MediaRecorder(stream), parts = [];
recorder.ondataavailable = event => parts.push(event.data);
recorder.start(250);
live?.begin();

// 说完以后：先收尾识别，再停录音，最后关麦克风
const stopped = new Promise(resolve => { recorder.onstop = resolve; });
const take = live?.stop();                                                       // 返回 Promise，直接交给 runScoring
recorder.stop();
await stopped;
await Promise.race([take, new Promise(resolve => setTimeout(resolve, 400))]);    // 等音频线程交出最后一小段
stream.getTracks().forEach(track => track.stop());

const result = await runScoring({
  taskType: 'ra', questionId: 'my-first', live: take,
  getBlob: async () => new Blob(parts, { type: recorder.mimeType }),
  onStage: text => { statusLine.textContent = text; },
  onResult: result => { box.innerHTML = renderResult(result); },
  onCheckpoint: record => { /* 存下来，断网后交给 resumeScoring() */ },
});
if (result) statusLine.textContent = outcome(result) || statusLine.textContent;  // 没有总分时，这里会说明原因
```

只用 Astra 更短：不要 `prepareLiveTake`，也不要 `live`，多传一个 `engine`：

```js
await runScoring({
  engine: 'astra',                       // 必须和服务器一致，从 /api/speaking/status 的 engine 读
  taskType: 'rl', questionId: 'my-lecture',
  getBlob: async () => new Blob(parts, { type: recorder.mimeType }),
  onStage: text => { statusLine.textContent = text; },
  onResult: result => { box.innerHTML = renderResult(result); },
  onCheckpoint: record => {},
});
```

成绩单里能点的词和记号，都带着 `data-from`、`data-to`（从第几秒播到第几秒）和 `data-tip`（弹出的小条写什么）。点了以后做什么要自己接：播放照 `public/app.js` 的 `press` 和 `play` 抄，小条直接用 `public/ui/tip.js` 的 `showTip(元素)`。

**4. 放行几样东西。** 网站设了内容安全策略的，照模板的 `public/_headers` 加上：

| 加什么 | 为了什么 |
|---|---|
| `media-src blob:` | 回听录音 |
| `connect-src wss://<地区>.stt.speech.microsoft.com` | 边录边识别，只有三家分工要 |
| `img-src data:` | ✓、✗ 这些记号是写在样式里的小图 |
| `style-src` 里那串 `sha256-…` | 分数滚动，用了 `public/ui/number.js` 才要 |

权限策略还要允许麦克风。

**怎么算接好了：** 登录状态下能出分；退出登录后，直接请求 `/api/speaking/start` 会被拒绝；从别的网站发来的请求也会被拒绝。

**给别人用之前**，先加三样：按人的次数上限、按人的花费上限、一段说明录音会发给谁的文字。现在的代码只认站主（`isOwner`），这一关不要直接拆掉。

不用 Cloudflare 也行：接口只用标准的 `Request`、`Response`、`fetch`，和一个长得像 D1 的数据库对象。`test/helpers.mjs` 里的 `memoryD1` 就是用 Node 自带的 SQLite 写的，可以照着改。

---

## 第五部分：改规则、换模型

| 想改什么 | 改哪里 |
|---|---|
| 三项各占多少分、跟读几档给满 | `public/shared/policy.js` 的 `POINTS`、`RS_FULL_BAND` |
| 每种题最长录多久 | `public/shared/policy.js` 的 `TASK_TYPES` |
| 档位标准、判档步骤 | `src/scoring/prompts.js` |
| 什么时候请第二家、怎么裁定 | `src/scoring/judge.js` |
| 引述核对得多严 | `src/scoring/checks.js` |
| 备用声音档位的公式 | `public/shared/speech-bands.js` |
| 三家分工，还是只用 Astra | 环境变量 `SCORING_MODE` |
| 用哪个型号 | 环境变量 `LISTEN_MODEL`、`CLAUDE_MODEL`、`BACKUP_MODEL`、`REVIEW_MODEL`、`ASTRA_MODEL`，不用改代码 |
| 每天次数 | 环境变量 `DAILY_LIMIT` |
| 页面的颜色、字体 | `public/style.css` 最上面那段变量，浅色深色各一份 |

照这个顺序改：

1. **一次只改一样。** 同时改两样，分变了也不知道是谁的功劳。
2. **换版本号。** 总规则是 `policy.js` 的 `RUBRIC_VERSION`，各份提示词在 `versions.js` 的 `POLICY`。不换，新旧成绩混在一起就分不清了。
3. **跑 `npm test`。** 改了提示词，指纹测试会失败，这是提醒。确认是有意改的，再把新指纹填进去。
4. **用同一批回答对比。** 只换内容型号，或者只改判档说明，先用现成的脚本：`npm run compare`，它拿 23 段写好的回答走一遍内容评分，告诉你几段落在应得范围、几段出不了分、用了多少 token。跑两遍，先弄清模型自己的浮动有多大；差别小于浮动，就不算变好。做法见[型号对比](models.md#自己再比一遍)。
5. **动了听录音的部分，要用真录音对比。** 至少 20–30 段，高低分都有，新旧各评一遍，逐条看分歧。

第 4、5 步要真花钱，但省不掉：离线测试证明不了“评得更准”。

**举个例子：把跟读改成严格按 0–3 档算分。**

1. `policy.js` 里把 `RS_FULL_BAND` 从 2 改成 3；
2. 同一个文件里，把 `RUBRIC_VERSION` 从 `oral-rubric-v4` 改成 `oral-rubric-v5`；
3. 跑 `npm test`，会有几项按“2 档给满”写的测试不过，把里面的期望分改成新的（2 / 3 档从 34 分变成 23 分）；
4. 页面上“RS 总分里内容按满分计”那句说明也要跟着改；
5. 部署。开着的旧页面会提示刷新；以前的成绩还显示旧分，不会被重算。

**换模型还要多看一眼：** 听写模型和 `ASTRA_MODEL` 必须能直接收音频，并支持按固定结构输出；内容模型要能看图，不然看图题评不了；还要能按固定格式输出，填得规规矩矩，不然常常出不了分。各型号的表现见[型号对比](models.md)。

---

## 还知道的小问题

写这份说明时发现、影响不大、还没有改的：

1. **听写模型因为余额不足没听成时，状态行仍写“评完了。”** 分数是用 Azure 的备用档位算的，要点开“发音、流利度是怎么评的”才看得到“额度不足”。
2. **接近 1.5 MB 的题图会出错。** 程序允许 1.5 MB，但转码后会超过 D1 一行 2 MB 的上限。图压到 1 MB 以内就没事。
3. **登录框写的是“访问密码”，填错时提示的是“钥匙不对。”** 说的是同一样东西。
4. **升级规则版本的那一刻正好在评的那一轮**，恢复后会提示“内容与声音的评分版本不一致”。重评一次就好。
5. **演示模式里，两道题型相同、示例录音一样长的题会认成同一道。** 只影响你自己加的 `sampleAnswer`，改几个词让长度不一样就行。
6. **`in 2020 in 2025` 这种中间没有 and 的说法，会被当成重说了一次**，成绩单上会把它划掉。只有用备用公式算档位时，才会多扣一点流利度。
7. **复核用的 `gpt-6.2-sol` 没有单独设置缓存。** 按官方说明，默认做法可能会把整个输入按 1.25 倍的写缓存价收，一次多花不到 0.003 美元。没有真密钥可以量，所以没有动。
