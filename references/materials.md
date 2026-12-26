# 题目材料怎么准备

`src/materials.js` 里是自编的样题。换成自己的题库时，保持字段不变就行。

## 字段

| 字段 | 哪些题要 | 说明 |
|---|---|---|
| `type`、`id`、`title` | 全部 | `type:id` 唯一，`id` 里别用冒号 |
| `source` | 除 DI 外 | 完整原文。RL 是讲座文字稿，SGD 是三人对话，RTS 是情景 |
| `sentence` | RA | 第一句，必须和 `source` 开头一字不差；有它才能“读到哪评到哪” |
| `answer` | ASQ | 标准答案 |
| `entries` | 数字专项 | `{ id, display, reading, category }`，如 `40%` / `forty percent` |
| `image`、`facts` | DI | 图片路径（png / jpeg / webp）和图片要点。图控制在 1 MB 以内：接口最多收 1.5 MB，但转成 base64 会涨三分之一，接近上限时可能存不进 D1 |
| `notes` | 没有原文的 SGD | 预测的发言笔记，评出来的是估分 |
| `sampleAnswer` | 可选 | 只给演示模式用，不送给评分模型。不写就没有“用示例录音试流程”这个按钮，别的功能不受影响 |

只有 `publicTasks()` 返回的字段会发到浏览器。答案、图片要点、预测笔记必须留在服务端。

**没有可靠原文就不评内容**：范文、参考笔记不能冒充原文。唯一例外是 SGD 的 `notes`，而且页面必须标“估分”。

每次评测都会存一份题目快照，以后改题库不影响旧成绩。

## 看图题：先把图片要点做好

评分前离线做一次，人工核对，比每次让模型现看图更快、更省、更稳。每张图一份：

```json
{
  "title": "How residents of Riverton travel to work",
  "figureType": "bar",
  "overview": "Grouped bar chart comparing four ways of travelling to work in 2020 and 2025.",
  "elements": ["Car: 58% in 2020, 44% in 2025"],
  "keyFacts": ["Car use falls by 14 percentage points, the largest change."],
  "units": "percent of residents",
  "unreadable": [],
  "revision": "内容的 sha256 前 12 位",
  "reviewedBy": "谁核对的"
}
```

- `figureType`：bar、line、pie、table、map、process、diagram、photo、mixed。
- `elements` 最多 30 条，`keyFacts` 3–10 条（4–8 条最好），用英文写。
- **只写图上看得见的**。小字放大再认；认不出的写进 `unreadable`，不要猜。
- 和网上的参考答案不一致时，以图为准。以前 150 张图里有 49 张的参考答案和图对不上，17 张有认不清的地方。
- 去掉第三方水印后再用；图片来源和版权自己确认。
- 每条数值分清：印在图上的 / 从坐标轴估读的 / 只能定性说的 / 看不清的。

做法：让能看图的模型先抽一遍，再换一个模型或人逐条对图复核，有分歧的放大看。改了要点就更新 `revision`，成绩里会记下当时用的是哪一版。

## 版权

官方题、机构预测题、教学视频文字稿都有版权。自己练习用的题库不要打包进公开仓库、公开网站或分享出去的 skill；这个 skill 里只有自编样题。
