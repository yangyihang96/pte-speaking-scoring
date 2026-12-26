# 搭建说明

这份回答三个问题：它里面是怎么工作的；想自己从零写，按什么顺序；直接用现成的模板，怎么一步步上线。

- 只想知道怎么用：看[使用说明](usage.md)
- 每一档是什么标准、什么会扣分：看[打分参考](scoring.md)
- 每个决定为什么这样做、代价是什么：看[设计原因](guide.md#设计原因)

目录：

- [第一部分：它是怎么搭起来的](#第一部分它是怎么搭起来的)
  - [用了哪些东西](#用了哪些东西)
  - [一次评分，从头到尾](#一次评分从头到尾)
  - [代码在哪](#代码在哪)
  - [数据库里存什么](#数据库里存什么)
  - [怎么防着出错和多花钱](#怎么防着出错和多花钱)
- [第二部分：从零自己搭，按什么顺序](#第二部分从零自己搭按什么顺序)
- [第三部分：照模板部署](#第三部分照模板部署)
  - [1. 准备三家服务](#1-准备三家服务)
  - [2. 建项目，在本机跑通](#2-建项目在本机跑通)
  - [3. 换成自己的题](#3-换成自己的题)
  - [4. 建数据库](#4-建数据库)
  - [5. 核对设置](#5-核对设置)
  - [6. 存五个密钥](#6-存五个密钥)
  - [7. 检查和部署](#7-检查和部署)
  - [8. 上线后验一次](#8-上线后验一次)
  - [更新和回退](#更新和回退)
  - [备份和清空数据](#备份和清空数据)
  - [出错速查](#出错速查)
- [第四部分：接进已有网站](#第四部分接进已有网站)
- [第五部分：改规则、换模型](#第五部分改规则换模型)
- [已知问题](#已知问题)

---

## 第一部分：它是怎么搭起来的

先一口气说完：浏览器一边录音，一边让 Azure 认出每个词；服务器核对录音和识别结果，请一个能听声音的模型把整段听一遍，再请语言模型评内容；最后由一段普通代码把三项合成 90 分。

**模型只给档位和依据，从不直接给总分。** 这是整套设计的核心。

### 用了哪些东西

| 部分 | 用的是什么 | 为什么选它 |
|---|---|---|
| 页面 | 普通的 HTML 和 JavaScript，没有框架，不用打包 | 浏览器和服务器能直接共用同一份计分代码 |
| 服务器 | Cloudflare Worker | 一个人用，不需要养一台服务器 |
| 数据库 | Cloudflare D1（就是 SQLite） | 和 Worker 一起部署，按编号存取足够了 |
| 录音 | 存在浏览器自带的 IndexedDB 里 | 服务器不留录音 |
| 认词 | Azure 语音，浏览器直接连 | 给得出每个词的时间、每个音的分，还有免费档 |
| 听录音 | OpenAI 的 `gpt-6.3-astra` | 能直接听音频 |
| 评内容 | Claude 的 `claude-sonnet-5-5`，复核用 OpenAI 的 `gpt-6-astra` | 两家互相核对 |

代码约 3,300 行，其中页面 1,000 行、共用的计分规则 600 行、服务器 1,500 行，剩下是假服务、脚本和建表语句。另有约 800 行测试。运行时唯一的第三方依赖是 Azure 的语音组件，开发工具只有 wrangler。

数据怎么流动：

```mermaid
flowchart TB
    subgraph B[浏览器]
        mic[麦克风] --> pcm[16 kHz 单声道声音]
        mic --> local[(本机保存的录音，用来回听)]
        words[每个词的时间和音素分]
        page[成绩单]
    end
    subgraph C[Cloudflare]
        api[Worker 接口]
        db[(D1 数据库)]
    end
    azure[Azure 认词]
    listen[听录音的模型]
    judge[评内容的模型]
    pcm -- 边录边传 --> azure
    azure --> words
    pcm -- 停录后交录音 --> api
    words -- 一起交 --> api
    api <-- "整段录音 / 听写和声音档位" --> listen
    api <-- "题目和听写文字 / 内容档位和依据" --> judge
    api <--> db
    api --> page
```

### 一次评分，从头到尾

用演示模式里那道“集装箱”复述题当例子：录音 21 秒，最后得 62 分。

#### 第 1 步：录音

麦克风的声音同时走两条路：

- 浏览器录成一个普通录音文件，存在本机，给你回听。
- 音频线程每 0.1 秒交出一小段，换算成 16 kHz、16 位、单声道的原始声音，用来计分。

后面这份是“标准件”：送识别、算指纹、交给服务器、定位回听，用的都是它，所以时间处处对得上。

三个关键点：

- **关掉浏览器的降噪、回声消除、自动增益。** 它们会吞掉弱读和句尾。
- **两份声音要从同一刻开始。** 按声音时钟的帧号裁掉或补上开头，不然点一个词会播到旁边去。
- **停录时先收尾识别，再停录音和麦克风。** 顺序反了会丢最后一小段。

#### 第 2 步：认词

浏览器先向自己的服务器要一张大约 10 分钟有效的通行证，再直接连 Azure。真正的密钥一直留在服务器上。

识别的几个关键设置：

```js
config.speechRecognitionLanguage = 'en-US';
config.outputFormat = sdk.OutputFormat.Detailed;               // 要每个词的时间和可信度
config.setProperty(sdk.PropertyId.WebWorkerLoadType, 'off');   // 不关会被内容安全策略拦下，识别永远不结束
new sdk.PronunciationAssessmentConfig('', sdk.PronunciationAssessmentGradingSystem.HundredMark,
  sdk.PronunciationAssessmentGranularity.Phoneme, false).applyTo(recognizer);
```

发音评测的第一个参数是参考文本，**故意留空**：把题目原文告诉它，它就会往原文上靠，没说对的词也可能认成对的。`Phoneme` 表示精确到每个音。韵律、内容这些附加功能不开，因为要另外收费。

每个词拿到的是这样的数据（时间单位是千万分之一秒）：

```json
{
  "Word": "the", "Offset": 3000000, "Duration": 3000000,
  "PronunciationAssessment": { "AccuracyScore": 92 },
  "Phonemes": [{ "Phoneme": "t", "PronunciationAssessment": { "AccuracyScore": 92 } }]
}
```

边录边识别没成时，改成录完再识别：先走不限速的快速通道，结果不完整就换标准速度重来。

#### 第 3 步：登记（`/start`）

花大钱之前，服务器先记一笔：谁、哪道题、录音指纹（SHA-256）、多长。

一条数据库语句里同时做三件事：查今天还有没有次数、查这段录音是不是正在评、占一个位置。大意是：

```sql
INSERT INTO speaking_jobs (…)
SELECT …
WHERE 今天已用次数 < 每天上限
  AND NOT EXISTS (同一段录音，10 分钟内正在评)
```

写在一条里，两个标签页同时点也只会登记一次。登记时还会把题目存一份快照：以后题库改了，旧成绩仍然知道当时是照什么评的。

#### 第 4 步：核对录音和识别结果（`/speech`）

**浏览器交上来的东西一律不信**，服务器自己重算：

1. 重新算录音的指纹和时长，和登记时对不上就拒收。
2. 只看声音大小，找出哪些时间段像在说话。
3. 和 Azure 认出的词对账。有声音却没有词，就是可能漏认了：连续 0.8 秒以上，或者合计 3 秒以上而且超过说话时间的 20%，就判“声音待核对”。
4. 查识别是不是正常结束、词的时间有没有重叠或超出录音。

通过以后，先用固定公式从音素分和停顿算出一份**备用**的发音、流利度档位，公式在[打分参考](scoring.md#没有听写模型时声音怎么打分)。

#### 第 5 步：听一遍

服务器把整段录音发给能听音频的模型，让它做三件事：

- 逐字写下听到的话，um 和口误都要写。
- 标出听不清的地方。
- 给发音、流利度各一个 0–5 档，可以带一位小数。

**它是盲听的。** 除了录音和听写要求，它只知道这么一点：

```json
{ "task": "Retell Lecture", "seconds": 21 }
```

不给题目原文，也不给 Azure 的结果。它一旦知道标准答案，就会把没说对的词也“听”成对的。

回来以后也要核对：格式对不对、是不是英语、和 Azure 认出的词差得远不远。一致程度低于 0.3 就不信它。过了，就用它的文字和档位；没过，整轮退回 Azure 的文字和备用档位，照常出分，并写明原因。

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

#### 第 7 步：核对依据，定档

模型说的话不能直接信。程序会逐条查：

- 引用的话是不是真的在听写文字里。只容忍半截词、um、刚说过又重复的词；改词、补词、换顺序都不算。
- 得了正分，至少要有一条“有依据”。
- 5–6 档要明说高档的依据够；0 分要说清为什么是 0。

有一条没过，就不出总分。全过了，再看是几档。下图说的是开放题和短问答；朗读、跟读和数字由程序算，不走这张图，但它们的 0 分同样要你先确认文字。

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

“另一家”指首评用 Claude、复核用 OpenAI。没配 Claude 时，两次都是 OpenAI 的模型，只是型号不同，独立性会差一些。

两家不一致时，**不取平均，也不自动取低的**。两个站不住的依据，平均后还是站不住；自动取低，等于把“拿不准”变成扣分。

#### 第 8 步：合成总分

内容 34 分、发音 28 分、流利度 28 分，按比例换算：

```
内容    4 / 6   → round(34 × 4 ÷ 6)   = 23
发音    3.6 / 5 → round(28 × 3.6 ÷ 5) = 20
流利度  3.4 / 5 → round(28 × 3.4 ÷ 5) = 19
总分                                  = 62
```

这段代码只有一份，浏览器和服务器都用它。算之前还会再核对一次：内容、声音、录音指纹是不是同一轮的，防止张冠李戴。

### 代码在哪

以下都在模板 [`assets/project/`](../assets/project/) 里。

| 哪一步 | 文件 |
|---|---|
| 录音、边录边传 | `public/app.js`、`public/client/live-take.js`、`capture-worklet.js`、`pcm.js` |
| 认词 | `public/client/speech-service.js` |
| 串起整个流程、断线续评 | `public/client/scoring-client.js` |
| 登记、限次数、防重复 | `src/scoring/api.js` |
| 收录音、重算、存证据 | `src/scoring/evidence-store.js`、`public/shared/speech-evidence.js`、`audio-activity.js` |
| 备用声音档位 | `public/shared/speech-bands.js` |
| 听一遍 | `src/scoring/listen.js` |
| 评内容 | `src/scoring/content.js`；朗读和跟读在 `reading.js`；对齐在 `public/shared/text-alignment.js`；数字在 `number-reading.js` |
| 核对依据、定档 | `src/scoring/checks.js`、`judge.js` |
| 合成总分 | `public/shared/policy.js`，**计分只在这一处** |
| 显示、本机保存 | `public/client/result-view.js`、`take-store.js` |
| 给模型的说明、输出格式、型号和版本号 | `src/scoring/prompts.js`、`schemas.js`、`versions.js` |
| 向 OpenAI、Claude、Azure 发请求，给失败归类 | `src/scoring/providers.js` |
| 题目 | `src/materials.js` |
| 登录 | `src/lib/auth.js` |

`public/shared/` 是浏览器和服务器都用的，`public/client/` 只在浏览器里跑，`src/` 只在服务器上跑。接口的参数和返回值见 [architecture.md](../references/architecture.md#接口)。

### 数据库里存什么

| 表 | 一行是什么 |
|---|---|
| `speaking_jobs` | 一次评测：谁、哪题、录音指纹、时长、走到哪一步、最后的内容结果 |
| `speaking_evidence` | 声音证据：每个词的时间和分数、停顿、听写文字、两项档位、Azure 的原始数据 |
| `speaking_task_snapshots` | 评分当时的题目 |
| `speaking_image_snapshots` | 看图题当时用的图 |
| `speaking_provider_responses` | 各家模型的原始回复；失败的记录，`provider` 以 `-error` 结尾 |

一次评测有五种状态：`speech`（等声音，或声音已经存好、还没评内容）→ `content`（正在评内容）→ `complete`（评完）；出错是 `failed`；连 Azure 通行证都没拿到是 `unstarted`，不占当天次数。

每一步做完都存下来，所以断网后能接着评，不用从头再来。

### 怎么防着出错和多花钱

| 怕什么 | 怎么防 |
|---|---|
| 密钥泄露 | 只放在服务器上；浏览器只拿到短期通行证 |
| 页面被改，交假数据 | 指纹、时长、证据、档位全部由服务器重算 |
| 同一段录音重复收费 | 评测编号由“账号 + 请求编号”算出，重发多少次都是同一轮 |
| 拿别的录音、别的文字来凑分 | 结果和录音指纹、题号绑在一起；没有人工改过的文字，必须和证据里的一字不差 |
| 旧页面发来旧规则 | 登记时核对规则版本，不一致就请你刷新 |
| 别的网站借你的登录状态发请求 | 只收同一个网站发来的请求；登录 Cookie 设了 `HttpOnly` 和 `SameSite=Strict` |
| 一天花太多 | 每天最多 200 次；Azure 免费时长用到 95% 停掉自动评分；真正兜底的是[各家后台的花费上限](#1-准备三家服务) |
| 一家服务挂了 | 听写失败退回 Azure；Claude 连不上换 OpenAI；余额不足就停下，不替你换一家花钱（有一个漏洞，见[已知问题第 2 条](#已知问题)） |
| 出错了没人知道 | 每次失败都存进数据库，另有一个免费自检接口 |

---

## 第二部分：从零自己搭，按什么顺序

想换一套技术、改成别的考试，或者就想弄明白，可以照这个顺序自己写。这是**建议的顺序**，不是当初的开发记录。

原则只有一条：**每一步做完都能单独验证，再往下走。** 一上来就接模型，最后出了怪分，你分不清是录音、识别、提示词还是公式的问题。

| 步骤 | 做什么 | 做完应该看到 |
|---|---|---|
| 1 | 定规则 | 一张自己拿着就能打分的表 |
| 2 | 定题目格式 | 每种题一道自编样题 |
| 3 | 写计分和对齐 | 测试通过 |
| 4 | 录音 | 能录、能回听，同一段声音的指纹每次一样 |
| 5 | 接 Azure | 能打印出每个词和它的时间 |
| 6 | 证据检查、备用档位 | 断网或只录噪音时，不出分 |
| 7 | 接口和数据库 | **朗读、跟读能出分：最小可用版** |
| 8 | 听写模型 | 关掉它也照样能出分 |
| 9 | 内容判档 | 开放题能出分，引述都能在原话里找到 |
| 10 | 页面 | 分数、依据、回听位置都看得到 |
| 11 | 假服务和离线测试 | 不联网、不花钱就能跑完整个流程 |
| 12 | 上线 | 用真录音评出一次分 |

做到第 7 步，就有了一个完全不用大模型的朗读、跟读评分器。只想练这两种题，到这里就可以停。

### 1. 定规则

先不写代码。找到官方公开的评分说明，用自己的话逐档写下来，标上页码。然后把规则分成两类：

- **程序能数的**：错几个词、对几个数字。
- **必须判断的**：说没说清关系、连不连贯、合不合场合。

再定总分怎么合成。这份项目的结果就是[打分参考](scoring.md)。

坑：官方没公布的，比如单题怎么换算成 90 分，自己定可以，但要写明是自己定的。

### 2. 定题目格式

想清楚每种题评分时要用到什么：朗读要原文，短问答要答案，看图题要图和“图片要点”。同时定好**哪些能发到浏览器**：答案和图片要点不能。

坑：没有可靠的原文，就不要评内容。范文不能当原文用。

### 3. 写计分和对齐

都是纯函数，不联网，最容易测，也最该先写对。

逐词对齐就是经典的“编辑距离”：

```
不同处数[i][j] = 原文前 i 个词，对上听写前 j 个词，最少有几处不同

  两个词一样   → 不同处数[i-1][j-1]
  读成别的词   → 不同处数[i-1][j-1] + 1
  漏读一个词   → 不同处数[i-1][j]   + 1
  多读一个词   → 不同处数[i][j-1]   + 1
  取最小的；一样小时，取对上的词最多的那种
```

先去掉 um、uh、erm、hmm；跟读时，句子前后多说的词不算错。

坑：`1990` 和 `nineteen ninety`、`colour` 和 `color` 读音一样、写法不同，直接数会冤枉人。先记下这个问题，第 9 步再解决。

### 4. 录音

两份声音：给人听的录音文件，和给机器用的 16 kHz 单声道原始声音。给后一份算 SHA-256，它就是这段录音的身份证。

坑：有的浏览器不允许把采样率直接设成 16 kHz，要用默认采样率录，自己换算。音频线程的代码必须是独立文件，不然会被内容安全策略拦下。

### 5. 接 Azure

服务器写一个接口发短期通行证，浏览器拿它连 Azure。设置见[上面第 2 步](#第-2-步认词)。

坑：

- 语音组件放在自己站上，不要从别处引用。
- 组件默认限速上传，40 秒录音光上传就要约 17 秒，所以要边录边传。
- 免费档同一时间只能识别一路，换下一路之前要把上一路关干净。

### 6. 证据检查和备用档位

写两样东西：判断“这份识别结果完不完整”的检查，和一个从音素分、停顿算出声音档位的固定公式。

拿这几种录音去试，都**不应该**出分：什么都不说、只有噪音、说到一半断网、声音大到爆音。

坑：识别可信度低，只说明文字可能认错了，**不要拿来扣发音分**。

### 7. 接口和数据库

三个接口：登记、交录音、评内容。再加一个只读结果的，给断线续评用。

坑：

- 查次数和占位要写在同一条语句里，分成两条就会被同时点两次钻空子。
- 重发同一个请求，要拿到同一个结果，不能再收一次费。

### 8. 听写模型

把录音转成 base64 发过去，要求它按固定结构回答。请求的骨架：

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

坑：

- 不要给题目原文，见[第 5 步：听一遍](#第-5-步听一遍)。
- 一定要有退路：超时、额度不足、答非所问时，退回第 6 步的结果。
- 同一段录音，它每次给的档会有浮动。所以每段录音只听一次，把档位存下来。

### 9. 内容判档

最花时间的一步。提示词按权威程度分四层，后面的不能推翻前面的：

1. 官方档位描述（用自己的话转述，带页码）
2. 判档步骤：先列事实，逐条核对，再判断，最后和上下两档比较
3. 教学经验：只收和官方不冲突的
4. 证据规则：引述必须是原话；估读合理就算对；拿不准要说清影响哪里

然后写三样东西：

- **输出格式**：依据在前，档位在后。字段越少越快、越省钱。
- **本地核对**：引述找不找得到、有没有自相矛盾。
- **定档流程**：什么时候要第二家，不一致怎么办。

朗读和跟读在这一步补上“逐处判断”，解决第 3 步留下的问题：每处不同交给模型说“算不算错”，分数仍然由程序数。

坑：

- 低推理档加 JSON 输出时，模型容易先填数字。提示词最后加一句 `Think the problem through before you answer.`。
- 各家用同一份提示词。不然复核比的是措辞，不是判断。
- 每次失败都要存下来，不要写空的 `catch {}`。曾经因此一周没发现密钥过期。

提示词怎么写、怎么改，见 [prompts.md](../references/prompts.md)。

### 10. 页面

只放三样东西：分数、依据、可以回听的位置。大段建议没人看，还会让出分变慢。

坑：模型写的文字和你改过的文字，显示前都要转义，不能直接当网页代码插进去。

### 11. 假服务和离线测试

写一套假的 Azure、OpenAI、Claude，让整个流程不联网也能跑。重点测**坏的情况**：断网、密钥失效、余额不足、回复被截断、编造的引述、两家不一致、重复点击。

模板里的 57 项测试，分在五个文件里：

| 文件 | 项数 | 测什么 |
|---|---|---|
| `rules.test.mjs` | 14 | 计分公式、对齐、证据检查、数字读法 |
| `flow.test.mjs` | 27 | 接口全流程和各种失败 |
| `client.test.mjs` | 12 | 浏览器里的流程、断线续评、成绩单 |
| `worker.test.mjs` | 3 | 登录、演示模式只在本机生效 |
| `prompts.test.mjs` | 1 | 提示词变了却没换版本号，会报错 |

坑：测试全过，只说明流程没坏，**证明不了评得准**。

### 12. 上线

照第三部分做。

---

## 第三部分：照模板部署

要准备：Node 22.13 以上，以及 Cloudflare、Azure、OpenAI 的账号；建议再加 Claude。

> **先说清楚两件事。**
> 这个模板还没有真的部署上线过。命令和提示语对照了官方文档和 wrangler 4.177 的源码；各家后台的步骤来自官方文档（2026-12-26 查），没有实际点过。页面变了，以官方为准。
> Cloudflare 免费版很可能不够用，先看[已知问题第 1 条](#已知问题)。

### 1. 准备三家服务

| 服务 | 用来做什么 | 必须吗 | 收费 |
|---|---|---|---|
| Azure 语音 | 认词、每个词的时间、每个音的分 | 必须 | 免费档每月 5 小时 |
| OpenAI API | 听录音、复核内容 | 必须 | 按量 |
| Claude API | 评内容、判断朗读差异 | 建议有 | 按量 |

ChatGPT、Claude 的网页会员**不能**抵 API 的费用，API 要另外开通。

拿到的密钥先存进密码管理器。不要写进代码，不要提交到 GitHub，也不要贴进聊天。

#### Azure

1. 打开[创建语音服务](https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices)。
2. 地区选离你近的，例如悉尼 `australiaeast`、香港 `eastasia`、新加坡 `southeastasia`。发音评测在[所有支持语音转文字的地区](https://learn.microsoft.com/azure/ai-services/speech-service/regions)都能用。记下地区名，后面要填。
3. 价格档选 **Free F0**。
4. 建好后点 Go to resource，在 Resource Management › Keys and Endpoint 里复制一个密钥。

注意：官方教程现在默认引导你建 Foundry 资源，按微软问答里的答复，那种没有 F0 免费档。要免费，就得像上面这样单独建“语音服务”。

F0 的限制：每月 5 小时，用完就停，不会自动扣费；同一时间只能识别一路。见[官方额度说明](https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits)。

#### OpenAI

1. 在 [platform.openai.com](https://platform.openai.com) 开通 API 并充值。
2. **设硬上限。** 打开[组织上限页](https://platform.openai.com/settings/organization/limits)，在 Spend 里点 Edit spend limit，填每月金额，并打开 **Enforce a hard limit**。不打开这个开关，到了金额只发提醒，不会停。
3. 在 [API keys](https://platform.openai.com/api-keys) 建一个密钥。这里还能单独给这个密钥设每月上限，建议也设上。

上限生效有延迟，可能略微超出。见[官方说明](https://developers.openai.com/api/docs/guides/spend-limits)。

#### Claude

1. 打开 [API keys](https://platform.claude.com/keys/api-keys)，点 Create key。如果弹窗先推荐别的方式，选 Somewhere else。
2. 起名字，选到期时间。**到期时间建好以后不能改，记进日历。**
3. **Scope 选某一个 workspace，不要选 Organization。** 选 Organization 的密钥，每个请求都要多带一个 workspace 编号，这个项目没有带，会失败。
4. 密钥只显示一次，马上存好。
5. 在[花费上限页](https://platform.claude.com/spending/spend-limits)设每月上限。

#### 核对型号和价格

型号会下架，价格会变。打开 `src/scoring/versions.js` 看默认用哪几个型号，到两家官网确认还在，再往下走。价格参考见 [providers.md](../references/providers.md)。

### 2. 建项目，在本机跑通

照[使用说明的“第一次打开”](usage.md#第一次打开本机演示)做，看到演示模式出分。

想先在本机用真服务试一次，照[给自己的录音打分](usage.md#给自己的录音打分)建 `.dev.vars`，再运行 `npm run dev`。这样能先确认密钥都是好的，再去折腾部署。这一步会花一点钱。

### 3. 换成自己的题

题目都在 `src/materials.js` 的 `TASKS` 里。**新题加在自带样题的后面，样题先别删**，离线测试要用到它们。

`type` 和 `id` 合起来不能重复，`id` 里不要用冒号。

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

**图片要点最值得花时间。** 评分以它为准，图只用来看布局。先让能看图的模型抽一遍，再由人对着图逐条核对；认不清的写进 `unreadable`，不要猜。没有 `facts` 也能评，只是更慢、更贵、小字容易认错。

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

加完用 `npm run demo` 打开，看看题目显示得对不对。

**加了新题以后，`npm test` 会有 2 项失败，不是你的题写错了。** 是“八种题型都能出总分”和“成绩单：该标的都标出来……”这两项：它们会把题库里每道题都走一遍，却只认得自带样题的结果。其余 55 项应该照样通过。

想在演示模式里走一遍新题的流程，给它临时加一行 `sampleAnswer: '示例回答的英文'`。不加的话，点“用示例录音试流程”出不了分，这是正常的。这一行只给演示模式用，不会带进真的评分。

字段的完整说明见 [materials.md](../references/materials.md)。真题、机构预测题、教学视频文字稿都有版权，不要放进公开的仓库或网站。

### 4. 建数据库

以下命令都在新项目的文件夹里运行。先登录：

```bash
npx wrangler login
```

建库，并让它自动把编号填进 `wrangler.jsonc`：

```bash
npx wrangler d1 create speaking-scoring --binding DB
```

想放在离你近的地方，后面加 `--location oc`（大洋洲）或 `--location apac`（亚太）。

打开 `wrangler.jsonc` 看一眼：`database_id` 应该已经从一串 0 变成新编号。没变的话，把命令返回的编号手工填进去。文件的缩进会被重排，不影响使用。

然后建表：

```bash
npx wrangler d1 migrations apply DB --remote
```

它会问 `About to apply 1 migration(s)…`，确认即可。漏了 `--remote`，表只会建在你自己电脑上。

### 5. 核对设置

`wrangler.jsonc` 里有三处可能要改：

| 设置 | 默认 | 什么时候改 |
|---|---|---|
| `name` | `speaking-scoring` | 它会变成网址的一部分，想换就换 |
| `SCORING_ENABLED` | `"true"` | 总开关，改成别的就停止评分 |
| `AZURE_SPEECH_REGION` | `"australiaeast"` | Azure 资源不在悉尼时 |

**改地区要改两个地方**：上面的 `AZURE_SPEECH_REGION`，和 `public/_headers` 里 `connect-src` 那个 `wss://` 地址。漏了第二处，浏览器会拦下识别连接，每次都是“声音待核对”。

其他能用环境变量改的，加在同一个 `vars` 里：`DAILY_LIMIT`（每天次数）、`LISTEN`、`CLAUDE`，还有各个型号。完整列表见 [architecture.md](../references/architecture.md#环境变量)。

### 6. 存五个密钥

先生成访问密码，存进密码管理器，这就是以后登录用的那一串。Windows 上没有 `openssl` 的话，用密码管理器生成一个 32 位以上的随机密码也行：

```bash
openssl rand -hex 32
```

然后逐个存。每条命令都会停下来等你粘贴，粘贴时屏幕上只显示星号：

```bash
npx wrangler secret put APP_ACCESS_KEY
```

第一次会问 `There doesn't seem to be a Worker called "speaking-scoring". Do you want to create a new Worker with that name and add secrets to it?`，选是。

下面这个不用记，直接生成、直接存进去：

```bash
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET
```

```bash
npx wrangler secret put AZURE_SPEECH_KEY
```

```bash
npx wrangler secret put OPENAI_API_KEY
```

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```

看看存齐了没有（只列名字，不显示内容）：

```bash
npx wrangler secret list
```

`APP_ACCESS_KEY` 和 `SESSION_SECRET` 都至少要 32 个字符。太短等于没设，谁都登录不了。

### 7. 检查和部署

把 Azure 的语音组件复制到自己站上。**漏了这步就不能识别：**

```bash
npm run sdk
```

跑一遍测试。没加过题，应该 57 项全过；加过题，会有[上面说的那 2 项](#3-换成自己的题)失败，别的都要通过：

```bash
npm test
```

再做一次预检，它只打包检查，不会发布：

```bash
npx wrangler deploy --dry-run
```

部署：

```bash
npx wrangler deploy
```

第一次用 Workers 的账号，会问 `Would you like to register a workers.dev subdomain now?`，选是，再给自己起一个名字。部署完，终端会显示网址，形如 `https://speaking-scoring.你的名字.workers.dev`。刚上线的一两分钟里可能打不开，等一下再试。

网址谁都能打开，但不登录只看得到登录页，看不到题目、答案和成绩。例外是页面代码和 `public/images/` 里的题图：它们是普通的公开文件，知道地址就能直接打开。

### 8. 上线后验一次

1. 打开网址，用访问密码登录。
2. 打开 `/api/speaking/claude-check`，`modelLookup.ok` 和 `requestShape.ok` 都应该是 `true`。这一步免费。
3. 录一段真的朗读题，看到分数。
4. 再录一道看图题。它会用到所有服务，最能说明问题。
5. 打开“识别文字与逐词回听”，确认没有写“听写模型这次没听成”。写了，说明 OpenAI 那边有问题，分数是用备用办法算的。
6. 到各家后台看实际花了多少。

第 3、4 步会花钱。**看到真的分数，才算部署成功。**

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
| “AI 评分还没有开启” | `SCORING_ENABLED` 不是 `"true"`，或缺 Azure、OpenAI 密钥 | 用 `secret list` 看缺哪个 |
| “发音组件没有加载成功” | 部署前漏了 `npm run sdk` | 跑一次，重新部署 |
| “发音服务暂不可用” | Azure 密钥不对，或地区没对上 | 核对密钥和 `AZURE_SPEECH_REGION` |
| 每次都是“声音待核对：录音处理没有正常完整结束。” | `public/_headers` 里的地区没改 | 改成和 `AZURE_SPEECH_REGION` 一样 |
| 页面说“服务出错了，请稍后再试。”，日志里有 `no such table` | 没对线上建表 | `npx wrangler d1 migrations apply DB --remote` |
| 交录音时页面说“评测结果没有完整传回来”，日志里有 `Exceeded CPU Limit` | 超出免费版的 CPU 时间 | 看[已知问题第 1 条](#已知问题) |
| “Claude 内容服务暂不可用（401）” | 密钥过期或贴错 | 打开 `/api/speaking/claude-check` 看 |
| 总是写“听写模型这次没听成” | OpenAI 密钥、余额或型号有问题 | 看括号里的原因 |

看线上的实时日志：运行下面这条，再去页面上评一次，出错信息会打印在终端里。

```bash
npx wrangler tail
```

---

## 第四部分：接进已有网站

不用整个照搬，登录和题库用你原来的。

**1. 复制文件。** `public/shared/`、`public/client/`、`src/scoring/`、`src/lib/http.js`、`migrations/`、`test/`，以及 `scripts/copy-speech-sdk.mjs`。

`/client/capture-worklet.js` 和 `/vendor/speech-sdk.js` 这两个地址写死在代码里。放到别的目录，要改 `live-take.js` 和 `speech-service.js`。

**2. 服务器接上三个函数。**

```js
import { createScoringApi } from './scoring/api.js';
import { HttpError, json } from './lib/http.js';

const scoring = createScoringApi({
  getAccount,  // (request, env) → { id, isOwner } 或 null，用你自己的登录
  findTask,    // (type, id) → 题目材料，格式同上；没有就返回 null
  loadImage,   // (task, env, request) → 题图的 Response
});

// 在你自己的入口里：
if (scoring.isScoringPath(pathname)) {
  try {
    return await scoring.handle(request, env);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    throw error;
  }
}
```

**3. 页面接上录音和评分。** 最小的样子：

```js
import { prepareLiveTake } from '/client/live-take.js';
import { runScoring } from '/client/scoring-client.js';
import { renderResult } from '/client/result-view.js';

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

await runScoring({
  taskType: 'ra', questionId: 'my-first', live: take,
  getBlob: async () => new Blob(parts, { type: recorder.mimeType }),
  onStage: text => { statusLine.textContent = text; },
  onResult: result => { box.innerHTML = renderResult(result); },
  onCheckpoint: record => { /* 存下来，断网后交给 resumeScoring() */ },
});
```

成绩单里的回听按钮带着 `data-from` 和 `data-to`（秒），点击后从哪里播到哪里要自己接，照 `public/app.js` 的 `play` 抄就行。

**4. 放行两样东西。** 内容安全策略加上 `connect-src wss://<地区>.stt.speech.microsoft.com` 和 `media-src blob:`；权限策略允许麦克风。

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
| 用哪个型号 | 环境变量 `LISTEN_MODEL`、`CLAUDE_MODEL`、`BACKUP_MODEL`、`REVIEW_MODEL`，不用改代码 |
| 每天次数 | 环境变量 `DAILY_LIMIT` |

照这个顺序改：

1. **一次只改一样。**
2. **换版本号。** 总规则是 `policy.js` 的 `RUBRIC_VERSION`，各份提示词在 `versions.js` 的 `POLICY`。不换，新旧成绩混在一起就分不清了。
3. **跑 `npm test`。** 改了提示词，指纹测试会失败，这是提醒。确认是有意改的，再把新指纹填进去。
4. **用同一批录音对比。** 至少 20–30 段，高低分都有，新旧各评一遍，逐条看分歧。同一段先评两遍，弄清模型自己的浮动有多大；差别小于浮动，就不算变好。

第 4 步要真花钱，但省不掉：离线测试证明不了“评得更准”。

换模型还要多看一眼：听写模型必须能直接收音频，并支持按固定结构输出；内容模型要能看图，不然看图题评不了。

---

## 已知问题

都是写这份说明时核对出来的，还没有改。

1. **Cloudflare 免费版很可能不够用。** 免费版每个请求只给 10 毫秒 CPU 时间。交录音那一步，光是把 base64 还原成声音就要很久：40 秒录音，本机实测约 100 毫秒，其他步骤合计约 10 毫秒。偶尔超一点没事，经常超就会被中断（错误编号 1102）。
   两个办法：升级到 Workers 付费版（每月 5 美元起）；或者改 `src/scoring/evidence-store.js` 里 `Uint8Array.from(atob(pcm), …)` 那一行，换成普通循环，同样的录音本机实测约 3 毫秒。改完仍然贴着 10 毫秒的线，长录音还是建议用付费版。
2. **自己在 Claude 后台设的花费上限，到顶后不会停，会换到 OpenAI 继续评。** 原因是 Claude 对“自己设的上限”返回 400，程序只认得 402 和平台档位的上限。OpenAI 的花费上限到顶，会显示成“暂不可用（429）”，看起来像请求太频繁。两边都设上限，就不会超支。
3. **内容待核对时，页面不写具体原因。** 只显示“内容或输入待核对”，具体原因存在数据库里，[查法在这里](usage.md#查具体原因)。
4. **交录音时断网，要等 10 分钟才能重评同一段录音。** 这 10 分钟里重新点，会被当成上一轮还在评；页面却提示“请重新评测”。
5. **读 2020–2029 这些年份，会被当成重复。** 比如 twenty twenty，会出现在“可以回听的位置”里。只有听写模型没用上、改用备用公式时，才会多扣一点流利度。
6. **演示模式里“重新评测”不能用**，会提示发音组件没有加载成功。用“用示例录音试流程”再来一遍就行。
7. **评分时关掉页面，这一轮可能白评。** 页面一断开，Cloudflare 可能取消服务器上正在跑的请求。录音不会丢，[恢复办法在这里](usage.md#中途断了接着评)。
8. **加了自己的题，`npm test` 会有 2 项失败。** 原因见[换成自己的题](#3-换成自己的题)。因为测试没全过，`npm run check` 也会停在测试那一步，所以上面把测试和预检分成了两条命令。
