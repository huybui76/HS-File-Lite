'use strict';
const call=(op,a={})=>native('real',{op,a});
let endpoint=null, polling=false, replacing=false, scanningAll=false, show=null, allDecks=false;
let autoQueue=[], autoTimer, batchTotal=0, finished=0, checkingProgress=false, lastScan='', speeds={}, nextProbe=0;
const waiting=f=>f.stage==='waiting';
const working=f=>['queued','encoding'].includes(f.stage);
const busy=()=>jobs.length>0||!!countdown||replacing||files.some(waiting);
const keyOf=s=>[s.composition,s.deckId,s.id].join('|');
const base=p=>p?.split('/').pop()||'';
const lc=s=>'L'+s.layer+' C'+s.column;
const fmt=v=>({H264:'H.264',H265:'H.265',HEVC:'HEVC',PRORES:'ProRes',MJPEG:'JPEG',PCM_S16LE:'PCM',PCM_S24LE:'PCM',PCM_S32LE:'PCM',PCM_F32LE:'PCM'})[v]||v||'—';
const normalize=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d').replace(/[^a-z0-9]/g,'');
const categories=['Tất cả','Cần đổi','Đang xử lý','Chờ thay','Đã DXV3','Bỏ qua','Bị chặn','Lỗi'];
const stateNames={Connected:'Đang phát','Connected & previewing':'Đang phát',Previewing:'Xem trước',Disconnected:'Đã dừng'};
function persist(){
 try{
  const data={files:files.map(({cancelled,token,started,changing,...f})=>f),journal:journal.slice(0,300),speeds};
  localStorage.setItem('hs-library-4',JSON.stringify(data))
 }catch{log('Không lưu được lịch sử. Kiểm tra dung lượng máy.')}
}
function note(text,toast=false){
 log(text,toast);
 if($('event'))$('event').textContent=journal[0];
 persist()
}
function activeSlots(f){
 const scope=$('scope').value;
 if(scope==='history')return [];
 if(scope==='files')return f.slots.filter(s=>!s.online);
 return f.slots.filter(s=>s.online&&(scope==='all'||String(s.deckId)===scope))
}
const onscreen=f=>$('scope').value==='history'?!!f.out||!!f.archived:activeSlots(f).length>0;
const liveRefs=f=>activeSlots(f).filter(s=>s.online&&!s.done);
const soundConflict=s=>s.separate||s.audioPath&&s.audioPath!==s.path;
const dropsAudio=f=>!!(f.out?f.profile?.audio===false:!cfg.audio)&&liveRefs(f).some(s=>s.audioPath===f.path);
const blocked=f=>liveRefs(f).some(soundConflict)||dropsAudio(f);
const converted=f=>f.video==='DXV3'||(!!f.out&&activeSlots(f).every(s=>!s.online||s.done));
const sourceAlpha=f=>{
 if(activeSlots(f).some(s=>!s.done&&s.arenaAlpha===true))return true;
 const v=activeSlots(f).find(s=>!s.done)?.format||'';
 return /no alpha/i.test(v)?false:/with alpha/i.test(v)?true:f.alpha
};
function category(f){
 if(working(f)||f.changing)return 2;
 if(f.missing||f.stage==='failed'||f.review)return 7;
 if(f.audioOnly||!enabled(f)&&!f.out)return 5;
 if(f.hdr||blocked(f))return 6;
 if(waiting(f)||f.out&&!converted(f))return 3;
 if(converted(f))return 4;
 return 1
}
function canEncode(f){
 return !f.loading&&!f.missing&&!f.audioOnly&&!f.hdr&&enabled(f)&&!working(f)&&!f.changing&&!waiting(f)&&!f.out&&f.video!=='DXV3'&&$('scope').value!=='history'
}
const canReplace=f=>!!(f.out&&liveRefs(f).length&&!blocked(f)&&!working(f)&&!waiting(f)&&!f.changing&&!f.review);
const actionable=f=>(canEncode(f)&&!blocked(f))||canReplace(f);
function matches(f,q){
 if(/^l[0-9]+c[0-9]+$/.test(q))return activeSlots(f).some(s=>normalize(lc(s))===q);
 return !q||normalize([f.name,f.out,f.path,fmt(f.video),f.video,f.audio,f.res,...activeSlots(f).flatMap(s=>[s.deck,s.layerName,s.clipName,s.audioPath,lc(s),'Layer '+s.layer+' Cột '+s.column])].join(' ')).includes(q)
}
function listView(){
 const all=files.filter(onscreen),count=categories.map(()=>0),q=normalize($('search').value);
 const filter=$('playFilter').value;
 for(const f of all){count[0]++;count[category(f)]++}
 const visible=all.filter(f=>(!tab||category(f)===tab)&&matches(f,q)&&(!filter||activeSlots(f).some(s=>s.online&&playState(s)===filter)));
 const orderKey=f=>{const s=activeSlots(f)[0];return (show?.decks?.findIndex(d=>d.id===s?.deckId)||0)*1e9+(s?.layer||0)*1e5+(s?.column||0)};
 visible.sort((a,b)=>order?order*a.name.localeCompare(b.name,'vi',{numeric:true}):orderKey(a)-orderKey(b));
 return {all,count,visible}
}
function playState(s){
 if(!connected||s.deckId!==show?.deckId)return 'unknown';
 if(!s.live)return 'off';
 return s.state?.startsWith('Connected')?'on':'unknown'
}
function badge(f){
 if(f.changing)return ['blue','Đang thay'];
 if(working(f))return ['blue',f.cancelled?'Đang huỷ':f.stage==='queued'?'Trong hàng':(f.checking?'Kiểm tra ':'Đang đổi ')+f.percent+'%'];
 if(f.missing)return ['error','Thiếu nguồn'];
 if(f.review)return ['error','Cần kiểm tra'];
 if(f.stage==='failed')return ['error','Lỗi chuyển đổi'];
 if(f.audioOnly)return ['dim','Giữ âm thanh'];
 if(blocked(f))return ['warn',dropsAudio(f)?'Sẽ mất âm thanh':'Audio riêng'];
 if(f.hdr)return ['warn','Nguồn HDR'];
 if(waiting(f)){
 const refs=f.slots.filter(s=>s.target&&!s.done);
 return ['warn',!connected?'Chờ kết nối':refs.every(s=>s.deckId!==show?.deckId)?'Chờ mở deck':refs.some(s=>s.live)?'Chờ clip dừng':'Chờ thay']
 }
 if(f.out&&!converted(f))return ['warn','Đã xuất · chưa thay'];
 if(f.video==='DXV3')return ['ok','Đã là DXV3'];
 if(f.out)return [f.replaced?'ok':'blue',f.replaced?'Đã thay':'Đã xuất'];
 return !enabled(f)?['dim','Bỏ qua']:['warn',f.cancelled?'Đã huỷ':'Cần đổi']
}
function scopeOptions(wanted=$('scope').value){
 const el=$('scope');el.replaceChildren();
 if(show){
  el.add(new Option('Deck · '+show.deck,String(show.deckId)));
  if(allDecks){
   el.add(new Option('Tất cả deck','all'));
   for(const d of show.decks||[])if(d.id!==show.deckId)el.add(new Option('Deck · '+d.name,String(d.id)))
  }
 }
 el.add(new Option('File & bản .avc','files'));
 el.add(new Option('Lịch sử xuất','history'));
 if([...el.options].some(o=>o.value===wanted))el.value=wanted
}
function setMeta(f,m){
 Object.assign(f,m,{fps:+Number(m.fps||0).toFixed(3),length:String(m.seconds||0),missing:false});
 if(!f.out&&!working(f)&&!waiting(f)&&f.stage!=='failed')f.stage=m.video==='DXV3'?'ready':'idle'
}
async function stamps(paths){
 if(!paths.length)return {};
 return call('stamps',{paths:[...new Set(paths)]})
}
async function reconcileLibrary(rows,refresh=false,local=false,full=false){
 const seen=new Set(rows.map(s=>s.path));
 const outputs=files.filter(f=>f.out&&(seen.has(f.path)||seen.has(f.out)));
 const signatures=await stamps(outputs.flatMap(f=>[f.path,f.out]));
 const pendingTargets=new Map(),byPath=new Map(files.map(f=>[f.path,f]));
 if(!local)for(const f of files){
  f.slots=f.slots.filter(s=>{
   if(!s.online)return true;
   if(s.target&&!s.done)pendingTargets.set(keyOf(s),{s,f});
   return !full&&allDecks&&s.composition===show.composition&&s.deckId!==show.deckId&&show.decks.some(d=>d.id===s.deckId)
  })
 }
 const owners=new Map();
 for(const f of outputs){
  if(f.verified&&f.stamp&&signatures[f.out]===f.verified&&signatures[f.path]===f.stamp){owners.set(f.out,f);continue}
  if(working(f)||f.changing)continue;
  f.out=null;f.verified=null;f.replaced=false;f.review=false;f.stage='idle';f.profile=null;f.stamp=null;
  f.error='Nguồn hoặc bản xuất đã thay đổi. Cần kiểm tra lại.';log(f.name+' · '+f.error,false)
 }
 const fresh=[],probe=new Set();
 for(const row of rows){
  const s={...row},owner=owners.get(s.path);
  let f=owner||byPath.get(s.path);
  if(!f){
   f={id:files.length,name:base(s.path),path:s.path,slots:[],stage:'idle',percent:0,res:'0×0',fps:0,loading:true};
   files.push(f);byPath.set(s.path,f);fresh.push(f)
  }
  if(owner){s.done=true;f.replaced=true}
  const old=pendingTargets.get(keyOf(s));
  if(old?.f===f&&!s.done&&old.s.layer===s.layer&&old.s.column===s.column&&old.s.path===s.path){
   s.target=old.s.target;s.token=old.s.token
  }
  if(!f.slots.some(t=>t.online===s.online&&keyOf(t)===keyOf(s)&&t.path===s.path))f.slots.push(s);
  if(!working(f)&&!waiting(f)&&!f.changing&&(!f.stamp||f.missing||refresh||!f.video))probe.add(f);
  f.archived=false
 }
 if(!local)for(const f of files){
  if(!f.slots.length)f.archived=true;
  if(waiting(f)&&!f.changing&&!f.slots.some(s=>s.target&&!s.done)){
   f.stage='ready';
   if(!f.slots.some(s=>s.done)){f.error='Đã ngừng chờ do ô hoặc deck thay đổi.';log(f.name+' · '+f.error,false)}
  }
 }
 const queue=[...probe];let done=0;
 async function worker(){
  while(queue.length){
   const f=queue.shift();
   try{
    const m=await call('info',{path:f.path});
    setMeta(f,m);
    if(!f.out&&!f.review&&f.stage!=='failed')f.error=''
   }catch(e){Object.assign(f,{missing:true,video:'—',audio:'—',res:'0×0',fps:0,seconds:0,size:0,error:String(e)})}
   f.loading=false;
   if(++done%16===0&&scanning){nextProbe=done;render()}
  }
 }
 await Promise.all([worker(),worker(),worker()]);
 for(const f of files)if(!onscreen(f)||!actionable(f))chosen.delete(f.id);
 persist();return fresh
}
function envelope(result){
 if(!Array.isArray(result))return result;
 const s=result[0]||{};return {rows:result,deck:s.deck||'Hiện tại',deckId:s.deckId||0,composition:s.composition||'',decks:[{id:s.deckId||0,name:s.deck}]}
}
async function poll(force=false,full=false){
 if(polling||replacing||scanning||(!force&&$('dialog').open))return;
 polling=true;scanning=force||!show;scanningAll=full;nextProbe=0;
 if(scanning)render();
 try{
 let result,lastError;
 const hosts=full?[endpoint.host]:[...new Set([endpoint?.host,cfg.host,...await call('hosts')].filter(Boolean))];
 for(const host of hosts){
  try{const e={host,port:cfg.port};result=envelope(await call('scan',{...e,all:full}));endpoint=e;break}catch(e){lastError=e}
 }
 if(!result){
  if(full){note(String(lastError),true);return}
  if(connected)note('Mất kết nối Arena. Tạm giữ các ô chờ thay.');
  connected=false;lastScan='';if(force)note('Không kết nối được Arena · '+cfg.port,true);return
 }
 const was=show,changed=was&&was.composition!==result.composition;
 const deckChanged=was&&was.deckId!==result.deckId;
 if(changed||deckChanged){chosen.clear();tab=0;if(countdown)cancelCountdown();if(cfg.auto){cfg.auto=false;sync();note('Tắt tự động vì show hoặc deck đã đổi.')}}
 if(changed||force&&!full&&!files.some(waiting))allDecks=false;
 if(full)allDecks=true;
 const first=!was;connected=true;show=result;
 const fingerprint=JSON.stringify(result.rows)+result.composition+result.deckId;
 if(force||fingerprint!==lastScan){
  const target=full?'all':first||changed||deckChanged||force?String(show.deckId):$('scope').value;
  scopeOptions(target);
  const fresh=await reconcileLibrary(result.rows,force,false,full||changed);
  lastScan=fingerprint;
  if(force||first)note('Đã quét '+result.rows.length+' ô · '+show.composition+' · '+(full?'tất cả deck':show.deck));
  if(!full&&!first&&cfg.auto&&cfg.follow)autoBatch(fresh.filter(onscreen))
 }
 }catch(e){lastScan='';note(String(e),true)}
 finally{polling=false;scanning=false;scanningAll=false;render();drainReplacements()}
}
async function addReal(avc,paths){
 if(scanning||polling||busy())return;
 try{
 const rows=avc?await call('avc'):(paths||await call('files')).map(path=>({path,local:true,deck:'Trên máy'}));
 if(!rows.length)return;
 scanning=true;chosen.clear();$('scope').value='files';tab=0;$('search').value='';render();
 const fresh=await reconcileLibrary(rows,true,true);
 note('Đã đọc '+rows.length+' nguồn · '+fresh.length+' file mới. Chế độ chỉ xuất.',true)
 }catch(e){note(String(e),true)}finally{scanning=false;render()}
}
const unique=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
function arm(f,refs){
 f.token=unique();f.error='';f.review=false;f.cancelled=false;
 for(const s of f.slots){s.target=refs.includes(s)&&!s.done&&!soundConflict(s);if(s.target)s.token=f.token}
}
function queueReplace(f){
 if(!canReplace(f))return;
 arm(f,liveRefs(f));f.stage='waiting';chosen.delete(f.id);persist();render();drainReplacements()
}
async function drainReplacements(){
 if(replacing||polling||!connected||scanning||!endpoint)return;
 const pending=files.filter(waiting);
 if(!pending.length)return;
 replacing=true;
 try{
 for(const f of pending){
 for(const s of f.slots.filter(s=>s.target&&!s.done)){
 if(!waiting(f)||!s.target||s.composition!==show.composition||s.deckId!==show.deckId)continue;
 try{
 if(s.live){
  const current=await call('slot',{...endpoint,id:s.id});
  s.state=current.state;s.live=current.live;
  if(current.path!==f.path){s.live=true;lastScan='';continue}
  if(s.live||!s.target||!waiting(f))continue
 }
 f.changing=true;render();
 await call('replace',{...endpoint,slot:s,token:f.token,keepAudio:f.profile?.audio===true,path:f.path,stamp:f.stamp,out:f.out,verified:f.verified});
 s.done=true;s.target=false;f.replaced=true;f.error='';note(f.name+' · Đã thay '+lc(s));lastScan=''
 }catch(e){
 if(f.cancelled)continue;
 const msg=String(e);
 if(msg.startsWith('Không kết nối')||msg.startsWith('Chờ')){s.live=true;continue}
 f.review=true;f.error=msg;f.stage='ready';note(f.name+' · '+msg,true);break
 }finally{f.changing=false}
 }
 if(waiting(f)&&f.slots.every(s=>!s.target||s.done))f.stage='ready'
 }
 }finally{replacing=false;persist();render()}
}
function stopOne(f){
 if(f.changing)return;
 if(f.stage==='queued')batchTotal--;
 f.cancelled=true;for(const s of f.slots)s.target=false;
 if(f.stage==='encoding')call('cancel',{token:f.token}).catch(e=>note(String(e),true));
 else{jobs=jobs.filter(x=>x!==f);f.stage=f.out?'ready':'idle'}
 note(f.name+(f.out?' · Đã huỷ chờ thay, giữ bản xuất.':' · Đã yêu cầu huỷ.'));render()
}
function stopAll(){
 cfg.auto=false;sync();save();cancelCountdown();
 for(const f of files.filter(f=>working(f)||waiting(f)))stopOne(f);
 render()
}
function enqueue(list,onlyExport=false){
 const todo=list.filter(canEncode);
 if(!jobs.length){finished=0;batchTotal=0}
 for(const f of todo){
  arm(f,onlyExport?[]:liveRefs(f));f.stage='queued';f.profile={...cfg};f.percent=0;f.checking=false;
  jobs.push(f);batchTotal++;chosen.delete(f.id)
 }
 for(const f of list)if(!onlyExport&&canReplace(f))queueReplace(f);
 persist();render();pump()
}
function pump(){
 const cap=cfg.mode===0?1:cfg.parallel;
 let active=jobs.filter(f=>f.stage==='encoding').length;
 for(const f of jobs)if(f.stage==='queued'&&active<cap){active++;runFile(f)}
}
async function runFile(f){
 const options=f.profile;
 f.stage='encoding';f.started=Date.now();render();
 const [w,h]=size(f).split('×').map(Number);
 try{
 const targets=f.slots.filter(s=>s.target);
 const core=targets.find(s=>s.coreAudio&&s.audioPath===f.path);
 const convert=dir=>call('convert',{...options,arenaAlpha:targets.some(s=>s.arenaAlpha===true),coreAudio:!!core,audioMs:core?.audioMs,token:f.token,w,h,dir,path:f.path,stamp:f.stamp});
 const dir=f.dir||(options.custom?options.path:null);
 let result;
 try{result=await convert(dir)}
 catch(e){
  if(f.cancelled||!options.fallback||options.fallback===dir||!/^Thư mục đích|^Không đủ dung lượng/.test(String(e)))throw e;
  note(f.name+' · Chuyển sang thư mục dự phòng '+options.fallback,true);
  result=await convert(options.fallback)
 }
 const elapsed=(Date.now()-f.started)/1000;
 if(elapsed>0&&result.n>0){const key=speedKey(f);speeds[key]=elapsed/Math.max(1,seconds(f))}
 Object.assign(f,{out:result.out,verified:result.verified,n:result.n,outputAlpha:result.alpha,outputRes:w+'×'+h,outRate:outputRate(f),elapsed});
 f.stage=!f.cancelled&&f.slots.some(s=>s.target)?'waiting':'ready';
 note(f.name+' · Đã kiểm tra '+result.n+' khung trong '+duration(elapsed)+' · '+result.out)
 }catch(e){f.stage=f.cancelled?'idle':'failed';f.error=String(e);f.profile=null;note(f.name+' · '+e)}
 finally{jobs=jobs.filter(x=>x!==f);finished++;persist();render();pump();drainReplacements()}
}
function speedKey(f){return [f.video,cfg.mode,alphaOut(f),Math.round(Math.log2(Math.max(1,parseInt(f.res))))].join('/')}
function estimate(list){
 const lanes=Array(cfg.mode===0?1:cfg.parallel).fill(0);
 for(const f of list){
 const lane=lanes.indexOf(Math.min(...lanes)),progress=f.checking?.90+.1*f.percent/100:.9*f.percent/100;
 const elapsed=f.started?(Date.now()-f.started)/1000:0;
 const full=working(f)&&progress>.04&&elapsed?elapsed/progress:seconds(f)*(speeds[speedKey(f)]||1);
 lanes[lane]+=Math.max(0,full*(working(f)?1-progress:1))
 }
 return Math.max(...lanes)
}
async function meter(){
 if(!jobs.length||checkingProgress)return;
 checkingProgress=true;
 try{
 const all=await call('progress');
 for(const f of jobs){
 const s=all[f.path];if(!s)continue;
 f.checking=s.checking;f.percent=Math.min(99,Math.floor(100*s.n/Math.max(1,f.frames||f.seconds*f.fps)))
 }
 render()
 }catch(e){log(String(e),false)}finally{checkingProgress=false}
}
function cancelCountdown(){
 clearInterval(autoTimer);countdown=0;autoQueue=[];render()
}
function runCountdown(){
 const list=autoQueue;cancelCountdown();enqueue(list.filter(f=>onscreen(f)&&canEncode(f)&&!blocked(f)))
}
function autoBatch(list){
 if(countdown){autoQueue=[...new Set([...autoQueue,...list.filter(f=>canEncode(f)&&!blocked(f))])];return}
 autoQueue=list.filter(f=>canEncode(f)&&!blocked(f)&&f.stage!=='failed');
 if(!autoQueue.length)return;
 countdown=cfg.delay;render();
 autoTimer=setInterval(()=>{if(--countdown<=0)runCountdown();else render()},1000)
}
function setupScreen(){
 const logo=document.querySelector('.brand').outerHTML;
 document.body.classList.add('v4');
 document.body.innerHTML=`
 <header data-tauri-drag-region>${logo}<small class="version">0.7.0</small><div class="space" data-tauri-drag-region></div>
 <button id="demo">＋ Thêm file</button><button id="avc">${icon('folder')} Mở .avc</button><button id="bench">${icon('clock')} Đo file thật</button>
 <button id="connect"></button><button id="settings" class="icon" aria-label="Cài đặt" title="Cài đặt">${icon('settings')}</button></header>
 <main><div class="overview">
 <div class="headline"><div class="lead"><h1 id="count"></h1><div id="subtitle"></div></div>
 <div class="tools"><label class="pick"><select id="scope" aria-label="Phạm vi"></select><i>${icon('down')}</i></label>
 <div class="split"><button id="scan"></button><button id="more" title="Thêm cách quét" aria-label="Thêm cách quét">${icon('down')}</button>
 <div id="menu" hidden><button id="current">Quét deck đang mở</button><button id="every">Quét tất cả deck<small>Chuyển từng deck rồi quay lại</small></button></div></div>
 <button id="stop" class="danger">Dừng tất cả</button><button class="primary" id="go"></button></div></div>
 <div id="bar"></div><div id="legend"></div></div>
 <div id="countdownBar" hidden><span id="remaining"></span><div class="space"></div><button id="now">Chạy ngay</button><button id="skip">Huỷ đếm ngược</button></div>
 <div class="toolbar4"><nav id="tabs"></nav><select id="playFilter" aria-label="Trạng thái phát"><option value="">Phát / dừng</option><option value="on">Đang phát</option><option value="off">Đã dừng</option><option value="unknown">Chưa rõ</option></select>
 <label class="search">${icon('search')}<input type="search" id="search" placeholder="Tìm file, clip, L4 C15…" aria-label="Tìm kiếm"></label></div>
 <div class="grid"><table aria-label="Danh sách file"><colgroup><col style="width:34px"><col style="width:9%"><col><col style="width:7%"><col style="width:15%"><col style="width:12%"><col style="width:17%"><col style="width:145px"></colgroup>
 <thead><tr><th><input id="all" type="checkbox" aria-label="Chọn các dòng đang hiện"></th><th>Vị trí</th><th><button id="sort">File ${icon('sort')}</button></th><th>Đuôi</th><th>Hình</th><th>Âm thanh</th><th>Trạng thái</th><th></th></tr></thead>
 <tbody id="rows"></tbody></table><div id="empty" hidden></div></div>
 <div class="bottom"><label class="pick mode"><i id="modeicon"></i><select id="mode" aria-label="Tốc độ chuyển đổi"><option>Chậm</option><option>Trung bình</option><option>Nhanh nhất</option></select><i>${icon('down')}</i></label>
 <label class="auto"><input id="auto" type="checkbox" role="switch">Tự động</label>
 <div class="space"></div><span id="totals"></span><button id="clearSelection">Bỏ chọn</button><button id="batch">Kích thước</button><div id="eta"></div></div>
 </main><footer><button id="journal">${icon('log')} Nhật ký</button><span id="event"></span><div id="summary"></div></footer>
 <aside id="panel" hidden aria-label="Chi tiết file"></aside><dialog id="dialog" aria-labelledby="heading"></dialog><div id="toast" role="status" hidden></div>`;
}
function rowButton(a,label,title=label,css=''){return '<button data-act="'+a+'" class="'+css+'" title="'+esc(title)+'">'+label+'</button>'}
function rowHtml(f){
 const refs=activeSlots(f),first=refs[0],on=refs.some(s=>playState(s)==='on');
 const [cls,statusText]=badge(f),st=category(f);
 const out=f.out&&converted(f),alpha=out?(f.outputAlpha??alphaOut(f)):sourceAlpha(f);
 const ext=f.name.includes('.')?f.name.split('.').pop().toLowerCase():'—';
 const path=f.path.slice(0,f.path.lastIndexOf('/'));
 const title=refs.map(s=>s.local?'Trên máy':[s.deck,lc(s),s.clipName].join(' · ')).join('\n');
 const location=first&&!first.local?lc(first):first?'File':'Đã lưu';
 const audio=out?(soundOut(f)?'PCM':'—'):fmt(f.audio);
 const extra=refs.find(soundConflict)?.audioPath;
 const message=extra?base(extra):f.review||f.stage==='failed'||f.missing?f.error:f.hdr?'Cần xử lý HDR':on?'Đang phát':f.out&&!out?liveRefs(f).length+' ô chưa thay':f.replaced?refs.filter(s=>s.done).length+' ô đã thay':'';
 let acts='';
 if(working(f)||waiting(f))acts=f.changing?'':rowButton('cancel','Huỷ','Huỷ riêng file này','warn');
 else if(canEncode(f)&&!countdown&&!scanning)acts=rowButton('one',blocked(f)?'Xuất':f.stage==='failed'?'Thử lại':'Đổi',blocked(f)?'Chỉ xuất, không thay':'Đổi riêng file này','accent');
 else if(canReplace(f)&&!scanning)acts=rowButton('replace','Thay','Thay bằng DXV3 đã kiểm tra khi clip dừng','accent');
 else if(f.review||blocked(f)||f.missing)acts=rowButton('detail','Xem','Xem lý do');
 if(!f.missing)acts+=rowButton('reveal','Mở',f.out?'Hiện bản DXV3 trong Finder':'Hiện nguồn trong Finder');
 return `<tr data-id="${f.id}" tabindex="0" class="${chosen.has(f.id)?'picked':''}">
 <td><input type="checkbox" aria-label="Chọn ${esc(f.name)}" ${chosen.has(f.id)?'checked':''} ${!actionable(f)||countdown?'disabled':''}></td>
 <td title="${esc(title)}"><span class="locator ${on?'liveLoc':''}">${esc(location)}</span>${refs.length>1?'<small>+'+(refs.length-1)+' ô</small>':''}</td>
 <td title="${esc(f.path+'\n'+title+(f.out?'\n→ '+f.out:''))}"><strong>${esc(f.name)}</strong><small class="${f.out?'output':''}">${f.out?'→ '+esc(base(f.out)):'…'+esc(path.slice(-32))+' · '+((f.size||0)/1048576).toFixed(1)+' MB'}</small></td>
 <td><span class="ext4 ${f.audioOnly?'audioExt':ext==='mov'?'movExt':''}">.${esc(ext)}</span></td>
 <td><strong class="${f.video==='DXV3'?'blue':f.video==='H264'?'warn':''}">${esc(f.loading?'Đang đọc…':f.audioOnly?'Không có hình':fmt(f.video))}${f.out?' → DXV3':''}</strong><small>${f.missing||f.audioOnly||f.loading?'':esc(f.res)+(size(f)!==f.res?' → '+size(f):' · '+(f.fps||0)+' fps')+(alpha===true?' · α':alpha==null?' · α?':'')}</small></td>
 <td title="${esc(extra||f.audio)}">${extra?'Audio riêng':esc(audio)}<small>${extra?esc(base(extra)):audio!=='—'&&f.rate?(out?'16-bit ':f.bits?f.bits+'-bit ':'')+(out?outputRate(f):f.rate)+' kHz '+(f.channels===2?'stereo':f.channels===1?'mono':f.channels+' kênh'):''}</small></td>
 <td title="${esc(message||statusText)}"><span class="status4 ${cls}">${statusText}</span>${f.stage==='encoding'?'<progress max="100" value="'+f.percent+'"></progress>':'<small>'+esc(message)+'</small>'}</td>
 <td><div class="rowActions">${acts}</div></td></tr>`
}
function scopeLabel(){return $('scope').selectedOptions[0]?.textContent||''}
function filteredPick(visible){return visible.filter(f=>actionable(f)&&(!chosen.size||chosen.has(f.id)))}
function drawLibrary(){
 const {all,count,visible}=listView(),pick=filteredPick(visible),checked=visible.filter(f=>chosen.has(f.id));
 const resizeList=pick.filter(canEncode),history=$('scope').value==='history';
 const product=show?.product;
 const version=product?[product.major,product.minor,product.micro].join('.'):'';
 $('connect').innerHTML='<span class="dot" style="background:var(--'+(connected?'green':'amber')+')"></span>'+(connected?esc((product?.name||'Arena')+' '+version+' · '+endpoint.host+':'+endpoint.port):'Chưa kết nối');
 $('connect').title='Thử lại kết nối với Resolume';
 const nIssues=count[1]+count[3]+count[6]+count[7],exported=all.filter(f=>f.out&&category(f)===4&&!activeSlots(f).some(s=>s.online)).length;
 const active=jobs.find(f=>f.stage==='encoding');
 $('count').textContent=scanningAll?'Đang quét các deck…':scanning?'Đang đọc thư viện'+(nextProbe?' · '+nextProbe+' file':'…'):active?'Đang đổi sang DXV3 · '+finished+'/'+batchTotal+' file':history?'Lịch sử xuất và nguồn cũ':!all.length?'Thư viện clip':nIssues?nIssues+' file cần xử lý trong '+all.length+' file':count[2]?'Đang kiểm tra trong Arena':count[4]+' file DXV3 · '+count[5]+' bỏ qua';
 const context=$('scope').value==='files'?'Chỉ xuất file':history?'Đã tách khỏi danh sách hiện tại':(show?.composition||'')+'  ·  '+scopeLabel()+'  ·  '+(show?.decks?.length||0)+' deck';
 $('subtitle').textContent=active?active.name+' · '+badge(active)[1]:context+(history?'':'  ·  '+count[1]+' cần đổi  /  '+count[3]+' chờ thay  /  '+count[6]+' bị chặn'+(count[7]?'  /  '+count[7]+' lỗi':''));
 const totals=new Map();
 for(const f of all){const key=f.missing?'Thiếu file':f.audioOnly?'Âm thanh':converted(f)?'DXV3':fmt(f.video||'Đang đọc');totals.set(key,(totals.get(key)||0)+1)}
 const palette=['#82b4ec','#efbb62','#8a9fba','#6cdbc8','#ec8d91','#b6a9f1','#64c9ec'];
 const groups=[...totals].sort((x,y)=>y[1]-x[1]).map(([k,n],i)=>[k,n,({'DXV3':palette[0],'H.264':palette[1],'Âm thanh':palette[2],'Thiếu file':palette[4]})[k]||palette[3+i%4]]);
 $('bar').innerHTML=groups.map(([k,n,c])=>'<i title="'+esc(k)+' · '+n+'" style="flex:'+n+';background:'+c+'"></i>').join('');
 $('legend').innerHTML=groups.map(([k,n,c])=>'<span><i style="background:'+c+'"></i>'+esc(k)+' <b>'+n+'</b></span>').join('');
 $('bar').hidden=$('legend').hidden=!all.length;
 $('tabs').innerHTML=categories.map((k,i)=>'<button data-tab="'+i+'" class="'+(i===tab?'active':'')+'" aria-pressed="'+(i===tab)+'">'+k+' <b>'+count[i]+'</b></button>').join('');
 const rows=visible.map(rowHtml).join('');
 if($('rows')._last!==rows){$('rows').innerHTML=rows;$('rows')._last=rows}
 $('empty').hidden=!!visible.length;
 $('empty').textContent=scanning?'Đang đọc file…':all.length?'Không có file khớp với bộ lọc.':!connected?'Kết nối Arena qua Preferences → Webserver hoặc chọn Thêm file, Mở .avc.':'Chưa có file trong phạm vi này.';
 const eligibleRows=visible.filter(actionable);
 $('all').checked=!!eligibleRows.length&&eligibleRows.every(f=>chosen.has(f.id));
 $('all').indeterminate=!!checked.length&&!$('all').checked;
 $('all').disabled=!eligibleRows.length||!!countdown;
 $('go').disabled=!countdown&&(!pick.length||scanning||history);
 const label=pick.every(canReplace)&&pick.length?'Thay':pick.some(canReplace)?'Đổi và thay':'Đổi';
 $('go').textContent=countdown?'Huỷ đếm ngược':label+(chosen.size?' đã chọn':tab||$('search').value||$('playFilter').value?' đang hiện':' tất cả')+(label==='Đổi'?' sang DXV3':'')+' ('+pick.length+')';
 $('stop').hidden=!jobs.length&&!files.some(waiting);
 $('stop').disabled=replacing&&jobs.length===0&&files.some(f=>f.changing);
 for(const id of ['mode','settings','avc','demo','scan','connect','more','bench','auto'])$(id).disabled=scanning||busy();
 $('more').disabled ||= !connected;
 $('scan').disabled = $('connect').disabled = scanning||replacing||!!countdown||jobs.length>0;
 $('scope').disabled=scanning||!!countdown;
 $('auto').disabled=history||scanning||busy()&&!cfg.auto;
 $('scan').innerHTML=icon('scan')+(scanning?'Đang quét':'Quét lại');
 $('every').disabled=!connected||!!show?.playing;
 $('every').title=show?.playing?'Dừng phát và xem trước trước khi quét toàn bộ':'';
 $('modeicon').innerHTML=icon(['shield','balance','fast'][cfg.mode]);
 $('totals').textContent=chosen.size?chosen.size+' đã chọn'+(chosen.size>checked.length?' · '+(chosen.size-checked.length)+' ẩn, không chạy':''):visible.length+' file đang hiện';
 $('clearSelection').hidden=!chosen.size;
 $('batch').disabled=!resizeList.length||scanning||!!countdown;
 $('batch').textContent='Kích thước'+(resizeList.length?' ('+resizeList.length+')':'');
 const time=estimate(jobs.length?jobs:resizeList);
 $('eta').hidden=!time;
 $('eta').innerHTML=time?'<b>'+ (active?'Còn khoảng ':'Ước tính ')+duration(time)+'</b><small>+30% · '+clock(time*1.3)+'</small>':'';
 $('eta').title='Theo mẫu đo và tốc độ xử lý khi có dữ liệu. Không gồm thời gian chờ Arena.';
 $('summary').textContent=history?all.length+' mục':all.reduce((sum,f)=>sum+activeSlots(f).length,0)+' ô · '+all.length+' file'+(exported?' · '+exported+' đã xuất':'');
 $('event').textContent=journal[0]||'Sẵn sàng';
 $('countdownBar').hidden=!countdown;
 $('remaining').textContent=autoQueue.length+' file · Tự động sau '+countdown+' giây';
 refreshPanel();
}
function infoPanel(f){
 const refs=activeSlots(f),list=refs.map(s=>'<div class="slot">'+(s.local?'Trên máy':esc(s.deck+' · '+lc(s)+' · '+(s.clipName||'')))+'<small>'+esc(s.done?'Đã thay':!s.online?'Chỉ xuất':playState(s)==='unknown'?'Chưa xác minh':stateNames[s.state]||'Đã dừng')+'</small>'+(s.separate?'<div class="warn path">Âm thanh riêng · '+esc(s.audioPath)+'</div>':'')+'</div>').join('');
 const info=[['Hình',esc(fmt(f.video))+(f.audioOnly?'':' · '+esc(f.res)+' · '+f.fps+' fps')],['Âm thanh',esc(f.audio||'—')+(f.rate?' · '+f.rate+' kHz':'')],['Thời lượng',duration(f.seconds||0)],['Alpha',sourceAlpha(f)==null?'Chưa rõ':sourceAlpha(f)?'Có':'Không'],['Màu',esc(f.color||'Thiếu metadata')],['Dung lượng',((f.size||0)/1048576).toFixed(1)+' MB']];
 if(f.dir)info.push(['Thư mục',esc(f.dir)]);
 if(f.out)info.push(['Đầu ra',esc(f.outputRes||f.res)+' · DXV3'+(f.outputAlpha?' Alpha':'')+(f.n?' · '+f.n+' khung':'')]);
 return '<h3>Thông số</h3>'+fields(info)+'<div class="path">'+esc(f.path)+'</div>'+(f.out?'<hr><div class="path blue">'+esc(f.out)+'</div>':'')+(f.error?'<p class="warn">'+esc(f.error)+'</p>':'')+(blocked(f)?'<p class="warn">Giữ nguyên clip để bảo vệ âm thanh. Bạn có thể xuất video mà không thay.</p>':'')+'<hr>'+list+'<div class="actions actions4">'+
 (canEncode(f)?rowButton('dir','Thư mục…'):'')+
 (!f.missing?rowButton('src','Mở nguồn'):'')+(f.out?rowButton('dest','Mở DXV3'):'')+
 (canReplace(f)?rowButton('replace','Chờ thay'):'')+
 (f.review&&f.out&&!busy()&&connected&&liveRefs(f).length?rowButton('recheck','Kiểm tra lại ô'):'')+
 (f.out&&!converted(f)&&!busy()&&!f.review?rowButton('redo','Xuất lại'):'')+
 ($('scope').value==='files'&&!busy()?rowButton('forget','Bỏ khỏi danh sách'):'')+'</div>';
}
async function panelAction(f,a){
 if(a==='src'||a==='dest')return reveal(a==='src'?f.path:f.out);
 if(a==='recheck'){
  const previous=liveRefs(f).map(keyOf);
  await poll(true);
  if(connected&&f.out&&liveRefs(f).some(s=>previous.includes(keyOf(s))&&s.path===f.path)){
   f.review=false;f.error='';note('Ô vẫn dùng nguồn cũ. Bấm Thay để thử lại.',true);render()
  }else if(f.slots.some(s=>s.done))note('Arena đang dùng bản DXV3. Kiểm tra thông số clip trước khi diễn.',true);
 }

 if(a==='replace')queueReplace(f);
 if(a==='dir'){const p=await native('pick_folder');if(p){f.dir=p;note(f.name+' · '+p,true)}}
 if(a==='redo'){f.outRate=null;f.out=null;f.review=false;f.replaced=false;f.profile=null;f.stage='idle';f.error='';persist();render()}
 if(a==='forget'){f.slots=f.slots.filter(s=>s.online);chosen.delete(f.id);persist();render()}
 render()
}
function reveal(path){return call('reveal',{path}).catch(e=>note(String(e),true))}
function confirmBatch(){
 if(countdown){cancelCountdown();return}
 const {visible}=listView(),pick=filteredPick(visible);
 if(!pick.length)return;
 const toEncode=pick.filter(canEncode),hidden=chosen.size-visible.filter(f=>chosen.has(f.id)).length;
 const refs=pick.flatMap(liveRefs);
 modal('Xác nhận xử lý','<p>'+toEncode.length+' file cần đổi · '+(pick.length-toEncode.length)+' bản xuất dùng lại · '+refs.length+' ô Arena.</p>'+
 (hidden?'<p class="warn">'+hidden+' file đang ẩn sẽ không chạy.</p>':'')+
 (refs.length?'<p>Chỉ tự thay ô đã dừng sau khi xác minh. Ô ở deck khác sẽ chờ bạn mở đúng deck. Không trigger trong lúc thay.</p>':'<p>Chỉ xuất file, không thay clip.</p>')+
 fields([['Thời gian dự kiến',duration(estimate(toEncode))],['Thư mục',esc(cfg.custom?cfg.path:'DXV3 cạnh nguồn')],['Alpha',['Tự động','Giữ alpha','Bỏ alpha'][cfg.alpha]],['Âm thanh',cfg.audio?'PCM · '+(cfg.rate==='source'?'Theo nguồn':cfg.rate+' kHz'):'Bỏ âm thanh']])+'<p class="note">Không ghi đè file gốc. Thời gian chưa gồm chờ clip dừng.</p>','Bắt đầu',()=>enqueue(pick))
}
function settingsReal(){
 configure();
 $('dialog').querySelector('.note').textContent='Bật Webserver và REST API trong Arena. Tự dò localhost và các địa chỉ LAN của máy này.';
 $('opt-live').parentElement.hidden=true;
 $('path').parentElement.nextElementSibling.insertAdjacentHTML('afterend','<h3>Thư mục dự phòng</h3><div class="pair"><input id="fallback" placeholder="Để trống để tắt" value="'+esc(cfg.fallback||'')+'"><button id="browseBackup">Chọn…</button></div><p class="note">Dùng khi không thể tạo file hoặc ổ đích thiếu chỗ.</p>');
 $('browseBackup').onclick=async()=>{const path=await native('pick_folder');if(path)$('fallback').value=path};
 $('dialog').querySelector('.warn').textContent='Chỉ tự thay ô đã xác nhận dừng trên deck đang mở. Mở .avc chỉ dùng để xuất file.';
 $('path').parentElement.nextElementSibling.textContent='Giữ file gốc. Không ghi đè file trùng tên.';
 $('opt-auto').parentElement.lastChild.textContent=' Tự đổi file mới từ Arena trong phiên này';
 $('opt-parallel').parentElement.firstChild.textContent='Số file song song (Chậm luôn dùng 1) ';
 $('reconnect').onclick=async()=>{
 const host=$('host').value.trim(),port=+$('opt-port').value,net=$('net');
 try{net.textContent='Đang thử…';const rows=await call('scan',{host,port});net.textContent='Đã kết nối · '+envelope(rows).rows.length+' ô'}catch(e){net.textContent=String(e)}
 };
 $('confirm').onclick=()=>{
 if(![...$('dialog').querySelectorAll('input')].every(i=>i.reportValidity()))return;
 if($('custom').checked&&!$('path').value.trim().startsWith('/')){$('bad').textContent='Chọn thư mục đích trên Mac.';return}
 const fallback=$('fallback').value.trim();
 if(fallback&&!fallback.startsWith('/')){$('bad').textContent='Chọn đường dẫn dự phòng trên Mac.';return}
 cfg.fallback=fallback;
 for(const key of ['port','parallel','delay'])cfg[key]=+$('opt-'+key).value;
 for(const key of ['auto','follow','images','audio'])cfg[key]=$('opt-'+key).checked;
 const radio=id=>Number($('dialog').querySelector('input[name="'+id+'"]:checked').value);
 Object.assign(cfg,{host:$('host').value.trim(),custom:$('custom').checked,path:$('path').value.trim(),rate:$('rate').value,mode:radio('mode'),alpha:radio('alpha'),live:false});
 endpoint=null;connected=false;lastScan='';$('dialog').close();sync();save();render();poll()
 }
}
function boot(){
 document.title='HS File Lite · 0.7.0';setupScreen();
 files=[];chosen.clear();connected=false;cfg.live=cfg.auto=false;
 try{
 const old=JSON.parse(localStorage.getItem('hs-library-4')||localStorage.getItem('hs-library-3'));
 if(old){
 journal.push(...old.journal);speeds=old.speeds||{};
 for(const f of old.files){
  f.slots=f.slots.filter(s=>!s.online);
  if(!f.slots.length&&!f.out)continue;
  f.archived=!f.slots.length;f.id=files.length;f.cancelled=false;
  if(f.error==='Có đường âm thanh riêng'){f.review=false;f.error=''}
  if(working(f)||waiting(f)){f.stage=f.out?'ready':'idle';f.error='Đã dừng ở phiên trước. Chọn tiếp tục khi sẵn sàng.'}
  files.push(f)
 }
 }
 }catch{}
 scopeOptions();sync();
 $('settings').onclick=settingsReal;$('bench').onclick=measureDialog;
 $('demo').onclick=()=>addReal(false);$('avc').onclick=()=>addReal(true);
 $('journal').onclick=showLog;
 $('scan').onclick=$('current').onclick=$('connect').onclick=()=>poll(true);
 $('more').onclick=e=>{e.stopPropagation();$('menu').hidden=!$('menu').hidden};
 document.addEventListener('click',()=>$('menu').hidden=true);
 $('every').onclick=()=>modal('Quét tất cả deck?','<p>Arena sẽ chuyển qua từng deck rồi trở về deck hiện tại. Chỉ dùng lúc chuẩn bị. HS File Lite không chạy tự động trong lần quét này.</p>','Quét tất cả',()=>poll(true,true));
 $('scope').onchange=()=>{chosen.clear();tab=0;$('search').value='';$('playFilter').value='';render()};
 $('tabs').onclick=e=>{const b=e.target.closest('[data-tab]');if(b){tab=+b.dataset.tab;render();document.querySelector('.grid').scrollTop=0}};
 $('search').oninput=$('playFilter').onchange=()=>{render();document.querySelector('.grid').scrollTop=0};
 $('all').onchange=e=>{for(const f of listView().visible.filter(actionable))e.target.checked?chosen.add(f.id):chosen.delete(f.id);render()};
 $('clearSelection').onclick=()=>{chosen.clear();render()};
 $('sort').onclick=()=>{order=order===0?1:order===1?-1:0;$('sort').innerHTML='File '+(order===0?icon('sort'):order===1?'↑':'↓');render()};
 $('rows').onclick=e=>{
 const tr=e.target.closest('tr');if(!tr)return;
 const f=files[+tr.dataset.id],a=e.target.closest('[data-act]')?.dataset.act;
 if(e.target.tagName==='INPUT'){e.target.checked?chosen.add(f.id):chosen.delete(f.id);render();return}
 if(a==='one')enqueue([f],blocked(f));
 else if(a==='cancel')stopOne(f);
 else if(a==='reveal')reveal(f.out||f.path);
 else if(a==='replace')queueReplace(f);
 else details(f)
 };
 $('rows').onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='TR')e.target.click()};
 $('mode').onchange=()=>{cfg.mode=$('mode').selectedIndex;save();render()};
 $('auto').onchange=()=>{
 if(!$('auto').checked){cfg.auto=false;save();cancelCountdown();note('Đã tắt tự động.');return}
 $('auto').checked=false;
 const targets=listView().visible.filter(f=>canEncode(f)&&!blocked(f));
 modal('Bật tự động?','<p>Đếm ngược '+delay+' giây cho '+targets.length+' file đang hiện. Clip mới trong deck sẽ được xử lý nếu bật theo dõi. Không thay ô có âm thanh riêng hoặc chưa xác minh được trạng thái.</p><p class="note">Tự tắt khi mở lại ứng dụng hoặc chuyển show.</p>','Bật tự động',()=>{cfg.auto=true;sync();save();autoBatch(targets)})
 };
 $('go').onclick=confirmBatch;$('stop').onclick=stopAll;
 $('now').onclick=runCountdown;$('skip').onclick=cancelCountdown;
 $('batch').onclick=()=>resize(filteredPick(listView().visible).filter(canEncode));
 render();
}
if(native)boot();
