export function tokenize(value){return String(value||'').toLowerCase().replace(/[‘’ʼ]/g,"'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g)||[];}
// 逐词对齐（错误数最少；一样少时取对上的词最多的）。
// ignoreBoundary：句子前后多说的词不算错（RS）；ignoreFillers：um、uh 不算词。
// 句尾有两种对法一样好时（漏读最后一词，或最后一词被写成别的样子），取后一种，这样评分模型能看到“files → file's”并判断是不是同音。
// preferEarly 只给 raScope 找“读到哪里”用：一样好时让原文前面的词先对上。
export function align(reference,transcript,{ignoreBoundary=false,ignoreFillers=false,preferEarly=false}={}){
 const r=tokenize(reference),all=tokenize(transcript);if(r.length>400||all.length>800)throw new Error('对齐文本超出本题上限，请检查转写。');
 const ignoredFillers=[],indices=[],s=all.filter((w,i)=>{if(ignoreFillers&&['um','uh','erm','hmm'].includes(w)){ignoredFillers.push({word:w,spokenIndex:i});return false;}indices.push(i);return true;});
 const n=r.length,m=s.length,width=m+1,cost=new Int16Array((n+1)*width),matches=new Int16Array(cost.length),from=new Uint8Array(cost.length);
 for(let i=1;i<=n;i++){cost[i*width]=i;from[i*width]=2;}
 for(let j=1;j<=m;j++){cost[j]=ignoreBoundary?0:j;from[j]=3;}
 for(let i=1;i<=n;i++)for(let j=1;j<=m;j++){
  const k=i*width+j,equal=r[i-1]===s[j-1],diag={p:k-width-1,c:equal?0:1,match:equal?1:0,op:1},up={p:k-width,c:1,match:0,op:2},candidates=preferEarly?[up,diag,{p:k-1,c:1,match:0,op:3}]:[diag,up,{p:k-1,c:1,match:0,op:3}];
  let best;for(const x of candidates){x.total=cost[x.p]+x.c;x.count=matches[x.p]+x.match;if(!best||x.total<best.total||(x.total===best.total&&x.count>best.count))best=x;}
  cost[k]=best.total;matches[k]=best.count;from[k]=best.op;
 }
 let end=m;if(ignoreBoundary){end=0;for(let j=1;j<=m;j++){const k=n*width+j,b=n*width+end;if(cost[k]<cost[b]||(cost[k]===cost[b]&&matches[k]>=matches[b]))end=j;}}
 let i=n,j=end;const operations=[];while(i>0||(!ignoreBoundary&&j>0)){
  const op=from[i*width+j];if(op===1){--i;--j;operations.push({type:r[i]===s[j]?'match':'substitution',referenceIndex:i,spokenIndex:indices[j],reference:r[i],spoken:s[j]});}
  else if(op===2){--i;operations.push({type:'deletion',referenceIndex:i,spokenIndex:null,reference:r[i],spoken:null});}
  else if(op===3){--j;operations.push({type:'insertion',referenceIndex:null,spokenIndex:indices[j],reference:null,spoken:s[j]});}else break;
 }
 operations.reverse();const count=t=>operations.filter(o=>o.type===t).length,ignoredBoundary=ignoreBoundary?[...s.slice(0,j).map((word,k)=>({word,spokenIndex:indices[k]})),...s.slice(end).map((word,k)=>({word,spokenIndex:indices[end+k]}))]:[];
 return {referenceTokens:r,spokenTokens:all,matches:count('match'),substitutions:count('substitution'),deletions:count('deletion'),insertions:count('insertion'),errors:count('substitution')+count('deletion')+count('insertion'),operations,ignoredBoundary,ignoredFillers};
}
// RA 可以只读第一句，也可以读到一半停下：按“实际读到的位置”评分，没读到的不算错。
// 1. 先按整段对齐，从开头往后找读到哪里：相邻两个读对的词之间最多隔 3 个词；隔得更远时，要从那里起 6 个词里读对 4 个才算接着读。
//    读完以后零星补说的一两个词碰巧和后文相同，不算读到那里。
// 2. 参照至少是第一句（第一句没读完，没读的照样算漏读）；读过第一句就评到读到的位置为止，可以停在句子中间。
// 3. 读到的位置之后还说了不少词（至少是剩下原文词数的一半，多半是后面认得很差）→ 按整段评；只零星说了几个词 → 这几个词不进练习评分。
// 4. 真考试按整段算：内容原分 = 练习内容分 + beyondCredit（后面零星对上的词，通常是 0），满分是整段词数。
// 只有一句的题、没给第一句、一个词也没对上，都按整段。
const fillers=['um','uh','erm','hmm'];
// 每个词在原文里的起止位置（和 tokenize 同一套切法）；小写后长度变了（极少见的字符）就返回 null，调用方改用词拼回的文字。
function spans(value){const t=String(value||''),low=t.toLowerCase().replace(/[‘’ʼ]/g,"'");if(low.length!==t.length)return null;const out=[],re=/[a-z0-9]+(?:'[a-z0-9]+)*/g;let m;while((m=re.exec(low)))out.push([m.index,m.index+m[0].length]);return out;}
// 每句结尾是第几个词（累计）：第一句的结尾用题目材料里给的第一句，其余按句号、问号、叹号分（缩写和小数点不算），只用来写“读完前几句”。
export function sentenceEnds(passage,first){
 const p=String(passage||'').trim(),s=String(first||'').trim(),n=tokenize(p).length,k=tokenize(s).length,ends=[];if(!n)return ends;
 if(k>=n&&p.startsWith(s))return [n];
 let rest=p,count=0;if(k&&p.startsWith(s)){ends.push(k);count=k;rest=p.slice(s.length);}
 const guarded=rest.replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|St|vs|etc|No|Fig|Jr|Sr|e\.g|i\.e|U\.S|U\.K|a\.m|p\.m)\./gi,v=>v.replace(/\./g,'·')).replace(/(\d)\.(?=\d)/g,'$1·'),re=/[.!?]["'’”)]*(?=\s|$)/g;
 let from=0,m;while((m=re.exec(guarded))){const w=tokenize(rest.slice(from,m.index+m[0].length)).length;from=m.index+m[0].length;if(w&&count+w<n){count+=w;ends.push(count);}}
 ends.push(n);return ends;
}
// 读到的位置：返回读到第几个词为止（不含）。ops 是整段对齐的结果，按原文顺序。
function readEnd(ops,n){
 const hit=ops.filter(o=>o.type==='match').map(o=>o.referenceIndex),seen=new Set(hit);let last=-1;
 for(const r of hit){if(r-last<=4){last=r;continue;}let run=0;for(let x=r;x<r+6&&x<n;x++)if(seen.has(x))run++;if(run>=4)last=r;}
 return last+1;
}
export function raScope(passage,sentence,transcript){
 const p=String(passage||'').trim(),s=String(sentence||'').trim(),said=String(transcript||''),k=tokenize(s).length,n=tokenize(p).length,ends=sentenceEnds(p,s);
 const at=e=>{const done=ends.filter(x=>x<=e);return {sentenceWords:k,passageWords:n,readWords:e,sentencesRead:done.length,extraWords:e-(done.at(-1)||0)};};
 const whole_=later=>({scope:'passage',text:p,transcript:said,...at(n),laterRead:later,beyondCredit:0});
 if(!k||k>=n||!p.startsWith(s))return whole_(null);
 const whole=align(p,said,{ignoreFillers:true,preferEarly:true}),ops=whole.operations,later=ops.filter(o=>o.type==='match'&&o.referenceIndex>=k).length;
 if(!whole.matches)return whole_(later);
 const e=Math.max(k,readEnd(ops,n));if(e>=n)return whole_(later);
 let last=-1;for(const o of ops)if((o.type==='match'||o.type==='substitution')&&o.referenceIndex<e)last=Math.max(last,o.spokenIndex);
 if(last<0)return whole_(later);
 const rest=whole.spokenTokens.slice(last+1).filter(w=>!fillers.includes(w));
 if(rest.length*2>=n-e)return whole_(later);
 const beyondCredit=rest.length?(n-e)-align(whole.referenceTokens.slice(e).join(' '),rest.join(' ')).errors:0;
 const ps=spans(p),ts=spans(said);let text=s;
 if(e>k){if(ps){let end=ps[e-1][1];while(end<p.length&&/[^\s\w]/.test(p[end]))end++;text=p.slice(0,end).trim();}else text=whole.referenceTokens.slice(0,e).join(' ');}
 const cut=ts?said.slice(0,ts[last][1]).trim():whole.spokenTokens.slice(0,last+1).join(' ');
 return {scope:e===k?'sentence':'prefix',text,transcript:cut,...at(e),laterRead:later,beyondCredit};
}
