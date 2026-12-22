/* Oncheon MS attendance-sheet OCR, merit-entry integration. All image operations and inference stay in the browser. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id), file=$('ocrFile'), preview=$('ocrCanvas');
 const cls=[...Array.from({length:8},(_,i)=>`1-${i+1}`),...Array.from({length:7},(_,i)=>`2-${i+1}`),...Array.from({length:7},(_,i)=>`3-${i+1}`)];
 const categories=['명찰','교복','지각','용모','기타'];
 const suggested=[['RP07',/명찰/],['RP09',/교복.*미착용/],['RP01',/지각/],['RP06',/염색|파마|화장|악세서리|액세서리/],null];
 function initialCode(c){const pair=suggested[c];return pair&&data.items.some(i=>i.category==='demerit'&&i.code===pair[0]&&pair[1].test(i.desc))?pair[0]:'';}
 function dayValid(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||v>date())return false;const d=new Date(v+'T12:00:00');return !Number.isNaN(+d)&&d.getFullYear()===+v.slice(0,4)&&d.getMonth()+1===+v.slice(5,7)&&d.getDate()===+v.slice(8,10);}
 function itemFor(c){return data.items.find(i=>i.code===c.code&&i.category==='demerit'&&i.points<0);}
 function recordKey(id,code,day){return id+'|'+code+'|'+day;}
 let recRef=null,recLen=-1,recKeys=new Set(),stuRef=null,stuLen=-1,stuMap=new Map();
 function rosterMatches(id){if(stuRef!==data.students||stuLen!==data.students.length){stuRef=data.students;stuLen=stuRef.length;stuMap=new Map();for(const st of stuRef){const id=idOf(st);if(!stuMap.has(id))stuMap.set(id,[]);stuMap.get(id).push(st)}}return stuMap.get(id)||[];}
 function alreadyRecorded(id,code,day){if(recRef!==data.records||recLen!==data.records.length){recRef=data.records;recLen=recRef.length;recKeys=new Set(recRef.map(r=>recordKey(idOf(r),r.code,r.date)));}return recKeys.has(recordKey(id,code,day));}
 function clearIndexes(){recRef=null;stuRef=null;}


 const NEW_ROWS=25, NEW_COLS=[0,.086,.185,.270,.382,.470,.58,.668,.78,.865,1];
 let layout=null;
 const layoutName=()=>layout==="columns"?"새 항목별 양식":"기존 학반별 양식";
 const position=c=>c.layout==="columns"?categories[c.c]+" · "+(c.r+1)+"행":cls[c.r]+" · "+categories[c.c];
 let source=null,gridGeometry=null,quad=[],editing=false,cells=[],showAll=false,filter='all',busy=false,token=0,worker=null,lastBatch=[],lastDate='',loadName='',refreshQueued=false;
 const setStatus=s=>$('ocrStatus').textContent=s;
 const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c};
 function updateButtons(){const loaded=Boolean(source);$('ocrTools').hidden=!loaded&&!busy;$('ocrRun').disabled=busy||!loaded||quad.length!==4||!layout;$('ocrCorners').disabled=busy||!loaded;$('ocrCancel').disabled=!busy;$('ocrCancel').hidden=!busy;$('ocrClear').disabled=busy||!loaded;$('ocrClear').hidden=!loaded;$('ocrRotateLeft').disabled=busy||!loaded;$('ocrRotateRight').disabled=busy||!loaded;file.disabled=busy;$('ocrPick').disabled=busy;$('ocrPick').textContent=loaded?'사진 추가':'사진 선택';$('ocrDate').disabled=busy;$('ocrMemo').disabled=busy;$('ocrToday').disabled=busy;$('ocrLayout').disabled=busy;$('ocrProgress').hidden=!busy;updateCount(); }
 function showPhoto(){ if(!source)return; const scale=Math.min(1,850/source.width); preview.width=Math.round(source.width*scale);preview.height=Math.round(source.height*scale);const ctx=preview.getContext('2d');ctx.drawImage(source,0,0,preview.width,preview.height);ctx.strokeStyle='#0878e5';ctx.fillStyle='#0878e5';ctx.lineWidth=3;ctx.beginPath();quad.forEach((p,i)=>{const x=p.x*preview.width,y=p.y*preview.height;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)});if(quad.length===4)ctx.closePath();ctx.stroke();quad.forEach((p,i)=>{const x=p.x*preview.width,y=p.y*preview.height;ctx.beginPath();ctx.arc(x,y,7,0,2*Math.PI);ctx.fill();ctx.fillStyle='white';ctx.font='bold 12px sans-serif';ctx.fillText(String(i+1),x+10,y+4);ctx.fillStyle='#0878e5'}); }
 function grayscale(c){const d=c.getContext('2d',{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data;const a=new Uint8Array(c.width*c.height);for(let i=0,j=0;i<d.length;i+=4,j++)a[j]=(d[i]*77+d[i+1]*150+d[i+2]*29)>>8;return a;}
 function lines(gray,w,h,vertical,top=0,bottom=h){const length=vertical?w:h,along=vertical?h:w;const margin=Math.ceil(along*.22),stride=length+2*margin;const slopes=Array.from({length:37},(_,i)=>(i-18)*.0125);const bins=slopes.map(()=>new Uint16Array(stride));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(y<top||y>bottom)continue;const val=gray[y*w+x];if(val>170)continue;if(vertical&&(x<5||x>=w-5||Math.min(gray[y*w+x-5],gray[y*w+x+5])-val<28))continue;if(!vertical&&(y<5||y>=h-5||Math.min(gray[(y-5)*w+x],gray[(y+5)*w+x])-val<28))continue;const a=vertical?y:x,b=vertical?x:y;for(let j=0;j<slopes.length;j++){const k=Math.round(b-slopes[j]*(a-along/2))+margin;if(k>=0&&k<stride)bins[j][k]++;}}
  const peaks=[];for(let j=0;j<slopes.length;j++)for(let k=2;k<stride-2;k++){const v=bins[j][k];if(v<along*(vertical?.095:.15)||v<bins[j][k-1]||v<bins[j][k+1]||v<bins[j][k-2]||v<bins[j][k+2])continue;peaks.push({mid:k-margin,s:slopes[j],score:v});}peaks.sort((a,b)=>b.score-a.score);const out=[];for(const p of peaks){if(p.mid<0||p.mid>length)continue;if(out.some(q=>Math.abs(q.mid-p.mid)<Math.max(3,length*.008)))continue;out.push(p);if(out.length>=95)break;}return out.sort((a,b)=>a.mid-b.mid);
 }
 function intersect(h,v,w,he){const y=(h.mid+h.s*(v.mid-w/2-v.s*he/2))/(1-h.s*v.s);return {x:(v.mid+v.s*(y-he/2))/w,y:y/he};}
 function autoOldQuad(src){const scale=Math.min(1,850/Math.max(src.width,src.height)),w=Math.round(src.width*scale),h=Math.round(src.height*scale),c=canvas(w,h);c.getContext('2d').drawImage(src,0,0,w,h);const gray=grayscale(c),hs=lines(gray,w,h,false);const fractions=[0,.09,.235,.437,.61,.795,1];let bestV=null,bestH=null;
  for(let a=0;a<hs.length;a++)for(let b=a+16;b<hs.length;b++){const top=hs[a],bottom=hs[b],span=bottom.mid-top.mid,step=span/22;if(span<h*.38||span>h*.86||Math.abs(top.s-bottom.s)>.10)continue;for(const bow of [-.09,-.045,0,.045,.09]){let count=0,score=0;const used=new Set();for(let k=0;k<=22;k++){const t=k/22,ideal=top.mid+span*(t+bow*t*(1-t)),slope=top.s+(bottom.s-top.s)*t;let p=null,dist=Infinity;for(const candidate of hs){if(Math.abs(candidate.s-slope)>.06)continue;const d=Math.abs(candidate.mid-ideal);if(d<dist){p=candidate;dist=d;}}if(p&&dist<step*.43&&!used.has(p)){used.add(p);count++;score+=2.5+Math.min(1,p.score/w)-2.5*dist/step-Math.abs(p.s-slope)*5;}}
   score+=5*count+5*(Math.min(top.score,w*.65)+Math.min(bottom.score,w*.65))/w;if(count>=19&&(!bestH||score>bestH.score))bestH={top,bottom,score,count,bow};}}
  if(!bestH)return null;
  // The header can look like a row; when one more equally spaced grid line follows,
  // move the 22-row window down rather than dropping the last class.
  let step=(bestH.bottom.mid-bestH.top.mid)/22;const next=hs.filter(p=>Math.abs(p.mid-bestH.bottom.mid-step)<step*.29&&Math.abs(p.s-bestH.bottom.s)<.05).sort((a,b)=>b.score-a.score)[0];
  const nextTop=hs.filter(p=>Math.abs(p.mid-bestH.top.mid-step)<step*.29&&Math.abs(p.s-bestH.top.s)<.05).sort((a,b)=>b.score-a.score)[0];
  if(next&&nextTop){bestH.top=nextTop;bestH.bottom=next;}
  const vs=lines(gray,w,h,true,Math.max(0,bestH.top.mid-12),Math.min(h,bestH.bottom.mid+12));
  for(let a=0;a<vs.length;a++)for(let b=a+5;b<vs.length;b++){const l=vs[a],r=vs[b],span=r.mid-l.mid;if(span<w*.44||span>w*.97||Math.abs(l.s-r.s)>.18)continue;let matches=0,score=0;const used=new Set(),points=[];for(const f of fractions){const ideal=l.mid+span*f,slope=l.s+(r.s-l.s)*f;let p=null,dist=Infinity,quality=-Infinity;for(const v of vs){if(Math.abs(v.s-slope)>.075)continue;const d=Math.abs(v.mid-ideal);if(d>=span*.04)continue;const q=10*v.score/h-d/(span*.04)-Math.abs(v.s-slope)*8;if(q>quality){p=v;dist=d;quality=q;}}if(p&&dist<span*.035&&!used.has(p)){used.add(p);matches++;points.push({f,p});score+=3+8*p.score/(h*.40)-dist/(span*.035)-Math.abs(p.s-slope)*8;}}score+=5*(l.score+r.score)/(h*.4);if(matches>=6&&(!bestV||score>bestV.score))bestV={l,r,score,matches,points};}
  if(!bestV)return null;
  const internal=bestV.points.filter(x=>x.f>0&&x.f<1);
  if(internal.length>=4){const fit=key=>{const xm=internal.reduce((n,x)=>n+x.f,0)/internal.length,ym=internal.reduce((n,x)=>n+x.p[key],0)/internal.length;const m=internal.reduce((n,x)=>n+(x.f-xm)*(x.p[key]-ym),0)/internal.reduce((n,x)=>n+(x.f-xm)**2,0);return f=>ym+m*(f-xm)};const mid=fit('mid'),slope=fit('s');bestV.l={mid:mid(0),s:slope(0)};bestV.r={mid:mid(1),s:slope(1)};}
  const q=[intersect(bestH.top,bestV.l,w,h),intersect(bestH.top,bestV.r,w,h),intersect(bestH.bottom,bestV.r,w,h),intersect(bestH.bottom,bestV.l,w,h)];
  if(!validQuad(q))return null;
  const horizontal=[];for(let k=0;k<=22;k++){const t=k/22,span=bestH.bottom.mid-bestH.top.mid,ideal=bestH.top.mid+span*(t+(bestH.bow||0)*t*(1-t)),slope=bestH.top.s+(bestH.bottom.s-bestH.top.s)*t;let near=hs.filter(p=>Math.abs(p.s-slope)<.07&&Math.abs(p.mid-ideal)<span/22*.46).sort((a,b)=>Math.abs(a.mid-ideal)-Math.abs(b.mid-ideal))[0];horizontal.push(k===0?bestH.top:k===22?bestH.bottom:near||{mid:ideal,s:slope});}
  // Correct residual nonlinear row spacing from the actual lines; fall back to
  // projective crop when line ordering is ambiguous.
  const vertical=fractions.map(f=>f===0?bestV.l:f===1?bestV.r:bestV.points.find(x=>x.f===f)?.p||{mid:bestV.l.mid+(bestV.r.mid-bestV.l.mid)*f,s:bestV.l.s+(bestV.r.s-bestV.l.s)*f});
  if(horizontal.every((p,i)=>i===0||p.mid-horizontal[i-1].mid>4)&&vertical.every((p,i)=>i===0||p.mid>vertical[i-1].mid+5))gridGeometry={horizontal,vertical,w,h,gray};
  return q;
 }
 function autoNewQuad(src){
  const scale=Math.min(1,1000/Math.max(src.width,src.height)),w=Math.round(src.width*scale),h=Math.round(src.height*scale),c=canvas(w,h);c.getContext('2d').drawImage(src,0,0,w,h);const gray=grayscale(c),hs=lines(gray,w,h,false),n=NEW_ROWS;
  let bestH=null;for(let a=0;a<hs.length;a++)for(let b=a+n-3;b<hs.length;b++){const top=hs[a],bottom=hs[b],span=bottom.mid-top.mid,step=span/n;if(span<h*.38||span>h*.86||Math.abs(top.s-bottom.s)>.095)continue;for(const bow of [-.16,-.12,-.08,-.04,0,.04,.08,.12,.16]){let count=0,score=0;const used=new Set(),matched=[];for(let k=0;k<=n;k++){const t=k/n,ideal=top.mid+span*(t+bow*t*(1-t)),slope=top.s+(bottom.s-top.s)*t;let p=null,quality=-Infinity;for(const l of hs){const dist=Math.abs(l.mid-ideal);if(dist>step*.37||Math.abs(l.s-slope)>.055)continue;const q=2.3*Math.min(1,l.score/w)-2.5*dist/step-Math.abs(l.s-slope)*5;if(q>quality){p=l;quality=q;}}if(p&&!used.has(p)){used.add(p);count++;score+=7+quality;matched.push(p);}else matched.push({mid:ideal,s:slope,score:0});}
    if(count>=n-1){score+=Math.min(1,top.score/w)+Math.min(1,bottom.score/w);if(!bestH||score>bestH.score)bestH={top,bottom,span,step,count,score,bow,matched};}
   }}
  if(!bestH)return null;
  const last=bestH.matched[n],expected=last.mid+(bestH.span/n)*(1-bestH.bow);const extra=hs.filter(p=>Math.abs(p.mid-expected)<bestH.step*.25&&Math.abs(p.s-last.s)<.05&&p.score>w*.20).sort((a,b)=>b.score-a.score)[0];
  if(extra){bestH.matched.shift();bestH.matched.push(extra);bestH.top=bestH.matched[0];bestH.bottom=extra;}
  if(!bestH.matched.every((p,i)=>i===0||p.mid-bestH.matched[i-1].mid>5))return null;
  const vs=lines(gray,w,h,true,Math.max(0,bestH.top.mid-7),Math.min(h,bestH.bottom.mid+7));let bestV=null;
  for(let a=0;a<vs.length;a++)for(let b=a+9;b<vs.length;b++){const l=vs[a],r=vs[b],span=r.mid-l.mid;if(span<w*.46||span>w*.95||Math.abs(l.s-r.s)>.22)continue;let score=0,count=0;const matched=[],used=new Set();for(const f of NEW_COLS){const ideal=l.mid+span*f,slope=l.s+(r.s-l.s)*f;let p=null,quality=-Infinity;for(const v of vs){const d=Math.abs(v.mid-ideal);if(d>span*.027||Math.abs(v.s-slope)>.08)continue;const q=10*v.score/h-2*d/(span*.027)-Math.abs(v.s-slope)*8;if(q>quality){p=v;quality=q;}}if(p&&!used.has(p)){used.add(p);count++;score+=5+quality;matched.push(p);}else matched.push({mid:ideal,s:slope,score:0});}
   if(count>=10&&matched.every((p,i)=>i===0||p.mid>matched[i-1].mid+6)&&(!bestV||score>bestV.score))bestV={l,r,matched,score,count};}
  if(!bestV)return null;
  const horizontal=bestH.matched,vertical=bestV.matched;const q=[intersect(horizontal[0],vertical[0],w,h),intersect(horizontal[0],vertical[10],w,h),intersect(horizontal[n],vertical[10],w,h),intersect(horizontal[n],vertical[0],w,h)];if(!validQuad(q))return null;
  gridGeometry={horizontal,vertical,w,h,gray};return q;
 }
 // The class-by-class form must contain printed class labels down its first column.
 // This prevents a subset of the new form's grid lines from being mistaken for the old form.
 function oldClassEvidence(src,q){
  const w=660,h=880,a=grayscale(rectify(src,q,w,h));let labels=0;
  for(let r=0;r<22;r++){
   const x0=Math.round(w*.018),x1=Math.round(w*.078),y0=Math.round(h*(r+.16)/22),y1=Math.round(h*(r+.84)/22),hist=new Uint32Array(256);
   for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)hist[a[y*w+x]]++;
   const total=(x1-x0)*(y1-y0);let cum=0,bg=200;for(let k=0;k<256;k++){cum+=hist[k];if(cum>=total*.74){bg=k;break;}}
   const cut=bg-Math.max(27,bg*.19),xs=new Uint16Array(x1-x0),ys=new Uint16Array(y1-y0);let ink=0;
   for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)if(a[y*w+x]<cut){ink++;xs[x-x0]++;ys[y-y0]++;}
   if(ink>total*.025&&ink<total*.45&&xs.filter(v=>v>=2).length>=7&&ys.filter(v=>v>=2).length>=7)labels++;
  }
  return labels;
 }
 // A full attendance sheet has the printed category / ID headers immediately
 // above the records. The symmetric lower band usually contains only notes.
 function headerEvidence(src,q,n){
  const w=500,h=44;
  const p=(u,v)=>({x:q[0].x+(q[1].x-q[0].x)*u+(q[3].x-q[0].x+(q[2].x-q[3].x-q[1].x+q[0].x)*u)*v,y:q[0].y+(q[1].y-q[0].y)*u+(q[3].y-q[0].y+(q[2].y-q[3].y-q[1].y+q[0].y)*u)*v});
  const band=(top)=>{
   const v0=top?-1.65/n:1+.20/n,v1=top?-.20/n:1+1.65/n;
   const corners=[p(.015,v0),p(.985,v0),p(.985,v1),p(.015,v1)];
   if(corners.some(c=>c.x<0||c.x>1||c.y<0||c.y>1))return -1;
   const a=grayscale(rectify(src,corners,w,h)),hist=new Uint32Array(256);for(const v of a)hist[v]++;
   let n0=0,bg=200;for(let k=0;k<256;k++){n0+=hist[k];if(n0>=w*h*.70){bg=k;break;}}
   const cut=bg-Math.max(28,bg*.20),ys=new Uint16Array(h),xs=new Uint16Array(w);
   for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(a[y*w+x]<cut){ys[y]++;xs[x]++;}
   let segments=0;for(let k=0;k<5;k++){const lo=Math.round(k*w/5),hi=Math.round((k+1)*w/5);let ink=0,rows=0;for(let y=1;y<h-1;y++){if(ys[y]>w*.55)continue;let r=0;for(let x=lo;x<hi;x++)if(xs[x]<h*.55&&a[y*w+x]<cut){ink++;r++;}if(r>=2)rows++;}if(ink>(hi-lo)*h*.019&&rows>=5)segments++;}
   return segments;
  };
  return {top:band(true),bottom:band(false)};
 }
 function autoQuad(src){
  gridGeometry=null;const choice=$('ocrLayout').value;
  if(choice!=='class'){const q=autoNewQuad(src);if(q){const ev=headerEvidence(src,q,NEW_ROWS);if(ev.top>=3&&!(ev.top<4&&ev.bottom>=4)){layout='columns';return q;}}}
  gridGeometry=null;
  if(choice!=='columns'){const q=autoOldQuad(src);if(q){const count=oldClassEvidence(src,q);const ev=headerEvidence(src,q,22);if(count>=15&&!(ev.top>=0&&ev.top<2&&ev.bottom>=4)){layout='class';return q;}}}
  gridGeometry=null;layout=choice==='auto'?null:choice;return null;
 }
 function cornerGuide(){ $('ocrCornerGuide').textContent=layout==='class'?'1-1 행의 왼쪽 위 → 오른쪽 위 → 3-7 행의 오른쪽 아래 → 왼쪽 아래':layout==='columns'?'첫 기록 행의 왼쪽 위(학번/성명 헤더 바로 아래) → 오른쪽 위 → 마지막 기록 행 오른쪽 아래 → 왼쪽 아래':'학생 기록 영역의 왼쪽 위 → 오른쪽 위 → 오른쪽 아래 → 왼쪽 아래';}
 function validQuad(q){if(q.length!==4||q.some(p=>p.x<0||p.y<0||p.x>1||p.y>1))return false;const cross=(a,b,c)=>(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);return q.every((p,i)=>cross(p,q[(i+1)%4],q[(i+2)%4])>.02)&&q[0].y<q[3].y&&q[1].y<q[2].y;}
 // Projective mapping of a photographed quadrilateral to the known 22-row sheet.
 function rectify(src,q,W=1500,H=1760,sourceData=null){const d=sourceData||src.getContext('2d',{willReadFrequently:true}).getImageData(0,0,src.width,src.height),w=src.width,h=src.height,c=canvas(W,H),ctx=c.getContext('2d'),out=ctx.createImageData(W,H),p=q.map(v=>({x:v.x*w,y:v.y*h}));const [a,b,e,f]=p,dx1=b.x-e.x,dx2=f.x-e.x,dx3=a.x-b.x+e.x-f.x,dy1=b.y-e.y,dy2=f.y-e.y,dy3=a.y-b.y+e.y-f.y,den=dx1*dy2-dx2*dy1;const g=(dx3*dy2-dx2*dy3)/den,j=(dx1*dy3-dx3*dy1)/den;const A=b.x-a.x+g*b.x,B=f.x-a.x+j*f.x,D=b.y-a.y+g*b.y,E=f.y-a.y+j*f.y;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const u=x/(W-1),v=y/(H-1),k=1+g*u+j*v;const xx=Math.max(0,Math.min(w-1,Math.round((A*u+B*v+a.x)/k))),yy=Math.max(0,Math.min(h-1,Math.round((D*u+E*v+a.y)/k))),si=(yy*w+xx)*4,di=(y*W+x)*4;out.data[di]=d.data[si];out.data[di+1]=d.data[si+1];out.data[di+2]=d.data[si+2];out.data[di+3]=255;}ctx.putImageData(out,0,0);return c;}
 function detectedBoundaries(gray,w,h,vertical,defaults){const len=vertical?w:h,along=vertical?h:w;const scores=new Float32Array(len);for(let x=0;x<len;x++){let n=0;for(let y=0;y<along;y++){const i=vertical?y*w+x:x*w+y;if(gray[i]<135)n++;}scores[x]=n/along;}return defaults.map((f,i)=>{const est=Math.round(f*(len-1));if(i===0||i===defaults.length-1)return est;const win=vertical?Math.round(w*.025):Math.round(h/22*.39);let best=est;for(let x=Math.max(0,est-win);x<=Math.min(len-1,est+win);x++)if(scores[x]>scores[best])best=x;return scores[best]>(vertical?.22:.35)?best:est;});}
 function refineLine(line, center, span, vertical, geo){const {gray,w,h}=geo,along=vertical?h:w,perp=vertical?w:h,expected=line.mid+line.s*(center-along/2);let best={score:0,at:expected,s:line.s};const range=vertical?Math.min(23,w*.037):Math.min(8,h*.011);for(let k=-range;k<=range;k++){for(let slope=line.s-.11;slope<=line.s+.11;slope+=.0275){let score=0,n=0;for(let a=Math.max(3,Math.round(center-span/2));a<Math.min(along-3,center+span/2);a++){const b=Math.round(expected+k+slope*(a-center));if(b<4||b>=perp-4)continue;const at=(bb)=>vertical?gray[a*w+bb]:gray[bb*w+a];let d=at(b);const sides=Math.min(at(b-4),at(b+4));if(d<175&&sides-d>24)score+=1+(sides-d)/180;n++;}const actual=score/Math.max(1,n)-Math.abs(k)*.0025-Math.abs(slope-line.s)*.04;if(actual>best.score)best={score:actual,at:expected+k,s:slope};}}return best.score>.19?{mid:best.at-best.s*(center-along/2),s:best.s}:line;}
 function cleanInk(raw){const w=raw.width,h=raw.height,a=grayscale(raw),seen=new Uint8Array(w*h),out=canvas(w,h),ctx=out.getContext('2d'),im=ctx.createImageData(w,h);im.data.fill(255);let ink=0,components=0;for(let i=0;i<a.length;i++){if(seen[i]||a[i]>=120)continue;const q=[i];seen[i]=1;let minX=w,maxX=0,minY=h,maxY=0;for(let k=0;k<q.length;k++){const ix=q[k],x=ix%w,y=Math.floor(ix/w);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy,ni=yy*w+xx;if(xx>=0&&xx<w&&yy>=0&&yy<h&&!seen[ni]&&a[ni]<120){seen[ni]=1;q.push(ni);}}}const bw=maxX-minX+1,bh=maxY-minY+1;if(q.length<12||bh<4||bw<3||bw>w*.64&&bh<h*.38||bh>h*.82&&bw<w*.18||bw>w*.85&&bh>h*.85)continue;ink+=q.length;components++;for(const px of q){const j=px*4;im.data[j]=im.data[j+1]=im.data[j+2]=0;}}ctx.putImageData(im,0,0);return {out,ink,components};}
 function makeOldCells(sheet){const W=sheet.width,H=sheet.height,gray=grayscale(sheet),xs=detectedBoundaries(gray,W,H,true,[0,.09,.235,.437,.61,.795,1]),ys=detectedBoundaries(gray,W,H,false,Array.from({length:23},(_,i)=>i/22));const all=[],d=gridGeometry?source.getContext('2d',{willReadFrequently:true}).getImageData(0,0,source.width,source.height):null;for(let r=0;r<22;r++)for(let c=0;c<5;c++){let raw;
  if(gridGeometry){const {horizontal:hs,vertical:vs,w,h}=gridGeometry;const ym=(hs[r].mid+hs[r+1].mid)/2,xm=(vs[c+1].mid+vs[c+2].mid)/2;const l=refineLine(vs[c+1],ym,56,true,gridGeometry),right=refineLine(vs[c+2],ym,56,true,gridGeometry),top=refineLine(hs[r],xm,Math.max(38,vs[c+2].mid-vs[c+1].mid-8),false,gridGeometry),bottom=refineLine(hs[r+1],xm,Math.max(38,vs[c+2].mid-vs[c+1].mid-8),false,gridGeometry);const q=[intersect(top,l,w,h),intersect(top,right,w,h),intersect(bottom,right,w,h),intersect(bottom,l,w,h)];const center=q.reduce((p,v)=>({x:p.x+v.x/4,y:p.y+v.y/4}),{x:0,y:0});const inner=q.map(p=>({x:center.x+(p.x-center.x)*1.015,y:center.y+(p.y-center.y)*.94}));raw=rectify(source,inner,280,84,d);}
  else{const x=xs[c+1]+3,y=ys[r]+3,w=Math.max(12,xs[c+2]-x-3),h=Math.max(12,ys[r+1]-y-3);raw=canvas(w,h);raw.getContext('2d').drawImage(sheet,x,y,w,h,0,0,w,h);}
  const clean=cleanInk(raw);const area=raw.width*raw.height;const occupied=clean.ink>=area*.007&&(clean.components>=3||clean.ink>=area*.038);all.push({layout:'class',r,c,raw,clean:clean.out,ink:clean.ink,components:clean.components,occupied,text:'',code:initialCode(c),suggestion:'',checked:false,comment:''});}return all;}
 function newInk(raw){const w=raw.width,h=raw.height,gray=grayscale(raw),hist=new Uint32Array(256);for(const p of gray)hist[p]++;let sum=0,bg=200,low=80;for(let i=0;i<256;i++){sum+=hist[i];if(sum>=gray.length*.02){low=i;break;}}sum=0;for(let i=0;i<256;i++){sum+=hist[i];if(sum>=gray.length*.72){bg=i;break;}}const threshold=Math.max(35,Math.min(bg-20,bg-Math.max(22,(bg-low)*.38)));const d=canvas(w,h),ctx=d.getContext('2d'),im=ctx.createImageData(w,h);im.data.fill(255);let count=0;for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;if(gray[i]<threshold){const p=i*4;im.data[p]=im.data[p+1]=im.data[p+2]=0;count++}}ctx.putImageData(im,0,0);return {binary:d,ink:count,bg,low,threshold};}
 function newCellCrop(sheet,r,col,colEnd,inner=true,cache){if(gridGeometry){const {horizontal:hs,vertical:vs,w,h}=gridGeometry;const d=cache.sourceData,q=[intersect(hs[r],vs[col],w,h),intersect(hs[r],vs[colEnd],w,h),intersect(hs[r+1],vs[colEnd],w,h),intersect(hs[r+1],vs[col],w,h)];const center=q.reduce((p,v)=>({x:p.x+v.x/4,y:p.y+v.y/4}),{x:0,y:0});const p=q.map(v=>({x:center.x+(v.x-center.x)*(inner?.92:.985),y:center.y+(v.y-center.y)*(inner?.82:.97)}));return rectify(source,p,colEnd-col===1?220:440,100,d);}
  const {xs,ys}=cache,mx=inner?5:1,my=inner?5:1,x=xs[col]+mx,y=ys[r]+my,w=Math.max(10,xs[colEnd]-x-mx),h=Math.max(10,ys[r+1]-y-my),out=canvas(colEnd-col===1?220:440,100);out.getContext('2d').drawImage(sheet,x,y,w,h,0,0,out.width,out.height);return out;}
 function makeNewCells(sheet){const all=[],cache={};if(gridGeometry)cache.sourceData=source.getContext('2d',{willReadFrequently:true}).getImageData(0,0,source.width,source.height);else{const gray=grayscale(sheet);cache.xs=detectedBoundaries(gray,sheet.width,sheet.height,true,NEW_COLS);cache.ys=detectedBoundaries(gray,sheet.width,sheet.height,false,Array.from({length:NEW_ROWS+1},(_,i)=>i/NEW_ROWS));}for(let c=0;c<5;c++)for(let r=0;r<NEW_ROWS;r++){const col=c*2,idRaw=newCellCrop(sheet,r,col,col+1,true,cache),nameRaw=newCellCrop(sheet,r,col+1,col+2,true,cache);const digits=newInk(idRaw),name=newInk(nameRaw);const area=idRaw.width*idRaw.height,engine=window.mathkoniHandwriting,parts=engine?engine.components(digits.binary):null;const hasName=engine?engine.components(name.binary).length>0:name.ink>=area*.017;const occupied=parts?parts.length>0||hasName:digits.ink>=area*.012||hasName;const raw=newCellCrop(sheet,r,col,col+2,false,cache);all.push({layout:'columns',r,c,raw,idRaw,nameRaw,clean:digits.binary,ink:digits.ink,parts,occupied,text:'',code:initialCode(c),checked:false,comment:'',agreement:0});}return all;}
 function makeCells(sheet){return layout==='columns'?makeNewCells(sheet):makeOldCells(sheet);}
 function prepared(raw,binary=true){const w=raw.width,h=raw.height,gray=grayscale(raw);let x0=w,y0=h,x1=0,y1=0;const cols=new Uint16Array(w),rows=new Uint16Array(h);for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)if(gray[y*w+x]<145){cols[x]++;rows[y]++}for(let x=0;x<w;x++)if(cols[x]>=2&&cols[x]<h*.88){x0=Math.min(x0,x);x1=Math.max(x1,x)}for(let y=0;y<h;y++)if(rows[y]>=2&&rows[y]<w*.88){y0=Math.min(y0,y);y1=Math.max(y1,y)}if(x0>=x1||y0>=y1){x0=0;x1=w-1;y0=0;y1=h-1;}const margin=10,out=canvas((x1-x0+1)*3+margin*2,(y1-y0+1)*3+margin*2),ctx=out.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);ctx.drawImage(raw,x0,y0,x1-x0+1,y1-y0+1,margin,margin,out.width-2*margin,out.height-2*margin);const im=ctx.getImageData(0,0,out.width,out.height);for(let i=0;i<im.data.length;i+=4){const v=(im.data[i]*77+im.data[i+1]*150+im.data[i+2]*29)>>8;const t=binary?(v<155?0:255):Math.min(255,Math.max(0,(v-45)*1.38));im.data[i]=im.data[i+1]=im.data[i+2]=t;}ctx.putImageData(im,0,0);return out;}
 const prefix=c=>cls[c.r].replace('-','');
 function matchCell(c){const tokens=c.text.trim().split(/[\s,;/]+/).filter(Boolean);const item=itemFor(c);if(!tokens.length)return {ok:false,students:[],item,label:'학번을 입력하세요'};const students=[],seen=new Set(),errors=[];for(let v of tokens){if(c.layout==='class'&&/^\d{1,2}$/.test(v)&&Number(v)>0)v=prefix(c)+String(Number(v)).padStart(2,'0');if(!/^\d{4,5}$/.test(v)||!validId(v)){errors.push(v+' · '+(c.layout==='class'?'4자리 학번 또는 번호 필요':'완전한 학번 필요'));continue}if(c.layout==='class'&&!v.startsWith(prefix(c))){errors.push(v+' · 학반 불일치');continue}const matches=rosterMatches(v);if(matches.length!==1||!matches[0].name){errors.push(v+' · '+(matches.length>1?'중복 명단':'명단에 없음'));continue;}if(!seen.has(v)){students.push(matches[0]);seen.add(v);}}if(!item)errors.push('벌점 항목 선택 필요');const day=$('ocrDate').value;return {ok:errors.length===0&&students.length>0,students,item,label:[...students.map(st=>idOf(st)+' '+st.name+(item&&dayValid(day)&&alreadyRecorded(idOf(st),item.code,day)?' (이미 기록됨)':'')),...errors].join(' / ')};}
 function readCandidates(text,c){const s=String(text||'').replace(/[Oo]/g,'0');const exact=[],mismatch=[],short=[];for(const line of s.split(/\n/)){const chunks=line.match(/\d+/g)||[];for(const x of chunks){if(x.length===4&&+x.slice(2)>0){(x.startsWith(prefix(c))?exact:mismatch).push(x);}else if(x.length===2&&+x>0&&+x<=45)short.push(prefix(c)+x);}for(let i=0;i<chunks.length-1;i++){const x=chunks[i]+chunks[i+1];if(x.length===4&&x.startsWith(prefix(c))&&+x.slice(2)>0)exact.push(x);}}return {exact,mismatch,short};}
 function cropPart(src,x0,y0,x1,y1){const x=Math.round(src.width*x0),y=Math.round(src.height*y0),w=Math.max(1,Math.round(src.width*x1)-x),h=Math.max(1,Math.round(src.height*y1)-y),c=canvas(w,h);c.getContext('2d').drawImage(src,x,y,w,h,0,0,w,h);return c;}
 function newPrepared(raw,binary=true){const {binary:bin,bg,low}=newInk(raw);const g=grayscale(bin),w=raw.width,h=raw.height;let x0=w,y0=h,x1=-1,y1=-1;for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(g[y*w+x]<80){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}if(x1<x0||y1<y0)return prepared(raw,binary);const pad=12,nw=x1-x0+1,nh=y1-y0+1,c=canvas(nw*3+pad*2,nh*3+pad*2),ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(binary?bin:raw,x0,y0,nw,nh,pad,pad,nw*3,nh*3);if(!binary){const d=ctx.getImageData(0,0,c.width,c.height);for(let i=0;i<d.data.length;i+=4){let x=(d.data[i]*77+d.data[i+1]*150+d.data[i+2]*29)>>8;const z=Math.max(0,Math.min(255,255*(x-Math.max(0,low-12))/Math.max(20,bg-low+3)));d.data[i]=d.data[i+1]=d.data[i+2]=z;}ctx.putImageData(d,0,0);}return c;}
 async function readNewCell(getWorker,c,current){const model=window.mathkoniHandwriting?.recognize(c.clean,c.parts);if(model&&validId(model.text)){c.text=model.text;c.trust=model.pmin>=.85&&!model.alts.length&&(!model.split||model.pmin>=.97);c.comment='손글씨 숫자 후보 · 원본 확인'+(model.pmin<.85||model.split?' (정밀 확인 필요)':'');if(model.alts.length){c.alts=model.alts;c.comment+=' · 다른 후보: '+model.alts.join(', ');}if(model.pmin>=.55)return;}if(c.ink<c.idRaw.width*c.idRaw.height*.008){c.comment='학번 칸이 비어 있음 · 직접 입력';return;}const w=await getWorker();if(!w||current!==token)return;const votes=new Map(),attempts=[[c.idRaw,'7',true],[c.idRaw,'7',false],[c.idRaw,'13',true],[c.idRaw,'13',false],[c.idRaw,'8',false]];for(const [img,mode,bin] of attempts){if(current!==token)return;await w.setParameters({tessedit_pageseg_mode:mode});const result=await w.recognize(newPrepared(img,bin));const str=String(result.data.text||'').replace(/\D/g,'');if(/^\d{4,5}$/.test(str)&&validId(str)){const p=votes.get(str)||{n:0,conf:0};p.n++;p.conf+=Math.max(0,Number(result.data.confidence)||0);votes.set(str,p);}}
  const ranked=[...votes].sort((a,b)=>b[1].n-a[1].n||b[1].conf-a[1].conf);if(ranked.length){const [best,v]=ranked[0];if(c.text){if(best!==c.text){c.comment+=' · 일반 OCR 후보: '+best;c.alts=[...new Set([...(c.alts||[]),best])];}return;}c.text=best;c.agreement=v.n;c.trust=v.n>=3&&(!ranked[1]||v.n>ranked[1][1].n);c.comment=v.n>=2&&(!ranked[1]||v.n>ranked[1][1].n)?'OCR 반복 일치 · 원본 확인':'OCR 후보 · 원본 확인';if(ranked.length>1)c.comment+=' (다른 후보: '+ranked.slice(1,4).map(x=>x[0]).join(', ')+')';}else if(!c.text)c.comment='학번 자동 인식 실패 · 원본에서 직접 입력';
 }
 async function readCell(getWorker,c,current){if(c.layout==='columns')return readNewCell(getWorker,c,current);const w=await getWorker();if(!w||current!==token)return;const top=cropPart(c.raw,0,0,1,.61),topClean=cropPart(c.clean,0,0,1,.62),left=cropPart(c.raw,0,0,.64,.58);const tries=[[c.raw,'11',true],[top,'7',true],[top,'7',false],[left,'13',false],[topClean,'13',true]];if(c.ink>c.raw.width*c.raw.height*.10)tries.push([cropPart(c.raw,.45,0,1,.65),'7',false]);const candidates=new Map(),bad=new Map(),short=new Map();for(const [img,mode,binary] of tries){if(current!==token)return;await w.setParameters({tessedit_pageseg_mode:mode});const result=await w.recognize(prepared(img,binary));const a=readCandidates(result.data.text,c);const collect=(map,arr)=>{for(const x of new Set(arr))map.set(x,(map.get(x)||0)+1);};collect(candidates,a.exact);collect(bad,a.mismatch);collect(short,a.short);}
  const max=Math.max(0,...candidates.values());let values=[...candidates].filter(([x,n])=>n>=Math.max(1,max-1)).sort((a,b)=>b[1]-a[1]).map(x=>x[0]);if(values.length){c.text=values.join(' ');c.trust=values.length===1&&max>=2&&!bad.size;c.comment=values.length>1?'여러 학번 후보 · 원본에 실제 기재된 학번만 남기세요.':'OCR 후보 · 원본 대조 필요';if(values.length>1)c.alts=values;}else if(bad.size){c.text=[...bad].sort((a,b)=>b[1]-a[1]).slice(0,2).map(x=>x[0]).join(' ');c.comment='학반 불일치 OCR 후보 · 확인/수정 필요';}else if(short.size&&Math.max(...short.values())>=2){c.text=[...short].filter(x=>x[1]>=2).map(x=>x[0]).join(' ');c.comment='번호 일부 인식 · 학반 결합 후보, 원본 필수 확인';}else c.comment='자동 학번 확인 불가 · 원본 확인';
 }
  const pages=[],tabs=$('photoTabs');let idx=-1,processing=false,abort=false,zoom=1;
 function stash(){if(idx<0)return;Object.assign(pages[idx],{source,gridGeometry,quad,layout,editing,cells,loadName,day:$('ocrDate').value,memo:$('ocrMemo').value,choice:$('ocrLayout').value,msg:$('ocrStatus').textContent});}
 function openPage(i){
  if(busy||processing||!pages[i])return;stash();idx=i;const p=pages[i];
  ({source,gridGeometry,quad,layout,editing,cells,loadName}=p);
  $('ocrDate').value=p.day;$('ocrMemo').value=p.memo;previousLayoutChoice=$('ocrLayout').value=p.choice;
  $('ocrFilename').textContent=loadName;setStatus(p.msg);filter='all';showAll=false;zoom=1;preview.style.width='100%';cornerGuide();showPhoto();$('ocrPhotoRegion').open=true;updateButtons();render();
 }
 function drawTabs(){
  tabs.replaceChildren();pages.forEach((p,i)=>{const b=document.createElement('button');b.textContent=(i+1)+' · '+p.loadName+(p.cells.length?'':' · 표 확인');b.title=p.loadName;b.className=i===idx?'primary':'';b.disabled=busy||processing;b.onclick=()=>openPage(i);tabs.append(b)});
  $('savePhotos').hidden=pages.length<2;$('savePhotos').disabled=busy||processing||blocked;
  $('dateHint').textContent=pages[idx]?.hint||'';
 }
 function turn(img,n){const out=canvas(n%2?img.height:img.width,n%2?img.width:img.height),ctx=out.getContext('2d');ctx.translate(out.width/2,out.height/2);ctx.rotate(n*Math.PI/2);ctx.drawImage(img,-img.width/2,-img.height/2);return out}
 async function suggestDate(p){
  if(p.quad.length!==4||!window.Tesseract)return;
  const [a,b]=p.quad,dy=(p.quad[3].y-a.y)/(p.layout==='class'?22:25);
  const point=(u,v)=>({x:a.x+u*(b.x-a.x),y:a.y+u*(b.y-a.y)-dy*v});
  const strip=rectify(p.source,[point(.02,4),point(.42,4),point(.42,1.6),point(.02,1.6)],820,180);
  const base=new URL('../assets/ocr/',location.href).href;
  let w;try{
   w=await Tesseract.createWorker('eng',1,{workerPath:base+'worker.min.js',corePath:base+'tesseract-core-lstm.wasm.js',langPath:base,workerBlobURL:false,cacheMethod:'none'});
   await w.setParameters({tessedit_char_whitelist:'0123456789./- ',tessedit_pageseg_mode:'6'});
   const t=(await w.recognize(strip)).data.text;
   const m=t.match(/\b(20\d\d)\D{1,4}(\d{1,2})\D{1,4}(\d{1,2})\b/);
   if(m){const v=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');if(dayValid(v))p.hint='사진 날짜 후보 '+v;}
  }catch{}finally{if(w)await w.terminate().catch(()=>{});}
 }
 $('dateHint').onclick=()=>{const v=pages[idx]?.hint?.slice(-10);if(dayValid(v)){$('ocrDate').value=v;render()}};
 async function enqueue(files){
  if(processing||busy||!files.length)return;processing=true;abort=false;stash();const first=pages.length;let skipped=0;
  try{for(const f of files){
   if(abort)break;if(pages.length>=5||f.size>31457280){skipped++;continue}
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
   if(pages.some(p=>p.hash===hash)){skipped++;continue}
   if(data.records.some(r=>r.photo===hash)&&!confirm('이 사진으로 등록한 내역이 있습니다. 다시 검토할까요?')){skipped++;continue}
   stash();const prev=idx;idx=-1;const old=source;const oldMemo=$('ocrMemo').value;if(old)$('ocrMemo').value='';
   await loadPhoto(f);
   if(source===old){$('ocrMemo').value=oldMemo;idx=prev;skipped++;continue}
   idx=pages.length;pages.push({hash});stash();drawTabs();
   if(!abort){const page=pages[idx];suggestDate(page).catch(()=>{}).then(()=>{if(pages[idx]===page)drawTabs()})}
  }}finally{processing=false;updateButtons();if(pages[first])openPage(first);else drawTabs();if(skipped)setStatus($('ocrStatus').textContent+' · 중복 또는 불러올 수 없는 사진 '+skipped+'장 제외 (한 번에 최대 5장)');}
 }
 function saveAll(){
  if(busy||processing)return;stash();const before=idx,added=[],seen=new Set(),batch=uid(),lines=[];
  for(let i=0;i<pages.length;i++){
   openPage(i);const {day,entries}=reviewRecords();
   if(!dayValid(day)||!cells.length){alert((i+1)+'번째 사진의 날짜와 표 범위를 확인하세요.');return}
   let n=0;for(const {student,item} of entries){const k=recordKey(idOf(student),item.code,day);if(seen.has(k))continue;seen.add(k);n++;added.push({...student,id:uid(),code:item.code,date:day,time:day,points:item.points,memo:$('ocrMemo').value.trim(),photo:pages[i].hash,batch})}
   lines.push((i+1)+'번 · '+day+' · '+n+'건 / 확인 필요 '+getStats().review+'칸');
  }
  openPage(before);if(!added.length)return setStatus('새로 등록할 기록이 없습니다.');
  if(!confirm(lines.join('\n')+'\n중복과 미선택 기록을 제외한 '+added.length+'건을 등록할까요?'))return;
  runSave(added);for(const p of pages)for(const c of p.cells)if(c.checked)c.savedDay=p.day;lastBatch=added.map(r=>r.id);lastDate='사진 '+pages.length+'장';drawRecords();render();setStatus(added.length+'건 등록 완료');
 }
 $('savePhotos').onclick=()=>window.run(saveAll);
 function runSave(rows){storeChange(()=>{data.records=[...data.records,...rows]});remember(rows)}
 function highlight(c){
  if(!source||!quad.length)return;showPhoto();const ctx=preview.getContext('2d'),n=layout==='columns'?25:22,cols=layout==='columns'?NEW_COLS:[0,.09,.235,.437,.61,.795,1],j=layout==='columns'?2*c.c:c.c+1;
  ctx.beginPath();for(const [x,y] of [[j,c.r],[j+(layout==='columns'?2:1),c.r],[j+(layout==='columns'?2:1),c.r+1],[j,c.r+1]]){
   const u=cols[x],v=y/n,g=gridGeometry;
   const at=k=>(1-v)*((1-u)*quad[0][k]+u*quad[1][k])+v*((1-u)*quad[3][k]+u*quad[2][k]);
   const pt=g?intersect(g.horizontal[y],g.vertical[x],g.w,g.h):{x:at('x'),y:at('y')};ctx.lineTo(pt.x*preview.width,pt.y*preview.height)
  }ctx.closePath();ctx.fillStyle='#ffbe0044';ctx.fill();ctx.strokeStyle='#db5200';ctx.stroke();
 }
 for(const [id,k] of [['plus',1.25],['minus',.8]])$(id).onclick=()=>{zoom=Math.min(4,Math.max(1,zoom*k));preview.style.width=zoom*100+'%'};

 function activeCells(){return cells.filter(c=>c.occupied||c.text||c.checked);}
 function allDuplicate(c,v=matchCell(c)){const day=$('ocrDate').value;return dayValid(day)&&v.ok&&v.students.every(st=>alreadyRecorded(idOf(st),v.item.code,day));}
 function needsReview(c,v=matchCell(c)){return !allDuplicate(c,v)&&(!v.ok||(!c.trust&&c.manualSelect!==true));}
 function itemSignature(item){return item?JSON.stringify([item.code,item.desc,item.points]):'';}
 function setCellCode(c,code){c.code=code;c.codeManual=true;c.itemSig=itemSignature(itemFor(c));c.mappingAlert='';c.manuallyChanged=true;}
 function syncSelection(c){
  if(!c.codeManual)c.code=initialCode(c.c);
  const item=itemFor(c),sig=itemSignature(item);
  if(c.itemSig&&sig!==c.itemSig){c.code='';c.codeManual=true;c.mappingAlert='벌점 항목 설정 변경 · 다시 지정하세요.';c.itemSig='';}else if(sig)c.itemSig=sig;
  const v=matchCell(c);
  if(v.students.length){const key=JSON.stringify(v.students.map(st=>[idOf(st),st.name]));if(c.studentSig&&key!==c.studentSig){c.trust=false;c.manualSelect=undefined;c.comment='학생 명단이 변경되었습니다. 원본과 대조해 주세요.';}c.studentSig=key;}
  c.checked=v.ok&&!allDuplicate(c,v)&&(c.manualSelect===true||c.manualSelect!==false&&Boolean(c.trust));
  return v;
 }
 function syncSelections(){for(const c of cells)syncSelection(c);}
 function reviewedEdit(c){c.savedDay='';c.trust=true;c.manualSelect=undefined;c.alts=[];c.studentSig='';c.manuallyChanged=true;c.comment='직접 수정';}
 function recordOptions(select,short=false){select.replaceChildren(new Option('벌점 항목 선택',''));for(const i of data.items.filter(i=>i.category==='demerit'&&i.points<0)){const desc=short&&i.desc.length>22?i.desc.slice(0,22)+'…':i.desc;const opt=new Option(i.code+' · '+desc+' ('+i.points+'점)',i.code);opt.title=i.desc;select.append(opt)}}
 function reviewRecords(){const day=$('ocrDate').value,unique=new Map();let duplicates=0,invalid=0;for(const c of cells){if(!c.checked)continue;const v=matchCell(c);if(!v.ok){invalid++;continue;}for(const st of v.students){const k=recordKey(idOf(st),v.item.code,day);if(unique.has(k)||alreadyRecorded(idOf(st),v.item.code,day)){duplicates++;continue;}unique.set(k,{student:st,item:v.item});}}return {day,entries:[...unique.values()],duplicates,invalid};}
 function stat(label,value,clazz=''){const div=document.createElement('div');div.className='ocr-stat '+clazz;const span=document.createElement('span');span.textContent=label;const b=document.createElement('b');b.textContent=value;div.append(span,b);return div;}
 function getStats(){const active=activeCells(),items=active.map(c=>({c,v:matchCell(c)})),review=items.filter(({c,v})=>needsReview(c,v)).length,duplicate=items.filter(({c,v})=>allDuplicate(c,v)).length;return {active,review,duplicate};}
 function updateCount(){drawTabs();
  const {day,entries,duplicates,invalid}=reviewRecords(),{active,review,duplicate}=getStats();
  const counts=new Map();for(const {item} of entries)counts.set(item.code,(counts.get(item.code)||0)+1);
  $('ocrSummary').replaceChildren(stat('인식된 기록 칸',active.length),stat('등록 예정',entries.length+'건','ready'),stat('확인 필요',review+'칸',review?'attn':''),stat('이미 등록',duplicate+'칸'));
  $('ocrApply').textContent=entries.length?'원본 확인 후 '+entries.length+'건 등록':'등록할 기록 없음';
  $('ocrApplySummary').textContent=dayValid(day)?day+' · '+entries.length+'건 등록 예정':'일지 날짜를 입력하세요';
  const breakdown=[...counts].map(([code,n])=>{const i=data.items.find(x=>x.code===code);const cat=suggested.findIndex(x=>x?.[0]===code);return (cat>=0?categories[cat]:code)+' '+n+'건'+(i?' ('+i.points+'점씩)':'')}).join(' · ');
  $('ocrApplyDetail').textContent=[breakdown,review?'확인 필요 '+review+'칸은 등록 대상에서 제외됩니다.':'',duplicate+duplicates?'중복 기록은 추가하지 않습니다.':'',dayValid(day)?'사진 날짜와 학번을 확인한 뒤 등록하세요.':''].filter(Boolean).join(' / ');
  const ready=storageReady();$('ocrApply').disabled=busy||!ready||!dayValid(day)||entries.length===0||invalid>0||processing;if(!ready)$('ocrApplyDetail').textContent='다른 창의 변경 또는 저장 오류 · 백업 후 새로고침이 필요합니다.';
  $('ocrSelectMatched').disabled=busy||!active.some(c=>c.trust&&!c.checked&&matchCell(c).ok&&!allDuplicate(c));$('ocrSelectNone').disabled=busy||!cells.some(c=>c.checked);
  $('ocrShowAll').disabled=busy||!cells.length;$('ocrBlankCategory').hidden=!showAll;$('ocrBlankCategory').disabled=busy;
  $('ocrRoster').textContent=data.students.length?'학생 명단 '+data.students.length+'명 연결됨':'명단 불러오기 필요 · 클릭';
  $('ocrRoster').classList.toggle('missing',!data.students.length);
  const batchIds=new Set(lastBatch),remaining=lastBatch.length?data.records.reduce((n,r)=>n+(batchIds.has(r.id)?1:0),0):0;if(!remaining)lastBatch=[];$('ocrAfterSave').hidden=!remaining;if(remaining)$('ocrSavedText').textContent=lastDate+' · '+(remaining===lastBatch.length?remaining+'건 등록 완료':'방금 등록 '+lastBatch.length+'건 중 '+remaining+'건 남음');
  $('ocrUndo').disabled=busy||!ready||!remaining;
  $('ocrExport').disabled=busy||!ready||!data.records.length;$('ocrDate').classList.toggle('ocr-other-day',dayValid(day)&&day!==date());$('ocrDate').title=dayValid(day)&&day!==date()?'오늘이 아닌 지정 날짜로 등록합니다.':'오늘 날짜로 등록합니다.';
 }
 function renderGroups(){
  const host=$('ocrGroups');host.replaceChildren();const active=activeCells();
  for(let i=0;i<categories.length;i++){const group=active.filter(c=>c.c===i);if(!group.length)continue;const wrap=document.createElement('label');wrap.className='ocr-group';const title=document.createElement('strong');title.textContent=categories[i]+' '+group.length+'칸';const sel=document.createElement('select');recordOptions(sel,true);sel.setAttribute('aria-label',categories[i]+' 항목 일괄 지정');const codes=new Set(group.map(c=>c.code));if(codes.size===1)sel.value=group[0].code||'';else{sel.prepend(new Option('개별 지정됨','__mixed'));sel.value='__mixed';}sel.disabled=busy;sel.addEventListener('change',()=>{if(sel.value==='__mixed')return;for(const c of cells.filter(c=>c.c===i)){setCellCode(c,sel.value);if(c.text&&matchCell(c).ok&&c.trust&&c.manualSelect!==false){c.manualSelect=undefined;}}render();});wrap.append(title,sel);host.append(wrap);}
 }
 function render(){
  const host=$('ocrGrid');host.replaceChildren();$('ocrReview').hidden=!cells.length;
  $('ocrShowAll').textContent=showAll?'기록 칸만 보기':'누락 기록 찾기';
  document.querySelectorAll('[data-ocr-filter]').forEach(b=>{b.classList.toggle('active',b.dataset.ocrFilter===filter);b.setAttribute('aria-pressed',String(b.dataset.ocrFilter===filter));b.disabled=busy;});
  if(!cells.length){$('ocrGroups').replaceChildren();updateCount();return;}
  syncSelections();renderGroups();if(activeCells().some(c=>!itemFor(c)))$('ocrGroupSettings').open=true;
  const choice=$('ocrBlankCategory').value;const base=showAll?cells.filter(c=>choice===''||c.c===Number(choice)):activeCells(),shown=base.filter(c=>filter==='all'||filter==='review'&&needsReview(c)||filter==='selected'&&c.checked||filter==='duplicate'&&allDuplicate(c));
  if(!shown.length){const e=document.createElement('div');e.className='ocr-empty';e.textContent=filter==='review'?'확인할 기록이 없습니다.':filter==='selected'?'선택된 기록이 없습니다.':filter==='duplicate'?'이미 등록된 기록이 없습니다.':'기록을 찾지 못했습니다. ‘누락 기록 찾기’에서 직접 추가할 수 있습니다.';host.append(e);updateCount();return;}
  if(!showAll)shown.sort((a,b)=>Number(needsReview(b))-Number(needsReview(a)));const table=document.createElement('table');table.innerHTML='<colgroup><col style="width:84px"><col style="width:145px"><col style="width:160px"><col style="width:25%"><col><col style="width:58px"></colgroup><thead><tr><th>기록 위치</th><th>원본 학번</th><th>학번 수정</th><th>벌점 항목</th><th>명단 확인</th><th>등록</th></tr></thead>';
  const body=document.createElement('tbody');for(const c of shown){
   const tr=document.createElement('tr'),pos=document.createElement('td');tr.onfocusin=tr.onmouseenter=()=>highlight(c);pos.className='ocr-pos';pos.textContent=position(c);
   const photo=document.createElement('td');photo.className='ocr-preview-cell';const img=document.createElement('img');img.src=(c.idRaw||c.raw).toDataURL('image/webp',.92);img.alt=position(c)+' 기록';img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label',position(c)+' 원본 확대');
   const zoom=()=>{const d=$('ocrImageDialog');$('ocrImageLabel').textContent=pos.textContent;$('ocrImageLarge').src=c.raw.toDataURL('image/webp',.95);if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','')};img.onclick=zoom;img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();zoom();}};photo.append(img);
   const td=document.createElement('td');td.className='ocr-id';const input=document.createElement('input');input.type='text';input.inputMode='numeric';input.autocomplete='off';input.setAttribute('aria-label',position(c)+' 학번');input.value=c.text;input.placeholder=c.layout==='columns'?'학번':'번호/학번';input.disabled=busy;td.append(input);
   const detail=document.createElement('small');if(c.comment&&!c.trust)detail.textContent=c.comment;td.append(detail);
   if(c.alts?.length){const alternatives=document.createElement('div');alternatives.className='ocr-candidates';for(const v of c.alts){if(!validId(v))continue;const matches=rosterMatches(v);const b=document.createElement('button');b.type='button';b.textContent=v+(matches.length===1?' '+matches[0].name:'');b.title='원본 확인 후 이 후보 선택';b.disabled=busy;b.addEventListener('click',()=>{c.text=v;reviewedEdit(c);render()});alternatives.append(b);}td.append(alternatives);}
   const categoryTd=document.createElement('td');categoryTd.className='ocr-code-cell';const select=document.createElement('select');select.setAttribute('aria-label',pos.textContent+' 벌점 항목');recordOptions(select,true);select.value=itemFor(c)?c.code:'';select.disabled=busy;categoryTd.append(select);if(c.mappingAlert){const warning=document.createElement('small');warning.className='ocr-mapping-alert';warning.textContent=c.mappingAlert;categoryTd.append(warning)}
   const matched=document.createElement('td');matched.className='ocr-match';const checkTd=document.createElement('td');checkTd.className='ocr-check';const check=document.createElement('input');check.type='checkbox';check.setAttribute('aria-label',pos.textContent+' 등록 선택');checkTd.append(check);
   const refresh=()=>{const v=syncSelection(c),dup=allDuplicate(c,v),attention=needsReview(c,v);matched.replaceChildren();const main=document.createElement('strong');main.textContent=v.label;matched.append(main);const line=document.createElement('small');line.textContent=dup?'이미 등록 · 중복 제외':!v.ok?'학번 또는 벌점 항목 확인':c.checked?(c.trust?'명단 일치 · 등록 예정':'직접 선택 · 등록 예정'):attention?'원본을 대조해 선택하세요':'등록 제외';matched.append(line);matched.className='ocr-match '+(dup?'':attention?'ocr-uncertain':'ocr-ok');tr.classList.toggle('ocr-attention',attention);tr.classList.toggle('ocr-duplicate',dup);tr.classList.toggle('ocr-selected',c.checked);check.disabled=busy||!v.ok||dup;check.checked=c.checked;};refresh();
   input.addEventListener('input',()=>{c.text=input.value;reviewedEdit(c);detail.textContent='';td.querySelector('.ocr-candidates')?.remove();refresh();updateCount();});
   input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();const inputs=[...host.querySelectorAll('input[type=text]')],next=inputs[inputs.indexOf(input)+1];if(next){next.focus();next.select();}else input.blur();}});
   select.addEventListener('change',()=>{setCellCode(c,select.value);categoryTd.querySelector('.ocr-mapping-alert')?.remove();refresh();renderGroups();updateCount();});
   check.addEventListener('change',()=>{c.manualSelect=check.checked;c.manuallyChanged=true;refresh();updateCount();});
   tr.append(pos,photo,td,categoryTd,matched,checkTd);body.append(tr);
  }table.append(body);host.append(table);updateCount();
 }
 async function stop(){token++;busy=false;const old=worker;worker=null;if(old)try{await old.terminate()}catch(e){}updateButtons();render();}
 function resetReview(){cells=[];showAll=false;filter='all';$('ocrReview').hidden=true;render();}
 async function run(){
  if(!source||!layout||!validQuad(quad)||busy)return;
  const current=++token;busy=true;cells=[];showAll=false;filter='all';editing=false;updateButtons();$('ocrReview').hidden=true;$('ocrProgress').value=0;setStatus(layoutName()+' · 기록 칸을 찾는 중…');
  await new Promise(r=>setTimeout(r,25));
  try{
   const sheet=rectify(source,quad);if(current!==token)return;cells=makeCells(sheet);const jobs=cells.filter(c=>c.occupied);
   if(!jobs.length){setStatus('기록이 있는 칸을 찾지 못했습니다. 누락 기록 찾기 또는 표 영역 조정을 사용하세요.');return;}
   const base=new URL('../assets/ocr/',location.href).href;
   const getWorker=async()=>{if(current!==token)return null;if(worker)return worker;if(!window.Tesseract)throw Error('OCR 엔진을 불러오지 못했습니다. 다시 인식하거나 직접 입력하세요.');const w=await Tesseract.createWorker('eng',1,{workerPath:base+'worker.min.js',corePath:base+'tesseract-core-lstm.wasm.js',langPath:base,workerBlobURL:false,cacheMethod:'none',logger:m=>{if(current===token&&m.status!=='recognizing text')setStatus('추가 인식 엔진 준비 중… '+Math.round((m.progress||0)*100)+'%')}});if(current!==token){await w.terminate();return null;}worker=w;await w.setParameters({tessedit_char_whitelist:'0123456789',tessedit_pageseg_mode:'11',user_defined_dpi:'300'});return w;};
   for(let i=0;i<jobs.length;i++){if(current!==token)return;const c=jobs[i];setStatus('학번 인식 중… '+(i+1)+' / '+jobs.length+'칸');await readCell(getWorker,c,current);if(current!==token)return;syncSelection(c);$('ocrProgress').value=(i+1)/jobs.length;if(i%4===0)await new Promise(r=>setTimeout(r,0));}
   setStatus('인식 완료 · '+layoutName()+' · '+jobs.length+'칸 발견. 아래 등록 예정과 일지 날짜를 확인하세요.');
  }catch(e){if(current===token)setStatus('자동 인식 일부 실패: '+(e.message||'OCR 오류')+' · 발견된 기록 칸에서 직접 수정할 수 있습니다.');}
  finally{if(current===token){if(worker){try{await worker.terminate()}catch(e){}worker=null;}busy=false;updateButtons();render();}}
 }
 async function detectAndRun(rotate=false){
  if(!source)return;const current=++token;busy=true;quad=[];gridGeometry=null;resetReview();$('ocrPhotoRegion').hidden=false;setStatus('일지 양식과 표 위치 확인 중…');updateButtons();await new Promise(r=>setTimeout(r,30));if(current!==token)return;
  try{let q=autoQuad(source);if(!q&&rotate){for(const n of [1,3,2]){const img=turn(source,n);q=autoQuad(img);if(q){source=img;break}}}cornerGuide();busy=false;if(q){quad=q;editing=false;showPhoto();$('ocrPhotoRegion').open=true;updateButtons();await run();}else{editing=true;$('ocrPhotoRegion').open=true;showPhoto();setStatus('표 위치를 찾지 못했습니다. 양식을 선택하고 기록 영역의 네 모서리를 지정하거나 사진을 회전해 주세요.');updateButtons();}}
  catch(e){busy=false;editing=true;$('ocrPhotoRegion').open=true;showPhoto();setStatus('표 확인 실패 · 사진을 회전하거나 표 영역을 직접 지정하세요.');updateButtons();}
 }
 function hasPending(){return activeCells().some(c=>!allDuplicate(c)&&c.manualSelect!==false);}
 function canReprocess(){return !cells.some(c=>c.manuallyChanged&&(c.occupied||c.text)&&!allDuplicate(c))||confirm('직접 수정하거나 선택한 인식 결과를 지우고 다시 인식할까요?');}
 async function loadPhoto(f){
  if(!f||busy)return;
  if(f.size>30*1024*1024){setStatus('30MB 이하 사진을 선택해 주세요.');return;}
  const current=++token;busy=true;setStatus('사진 읽는 중…');updateButtons();
  try{const url=URL.createObjectURL(f);let img;try{img=new Image();img.src=url;await img.decode();}finally{URL.revokeObjectURL(url);}if(current!==token)return;const k=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight));const next=canvas(Math.round(img.naturalWidth*k),Math.round(img.naturalHeight*k));next.getContext('2d').drawImage(img,0,0,next.width,next.height);source=next;loadName=f.name||'붙여넣은 사진';$('ocrFilename').textContent=loadName;$('ocrUploadTitle').textContent='사진 업로드 완료';busy=false;refreshDateDefault();await detectAndRun(true);}
  catch(e){busy=false;setStatus('사진을 열 수 없습니다. JPG/PNG/WEBP 이미지로 다시 선택하세요.');updateButtons();}
 }
 function rotatePhoto(direction){if(!source||busy||!canReprocess())return;const next=canvas(source.height,source.width),ctx=next.getContext('2d');ctx.translate(next.width/2,next.height/2);ctx.rotate(direction*Math.PI/2);ctx.drawImage(source,-source.width/2,-source.height/2);source=next;detectAndRun();}
 file.addEventListener('change',()=>{const fs=[...file.files];file.value='';enqueue(fs)});
 $('ocrPick').addEventListener('click',()=>file.click());$('ocrUpload').addEventListener('click',e=>{if(e.target.closest('button')||busy)return;file.click();});
 for(const event of ['dragenter','dragover'])$('ocrUpload').addEventListener(event,e=>{e.preventDefault();if(!busy)$('ocrUpload').classList.add('drag');});
 $('ocrUpload').addEventListener('dragleave',()=>$('ocrUpload').classList.remove('drag'));
 $('ocrUpload').addEventListener('drop',e=>{e.preventDefault();$('ocrUpload').classList.remove('drag');if(!busy)enqueue([...e.dataTransfer.files]);});
 document.addEventListener('paste',e=>{if(busy||$('ocrPanel').hidden||e.target?.matches?.('input,textarea,[contenteditable]'))return;const f=[...(e.clipboardData?.files||[])].find(x=>x.type.startsWith('image/'));if(f){e.preventDefault();enqueue([f]);}});
 preview.addEventListener('click',e=>{if(!editing||busy||!source)return;if(!layout){setStatus('양식에서 새 항목별 또는 기존 학반별 양식을 선택하세요.');return;}const b=preview.getBoundingClientRect();quad.push({x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height});if(quad.length===4){if(validQuad(quad)){editing=false;showPhoto();$('ocrPhotoRegion').open=true;run();return;}quad=[];setStatus('모서리 순서가 올바르지 않습니다. 왼쪽 위부터 다시 선택해 주세요.');}else setStatus('표 모서리 '+quad.length+'/4 선택');showPhoto();updateButtons();});
 $('ocrRun').addEventListener('click',()=>{if(!canReprocess())return;run()});
 let previousLayoutChoice=$('ocrLayout').value;$('ocrLayout').addEventListener('change',()=>{if(source&&!busy&&!canReprocess()){$('ocrLayout').value=previousLayoutChoice;return;}previousLayoutChoice=$('ocrLayout').value;if(source&&!busy)detectAndRun()});
 $('ocrRotateLeft').addEventListener('click',()=>rotatePhoto(-1));$('ocrRotateRight').addEventListener('click',()=>rotatePhoto(1));
 $('ocrSelectMatched').addEventListener('click',()=>{for(const c of activeCells())if(c.trust&&matchCell(c).ok&&!allDuplicate(c))c.manualSelect=true;render();});
 $('ocrSelectNone').addEventListener('click',()=>{for(const c of cells){c.manualSelect=false;c.manuallyChanged=true;}render();});
 $('ocrCorners').addEventListener('click',()=>{if(!source||busy||!canReprocess())return;quad=[];gridGeometry=null;editing=true;resetReview();$('ocrPhotoRegion').open=true;showPhoto();setStatus('기록 영역의 모서리를 왼쪽 위부터 시계 방향으로 클릭하세요. 네 번째 모서리 지정 후 자동 인식합니다.');updateButtons();});
 $('ocrCancel').addEventListener('click',async()=>{abort=true;await stop();setStatus('인식을 중단했습니다. 현재까지의 결과를 수정하거나 다시 인식할 수 있습니다.');});
 $('ocrClear').addEventListener('click',async()=>{if(hasPending()&&!confirm('등록되지 않은 사진 결과를 지울까요?'))return;await stop();if(idx>=0)pages.splice(idx,1);idx=-1;if(pages.length){openPage(0);return}source=null;quad=[];gridGeometry=null;editing=false;loadName='';file.value='';$('ocrImageLarge').removeAttribute('src');preview.width=1;preview.height=1;$('ocrPhotoRegion').hidden=true;$('ocrUploadTitle').textContent='일지 사진을 여기에 놓거나 선택하세요';$('ocrFilename').textContent='JPG · PNG · WEBP / Ctrl+V로 이미지 붙여넣기';setStatus('사진을 지웠습니다. 저장된 벌점 내역은 그대로 유지됩니다.');resetReview();updateButtons();});
 $('ocrShowAll').addEventListener('click',()=>{showAll=!showAll;filter='all';$('ocrBlankCategory').value='';render();});
 $('ocrBlankCategory').addEventListener('change',render);
 document.querySelectorAll('[data-ocr-filter]').forEach(b=>b.addEventListener('click',()=>{filter=b.dataset.ocrFilter;if(filter!=='all')showAll=false;render();}));
 let lastDefaultDate=date();function refreshDateDefault(){const today=date();$('ocrDate').max=today;if(!dayValid($('ocrDate').value)||$('ocrDate').value===lastDefaultDate)$('ocrDate').value=today;lastDefaultDate=today;}refreshDateDefault();$('ocrDate').addEventListener('change',render);$('ocrToday').addEventListener('click',()=>{lastDefaultDate=date();$('ocrDate').value=lastDefaultDate;render()});
 $('ocrRoster').title='명단 관리';$('ocrRoster').addEventListener('click',()=>{if(!data.students.length)$('importOriginal').click();else{$('management').open=true;$('management').scrollIntoView({block:'start'});}});
 $('ocrImageClose').addEventListener('click',()=>{const d=$('ocrImageDialog');if(typeof d.close==='function')d.close();else d.removeAttribute('open');$('ocrImageLarge').removeAttribute('src')});
 $('ocrExport').addEventListener('click',()=>{$('scope').value='new';$('export').click()});
 $('ocrApply').addEventListener('click',()=>{
  if(busy||processing)return;syncSelections();const {day,entries,duplicates,invalid}=reviewRecords();
  if(!dayValid(day))return alert('일지 날짜를 확인하세요.');if(invalid||!entries.length)return render();
  if(blocked||localStorage.getItem(KEY)!==baseline)return alert('다른 창에서 변경되었거나 저장이 차단되었습니다. 백업 후 새로고침하세요.');
  // The visible, explicit date/count submit button is the confirmation; no additional modal is needed.
  const batch=uid(),before=data.records, memo=$('ocrMemo').value.trim(),added=entries.map(({student,item})=>({...student,batch,photo:pages[idx]?.hash,id:uid(),code:item.code,date:day,time:day,memo,points:item.points}));
  data.records=[...before,...added];if(!save()){data.records=before;drawRecords();alert('저장 오류로 등록을 취소했습니다. 기존 기록은 유지됩니다.');return;}
  remember(added);lastBatch=added.map(x=>x.id);lastDate=day;for(const c of cells)if(c.checked)c.savedDay=day;for(const c of cells)if(allDuplicate(c))c.manualSelect=undefined;recordPage=0;drawRecords();render();$('ocrSavedText').textContent=day+' · '+added.length+'건 등록 완료';setStatus(added.length+'건 등록 완료'+(duplicates?' · 중복 '+duplicates+'건 제외':'')+(getStats().review?' · 확인 필요 '+getStats().review+'칸 남음':'')+'. 다음 사진을 선택하거나 엑셀을 다운로드하세요.');status('사진에서 '+added.length+'건 등록 · PC 자동저장');
 });
 $('ocrUndo').addEventListener('click',()=>{
  if(busy||!lastBatch.length)return;if(blocked||localStorage.getItem(KEY)!==baseline)return alert('저장 충돌 상태입니다. 백업 후 새로고침해 주세요.');
  const before=data.records,ids=new Set(lastBatch);data.records=before.filter(r=>!ids.has(r.id));const n=before.length-data.records.length;if(!save()){data.records=before;alert('되돌리기 실패 · 현재 내역을 유지합니다.');return;}lastBatch=[];drawRecords();render();setStatus(lastDate+' · 방금 등록한 '+n+'건을 되돌렸습니다. 원본 확인 후 다시 등록할 수 있습니다.');
 });
 window.addEventListener('beforeunload',e=>{if(pages.some((p,i)=>i!==idx&&p.cells.some(c=>c.checked&&c.manuallyChanged&&!c.savedDay))||cells.some(c=>c.manuallyChanged&&(c.occupied||c.text)&&!allDuplicate(c)&&c.manualSelect!==false)){e.preventDefault();e.returnValue='';}});
 document.addEventListener('merit-ocr-storage',()=>updateCount());
 document.addEventListener('merit-ocr-replace',()=>{lastBatch=[];clearIndexes();});
 document.addEventListener('merit-ocr-data',()=>{clearIndexes();if(refreshQueued)return;refreshQueued=true;queueMicrotask(()=>{refreshQueued=false;if(!busy)render();});});
 updateButtons();
})();
