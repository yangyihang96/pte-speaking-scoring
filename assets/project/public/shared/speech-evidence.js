// 声音证据的完整性检查：只有通过这里的检查，声音才能拿去计分。浏览器和 Worker 跑同一份代码，
// 浏览器先查一遍决定要不要重新识别，Worker 再查一遍才算数（不相信浏览器报上来的结论）。
//
// 输入是 Azure 的原始识别事件 + 同一份 16 kHz 录音的能量分析；输出 status 只有两种：
//   scored        录音完整、识别正常结束、每段说话都有对应的词 → 可以计分
//   needs-review  有任何一条没过 → 不计分，issues 里写原因
// 识别可信度低（<0.4）只说明“文字可能认错了”，不是发音差：记进 transcription，交给内容评分处理，不拦计分。
import { EVIDENCE_VERSION } from './policy.js';

const round=n=>Math.round(n*100)/100;
const validScore=n=>Number.isFinite(n)&&n>=0&&n<=100;
const canonical=value=>Array.isArray(value)?value.map(v=>v===undefined?null:canonical(v)):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,canonical(value[k])])):value;
const stable=value=>JSON.stringify(canonical(value));
export function union(intervals) {
  const result=[];
  for(const r of intervals.map(x=>({...x})).sort((a,b)=>a.start-b.start)) {
    if(!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.start<0||r.end<=r.start)throw new Error('Invalid interval');
    const last=result.at(-1);if(last&&r.start<=last.end)last.end=Math.max(last.end,r.end);else result.push(r);
  }
  return result;
}
const length=rs=>rs.reduce((sum,r)=>sum+r.end-r.start,0);
export function subtract(regions,covered) {
  const out=[],cover=union(covered);
  for(const r of union(regions)){let at=r.start;for(const c of cover){if(c.end<=at)continue;if(c.start>=r.end)break;if(c.start>at)out.push({start:at,end:Math.min(c.start,r.end)});at=Math.max(at,c.end);if(at>=r.end)break;}if(at<r.end)out.push({start:at,end:r.end});}
  return out;
}
export function diagnostics(words,audio,missing=[]) {
  const events=[],add=(type,start,end,summary,wordIds=[],status='needs_audio_confirmation',source='word-alignment')=>events.push({id:'e'+events.length,type,start:round(start),end:round(end),summary,wordIds,status,source,timing:'aligned',scoreEffect:'diagnostic-only'});
  for(const r of missing)if(r.end-r.start>=.3)add('unrepresented-audio',r.start,r.end,'这里有疑似声音，但没有相应的可靠词语，请回听判断是漏识别、噪声还是难以听清的表达。',[],'needs_audio_confirmation','energy-candidate');
  const clean=w=>w.word.toLowerCase().replace(/[^a-z']/g,'');
  for(let i=0;i<words.length;i++) {
    const w=words[i],token=clean(w),prev=words[i-1];
    if(prev&&w.offset-prev.offset-prev.duration>=.6)add('pause',prev.offset+prev.duration,w.offset,'此处有停顿，需要结合原音区分换气、意群边界和犹豫。',[prev.id,w.id]);
    if(/^(um|uh|erm|er|hmm)$/.test(token))add('filled-pause',w.offset,w.offset+w.duration,'识别到可能的填充停顿；是否影响连贯表达需回听。',[w.id]);
    if(token==='sorry'||(token==='mean'&&prev&&clean(prev)==='i'))add('self-correction',prev?.offset??w.offset,w.offset+w.duration,'可能有自我修正；内容按最终明确表达核对，声音过程保留。',[...(prev?[prev.id]:[]),w.id]);
    if(prev&&token&&token===clean(prev)) {
      const ordinary=['had','that','very','so','really'].includes(token);
      add(ordinary?'repetition-context':'possible-repetition',prev.offset,w.offset+w.duration,ordinary?'相邻词重复可能是合法语法或强调，不自动认定卡顿。':'发现相邻重复词，请回听判断是否在找词或重新尝试。',[prev.id,w.id],ordinary?'context-dependent':'needs_audio_confirmation');
    }
    // Keep both occurrences: language repetitions are never SDK duplicates.
    for(let n=2;n<=4&&i+2*n<=words.length;n++) {
      if(words.slice(i,i+n).every((x,j)=>clean(x)&&clean(x)===clean(words[i+n+j]))&&words[i+n].offset-words[i+n-1].offset-words[i+n-1].duration<2) {
        const group=words.slice(i,i+2*n);add('possible-restart',w.offset,group.at(-1).offset+group.at(-1).duration,'相邻短语重复，可能重新起句，也可能有语义用途；请回听确认。',group.map(x=>x.id));break;
      }
    }
  }
  const scores=words.map(w=>w.accuracy).filter(validScore).sort((a,b)=>a-b);
  return {events:events.slice(0,80),eventCount:events.length,wordAccuracy:{count:scores.length,min:scores[0]??null,median:scores.length?round((scores[Math.floor((scores.length-1)/2)]+scores[Math.floor(scores.length/2)])/2):null,below70:scores.filter(x=>x<70).length,lowWordIds:words.filter(w=>validScore(w.accuracy)&&w.accuracy<70).map(w=>w.id)},speakingRate:words.length&&audio.spanSeconds>0?round(words.length*60/audio.spanSeconds):null,rateUsedForScore:false};
}
export function assessEvidence({events=[],processing={},audio={},runId='',audioHash='',maxSeconds=45,shortAnswer=false,diagnosticOnly=false}={}) {
  const issues=[],warnings=[],seen=new Map(),segments=[],noMatch=[],rawEvents=[];
  let duplicates=0;
  const problem=message=>{if(!issues.includes(message))issues.push(message);};
  const windowSeconds=audio.duration,optionalScores=shortAnswer||diagnosticOnly;
  if(!Number.isFinite(windowSeconds)||windowSeconds<=0||windowSeconds>maxSeconds)problem('录音时长无效。');
  if(processing.started!==true||processing.endedNormally!==true||processing.error||!['session-stopped','end-of-stream'].includes(processing.termination))problem('录音处理没有正常完整结束。');
  if(!Number.isFinite(processing.submittedSeconds)||Math.abs(processing.submittedSeconds-windowSeconds)>.04)problem('实际送评时间窗与原录音不一致。');
  if(!Array.isArray(audio.candidateSpeechIntervals))problem('缺少原音频候选语音时间轴。');
  if(!(shortAnswer?(audio.rms>.003&&audio.speechSeconds>=.1&&audio.clippingRatio<.1):audio.reliable))problem('录音信号不足以可靠判断，请检查原录音。');
  const timing=(offset,duration)=>Number.isFinite(offset)&&Number.isFinite(duration)&&offset>=0&&duration>0&&(offset+duration)/1e7<=windowSeconds+.04;
  for(const event of events) {
    if(!event||event.type==='interim')continue;
    if(!['final','nomatch'].includes(event.type)){problem('存在未知识别事件。');continue;}
    const r=event.payload;
    rawEvents.push(event);
    if(!r||typeof r!=='object'){problem('缺少识别事件内容。');continue;}
    const session=event.sessionId||processing.sessionId||runId;
    const payload=stable(r),key=session+'|'+(r.Id||event.resultId||stable([r.Offset,r.Duration,r.RecognitionStatus]));
    if(!r.Id&&!event.resultId)warnings.push('个别事件没有供应商ID，按会话与时间窗识别重复，身份可靠性有限。');
    if(seen.has(key)){if(seen.get(key)===payload)duplicates++;else problem('相同识别事件出现不一致内容。');continue;}seen.set(key,payload);
    if(event.type==='nomatch'||r.RecognitionStatus!=='Success'){
      noMatch.push({id:r.Id||event.resultId||key,reason:r.RecognitionStatus||'NoMatch',start:Number.isFinite(r.Offset)?r.Offset/1e7:null,end:timing(r.Offset,r.Duration)?(r.Offset+r.Duration)/1e7:null});continue;
    }
    if(!timing(r.Offset,r.Duration)){problem('语音片段时间无效或超出本轮录音。');continue;}
    const best=r.NBest?.[0];
    if(!best||!Array.isArray(best.Words)||!best.Words.length||(!optionalScores&&!validScore(best.PronunciationAssessment?.FluencyScore))){problem('识别片段缺少词语或流利度数据。');continue;}
    const confidence=best.Confidence;
    if(confidence!==undefined&&(!Number.isFinite(confidence)||confidence<0||confidence>1))problem('识别可信度字段无效。');
    segments.push({id:r.Id||event.resultId||'derived-'+segments.length,sessionId:session,start:r.Offset/1e7,end:(r.Offset+r.Duration)/1e7,fluency:validScore(best.PronunciationAssessment?.FluencyScore)?best.PronunciationAssessment.FluencyScore:null,confidence:Number.isFinite(confidence)?confidence:null,lexical:best.Lexical??null,display:best.Display??r.DisplayText??null,best});
  }
  segments.sort((a,b)=>a.start-b.start);
  const words=[];
  for(let i=0;i<segments.length;i++) {
    const segment=segments[i];
    if(i&&segment.start<segments[i-1].end-.00001)problem('不同识别事件的时间重叠，需要核对来源。');
    for(const w of segment.best.Words) {
      if(typeof w.Word!=='string'||!w.Word.trim()||!timing(w.Offset,w.Duration)||(!optionalScores&&!validScore(w.PronunciationAssessment?.AccuracyScore))){problem('词语分数或时间位置无效。');continue;}
      const offset=w.Offset/1e7,duration=w.Duration/1e7;
      if(offset<segment.start-.04||offset+duration>segment.end+.04)problem('词语位置与所属片段不一致。');
      words.push({id:'w'+words.length,segmentId:segment.id,word:w.Word,offset,duration,accuracy:validScore(w.PronunciationAssessment?.AccuracyScore)?w.PronunciationAssessment.AccuracyScore:null,errorType:w.PronunciationAssessment?.ErrorType??null,phonemes:(w.Phonemes||[]).map(p=>({phoneme:p.Phoneme,accuracy:p.PronunciationAssessment?.AccuracyScore??null}))});
    }
  }
  for(let i=1;i<words.length;i++)if(words[i].offset<words[i-1].offset+words[i-1].duration-.00001)problem('词语时间重叠或顺序异常，不能可靠对齐。');
  if(!words.length)problem('没有可用的词级声音证据，不能生成成绩。');
  const utterances=union(segments.map(s=>({start:s.start,end:s.end}))),wordRegions=union(words.map(w=>({start:w.offset,end:w.offset+w.duration})));
  let candidates=[];try{candidates=union(audio.candidateSpeechIntervals||[]);if(candidates.some(r=>r.end>windowSeconds+.04))problem('候选语音超出录音。');if(!candidates.length)problem('没有候选语音区域，不能生成完整声音成绩。');}catch{problem('候选语音时间轴无效。');}
  const padded=words.map(w=>({start:Math.max(0,w.offset-.15),end:Math.min(windowSeconds,w.offset+w.duration+.15)})),missing=subtract(candidates,padded);
  const missingSeconds=length(missing),candidateSeconds=length(candidates);
  // Screening for review, never a PTE deduction or a claim that energy is VAD truth.
  if(missing.some(r=>r.end-r.start>=.8)||(missingSeconds>=3&&missingSeconds/Math.max(candidateSeconds,.01)>.2))problem('疑似说话区域没有充分对应识别词语，需要声音证据复核。');
  for(const r of noMatch) {
    if(r.start===null||r.end===null){problem('未识别片段缺少时间位置，无法确认是否遗漏回答。');continue;}
    if(r.start<0||r.end>windowSeconds+.04){problem('未识别片段超出录音。');continue;}
    const overlap=length(candidates)-length(subtract(candidates,[r]));
    if(overlap>=.25)problem('疑似说话区域返回了未识别事件，与完整识别结论不一致，请回听核对。');
  }
  const duration=segments.reduce((n,s)=>n+s.end-s.start,0),span=segments.length?segments.at(-1).end-segments[0].start:0;
  const accuracy=words.length&&words.every(w=>validScore(w.accuracy))?round(words.reduce((n,w)=>n+w.accuracy,0)/words.length):null;
  // Compatibility only. A new rubric model lives under a separate shadow policy.
  const fluency=duration&&span&&segments.every(s=>validScore(s.fluency))?round(segments.reduce((n,s)=>n+s.fluency*(s.end-s.start),0)/span):null;
  const extras=segments.some(s=>'ProsodyScore' in (s.best.PronunciationAssessment||{})||s.best.ContentAssessment!==undefined);
  const monotoneSegments=segments.filter(s=>s.best.Words.some(w=>w.PronunciationAssessment?.Feedback?.Prosody?.Intonation?.Monotone)).map(s=>s.id);
  const diag=diagnostics(words,audio,missing);diag.accuracy=accuracy;diag.fluency=fluency;
  diag.monotoneSegments=[...new Set(monotoneSegments)];
  // ASR confidence concerns the recognized text. Keep every word and its actual
  // acoustic score, and give content assessment the unresolved text locations.
  const uncertainSegments=segments.filter(s=>Number.isFinite(s.confidence)&&s.confidence<.4).map(s=>({segmentId:s.id,start:round(s.start),end:round(s.end),confidence:s.confidence,wordIds:words.filter(w=>w.segmentId===s.id).map(w=>w.id),text:words.filter(w=>w.segmentId===s.id).map(w=>w.word).join(' ')}));
  if(uncertainSegments.length){
    if(uncertainSegments.length===segments.length&&!optionalScores)problem('全部识别片段可信度不足，需要回听核对整段回答。');
    for(const s of uncertainSegments)diag.events.push({id:'asr-'+s.segmentId,type:'asr-confidence',start:s.start,end:s.end,wordIds:s.wordIds,summary:'此段识别文字可信度较低，请回听核对；不是发音扣分。',status:'needs_audio_confirmation',source:'azure-asr-confidence',timing:'aligned',scoreEffect:'diagnostic-only'});
    diag.eventCount+=uncertainSegments.length;
  }
  const status=issues.length?'needs-review':'scored';
  return {version:EVIDENCE_VERSION,status,reason:issues.join(' '),issues,warnings:[...new Set(warnings)],accuracy:status==='scored'?accuracy:null,fluency:status==='scored'?fluency:null,pteOverall:null,
    assessmentPolicy:'oral-transcript-scope-2',transcription:{status:uncertainSegments.length?'needs-review':'screen-passed',method:'asr-confidence-screen-0.4',notPronunciationScore:true,segments:uncertainSegments},
    audioHash,runId,referenceText:'',locale:'en-US',sdkVersion:'1.53.0',alignmentRevision:audioHash+':azure-words-1',completeness:null,
    processing,coverage:{method:'energy-candidate-v1',candidateSeconds:round(candidateSeconds),unrepresentedSeconds:round(missingSeconds),unrepresented:missing.map(r=>({start:round(r.start),end:round(r.end)})),utteranceSeconds:round(length(utterances)),wordSeconds:round(length(wordRegions)),speechRepresented:status==='scored'?'screen-passed':'needs-review',notProofOfVerbatimRecognition:true},
    transcript:words.map(w=>w.word).join(' '),readableTranscript:segments.map(s=>s.display||s.lexical||'').join(' '),transcriptSource:'azure-final-words',verbatimGuaranteed:false,
    words,wordCount:words.length,lastWordEndSeconds:words.length?round(Math.max(...words.map(w=>w.offset+w.duration))):null,segments:segments.map(({best,...rest})=>rest),
    noMatch,duplicates,rawEvents,diagnostics:diag,capabilities:{accuracy:accuracy===null?'unavailable':'available',fluency:fluency===null?'unavailable':'compatibility-aggregation',prosody:extras?'unexpected-return':'disabled-cost-boundary',stress:'unavailable'},paidExtrasReturned:extras,
    aggregation:{accuracy:'mean of Azure word accuracy',fluency:'v320 duration-weighted segment score / first-to-last span (compatibility)',spanSeconds:round(span),segmentSeconds:round(duration)},
    audio:{duration:audio.duration,method:audio.method,candidateSpeechIntervals:candidates,rms:audio.rms,reliable:audio.reliable,speechSeconds:audio.speechSeconds,clippingRatio:audio.clippingRatio,spanSeconds:audio.spanSeconds,leadingSeconds:audio.leadingSeconds,trailingSeconds:audio.trailingSeconds}};
}
