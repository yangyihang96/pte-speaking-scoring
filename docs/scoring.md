# 打分参考

这份说明回答三个问题：一道题的分怎么算出来，每一档长什么样，什么会扣分、什么不会。

> **这是练习参考分，不是官方分。** Pearson 没有公布单题怎样换算成 90 分制，换算方法是这个项目自己定的，也没有对照过真人评分或官方成绩。

不管用三家分工，还是[只用 GPT-6.3 Astra](astra.md)，标准和公式都是下面这一套，不同的只是由谁来判。

- [先看结论](#先看结论)
- [总分怎么合成](#总分怎么合成)
- [速查表](#速查表)
- [自己动手打一次分](#自己动手打一次分)
- [发音：0–5 档](#发音05-档)
- [流利度：0–5 档](#流利度05-档)
- [开放题的内容：0–6 档](#开放题的内容06-档)
  - [DI 看图说话](#di-看图说话)
  - [RL 复述讲座](#rl-复述讲座)
  - [SGD 总结小组讨论](#sgd-总结小组讨论)
  - [RTS 情景回应](#rts-情景回应)
  - [想往上走一档，补什么](#想往上走一档补什么)
- [RA 朗读：数错词](#ra-朗读数错词)
- [RS 跟读：数错词](#rs-跟读数错词)
- [ASQ 短问答和数字专项](#asq-短问答和数字专项)
- [扣和不扣，一张表](#扣和不扣一张表)
- [一个分数是怎么定下来的](#一个分数是怎么定下来的)
- [没有听写模型时，声音怎么打分](#没有听写模型时声音怎么打分)
- [哪些照官方，哪些是自己定的](#哪些照官方哪些是自己定的)
- [几种常见说法，这里不收](#几种常见说法这里不收)

## 先看结论

- **每题满分 90 = 内容 34 + 发音 28 + 流利度 28。**
- **三项里任何一项升一整档，总分多 5–6 分。** 发音和流利度一起升一档，多 10–12 分。
- **看图、复述、讨论、情景这四种开放题**，内容分高低主要看有没有讲清关系和重点，不看说了多长、念了几个数。
- **朗读和跟读**就是数错词：换词、漏词、多词，各算一处。
- **短问答和数字专项**只看对错，声音不计分。
- **单次差几分说明不了什么。** 声音档位由模型听出来，同一段录音再评一次也可能浮动；早期用的听评模型差过整整一档，也就是 5–6 分。要看多次的趋势。

## 总分怎么合成

| 部分 | 换算 | 满分 |
|---|---|---|
| 内容 | `round(34 × 原分 ÷ 满分)` | 34 |
| 发音 | `round(28 × 档位 ÷ 5)` | 28 |
| 流利度 | `round(28 × 档位 ÷ 5)` | 28 |
| 总分 | 三个取整后的数相加 | 90 |

例：内容 4 / 6，发音 3.6 / 5，流利度 3.4 / 5。

<img src="img/score-parts.png" width="860" alt="90 分分成内容 34、发音 28、流利度 28 三段，按 4/6、3.6/5、3.4/5 各填到 23、20、19，合计 62">

```
内容    round(34 × 4 ÷ 6)   = 23
发音    round(28 × 3.6 ÷ 5) = 20
流利度  round(28 × 3.4 ÷ 5) = 19
总分    23 + 20 + 19        = 62
```

同一套公式，用在每种题上是这样。声音都假设是 3.6 和 3.4，也就是 20 + 19 = 39 分：

| 题型 | 内容怎么得来 | 内容分 | 总分 |
|---|---|---|---|
| 看图、复述、讨论、情景 | 判为 4 档，满分 6 | round(34 × 4 ÷ 6) = 23 | 62 |
| 朗读 | 24 个词错 1 个，原分 23 / 24 | round(34 × 23 ÷ 24) = 33 | 72 |
| 跟读 | 10 个词说对 9 个，原分 2 / 3，这里按满分算 | 34 | 73 |
| 短问答 | 答对，1 / 1 | round(90 × 1 ÷ 1) = 90 | 90，不看声音 |
| 数字专项 | 5 个对 4 个 | round(90 × 4 ÷ 5) = 72 | 72，不看声音 |

34、28、28 是这样来的：官方对开放题按内容 6、发音 5、流利度 5 给原始分，把 90 按 6 : 5 : 5 分开取整。

两个例外：

- **内容 0 分，整题 0 分。** 这一条照官方。
- **ASQ 和数字专项**没有声音分，总分是 `round(90 × 原分 ÷ 满分)`。

## 速查表

### 内容档换成分

| 内容档（满分 6） | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|---|
| 分数 | 0 | 6 | 11 | 17 | 23 | 28 | 34 |

### 声音档换成分

发音、流利度各查一次。档位可以有一位小数。

| 声音档（满分 5） | 0 | 0.5 | 1 | 1.5 | 2 | 2.5 | 3 | 3.5 | 4 | 4.5 | 5 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 分数 | 0 | 3 | 6 | 8 | 11 | 14 | 17 | 20 | 22 | 25 | 28 |

### 总分：DI、RL、SGD、RTS

<img src="img/score-heatmap.png" width="860" alt="内容档和声音档配出来的总分表，颜色越深分越高">

怎么看：先找内容是几档那一行，再找发音和流利度大概几档那一列。发音和流利度不一样时，取中间的那一列，误差在一两分以内。

同样的数，写成表：

| 内容档 ＼ 两项声音 | 1 | 2 | 2.5 | 3 | 3.5 | 4 | 4.5 | 5 |
|---|---|---|---|---|---|---|---|---|
| **1** | 18 | 28 | 34 | 40 | 46 | 50 | 56 | 62 |
| **2** | 23 | 33 | 39 | 45 | 51 | 55 | 61 | 67 |
| **3** | 29 | 39 | 45 | 51 | 57 | 61 | 67 | 73 |
| **4** | 35 | 45 | 51 | 57 | 63 | 67 | 73 | 79 |
| **5** | 40 | 50 | 56 | 62 | 68 | 72 | 78 | 84 |
| **6** | 46 | 56 | 62 | 68 | 74 | 78 | 84 | 90 |

最右一列也是每个内容档的上限。内容停在 4 档，声音再好也只有 79。

### 想到某个分，声音至少要几档

假设发音和流利度同一档：

| 目标总分 | 内容 2 | 内容 3 | 内容 4 | 内容 5 | 内容 6 |
|---|---|---|---|---|---|
| **50** | 3.5 | 3.0 | 2.5 | 1.9 | 1.4 |
| **58** | 4.2 | 3.7 | 3.2 | 2.6 | 2.1 |
| **65** | 4.8 | 4.2 | 3.7 | 3.4 | 2.8 |
| **73** | 到不了 | 5.0 | 4.4 | 4.1 | 3.5 |
| **79** | 到不了 | 到不了 | 5.0 | 4.6 | 4.1 |
| **85** | 到不了 | 到不了 | 到不了 | 到不了 | 4.6 |

这是练习分的换算，不能当成真考试的达标线。

## 自己动手打一次分

不开程序，也可以照这份说明给自己打分。做过一次，就知道成绩单上每个数是怎么来的，也看得出机器有没有判错。用下面这段复述题的回答当例子，假设录音 38 秒：

> The lecture talks about the shipping container. Before, loading a ship takes a week because people carry the boxes by hand. Then they use steel boxes with the same size. It can go on truck and ship and train. So it is faster and the cost is low. But some workers lost their jobs.

**第 1 步：写下实际说了什么。** 逐字写，um、重复、说错的都写。内容分全靠这段字。

**第 2 步：判内容。** 打开[复述讲座的表](#rl-复述讲座)，三条线索一条一条看：

| 线索 | 看到了什么 | 最贴近哪一档 |
|---|---|---|
| 听懂了多少 | 主线都有：靠人搬、统一的钢箱、变快变便宜、有人失业。漏了港口和“好处不均”的结论 | 4 |
| 语言 | 够用，时态不稳，多是短句 | 4 |
| 衔接和条理 | 顺序对，连接词只有 so、but | 4 |

三条都贴近 4，再和 5 比一次：5 要“一些重要细节”和“不费力就能跟上”，不够。定 4 档，内容分 23。

**第 3 步：听声音，判发音。** 只听音，不管说得对不对。假设多数词清楚，container 的重音总是读错，几个词尾的 t、d 没有。对照[发音表](#发音05-档)，“多数音正确，个别辅音总是漏掉”是 3 档，比 3 好一点，给 3.4，换成 19 分。

**第 4 步：判流利度。** 从头听一遍，数两样东西：犹豫、重复、重新起句一共几次；有没有长停顿。假设中间卡了两次，没有长停顿。对照[流利度表](#流利度05-档)，4 档最多允许一次，所以是 3 档，断句还算自然，给 3.2，换成 18 分。

**第 5 步：相加。** 23 + 19 + 18 = 60。

自己打的和机器给的，差一档以内都算正常。差得更多，就回到第 1 步，看机器写的文字和你写的一不一样：多数分歧是从那里来的。

## 发音：0–5 档

官方逐档细则在评分指南第 45 页。下面是转述：

| 档 | 听起来是什么样 |
|---|---|
| **5** | 元音、辅音都好懂；连读、省音自然；词重音全对，句子重音也恰当 |
| **4** | 清楚；有几处轻微走样，不影响听懂；常用词的重音都对，句子重音大体合理 |
| **3** | 多数音正确；有些固定的错误，让几个词听不清；个别辅音在某些位置总是走样、漏掉或读错 |
| **2** | 有些音一直读错；至少三分之二听得懂，但要先适应口音；辅音常漏，几个辅音连在一起会被简化；有些词重音错 |
| **1** | 很多音读错，口音重到干扰理解；大约三分之一的词难懂；重音方式不像英语，会多出或少掉音节 |
| **0** | 听起来像另一种语言；一半以上可能听不懂；好几个词的音节数不对 |

听自己的录音时，按这个顺序查。这是给中文母语的人列的自查单，不是官方清单：

1. **有没有词完全听不懂。** 有好几个，就到不了 4。
2. **词尾的音还在不在。** worked 的 t、changes 的 s、world 的 d，漏得多就偏向 3。
3. **重音对不对。** `deVELopment`、`eCOnomy` 这类长词，重音错了，别人要愣一下才听得懂。
4. **有没有多出来的音节。** `student` 读成 `si-tu-den-te`，属于“音节数不对”，对档位影响很大。
5. **几个总是错的音。** th 读成 s，v 读成 w，l 和 r 不分。每次都错，算“固定的错误”；偶尔一次，算轻微走样。

## 流利度：0–5 档

官方逐档细则在第 46 页。下面是转述：

| 档 | 听起来是什么样 |
|---|---|
| **5** | 节奏和断句都顺；没有犹豫、重复、重新起句，也没有把音偷懒省掉 |
| **4** | 节奏可以接受，断句和重读合适；犹豫、重复、重新起句最多一次 |
| **3** | 语速可以，但不太匀；犹豫可能不止一次，不过多数词是连成短语说的；重复很少；没有长停顿，也不是一顿一顿 |
| **2** | 不匀，或一顿一顿；至少有一处能连着说三个词；犹豫、重复、重起不超过两三次；长停顿最多一次 |
| **1** | 断句不规则；一个音节一拍，或多次犹豫、重复、重起，断断续续；长句里可能有一两次长停顿 |
| **0** | 又慢又吃力，几乎没有断句；多数词是一个一个蹦出来的，可能不止一次长停顿 |

听自己的录音时，数两样东西就能大致定位：

- **犹豫、重复、重新起句一共几次。** 0 次才可能到 5；最多 1 次才可能到 4。
- **有没有长停顿。** 3 档要求没有，2 档允许一次。所以一次长停顿的影响，比几个小犹豫大。

### 这个项目给模型的听评规则

听写模型拿到的是上面两张表的短版，另外写明了几条容易误判的地方：

- 意群之间停一下是正常断句，意群中间卡住才算犹豫。
- 一个词一个词地蹦，或每个音节一样长，即使没有停顿也会拉低流利度。
- 口音本身不降档，看的是一般人听不听得懂，以及重音对不对。
- 说得快但清楚，不扣；说得慢，不加分。
- 数字多的地方自然会慢；录音末尾的空白不算犹豫。
- 介于两档之间时，可以给一位小数，例如 3.5。官方只有整数档，小数是这里自己加的。

## 开放题的内容：0–6 档

四种开放题都看几条线索。判档的步骤是：

1. 先把说出来的每件事拿去和图或原文核对：对、错、还是说不准。
2. 每条线索单独看。
3. 选整体最贴近的一档，再和上下两档比一次。
4. **5 档和 6 档要每条线索都够格。** 内容全对，但同一句式从头用到尾，语言这条线索最多算 4 档，总档就上不到 5。
5. 同一个弱点不扣两次。

下面每种题先给逐档表，再给几段示例答案。

> **示例的档位怎么来的：** 示例答案是为这份说明写的，其中一段是模板自带的样题答案。由一个事先不知道预期档位的 AI（Claude Opus 5.6）照本项目的判档说明各评一次，理由也来自那次评定。没有请考官看过，也没有走线上的付费接口；真系统里 5–6 档还要另一家模型独立复核。示例里没有 3 档和 0 档。

### DI 看图说话

官方第 18–19 页。

| 档 | 描述和关系 | 语言 | 听的人能想象出什么 |
|---|---|---|---|
| **6** | 全面、准确，还把关系展开讲，有解读 | 多样、自如、精准 | 完整的画面 |
| **5** | 主要特征都准，指出了一些关系，但没展开 | 多样、恰当 | 准确的画面，缺一点小细节 |
| **4** | 有一些准确的简单描述和基本关系，主要特征未必都讲到 | 够做基本描述，会重复 | 基本的画面 |
| **3** | 多是表面描述，有小错 | 范围窄，反复用同样的简单句 | 有几个元素，拼不成整体 |
| **2** | 很少、很表面，有些错 | 词汇有限 | 费力才能想出一部分 |
| **1** | 零散的元素，或只列出几个点 | 非常受限 | 很难想象 |
| **0** | 和图有关但太少；或背的材料没有真正讲这张图；没作答、跑题 | | |

**关系比数字值钱。** 只把数字一个个念出来，没有比较、排序、升降，通常不超过 3 档。一两句准确的关系（谁最大、谁第二、涨了还是跌了、是几倍），胜过多念几组数。没有最短时长，也没有规定要说几个数。模板可以用，但模板句本身不加分，要看有没有填进这张图的准确内容。

**估读合理就算对。** 图上没标数字时，读个大概就行，不会因为少说一个 about 扣分。

下面都是这张样图的回答：

![里弗顿居民怎么上班：2020 和 2025 年四种出行方式的占比](../assets/project/public/images/riverton-commute.png)

**6 档（内容 34 分）**

> The bar chart compares how residents of Riverton travelled to work in 2020 and 2025. Driving was the leading choice in both years, but its share fell sharply, from 58 to 44 percent, which is the biggest change on the chart. Over the same period cycling doubled, from 8 to 16 percent, while bus use climbed from 22 to 27 percent and stayed in second place. Walking hardly changed, at around 12 or 13 percent. As a result, by 2025 the other three options together had overtaken the car, which suggests that commuters are gradually moving towards greener ways of getting to work.

四类全对。除了数字，还讲了变化最大的是谁、谁翻倍、谁一直第二、其余三种合计超过汽车，并由此得出推断。

**5 档（内容 28 分）**

> The bar chart compares how residents of Riverton travelled to work in 2020 and 2025. The car was the most popular choice in both years, although it dropped from 58 to 44 percent. In contrast, cycling doubled from 8 to 16 percent. The bus remained in second place and rose to 27 percent. Overall, people are moving away from cars.

关系清楚，说法有变化。漏了步行这一类，关系也没有再往下讲，所以不到 6。

**4 档（内容 23 分）**

> The bar chart shows how residents of Riverton travel to work. The car is the highest, 58 percent in 2020 and 44 percent in 2025. The bus is 22 percent in 2020 and 27 percent in 2025. The bicycle is 8 percent and then 16 percent, so it increased. On foot is 12 percent and 13 percent. In conclusion, the car is the most popular way to travel to work.

八个数字全对，比上一段还多，档位却更低：只点出“最高”和“上升”两个关系，汽车下降、公交上升都没说，句式几乎都是“某某 is 数字”。

把这两段并排看，差别一眼就看得出来：

<img src="img/di-bands.png" width="860" alt="4 档和 5 档两段回答并排，灰色标出数字，绿色标出关系：4 档有 8 个数字、关系很少；5 档只有 5 个数字、关系有 6 处">

**2 档（内容 11 分）**

> The following graph gives information about transport. According to the graph, the highest value can be found in car. The lowest value can be found in bicycle. The following items include bus and on foot. You can see from this graph that the colour is blue. In conclusion, this graph is very helpful to understand transport.

典型的套模板。只有“汽车最高、自行车最低”两处是针对这张图的，没有数字、年份和单位；“颜色是蓝色”“很有帮助”不增加内容。

**1 档（内容 6 分，接近 2 档）**

> This picture is about people and work. The car is 58. The bus is 22. There are two colours. It is very important information.

三个孤立的点，没有任何关系，听的人连这是在比较两年都听不出来。数字和类别配对正确，所以不是 0。

### RL 复述讲座

官方第 21–23 页。

| 档 | 听懂了多少，是不是自己的话 | 语言 | 衔接和条理 |
|---|---|---|---|
| **6** | 完全听懂；主要意思用自己的话自然讲出，重点具体展开 | 多样、自如、精准 | 顺序合理，衔接词用得好，很好跟 |
| **5** | 准确抓到主要意思和一些重要细节；小出入不影响大意 | 多样、恰当 | 连贯，不费力就能跟上 |
| **4** | 有一些主要意思和细节，可能几处不准，或偏向次要细节；试着用自己的话 | 够做基本描述，靠重复 | 连接不太好，要费点力 |
| **3** | 有一些意思，但不完全准，或分不清重点；可能照搬原话 | 范围窄，反复用简单表达 | 多是不相连的意思，很费力 |
| **2** | 大半不准、不完整，或漏掉主要意思；大量照搬 | 词汇有限 | 不连贯，很难跟 |
| **1** | 只有原文里的零散词语，没传达出意思 | 非常受限 | 没有层次 |
| **0** | 有关但太少，或是背的材料 | | |

样题讲的是集装箱：以前靠人搬货，装一船要一周；统一尺寸的钢箱让装船从几天变成几小时，运费大降；但应付不了集装箱的港口没了生意，很多码头工人失业，所以好处分得不均。

**6 档（内容 34 分）**

> The lecture explained how the shipping container transformed world trade. Before the 1950s, it could take a week to load a ship, since workers carried every sack and box by hand. Once goods were packed into steel boxes of a single standard size, the same box could travel by truck, ship and train without ever being opened, so loading took hours rather than days and transport became far cheaper. However, the speaker pointed out that not everyone gained. Ports that could not deal with containers lost business, and a lot of dock workers lost their jobs. In other words, trade got cheaper, but the benefits were spread unevenly.

原因、过程、结果、代价、结论都在，全是自己的说法，转折和总结接得顺。

**5 档（内容 28 分）**

> The lecture was about the shipping container. In the past loading a ship took about a week because everything was carried by hand. Standard steel boxes could move between trucks, ships and trains without being opened, so loading became much faster and cheaper. However, some ports lost their trade and many dock workers lost their jobs.

准确、好跟。漏了“好处分得不均”这个结论，也没说港口为什么丢了生意。

**4 档（内容 23 分）**

> The lecture talks about the shipping container. Before, loading a ship takes a week because people carry the boxes by hand. Then they use steel boxes with the same size. It can go on truck and ship and train. So it is faster and the cost is low. But some workers lost their jobs.

主线对，也是自己的话。漏了港口和结论，时态不稳，连接都很基础。

**1 档（内容 6 分）**

> The lecture is about ship. Cargo ship. Every sack, barrel and box. Standard size. Truck, ship, train. The container is good for the environment.

堆了很多原文里的词，没有连成意思；唯一的观点“对环境好”原文里没有。

### SGD 总结小组讨论

官方第 25–27 页。比 RL 多看一条：**有没有把几个人的观点联系起来。** 语言和条理两条线索和 RL 一样。

| 档 | 内容 | 观点之间的关系 |
|---|---|---|
| **6** | 每位发言人的内容都准确，并具体展开 | 讲清各方观点怎样互相影响，并整合起来 |
| **5** | 准确抓到不同发言人的主要意思和一些重要细节 | 提到一些关系，整合了一部分，有遗漏 |
| **4** | 有讨论的主要意思和一些人的细节 | 多半是各说各的，可能有简单的比较 |
| **3** | 有一些意思，不完全准 | 有些信息准确，但没抓住整场讨论在说什么、往哪走 |
| **2** | 大半不准、不完整，或漏掉主要意思 | |
| **1** | 只有零散的词语 | |
| **0** | 有关但太少，或是背的材料 | |

不需要说出每个人的名字，也不需要复述每一轮发言。

样题是三个人讨论咖啡馆的一次性杯子：第一位主张停用；第二位赞成目标，但有人会忘带杯子，提议押金借杯；第三位觉得押金可行，但洗杯子要时间，建议先试一个月；第一位接受试行，条件是统计归还数量。

**6 档（内容 34 分）**

> The students were talking about whether the campus cafe should give up disposable cups. The first speaker was in favour, because thousands of them are thrown away every week. The second shared that goal, but pointed out that some students forget their own cup, so a small deposit on borrowed cups might work better than a ban. The third liked the deposit idea, although staff would need extra time for washing, and suggested testing it for a month first. That seemed to bring everyone together, because the first speaker accepted the trial, on condition that they count how many cups come back. So the group moved from an outright ban to a compromise that they could measure.

细节齐全，还讲出三个人怎样一步步从“禁用”走到“可以衡量的折中”。

**5 档（内容 28 分）**

> The students discussed disposable cups at the campus cafe. The first speaker wanted to stop using them because thousands are thrown away every week. The second speaker agreed with the goal but preferred a small deposit for borrowed cups instead of a ban. The third speaker thought the deposit was practical but worried about washing time, so he suggested a one month trial. The first speaker accepted the trial if the returned cups were counted.

点出了几层关系：赞成目标但不赞成禁用、认可押金但担心清洗。漏了第二位的理由，也没有总括整场讨论。

**4 档（内容 23 分）**

> The discussion is about disposable cups in the campus cafe. The first speaker thinks the cafe should stop using them because they throw away thousands every week. The second speaker says some students forget their cup, and a deposit is better. The third speaker says the staff need time to wash the cups and they can do a one month trial.

每个人的意见基本都对，但只是一个接一个地转述，看不出谁同意谁、最后怎样达成一致。

**2 档（内容 11 分，接近 3 档）**

> They are talking about the cafe and the cups. One person says the cups are bad. Another person says students forget to bring the cup. The staff wash the cups. They do it for one month. I think it is good for the environment.

停用、押金、试行这些主要提议都没讲出来，最后还加了自己的看法。

### RTS 情景回应

官方第 29–30 页。只看两条线索。

| 档 | 有没有达成沟通目的，有没有照顾情境 | 表达得怎么样 |
|---|---|---|
| **6** | 有效达成，充分照顾到情境里的条件 | 自如、灵活、精准，展开充分，超出题目原话，有说服力 |
| **5** | 达成了，照顾到一些条件，有小遗漏 | 清楚准确，说法多样得体，很少出错 |
| **4** | 部分达成，有些遗漏或误解 | 够用，有些限制和小错 |
| **3** | 只做到最基本的一面，很少考虑情境 | 范围有限，有不准或不得体的地方，可能重复题目原话 |
| **2** | 有相关内容，但没达成目的 | 错误影响意思，或大量照搬题目 |
| **1** | 两种情况：没理解情境，只重复题目里的零散词；**或者**简短得体地达成了目的，但毫无展开 | |
| **0** | 有关但太少，或是背的材料 | |

**要真的对那个人说话。** 把题目念一遍，或转述“我会怎么做”，不算完成沟通。

样题：你借了同学 Maya 的课本，答应今天还，却忘在家里；她明天早上考试，今晚要用。你会对她说什么？

**6 档（内容 34 分）**

> Hi Maya, it's about your textbook, and I'm afraid I've messed up. I promised to give it back today, but I left it on my desk at home. I know your exam is tomorrow morning, so you'll want it tonight. I'll pick it up as soon as my last class finishes and drop it off at your place before seven. In the meantime, my flatmate is at home, so I can ask her to send you photos of the chapters you still need to revise. I'm really sorry about this, and coffee is on me after the exam.

情境里的条件全照顾到了：没守约、明早考试、今晚要用。有具体时间，还有应急办法，语气像同学之间说话。

**5 档（内容 28 分，接近 6 档）**

> Hi Maya, I am really sorry, but I left your textbook at home this morning. I know you have an exam tomorrow, so I will go home straight after class and bring the book to your place before seven tonight. If that is too late for you, please tell me and we can find another way.

目的达成，安排具体。备选只说“再想办法”，展开和说服力还差一点。

**4 档（内容 23 分）**

> Hi Maya. Sorry, I forgot your textbook. I left it at home. You have an exam tomorrow, so I will bring it to you tonight. Is it okay for you?

顾及了考试和今晚，但没说几点、送到哪里，每一步都只有一句。

**2 档（内容 11 分）**

> I borrowed a textbook from my classmate Maya and promised to return it today, but I left it at home. Maya has an exam tomorrow morning and needs the book tonight. I would say sorry to her.

说得很完整，也没有错误，但这是在转述题目，没有对 Maya 开口。

**1 档（内容 6 分）**

> Sorry Maya, I will bring it tonight.

得体，也达成了最低限度的目的，但没有任何展开。这正是 1 档的第二种情况。

### 想往上走一档，补什么

这张表是照上面的档位描述推出来的练习方向，不是官方建议。

| 从 → 到 | 看图 DI | 复述 RL | 讨论 SGD | 情景 RTS |
|---|---|---|---|---|
| **2 → 3** | 把看到的东西说成句子，配上数字和类别 | 把零散的词连成意思，抓住讲座在说什么 | 说清讨论的是什么事，主要提议是什么 | 真的对那个人开口，把目的说出来 |
| **3 → 4** | 加上一两句准确的关系：最高、最低、涨、跌 | 分清主次，先讲主要意思，少照搬原话 | 每个人的主要意见都讲到 | 把情境里的条件说进去 |
| **4 → 5** | 主要特征都讲到；同一句式不要一直用 | 补上重要细节和结论；用转折、因果把句子接起来 | 讲出谁同意谁、谁担心什么 | 给出具体安排，说法多一点变化 |
| **5 → 6** | 把关系讲深一层：差多少、几倍、合起来说明什么 | 重点展开讲具体，全用自己的话 | 把几个人的观点合成一个走向 | 照顾到每个条件，再多给一步帮助或理由 |

## RA 朗读：数错词

官方第 15 页：换词、漏词、多词，每处算一个错；满分是原文的词数。

```
内容原分 = 词数 − 错误数（最低 0）
内容分   = round(34 × 原分 ÷ 词数)
```

一个错值几分，取决于这段有多长：8 个词的句子，一个错约 4 分；40 个词的一段，不到 1 分。

程序是这样一个词一个词对过去的，上面是朗读，下面是跟读：

<img src="img/align.png" width="860" alt="朗读：原文和听写逐词对齐，buildings 对上 building 标成一处错，23/24 换成 33 分；跟读：10 个词按顺序说对 8 个，是 2 档">

原句 `Rooftop gardens are becoming common in crowded cities.`（8 个词）：

| 你读的 | 错在哪 | 原分 |
|---|---|---|
| 完全照读 | | 8 / 8 |
| Rooftop **garden** are… | 少读 s，算换词 | 7 / 8 |
| Rooftop gardens **becoming**… | 漏了 are | 7 / 8 |
| …becoming **more** common… | 多了 more | 7 / 8 |
| …gardens **are are** becoming… | 重复也算多读 | 7 / 8 |
| …are **be- becoming**… | 半截词也算多读 | 7 / 8 |
| **Um**, rooftop gardens are, **uh**, becoming… | um、uh 不算词 | 8 / 8 |
| …becoming **crowded** in **common** cities | 两个词换了位置，两处错 | 6 / 8 |

正确率和总分对照（假设发音和流利度同一档）：

| 正确率 | 内容分 | 声音 2 | 声音 3 | 声音 3.5 | 声音 4 | 声音 4.5 | 声音 5 |
|---|---|---|---|---|---|---|---|
| 100% | 34 | 56 | 68 | 74 | 78 | 84 | 90 |
| 95% | 32 | 54 | 66 | 72 | 76 | 82 | 88 |
| 90% | 31 | 53 | 65 | 71 | 75 | 81 | 87 |
| 85% | 29 | 51 | 63 | 69 | 73 | 79 | 85 |
| 80% | 27 | 49 | 61 | 67 | 71 | 77 | 83 |
| 70% | 24 | 46 | 58 | 64 | 68 | 74 | 80 |
| 60% | 20 | 42 | 54 | 60 | 64 | 70 | 76 |
| 50% | 17 | 39 | 51 | 57 | 61 | 67 | 73 |

正确率从 100% 掉到 90%，只少 3 分；两项声音各差一档，就是 10–12 分。朗读题上，读顺比一个词都不错更值。

### 读到哪里，评到哪里

有人专门练“只读第一句”，所以这里不要求读完整段：至少按第一句评，读过第一句就评到实际读到的位置，没读到的不算错。**这是练习用的规则，官方不是这样。** 所以成绩单会另给一行“真考试（整段）约多少分”，那一行把没读到的都算漏读。

全文 40 个词，第一句 8 个词：

| 读到哪里 | 练习原分 | 练习内容分 | 真考试原分 | 真考试内容分 |
|---|---|---|---|---|
| 只读第一句 | 8 / 8 | 34 | 8 / 40 | 7 |
| 读到第二句中间 | 14 / 14 | 34 | 14 / 40 | 12 |
| 读完前两句 | 24 / 24 | 34 | 24 / 40 | 20 |
| 整段读完 | 40 / 40 | 34 | 一样，不另列 | 34 |
| 第一句只读了前 5 个词 | 5 / 8 | 21 | 5 / 40 | 4 |
| 读完第一句，后面零星冒出两个词 | 8 / 8 | 34 | 10 / 40 | 9 |

判断读到哪里：读对的两个词之间最多隔 3 个词，算连着读；隔得更远，要从那里起 6 个词里对上 4 个才算。如果停下以后又说了不少（达到剩下原文词数的一半），就按整段评。

## RS 跟读：数错词

官方第 16–17 页：

| 原分 | 条件 |
|---|---|
| **3** | 所有词都对，顺序也对 |
| **2** | 按顺序说出至少一半的词 |
| **1** | 按顺序说出的不到一半 |
| **0** | 几乎没有原句的内容 |

句子前后多说的话、停顿、um 都不影响内容分。

原句 `The library will stay open later during the examination period.`（10 个词）：

| 你说的 | 对几个词 | 原分 |
|---|---|---|
| 完全照说 | 10 | 3 / 3 |
| **um** …完全照说… **okay** | 10 | 3 / 3 |
| …later during examination period（漏一个 the） | 9 | 2 / 3 |
| The library will **will** stay open…（重复一个词） | 10，另多 1 个 | 2 / 3 |
| The library will stay open later. | 6 | 2 / 3 |
| The library will stay open. | 5 | 2 / 3 |
| The library stays open. | 3 | 1 / 3 |
| library examination | 2 | 1 / 3 |
| I do not know | 0 | 0，要你先回听确认 |

只说出一个 the 这样的情况，按词数是 1 / 3；有模型逐处核对时（开着 Claude，或只用 Astra），它判断“几乎没有原句内容”，就会降到 0，同样要你先确认。

### 在这里，2 档就给满内容分

| 内容原分 | 内容分 |
|---|---|
| 0 | 0 |
| 1 | 17 |
| 2 | 34 |
| 3 | 34 |

**这不是官方规则。** 采用的是培训老师的经验：口语高分的人，跟读内容也常常只有 1–2 档，要求一字不差会把练习分压得过低。成绩单上照常显示原分，并注明按满分计。想严格按比例算，把 `public/shared/policy.js` 里的 `RS_FULL_BAND` 改成 3，这样 2 档就是 23 分。

| 内容原分 ＼ 两项声音 | 2 | 3 | 3.5 | 4 | 4.5 | 5 |
|---|---|---|---|---|---|---|
| **1** | 39 | 51 | 57 | 61 | 67 | 73 |
| **2 或 3** | 56 | 68 | 74 | 78 | 84 | 90 |

## ASQ 短问答和数字专项

**ASQ**（官方第 24 页）：答对 1 分，答错 0 分，对应总分 90 或 0。同义词、单复数、带不带冠词都可以；答案短是正常的。一口气列好几个答案、其中有一个对，不会自动算对。官方只把这种题计入听力，声音不计分。

**数字专项**不是考试题型，是给“看到数字反应不过来”的人练的。对几个给几个：

题目 `2019, 40%, 3.5, 1,250, 1990`：

| 你读的 | 对几个 | 总分 |
|---|---|---|
| twenty nineteen; forty percent; three point five; one thousand two hundred and fifty; nineteen ninety | 5 / 5 | 90 |
| **two thousand and nineteen**; 40%; 3.5; **twelve fifty**; 1990 | 5 / 5，这些读法也算对 | 90 |
| …**fourteen** percent… **nineteen nineteen** | 3 / 5 | 54 |
| 40% 只读了 **forty**，漏了 1990 | 3 / 5 | 54 |

## 扣和不扣，一张表

| 情况 | 朗读、跟读的内容 | 开放题的内容 | 声音 |
|---|---|---|---|
| um、uh | 不扣 | 不扣 | 流利度会降 |
| 重复一个词 | 扣一处 | 不扣 | 流利度会降 |
| 说错后自己改正 | 多说出来的词，每个扣一处 | 按最后说的算 | 流利度会降 |
| 停顿、说得慢 | 不扣 | 不扣 | 流利度会降 |
| 有口音但听得懂 | 不扣 | 不扣 | 口音本身不降，听不懂的地方才降 |
| 词尾 s、ed 没读出来 | 扣一处 | 个别不影响 | 发音可能降 |
| 冠词、介词读错或漏掉 | 扣一处，和实词一样 | 个别不影响 | 不降 |
| it is 读成 it's | 扣两处：漏一个词，换一个词 | 不扣 | 不降 |
| 听写成 1990 或 nineteen ninety | 不扣，读音相同 | 不扣 | 不降 |
| 听写成 colour 或 color、well-known 或 well known | 不扣，只是写法不同 | 不扣 | 不降 |
| 听写成 their 或 there | 不扣，读音相同 | 不扣 | 不降 |
| 识别“可信度低” | 不直接扣，请你回听 | 不直接扣 | **不当成发音差** |
| 数字、类别或方向说反 | 换词算错 | 算不准确，但一个错不会直接变 0 | 不降 |
| 套模板的空话 | — | 不加分；反复用会拉低语言。模板里填进准确的内容，内容照常算 | 不降 |

“读音相同、写法不同”这几行，朗读和跟读要有模型逐处核对才能判断：三家分工里是 Claude，只用 Astra 时是它自己。两个都没有时，按逐词对齐直接数，会偏严：`It opened in 1990 and cost 20% more.` 读得全对，如果听写写成 nineteen ninety 和 twenty percent，直接数只有 4 / 8，逐处判断后是 8 / 8。

## 一个分数是怎么定下来的

| 内容判成 | 三家分工 | 只用 Astra |
|---|---|---|
| 1–4 档 | 核对依据，过了就定 | 一样 |
| 5–6 档 | 另一家独立再评；不一致，再请裁定 | 核对依据，过了就定，没有第二家 |
| 0 档 | 你确认文字，再由第二家独立判一次，也是 0 才归零 | 你确认文字，再由它自己只看文字判一次，也是 0 才归零 |
| 发音、流利度 | 听写模型盲听给档；失败时改用[固定公式](#没有听写模型时声音怎么打分) | 它给档；失败就不出分，没有备用公式 |

下面说的是三家分工。

**内容 1–4 档**：一个模型判档，程序核对它引用的原话是不是真的出自你的录音。核对通过就定。

**内容 5–6 档**：另一家模型不看前面的结果，独立再评一次（没配 Claude 时，两次都是 OpenAI 的模型，只是型号不同）。两边一致就定；不一致，由第三次裁定看着原题和两边的依据决定。不取平均，也不自动取低的那个。官方对开放题的做法与此相似：机器和人各评一次内容，不一致时由第二个人定（第 8 页）。

**内容 0 档**：门槛最高，因为会让整题归零。开放题和短问答要同时满足三条：你回听确认过文字；第一次判 0，而且没有疑点；第二次独立判断也是 0。朗读、跟读和数字题由程序数出 0，只要你确认过文字。

**有几个词听不清**：模型要说明会不会改变档位。不会，照常出分；会，就请你回听，不猜。朗读和跟读里，先看另一路识别有没有听到那个词，能定就直接定。

**什么时候不出分**：声音证据不完整、引用的原话对不上、复核没完成。这时不给一个凑出来的数，成绩单会逐条写出原因。每条是什么意思、怎么处理，见使用说明的[没出分怎么办](usage.md#没出分怎么办)。

## 没有听写模型时，声音怎么打分

这一节只和三家分工有关。只用 Astra 时没有 Azure 的数据，也就没有这份备用公式。

正常情况下，发音和流利度由会听音频的模型给档。它超时、失败或被关掉时，改由 Azure 的识别数据按固定公式算。同一份数据永远得同一档。听写模型试过但没成的那一次，成绩单的“发音、流利度是怎么评的”里会写“听写模型这次没听成”和原因；你自己把它整个关掉（`LISTEN=off`）时，不会有这行提示。

### 发音

Azure 给每个音素打 0–100 分。

```
负担 = 低于 80 分的音素占比
     + 1.5 × 低于 60 分的音素占比
     + 0.5 × 低于 60 分的词占比
```

| 负担 | 3 以下 | 9.5 | 18.5 | 32 | 55 | 80 以上 |
|---|---|---|---|---|---|---|
| 发音档 | 5 | 4 | 3 | 2 | 1 | 0 |

低于 60 分的音素，同时也算在低于 80 里。中间的值按直线折算。例：

| 低于 80 | 低于 60 | 低于 60 的词 | 负担 | 发音档 |
|---|---|---|---|---|
| 6% | 1% | 2% | 8.5 | 4.2 |
| 12% | 3% | 5% | 19 | 3.0 |
| 20% | 5% | 8% | 31.5 | 2.0 |
| 35% | 12% | 20% | 63 | 0.7 |

### 流利度

先分别算“连贯”和“节奏”，取较低的一项，再补回两者差距的 20%。例：连贯 4.5、节奏 3，得 3 + 0.2 × 1.5 = 3.3。

**连贯**，给每处不顺记数：

| 情况 | 记多少 |
|---|---|
| 停 0.5–1 秒 | 每 15 秒允许一次正常换气，超出的每次 0.5 |
| 停 1–2 秒 | 1 |
| 停 2 秒以上 | 2 |
| um、uh；重复一个词；重复一小段；说 sorry、I mean 改口 | 各 1。very very 这种强调、twenty twenty 这种年份读法，不算重复 |

折算成“每 40 秒多少”，再换成档：

| 每 40 秒 | 0 | 1 | 3 | 5.5 | 8.5 | 12 | 18 | 24 |
|---|---|---|---|---|---|---|---|---|
| 连贯档 | 5 | 4.4 | 3.7 | 3 | 2.2 | 1.5 | 0.6 | 0 |

然后再减三样：每分钟不到 125 个词；词和词之间的小停顿太密；一口气说不满 7 个词。最后混入 20% 的 Azure 自带流利度分。

用一段真的时间轴走一遍：

<img src="img/pauses.png" width="860" alt="一段录音的停顿怎么数：短停顿、长停顿、填充音各记多少，合计负担 8.6，对应 2.2 档，再减语速和小停顿，最后和 Azure 自带的流利度按 8 比 2 合成 1.6 档">

几个算例，每段约 37–40 秒：

| 情况 | 连贯档 |
|---|---|
| 一口气很顺 | 5.0 |
| 3 次 0.6 秒的换气 | 4.8 |
| 2 次 1.3 秒的停顿 | 4.0 |
| 再加一次 2.4 秒的停顿、2 个 um、1 次重复 | 2.4 |
| 没有停顿，但每分钟只有 100 个词 | 4.5 |
| 每个词之间都停 0.28 秒，一字一顿 | 4.0 |

**节奏**，看虚词（the、of、to 这类）是不是读得比实词短。英语母语者会把虚词弱读；每个词一样长，就是一字一顿的节奏。

| 虚词和实词的时长比 | 0.72 | 0.8 | 0.88 | 0.96 | 1.04 | 1.15 | 1.3 | 1.5 |
|---|---|---|---|---|---|---|---|---|
| 节奏档 | 5 | 4.4 | 3.7 | 3.2 | 2.8 | 2.4 | 1.8 | 1 |

虚词和实词都要至少 8 个才算，太短的录音只看连贯。

这些分界值参照官方描述设定，再用 29 段真实练习录音看过中位水平，没有对照过人工评分。

## 哪些照官方，哪些是自己定的

| 照官方 | 这个项目自己定的 |
|---|---|
| 评哪几项：内容、发音、流利度 | 34 / 28 / 28 的权重，和 90 分制的换算 |
| 每项的原始满分：开放题内容 6，RS 3，RA 按词数，声音各 5 | 声音档可以有一位小数 |
| 每一档的描述 | RS 内容 2 档就给满分 |
| RA、RS 怎么数错词 | RA 读到哪里评到哪里 |
| 内容 0，整题 0 | 0 分要用户先回听确认 |
| 背诵的材料、跑题按 0 处理 | 5–6 档由另一家模型复核 |
| ASQ 只看对错 | 没有讨论原文时，按预测笔记估分 |
| | 备用的声音公式 |
| | 数字专项 |

### 真考试的口语题

出自 2026 年版指南：

| 题型 | 题数 | 计入哪项 | 内容有没有人工复核 | 页码 |
|---|---|---|---|---|
| RA 朗读 | 6–7 | 口语 | 没有 | 15–16 |
| RS 跟读 | 10–12 | 听力、口语 | 没有 | 16–17 |
| DI 看图说话 | 5–6 | 口语 | 有 | 18–20 |
| RL 复述讲座 | 2–3 | 听力、口语 | 有 | 21–24 |
| ASQ 短问答 | 5–6 | 听力 | 没有 | 24 |
| SGD 总结小组讨论 | 2–3 | 听力、口语 | 有 | 25–28 |
| RTS 情景回应 | 2–3 | 口语 | 有 | 29–31 |

总则在第 7–8 页，发音和流利度的逐档细则在第 45–46 页。官方文件：[PTE Academic Test Taker Score Guide](https://www.pearsonpte.com/content/dam/ELL/pte/pearsonpte/pdfs/pte-academic-pdfs/PTE-Academic-Test-Taker-Score-Guide.pdf)。上面的档位描述都是转述，有出入时以官方原文为准；官方会改版，用之前先看有没有新的。

## 几种常见说法，这里不收

| 说法 | 为什么不收 |
|---|---|
| “停顿不影响流利度” | 官方每一档都写了犹豫和长停顿 |
| “RTS 照着题目读就能拿满分” | 5–6 档要求达成沟通目的，6 档还要超出题目原话 |
| “最高、最低说反没关系” | 准不准确是看图题的第一条线索。只是一处错不会直接变 0 |
| “说出三个原文词就不会是 0” | 官方没有这样的门槛 |
| “0 分只由真人判” | 官方写的是机器和人都评内容，不一致再由第二个人定 |
| “错词率可以直接换成发音档” | 发音看的是音和重音听不听得懂，识别错几个词不等于发音差 |
| “RS 多说的词要从百分比里减” | 一半的门槛看的是按顺序说对多少原词。多说的词只是让你拿不到 3 |

想知道这些规则写在哪段代码里、怎么改，看 [references/scoring-rules.md](../references/scoring-rules.md)。
