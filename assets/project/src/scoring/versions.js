// 各部分的版本号和用哪个模型。版本号随每次结果一起存：以后翻旧成绩，看得出是哪一版规则、哪一版说明评的。
// 改了说明（prompts.js）或核对规则（checks.js、reading.js）就把对应的版本号加一。

export const POLICY = {
  describeImage: 'di-content-evidence-v15',
  oral: 'oral-content-evidence-v6',
  reading: 'oral-reading-claude-v1',
  notesEstimate: 'sgd-notes-estimate-v2',
  listen: 'astra-listen-1',
  direct: 'astra-direct-2',
};

// 评分方式，由环境变量 SCORING_MODE 决定：
//   不写（standard）  Azure 识别 + gpt-6.3-astra 听写定声音档 + Claude 评内容，三家分工、互相核对
//   astra             全部交给 gpt-6.3-astra，只要一把 OpenAI 密钥（做法见 scoring/astra.js，取舍见 references/astra-only.md）
export const astraOnly = env => env.SCORING_MODE === 'astra';
export const engineOf = env => (astraOnly(env) ? 'astra' : 'standard');

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// 模型名都能用环境变量换，不用改代码。换之前先查官方文档：型号会下架，参数和价格也会变；再用 scripts/compare-models.mjs 自己比一遍。
// 现在这几个是 2026-12-26 把 40 多个型号放在一起比过之后挑的：和贵的差不多准，便宜得多。对比见 references/providers.md。
// _TIER 都是 default（普通价）。写 fast 是同一个模型排队更靠前：快一些，价格两倍。
export function modelSettings(env) {
  if (astraOnly(env)) {
    // cacheRules：长说明放在能吃缓存价的位置，见 providers.js。
    const astra = { model: env.ASTRA_MODEL || 'gpt-6.3-astra', effort: EFFORTS.includes(env.ASTRA_EFFORT) ? env.ASTRA_EFFORT : 'low', tier: env.ASTRA_TIER || 'default', cacheRules: true };
    return { listen: astra, backup: astra, review: astra, openaiFirst: true };
  }
  return {
    // 听整段录音：逐字听写 + 发音、流利度两项档位
    listen: { model: env.LISTEN_MODEL || 'gpt-6.3-astra', effort: env.LISTEN_EFFORT || 'low', tier: env.LISTEN_TIER || 'default', off: env.LISTEN === 'off' },
    // 内容首评，也负责 RA / RS 逐处核对。Haiku 用 medium 才和贵的型号一样准（low 会差一点）；换成 Sonnet、Opus 时用 low 就够。
    claude: { model: env.CLAUDE_MODEL || 'claude-haiku-5-5', effort: EFFORTS.includes(env.CLAUDE_EFFORT) ? env.CLAUDE_EFFORT : 'medium' },
    // 没有 Claude 密钥，或者 Claude 连不上时，由它做内容首评
    backup: { model: env.BACKUP_MODEL || 'gpt-6.2-sol', effort: env.BACKUP_EFFORT || 'low', tier: env.BACKUP_TIER || 'default' },
    // 高档（5–6 档）和零分的第二意见，以及两家分歧时的裁定
    review: { model: env.REVIEW_MODEL || 'gpt-6.2-sol', tier: env.REVIEW_TIER || 'default' },
    openaiFirst: env.CONTENT_PROVIDER === 'openai',
  };
}

export const claudeReady = env => !astraOnly(env) && env.CLAUDE !== 'off' && !!env.ANTHROPIC_API_KEY;
export const azureRegion = env => env.AZURE_SPEECH_REGION || 'australiaeast';
export const scoringReady = env => env.SCORING_ENABLED === 'true' && !!env.OPENAI_API_KEY && (astraOnly(env) || !!env.AZURE_SPEECH_KEY);
