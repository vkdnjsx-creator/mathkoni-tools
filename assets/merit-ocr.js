/* Oncheon MS attendance-sheet OCR, merit-entry integration. All image operations and inference stay in the browser. */
(() => {
 'use strict';
 const $=id=>document.getElementById(id), file=$('ocrFile'), preview=$('ocrCanvas');
 const position=c=>categories[c.c]+' · '+(c.r+1)+'행';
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
 let source=null,gridGeometry=null,quad=[],editing=false,cells=[],showAll=false,filter='all',busy=false,token=0,worker=null,lastBatch=[],lastDate='',loadName='',refreshQueued=false;
 const setStatus=s=>$('ocrStatus').textContent=s;
 const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c};
 function updateButtons(){const locked=busy||processing;const loaded=Boolean(source);$('ocrTools').hidden=!loaded&&!busy;$('ocrRun').disabled=locked||!loaded||quad.length!==4;$('ocrCorners').disabled=locked||!loaded;$('ocrCancel').disabled=!locked;$('ocrCancel').hidden=!locked;$('ocrClear').disabled=locked||!loaded;$('ocrClear').hidden=!loaded;$('ocrRotateLeft').disabled=locked||!loaded;$('ocrRotateRight').disabled=locked||!loaded;file.disabled=locked;$('ocrPick').disabled=locked;$('ocrPick').textContent=loaded?'파일 추가':'파일 선택';$('ocrDate').disabled=busy;$('ocrMemo').disabled=busy;$('ocrToday').disabled=busy;$('ocrProgress').hidden=!busy;updateCount(); }
 function showPhoto(){ $('ocrPhotoRegion').classList.toggle('adjusting',editing); if(!source)return; const scale=Math.min(1,850/source.width); preview.width=Math.round(source.width*scale);preview.height=Math.round(source.height*scale);const ctx=preview.getContext('2d');ctx.drawImage(source,0,0,preview.width,preview.height);ctx.strokeStyle='#0878e5';ctx.fillStyle='#0878e5';ctx.lineWidth=3;ctx.beginPath();quad.forEach((p,i)=>{const x=p.x*preview.width,y=p.y*preview.height;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)});if(quad.length===4)ctx.closePath();ctx.stroke();quad.forEach((p,i)=>{const x=p.x*preview.width,y=p.y*preview.height;ctx.beginPath();ctx.arc(x,y,7,0,2*Math.PI);ctx.fill();ctx.fillStyle='white';ctx.font='bold 12px sans-serif';ctx.fillText(String(i+1),x+10,y+4);ctx.fillStyle='#0878e5'}); }
 function grayscale(c){const d=c.getContext('2d',{willReadFrequently:true}).getImageData(0,0,c.width,c.height).data;const a=new Uint8Array(c.width*c.height);for(let i=0,j=0;i<d.length;i+=4,j++)a[j]=(d[i]*77+d[i+1]*150+d[i+2]*29)>>8;return a;}
 function lines(gray,w,h,vertical,top=0,bottom=h){const length=vertical?w:h,along=vertical?h:w;const margin=Math.ceil(along*.22),stride=length+2*margin;const slopes=Array.from({length:37},(_,i)=>(i-18)*.0125);const bins=slopes.map(()=>new Uint16Array(stride));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){if(y<top||y>bottom)continue;const val=gray[y*w+x];if(val>170)continue;if(vertical&&(x<5||x>=w-5||Math.min(gray[y*w+x-5],gray[y*w+x+5])-val<28))continue;if(!vertical&&(y<5||y>=h-5||Math.min(gray[(y-5)*w+x],gray[(y+5)*w+x])-val<28))continue;const a=vertical?y:x,b=vertical?x:y;for(let j=0;j<slopes.length;j++){const k=Math.round(b-slopes[j]*(a-along/2))+margin;if(k>=0&&k<stride)bins[j][k]++;}}
  const peaks=[];for(let j=0;j<slopes.length;j++)for(let k=2;k<stride-2;k++){const v=bins[j][k];if(v<along*(vertical?.095:.15)||v<bins[j][k-1]||v<bins[j][k+1]||v<bins[j][k-2]||v<bins[j][k+2])continue;peaks.push({mid:k-margin,s:slopes[j],score:v});}peaks.sort((a,b)=>b.score-a.score);const out=[];for(const p of peaks){if(p.mid<0||p.mid>length)continue;if(out.some(q=>Math.abs(q.mid-p.mid)<Math.max(3,length*.008)))continue;out.push(p);if(out.length>=95)break;}return out.sort((a,b)=>a.mid-b.mid);
 }
 function intersect(h,v,w,he){const y=(h.mid+h.s*(v.mid-w/2-v.s*he/2))/(1-h.s*v.s);return {x:(v.mid+v.s*(y-he/2))/w,y:y/he};}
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
  gridGeometry=null;
  const q=autoNewQuad(src);
  if(q){
   const ev=headerEvidence(src,q,NEW_ROWS);
   if(ev.top>=3&&!(ev.top<4&&ev.bottom>=4))return q;
  }
  gridGeometry=null;return null;
 }
 function cornerGuide(){ $('ocrCornerGuide').textContent='학번·성명 아래 첫 기록 행의 왼쪽 위 → 오른쪽 위 → 마지막 기록 행 오른쪽 아래 → 왼쪽 아래';}
 function validQuad(q){if(q.length!==4||q.some(p=>p.x<0||p.y<0||p.x>1||p.y>1))return false;const cross=(a,b,c)=>(b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);return q.every((p,i)=>cross(p,q[(i+1)%4],q[(i+2)%4])>.02)&&q[0].y<q[3].y&&q[1].y<q[2].y;}
 // Projective mapping of a photographed quadrilateral to the known 25-row sheet.
 function rectify(src,q,W=1500,H=1760,sourceData=null){const d=sourceData||src.getContext('2d',{willReadFrequently:true}).getImageData(0,0,src.width,src.height),w=src.width,h=src.height,c=canvas(W,H),ctx=c.getContext('2d'),out=ctx.createImageData(W,H),p=q.map(v=>({x:v.x*w,y:v.y*h}));const [a,b,e,f]=p,dx1=b.x-e.x,dx2=f.x-e.x,dx3=a.x-b.x+e.x-f.x,dy1=b.y-e.y,dy2=f.y-e.y,dy3=a.y-b.y+e.y-f.y,den=dx1*dy2-dx2*dy1;const g=(dx3*dy2-dx2*dy3)/den,j=(dx1*dy3-dx3*dy1)/den;const A=b.x-a.x+g*b.x,B=f.x-a.x+j*f.x,D=b.y-a.y+g*b.y,E=f.y-a.y+j*f.y;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const u=x/(W-1),v=y/(H-1),k=1+g*u+j*v;const xx=Math.max(0,Math.min(w-1,Math.round((A*u+B*v+a.x)/k))),yy=Math.max(0,Math.min(h-1,Math.round((D*u+E*v+a.y)/k))),si=(yy*w+xx)*4,di=(y*W+x)*4;out.data[di]=d.data[si];out.data[di+1]=d.data[si+1];out.data[di+2]=d.data[si+2];out.data[di+3]=255;}ctx.putImageData(out,0,0);return c;}
 function detectedBoundaries(gray,w,h,vertical,defaults){const len=vertical?w:h,along=vertical?h:w;const scores=new Float32Array(len);for(let x=0;x<len;x++){let n=0;for(let y=0;y<along;y++){const i=vertical?y*w+x:x*w+y;if(gray[i]<135)n++;}scores[x]=n/along;}return defaults.map((f,i)=>{const est=Math.round(f*(len-1));if(i===0||i===defaults.length-1)return est;const win=vertical?Math.round(w*.025):Math.round(h/22*.39);let best=est;for(let x=Math.max(0,est-win);x<=Math.min(len-1,est+win);x++)if(scores[x]>scores[best])best=x;return scores[best]>(vertical?.22:.35)?best:est;});}
 function newInk(raw,f=.38){const w=raw.width,h=raw.height,gray=grayscale(raw),hist=new Uint32Array(256);for(const p of gray)hist[p]++;let sum=0,bg=200,low=80;for(let i=0;i<256;i++){sum+=hist[i];if(sum>=gray.length*.02){low=i;break;}}sum=0;for(let i=0;i<256;i++){sum+=hist[i];if(sum>=gray.length*.72){bg=i;break;}}const threshold=Math.max(35,Math.min(bg-20,bg-Math.max(22,(bg-low)*f)));const d=canvas(w,h),ctx=d.getContext('2d'),im=ctx.createImageData(w,h);im.data.fill(255);let count=0;for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){const i=y*w+x;if(gray[i]<threshold){const p=i*4;im.data[p]=im.data[p+1]=im.data[p+2]=0;count++}}ctx.putImageData(im,0,0);return {binary:d,ink:count,bg,low,threshold};}
 function newCellCrop(sheet,r,col,colEnd,inner=true,cache){if(gridGeometry){const {horizontal:hs,vertical:vs,w,h}=gridGeometry;const d=cache.sourceData,q=[intersect(hs[r],vs[col],w,h),intersect(hs[r],vs[colEnd],w,h),intersect(hs[r+1],vs[colEnd],w,h),intersect(hs[r+1],vs[col],w,h)];const center=q.reduce((p,v)=>({x:p.x+v.x/4,y:p.y+v.y/4}),{x:0,y:0});const p=q.map(v=>({x:center.x+(v.x-center.x)*(inner?.92:.985),y:center.y+(v.y-center.y)*(inner?.82:.97)}));return rectify(cache.image||source,p,colEnd-col===1?220:440,100,d);}
  const {xs,ys}=cache,mx=inner?5:1,my=inner?5:1,x=xs[col]+mx,y=ys[r]+my,w=Math.max(10,xs[colEnd]-x-mx),h=Math.max(10,ys[r+1]-y-my),out=canvas(colEnd-col===1?220:440,100);out.getContext('2d').drawImage(sheet,x,y,w,h,0,0,out.width,out.height);return out;}
 function makeCells(sheet){const all=[],cache={};if(gridGeometry){
   const pixels=img=>img.getContext('2d',{willReadFrequently:true}).getImageData(0,0,img.width,img.height);
   const size=Math.max(source.width,source.height);
   const scaled=shift=>{
    const k=size<=1050?3:2,img=canvas(source.width*k,source.height*k);
    img.getContext('2d').drawImage(source,shift,shift,img.width,img.height);
    return {image:img,sourceData:pixels(img)};
   };
   if(size<=1700)Object.assign(cache,scaled(size<=1050?-1.5:-1));
   else cache.sourceData=pixels(source);
   if(size<=1050)cache.offset=scaled(0);
  }else{const gray=grayscale(sheet);cache.xs=detectedBoundaries(gray,sheet.width,sheet.height,true,NEW_COLS);cache.ys=detectedBoundaries(gray,sheet.width,sheet.height,false,Array.from({length:NEW_ROWS+1},(_,i)=>i/NEW_ROWS));}for(let c=0;c<5;c++)for(let r=0;r<NEW_ROWS;r++){const col=c*2,idRaw=newCellCrop(sheet,r,col,col+1,true,cache),nameRaw=newCellCrop(sheet,r,col+1,col+2,true,cache);const digits=newInk(idRaw),name=newInk(nameRaw);const area=idRaw.width*idRaw.height,engine=window.mathkoniHandwriting,parts=engine?engine.components(digits.binary):null;const hasName=engine?engine.components(name.binary).length>0:name.ink>=area*.017;const occupied=parts?parts.length>0||hasName:digits.ink>=area*.012||hasName;const raw=gridGeometry?null:newCellCrop(sheet,r,col,col+2,false,cache);
  const offsetRaw=occupied&&cache.offset?newCellCrop(sheet,r,col,col+1,true,cache.offset):null;
  all.push({r,c,raw,idRaw,offsetRaw,clean:digits.binary,ink:digits.ink,parts,occupied,text:'',code:initialCode(c),checked:false,comment:'',agreement:0});}return all;}
 function prepared(raw,binary=true){const w=raw.width,h=raw.height,gray=grayscale(raw);let x0=w,y0=h,x1=0,y1=0;const cols=new Uint16Array(w),rows=new Uint16Array(h);for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)if(gray[y*w+x]<145){cols[x]++;rows[y]++}for(let x=0;x<w;x++)if(cols[x]>=2&&cols[x]<h*.88){x0=Math.min(x0,x);x1=Math.max(x1,x)}for(let y=0;y<h;y++)if(rows[y]>=2&&rows[y]<w*.88){y0=Math.min(y0,y);y1=Math.max(y1,y)}if(x0>=x1||y0>=y1){x0=0;x1=w-1;y0=0;y1=h-1;}const margin=10,out=canvas((x1-x0+1)*3+margin*2,(y1-y0+1)*3+margin*2),ctx=out.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);ctx.drawImage(raw,x0,y0,x1-x0+1,y1-y0+1,margin,margin,out.width-2*margin,out.height-2*margin);const im=ctx.getImageData(0,0,out.width,out.height);for(let i=0;i<im.data.length;i+=4){const v=(im.data[i]*77+im.data[i+1]*150+im.data[i+2]*29)>>8;const t=binary?(v<155?0:255):Math.min(255,Math.max(0,(v-45)*1.38));im.data[i]=im.data[i+1]=im.data[i+2]=t;}ctx.putImageData(im,0,0);return out;}
 function matchCell(c){const tokens=c.text.trim().split(/[\s,;/]+/).filter(Boolean);const item=itemFor(c);if(tokens.length>1)return {ok:false,students:[],item,label:'한 칸에 학번 한 개만 입력하세요'};if(!tokens.length)return {ok:false,students:[],item,label:'학번을 입력하세요'};const students=[],seen=new Set(),errors=[];for(let v of tokens){if(!/^\d{4,5}$/.test(v)||!validId(v)){errors.push(v+' · '+('완전한 학번 필요'));continue}const matches=rosterMatches(v);if(matches.length!==1||!matches[0].name){errors.push(v+' · '+(matches.length>1?'중복 명단':'명단에 없음'));continue;}if(!seen.has(v)){students.push(matches[0]);seen.add(v);}}if(!item)errors.push('벌점 항목 선택 필요');const day=$('ocrDate').value;return {ok:errors.length===0&&students.length>0,students,item,label:[...students.map(st=>idOf(st)+' '+st.name+(item&&dayValid(day)&&alreadyRecorded(idOf(st),item.code,day)?' (이미 기록됨)':'')),...errors].join(' / ')};}
 function newPrepared(raw,binary=true){const {binary:bin,bg,low}=newInk(raw);const g=grayscale(bin),w=raw.width,h=raw.height;let x0=w,y0=h,x1=-1,y1=-1;for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(g[y*w+x]<80){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}if(x1<x0||y1<y0)return prepared(raw,binary);const pad=12,nw=x1-x0+1,nh=y1-y0+1,c=canvas(nw*3+pad*2,nh*3+pad*2),ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(binary?bin:raw,x0,y0,nw,nh,pad,pad,nw*3,nh*3);if(!binary){const d=ctx.getImageData(0,0,c.width,c.height);for(let i=0;i<d.data.length;i+=4){let x=(d.data[i]*77+d.data[i+1]*150+d.data[i+2]*29)>>8;const z=Math.max(0,Math.min(255,255*(x-Math.max(0,low-12))/Math.max(20,bg-low+3)));d.data[i]=d.data[i+1]=d.data[i+2]=z;}ctx.putImageData(d,0,0);}return c;}
 // Compare independently sampled strokes. A roster match cannot resolve a disagreement.
 function readHand(c){
  const engine=window.mathkoniHandwriting;
  if(!engine)return false;
  const results=[engine.recognize(c.clean,c.parts)];
  const sample=(img,f)=>engine.recognize(newInk(img,f).binary);
  results.push(sample(c.idRaw,.22));
  if(c.offsetRaw)results.push(sample(c.offsetRaw,.38));
  const uncertain=results.some(m=>!m||m.text!==results[0]?.text||m.pmin<.9||m.alts.length);
  if(uncertain)results.push(sample(c.idRaw,.48));
  const votes=new Map();
  for(const m of results){
   if(!m||!validId(m.text)||m.pmin<.35)continue;
   const a=votes.get(m.text)||{id:m.text,score:0};
   a.score+=m.pmin**3;votes.set(m.text,a);
  }
  const ranked=[...votes.values()].sort((a,b)=>b.score-a.score);
  if(!ranked.length)return false;
  c.text=ranked[0].id;
  c.trust=!uncertain&&results.every(m=>!m.split||m.pmin>=.98);
  c.alts=[...new Set([...votes.keys(),...results.flatMap(m=>m?.alts||[])])]
   .filter(v=>v!==c.text&&validId(v)&&rosterMatches(v).length===1).slice(0,3);
  c.comment=c.trust?'':ranked.length>1?'원본과 대조':'손글씨 확인';
  return true;
 }
 async function readCell(getWorker,c,current){if(readHand(c))return;if(c.ink<c.idRaw.width*c.idRaw.height*.008){c.comment='학번 칸이 비어 있음 · 직접 입력';return;}const w=await getWorker();if(!w||current!==token)return;const votes=new Map(),attempts=[[c.idRaw,'7',true],[c.idRaw,'7',false],[c.idRaw,'13',true],[c.idRaw,'13',false],[c.idRaw,'8',false]];for(const [img,mode,bin] of attempts){if(current!==token)return;await w.setParameters({tessedit_pageseg_mode:mode});const result=await w.recognize(newPrepared(img,bin));if(current!==token)return;const str=String(result.data.text||'').replace(/\D/g,'');if(/^\d{4,5}$/.test(str)&&validId(str)){const p=votes.get(str)||{n:0,conf:0};p.n++;p.conf+=Math.max(0,Number(result.data.confidence)||0);votes.set(str,p);}}
  const ranked=[...votes].sort((a,b)=>b[1].n-a[1].n||b[1].conf-a[1].conf);if(ranked.length){const [best,v]=ranked[0];c.text=best;c.trust=false;c.comment='보조 인식 · 원본 확인';c.alts=ranked.slice(1,4).map(x=>x[0]);}else if(!c.text)c.comment='학번 자동 인식 실패 · 원본에서 직접 입력';
 }
  let loadingHash=null;const slot=c=>c.c*NEW_ROWS+c.r;
  const pages=[],tabs=$('photoTabs');let idx=-1,processing=false,abort=false,zoom=1;
 function stash(){if(idx<0)return;Object.assign(pages[idx],{source,gridGeometry,quad,editing,cells,loadName,day:$('ocrDate').value,memo:$('ocrMemo').value,msg:$('ocrStatus').textContent});}
 function openPage(i){
  if(busy||processing||!pages[i])return;stash();idx=i;const p=pages[i];
  ({source,gridGeometry,quad,editing,cells,loadName}=p);
  $('ocrDate').value=p.day;$('ocrMemo').value=p.memo;
  $('ocrFilename').textContent=loadName;setStatus(p.msg);syncSelections();filter=getStats().review?'review':'all';$('ocrGrid').scrollTop=0;showAll=false;zoom=1;preview.style.width='100%';cornerGuide();showPhoto();$('ocrPhotoRegion').open=true;updateButtons();render();
 }
 function drawTabs(){
  tabs.hidden=pages.length<2;tabs.replaceChildren();pages.forEach((p,i)=>{const b=document.createElement('button');b.textContent=(i+1)+' · '+p.loadName+(p.cells.length?'':' · 표 확인');b.title=p.loadName;b.className=i===idx?'primary':'';b.disabled=busy||processing;b.onclick=()=>openPage(i);tabs.append(b)});
  $('savePhotos').hidden=pages.length<2;$('savePhotos').disabled=busy||processing||blocked;
  $('dateHint').hidden=!pages[idx]?.hint;$('dateHint').textContent=pages[idx]?.hint||'';
 }
 function turn(img,n){const out=canvas(n%2?img.height:img.width,n%2?img.width:img.height),ctx=out.getContext('2d');ctx.translate(out.width/2,out.height/2);ctx.rotate(n*Math.PI/2);ctx.drawImage(img,-img.width/2,-img.height/2);return out}
 async function suggestDate(p){
  if(p.quad.length!==4||!window.Tesseract)return;
  const [a,b]=p.quad,dy=(p.quad[3].y-a.y)/NEW_ROWS;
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
 const isPdf=f=>f.type==='application/pdf'||/\.pdf$/i.test(f.name);
 async function digest(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 }
 async function enqueue(files){
  if(processing||busy||!files.length)return;
  processing=true;abort=false;stash();const first=pages.length,issues=[];let registered=0;
  const skip=hash=>{
   if(pages.some(p=>p.hash===hash)){issues.push('이미 열린 자료 제외');return true}
   const left=data.photoState?.[hash];
   if(left?left.length===0:data.records.some(r=>r.photo===hash)){registered++;return true}
   return false;
  };
  async function add(f,hash){
   stash();const prev=idx;idx=-1;const old=source,oldMemo=$('ocrMemo').value;if(old)$('ocrMemo').value='';
   loadingHash=hash;try{await loadPhoto(f)}finally{loadingHash=null}
   if(source===old){$('ocrMemo').value=oldMemo;idx=prev;issues.push(f.name+' 열기 실패');return}
   idx=pages.length;pages.push({hash});stash();drawTabs();
   if(!abort){const page=pages[idx];suggestDate(page).catch(()=>{}).then(()=>{if(pages[idx]===page)drawTabs()})}
  }
  updateButtons();
  try{for(const f of files){
   if(abort)break;
   if(pages.length>=5){issues.push('한 번에 최대 5장입니다. 등록 후 남은 파일을 추가하세요.');break}
   if(f.size>31457280){issues.push(f.name+' · 30MB 초과');continue}
   let task;
   try{
    const bytes=await f.arrayBuffer(),hash=await digest(bytes);
    if(!isPdf(f)){if(!skip(hash)&&!abort)await add(f,hash);continue}
    $('ocrUploadTitle').textContent='PDF 여는 중…';
    const pdf=await import('./merit-pdf/pdf.min.mjs');
    pdf.GlobalWorkerOptions.workerSrc=new URL('../assets/merit-pdf/pdf.worker.min.mjs',location.href).href;
    task=pdf.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true});
    const doc=await task.promise;
    for(let n=1;n<=doc.numPages&&!abort;n++){
     const pageHash=await digest(new TextEncoder().encode(hash+'#'+n));
     if(skip(pageHash))continue;
     if(pages.length>=5){issues.push('PDF '+n+'쪽부터는 등록 후 같은 파일을 다시 올리세요.');break}
     $('ocrUploadTitle').textContent='PDF '+n+' / '+doc.numPages+'쪽 읽는 중…';
     const page=await doc.getPage(n),size=page.getViewport({scale:1});
     const viewport=page.getViewport({scale:2048/Math.max(size.width,size.height)});
     const sheet=canvas(Math.round(viewport.width),Math.round(viewport.height));
     await page.render({canvasContext:sheet.getContext('2d'),viewport}).promise;
     page.cleanup();
     if(!abort)await add({sheet,name:f.name+' · '+n+'쪽'},pageHash);
    }
   }catch(e){issues.push(f.name+' · '+(e.name==='PasswordException'?'암호가 없는 PDF를 사용하세요.':'파일을 열 수 없습니다.'))}
   finally{if(task)await task.destroy().catch(()=>{})}
  }}finally{
   processing=false;$('ocrUploadTitle').textContent=source?'일지 업로드 완료':'이미지·PDF를 놓거나 선택하세요 · 최대 5장';updateButtons();if(pages[first])openPage(first);else drawTabs();
   if(registered)issues.unshift('이미 등록한 자료 '+registered+'장 제외');
   if(issues.length)setStatus(issues.join(' · '));
   else if(!pages[first]&&!abort)setStatus('인식할 새 자료가 없습니다.');
  }
 }
 function saveAll(){
  if(busy||processing)return;stash();const before=idx,added=[],seen=new Set(),batch=uid(),lines=[];
  for(let i=0;i<pages.length;i++){
   openPage(i);const {day,entries}=reviewRecords();
   if(!dayValid(day)||!cells.length){alert((i+1)+'번째 자료의 날짜와 표 범위를 확인하세요.');return}
   let n=0;for(const {student,item} of entries){const k=recordKey(idOf(student),item.code,day);if(seen.has(k))continue;seen.add(k);n++;added.push({...student,id:uid(),code:item.code,date:day,time:day,points:item.points,memo:$('ocrMemo').value.trim(),photo:pages[i].hash,batch})}
   lines.push((i+1)+'번 · '+day+' · '+n+'건 / 확인 필요 '+getStats().review+'칸');
  }
  openPage(before);if(!added.length)return setStatus('새로 등록할 기록이 없습니다.');
  if(!confirm(lines.join('\n')+'\n중복과 미선택 기록을 제외한 '+added.length+'건을 등록할까요?'))return;
  finishSave(added,pages.slice(),'사진 '+pages.length+'장');
 }
 $('savePhotos').onclick=()=>window.run(saveAll);
 function clearInput(){
  idx=-1;source=null;quad=[];gridGeometry=null;editing=false;loadName='';file.value='';
  $('ocrMemo').value='';lastDefaultDate=date();$('ocrDate').value=lastDefaultDate;
  $('ocrImageLarge').removeAttribute('src');preview.width=preview.height=1;
  $('ocrPhotoRegion').hidden=true;$('ocrGroupSettings').open=false;
  $('ocrUploadTitle').textContent='이미지·PDF를 놓거나 선택하세요 · 최대 5장';
  $('ocrFilename').textContent='JPG · PNG · WEBP · BMP · GIF · AVIF · PDF / 파일당 30MB';
  setStatus('');resetReview();updateButtons();
 }
 function finishSave(rows,targets,label){
  stash();
  const current=pages[idx],next=new Map();
  for(const p of targets){
   if(!rows.some(r=>r.photo===p.hash)&&!p.cells.some(c=>c.checked))continue;
   const pending=p.cells.filter(c=>!c.checked&&c.manualSelect!==false&&(c.occupied||c.text)&&!c.duplicateAtSave);
   next.set(p,pending);
  }
  // Record the file fingerprint and unfinished positions atomically with the records.
  storeChange(()=>{
   data.photoState??={};
   for(const [p,left] of next)data.photoState[p.hash]=left.map(slot);
   data.records=[...data.records,...rows];
  });
  remember(rows);lastBatch=rows.map(r=>r.id);lastDate=label;recordPage=0;
  for(const [p,left] of next){
   if(!left.length)pages.splice(pages.indexOf(p),1);
   else{p.cells=left;p.msg='미등록 '+left.length+'칸 · 원본을 확인하세요.'}
  }
  idx=-1;drawRecords();
  if(pages.length)openPage(Math.max(0,pages.indexOf(current)));
  else clearInput();
  $('ocrAfterSave').scrollIntoView({block:'nearest'});
 }
  function highlight(c){
  if(!source||editing||quad.length!==4)return;showPhoto();const ctx=preview.getContext('2d'),n=NEW_ROWS,cols=NEW_COLS,j=2*c.c;
  ctx.beginPath();for(const [x,y] of [[j,c.r],[j+2,c.r],[j+2,c.r+1],[j,c.r+1]]){
   const u=cols[x],v=y/n,g=gridGeometry;
   const at=k=>(1-v)*((1-u)*quad[0][k]+u*quad[1][k])+v*((1-u)*quad[3][k]+u*quad[2][k]);
   const pt=g?intersect(g.horizontal[y],g.vertical[x],g.w,g.h):{x:at('x'),y:at('y')};ctx.lineTo(pt.x*preview.width,pt.y*preview.height)
  }ctx.closePath();
  const paper=preview.parentElement;
  const mid=quad[0].y+(quad[3].y-quad[0].y)*(c.r+.5)/n;
  const y=mid*preview.clientHeight;
  if(y<paper.scrollTop+15||y>paper.scrollTop+paper.clientHeight-15)paper.scrollTop=y-paper.clientHeight/2;
  ctx.fillStyle='#ffbe0044';ctx.fill();ctx.strokeStyle='#db5200';ctx.stroke();
 }
 for(const [id,k] of [['plus',1.25],['minus',.8]])$(id).onclick=()=>{zoom=Math.min(4,Math.max(1,zoom*k));preview.style.width=zoom*100+'%'};

 function activeCells(){return cells.filter(c=>c.occupied||c.text||c.checked);}
 function allDuplicate(c,v=matchCell(c)){const day=$('ocrDate').value;return dayValid(day)&&v.ok&&v.students.every(st=>alreadyRecorded(idOf(st),v.item.code,day));}
 function needsReview(c,v=matchCell(c)){return !allDuplicate(c,v)&&(!v.ok||c.wasDuplicate&&c.manualSelect!==true||(!c.trust&&c.manualSelect!==true));}
 function itemSignature(item){return item?JSON.stringify([item.code,item.desc,item.points]):'';}
 function setCellCode(c,code){c.code=code;c.codeManual=true;c.itemSig=itemSignature(itemFor(c));c.mappingAlert='';c.manuallyChanged=true;}
 function syncSelection(c){
  if(!c.codeManual)c.code=initialCode(c.c);
  const item=itemFor(c),sig=itemSignature(item);
  if(c.itemSig&&sig!==c.itemSig){c.code='';c.codeManual=true;c.mappingAlert='벌점 항목 설정 변경 · 다시 지정하세요.';c.itemSig='';}else if(sig)c.itemSig=sig;
  const v=matchCell(c);
  if(v.students.length){const key=JSON.stringify(v.students.map(st=>[idOf(st),st.name]));if(c.studentSig&&key!==c.studentSig){c.trust=false;c.manualSelect=undefined;c.comment='학생 명단이 변경되었습니다. 원본과 대조해 주세요.';}c.studentSig=key;}
  c.duplicateAtSave=allDuplicate(c,v);
  if(c.duplicateAtSave){c.wasDuplicate=true;c.manualSelect=undefined;}
  c.checked=v.ok&&!c.duplicateAtSave&&(!c.wasDuplicate||c.manualSelect===true)&&(c.manualSelect===true||c.manualSelect!==false&&Boolean(c.trust));
  return v;
 }
 function syncSelections(){for(const c of cells)syncSelection(c);}
 function reviewedEdit(c){c.wasDuplicate=false;c.savedDay='';c.trust=true;c.manualSelect=undefined;c.alts=[];c.studentSig='';c.manuallyChanged=true;c.comment='직접 수정';}
 function recordOptions(select,short=false){select.replaceChildren(new Option('벌점 항목 선택',''));for(const i of data.items.filter(i=>i.category==='demerit'&&i.points<0)){const desc=short&&i.desc.length>22?i.desc.slice(0,22)+'…':i.desc;const opt=new Option(i.code+' · '+desc+' ('+i.points+'점)',i.code);opt.title=i.desc;select.append(opt)}}
 function reviewRecords(){const day=$('ocrDate').value,unique=new Map();let duplicates=0,invalid=0;for(const c of cells){if(!c.checked)continue;const v=matchCell(c);if(!v.ok){invalid++;continue;}for(const st of v.students){const k=recordKey(idOf(st),v.item.code,day);if(unique.has(k)||alreadyRecorded(idOf(st),v.item.code,day)){duplicates++;continue;}unique.set(k,{student:st,item:v.item});}}return {day,entries:[...unique.values()],duplicates,invalid};}
 function stat(label,value,clazz=''){const div=document.createElement('div');div.className='ocr-stat '+clazz;const span=document.createElement('span');span.textContent=label;const b=document.createElement('b');b.textContent=value;div.append(span,b);return div;}
 function getStats(){const active=activeCells(),items=active.map(c=>({c,v:matchCell(c)})),review=items.filter(({c,v})=>needsReview(c,v)).length,duplicate=items.filter(({c,v})=>allDuplicate(c,v)).length;return {active,review,duplicate};}
 function updateCount(){drawTabs();
  const {day,entries,duplicates,invalid}=reviewRecords(),{active,review,duplicate}=getStats();
  document.querySelector('[data-ocr-filter=review]').textContent='확인 필요 '+review;
  $('ocrGrid').classList.toggle('reviewing',filter==='review');
  const counts=new Map();for(const {item} of entries)counts.set(item.code,(counts.get(item.code)||0)+1);
  $('ocrSummary').replaceChildren(stat('인식된 기록 칸',active.length),stat('등록 예정',entries.length+'건','ready'),stat('확인 필요',review+'칸',review?'attn':''),stat('이미 등록',duplicate+'칸'));
  $('ocrApply').textContent=entries.length?''+entries.length+'건 등록':'등록할 기록 없음';
  $('ocrApplySummary').textContent=dayValid(day)?day+' · '+entries.length+'건 등록 예정':'일지 날짜를 입력하세요';
  const breakdown=[...counts].map(([code,n])=>{const i=data.items.find(x=>x.code===code);const cat=suggested.findIndex(x=>x?.[0]===code);return (cat>=0?categories[cat]:code)+' '+n+'건'+(i?' ('+i.points+'점씩)':'')}).join(' · ');
  $('ocrApplyDetail').textContent=[breakdown,review?'확인 필요 '+review+'칸은 등록 대상에서 제외됩니다.':'',duplicate+duplicates?'중복 기록은 추가하지 않습니다.':'',''].filter(Boolean).join(' / ');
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
  const host=$('ocrGrid'),scroll=host.scrollTop;host.replaceChildren();$('ocrReview').hidden=!cells.length;
  $('ocrShowAll').textContent=showAll?'기록 칸만 보기':'누락 기록 찾기';
  document.querySelectorAll('[data-ocr-filter]').forEach(b=>{b.classList.toggle('active',b.dataset.ocrFilter===filter);b.setAttribute('aria-pressed',String(b.dataset.ocrFilter===filter));b.disabled=busy;});
  if(!cells.length){$('ocrGroups').replaceChildren();updateCount();return;}
  syncSelections();renderGroups();if(activeCells().some(c=>!itemFor(c)))$('ocrGroupSettings').open=true;
  const choice=$('ocrBlankCategory').value;const base=showAll?cells.filter(c=>choice===''||c.c===Number(choice)):activeCells(),shown=base.filter(c=>filter==='all'||filter==='review'&&needsReview(c)||filter==='selected'&&c.checked||filter==='duplicate'&&allDuplicate(c));
  if(!shown.length){const e=document.createElement('div');e.className='ocr-empty';e.textContent=filter==='review'?'확인할 기록이 없습니다.':filter==='selected'?'선택된 기록이 없습니다.':filter==='duplicate'?'이미 등록된 기록이 없습니다.':'기록을 찾지 못했습니다. ‘누락 기록 찾기’에서 직접 추가할 수 있습니다.';host.append(e);updateCount();return;}
  if(!showAll)shown.sort((a,b)=>Number(needsReview(b))-Number(needsReview(a)));const table=document.createElement('table');table.innerHTML='<colgroup><col style="width:84px"><col style="width:145px"><col style="width:160px"><col style="width:25%"><col><col style="width:58px"></colgroup><thead><tr><th>기록 위치</th><th>원본 학번</th><th>학번 수정</th><th>벌점 항목</th><th>명단 확인</th><th>등록</th></tr></thead>';
  const body=document.createElement('tbody');for(const c of shown){
   const tr=document.createElement('tr'),pos=document.createElement('td');tr.onfocusin=tr.onmouseenter=()=>highlight(c);pos.className='ocr-pos';pos.textContent=position(c);
   const photo=document.createElement('td');photo.className='ocr-preview-cell';const img=document.createElement('img');img.src=c.thumb??=c.idRaw.toDataURL('image/png');img.alt=position(c)+' 기록';img.tabIndex=0;img.setAttribute('role','button');img.setAttribute('aria-label',position(c)+' 원본 확대');
   const zoom=()=>{if(!c.raw)c.raw=newCellCrop(null,c.r,c.c*2,c.c*2+2,false,{sourceData:source.getContext('2d').getImageData(0,0,source.width,source.height)});const d=$('ocrImageDialog');$('ocrImageLabel').textContent=pos.textContent;$('ocrImageLarge').src=c.raw.toDataURL('image/webp',.95);if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','')};img.onclick=zoom;img.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();zoom();}};photo.append(img);
   const td=document.createElement('td');td.className='ocr-id';const input=document.createElement('input');input.type='text';input.inputMode='numeric';input.autocomplete='off';input.setAttribute('aria-label',position(c)+' 학번');input.value=c.text;input.placeholder='학번';input.disabled=busy;td.append(input);
   const detail=document.createElement('small');if(c.comment&&!c.trust)detail.textContent=c.comment;td.append(detail);
   if(c.alts?.length){const alternatives=document.createElement('div');alternatives.className='ocr-candidates';for(const v of c.alts){if(!validId(v))continue;const matches=rosterMatches(v);const b=document.createElement('button');b.type='button';b.textContent=v+(matches.length===1?' '+matches[0].name:'');b.title='원본 확인 후 이 후보 선택';b.disabled=busy;b.addEventListener('click',()=>{input.value=v;input.dispatchEvent(new Event('input'));complete(true)});alternatives.append(b);}td.append(alternatives);}
   const categoryTd=document.createElement('td');categoryTd.className='ocr-code-cell';const select=document.createElement('select');select.setAttribute('aria-label',pos.textContent+' 벌점 항목');recordOptions(select,true);select.value=itemFor(c)?c.code:'';select.disabled=busy;categoryTd.append(select);if(c.mappingAlert){const warning=document.createElement('small');warning.className='ocr-mapping-alert';warning.textContent=c.mappingAlert;categoryTd.append(warning)}
   const matched=document.createElement('td');matched.className='ocr-match';const checkTd=document.createElement('td');checkTd.className='ocr-check';const check=document.createElement('input');check.type='checkbox';check.setAttribute('aria-label',pos.textContent+' 등록 선택');checkTd.append(check);
   const refresh=()=>{const v=syncSelection(c),dup=allDuplicate(c,v),attention=needsReview(c,v);matched.replaceChildren();const main=document.createElement('strong');main.textContent=v.label;matched.append(main);const line=document.createElement('small');line.textContent=dup?'이미 등록 · 중복 제외':!v.ok?'학번 또는 벌점 항목 확인':c.checked?(c.trust?'명단 일치 · 등록 예정':'직접 선택 · 등록 예정'):attention?'원본을 대조해 선택하세요':'등록 제외';matched.append(line);matched.className='ocr-match '+(dup?'':attention?'ocr-uncertain':'ocr-ok');tr.classList.toggle('ocr-attention',attention);tr.classList.toggle('ocr-duplicate',dup);tr.classList.toggle('ocr-selected',c.checked);check.disabled=busy||!v.ok||dup;check.checked=c.checked;};refresh();
   const complete=(advance=false)=>{
    if(filter!=='review'||!tr.isConnected||needsReview(c))return false;
    const next=tr.nextElementSibling||tr.previousElementSibling;
    tr.remove();
    if(!next)render();
    else if(advance){const el=next.querySelector('input[type=text]');el.focus();el.select()}
    return true;
   };
   input.addEventListener('blur',()=>setTimeout(()=>{if(!tr.contains(document.activeElement))complete()},150));
   input.addEventListener('input',()=>{c.text=input.value;reviewedEdit(c);detail.textContent='';td.querySelector('.ocr-candidates')?.remove();refresh();updateCount();});
   input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(complete(true))return;const inputs=[...host.querySelectorAll('input[type=text]')],tail=inputs.slice(inputs.indexOf(input)+1),next=tail.find(el=>el.closest('tr').classList.contains('ocr-attention'))||tail[0];if(next){next.focus();next.select();}else input.blur();}});
   select.addEventListener('change',()=>{setCellCode(c,select.value);categoryTd.querySelector('.ocr-mapping-alert')?.remove();refresh();renderGroups();updateCount();complete();});
   check.addEventListener('change',()=>{c.manualSelect=check.checked;c.manuallyChanged=true;refresh();updateCount();complete();});
   tr.append(pos,photo,td,categoryTd,matched,checkTd);body.append(tr);
  }table.append(body);host.append(table);host.scrollTop=scroll;updateCount();
 }
 async function stop(){token++;busy=false;const old=worker;worker=null;if(old)try{await old.terminate()}catch(e){}updateButtons();render();}
 function resetReview(){cells=[];showAll=false;filter='all';$('ocrReview').hidden=true;render();}
 async function run(){
  if(!source||!validQuad(quad)||busy)return;
  const current=++token;busy=true;cells=[];showAll=false;filter='all';editing=false;updateButtons();$('ocrReview').hidden=true;$('ocrProgress').value=0;setStatus('신규 항목별 일지'+' · 기록 칸을 찾는 중…');
  await new Promise(r=>setTimeout(r,25));
  try{
   if(!gridGeometry){
    const probe=rectify(source,quad,650,850);
    const vs=lines(grayscale(probe),650,850,true);
    if(NEW_COLS.slice(1,-1).filter(x=>vs.some(v=>Math.abs(v.mid/650-x)<.033)).length<7){
     quad=[];editing=true;showPhoto();setStatus('학번·성명이 5쌍인 신규 일지의 기록 영역만 지정해 주세요.');return;
    }
   }
   const sheet=gridGeometry?null:rectify(source,quad);if(current!==token)return;const left=data.photoState?.[loadingHash||pages[idx]?.hash];
   cells=makeCells(sheet).filter(c=>!left||left.includes(slot(c)));
   if(left)for(const c of cells)c.occupied=true;
   const jobs=cells.filter(c=>c.occupied);
   if(!jobs.length){setStatus('기록이 있는 칸을 찾지 못했습니다. 누락 기록 찾기 또는 표 영역 조정을 사용하세요.');return;}
   const base=new URL('../assets/ocr/',location.href).href;
   const getWorker=async()=>{if(current!==token)return null;if(worker)return worker;if(!window.Tesseract)throw Error('OCR 엔진을 불러오지 못했습니다. 다시 인식하거나 직접 입력하세요.');const w=await Tesseract.createWorker('eng',1,{workerPath:base+'worker.min.js',corePath:base+'tesseract-core-lstm.wasm.js',langPath:base,workerBlobURL:false,cacheMethod:'none',logger:m=>{if(current===token&&m.status!=='recognizing text')setStatus('추가 인식 엔진 준비 중… '+Math.round((m.progress||0)*100)+'%')}});if(current!==token){await w.terminate();return null;}worker=w;await w.setParameters({tessedit_char_whitelist:'0123456789',tessedit_pageseg_mode:'11',user_defined_dpi:'300'});return w;};
   for(let i=0;i<jobs.length;i++){if(current!==token)return;const c=jobs[i];setStatus('학번 인식 중… '+(i+1)+' / '+jobs.length+'칸');await readCell(getWorker,c,current);if(current!==token)return;syncSelection(c);$('ocrProgress').value=(i+1)/jobs.length;if(i%4===0)await new Promise(r=>setTimeout(r,0));}
   filter=getStats().review?'review':'all';setStatus('인식 완료 · '+jobs.length+'칸 · 등록 전 날짜와 원본을 확인하세요.');
  }catch(e){if(current===token)setStatus('자동 인식 일부 실패: '+(e.message||'OCR 오류')+' · 발견된 기록 칸에서 직접 수정할 수 있습니다.');}
  finally{if(current===token){if(worker){try{await worker.terminate()}catch(e){}worker=null;}busy=false;updateButtons();render();}}
 }
 async function detectAndRun(rotate=false){
  if(!source)return;const current=++token;busy=true;quad=[];gridGeometry=null;resetReview();$('ocrPhotoRegion').hidden=false;setStatus('일지 양식과 표 위치 확인 중…');updateButtons();await new Promise(r=>setTimeout(r,30));if(current!==token)return;
  try{let q=autoQuad(source);if(!q&&rotate){for(const n of [1,3,2]){const img=turn(source,n);q=autoQuad(img);if(q){source=img;break}}}cornerGuide();busy=false;if(q){quad=q;editing=false;showPhoto();$('ocrPhotoRegion').open=true;updateButtons();await run();}else{editing=true;$('ocrPhotoRegion').open=true;showPhoto();setStatus('신규 일지 표를 찾지 못했습니다. 항목마다 학번·성명이 있는 25행 일지만 지원합니다. 신규 일지라면 표 모서리를 지정해 주세요.');updateButtons();}}
  catch(e){busy=false;editing=true;$('ocrPhotoRegion').open=true;showPhoto();setStatus('표 확인 실패 · 사진을 회전하거나 표 영역을 직접 지정하세요.');updateButtons();}
 }
 function hasPending(){return activeCells().some(c=>!allDuplicate(c)&&c.manualSelect!==false);}
 function canReprocess(){return !cells.some(c=>c.manuallyChanged&&(c.occupied||c.text)&&!allDuplicate(c))||confirm('직접 수정하거나 선택한 인식 결과를 지우고 다시 인식할까요?');}
 async function loadPhoto(f){
  if(!f||busy)return;
  if(f.size>30*1024*1024){setStatus('30MB 이하 사진을 선택해 주세요.');return;}
  const current=++token;busy=true;setStatus('사진 읽는 중…');updateButtons();
  try{if(f.sheet){source=f.sheet}else{const url=URL.createObjectURL(f);let img;try{img=new Image();img.src=url;await img.decode();}finally{URL.revokeObjectURL(url);}if(current!==token)return;const k=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight));const next=canvas(Math.round(img.naturalWidth*k),Math.round(img.naturalHeight*k));next.getContext('2d').drawImage(img,0,0,next.width,next.height);source=next}loadName=f.name||'붙여넣은 사진';$('ocrFilename').textContent=loadName;$('ocrUploadTitle').textContent='일지 업로드 완료';busy=false;refreshDateDefault();await detectAndRun(true);}
  catch(e){busy=false;setStatus('파일 형식을 확인하세요.');updateButtons();}
 }
 function rotatePhoto(direction){if(!source||busy||!canReprocess())return;const next=canvas(source.height,source.width),ctx=next.getContext('2d');ctx.translate(next.width/2,next.height/2);ctx.rotate(direction*Math.PI/2);ctx.drawImage(source,-source.width/2,-source.height/2);source=next;detectAndRun();}
 file.addEventListener('change',()=>{const fs=[...file.files];file.value='';enqueue(fs)});
 $('ocrPick').addEventListener('click',()=>file.click());$('ocrUpload').addEventListener('click',e=>{if(e.target.closest('button')||busy)return;file.click();});
 for(const event of ['dragenter','dragover'])$('ocrUpload').addEventListener(event,e=>{e.preventDefault();if(!busy)$('ocrUpload').classList.add('drag');});
 $('ocrUpload').addEventListener('dragleave',()=>$('ocrUpload').classList.remove('drag'));
 $('ocrUpload').addEventListener('drop',e=>{e.preventDefault();$('ocrUpload').classList.remove('drag');if(!busy)enqueue([...e.dataTransfer.files]);});
 document.addEventListener('paste',e=>{if(busy||$('ocrPanel').hidden||e.target?.matches?.('input,textarea,[contenteditable]'))return;const f=[...(e.clipboardData?.files||[])].find(x=>x.type.startsWith('image/')||isPdf(x));if(f){e.preventDefault();enqueue([f]);}});
 preview.addEventListener('click',e=>{if(!editing||busy||processing||!source)return;const b=preview.getBoundingClientRect();quad.push({x:(e.clientX-b.left)/b.width,y:(e.clientY-b.top)/b.height});if(quad.length===4){if(validQuad(quad)){editing=false;showPhoto();$('ocrPhotoRegion').open=true;run();return;}quad=[];setStatus('모서리 순서가 올바르지 않습니다. 왼쪽 위부터 다시 선택해 주세요.');}else setStatus('표 모서리 '+quad.length+'/4 선택');showPhoto();updateButtons();});
 $('ocrRun').addEventListener('click',()=>{if(!canReprocess())return;run()});
 $('ocrRotateLeft').addEventListener('click',()=>rotatePhoto(-1));$('ocrRotateRight').addEventListener('click',()=>rotatePhoto(1));
 $('ocrSelectMatched').addEventListener('click',()=>{for(const c of activeCells())if(c.trust&&!c.wasDuplicate&&matchCell(c).ok&&!allDuplicate(c))c.manualSelect=true;render();});
 $('ocrSelectNone').addEventListener('click',()=>{for(const c of cells){c.manualSelect=false;c.manuallyChanged=true;}render();});
 $('ocrCorners').addEventListener('click',()=>{if(!source||busy||!canReprocess())return;quad=[];gridGeometry=null;editing=true;resetReview();$('ocrPhotoRegion').open=true;showPhoto();setStatus('기록 영역의 모서리를 왼쪽 위부터 시계 방향으로 클릭하세요. 네 번째 모서리 지정 후 자동 인식합니다.');updateButtons();});
 $('ocrCancel').addEventListener('click',async()=>{abort=true;await stop();setStatus('인식을 중단했습니다. 현재까지의 결과를 수정하거나 다시 인식할 수 있습니다.');});
 $('ocrClear').addEventListener('click',async()=>{if(hasPending()&&!confirm('등록되지 않은 인식 결과를 지울까요?'))return;await stop();if(idx>=0)pages.splice(idx,1);idx=-1;if(pages.length){openPage(0);return}clearInput();});
 $('ocrShowAll').addEventListener('click',()=>{showAll=!showAll;filter='all';$('ocrBlankCategory').value='';render();});
 $('ocrBlankCategory').addEventListener('change',render);
 document.querySelectorAll('[data-ocr-filter]').forEach(b=>b.addEventListener('click',()=>{$('ocrGrid').scrollTop=0;filter=b.dataset.ocrFilter;if(filter!=='all')showAll=false;render();}));
 let lastDefaultDate=date();function refreshDateDefault(){const today=date();$('ocrDate').max=today;if(!dayValid($('ocrDate').value)||$('ocrDate').value===lastDefaultDate)$('ocrDate').value=today;lastDefaultDate=today;}refreshDateDefault();$('ocrDate').addEventListener('change',render);$('ocrToday').addEventListener('click',()=>{lastDefaultDate=date();$('ocrDate').value=lastDefaultDate;render()});
 $('ocrRoster').title='명단 관리';$('ocrRoster').addEventListener('click',()=>{if(!data.students.length)$('importOriginal').click();else{$('management').open=true;$('management').scrollIntoView({block:'start'});}});
 $('ocrImageClose').addEventListener('click',()=>{const d=$('ocrImageDialog');if(typeof d.close==='function')d.close();else d.removeAttribute('open');$('ocrImageLarge').removeAttribute('src')});
 $('ocrExport').addEventListener('click',()=>{$('export').click()});
 $('ocrApply').addEventListener('click',()=>{
  if(busy||processing)return;syncSelections();const {day,entries,duplicates,invalid}=reviewRecords();
  if(!dayValid(day))return alert('일지 날짜를 확인하세요.');if(invalid||!entries.length)return render();
  if(blocked||localStorage.getItem(KEY)!==baseline)return alert('다른 창에서 변경되었거나 저장이 차단되었습니다. 백업 후 새로고침하세요.');
  // The visible, explicit date/count submit button is the confirmation; no additional modal is needed.
  const batch=uid(),memo=$('ocrMemo').value.trim(),added=entries.map(({student,item})=>({...student,batch,photo:pages[idx]?.hash,id:uid(),code:item.code,date:day,time:day,memo,points:item.points}));
  window.run(()=>finishSave(added,[pages[idx]],day));
 });
 $('ocrUndo').addEventListener('click',()=>selectBatch(lastBatch));
 window.addEventListener('beforeunload',e=>{if(pages.some((p,i)=>i!==idx&&p.cells.some(c=>c.checked&&c.manuallyChanged&&!c.savedDay))||cells.some(c=>c.manuallyChanged&&(c.occupied||c.text)&&!allDuplicate(c)&&c.manualSelect!==false)){e.preventDefault();e.returnValue='';}});
 document.addEventListener('merit-ocr-storage',()=>updateCount());
 document.addEventListener('merit-ocr-replace',()=>{lastBatch=[];clearIndexes();});
 document.addEventListener('merit-ocr-data',()=>{clearIndexes();if(refreshQueued)return;refreshQueued=true;queueMicrotask(()=>{refreshQueued=false;if(!busy)render();});});
 if(window.fileMode){
  window.captureSheet=()=>{
   stash();
   const list=pages.slice();
   if(idx<0&&loadingHash&&source&&!list.some(p=>p.source===source))list.push({hash:loadingHash,source,loadName,day:$('ocrDate').value,memo:$('ocrMemo').value,quad,gridGeometry,cells,editing:true,msg:'인식 중 잠금 · 다시 인식하세요.'});
   return {idx,filter,showAll,zoom,scroll:$('ocrGrid').scrollTop,blank:$('ocrBlankCategory').value,
    list:list.map(p=>({...p,source:p.source.toDataURL('image/png'),gridGeometry:p.gridGeometry&&{...p.gridGeometry,gray:undefined},cells:p.cells.map(({idRaw,raw,clean,parts,thumb,offsetRaw,...fields})=>fields)}))};
  };
  window.resumeSheet=async state=>{
   if(!state.list.length)return;
   for(const p of state.list){
    const img=new Image();img.src=p.source;await img.decode();
    source=canvas(img.width,img.height);source.getContext('2d').drawImage(img,0,0);
    p.source=source;quad=p.quad;gridGeometry=p.gridGeometry;
    if(p.cells.length){
     const fresh=makeCells(gridGeometry?null:rectify(source,quad));
     p.cells=p.cells.map(v=>Object.assign(fresh[slot(v)],v));
    }
    pages.push(p);
   }
   openPage(Math.max(0,state.idx));filter=state.filter;showAll=state.showAll;
   $('ocrBlankCategory').value=state.blank;zoom=state.zoom;preview.style.width=zoom*100+'%';
   $('ocrUploadTitle').textContent='일지 작업 복원';render();$('ocrGrid').scrollTop=state.scroll;
  };
 }
 updateButtons();
})();
