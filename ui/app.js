'use strict';
// Cancel the webview menu, while letting HS File's own context handlers run.
window.addEventListener('contextmenu',event=>{
 event.preventDefault();
 const selector='input[type=range][data-reset-value]';
 const row=event.target.closest('.moveLine,.gradeRow,.clipField,.volumeControl,.customSize');
 const slider=event.target.closest(selector)||row?.querySelector(selector);
 if(!slider||slider.disabled)return;
 event.stopPropagation();
 slider.value=slider.dataset.resetValue;
 slider.dispatchEvent(new Event('input',{bubbles:true}));
 slider.dispatchEvent(new Event('change',{bubbles:true}));
},true);
window.addEventListener('keydown',event=>{
 if(event.key==='F5'||event.key==='BrowserRefresh'||
    ((event.metaKey||event.ctrlKey)&&!event.altKey&&(event.code==='KeyR'||event.key.toLowerCase()==='r'))){
  event.preventDefault();
  event.stopImmediatePropagation();
 }
},true);
const $ = id => document.getElementById(id);
if (window.__TAURI_INTERNALS__ && navigator.platform.includes('Mac')) document.body.classList.add('mac');
const paths = {
 settings:'M9 3l.7-1h4.6l.7 2 2.2.9 2-.7 2.5 3.9-1.5 1.7.2 2.6 1.6 1.7-2.2 4-2.2-.4-2.1 1.3-.5 2.5H9L8.4 19l-2.1-1.3-2.2.4-2.2-4 1.6-1.7.2-2.6-1.5-1.7 2.5-3.9 2 .7L9 4ZM15.6 12a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 1 1 7.2 0',
 down:'M6 9l6 6 6-6',sort:'M8 20V4L4 8M16 4v16l4-4',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
 scan:'M21 4v6h-6M3 20v-6h6M20 9a8.5 8.5 0 0 0-16-1M4 15a8.5 8.5 0 0 0 16 1',
 play:'M6 4v16l13-8Z',live:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M10 8.5l5.5 3.5-5.5 3.5Z',
 check:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7.5 12l3 3 6-6',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
 shield:'M12 2l9 3v6c0 5-5 9-9 11-4-2-9-6-9-11V5ZM8 12l3 3 5-6',
 balance:'M3 18a10 10 0 1 1 18 0ZM12 14l5-6',
 fast:'M13 2L4 14h7l-1 8 10-13h-8Z',
 close:'M6 6l12 12M6 18L18 6',stop:'M5 5h14v14H5Z',log:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
 folder:'M2 5a1 1 0 0 1 1-1h6l3 3h9l1 1v11H2Z',
 grid:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5M12 7.5v.1'
};
function icon(i) {
 return '<svg viewBox="0 0 24 24" fill="'+(['play','stop'].includes(i)?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+paths[i]+'"/></svg>';
}
document.querySelectorAll('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i));
const tiles = [[1176,132,363,185],[81,343,117,51],[81,407,117,52],[81,474,117,48],[81,536,117,47],[81,596,117,48],[81,654,117,47],[81,712,117,47],[81,772,117,46]];
function still(f,large=false){
 if(f.path)return '<div class="thumb ext">'+esc(f.name.split(".").pop().toUpperCase().slice(0,5))+'</div>';
 const [x,y,w,h]=tiles[f.image];
 return '<div class="'+(large?'preview':'thumb')+'"><img alt="" draggable="false" src="visuals.png" style="width:'+158600/w+'%;height:'+99200/h+'%;left:'+(-100*x/w)+'%;top:'+(-100*y/h)+'%">'+(large?'<span class="time">'+f.length+'</span>':'')+'</div>';
}
const samples=[
 ['Neon_Tunnel.mp4','H.264','AAC','1920×1080','60',false,'00:00:12','96,4 MB',0,2],
 ['Gold_Particles.mov','ProRes','PCM','3840×2160','30',true,'00:00:18','1,2 GB',1,3],
 ['Live_Cam_01.mxf','MPEG-2','PCM','1920×1080','25',false,'00:02:24','924 MB',2,1,'BT.709 · 1080i'],
 ['Silk_Wave.mov','DXV3','—','1920×1080','60',true,'00:00:20','498 MB',3],
 ['LED_Map.mp4','HEVC','AAC','10000×3000','59.94',false,'00:00:32','142 MB',4,1,'BT.2020'],
 ['Particles_Black.webm','VP9','Opus','1920×1080','60',true,'00:00:08','24,2 MB',5],
 ['Sunrise_Loop.mov','DXV3','PCM','3840×2160','30',false,'00:00:30','1,6 GB',6],
 ['Stage_Lights.mov','HAP','—','3840×1080','50',false,'00:00:24','642 MB',7,2],
 ['Ocean_Loop.mov','DXV3','—','1920×1080','30',false,'00:00:16','320 MB',8],
 ['Light_Mask.png','PNG','—','1920×1080','—',true,'Ảnh tĩnh','2,4 MB',5,1,'sRGB'],
 ['Pink_Flow.gif','GIF','—','1080×608','24',false,'00:00:05','8,4 MB',3,1,'sRGB'],
 ['Finale.mov','DXV3','PCM','3840×1080','60',false,'00:00:45','2,1 GB',7],
 ['Crowd_Bounce.avi','MPEG-4','MP3','720×576','25',false,'00:03:45','272 MB',2,1,'BT.601'],
 ['Sky_Backdrop.jpg','JPEG','—','3840×2160','—',false,'Ảnh tĩnh','4,2 MB',6,1,'sRGB'],
 ['Laser_Intro.mov','ProRes','PCM','3840×2160','50',true,'00:00:24','2,2 GB',4],
 ['Water_Caustics.mp4','HEVC','AAC','1920×1080','30',false,'00:00:30','84 MB',8]
];
function file(row,id,deck='Opening'){
 const [name,video,audio,res,fps,alpha,length,size,image,copies=1,color='BT.709']=row;
 const slots=Array.from({length:copies},(_,j)=>({deck,layer:j+1,column:id+1,live:id===0 && j===0,done:video==='DXV3'}));
 return {id,name,video,audio,res,fps,alpha,length,size,image,color,slots,rate:audio==='MP3'||id===4?'44,1':'48',stage:video==='DXV3'?'ready':'idle',percent:0};
}
const original=()=>samples.map((r,i)=>file(r,i,i<12?'Opening':i<14?'Live Set':'Encore'));
let files=original(), chosen=new Set([0,1,2,4,5,7]), selected=0, tab=0, order=0, connected=true;
let jobs=[], countdown=0, scanning=false, sampleRate='source', delay=5, nextFailure=false, timer, notifyTimer, scanTimer;
const journal=[];
const isActive=()=>!!(jobs.length||countdown);
const deck=()=>$('scope').value==='current'?'Opening':$('scope').value;
const slots=f=>f.slots.filter(s=>deck()==='all'||s.deck===deck());
const live=f=>slots(f).some(s=>s.live);
const pending=f=>slots(f).filter(s=>!s.done);
const eligible=f=>enabled(f)&&['idle','failed'].includes(f.stage);
const inScope=()=>files.filter(f=>slots(f).length);
const selectedFiles=()=>inScope().filter(f=>chosen.has(f.id)&&eligible(f));
const outputRate=f=>f.outRate||(sampleRate==='source'?f.rate:sampleRate);
const folder='/Volumes/VJ/Clips/';
const outputName=f=>f.out?.split('/').pop()||f.name.replace(/\.[^.]+$/,'')+'_DXV3.mov';
function filtered(){
 const q=$('search').value.trim().toLowerCase();
 const list=inScope().filter(f=>(tab===0||(tab===1?f.stage!=='ready':f.stage==='ready'))&&[f.name,f.video,f.audio,f.res,f.stage==='ready'?outputName(f)+' dxv3':''].join(' ').toLowerCase().includes(q));
 if(order) list.sort((a,b)=>order*a.name.localeCompare(b.name));
 return list;
}
function log(msg,show=true){
 journal.unshift(new Date().toLocaleTimeString('vi-VN')+' · '+msg);
 if(show){$('toast').textContent=msg;$('toast').hidden=false;clearTimeout(notifyTimer);notifyTimer=setTimeout(()=>$('toast').hidden=true,3200)}
}
function status(f){
 if(f.path)return realStatus(f);
 if(!enabled(f)&&f.stage==='idle')return ['','info','Bỏ qua'];
 if(f.stage==='paused')return ['warn','clock','Tạm dừng'];
 if(f.stage==='failed')return ['error','info','Lỗi kiểm tra'];
 if(f.stage==='waiting')return !connected?['warn','clock','Chờ kết nối']:['warn','clock','Chờ dừng'];
 if(f.stage==='encoding')return ['blue','scan','Đổi '+f.percent+'%'];
 if(f.stage==='checking')return ['blue','shield','Kiểm tra'];
 if(live(f))return ['warn','live','Đang phát'];
 if(f.stage==='ready')return ['ok','check',f.video==='DXV3'?'DXV3':'Đã thay'];
 return f.stage==='queued'?['blue','clock','Trong hàng']:['','scan','Chờ đổi'];
}
function drawRows(){
 const all=inScope(), ready=all.filter(f=>f.stage==='ready').length;
 $('count').textContent='('+all.length+' file)';
 $('tabs').innerHTML=['Tất cả','Cần đổi','Đã có DXV3'].map((label,i)=>'<button data-tab="'+i+'" class="'+(tab===i?'active':'')+'" aria-pressed="'+(tab===i)+'">'+label+' <b>'+[all.length,all.length-ready,ready][i]+'</b></button>').join('');
 const list=filtered(), valid=list.filter(eligible);
 if(!list.some(f=>f.id===selected)) selected=list[0]?.id??-1;
 $('all').disabled=!valid.length||isActive()||scanning;
 $('all').checked=valid.length>0&&valid.every(f=>chosen.has(f.id));
 $('all').indeterminate=!$('all').checked&&valid.some(f=>chosen.has(f.id));
 $('rows').innerHTML=list.map(f=>{
 const [cls,ic,message]=status(f),done=f.stage==='ready'&&f.video!=='DXV3';
 const title=esc(done?outputName(f):f.name);
 return '<tr data-id="'+f.id+'" tabindex="0" class="'+(selected===f.id?'focus':'')+'"><td><input type="checkbox" aria-label="Chọn '+title+'" '+(chosen.has(f.id)&&f.stage!=='ready'?'checked ':'')+(!eligible(f)||isActive()||scanning?'disabled':'')+'></td><td><div class="file" title="'+title+'">'+still(f)+'<span>'+title+'</span></div></td><td>'+(done?'DXV3':f.video)+'</td><td>'+(done?(soundOut(f)?'PCM':'—'):f.audio)+'</td><td>'+(done?size(f):f.res+(size(f)!==f.res?'<small class="target">→ '+size(f)+'</small>':''))+'</td><td>'+f.fps+'</td><td>'+((done?alphaOut(f):f.alpha)?'Có':'Không')+'</td><td><div class="state '+cls+'">'+icon(ic)+message+'</div></td></tr>';
 }).join('');
 $('empty').hidden=!!list.length;
 $('empty').textContent=$('search').value?'Không tìm thấy file phù hợp.':tab===1?'Không còn file cần đổi trong phạm vi này.':'Chưa có file trong nhóm này.';
 const slotCount=all.reduce((n,f)=>n+slots(f).length,0);
 $('summary').innerHTML=icon('grid')+' '+(native?esc($('scope').selectedOptions[0].textContent):deck()==='all'?'3 deck':deck())+' · '+slotCount+' ô · '+all.length+' file'+(all.some(f=>f.stage==='waiting')?' · '+all.filter(f=>f.stage==='waiting').length+' chờ thay'+(!isActive()?'<button id="cancelPending">Huỷ chờ</button>':''):'')+'<button class="subtle" id="journal" aria-label="Nhật ký">'+icon('log')+' Nhật ký</button>';
 $('journal').onclick=showLog;
 if($('cancelPending'))$('cancelPending').onclick=native?stopWaiting:cancel;
}
function fields(items){
 return '<dl>'+items.map(([k,v])=>'<dt>'+k+'</dt><dd>'+v+'</dd>').join('')+'</dl>';
}
function inspect(){
 if(native)return realInspect();
 const f=files[selected],panel=$('inspector');
 const head='<div class="sectionTitle"><h2>Chi tiết clip</h2><button id="closeDetail" class="icon" aria-label="Đóng chi tiết">'+icon('close')+'</button></div>';
 if(!f){panel.innerHTML=head+'<p class="dim">Chọn một file để xem thông tin.</p>';panel.classList.remove('open');return}
 const sound=f.audio!=='—', ready=f.stage==='ready',converted=ready&&f.video!=='DXV3';
 const isStill=f.fps==='—';
 const list=slots(f).map(s=>s.deck+' · L'+s.layer+' / C'+s.column+(s.live?' ▶':s.done?' ✓':'')).join('<br>');
 const src=converted?esc(destination(f))+outputName(f):folder+f.name;
 const info=[['Video',converted?'DXV3':f.video==='ProRes'?'ProRes 4444':f.video==='H.264'?'H.264 (AVC)':f.video],['Audio',(converted?soundOut(f):sound)?(converted?'PCM':f.audio)+' · Stereo · '+(converted?outputRate(f):f.rate)+' kHz':'Không có'],['Độ phân giải',(converted?size(f):f.res).replace('×',' × ')],['FPS',f.fps],['Alpha',(converted?alphaOut(f):f.alpha)?'Có · RGBA':'Không'],['Màu nguồn',f.color],['Dung lượng',converted?'Chưa đo':f.size]];
 const out=[['Kích thước','<span class="blue">'+size(f)+'</span>'],['Định dạng','DXV3'+(alphaOut(f)?' Alpha':'')+' · MOV'],['Audio',soundOut(f)?'PCM 16-bit · '+outputRate(f)+' kHz':'Không'],['Thư mục',esc(destination(f))],['Ước tính mẫu',duration(seconds(f))]];
 if(f.color.includes('1080i'))out.splice(3,0,['Xen kẽ','Khử tự động']);
 if(isStill)out.splice(3,0,['Ảnh tĩnh','1 khung hình']);
 panel.innerHTML=head+still(f,true)+'<h3>'+(converted?outputName(f):f.name)+'</h3><div class="path">'+src+'</div>'+fields(info)+'<hr><div class="pair"><strong>'+(ready?'Vị trí trong Resolume':'Đầu ra')+'</strong>'+(!isActive()&&eligible(f)?'<button class="outline" id="single">Kích thước '+icon('down')+'</button>':'')+'</div>'+(ready?'':fields(out))+
 (converted?'<div class="path">Gốc · '+folder+f.name+'</div>':'')+
 (f.stage==='failed'?'<div class="trail error">Kết quả thử thiếu khung hình. Đã bỏ bản tạm, giữ clip cũ.</div>':'')+
 '<div class="trail">'+icon('grid')+'<span>'+list+'</span></div>'+
 (live(f)?'<button id="play" class="outline">'+icon('stop')+' Mô phỏng dừng phát</button>':'<button id="play">'+icon('play')+' Mô phỏng phát clip</button>');
 $('closeDetail').onclick=()=>panel.classList.remove('open');
 if($('single'))$('single').onclick=()=>resize([f]);
 $('play').onclick=()=>{
  const s=slots(f)[0];s.live=!s.live;
  log(f.name+(s.live?' · Bắt đầu phát thử.':' · Đã dừng phát thử.'));
  resume();render();
 };
}
function controls(){
 if(native)return realControls();
 const busy=isActive(),pick=selectedFiles(), n=pick.length, count=pick.reduce((sum,f)=>sum+pending(f).length,0);
 $('connect').innerHTML='<span class="dot" style="background:var(--'+(connected?'green':'amber')+')"></span>'+(connected?'Resolume Arena':'Mất kết nối')+'<span class="address">'+esc(cfg.host)+':'+cfg.port+'</span>';
 $('connect').title='Kết nối mô phỏng · Thay đổi trạng thái';
 $('scan').innerHTML=icon('scan')+(scanning?'Đang quét…':'Quét lại');
 $('scan').disabled=scanning||busy||!connected;
 $('modeicon').innerHTML=icon(['shield','balance','fast'][$('mode').selectedIndex]);
 $('scope').disabled=busy||scanning;
 $('auto').disabled=busy||scanning;
 $('go').className=busy?'cancel':'primary';
 $('go').innerHTML=busy?icon('stop')+(countdown?'Huỷ đếm ngược':'Huỷ hàng đợi'):icon('play')+' Đổi và thay clip';
 $('go').disabled=!busy&&(!n||scanning||!connected);
 const waiting=files.filter(f=>f.stage==='waiting').length;
 const current=jobs[0];
 $('batch').disabled=busy||!n||scanning;
 $('settings').disabled=busy||scanning;$('mode').disabled=busy;
 $('batch').textContent='Kích thước ('+n+')';
 const remaining=eta(current?jobs:pick)+countdown;
 $('eta').innerHTML=remaining?'<b>'+icon('clock')+' '+(current?'Còn ':'Ước tính ')+duration(remaining)+'</b><small>Mô phỏng · '+clock(remaining)+'</small>':'';
 $('eta').hidden=!remaining;

 $('totals').innerHTML=current?(current.stage==='checking'?'Kiểm tra':current.percent+'%')+' · Còn '+jobs.length+' file<progress max="100" value="'+current.percent+'"></progress>':countdown?'Bắt đầu sau '+countdown+' giây<small>'+n+' file · '+count+' ô</small>':'Đã chọn '+n+' file<small>'+(count?count+' ô trong Resolume':waiting?waiting+' file chờ thay':'Chọn file cần đổi')+'</small>';
}
function render(){if(native)return drawLibrary();drawRows();inspect();controls()}
function reconcile(f){
 if(!connected||f.stage!=='waiting')return;
 for(const s of f.slots)if((!s.live||f.profile?.live)&&!s.done){s.done=true;log(f.name+' → '+s.deck+' · L'+s.layer+' / C'+s.column,false)}
 if(f.slots.every(s=>s.done)){f.stage='ready';log('Đã thay '+f.slots.length+' ô · '+f.name,false)}
}
function resume(){
 const before=files.filter(f=>f.stage==='waiting');
 before.forEach(reconcile);
 const done=before.filter(f=>f.stage==='ready').length;
 if(done)log('Đã thay tiếp '+done+' file đã qua kiểm tra.');
}
function start(){
 clearInterval(timer);countdown=0;
 if(!connected){log('Đã dừng đếm ngược vì mất kết nối.');render();return}
 jobs=selectedFiles();
 if(!jobs.length){render();return}
 for(const f of jobs){f.profile={...cfg};f.stage='queued';f.percent=0;f.outRate=outputRate(f);chosen.delete(f.id)}
 log('Bắt đầu mô phỏng đổi '+jobs.length+' file · '+$('mode').value,false);
 const slotsFree=()=>{for(const f of jobs.slice(0,cfg.parallel))if(f.stage==='queued')f.stage='encoding'};
 slotsFree();render();
 timer=setInterval(()=>{
  for(const f of jobs.slice(0,cfg.parallel)){
   if(f.stage==='checking'){
    if(nextFailure){nextFailure=false;f.stage='failed';delete f.profile;delete f.outRate;f.percent=0;log(f.name+' · Kiểm tra lỗi.')}
    else{log('Đã kiểm tra · '+f.name+' · '+size(f),false);f.stage='waiting';reconcile(f)}
   }else{
    f.percent=Math.min(100,f.percent+Math.max(1,Math.ceil(1000/(seconds(f)+10))));
    if(f.percent===100)f.stage='checking';
   }
  }
  jobs=jobs.filter(f=>['queued','encoding','checking'].includes(f.stage));
  slotsFree();
  if(!jobs.length){clearInterval(timer);log('Đã xử lý xong hàng đợi.');render();watch();return}
  drawRows();controls();
 },200);
}
function cancel(){
 clearInterval(timer);countdown=0;
 for(const f of jobs){f.stage='idle';f.percent=0;delete f.outRate;delete f.profile;chosen.add(f.id)}
 jobs=[];$('auto').checked=false;cfg.auto=false;save();
 const waiting=files.filter(f=>f.stage==='waiting');
 for(const f of waiting){
  if(f.slots.every(s=>!s.done)){f.stage='idle';delete f.outRate;delete f.profile;chosen.add(f.id)}
  else{f.stage='paused'}
 }
 log('Đã huỷ phần còn lại. Các ô đã thay được giữ nguyên.');render();
}
function watch(){
 if(!$('auto').checked||isActive()||!connected||scanning)return;
 chosen=new Set(inScope().filter(f=>f.stage==='idle'&&enabled(f)&&(!f.newClip||cfg.follow)).map(f=>f.id));
 if(!chosen.size){render();return}
 countdown=delay;render();
 timer=setInterval(()=>{countdown--;if(!countdown)start();else controls()},1000);
}
function modal(title,body,action,callback){
 const d=$('dialog');
 d.innerHTML='<div class="dialogHead"><h2 id="heading">'+title+'</h2><button id="close" class="icon" aria-label="Đóng">'+icon('close')+'</button></div>'+body+(action?'<div class="actions"><button id="back">Quay lại</button><button class="primary" id="confirm">'+action+'</button></div>':'');
 d.className=title==='Cài đặt'?'config':title.includes('Kích thước')||title.includes('Đo thời gian')?'wide':'';if(!d.open)d.showModal();d.scrollTop=0;
 $('close').onclick=()=>d.close();
 if(action){$('back').onclick=()=>d.close();$('confirm').onclick=()=>{d.close();callback()}}
}
function showLog(){
 modal(native?'Nhật ký':'Nhật ký mô phỏng','<div class="log">'+journal.map(x=>'<p>'+esc(x)+'</p>').join('')+'</div>');
}
const native=window.__TAURI__?.core?.invoke;
const defaults={host:'127.0.0.1',port:8080,auto:false,follow:true,delay:5,mode:0,parallel:1,live:false,custom:false,path:'',alpha:0,audio:true,rate:'source',images:true};
let cfg={...defaults};
try{Object.assign(cfg,JSON.parse(localStorage.getItem('hs-v2')), {live:false})}catch{}
function save(){try{localStorage.setItem('hs-v2',JSON.stringify({...cfg,live:false}))}catch{}}
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const enabled=f=>!f.missing&&(cfg.images||!['PNG','JPEG','MJPEG','GIF'].includes(f.video));
const profile=f=>f.profile||cfg;
const alphaOut=f=>profile(f).alpha===1||(profile(f).alpha===0&&f.alpha);
const soundOut=f=>profile(f).audio&&f.audio!=='—';
const destination=f=>profile(f).custom?profile(f).path.replace(/\/+$/,'')+'/':folder+'DXV3/';
function size(f,r=f.reduce||0){
 const [w,h]=f.res.split('×').map(Number), k=r===100?Math.min(1,1920/w,1080/h):1-r/100;
 return [Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k))].join('×');
}
function seconds(f,r=f.reduce||0){
 if(f.path&&!f.fps)return 1;
 const pixels=s=>s.split('×').reduce((n,x)=>n*x,1)/2073600;
 const frames=f.fps==='—'?1:f.length.split(':').reduce((n,x)=>60*n+Number(x),0)*Number(f.fps);
 return 1+frames*(pixels(f.res)*(['HEVC','VP9'].includes(f.video)?.55:.28)+pixels(size(f,r))*(alphaOut(f)?1.5:1))/[42,84,132][cfg.mode];
}
function duration(s){s=Math.ceil(s);return s>=60?Math.floor(s/60)+' phút'+(s%60?' '+s%60+' giây':''):s+' giây'}
function eta(list){
 const lanes=Array(native&&cfg.mode===0?1:cfg.parallel).fill(0);
 for(const f of list){let i=lanes.indexOf(Math.min(...lanes));lanes[i]+=seconds(f)*(f.stage==='checking'?.08:1-f.percent*.0092)}
 return Math.max(...lanes)*(1+.35*(Math.min(list.length,lanes.length)-1));
}
function clock(s){return new Date(Date.now()+s*1000).toLocaleTimeString('vi-VN',{hour12:false})}
const choices4=[[0,'Gốc'],[15,'−15%'],[25,'−25%'],[35,'−35%'],[100,'Full HD']];
function sizeControls(){
 return '<div class="sizeBtns">'+choices4.map(([n,label])=>'<button data-r="'+n+'">'+label+'</button>').join('')+'</div><label class="customSize">Tùy chỉnh<input aria-label="Giảm mỗi chiều" type="range" min="0" max="99" step="1" value="0"><output>0%</output></label>'
}
function showSize(root,r){
 root.querySelectorAll('[data-r]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.r===r)));
 root.querySelector('.customSize input').value=r===100?0:r;
 root.querySelector('.customSize output').textContent=r===100?'FHD':r+'%'
}
function bindSizes(root,r,update){
 const select=n=>{showSize(root,n);update(n,true)};
 root.querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>select(+b.dataset.r));
 root.querySelector('.customSize input').oninput=e=>select(+e.target.value);
 showSize(root,r)
}
function presets(r){
 return '<div class="preset4">'+sizeControls(r)+'</div><p class="note">Giữ tỉ lệ khung hình. Full HD giới hạn trong 1920 × 1080, không phóng lớn và không cắt hình.</p>';
}
function wirePresets(initial,update){
 bindSizes($('dialog'),initial,update);update(initial,true)
}
function resize(list){
 const first=list[0].reduce||0;let value=first;
 modal('Kích thước đầu ra',presets(first)+'<div id="sizes"></div><p class="note">Tỉ lệ giảm theo chiều rộng và chiều cao. Dung lượng thực tế còn phụ thuộc codec và nội dung.</p>','Áp dụng cho '+list.length+' file',()=>{
  list.forEach(f=>f.reduce=value);if(native)persist();render()
 });
 wirePresets(first,(r,valid)=>{
  value=r;$('confirm').disabled=!valid;
  $('sizes').innerHTML=valid?list.map(f=>'<div class="sizeRow"><span>'+esc(f.name)+'</span><span>'+f.res+' → <b>'+size(f,r)+'</b></span></div>').join(''):'Nhập số nguyên từ 1 đến 99.';
 });
}
function measureDialog(){
 let r=files[selected]?.reduce||0;
 modal('Đo thời gian trên Mac',presets(r)+'<p>Chọn một video thật. HS File dùng FFmpeg đo tối đa 4 giây hình, ghi DXV theo cài đặt alpha vào thư mục tạm, giải mã kiểm tra rồi xoá mẫu.</p><p class="note">Đo riêng từng file · '+$('mode').value+' · Không tính chờ Resolume. Nên đo trước show vì máy sẽ xử lý video thật.</p><div id="result"></div><div class="actions"><button id="stopMeasure" hidden>Huỷ đo</button><button class="primary" id="measure">Chọn video và đo</button></div>');
 const result=$('result'),btn=$('measure'),stop=$('stopMeasure');
 wirePresets(r,(n,ok)=>{r=n;result.textContent='';btn.disabled=!ok});
 stop.onclick=()=>native('stop_sample');
 btn.onclick=async()=>{
  if(!native){result.textContent='Mở ứng dụng Mac để đo video thật.';return}
  
  const fields=$('dialog').querySelectorAll('[data-r],.customSize input,#measure');
  fields.forEach(b=>b.disabled=true);stop.hidden=false;result.textContent='Đang chờ chọn video hoặc đo mẫu…';
  const close=()=>native('stop_sample');$('dialog').addEventListener('close',close,{once:true});
  try{
   const x=await native('benchmark',{reduce:r,mode:cfg.mode,audio:cfg.audio,rate:cfg.rate==='48'?48000:cfg.rate==='44,1'?44100:0,dropAlpha:cfg.alpha===2,forceAlpha:cfg.alpha===1});
   const upper=Math.ceil(x.estimate*1.3);
   result.innerHTML='<strong>'+esc(x.name)+'</strong><p>'+x.src+' → '+x.res+' · '+x.frames+' khung trong '+x.seconds.toFixed(2)+' giây</p><h3>Ước tính '+duration(x.estimate)+'</h3><p class="blue">Cộng 30% dự phòng · '+duration(upper)+' · xong khoảng '+clock(upper)+' nếu bắt đầu ngay.</p><p class="note">Ngoại suy từ một đoạn mẫu, chưa tính tải thay đổi hoặc ổ đích chậm hơn.</p>';
  }catch(e){result.textContent=String(e)}
  finally{fields.forEach(b=>b.disabled=false);stop.hidden=true;$('dialog').removeEventListener('close',close)}
 };
}
function configure(){
 const toggle=(id,name)=>'<label class="auto"><input type="checkbox" role="switch" id="opt-'+id+'" '+(cfg[id]?'checked':'')+'>'+name+'</label>';
 const num=(id,min,max)=>'<input id="opt-'+id+'" type="number" min="'+min+'" max="'+max+'" required value="'+cfg[id]+'">';
 const segment=(id,options)=>'<div class="choices">'+options.map((v,i)=>'<label><input type="radio" name="'+id+'" value="'+i+'" '+(cfg[id]===i?'checked':'')+'><span>'+v+'</span></label>').join('')+'</div>';
 modal('Cài đặt','<div class="preferences"><h3>Kết nối Resolume</h3><p class="note">Preferences → Webserver → Enable Webserver & REST API. Kết nối trong bản này là mô phỏng.</p><div class="pair"><input aria-label="Địa chỉ máy" id="host" required value="'+esc(cfg.host)+'">'+num('port',1,65535)+'<button id="reconnect">Kết nối lại</button></div><div id="net"></div><hr><h3>Tự động</h3>'+toggle('auto','Đổi và thay clip sau khi quét')+'<label class="pair">Đếm ngược (giây) '+num('delay',1,600)+'</label>'+toggle('follow','Theo dõi clip mới thêm vào deck')+'<hr><h3>Tốc độ chuyển đổi</h3>'+segment('mode',['Chậm','Trung bình','Nhanh nhất'])+'<p id="explain" class="note"></p><label class="pair">Số file đổi cùng lúc (1–4) '+num('parallel',1,4)+'</label><hr><h3>Clip đang phát</h3>'+toggle('live','Thay cả clip đang phát ra màn hình')+'<p class="note warn">Có thể làm gián đoạn hình. Mặc định chờ clip dừng. Tuỳ chọn này tự tắt khi mở lại ứng dụng.</p><hr><h3>Nơi lưu file DXV3</h3><label><input type="radio" name="dest" id="near"> Thư mục DXV3 cạnh file gốc</label><label><input type="radio" name="dest" id="custom"> Một thư mục riêng</label><div class="pair"><input id="path" placeholder="/Volumes/SSD/DXV3" value="'+esc(cfg.path)+'"><button id="browse">Chọn…</button></div><p class="note">Giữ nguyên file gốc. Thư mục này chỉ áp dụng cho hàng đợi mô phỏng.</p><hr><h3>Nội dung</h3>'+segment('alpha',['Alpha tự động','Luôn giữ alpha','Bỏ alpha'])+toggle('audio','Giữ âm thanh trong clip (PCM 16-bit)')+'<label class="pair">Tần số lấy mẫu<select id="rate"><option value="source">Theo nguồn</option><option>44,1</option><option>48</option></select></label>'+toggle('images','Đổi cả hình ảnh PNG, JPG, GIF')+'<p class="note">Kích thước mặc định theo nguồn. Đổi riêng từng file trong Chi tiết clip.</p><p id="bad" class="error"></p></div>','Lưu cài đặt',()=>{});
 $(cfg.custom?'custom':'near').checked=true;$('rate').value=cfg.rate;
 const radio=id=>Number($('dialog').querySelector('input[name="'+id+'"]:checked').value);
 const explain=()=>$('explain').textContent=['Ưu tiên thấp · 1 luồng video · 1 file mỗi lần.','3 luồng video mỗi file · CPU tùy nguồn và số file.','6 luồng video mỗi file · CPU tùy nguồn và số file.'][radio('mode')];
 explain();$('dialog').querySelectorAll('[name=mode]').forEach(b=>b.onchange=explain);
 $('browse').onclick=async()=>{if(native){const path=await native('pick_folder');if(path){$('path').value=path;$('custom').checked=true}}else{$('custom').checked=true;$('path').focus()}};
 $('reconnect').onclick=()=>{if(!$('host').value.trim()||!$('opt-port').reportValidity())return;connected=true;cfg.host=$('host').value.trim();cfg.port=+$('opt-port').value;$('net').textContent='Đã kết nối lại (mô phỏng)';resume();render()};
 $('confirm').onclick=()=>{
  for(const el of $('dialog').querySelectorAll('input'))if(!el.reportValidity())return;
  if(!$('host').value.trim()||($('custom').checked&&!$('path').value.trim())){$('bad').textContent='Nhập địa chỉ máy và thư mục đích.';return}
  const before=cfg.auto;
  for(const key of ['port','parallel','delay'])cfg[key]=+$('opt-'+key).value;
  for(const key of ['auto','follow','live','images','audio'])cfg[key]=$('opt-'+key).checked;
  Object.assign(cfg,{host:$('host').value.trim(),custom:$('custom').checked,path:$('path').value.trim(),rate:$('rate').value,mode:radio('mode'),alpha:radio('alpha')});
  $('dialog').close();sync();save();render();if(!before&&cfg.auto)watch();
 };
}
function sync(){sampleRate=cfg.rate;delay=cfg.delay;$('auto').checked=cfg.auto;$('mode').selectedIndex=cfg.mode}
function demo(){
 const paused=files.filter(f=>f.stage==='paused');
 modal('Thử tình huống','<p>Dữ liệu và kết nối đều là mô phỏng. Không có lệnh nào gửi đến Resolume hoặc ghi vào file của bạn.</p><hr><div class="pair">Webserver<button id="disconnect">'+(connected?'Ngắt kết nối':'Kết nối lại')+'</button></div><div class="pair">Theo dõi deck<button id="add" '+(!connected?'disabled':'') +'>Thêm clip mẫu</button></div><div class="pair">Lần kiểm tra kế tiếp<button id="fail">'+(nextFailure?'Bỏ giả lập lỗi':'Giả lập lỗi')+'</button></div>'+
 (paused.length?'<div class="pair">Còn ô chưa thay<button id="resume">Tiếp tục thay</button></div>':'')+
 '<hr><p>Để thử chờ clip dừng, đổi Neon_Tunnel.mp4 rồi nhấn “Mô phỏng dừng phát” trong phần Chi tiết clip.</p><div class="actions"><button id="reset">Đặt lại dữ liệu mẫu</button></div>');
 $('disconnect').onclick=()=>{
  $('dialog').close();connected=!connected;
  if(!connected){clearTimeout(scanTimer);scanning=false;if(countdown){clearInterval(timer);countdown=0}}
  log(connected?'Đã kết nối lại Resolume Arena.':'Mất Webserver · Tạm ngừng thay clip.');
  if(connected){resume();watch()}render();
 };
 $('add').onclick=()=>{
  $('dialog').close();
  const n=files.length,src=[...samples[n%2?1:0]];src[0]='Visual_'+String(n-15).padStart(2,'0')+(n%2?'.mov':'.mp4');src[9]=1;
  files.push(file(src,n,deck()==='all'?'Opening':deck()));tab=0;$('search').value='';selected=n;
  files[n].newClip=true;if(countdown&&cfg.follow)chosen.add(n);
  log('Đã phát hiện '+src[0]);render();
  $('rows').querySelector('tr[data-id="'+n+'"]')?.scrollIntoView({block:'nearest'});watch();
 };
 $('fail').onclick=()=>{nextFailure=!nextFailure;$('dialog').close();log(nextFailure?'File tiếp theo sẽ gặp lỗi kiểm tra.':'Đã tắt giả lập lỗi.')};
 if(paused.length)$('resume').onclick=()=>{paused.forEach(f=>f.stage='waiting');$('dialog').close();resume();render()};
 $('reset').onclick=()=>{
  $('dialog').close();clearInterval(timer);clearTimeout(scanTimer);scanning=false;countdown=0;jobs=[];connected=true;nextFailure=false;
  $('search').value='';$('scope').value='current';$('auto').checked=false;$('mode').selectedIndex=0;
  cfg={...defaults};sync();save();files=original();chosen=new Set([0,1,2,4,5,7]);selected=tab=order=0;$('sort').innerHTML='Tên file '+icon('sort');
  journal.length=0;log('Đã đặt lại dữ liệu mẫu.');render();document.querySelector('.grid').scrollTop=0;
 };
}
$('settings').onclick=configure;
$('demo').onclick=$('connect').onclick=demo;
$('tabs').onclick=e=>{const t=e.target.closest('[data-tab]');if(t){tab=Number(t.dataset.tab);render()}};
$('search').oninput=render;
$('scope').onchange=()=>{chosen=new Set();tab=0;$('search').value='';render();watch()};
$('sort').onclick=()=>{order=order===1?-1:1;$('sort').innerHTML='Tên file '+(order===1?'↑':'↓');drawRows()};
$('mode').onchange=()=>{cfg.mode=$('mode').selectedIndex;save();render();log(['Chậm · Ưu tiên thấp, giới hạn CPU và I/O.','Trung bình · Chia sẻ tài nguyên với Resolume.','Nhanh nhất · Dành cho lúc chuẩn bị show.'][$('mode').selectedIndex])};
$('scan').onclick=()=>{scanning=true;render();scanTimer=setTimeout(()=>{scanning=false;inScope().forEach(f=>f.newClip=false);render();log('Đã quét '+inScope().length+' file · '+(deck()==='all'?'3 deck':deck()));watch()},750)};
$('all').onchange=e=>{for(const f of filtered().filter(eligible)){if(e.target.checked)chosen.add(f.id);else chosen.delete(f.id)}render()};
$('rows').onclick=e=>{
 const row=e.target.closest('tr');if(!row)return;
 const id=Number(row.dataset.id);
 if(e.target.tagName==='INPUT'){if(e.target.checked)chosen.add(id);else chosen.delete(id)}
 else{selected=id;$('inspector').classList.add('open');$('inspector').scrollTop=0}
 render();
};
$('rows').onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='TR')e.target.click()};
$('auto').onchange=()=>{
 if(!$('auto').checked){cfg.auto=false;save();log('Đã tắt theo dõi tự động.');return}
 $('auto').checked=false;
 modal('Bật tự động?','<p>HS File sẽ chọn tất cả file chưa đổi trong phạm vi quét, kể cả file bị ẩn bởi bộ lọc. Mỗi đợt sẽ đếm ngược '+delay+' giây trước khi đổi và thay.</p><p>Thử thêm clip mới bằng nút Mô phỏng trên thanh tiêu đề.</p>','Bật theo dõi',()=>{$('auto').checked=true;cfg.auto=true;save();log('Đang theo dõi clip mới.');watch()});
};
$('go').onclick=()=>{
 if(isActive()){cancel();return}
 const pick=selectedFiles(),hidden=pick.filter(f=>!filtered().includes(f)).length;
 const targets=pick.flatMap(pending),playing=targets.filter(s=>s.live).length;
 modal('Đổi và thay clip','<p>'+pick.length+' file nguồn dùng trong '+targets.length+' ô. Mỗi file chỉ được đổi một lần.</p>'+
 (hidden?'<p class="warn">Có '+hidden+' file đã chọn nằm ngoài bộ lọc đang xem.</p>':'')+
 (playing?'<p><span class="warn">'+playing+' ô đang phát</span> '+(cfg.live?'sẽ bị thay ngay, có thể gián đoạn hình.':'sẽ chờ đến khi dừng.')+'</p>':'')+
 '<hr>'+fields([['Ước tính mẫu',duration(eta(pick))+' · '+clock(eta(pick))],['Đổi kích thước',pick.filter(f=>size(f)!==f.res).length+' file'],['Âm thanh',!cfg.audio?'Bỏ âm thanh':sampleRate==='source'?'PCM · Theo nguồn':'PCM · '+sampleRate+' kHz'],['Thư mục',esc(destination(pick[0]))],['Chế độ',$('mode').value]])+'<p>Thời gian minh hoạ, chưa tính chờ clip dừng. Dùng Đo file thật trên Mac để báo khách.</p>','Bắt đầu mô phỏng',start);
};
document.addEventListener('keydown',e=>{
 if($('dialog').open)return;
 if(e.key==='Escape')$('inspector')?.classList.remove('open');
 if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='f'){e.preventDefault();$('search').focus()}
});
$('bench').onclick=measureDialog;
$('batch').onclick=()=>resize(selectedFiles());
if(!native){sync();
log('Đã nạp dữ liệu mô phỏng · 3 deck · 16 file.',false);
render();

}
