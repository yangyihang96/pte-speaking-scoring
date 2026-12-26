// 不靠识别服务，只看声音能量：哪些时间段像在说话、有没有削顶、录音可不可靠。
// 用途是给识别结果“对账”（有声音却没有词 → 可能漏识别），不直接参与打分。
// 每 20 毫秒算一次响度；200 毫秒以内的空隙当成音节之间的自然间隔补上，100 毫秒以内的短促声音当噪声去掉。
const round = n => Math.round(n * 100) / 100;

export function analyzeSamples(samples, sampleRate) {
  if (!samples?.length || !Number.isFinite(sampleRate) || sampleRate < 8000) return null;
  const step = Math.round(sampleRate*.02), rms = [];
  let clipped=0, energy=0;
  for (let i=0;i<samples.length;i+=step) {
    let sum=0, count=Math.min(step,samples.length-i);
    for(let j=0;j<count;j++){const v=samples[i+j];if(!Number.isFinite(v))return null;sum+=v*v;if(Math.abs(v)>=.985)clipped++;}
    rms.push(Math.sqrt(sum/count));energy+=sum;
  }
  const sorted=[...rms].sort((a,b)=>a-b), low=sorted[Math.floor(sorted.length*.15)]||0, high=sorted[Math.floor(sorted.length*.9)]||0;
  const threshold=Math.max(.0025,Math.min(.02,high>low*3?low*3:high*.22));
  const voiced=rms.map(v=>v>threshold);
  // Bridge sub-200ms gaps; syllable boundaries should not count as pauses.
  for(let i=0;i<voiced.length;){if(voiced[i]){i++;continue;}const start=i;while(i<voiced.length&&!voiced[i])i++;if(start>0&&i<voiced.length&&i-start<10)voiced.fill(true,start,i);}
  for(let i=0;i<voiced.length;){if(!voiced[i]){i++;continue;}const start=i;while(i<voiced.length&&voiced[i])i++;if(i-start<5)voiced.fill(false,start,i);}
  const duration=samples.length/sampleRate, first=voiced.indexOf(true), last=voiced.lastIndexOf(true), pauses=[];
  if(first>=0)for(let i=first;i<=last;){if(voiced[i]){i++;continue;}const start=i;while(i<=last&&!voiced[i])i++;if((i-start)*.02>=.6)pauses.push({start:round(start*.02),seconds:round((i-start)*.02)});}
  const speechSeconds=voiced.filter(Boolean).length*.02, span=first<0?0:Math.min(duration,(last+1)*.02)-first*.02;
  const candidateSpeechIntervals=[];
  for(let i=0;i<voiced.length;){if(!voiced[i]){i++;continue;}const start=i;while(i<voiced.length&&voiced[i])i++;candidateSpeechIntervals.push({start:round(start*.02),end:round(Math.min(duration,i*.02))});}
  return {method:'energy-v1',duration:round(duration),candidateSpeechIntervals,speechSeconds:round(Math.min(duration,speechSeconds)),spanSeconds:round(span),leadingSeconds:round(first<0?duration:first*.02),trailingSeconds:round(first<0?0:Math.max(0,duration-(last+1)*.02)),pauses, pauseSeconds:round(pauses.reduce((n,p)=>n+p.seconds,0)),clippingRatio:round(clipped/samples.length),rms:Math.sqrt(energy/samples.length),reliable:first>=0&&span>=2&&high>.003&&clipped/samples.length<.1};
}
