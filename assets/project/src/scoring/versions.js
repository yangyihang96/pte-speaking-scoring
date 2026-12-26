// 各部分的版本号和用哪个模型。版本号随每次结果一起存：以后翻旧成绩，看得出是哪一版规则、哪一版说明评的。
// 改了说明（prompts.js）或核对规则（checks.js、reading.js）就把对应的版本号加一。

export const POLICY = {
  describeImage: 'di-content-evidence-v14',
  oral: 'oral-content-evidence-v5',
  reading: 'oral-reading-claude-v1',
  notesEstimate: 'sgd-notes-estimate-v1',
  listen: 'astra-listen-1',
};

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// 模型名都能用环境变量换，不用改代码。换之前先查官方文档：型号会下架，参数和价格也会变。
export function modelSettings(env) {
  return {
    // 听整段录音：逐字听写 + 发音、流利度两项档位
    listen: { model: env.LISTEN_MODEL || 'gpt-6.3-astra', effort: env.LISTEN_EFFORT || 'low', tier: env.LISTEN_TIER || 'fast', off: env.LISTEN === 'off' },
    // 内容首评，也负责 RA / RS 逐处核对
    claude: { model: env.CLAUDE_MODEL || 'claude-sonnet-5-5', effort: EFFORTS.includes(env.CLAUDE_EFFORT) ? env.CLAUDE_EFFORT : 'low' },
    // Claude 连不上时顶上的内容首评
    backup: { model: env.BACKUP_MODEL || 'gpt-6.1-terra', effort: env.BACKUP_EFFORT || 'low', tier: env.BACKUP_TIER || 'priority' },
    // 高档（5–6 档）和零分的第二意见，以及两家分歧时的裁定
    review: { model: env.REVIEW_MODEL || 'gpt-6-astra', tier: env.REVIEW_TIER || 'fast' },
    openaiFirst: env.CONTENT_PROVIDER === 'openai',
  };
}

export const claudeReady = env => env.CLAUDE !== 'off' && !!env.ANTHROPIC_API_KEY;
export const azureRegion = env => env.AZURE_SPEECH_REGION || 'australiaeast';
export const scoringReady = env => env.SCORING_ENABLED === 'true' && !!env.AZURE_SPEECH_KEY && !!env.OPENAI_API_KEY;
