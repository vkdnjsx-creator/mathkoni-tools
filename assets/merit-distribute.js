/* Build a portable application from a clean, unpopulated template. Never serialize the live DOM. */
(()=>{
'use strict';
const by=id=>document.getElementById(id);
const assetBase=new URL('.',document.currentScript.src);
function portable(){
 const enc=new TextEncoder(),dec=new TextDecoder();
 const random=n=>crypto.getRandomValues(new Uint8Array(n));
 function b64(a){let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768));return btoa(s)}
 const bytes=s=>{const raw=atob(s),a=new Uint8Array(raw.length);for(let i=0;i<a.length;i++)a[i]=raw.charCodeAt(i);return a};
 async function derive(password,salt){
  const raw=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:bytes(salt),hash:'SHA-256',iterations:600000},raw,256));
 }
 function seal(key,scope,text){
  const iv=random(12);
  return b64(iv)+'.'+b64(MeritCipher.gcm(key,iv,enc.encode(scope)).encrypt(enc.encode(text)));
 }
 function read(key,scope,box){
  const [iv,cipher]=box.split('.');
  return dec.decode(MeritCipher.gcm(key,bytes(iv),enc.encode(scope)).decrypt(bytes(cipher)));
 }
 return {b64,bytes,derive,seal,read,random};
}
function unlockApp(pack){
 const {bytes,derive,seal,read}=portable();
 const el=id=>document.getElementById(id);
 const form=el('signIn'),msg=el('message'),password=el('pass');
 const prefix='merit-file-'+pack.id+'-';
 const sign=el('signIn'),signal=prefix+'lock',idleMs=600000;
 let active=null,draft=null,serial=0,channel,last=0,lastSent=0;
 try{channel=new BroadcastChannel(signal)}catch{}
 function notify(type){
  const event={type,time:Date.now()};
  try{channel?.postMessage(event)}catch{}
  try{localStorage.setItem(type==='lock'?signal:signal+'-active',String(event.time))}catch{}
 }
 function receive({type,time}){
  if(type==='lock'&&time>=lastOpen)lock(false);
  if(type==='activity'&&active)last=Math.max(last,time);
 }
 let lastOpen=0;
 if(channel)channel.onmessage=e=>receive(e.data);
 addEventListener('storage',e=>{
  if(e.key===signal||e.key===signal+'-active')receive({type:e.key===signal?'lock':'activity',time:Number(e.newValue)});
 });
 function checkIdle(){
  if(!active)return;
  try{
   if(Number(localStorage.getItem(signal))>=lastOpen){lock(false);return}
   last=Math.max(last,Number(localStorage.getItem(signal+'-active')));
  }catch{}
  if(Date.now()-last>=idleMs)lock(true);
 }
 function touch(){
  if(!active)return;
  if(Date.now()-last>=idleMs)checkIdle();
  if(!active)return;
  last=Date.now();if(last-lastSent>1000){lastSent=last;notify('activity')}
 }
 setInterval(checkIdle,1000);
 addEventListener('focus',checkIdle);
 document.addEventListener('visibilitychange',checkIdle);
 addEventListener('pageshow',e=>{if(e.persisted)lock(false)});
 function lock(broadcast){
  serial++;
  if(!active)return;
  const session=active;active=null;
  if(broadcast)notify('lock');
  sign.hidden=false;password.value='';document.title='상벌점 단체입력 · 잠금';
  const frame=session.frame;
  frame.style.visibility='hidden';
  try{
   const state=frame.contentWindow.captureMerit?.();
   if(state)draft=seal(session.key,'draft',JSON.stringify(state));
   msg.textContent=draft?'잠금 해제 후 작업이 복원됩니다. 이 창을 닫지 마세요.':'잠겼습니다.';
  }catch{msg.textContent='잠겼습니다. 미등록 작업을 복원하지 못할 수 있습니다.'}
  finally{
   frame.remove();session.urls.forEach(u=>URL.revokeObjectURL(u));
   form.busy=false;password.focus();
  }
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(form.busy)return;form.busy=true;const ticket=serial;
  msg.textContent='확인 중…';
  let key,payload;
  try{
   key=await derive(password.value,pack.salt);password.value='';
   if(ticket!==serial){form.busy=false;msg.textContent='잠금 요청으로 열기가 취소되었습니다.';return}
   read(key,'check',pack.check);
   payload=JSON.parse(read(key,'payload',pack.body));
  }catch(err){msg.textContent='비밀번호가 맞지 않거나 파일을 열 수 없습니다.';password.value='';password.focus();form.busy=false;return}
  try{
   const store={
    getItem(k){const raw=localStorage.getItem(prefix+k);return raw===null?null:read(key,k,raw)},
    setItem(k,v){localStorage.setItem(prefix+k,seal(key,k,String(v)))}
   };
   const mainKey='mathkoni-merit-v1';
   if(store.getItem(mainKey)===null){
    payload.shortcuts.forEach((code,i)=>store.setItem(mainKey+'hot'+(i+1),code));
    store.setItem(mainKey,JSON.stringify(payload.seed));
   }
   const urls={};
   const js=source=>URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
   for(const [name,val] of Object.entries(payload.libs)){
    if(!name.endsWith('.gz')&&!name.endsWith('.txt')&&!name.startsWith('LICENSE')&&name!=='tesseract-core-lstm.wasm.js'&&name!=='worker.min.js')urls[name]=js(val);
   }
   const workerSetup='const lang='+JSON.stringify(payload.libs['eng.traineddata.gz'])+';self.fetch=async u=>{if(!String(u).includes("eng.traineddata"))throw Error("offline");const s=atob(lang),b=new Uint8Array(s.length);for(let i=0;i<s.length;i++)b[i]=s.charCodeAt(i);return new Response(b)};';
   urls['worker.min.js']=js(payload.libs['tesseract-core-lstm.wasm.js']+'\n;'+workerSetup+'\n'+payload.libs['worker.min.js']);
   const src=payload.template.replace(/__LIB_([a-z0-9.-]+)__/gi,(_,n)=>urls[n]);
   const frame=document.createElement('iframe');
   frame.style.cssText='position:fixed;inset:0;width:100%;height:100%;border:0;background:white';frame.title='상벌점 단체입력';
   const recovered=draft?JSON.parse(read(key,'draft',draft)):null;
   lastOpen=last=Date.now();active={frame,key,urls:Object.values(urls)};sign.hidden=true;
   document.body.append(frame);
   const w=frame.contentWindow,doc=frame.contentDocument;
   doc.open();
   w.fileMode={deploy:(pw,seed,shortcuts)=>createFile(pw,seed,shortcuts,payload.template,payload.libs),store,urls,prefix,draft:recovered,lock:()=>lock(true),
    encryptBackup:raw=>JSON.stringify({format:'merit-backup-v1',salt:pack.salt,box:seal(key,'backup-v1',raw)}),
    openBackup:obj=>obj.salt===pack.salt?read(key,'backup-v1',obj.box):null};
   for(const type of ['pointerdown','pointermove','keydown','wheel','input','scroll'])doc.addEventListener(type,e=>{if(e.isTrusted)touch()},{capture:true,passive:true});
   doc.write(src);doc.close();document.title=frame.title;touch();
  }catch(err){if(active)lock(false);msg.textContent='저장소를 열 수 없습니다. 일반 브라우저 창에서 저장 권한을 확인하세요.';form.busy=false}
 };
}
function protect(){
 const el=id=>document.getElementById(id);
 el('lockFile').onclick=()=>fileMode.lock();
 // Save in the parent file's storage, independent of the embedded page's session.
 const modeKey='mathkoni-merit-mode';
 const note=document.createElement('small');
 note.setAttribute('role','status');
 note.style.cssText='display:block;text-align:center;font-size:12px;margin-top:5px';
 document.querySelector('.entry-record-link').append(note);
 let db,changed=false;
 const report=(text,error=false)=>{note.textContent=text;note.style.color=error?'#a12222':'#316448'};
 const valid=value=>value==='manual'||value==='photo';
 function restore(value){
  if(!changed&&!fileMode.draft&&valid(value)){
   setInputMode(value,false);
   report('마지막 탭 복원됨');
  }
 }
 let primary;
 try{primary=fileMode.store.getItem(modeKey);restore(primary)}catch{}
 function mirror(value){
  if(!db)return;
  try{
   const tx=db.transaction('tabs','readwrite');
   tx.objectStore('tabs').put(value,fileMode.prefix);
   tx.oncomplete=()=>{if(primary===value)report('탭 저장됨')};
  }catch{}
 }
 try{
  const req=indexedDB.open('merit-input-preferences',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('tabs');
  req.onsuccess=()=>{
   db=req.result;
   if(valid(primary)){mirror(primary);return}
   const lookup=db.transaction('tabs').objectStore('tabs').get(fileMode.prefix);
   lookup.onsuccess=()=>restore(lookup.result);
  };
 }catch{}
 function choose(value){
  changed=true;
  setInputMode(value,false);
  primary=value;
  try{
   fileMode.store.setItem(modeKey,value);
   if(fileMode.store.getItem(modeKey)!==value)throw Error();
   report('탭 저장됨');
  }catch{report('탭 저장 실패',true)}
  mirror(value);
 }
 el('modeManual').onclick=()=>choose('manual');
 el('modePhoto').onclick=()=>choose('photo');
 const ids=['classFilter','search','category','itemSelect','manualDate','quickId','ids','memo','ocrDate','ocrMemo','adminSearch','adminClass','adminCategory'];
 window.captureMerit=()=>{
  const fields=Object.fromEntries(ids.map(k=>[k,el(k).value]));
  const names=Array.from(selected,id=>[id,data.students.find(s=>idOf(s)===id)?.name]);
  const edit=[];
  for(const k of ['studentRows','itemRows']){
   const row=el(k).querySelector('tr:has(input)');
   if(row)edit.push([k,row.dataset.key,Array.from(row.querySelectorAll('input'),n=>n.value)]);
  }
  return {memoOpen:el('ocrMemo').closest('details').open,fields,names,edit,manual:!el('manualEntry').hidden,checked:[...picked],panels:[...document.querySelectorAll('details[open][id]')].map(n=>n.id),top:scrollY,ocr:window.captureSheet?.()};
 };
 addEventListener('load',async()=>{
  const state=fileMode.draft;
  if(!state)return;
  try{
   for(const [id,v] of Object.entries(state.fields))if(el(id))el(id).value=v;
   for(const [id,name] of state.names)if(data.students.some(s=>idOf(s)===id&&s.name===name))selected.add(id);
   for(const id of state.checked)if(data.records.some(r=>r.id===id))picked.add(id);
   drawStudents();drawItems();el('itemSelect').value=state.fields.itemSelect;drawRecords();
   setInputMode(state.manual?'manual':'photo',false);
   el('ocrMemo').closest('details').open=state.memoOpen;
   for(const k of state.panels)if(el(k))el(k).open=true;
   drawAdminItems();el('adminClass').value=state.fields.adminClass;
   if(el('rosterSettings').open)drawRoster12();
   for(const [k,key,values] of state.edit){
    const tr=[...el(k).rows].find(r=>r.dataset.key===key);
    if(key&&tr)tr.querySelector('button').click();
    else if(!key)el(k==='studentRows'?'newStudent':'newItem').click();
    el(k).querySelectorAll('input').forEach((n,i)=>n.value=values[i]);
   }
   if(state.ocr)await window.resumeSheet(state.ocr);
   scrollTo(0,state.top);
   status('작업 복원 완료 · 미등록 내용 확인');
  }catch{status('일부 작업 복원 실패 · 입력 내용을 확인하세요.',true)}
  finally{fileMode.draft=null}
 });
}
function bindDeploy(build){
 const by=id=>document.getElementById(id);
const dialog=by('deployDialog');
by('deployOpen').onclick=()=>{
 if(document.querySelector('#studentRows input,#itemRows input'))return alert('수정 중인 명단이나 항목을 저장하거나 취소한 뒤 배포하세요.');
 by('deployForm').reset();by('deployInfo').textContent=data.title+' · 학생 '+data.students.length+'명 · 항목 '+data.items.length+'개 · F1~F3 단축키 포함 · 입력 내역과 사진 제외';
 by('deployError').textContent='';dialog.showModal();by('deployPass').focus()
};
by('deployCancel').onclick=()=>dialog.close();
dialog.onclose=()=>by('deployForm').reset();
dialog.oncancel=e=>{if(by('deployGo').disabled)e.preventDefault()};
by('deployForm').onsubmit=async e=>{
 e.preventDefault();
 const out=by('deployError'),go=by('deployGo');
 if(go.disabled)return;
 const pw=by('deployPass').value;
 if(pw.trim().length<12){out.textContent='비밀번호는 12자 이상 입력하세요.';return}
 if(pw!==by('deployRepeat').value){out.textContent='두 비밀번호가 다릅니다.';return}
 if(!storageReady()){out.textContent='저장 상태를 확인한 뒤 새로고침하세요.';return}
 go.disabled=by('deployCancel').disabled=true;out.textContent='암호화 파일을 준비하고 있습니다…';
 try{
  const seed=validate({title:data.title,students:data.students,items:data.items,records:[]});
  const shortcuts=[1,2,3].map(i=>by('hot'+i).value);
  const output=await build(pw,seed,shortcuts);
  if(!storageReady()||!dialog.isConnected||!window.frameElement&&window.fileMode)throw Error('저장 상태가 변경되었습니다. 다시 열어 확인하세요.');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([output],{type:'text/html;charset=utf-8'}));a.download='상벌점_단체입력_배포용_v8_'+date()+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);dialog.close();
 }catch(err){out.textContent='배포 실패 · '+err.message}
 finally{go.disabled=by('deployCancel').disabled=false}
};
}
async function createFile(pw,seed,shortcuts,template,libs){
  const cipher=libs['cipher.txt'];
  const {b64,random,derive,seal}=portable(),salt=b64(random(16)),id=crypto.randomUUID();
  const key=await derive(pw,salt);
  const pack={salt,id,check:seal(key,'check','merit'),body:seal(key,'payload',JSON.stringify({template,libs,seed,shortcuts}))};
  return '<!doctype html><html lang="ko"><meta charset="utf-8"><title>상벌점 단체입력 · 잠금</title><style>body{margin:0;background:#f3f6fa;display:grid;place-items:center;height:100vh;font:16px system-ui;color:#193553}form{padding:36px;background:white;width:340px;border:1px solid #d5dfeb;border-radius:16px}h2{margin-top:0}input,button{width:100%;padding:14px;font:inherit;border-radius:8px;box-sizing:border-box;border:1px solid #b5c4d5}button{margin-top:12px;color:white;border:none;background:#2157a5;cursor:pointer}#message{color:#98431a;font-size:14px}</style><form id="signIn"><h2>상벌점 단체입력</h2><p>배포 비밀번호를 입력하세요.</p><input type="password" id="pass" required autocomplete="off" aria-label="배포 비밀번호" autofocus><button>열기</button><div id="message" role="alert"></div></form><script>'+cipher+'\n'+portable.toString()+'\n'+createFile.toString()+'\n'+unlockApp.toString()+'\nunlockApp('+JSON.stringify(pack)+')<\/script></html>';
}
async function get(url,binary=false){
 const res=await fetch(url,{cache:'no-store'});if(!res.ok)throw Error('배포 파일 준비 실패 · '+res.status);
 return binary?new Uint8Array(await res.arrayBuffer()):res.text()
}
bindDeploy(async(pw,seed,shortcuts)=>{
  const {b64}=portable();
  const paths=['merit-aes-LICENSE.txt','merit-pdf/LICENSE.txt','ocr/LICENSE-core.txt','ocr/LICENSE-mnist-package.txt','ocr/LICENSE-tesseract.md','ocr/LICENSE-worker-bundle.txt','ocr/LICENSE-tesseract-bundle.txt','sheetjs-0.18.5/xlsx.full.min.js','ocr/tesseract.min.js','ocr/handwriting-digits.js','ocr/worker.min.js','ocr/tesseract-core-lstm.wasm.js','ocr/eng.traineddata.gz','merit-pdf/pdf.min.mjs','merit-pdf/pdf.worker.min.mjs','merit-ocr.js'];
  const libs={};
  const [html,cipher,formBytes]=await Promise.all([get(location.href),get(new URL('merit-aes.js',assetBase)),get(new URL('merit-daily.hwpx',assetBase),true),...paths.map(async path=>{
   const binary=path.endsWith('.gz'),value=await get(new URL(path,assetBase),binary);libs[path.split('/').pop()]=binary?b64(value):value
  })]);
  if(!html.includes('merit-distribute.js?v=8')||!html.includes('<!--release-start-->')||!html.includes('id="ocrPanel"'))throw Error('최신 화면으로 새로고침하세요.');
  libs['merit-ocr.js']=libs['merit-ocr.js'].replaceAll('localStorage.getItem','fileMode.store.getItem')
   .replaceAll("new URL('../assets/ocr/',location.href).href","'https://offline.invalid/'")
   .replaceAll("base+'worker.min.js'","fileMode.urls['worker.min.js']")
   .replaceAll("base+'tesseract-core-lstm.wasm.js'","fileMode.urls['worker.min.js']")
   .replace("import('./merit-pdf/pdf.min.mjs')","import(fileMode.urls['pdf.min.mjs'])")
   .replace("new URL('../assets/merit-pdf/pdf.worker.min.mjs',location.href).href","fileMode.urls['pdf.worker.min.mjs']");
  const checkUI='<button type="button" id="lockFile" title="10분 미사용 시 같은 브라우저에서 이 배포본의 모든 창이 잠깁니다.">잠금</button>';
  if(!html.includes('href="../assets/merit-daily.hwpx"')||formBytes[0]!==80||formBytes[1]!==75)throw Error('신규 일지를 불러오지 못했습니다. 새로고침 후 다시 시도하세요.');
  const template=html.replace('../assets/merit-daily.hwpx','data:application/octet-stream;base64,'+b64(formBytes)).replace('학생 명단, 상벌점 항목, 입력 내역을 한 파일로 저장합니다.','전체·직전·일일 백업은 배포 비밀번호로 암호화됩니다. 엑셀 파일은 암호화되지 않습니다.').replace(/<script src="\.\.\/assets\/entry-lock[\s\S]*?<title>/,'<title>')
   .replace(/<!--release-start-->[\s\S]*?<!--release-end-->/,()=>checkUI+html.slice(html.indexOf('<button id="deployOpen"'),html.indexOf('<!--release-end-->')).replace('HTML 배포','HTML 재배포'))
   .replace(/<script src="\.\.\/assets\/merit-distribute[^>]*><\/script>/,'')
   .replace(/<script src="\.\.\/assets\/xlsx-loader[^>]*><\/script>/,'<script src="__LIB_xlsx.full.min.js__"></script><script>window.mathkoniLoadXlsx=async()=>window.XLSX</script>')
   .replace(/src="\.\.\/assets\/(?:ocr\/)?([\w.-]+)(?:\?[^"]*)?"/g,'src="__LIB_$1__"')
   .replaceAll('localStorage.getItem','fileMode.store.getItem').replaceAll('localStorage.setItem','fileMode.store.setItem')
   .replace('e.key===KEY','e.key===fileMode.prefix+KEY')
   .replace("script-src 'self'","script-src 'self' blob:").replace("connect-src 'self'","connect-src blob:")
   .replace('</body>','<script>('+protect.toString()+')();('+bindDeploy.toString()+')(fileMode.deploy)</script></body>');
  libs['cipher.txt']=cipher;
  return createFile(pw,seed,shortcuts,template,libs);
});
})();
