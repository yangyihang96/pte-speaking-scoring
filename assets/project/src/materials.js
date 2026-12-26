// 样题，全部是为这个模板自编的，没有版权问题。换成自己的题库时，保持字段不变就行（说明见 references/materials.md）。
//
// 只有 publicTasks() 返回的字段会发到浏览器；答案、图片要点、预测笔记只留在服务端。
const TASKS = [
  {
    type: 'di', id: 'riverton-commute', title: '里弗顿居民怎么上班', image: '/images/riverton-commute.png',
    // 图片要点：事先逐图核对好的事实清单，评分时比现看图更快也更准。
    facts: {
      title: 'How residents of Riverton travel to work', figureType: 'bar',
      overview: 'Grouped bar chart comparing the share of residents using four ways of travelling to work in 2020 and 2025.',
      elements: ['Car: 58% in 2020, 44% in 2025', 'Bus: 22% in 2020, 27% in 2025', 'Bicycle: 8% in 2020, 16% in 2025', 'On foot: 12% in 2020, 13% in 2025'],
      keyFacts: ['The car is the most common choice in both years.', 'Car use falls by 14 percentage points, the largest change.', 'Cycling doubles from 8% to 16%.', 'The bus is second in both years and rises to 27%.', 'Walking stays almost the same at 12–13%.', 'In 2025 the other three ways together exceed car use.'],
      units: 'percent of residents', unreadable: [], revision: 'demo-1', reviewedBy: 'template-author',
    },
    sampleAnswer: 'The bar chart compares how residents of Riverton travelled to work in 2020 and 2025. The car was the most popular choice in both years, although it dropped from 58 to 44 percent. In contrast, cycling doubled from 8 to 16 percent. The bus remained in second place and rose to 27 percent. Overall, people are moving away from cars.',
  },
  {
    type: 'ra', id: 'rooftop-gardens', title: '屋顶花园',
    source: 'Rooftop gardens are becoming common in crowded cities. They keep buildings cooler in summer and absorb rain that would otherwise run into the drains. Many residents also say that growing vegetables together has helped them get to know their neighbours.',
    // 有 sentence 才能“只读第一句也按第一句评”；必须和 source 开头一字不差。
    sentence: 'Rooftop gardens are becoming common in crowded cities.',
    sampleAnswer: 'Rooftop gardens are becoming common in crowded cities. They keep building cooler in summer and absorb rain that would otherwise run into the drains.',
  },
  {
    type: 'rs', id: 'library-hours', title: '图书馆开放时间',
    source: 'The library will stay open later during the examination period.',
    sampleAnswer: 'The library will stay open later during examination period.',
  },
  {
    type: 'rl', id: 'shipping-container', title: '集装箱怎么改变了贸易',
    source: 'Before the nineteen fifties, loading a cargo ship could take a week, because every sack, barrel and box was carried on by hand. The shipping container changed that. By packing goods into steel boxes of one standard size, workers could move the same box from a truck to a ship to a train without opening it. Loading times fell from days to hours, and the cost of moving goods dropped sharply. However, the change also had a price. Ports that could not handle containers lost their trade, and many dock workers lost their jobs. So the container made global trade cheaper, but the benefits were not shared equally.',
    sampleAnswer: 'The lecture was about the shipping container. In the past loading a ship took about a week because everything was carried by hand. Standard steel boxes could move between trucks, ships and trains without being opened, so loading became much faster and cheaper. However, some ports lost their trade and many dock workers lost their jobs.',
  },
  {
    type: 'sgd', id: 'campus-cups', title: '咖啡馆的一次性杯子',
    source: 'Speaker 1: I think the campus cafe should stop using disposable cups. We throw away thousands of them every week.\nSpeaker 2: I agree with the goal, but some students forget to bring their own cup. A small deposit for a borrowed cup might work better than a ban.\nSpeaker 3: The deposit sounds practical, although the staff would need extra time to wash the cups. Perhaps we could start with a one-month trial.\nSpeaker 1: A trial is fine with me, as long as we count how many cups are returned.',
    sampleAnswer: 'The students discussed disposable cups at the campus cafe. The first speaker wanted to stop using them because thousands are thrown away every week. The second speaker agreed with the goal but preferred a small deposit for borrowed cups instead of a ban. The third speaker thought the deposit was practical but worried about washing time, so he suggested a one month trial. The first speaker accepted the trial if the returned cups were counted.',
  },
  {
    // 没有讨论原文、只有预测笔记的 SGD：照笔记估分，页面必须标“估分”。
    type: 'sgd', id: 'study-rooms', title: '自习室不够用（只有预测笔记）',
    notes: 'Speaker 1: group study rooms are always full before exams\nSpeaker 2: book rooms online, two hour limit for each group\nSpeaker 3: two hours is too short for big projects, open classrooms in the evening',
    sampleAnswer: 'The discussion was about group study rooms. One student said the rooms are always full before exams. Another student suggested booking rooms online with a two hour limit. The last student felt two hours is too short for big projects and proposed opening classrooms in the evening.',
  },
  {
    type: 'rts', id: 'borrowed-textbook', title: '忘带同学的课本',
    source: 'You borrowed a textbook from your classmate Maya and promised to return it today, but you left it at home. Maya has an exam tomorrow morning and needs the book tonight. What would you say to her?',
    sampleAnswer: 'Hi Maya, I am really sorry, but I left your textbook at home this morning. I know you have an exam tomorrow, so I will go home straight after class and bring the book to your place before seven tonight. If you need it earlier, I can send you photos of the chapters right now.',
  },
  { type: 'asq', id: 'flies-aeroplanes', title: '驾驶飞机的人', source: 'What do we call the person who flies an aeroplane?', answer: 'pilot', sampleAnswer: 'a pilot' },
  {
    type: 'numbers', id: 'mixed-1', title: '数字朗读（混合）',
    source: '2019, 40%, 3.5, 1,250, 1990',
    entries: [
      { id: 'n1', display: '2019', reading: 'twenty nineteen', category: 'year' },
      { id: 'n2', display: '40%', reading: 'forty percent', category: 'percent' },
      { id: 'n3', display: '3.5', reading: 'three point five', category: 'decimal' },
      { id: 'n4', display: '1,250', reading: 'one thousand two hundred and fifty', category: 'integer' },
      { id: 'n5', display: '1990', reading: 'nineteen ninety', category: 'year' },
    ],
    sampleAnswer: '2019; 40%; 3.5; 1,250; 1919',
  },
];

const byKey = new Map(TASKS.map(task => [task.type + ':' + task.id, task]));

// 给打分接口用。sampleAnswer 只是演示用的，不带进评分材料。
export function findTask(type, id) {
  const task = byKey.get(type + ':' + id);
  if (!task) return null;
  const { sampleAnswer, ...material } = task;
  return { source: '', ...material };
}

export const publicTasks = ({ samples = false } = {}) => TASKS.map(({ type, id, title, image, source, notes, sampleAnswer }) => ({
  type, id, title, ...(image ? { image } : {}), prompt: source || (notes ? '（本题没有原文，只有预测笔记，评出来的是估分。）' : ''), ...(samples ? { sampleAnswer } : {}), ...(notes ? { estimate: true } : {}),
}));
