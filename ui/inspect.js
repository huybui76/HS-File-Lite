'use strict';
let inspected=null, previewSerial=0;
function closePanel(){
 if(!inspected)return;
 inspected=null;previewSerial++;
 const video=$('monitor');
 if(video){video.pause();video.removeAttribute('src');video.load()}
 $('panel').hidden=true;document.body.classList.remove('inspecting');
 $('panel').replaceChildren();$('rows').querySelector('.inspected')?.classList.remove('inspected');
 native('preview',{path:null,audio:null,transcode:false}).catch(()=>{})
}
function clipTime(t){
 if(!Number.isFinite(t))return '00:00';
 return [Math.floor(t/60),Math.floor(t%60)].map(x=>String(x).padStart(2,'0')).join(':')
}
async function playSource(f,force=false){
 const id=++previewSerial,video=$('monitor'),hint=$('hint');
 const audio=activeSlots(f).find(soundConflict)?.audioPath||null;
 const transcode=force||!!audio||!(/\.(mp4|m4v|mov|mp3|wav|m4a|aac)$/i.test(f.path)&&f.video!=='DXV3');
 if(f.missing){hint.textContent='Không tìm thấy nguồn';return}
 hint.textContent=transcode?'Đang tạo bản xem trước…':'Đang mở…';
 try{
  const path=await native('preview',{path:f.path,audio,transcode});
  if(id!==previewSerial)return;
  video.onerror=()=>{if(id!==previewSerial)return;if(!transcode)playSource(f,true);else hint.textContent='Không phát được nguồn này'};
  video.onloadedmetadata=()=>{if(id!==previewSerial)return;hint.textContent=f.audioOnly?'Chỉ âm thanh':'';$('seek').max=video.duration||1;$('seek').disabled=!video.duration;updateTime()};
  function updateTime(){if(id===previewSerial){$('seek').value=video.currentTime;$('timeLabel').textContent=clipTime(video.currentTime)+' / '+clipTime(video.duration)}}
  video.ontimeupdate=updateTime;
  video.onplay=()=>{if(id===previewSerial)$('playToggle').textContent='Ⅱ'};
  video.onpause=()=>{if(id===previewSerial)$('playToggle').textContent='▶'};
  $('seek').oninput=e=>video.currentTime=Number(e.target.value);
  $('playToggle').onclick=()=>video.paused?video.play().catch(()=>{hint.textContent='Chưa phát được video'}):video.pause();
  video.onclick=$('playToggle').onclick;
  $('volume').oninput=e=>{video.volume=Number(e.target.value);video.muted=false;$('mute').textContent='Âm'};
  $('mute').onclick=()=>{video.muted=!video.muted;$('mute').textContent=video.muted?'Tắt':'Âm'};
  $('expand').onclick=()=>video.webkitEnterFullscreen?video.webkitEnterFullscreen():video.requestFullscreen?.();
  video.volume=Number($('volume').value);
  video.src=window.__TAURI__.core.convertFileSrc(path);
 }catch(e){if(id===previewSerial)hint.textContent=String(e)}
}
function details(f){
 if(inspected===f)return;
 closePanel();selected=f.id;inspected=f;
 document.body.classList.add('inspecting');
 const panel=$('panel');panel.dataset.last='';panel.hidden=false;
 panel.innerHTML='<div class="panelTitle"><h2>'+esc(f.name)+'</h2><button class="icon" id="hidePanel" aria-label="Đóng chi tiết">'+icon('close')+'</button></div>'+
 '<div class="panelScroll"><div class="screen"><video id="monitor" playsinline preload="auto" aria-label="Xem trước"></video><span id="hint"></span></div>'+
 '<input id="seek" type="range" min="0" max="1" value="0" step="0.01" disabled aria-label="Tua">'+
 '<div class="transport"><button id="playToggle" aria-label="Phát hoặc tạm dừng">▶</button><span id="timeLabel">00:00 / 00:00</span><button id="mute" aria-label="Bật hoặc tắt tiếng">Âm</button><input type="range" min="0" max="1" step="0.01" value="0.5" id="volume" aria-label="Âm lượng"><button id="expand" aria-label="Toàn màn hình">⛶</button></div>'+
 '<section id="quick"><h3>Kích thước đầu ra</h3>'+sizeControls(f.reduce||0)+'<div id="sizeResult"></div></section>'+
 '<section id="properties"></section></div><div id="panelActions"></div>';
 $('hidePanel').onclick=closePanel;
 bindSizes(panel,f.reduce||0,r=>{if(inspected!==f||!canEncode(f))return;f.reduce=r;persist();render()});
 playSource(f);render()
}
function refreshPanel(){
 const f=inspected;if(!f)return;
 if(!onscreen(f)){closePanel();return}
 const panel=$('panel');
 const can=canEncode(f)&&!scanning;
 $('quick').hidden=f.audioOnly||f.missing;
 panel.querySelectorAll('#quick input,#quick button').forEach(e=>e.disabled=!can);
 showSize(panel,f.reduce||0);
 $('sizeResult').innerHTML=esc(f.res)+' → <b>'+esc(f.out&&f.outputRes||size(f))+'</b>';
 $('rows').querySelector('tr[data-id="'+f.id+'"]')?.classList.add('inspected');
 const html=infoPanel(f);
 if(panel.dataset.last===html+badge(f)[1]+can+countdown)return;
 panel.dataset.last=html+badge(f)[1]+can+countdown;
 $('properties').innerHTML=html;
 const action=f.changing?'Đang thay…':waiting(f)||working(f)?'Huỷ tác vụ':canReplace(f)?'Thay khi dừng':can?blocked(f)?'Chỉ xuất DXV3':'Đổi sang DXV3':badge(f)[1];
 $('panelActions').innerHTML='<button class="primary" id="runOne">'+esc(action)+'</button>'+rowButton('src',icon('folder'),'Mở nguồn');
 $('runOne').disabled=f.changing||scanning||!!countdown||!(can||waiting(f)||working(f)||canReplace(f));
 $('runOne').onclick=()=>working(f)||waiting(f)?stopOne(f):canReplace(f)?queueReplace(f):enqueue([f],blocked(f));
 panel.querySelectorAll('[data-act]').forEach(b=>b.onclick=()=>panelAction(f,b.dataset.act))
}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&inspected&&!$('dialog').open&&!document.fullscreenElement)closePanel()});
