// 假的 Azure、OpenAI、Claude：格式和真的一样，内容是编的。离线测试和 npm run demo 用它，一分钱不花。
// 用假服务只能证明“流程通了、出错时处理得对”，证明不了评分准不准，也证明不了密钥和型号还有效。
import { publicTasks } from '../materials.js';
import { sampleFlaws, sampleTake } from '../../public/dev/sample-take.js';
import { TASK_TYPES } from '../../public/shared/policy.js';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
export const isLocalMock = (request, env) => env.MOCK_PROVIDERS === 'true' && LOCAL.includes(new URL(request.url).hostname);
export const mockEnv = env => ({ ...env, SCORING_ENABLED: 'true', AZURE_SPEECH_KEY: 'mock', OPENAI_API_KEY: 'mock', ANTHROPIC_API_KEY: 'mock' });
export const mockAccount = async () => ({ id: 'owner', isOwner: true });

// ---------- 按真实格式包装回复 ----------

export const openaiReply = (value, extra = {}) => Response.json({
  status: 'completed', model: 'mock-openai', service_tier: 'fast', usage: { input_tokens: 1200, output_tokens: 240 },
  output: [{ type: 'message', content: [{ type: 'output_text', text: typeof value === 'string' ? value : JSON.stringify(value) }] }], ...extra,
}, { headers: { 'x-request-id': 'req_mock' } });

export const claudeReply = (value, extra = {}) => Response.json({
  id: 'msg_mock', type: 'message', role: 'assistant', model: 'mock-claude', stop_reason: 'end_turn', usage: { input_tokens: 300, output_tokens: 180, service_tier: 'standard' },
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], ...extra,
}, { headers: { 'request-id': 'req_mock' } });

// ---------- 编一份能通过全部核对的判档结果 ----------

export const mockRubric = band => ({
  coverage: '覆盖主要信息', relationships: '有比较', expression: '表达清楚', organization: '顺序清楚', taskFulfilment: '完成要求', limitingFactors: '细节不多', bandJustification: '按档位描述逐条核对',
  highBandSupported: band >= 5, zeroBasis: band === 0 ? 'relevant-but-too-limited' : 'none',
});
const firstWords = (text, n = 5) => (String(text).match(/[A-Za-z0-9'%.,]+/g) || []).slice(0, n).join(' ').replace(/[.,]+$/, '');

// 每句话给一条结论，成绩单上每句后面都有一个 ✓。
export function mockJudgement({ transcript, source = null, band = 4 }) {
  const sentences = String(transcript).split(/(?<=[.!?])\s+/).filter(s => /[A-Za-z0-9]/.test(s)).slice(0, 4);
  const claims = sentences.map(s => ({ quote: firstWords(s, 30), ...(source === null ? {} : { sourceQuote: firstWords(source) }), status: 'supported', evidence: '与原题一致' }));
  return {
    rubricEvidence: mockRubric(band), contentBand: band, answerStatus: source === null ? 'relevant' : 'on-topic', claims, uncertainties: [],
    uncertaintyAssessment: { scope: 'none', bandStable: true, reason: '' }, ...(source === null ? { pteOverall: null } : {}),
  };
}

// 演示用的听写：假模型听不见声音，靠题型和时长认出是哪道题的示例录音。没写 sampleAnswer 的题（你自己加的）跳过。
// 档位是写死的：说明里有一张“每种题应得多少分”的对照表，对得上就知道整条流程通了。
function mockListen({ task, seconds }) {
  const sample = publicTasks({ samples: true }).filter(t => t.sampleAnswer).find(t => TASK_TYPES[t.type].label === task || (t.type === 'numbers' && task === 'Number reading drill')
    ? [sampleFlaws(t.sampleAnswer), {}].some(flaws => sampleTake(t.sampleAnswer, flaws).seconds === seconds) : false);
  return { speech: sample ? 'english' : 'unintelligible', transcript: sample?.sampleAnswer || '', unclear: [], pronunciationBand: 3.6, fluencyBand: 3.4, pronunciationReason: '个别元音偏短', fluencyReason: '整体连贯，有几处小停顿' };
}

export async function mockFetch(url, init = {}) {
  const address = String(url);
  if (address.includes('issueToken')) return new Response('mock-token');
  if (address.includes('/v1/models/')) return Response.json({ id: 'mock' });
  if (address.includes('count_tokens')) return Response.json({ input_tokens: 5000 });
  const body = JSON.parse(init.body);
  if (address.includes('api.openai.com')) {
    // 说明放在顶层 instructions 或 developer 消息里都有可能，题目和录音总在 user 消息里。
    const asked = Array.isArray(body.input) ? body.input.find(m => m.role === 'user').content : body.input, parts = Array.isArray(asked) ? asked : [];
    const recording = parts.findIndex(p => p.type === 'input_audio');
    if (recording < 0) return openaiReply(judge(JSON.parse(parts.length ? parts.at(-1).text : asked)));
    const heard = mockListen(JSON.parse(parts[recording - 1].text)); // 录音前面那段写着题型和时长
    if (body.text.format.name !== 'astra_direct_v1') return openaiReply(heard);
    const material = JSON.parse(parts[0].text);
    return openaiReply({ ...heard, content: judge({ ...material, [material.task === 'di' ? 'candidateTranscript' : 'actualTranscript']: heard.transcript }) });
  }
  if (address.includes('api.anthropic.com')) {
    const { content } = body.messages[0];
    return claudeReply(judge(JSON.parse(typeof content === 'string' ? content : content.at(-1).text)));
  }
  throw new Error('mockFetch 不认识这个地址：' + address);
}

function judge(question) {
  if (question.differences) return { verdicts: question.differences.map(d => ({ op: d.op, verdict: 'counted', note: '读得不一样' })), minimalResponse: false };
  if (question.candidateTranscript) return mockJudgement({ transcript: question.candidateTranscript });
  return mockJudgement({ transcript: question.actualTranscript, source: question.originalSource || question.predictedNotes, band: Math.min(4, question.maximumContent) });
}
