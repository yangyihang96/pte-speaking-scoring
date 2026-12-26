# 系统结构

目录：一次评分怎么走 · 文件地图 · 接口 · 状态和断点续评 · 数据表 · 环境变量 · 接进已有网站 · 声音去了哪里

## 一次评分怎么走

```
浏览器                                   Worker                          外部服务
① 开口：麦克风 → 16 kHz 单声道 ─────────────────────────────────────→ Azure：边录边识别
   同一份声音留在本机，算出 SHA-256        （授权先从 /token 取）
② 停录：约 1 秒拿到完整识别结果
③ /start   登记：谁、哪题、哪段录音 ────→ 查次数、查重复、存题目快照
④ /speech  录音 + 识别事件 ────────────→ 重算哈希和时长，重做证据检查
                                         算 Azure 档位
                                         整段录音 ─────────────────→ 听写模型：逐字听写 + 两项档位
⑤ /content 听写文字 ───────────────────→ 判档（judge.js）─────────→ Claude → 必要时另一家复核、裁定
                                         本地核对引述和依据，存结果
⑥ 页面用 policy.js 合成总分
```

几条贯穿全程的原则：

- **浏览器交上来的都不可信**：哈希、时长、证据检查、档位，服务器全部重算。
- **密钥不出服务器**：浏览器只拿约 10 分钟有效的 Azure 授权。
- **一段录音只识别一次、只听一次**：断网重发、改文字重评都沿用已存的证据。
- **宁可不出分，也不出说不清依据的分**：每次失败都有写得明白的原因。
- **两边算的是同一份代码**：`public/shared/` 由浏览器和 Worker 一起用，不需要构建步骤。

边录边识别失败时，改用整段识别：先试不限速的“快速通道”，结果不完整再用标准速度重来。

## 文件地图

| 位置 | 内容 |
|---|---|
| `public/shared/policy.js` | 题型表、34/28/28、总分、RA 真考试分。**计分的唯一来源** |
| `public/shared/speech-evidence.js` | 证据检查 |
| `public/shared/speech-bands.js` | 由 Azure 音素、停顿算两项档位 |
| `public/shared/text-alignment.js` | 逐词对齐、RA 读到哪里 |
| `public/shared/number-reading.js` | 数字读法核对 |
| `public/shared/audio-activity.js` | 只看能量判断哪里在说话 |
| `public/client/live-take.js`、`capture-worklet.js` | 边录边识别 |
| `public/client/speech-service.js` | Azure SDK、整段识别、快速通道 |
| `public/client/scoring-client.js` | 评分流程：`runScoring`、`resumeScoring`、`rescoreContent` |
| `public/client/result-view.js`、`take-store.js` | 成绩单 HTML、本机存录音 |
| `src/scoring/api.js` | 接口、限额、防重复 |
| `src/scoring/evidence-store.js`、`listen.js` | 收录音、听写模型 |
| `src/scoring/content.js`、`judge.js`、`reading.js`、`checks.js` | 内容评分、定档流程、RA/RS、本地核对 |
| `src/scoring/prompts.js`、`schemas.js`、`versions.js` | 说明、输出结构、版本号和型号 |
| `src/scoring/providers.js` | 三家服务的请求和失败归类 |
| `src/materials.js` | 样题（自编）。换成自己的题库 |
| `src/lib/auth.js` | 单人登录，可换成已有账号系统 |
| `src/dev/`、`public/dev/` | 假服务和假录音，只给测试和本机演示用 |

## 接口

都在 `/api/speaking/` 下，要登录，默认只给站主用，POST 必须来自同一个网站。

| 接口 | 收 | 回 |
|---|---|---|
| GET `status` | — | `enabled`、`todayRemaining`、`reason` |
| GET `claude-check` | — | Claude 密钥、型号、请求格式是否正常（免费，不生成内容） |
| POST `token` | `{}` | `token`、`region`、`azureMonth{usedSeconds,limitSeconds}` |
| POST `start` | `scoringPolicy, evidenceVersion, requestId, taskType, questionId, duration, audioHash`，可加 `tokenless` 或 `contentOnly + previousJobId` | `id`，可能带 `token`；重复请求回 `resume` 或 `cached` |
| POST `speech` | `id, pcm(base64), events, processing` | 声音证据（含 `soundBands`、`transcript`、`listen`） |
| POST `content` | `id, transcript`；用户改过的加 `transcriptSource:'manual', transcriptConfirmed:true` | 内容结果（`contentBand`、`decision`、`claims`…） |
| POST `result` | `id` 或 `requestId` | 已存的全部结果，绝不触发新的调用 |

`resume` 表示服务器已经有这一轮了，改用 `result` 读，不要重交。

## 状态和断点续评

`speech`（等声音）→ `content`（正在评内容）→ `complete`；出错是 `failed`；连授权都没拿到是 `unstarted`，不占次数。

- 评测编号由“账号 + 请求编号”算出来，同一个请求重发多少次都是同一轮。
- 同一段录音 10 分钟内正在评，再点一次会接到那一轮，不会评两遍。
- 限额、查重复、占位写在同一条 SQL 里，两个标签页同时点也不会超。
- 内容失败后恢复：沿用声音证据另开一轮，只重评内容。

## 数据表

`migrations/0001_speaking_scores.sql` 里五张表：评测、声音证据、题目快照、图片快照、各家原始回复。

- “为什么没出分”先查 `speaking_provider_responses` 里 `provider` 以 `-error` 结尾的行。
- 图片快照最占地方（每评一次看图题就存一份）。题图不常改的话，可以只留 `input.imageHash`。

## 环境变量

密钥（用 `wrangler secret put` 存，不写进文件，也不要打印出来）：`APP_ACCESS_KEY`、`SESSION_SECRET`、`AZURE_SPEECH_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`。

普通设置：

| 名字 | 默认 | 作用 |
|---|---|---|
| `SCORING_ENABLED` | — | 必须是 `"true"` 才会评分，相当于总开关 |
| `AZURE_SPEECH_REGION` | `australiaeast` | 改了要同步改 `public/_headers` 里的地址 |
| `DAILY_LIMIT` | 200 | 每天最多评多少次 |
| `CLAUDE` | — | 设成 `off` 就不用 Claude |
| `CONTENT_PROVIDER` | — | 设成 `openai` 就先用 OpenAI 评内容 |
| `LISTEN` | — | 设成 `off` 就不用听写模型，只按 Azure |
| `LISTEN_MODEL` `CLAUDE_MODEL` `BACKUP_MODEL` `REVIEW_MODEL` 及对应的 `_EFFORT` `_TIER` | 见 `versions.js` | 换型号不用改代码 |

## 接进已有网站

1. 复制 `public/shared/`、`public/client/`、`src/scoring/`、`src/lib/http.js`、`migrations/`、`test/`。
2. 在自己的入口里建一次接口：

   ```js
   const scoring = createScoringApi({ getAccount, findTask, loadImage });
   if (scoring.isScoringPath(pathname)) return scoring.handle(request, env);
   ```

   - `getAccount(request, env)` 返回 `{ id, isOwner }` 或 `null`。
   - `findTask(type, id)` 返回题目材料，格式见 [materials.md](materials.md)。
   - `loadImage(task, env, request)` 返回题图的 `Response`。
   - 接口抛 `HttpError` 时，入口要接住并按 `error.status` 回 JSON（照 `src/worker.js`）。
3. 页面照 `public/app.js` 接：录音时 `prepareLiveTake`，停录后 `runScoring`，用 `renderResult` 显示。
4. 内容安全策略加上 `connect-src wss://<地区>.stt.speech.microsoft.com`、`media-src blob:`，权限策略允许麦克风。

不用 Cloudflare 也行：接口只用标准的 `Request`、`Response`、`fetch` 和一个 D1 样子的数据库对象（`prepare().bind().first()/run()`）。`test/helpers.mjs` 里的 `memoryD1` 就是用 Node 自带 SQLite 做的，照着改成写文件的版本即可。

**给多人用之前**：现在只认站主，次数是按账号算的，但花费没有按人封顶。先加上按人限额和花费上限，再把 `isOwner` 那一关放开。

## 声音去了哪里

- 录音发给 Azure（识别）和 OpenAI（听写，`store: false`）；Claude 只收到文字和题图。
- 服务器不存录音，只存词、时间、分数和各家的原始回复。录音留在用户浏览器的 IndexedDB 里。
- 给别人用之前，要在页面上把这几点说清楚。
