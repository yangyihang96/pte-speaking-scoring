// 声音证据 → 发音、流利度两项 0–5 档（一位小数）。纯计算，不调用任何模型：同一份证据永远得到同一档位。
// 每项都先算出一个“负担”数，再按下面的锚点表插值成档位。锚点参照 PTE 官方 0–5 档的文字描述设定，
// 再用 29 段真实练习录音核对过中位水平；没有和人工评分或官方成绩对过，只能当练习参考。
import { NUMBER_WORDS } from './number-reading.js';

// v2：数字词连着重复（twenty twenty）不再算卡顿。改了规则就加一，旧成绩的版本仍然认（policy.js）。
export const AZURE_BANDS_VERSION='azure-bands-v2',version=AZURE_BANDS_VERSION;
const valid=n=>Number.isFinite(n)&&n>=0&&n<=100;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const round1=n=>Math.round(n*10)/10, round2=n=>Math.round(n*100)/100;
const share=(list,test)=>list.length?100*list.filter(test).length/list.length:0;
// 分段线性插值：anchors 按 x 递增。
export function interpolate(x,anchors){
  if(x<=anchors[0][0])return anchors[0][1];
  for(let i=1;i<anchors.length;i++){const [x1,y1]=anchors[i],[x0,y0]=anchors[i-1];if(x<=x1)return y0+(y1-y0)*(x-x0)/(x1-x0);}
  return anchors.at(-1)[1];
}
const FILLERS=/^(um|uh|erm|er|hmm|ah|eh)$/;
const ORDINARY_REPEATS=new Set(['had','that','very','so','really']);
const clean=w=>String(w?.word||'').toLowerCase().replace(/[^a-z']/g,'');
// 相邻两个词相同、又不是强调（very very）或数字（twenty twenty），才当成重复。
const repeated=(tokens,i)=>i>0&&!!tokens[i]&&tokens[i]===tokens[i-1]&&!ORDINARY_REPEATS.has(tokens[i])&&!NUMBER_WORDS.has(tokens[i]);

// 发音：看“说偏的音素”占比。PTE 描述：5 几乎无误；4 少量轻微偏差；3 多数正确、个别词不清；2 部分音持续读错；1 大量读错、约三分之一难懂。
// Azure 音素分 <80 记为“有偏差”，<60 记为“明显读错”；再加上整词 <60（听者可能听不清）的占比。
const PRONUNCIATION_ANCHORS=[[3,5],[9.5,4],[18.5,3],[32,2],[55,1],[80,0]];
export function pronunciation(words){
  const phonemes=words.flatMap(w=>(w.phonemes||[]).map(p=>p?.accuracy)).filter(valid);
  const wordScores=words.map(w=>w.accuracy).filter(valid);
  const basis=phonemes.length>=8?phonemes:wordScores;
  const below80=share(basis,n=>n<80),below60=share(basis,n=>n<60),unclearWords=share(wordScores,n=>n<60);
  const load=below80+1.5*below60+0.5*unclearWords;
  return {band:round1(clamp(interpolate(load,PRONUNCIATION_ANCHORS),0,5)),metrics:{basis:phonemes.length>=8?'phoneme':'word',units:basis.length,below80:round1(below80),below60:round1(below60),unclearWords:round1(unclearWords),load:round1(load)}};
}

// 流利度 = 连贯（停顿/重复/改口）和节奏（虚词是否弱读）两部分，取较弱的一项为主。PTE 描述：
// 5 节奏流畅、无犹豫重复；4 节奏可接受、断句和重读恰当、最多一次犹豫/重复；3 速度可以但不均匀、多于一次犹豫；
// 2 不均匀或一字一顿、有一两次长停顿；1 断句差、按音节一顿一顿、多次长停顿；0 吃力、几乎没有断句。
// 连贯：词间空隙 0.5–1 秒算短犹豫（每 15 秒允许一次正常换气/意群停顿），1–2 秒算长停顿，2 秒以上算很长停顿；
// 填充音、相邻重复、重复短语、“sorry/I mean”式改口各记一次；负担按 40 秒答题折算，长短题可比。
const CONTINUITY_ANCHORS=[[0,5],[1,4.4],[3,3.7],[5.5,3],[8.5,2.2],[12,1.5],[18,0.6],[24,0]];
const AZURE_ANCHORS=[[50,0.3],[70,1.5],[80,2.3],[87,3.1],[93,4],[98,4.7],[100,5]];
// 节奏：英语是重音计时，虚词（the/of/to/is…）弱读、比实词短；逐字同长是“按音节计时”的口音节奏。
// 指标＝虚词与实词“每个音素平均时长”之比：合成母语朗读约 0.75，真实练习录音约 0.86–1.14（29 段录音，中位约 1.0）。
const RHYTHM_ANCHORS=[[0.72,5],[0.8,4.4],[0.88,3.7],[0.96,3.2],[1.04,2.8],[1.15,2.4],[1.3,1.8],[1.5,1]];
const FUNCTION_WORDS=new Set('a an the of to in on at for from by with and or but as is are was were be been being it its this that these those which who whom there here we you they he she i can could will would shall should may might must do does did has have had than then so if into onto about over under up out our your their his her my me us them not no nor'.split(' '));
export function continuity(words,segments){
  const n=words.length,first=words[0],last=words[n-1];
  const span=Math.max(last.offset+last.duration-first.offset,.5),minutes=span/60;
  const gaps=[];for(let i=1;i<n;i++)gaps.push(Math.max(0,words[i].offset-(words[i-1].offset+words[i-1].duration)));
  const short=gaps.filter(g=>g>=.5&&g<1).length,long=gaps.filter(g=>g>=1&&g<2).length,veryLong=gaps.filter(g=>g>=2).length;
  const tokens=words.map(clean);
  let fillers=0,repeats=0,restarts=0,corrections=0;
  for(let i=0;i<n;i++){
    const t=tokens[i];
    if(FILLERS.test(t))fillers++;
    if(repeated(tokens,i))repeats++;
    if(t==='sorry'||(t==='mean'&&tokens[i-1]==='i'))corrections++;
    for(let k=2;k<=4&&i+2*k<=n;k++){const part=tokens.slice(i,i+k);if(part.every((x,j)=>x&&x===tokens[i+k+j])&&!part.every(x=>NUMBER_WORDS.has(x))){restarts++;break;}}
  }
  const allowance=span/15,load=Math.max(0,short-allowance)*.5+long+2*veryLong+fillers+repeats+restarts+corrections;
  const perForty=load*40/Math.max(span,10);
  let band=interpolate(perForty,CONTINUITY_ANCHORS);
  const wpm=n/minutes;
  // 语速过慢＝吃力；词间 0.2–0.5 秒的小停顿过密＝一字一顿；两次 ≥0.5 秒停顿之间的平均词数太少＝不成句。
  const slow=clamp((125-wpm)*.02,0,1.2);
  const micro=gaps.filter(g=>g>=.2&&g<.5).length/minutes,choppy=clamp((micro-16)*.03,0,.6);
  const runs=[];let run=1;for(const g of gaps){if(g>=.5){runs.push(run);run=1;}else run++;}runs.push(run);
  const mlr=runs.reduce((a,b)=>a+b,0)/runs.length,shortRuns=clamp((7-mlr)*.12,0,.6);
  band-=slow+choppy+shortRuns;
  // 参考 Azure 自带的片段流利度（含片段间空白，按总时长折算），占 20%。
  const timed=segments.filter(s=>valid(s.fluency)&&s.end>s.start);
  const segSeconds=timed.reduce((a,s)=>a+s.end-s.start,0);
  const azure=timed.length&&segSeconds?timed.reduce((a,s)=>a+s.fluency*(s.end-s.start),0)/Math.max(segSeconds,span):null;
  if(azure!==null)band=.8*band+.2*interpolate(azure,AZURE_ANCHORS);
  return {band:clamp(band,0,5),metrics:{words:n,spanSeconds:round2(span),wordsPerMinute:Math.round(wpm),shortPauses:short,longPauses:long,veryLongPauses:veryLong,fillers,repeats,restarts,corrections,meanRunWords:round1(mlr),microPausesPerMinute:round1(micro),loadPer40s:round1(perForty),azureFluency:azure===null?null:round1(azure)}};
}
export function rhythm(words){
  const fn=[],content=[];
  for(const w of words){const k=(w.phonemes||[]).length;if(!k||!(w.duration>0))continue;(FUNCTION_WORDS.has(clean(w))?fn:content).push(w.duration/k);}
  if(fn.length<8||content.length<8)return {band:null,metrics:{functionWords:fn.length,contentWords:content.length,reductionRatio:null}};
  const mean=a=>a.reduce((x,y)=>x+y,0)/a.length,ratio=mean(fn)/mean(content);
  return {band:interpolate(ratio,RHYTHM_ANCHORS),metrics:{functionWords:fn.length,contentWords:content.length,reductionRatio:round2(ratio)}};
}
export function fluency(words,segments=[]){
  const c=continuity(words,segments),r=rhythm(words);
  // 以较弱一项为主，较强一项只补回差距的 20%：节奏好但频繁卡顿、或流畅但逐字同长，都到不了高档。
  const band=r.band===null?c.band:Math.min(c.band,r.band)+.2*Math.abs(c.band-r.band);
  return {band:round1(clamp(band,0,5)),metrics:{...c.metrics,continuityBand:round1(c.band),rhythmBand:r.band===null?null:round1(r.band),...r.metrics}};
}

// 回听位置：只给位置和极短标签，不写判分理由。
export function replay(words,limit=8){
  const items=[];
  for(let i=1;i<words.length;i++){const g=words[i].offset-(words[i-1].offset+words[i-1].duration);if(g>=1)items.push({kind:'pause',start:round2(words[i-1].offset+words[i-1].duration),end:round2(words[i].offset),summary:`停顿 ${g.toFixed(1)} 秒`,weight:g});}
  const tokens=words.map(clean);
  for(let i=1;i<words.length;i++){
    if(FILLERS.test(tokens[i]))items.push({kind:'fluency',start:round2(words[i].offset),end:round2(words[i].offset+words[i].duration),summary:'填充音',weight:1.2});
    else if(repeated(tokens,i))items.push({kind:'fluency',start:round2(words[i-1].offset),end:round2(words[i].offset+words[i].duration),summary:`重复“${words[i].word}”`,weight:1.1});
  }
  for(const w of words.filter(w=>valid(w.accuracy)&&w.accuracy<60).sort((a,b)=>a.accuracy-b.accuracy).slice(0,6))
    items.push({kind:'pronunciation',start:round2(w.offset),end:round2(w.offset+w.duration),summary:`“${w.word}”发音`,weight:(60-w.accuracy)/20+.5});
  return items.sort((a,b)=>b.weight-a.weight).slice(0,limit).sort((a,b)=>a.start-b.start).map(({weight,...rest})=>rest);
}

// 输入是 speech-evidence.js 的已通过检查的证据（words 按时间排序、segments 带 fluency）。
export function assessBands(evidence){
  if(evidence?.status!=='scored'||!Array.isArray(evidence.words)||!evidence.words.length)return null;
  const words=evidence.words.filter(w=>Number.isFinite(w.offset)&&Number.isFinite(w.duration)).slice().sort((a,b)=>a.offset-b.offset);
  if(!words.length)return null;
  const p=pronunciation(words),f=fluency(words,evidence.segments||[]);
  return {version,scale:5,status:'scored',pronunciationBand:p.band,fluencyBand:f.band,
    audioHash:evidence.audioHash||null,alignmentRevision:evidence.alignmentRevision||null,
    metrics:{pronunciation:p.metrics,fluency:f.metrics},replay:replay(words)};
}
// 档位合法性：0–5、最多一位小数，且与本轮声音证据绑定。
export function bandsReady(bands,evidence){
  return !!(bands&&bands.version===version&&bands.scale===5&&bands.status==='scored'
    &&[bands.pronunciationBand,bands.fluencyBand].every(n=>Number.isFinite(n)&&n>=0&&n<=5&&Math.abs(n*10-Math.round(n*10))<1e-9)
    &&(!evidence||(bands.audioHash===evidence.audioHash&&bands.alignmentRevision===evidence.alignmentRevision)));
}
