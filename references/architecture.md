# 系统结构

目录：一次评分怎么走 · 文件地图 · 接口 · 状态和断点续评 · 数据表 · 环境变量 · 接进已有网站 · 声音去了哪里

## 一次评分怎么走

下面是默认的三家分工。只用 gpt-6.3-astra 的走法（`SCORING_MODE=astra`）见 [astra-only.md](astra-only.md)：没有 ①，④ 一次请求就把听写、声音、内容都带回来，⑤ 只剩本地核对。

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
| `public/client/result-view.js`、`marked-text.js` | 批改那一栏的 HTML；停顿、发音、对错标在原话的哪个词上 |
| `public/client/take-store.js` | 本机存录音 |
| `public/ui/` | 录音条、分数滚动、点词的小条、便签、换题面板、拖录音文件，各一个文件，和评分无关 |
| `scripts/build-vendor.mjs` | 把 NumberFlow、Floating UI 打包进 `public/vendor/`，`npm install` 时自动跑；缺了也能用，只是分数不滚、小条不避边 |
| `src/scoring/api.js` | 接口、限额、防重复 |
| `src/scoring/evidence-store.js`、`listen.js` | 收录音、听写模型 |
| `src/scoring/astra.js`、`scripts/astra-one-call.mjs` | 只用 gpt-6.3-astra 时的评分；不搭网站、一条命令评一段录音 |
| `src/scoring/content.js`、`judge.js`、`reading.js`、`checks.js` | 内容评分、定档流程、RA/RS、本地核对 |
| `src/scoring/prompts.js`、`schemas.js`、`versions.js` | 说明、输出结构、版本号和型号 |
| `src/scoring/providers.js` | 三家服务的请求、缓存标记和失败归类 |
| `src/materials.js` | 样题（自编）。换成自己的题库 |
| `src/lib/auth.js` | 单人登录，可换成已有账号系统 |
| `src/dev/`、`public/dev/` | 假服务和假录音，只给测试和本机演示用 |

## 接口

都在 `/api/speaking/` 下，要登录，默认只给站主用，POST 必须来自同一个网站。

| 接口 | 收 | 回 |
|---|---|---|
| GET `status` | — | `enabled`、`engine`（`standard` 或 `astra`）、`todayRemaining`、`reason` |
| GET `claude-check` | — | Claude 密钥、型号、请求格式是否正常（免费，不生成内容）；只用 Astra 时回 `configured: false` |
| POST `token` | `{}` | `token`、`region`、`azureMonth{usedSeconds,limitSeconds}`；只用 Astra 时回 409 |
| POST `start` | `scoringPolicy, evidenceVersion, requestId, taskType, questionId, duration, audioHash`，可加 `tokenless` 或 `contentOnly + previousJobId`；只用 Astra 时必须加 `engine:'astra'` | `id`，可能带 `token`；重复请求回 `resume` 或 `cached` |
| POST `speech` | `id, pcm(base64), events, processing`（只用 Astra 时是 `events:[]`、`processing:{mode:'astra'}`） | 声音证据（含 `soundBands`、`transcript`、`listen`） |
| POST `content` | `id, transcript`；用户改过的加 `transcriptSource:'manual', transcriptConfirmed:true` | 内容结果（`contentBand`、`decision`、`claims`…） |
| POST `result` | `id` 或 `requestId` | 已存的全部结果，绝不触发新的调用 |

`resume` 表示服务器已经有这一轮了：先用 `result` 读。读到声音证据就接着评内容；声音证据还没存下（传录音时断了），就沿用这一轮把录音补交一次。

页面的评分规则版本或评分方式（`engine`）和服务器对不上时，`start` 回 409，请用户刷新，不占次数。

## 状态和断点续评

`speech`（等声音）→ `content`（正在评内容）→ `complete`；出错是 `failed`；连授权都没拿到是 `unstarted`，不占次数。

- 评测编号由“账号 + 请求编号”算出来，同一个请求重发多少次都是同一轮。
- 同一段录音 10 分钟内正在评，再点一次会接到那一轮，不会评两遍。
- 限额、查重复、占位写在同一条 SQL 里，两个标签页同时点也不会超。
- 内容失败后恢复：沿用声音证据另开一轮，只重评内容。
- `speech`、`content` 两步都登记了 `ctx.waitUntil`：用户关掉页面后，Cloudflare 最多再让它跑 30 秒，多数能跑完存下。
- 停在 `content` 超过 5 分钟，按 `failed` 返回，写明“上次评内容时连接断开了”，恢复时只重评内容。

## 数据表

`migrations/0001_speaking_scores.sql` 里五张表：评测、声音证据、题目快照、图片快照、各家原始回复。

- “为什么没出分”先查 `speaking_provider_responses` 里 `provider` 以 `-error` 结尾的行。
- 图片快照最占地方（每评一次看图题就存一份）。题图不常改的话，可以只留 `input.imageHash`。

## 环境变量

密钥（用 `wrangler secret put` 存，不写进文件，也不要打印出来）：`APP_ACCESS_KEY`、`SESSION_SECRET`、`AZURE_SPEECH_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`。只用 Astra 时，中间那个 Azure 和最后那个 Claude 都不要。

普通设置：

| 名字 | 默认 | 作用 |
|---|---|---|
| `SCORING_ENABLED` | — | 必须是 `"true"` 才会评分，相当于总开关 |
| `AZURE_SPEECH_REGION` | `australiaeast` | 改了要同步改 `public/_headers` 里的地址 |
| `SCORING_MODE` | — | 设成 `astra` 就只用 gpt-6.3-astra，见 [astra-only.md](astra-only.md) |
| `ASTRA_MODEL` `ASTRA_EFFORT` `ASTRA_TIER` | gpt-6.3-astra、low、default | 只在上面那种方式下起作用 |
| `DAILY_LIMIT` | 200 | 每天最多评多少次（按 UTC 日算） |
| `CLAUDE` | — | 设成 `off` 就不用 Claude |
| `CONTENT_PROVIDER` | — | 设成 `openai` 就先用 OpenAI 评内容 |
| `LISTEN` | — | 设成 `off` 就不用听写模型，只按 Azure |
| `LISTEN_MODEL` `LISTEN_EFFORT` `LISTEN_TIER` | gpt-6.3-astra、low、default | 听录音；型号必须能直接收音频 |
| `CLAUDE_MODEL` `CLAUDE_EFFORT` | claude-haiku-5-5、medium | 内容首评、朗读差异判断。换成 Sonnet、Opus 时写 low 就够 |
| `BACKUP_MODEL` `BACKUP_EFFORT` `BACKUP_TIER` | gpt-6.2-sol、low、default | 没有 Claude 或它连不上时的首评 |
| `REVIEW_MODEL` `REVIEW_TIER` | gpt-6.2-sol、default | 5–6 档和 0 档的复核、裁定 |

`_TIER` 写成 `fast` 是同一个模型处理得快一些，价格两倍。选哪个型号、比过的数据，见 [providers.md](providers.md#用哪个型号)。

## 接进已有网站

1. 复制 `public/shared/`、`public/client/`、`src/scoring/`、`src/lib/http.js`、`migrations/`、`test/`。
2. 在自己的入口里建一次接口：

   ```js
   const scoring = createScoringApi({ getAccount, findTask, loadImage });
   if (scoring.isScoringPath(pathname)) return scoring.handle(request, env, ctx); // ctx 是 Worker 的第三个参数
   ```

   - `getAccount(request, env)` 返回 `{ id, isOwner }` 或 `null`。
   - `findTask(type, id)` 返回题目材料，格式见 [materials.md](materials.md)。
   - `loadImage(task, env, request)` 返回题图的 `Response`。
   - `ctx` 不传也能跑，但用户关掉页面时，正在评的那一步可能被中断，花了钱没存下。
   - 接口抛 `HttpError` 时，入口要接住并按 `error.status` 回 JSON（照 `src/worker.js`）。
3. 页面照 `public/app.js` 接：录音时 `prepareLiveTake`，停录后 `runScoring`，用 `renderResult` 显示，状态行用 `outcome`。成绩单的样式在 `public/style.css` 的“三、批改”；能点的词带 `data-from`、`data-to`、`data-tip`，点击照 `press`、`play` 接。只用 Astra 时不要 `prepareLiveTake`，给 `runScoring` 传 `engine: 'astra'`（从 `/api/tasks` 或 `status` 读）。
4. 内容安全策略加上 `media-src blob:`（回听要用）、`img-src data:`（✓、✗ 这些记号），权限策略允许麦克风。三家分工还要加 `connect-src wss://<地区>.stt.speech.microsoft.com`；用了分数滚动的，`style-src` 照 `public/_headers` 加那串哈希，换 NumberFlow 版本时跑 `npm run vendor` 会提醒改。

不用 Cloudflare 也行：接口只用标准的 `Request`、`Response`、`fetch` 和一个 D1 样子的数据库对象（`prepare().bind().first()/run()`）。`test/helpers.mjs` 里的 `memoryD1` 就是用 Node 自带 SQLite 做的，照着改成写文件的版本即可。

**给多人用之前**：现在只认站主，次数是按账号算的，但花费没有按人封顶。先加上按人限额和花费上限，再把 `isOwner` 那一关放开。

## 声音去了哪里

- 录音发给 Azure（识别）和 OpenAI（听写，`store: false`）；Claude 只收到文字和题图。只用 Astra 时，录音、文字、题图都只发给 OpenAI。
- 服务器不存录音，只存词、时间、分数和各家的原始回复。录音留在用户浏览器的 IndexedDB 里。
- 给别人用之前，要在页面上把这几点说清楚。
