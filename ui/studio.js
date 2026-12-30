'use strict';
(()=>{
const paths={folder:'M2 5h8l2 3h10v12H2z',convert:'M3 7h18l-4-4M21 17H3l4 4',play:'M5 3v18l15-9z',slides:'M2 4h20v16H2z M3 17l6-6 4 4 3-3 6 6 M16 8h1',prev:'M5 4v16M20 4L7 12l13 8z',next:'M19 4v16M4 4l13 8-13 8z',pause:'M8 5v14M16 5v14',sound:'M2 9h4l6-5v16l-6-5H2zM16 8q4 4 0 8M19 5q7 7 0 14',loop:'M4 13V9Q4 5 9 5h10l-3-3M20 11v4q0 4-5 4H5l3 3'};
const ic=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const api=(op,o={})=>window.hsWindowsPlayer?window.hsWindowsPlayer({op,...o}):native('studio',{a:{op,...o}}),one=s=>document.querySelector(s),by=id=>document.getElementById(id);
const nav=document.createElement('div'),root=document.createElement('div');nav.id='hsnav';root.id='studio';root.hidden=true;
document.querySelector('header .brand').after(nav);document.body.append(root);
const btn=(id,title,cl='',n='')=>`<button data-act="${id}" data-n="${n}" class="${cl}">${title}</button>`;
nav.innerHTML=btn('openProject','Mở dự án')+btn('saveProject','Lưu dự án');
nav.onclick=e=>{
 const button=e.target.closest('[data-act]');
 if(button&&!locked)action(button.dataset.act).catch(fail)
};
const pick=(k,values,v)=>`<select data-key="${k}" aria-label="${k}">${values.map(x=>{let [a,b]=Array.isArray(x)?x:[x,x];return `<option value="${esc(a)}" ${String(v)===String(a)?'selected':''}>${esc(b)}</option>`}).join('')}</select>`;
const field=(k,v,min=0,max=8192,step=1)=>`<input class="wide" type="number" data-key="${k}" aria-label="${k}" value="${v}" min="${min}" max="${max}" step="${step}">`;
const ck=(k,t,v)=>`<label class="check"><input type="checkbox" data-key="${k}" ${v?'checked':''}>${t}</label>`;
const label=(t,v)=>`<label class="label">${t}${v}</label>`;
const seg=(k,list,v,cl='segments')=>`<div class="${cl}">${list.map(x=>btn(k,x,x===v?'hot':'',x)).join('')}</div>`;
const time=t=>[Math.floor((t||0)/3600),Math.floor((t||0)/60)%60,Math.floor(t||0)%60].map(x=>String(x).padStart(2,'0')).join(':');
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const pad=n=>String(n).padStart(2,'0');
let mode=0,sub=1,msg='Sẵn sàng',tabError=false,deviceList=[],music=[],docs=[],videos=[],audioIndex=0,docIndex=0,videoIndex=0,page=0,session=null,status={},batch={},exporting=false,loading=0,serial=0,activePreview,inspectingProgram=false,pending=false,previewVersion=0;
let pref={captureFade:.5,captureMode:'fade',slideMode:'fade',slideFade:0.5,autoMedia:true,route:'Màn hình',name:'HS File',w:1920,h:1080,fps:30,fit:'Fit',zoom:1,x:0,y:0,angle:0,uid:'',pair:0,delay:0,fade:0,volume:.65,speed:1,loop:false,next:false,format:'wav',quality:'original',hz:0,keep_cover:true,keep_metadata:true,keep_structure:true,on_conflict:'rename',trim:false,lufs:false,reveal_when_done:false,out_dir:'',directory:'',docMode:'pages',edge:1920,dpi:150,dw:1920,dh:1080,fmt:'PNG',allDocs:false,slideAuto:false,interval:8,scroll:false,engine:'HS Player',window:0};
try{Object.assign(pref,JSON.parse(localStorage.getItem('studio5')||'{}'))}catch{}
// Earlier versions saved the implicit 'source' setting with unrelated preferences.
if(!pref.transition57){
 if(pref.slideMode==='source'){pref.slideMode='fade';pref.slideFade=.5}
 pref.transition57=true
}
pref.speed=Math.min(2,Math.max(.25,+pref.speed||1));
pref.zoomX??=1;pref.zoomY??=1;
pref.fadeTime??=pref.fade||1;
pref.repeatAll??=false;
if(!pref.playbackDefaultV2){
 if(!pref.loop&&!pref.next&&!pref.repeatAll)pref.next=pref.repeatAll=true;
 pref.playbackDefaultV2=true;
}
if(pref.loop)pref.repeatAll=pref.next=false;
pref.outputFPS=[24,25,30,50,60].includes(pref.outputFPS)?pref.outputFPS:0;
pref.window=0;
pref.route='Màn hình';
const savePrefs=()=>localStorage.setItem('studio5',JSON.stringify(pref));
try{savePrefs()}catch{}
const source=()=>mode===2?videos[videoIndex]:mode===1?music[audioIndex]:currentDoc();
const webVideo=document.createElement('video');let preview=webVideo;preview.playsInline=true;preview.preload='auto';preview.volume=.25;preview.muted=true;
const fail=e=>notify(String(e?.message||e),true);
function notify(m,bad=false){msg=m;tabError=bad;if(by('studioMessage')){by('studioMessage').textContent=m;by('studioMessage').className=bad?'warn stretch':'stretch'}}
function tab(n,inspect=false){
 if(n<2)return; if(n!==2)camView=false;
 if(n!==mode){preview.pause();closePV();inspectingProgram=false;previewVersion++;activePreview=null}
 if(inspect)inspectingProgram=true;
 if(n>=2){playMode=n;if(mode<2&&pref.route==='Màn hình')scanDisplays().catch(fail)}
 mode=n;document.body.classList.toggle('showing',n>=2);document.body.classList.toggle('hs',!!n);root.hidden=!n;
 if(n){if(typeof closePanel==='function')closePanel();draw()}
}
const plus=()=>btn('add','＋ Thêm file');
const empty=(i,t)=>`<div class="empty">${ic(i)}<h3>${t}</h3><br>${plus()}</div>`;
const title=(t,action='')=>`<div class="spread"><h2 class="ell">${esc(t)}</h2>${action}</div>`;
const volumeLabel=pg=>pg?'Âm lượng Program':'Âm lượng Preview';
const volumeIcon=muted=>ic('sound')+(muted?' ×':'');
function volumeSlider(pg, id='vol'){
 const level=ops.silent?0:pg?pref.volume:preview.volume;
 const label=volumeLabel(pg);
 const percent=Math.round(level*100)+'%';
 return `<span class="volumeControl"><input aria-label="${label}" aria-valuetext="${percent}" title="${label}" type="range" id="${id}" data-reset-value="${pg ? .65 : .25}" min="0" max="1" step=".01" value="${level}" ${ops.silent?'disabled':''}><span class="volumePercent" id="${id}Percent" aria-hidden="true">${percent}</span></span>`
}
const transport=(pg=false)=>`<div class="time"><div id="film" class="film" ${mode===1?'hidden':''}></div><canvas class="wave" id="wave" width="1100" height="110"></canvas><div id="trimMask" hidden aria-hidden="true"></div><div id="needle" class="needle"></div><input id="scrub" type="range" aria-label="Tua" min="0" max="1" step=".00001" value="0"></div>
<div class="transport">${btn('prev',ic('prev'),'flat')}${btn('back','−5s','flat')}<button class="round" id="playButton" data-act="toggle">▶</button>${btn('forward','+5s','flat')}${btn('next',ic('next'),'flat')}<button data-act="loop" class="${pref.loop?'hot':'flat'}" title="Lặp clip · Áp dụng cho Preview và Program" aria-label="Lặp clip" aria-pressed="${!!pref.loop}">${ic('loop')}</button>
${pick('speed',[.25,.5,.75,1,1.25,1.5,2].map(x=>[x,x.toFixed(2)+'×']),pref.speed)}<button data-act="mute" class="flat" aria-label="${volumeLabel(pg)} · Tắt/bật tiếng" aria-pressed="${ops.silent||(pg?!pref.volume:preview.muted)}">${volumeIcon(ops.silent||(pg?!pref.volume:preview.muted))}</button>${volumeSlider(pg)}</div>`;
const meter=()=>['L','R'].map(k=>`<div class="flex"><small>${k}</small><div class="meter"><i id="meter${k}"></i></div></div>`).join('');
let deviceRequest=0;
async function reloadDevices(manual=false){
 const key=++deviceRequest;
 const r=await api('devices');if(key!==deviceRequest)return;
 deviceList=r.devices;
 const current=deviceList.find(d=>d.uid===pref.uid);
 const select=root.querySelector('[data-key=uid]');
 if(select){
  const items=[['','Mặc định hệ thống'],...deviceList.map(d=>[d.uid,d.name])];
  if(pref.uid&&!current)items.push([pref.uid,'Thiết bị đã ngắt']);
  select.replaceChildren(...items.map(([value,name])=>new Option(name,value,false,value===pref.uid)));
  const pair=root.querySelector('[data-key=pair]');
  const count=Math.max(1,Math.floor((current?.channels||2)/2));
  if(current&&pref.pair>=count*2)pref.pair=0;
  if(pair)pair.replaceChildren(...Array.from({length:count},(_,i)=>new Option('Out '+(i*2+1)+'–'+(i*2+2),i*2,false,pref.pair===i*2)));
 }
 if(manual)notify('Đã tải lại · '+deviceList.length+' đầu ra'+(pref.uid&&!current?' · Thiết bị đã chọn đang ngắt kết nối':''),!!pref.uid&&!current)
}
const transforms=[
 ['x','Ngang','px',-8192,8192,1,0],['y','Dọc','px',-8192,8192,1,0],
 ['zoom','Zoom chung','%',1,450,1,100],['zoomX','Zoom ngang','%',1,450,1,100],
 ['zoomY','Zoom dọc','%',1,450,1,100],['angle','Xoay','°',-360,360,1,0]
];
const isZoom=key=>key.startsWith('zoom');
const transformSpec=key=>transforms.find(row=>row[0]===key);
function transformValue(key,value){
 const [,, ,min,max,step,initial]=transformSpec(key);
 const scale=isZoom(key)?100:1;
 const n=typeof value==='number'&&Number.isFinite(value)?value*scale:initial;
 return +clamp(Math.round(n/step)*step,min,max).toFixed(1)/scale
}
for(const [key] of transforms)pref[key]=transformValue(key,pref[key]);
function shownValue(key,value){return +(value*(isZoom(key)?100:1)).toFixed(1)}
function arrowField(scope,key,label,value,min,max,step,unit=''){
 return `<div class="imageNumber" data-image-number="${scope}-${key}">
 <input type="number" aria-label="${label}" data-image-field="${scope}" data-n="${key}" min="${min}" max="${max}" step="${step}" value="${value}">
 <span class="imageArrows">
 <button type="button" data-act="imageStep" data-n="${scope}/${key}/1" aria-label="Tăng ${label}" title="Tăng ${label}" ${value>=max?'disabled':''}>▴</button>
 <button type="button" data-act="imageStep" data-n="${scope}/${key}/-1" aria-label="Giảm ${label}" title="Giảm ${label}" ${value<=min?'disabled':''}>▾</button>
 </span></div>${unit?'<small>'+unit+'</small>':''}`
}
function updateNumber(scope,key,value){
 const wrap=root.querySelector('[data-image-number="'+scope+'-'+key+'"]');
 if(!wrap)return;
 const field=wrap.querySelector('input');
 field.value=value;
 const slider=wrap.closest('.clipField')?.querySelector('[data-clip-slider]');
 if(slider)slider.value=value;
 const [up,down]=wrap.querySelectorAll('button');
 up.disabled=value>=+field.max;down.disabled=value<=+field.min
}
function transformPanel(){
 const rows=transforms.map(([key,label,unit,min,max,step,initial])=>{
  const span=key==='angle'?360:Math.max(Math.abs(pref[key]),Math.min(8192,session?.options?.config?.[key==='x'?'w':'h']||pref[key==='x'?'w':'h']));
  return `<div class="moveLine"><span>${label}</span><input aria-label="${label}" data-slide="${key}" data-reset-value="${initial}" type="range" min="${isZoom(key)?min:-span}" max="${isZoom(key)?max:span}" step="1" value="${shownValue(key,pref[key])}">${arrowField('output',key,label,shownValue(key,pref[key]),min,max,step,unit)}</div>`
 }).join('');
 return '<details class="moveBox"><summary>Vị trí · Thu phóng · Xoay</summary>'+rows+'<div class="spread"><small>Kéo để chỉnh · Nhấp đúp để đặt lại</small>'+btn('resetTransform','Đặt lại')+'</div></details>'
}
function moveOutput(values){
 Object.assign(pref,values);
 for(const [key,value] of Object.entries(values)){
  const slider=root.querySelector('[data-slide="'+key+'"]');
  if(!slider)continue;
  const pos=shownValue(key,value);
  if(!isZoom(key)&&Math.abs(pos)>+slider.max){slider.min=-Math.abs(pos);slider.max=Math.abs(pos)}
  slider.value=pos;
  updateNumber('output',key,shownValue(key,value))
 }
 if(session){
  Object.assign(session.options.config,values);
  api('adjust',{transform:values,seq:session.seq}).catch(fail)
 }
 previewTransform()
}
root.addEventListener('dblclick',e=>{
 const line=transforms.find(([k])=>k===e.target.dataset.slide)
 if(line){moveOutput({[line[0]]:transformValue(line[0],undefined)});savePrefs()}
})

const gradeControls=[
 ['brightness','Độ sáng',-100,100,0,'%'],
 ['contrast','Tương phản',0,200,100,'%'],
 ['temperature','Nhiệt độ màu',-100,100,0,''],
 ['red','Red',0,255,255,''],
 ['green','Green',0,255,255,''],
 ['blue','Blue',0,255,255,'']
];
const defaultGrade=Object.fromEntries(gradeControls.map(([key,,,,value])=>[key,value]));
function gradeValue(key,value){
 const spec=gradeControls.find(([name])=>name===key);
 if(!spec)return;
 const [,,min,max,initial]=spec;
 return typeof value==='number'&&Number.isFinite(value)?clamp(Math.round(value),min,max):initial
}
pref.outputGrade=Object.fromEntries(gradeControls.map(([key])=>[key,gradeValue(key,pref.outputGrade?.[key])]));
function colorPanel(){
 const rows=gradeControls.map(([key,label,min,max,initial,unit])=>{
  const v=pref.outputGrade[key],id='grade-'+key;
  return `<div class="gradeRow grade-${key}" data-grade-row="${key}">
   <label for="${id}">${label}</label>
   <input type="range" data-grade-slider="${key}" data-reset-value="${initial}" aria-label="${label}" min="${min}" max="${max}" value="${v}">
   ${arrowField('grade',key,label,v,min,max,1)}
   ${key==='temperature'?'<small class="gradeTempHint"><span>Lạnh</span><span>Ấm</span></small>':''}</div>`
 }).join('');
 return '<details class="gradeBox"><summary>Màu đầu ra</summary><div class="gradeControls">'+rows+
  '<div class="spread gradeFooter"><small>Chỉ áp dụng cho màn hình ngoài</small>'+btn('resetGrade','Đặt lại')+'</div></div></details>'
}
function setGrade(values){
 pref.outputGrade={...pref.outputGrade,...values};
 for(const [key,value] of Object.entries(values)){
  const row=root.querySelector('[data-grade-row='+key+']');
  if(!row)continue;
  row.querySelector('input[type=range]').value=value;
  updateNumber('grade',key,value)
 }
 syncGrade()
}
let gradeBusy=false;
async function syncGrade(){
 const active=session,grade=pref.outputGrade;
 if(!active||pending||gradeBusy||status.route!=='Display'||active.options.config.grade===grade)return;
 gradeBusy=true;
 try{
  const result=await api('adjust',{grade,seq:active.seq});
  if(result.error)throw Error(result.error);
 }catch(e){fail(e)}
 finally{
  gradeBusy=false;
  if(session===active)active.options.config.grade=grade
 }
}
const fitModes=['Fit','Fill','Stretch'];
const neutralTransform=Object.fromEntries(transforms.map(([key,,,,,,initial])=>[key,initial/(isZoom(key)?100:1)]));
function normalizeClipLook(value){
 if(!value||typeof value!=='object')return undefined;
 const look=Object.fromEntries(transforms.map(([key])=>[key,transformValue(key,value[key])]));
 if(fitModes.includes(value.fit))look.fit=value.fit;
 if(value.grade&&typeof value.grade==='object'){
  look.grade=Object.fromEntries(gradeControls.map(([key])=>[key,gradeValue(key,value.grade[key])]))
 }
 return look
}
function clipSlider(scope,key,label,value,min,max,step,unit,initial){
 return `<div class="clipField"><span>${label}</span>
 <input type="range" aria-label="${label}" data-clip-slider="${scope}" data-reset-value="${initial}" data-n="${key}" min="${min}" max="${max}" step="${step}" value="${value}">
 ${arrowField(scope,key,label,value,min,max,step,unit)}</div>`
}
function clipFitMenu(fit){
 const choices=['',...fitModes];
 return '<details class="clipFitMenu"><summary>'+esc(fit||'Theo đầu ra')+'</summary><div>'+
  choices.map(value=>btn('chooseClipFit',value||'Theo đầu ra',value===(fit||'')?'hot':'',value)).join('')+
  '</div></details>'
}
function clipProperties(item){
 if(!item)return '';
 const look={...neutralTransform,...item.transform};
 const geometry=transforms.map(([key,label,unit,min,max,step,initial])=>
  clipSlider('clip',key,label,shownValue(key,look[key]),min,max,step,unit,initial)).join('');
 const colors=gradeControls.map(([key,label,min,max,initial,unit])=>
  clipSlider('clipGrade',key,label,look.grade?.[key]??initial,min,max,1,unit,initial)).join('');
 return '<details class="clipProperties" data-entry="'+playlist.indexOf(item)+'"><summary>Thuộc tính '+(item.still?'ảnh':'clip')+'</summary>'+
 '<div class="clipPropertyColumns"><section><h4>Vị trí · Thu phóng · Xoay</h4>'+
 clipFitMenu(look.fit)+'<div class="clipFieldGrid">'+geometry+'</div></section>'+
 '<section><h4>Màu '+(item.still?'ảnh':'clip')+'</h4><div class="clipFieldGrid">'+colors+'</div></section></div>'+
 '<div class="spread clipPropertyFoot"><small>Áp dụng cho mục đang chọn</small>'+btn('resetClip','Đặt lại')+'</div></details>'
}
let clipLookBusy=false;
async function syncClipLook(){
 const live=session;
 if(!live||pending||clipLookBusy||live.kind===4)return;
 const appearance=liveItem()?.transform;
 if(live.options.config.clip===appearance)return;
 clipLookBusy=true;
 try{
  const r=await api('adjust',{seq:live.seq,transform:{clip:appearance||{}}});
  if(r.error)throw Error(r.error)
 }catch(e){fail(e)}
 finally{
  if(session===live)live.options.config.clip=appearance;
  clipLookBusy=false
 }
}
const previewFilter=document.createElementNS('http://www.w3.org/2000/svg','svg');
previewFilter.setAttribute('width','0');previewFilter.setAttribute('height','0');
previewFilter.setAttribute('aria-hidden','true');
previewFilter.style.position='absolute';
previewFilter.innerHTML='<filter id="hsClipColor" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix"/></filter>';
document.body.append(previewFilter);
function previewTransform(){
 const node=mode===2&&!inspectingProgram&&!camView?(preview===webVideo?webVideo:pvImage):mode===3&&selected()?.still?root.querySelector('.center .screen img'):null;
 if(!node)return;
 const look={...neutralTransform,...selected()?.transform};
 const fit=look.fit||pref.fit;
 const {x,y,zoom,zoomX,zoomY,angle}=look;
 const canvas=session?.options.config||pref;
 node.style.objectFit=fit==='Fill'?'cover':fit==='Stretch'?'fill':'contain';
 node.style.transform=`translate(${x/(canvas.w||1920)*100}%, ${y/(canvas.h||1080)*100}%) rotate(${angle}deg) scale(${zoom*zoomX}, ${zoom*zoomY})`;
 const grade=look.grade;
 if(!grade||gradeControls.every(([key,,,,initial])=>grade[key]===initial)){node.style.filter='none';return}
 const exposure=1+grade.brightness/100,temp=grade.temperature/100,contrast=grade.contrast/100;
 const gains=[grade.red/255*(1+.22*temp),grade.green/255,grade.blue/255*(1-.22*temp)].map(gain=>gain*exposure);
 const matrix=gains.flatMap((gain,i)=>[0,1,2].map(j=>i===j?gain*contrast:0).concat(0,gain*.18*(1-contrast)));
 previewFilter.querySelector('feColorMatrix').setAttribute('values',[...matrix,0,0,0,1,0].join(' '));
 node.style.filter='url(#hsClipColor)'
}
function editImageValue(scope,key,raw,delta=0,persist=true){
 const item=mode===3?currentDoc():source();
 const spec=scope==='grade'||scope==='clipGrade'?gradeControls.find(row=>row[0]===key):transformSpec(key);
 if(!spec)return;
 const color=scope==='grade'||scope==='clipGrade';
 const geometry=scope==='output'||scope==='clip';
 if(!color&&!geometry)return;
 const sourceLook=scope==='output'?pref:scope==='grade'?pref.outputGrade:scope==='clip'?item?.transform||neutralTransform:item?.transform?.grade||defaultGrade;
 if(!sourceLook)return;
 const current=sourceLook[key]??(color?defaultGrade[key]:neutralTransform[key]);
 const scale=!color&&isZoom(key)?100:1;
 const stepped=raw??(current*scale+delta*(color?1:spec[5]));
 const value=color?gradeValue(key,stepped):transformValue(key,stepped/scale);
 if(scope==='output'){moveOutput({[key]:value});savePrefs();return}
 if(scope==='grade'){setGrade({[key]:value});savePrefs();return}
 if(!item)return;
 item.transform=scope==='clip'?{...neutralTransform,...item.transform,[key]:value}:{...neutralTransform,...item.transform,grade:{...defaultGrade,...item.transform?.grade,[key]:value}};
 updateNumber(scope,key,color?value:shownValue(key,value));
 previewTransform();if(persist)saveShow();syncClipLook()
}
function output(){
 const dev=deviceList.find(d=>d.uid===pref.uid),pairs=Array.from({length:Math.max(1,Math.floor((dev?.channels||2)/2))},(_,i)=>[i*2,'Out '+(i*2+1)+'–'+(i*2+2)]);
 return `<h3>Đầu ra hình</h3>${screenSettings()}
 ${seg('fit',['Fit','Fill','Stretch'],pref.fit)}
 ${session?outputButtons():''}
 ${transformPanel()}${colorPanel()}
 <details class="audioOutput"><summary>Đầu ra âm thanh</summary><div class="audioSettings"><div class="spread audioTitle">${btn('reloadDevices','↻ Tải lại','flat')}</div>${pick('uid',[['','Mặc định hệ thống'],...deviceList.map(d=>[d.uid,d.name]),...(!dev&&pref.uid?[[pref.uid,'Thiết bị đã ngắt']]:[])],pref.uid)}${pick('pair',pairs,pref.pair)}${meter()}
 <div class="spread">Bù trễ (ms) <div style="width:45%">${field('delay',pref.delay,-2000,2000)}</div></div>

 </div></details>

 `;
}
const row=(id,n,active,html,live=false)=>btn(id,html,'item '+(active?'sel ':'')+(live?'live':''),n);
let stillDoc=null;
let programImage=new Image(),requestedFrame=-1;
programImage.alt="";programImage.id="outMonitor";
function monitorUpdate(){
 if(!session||!ops.monitor)return;
 if(status.monitorCanvas){
  if(programImage!==status.monitorCanvas){
   if(programImage.isConnected)programImage.replaceWith(status.monitorCanvas);
   programImage=status.monitorCanvas;programImage.id='outMonitor'
  }
  return
 }
 programImage.style.visibility=status.black?'hidden':'visible';
 const id=status.frameID,seq=session.seq;
 if(!status.thumb||id===requestedFrame)return;
 requestedFrame=id;
 const next=new Image();
 next.onload=()=>{
  if(!session||!ops.monitor||seq!==session.seq||+programImage.dataset.frame>=id)return;
  next.id='outMonitor';next.alt='';next.dataset.frame=id;
  next.style.visibility=status.black?'hidden':'visible';
  if(programImage.isConnected)programImage.replaceWith(next);
  programImage=next
 };
 next.src='data:image/jpeg;base64,'+status.thumb
}
function clearMonitor(){
 if(programImage instanceof HTMLCanvasElement)programImage.width=1;
 requestedFrame=-1;programImage.removeAttribute('src');delete programImage.dataset.frame
}
const currentDoc=()=>mode===3&&stillDoc?stillDoc:docs[docIndex];
let playlist=[],filter='Tất cả',playMode=2,displays=[];
const still=x=>/\.(png|jpe?g)$/i.test(x?.path);
const isDoc=x=>Array.isArray(x?.pages);
const selected=()=>mode===3?currentDoc():videos[videoIndex];
const liveItem=()=>session?.doc||session?.item;
const nextItem=x=>{
 const list=ordered();return pref.loop?x:list[list.indexOf(x)+1]||(pref.repeatAll?list[0]:null)
};
const thumb=x=>isDoc(x)?(x.pages.length?tile(x,0).replace('<img','<img data-doc="'+playlist.indexOf(x)+'"'):''):('<img data-art="'+videos.indexOf(x)+'" alt="" '+(x.art?'src="'+x.art+'"':'')+'>');
const lengthLabel=x=>isDoc(x)?(x.still?durationFor(x)+' giây':x.pages.length+' trang'+(x.report?.renderer?' · '+x.report.renderer:'')):time(x.seconds);
const groups=[];
let targetGroup=null,queued=null,camView=false,cam=null,camDevices=[],camSlot=0;
const cams=Array(4).fill(null),letters='ABCD';
let pairSlot=1;
let camLayout='single',corner=0,ratio=.3;
const liveInput=c=>!!c&&(session?.options?.camera===c.uid||session?.options?.second?.camera===c.uid||session?.options?.cameraGrid?.some(t=>t?.camera===c.uid));
const partners=()=>cams.filter(c=>c&&c!==cam);
const otherCam=()=>['pip','split'].includes(camLayout)?partners().find(c=>c.slot===pairSlot)||partners()[0]:null;
const stageCams=()=>camLayout==='grid'?cams.filter(Boolean):[cam,otherCam()].filter(Boolean);
const members=g=>playlist.filter(x=>(x.group||null)===g);
const ordered=()=>[...groups,null].flatMap(playable);
const durationFor=(x,index)=>x?.pageSeconds?.[index]||x?.secondsPerPage||(x?.still?5:pref.interval);
Object.assign(paths,{camera:'M2 5h13v14H2z M15 10l7-4v12l-7-4z',lines:'M3 5h18M3 12h18M3 19h18',tiles:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'});
// Persist source paths and show settings only. Document handles, thumbnails,
// device streams, queued actions and live outputs belong to this process.
const showKey='hs-file.playlist.v1';
let storedShow='',showError='',restoring=false,showFocus=null,focusPage=0;
const playable=g=>members(g).filter(x=>!x.offline);
function entryData(x){
 return {path:x.path,group:groups.indexOf(x.group),in:x.in,out:x.out,transform:normalizeClipLook(x.transform),
  secondsPerPage:x.secondsPerPage,pageSeconds:x.pageSeconds,preferPowerpoint:x.preferPowerpoint}
}
const projectKeys=['next','loop','repeatAll','fade','fadeTime','speed','fit','zoom','zoomX','zoomY','angle','x','y','outputGrade'];
const playbackMode=()=>pref.loop?'one':pref.repeatAll?'all':pref.next?'next':'stop';
function projectJSON(){
 return JSON.stringify({version:1,signage:plan,groups:groups.map(g=>({uid:groupId(g),name:g.name,closed:!!g.closed,loop:!!g.loop})),
  items:playlist.map(entryData),focus:playlist.indexOf(showFocus),page:focusPage,target:groups.indexOf(targetGroup),
  settings:Object.fromEntries(projectKeys.map(k=>[k,pref[k]]))})
}
async function setPlayback(value){
 pref.loop=value==='one';pref.repeatAll=value==='all';pref.next=pref.repeatAll||value==='next';
 savePrefs();saveShow();
 if(preview===localPV)preview.loop=pref.loop;
 if(session&&!queued){
  session.advanced=false;
  if(value==='all'||value==='stop')session.group=null;
  if(session.kind===2){
   session.options.loop=pref.loop;
   await command('adjust',{loop:pref.loop,seq:session.seq});
   if(status.ended&&pref.loop)await command('play')
  }
 }
 draw()
}
function saveShow(){
 if(!native||restoring||showError==='invalid')return;
 if(!restoring&&mode>=2&&!camView&&!inspectingProgram&&selected()){
  showFocus=selected();focusPage=isDoc(showFocus)?page:0
 }
 try{
  const json=projectJSON();
  if(json===storedShow||(!storedShow&&!playlist.length&&!groups.length&&!plan.rules.length&&plan.home==='*'))return;
  localStorage.setItem(showKey,json);
  storedShow=json;showError=''
 }catch{showError='write';notify('Không thể tự lưu danh sách. Kiểm tra dung lượng lưu trữ.',true)}
}
function showState(){
 if(showError)return '<small class="warn">Không thể '+(showError==='invalid'?'đọc bản lưu':'tự lưu')+'</small>';
 if(restoring)return '<small>Đang khôi phục…</small>';
 return '<small class="savedShow" title="Tự lưu trên máy và khôi phục khi mở lại ứng dụng. Dùng Lưu dự án để tạo tệp riêng.">✓ Tự lưu</small>'
}
async function readEntry(path,preferPowerpoint=true){
 if(still({path})){
  await api('access',{path});
  return {path,still:true,id:path,pages:[true],layout:[],cache:{},skip:new Set(),images:[],media:[]}
 }
 if(!/\.(pptx?|docx?|pdf)$/i.test(path)){
  const info=await call('info',{path});
  if(!info.res||info.audioOnly)throw Error('Chọn file video');
  const needsProxy=window.hsWindows&&(info.video!=='H264'||/\.(avi|mkv|webm)$/i.test(path));
  const item={...info,path,needsProxy};
  if(window.hsWindows)await api('verifyClip',{path});
  else if(info.video==='DXV3'||info.needsProxy)await loadCompatible(item);
  return item
 }
 throw Error('Lite chỉ nhận video và ảnh PNG, JPG');
 const d=await native('document_open',{path,preferPowerpoint});
 Object.assign(d,{path,preferPowerpoint,cache:{},skip:new Set(),images:[],media:[],layout:[]});
 if(/\.pptx?$/i.test(path)){
  const failed=e=>{d.mediaError=String(e);return []};
  d.media=await native('document_media_info',{id:d.id}).catch(failed);
  d.layout=await native('slide',{id:d.id,index:0,op:'layout',edge:0}).catch(failed)
 }
 return d
}
function registerEntry(x){
 if(!isDoc(x))videos.push(x);
 else if(!x.still)docs.push(x)
}
async function reopenEntry(slot,path){
 const fresh=await readEntry(path,slot.preferPowerpoint!==false);
 if(!playlist.includes(slot))return;
 if(!isDoc(fresh)){
  if(slot.in>=fresh.seconds)delete slot.in;
  if(slot.out>fresh.seconds||slot.out<=(slot.in||0))delete slot.out
 }
 Object.assign(slot,fresh,{offline:false});
 registerEntry(slot)
}
function restorePreview(x){
 if(!x||camView||session)return;
 if(isDoc(x)){
  stillDoc=x.still?x:null;
  if(!x.still)docIndex=docs.indexOf(x);
  page=clamp(x===showFocus?focusPage:0,0,Math.max(0,x.pages.length-1));
  playMode=3
 }else{videoIndex=videos.indexOf(x);playMode=2}
 if(mode>=2)tab(playMode)
}
function validProject(data){
 return data?.version===1&&Array.isArray(data.groups)&&Array.isArray(data.items)&&
  data.groups.every(g=>typeof g?.name==='string')&&data.items.every(x=>typeof x?.path==='string'&&
   /\.(mp4|mov|m4v|mkv|avi|webm|png|jpe?g)$/i.test(x.path)&&
   (x.in==null||Number.isFinite(x.in)&&x.in>=0)&&(x.out==null||Number.isFinite(x.out)&&x.out>(x.in||0))&&
   (x.secondsPerPage==null||Number.isFinite(x.secondsPerPage)&&x.secondsPerPage>=.1&&x.secondsPerPage<=3600)&&
   (!x.transform||typeof x.transform==='object'&&Object.entries(x.transform).every(([k,v])=>
    k==='fit'?fitModes.includes(v):k==='grade'?v&&typeof v==='object'&&Object.values(v).every(Number.isFinite):!!transformSpec(k)&&Number.isFinite(v))))
}
async function projectAction(save){
 if(restoring||pending||loading)throw Error('Chờ tải tệp xong');
 saveShow();
 if(save){
  const file=await api('saveProject',{project:projectJSON()});
  if(file)notify('Đã lưu · '+file);return
 }
 if(session||running)throw Error('Hãy dừng Program trước khi mở dự án khác');
 const result=await api('openProject');if(!result)return;
 const data=JSON.parse(result.data);
 if(!validProject(data))throw Error('Dự án HS File Lite không hợp lệ');
 if(session||pending||restoring||loading)throw Error('Đang phát hoặc tải tệp');
 if(storedShow&&storedShow!==result.data)localStorage.setItem(showKey+'.previous',storedShow);
 localStorage.setItem(showKey,result.data);
 preview.pause();closePV();activePreview=null;previewVersion++;inspectingProgram=camView=false;
 playlist=[];groups.length=0;videos=[];docs=[];stillDoc=showFocus=targetGroup=queued=null;
 videoIndex=docIndex=page=0;filter='Tất cả';showError='';mode=playMode=2;quarantined.clear();
 const settings=data.settings||{};
 for(const k of projectKeys){
  const v=settings[k];
  if(['loop','repeatAll','next'].includes(k)&&typeof v==='boolean'||k==='fit'&&['Fit','Fill','Stretch'].includes(v)||
   Number.isFinite(v)&&(!!transformSpec(k)||k==='speed'&&v>=.25&&v<=2||
    k==='fade'&&v>=0&&v<=30||k==='fadeTime'&&v>=.05&&v<=30))pref[k]=transformSpec(k)?transformValue(k,v):v
 }
 if(settings.outputGrade&&typeof settings.outputGrade==='object')setGrade(Object.fromEntries(gradeControls.map(([key])=>[key,gradeValue(key,settings.outputGrade[key])])));
 savePrefs();await restoreShow();
 syncTransitionControls();
 if(!playlist.some(x=>x.offline))notify('Đã mở · '+result.file)
}
async function restoreShow(){
 let data;
 try{
  storedShow=localStorage.getItem(showKey)||'';
  if(!storedShow)return;
  data=JSON.parse(storedShow);
  if(data.version!==1||!Array.isArray(data.items)||!Array.isArray(data.groups)||
   !data.items.every(x=>typeof x?.path==='string')||!data.groups.every(g=>typeof g?.name==='string'))throw Error();
 }catch{showError='invalid';notify('Không đọc được danh sách cũ. Bản lưu vẫn được giữ.',true);return}
 plan=safePlan(data.signage);
 groups.push(...data.groups.map(g=>({uid:typeof g.uid==='string'?g.uid:undefined,name:g.name,closed:!!g.closed,loop:!!g.loop})));
 targetGroup=groups[data.target]||null;
 const slots=data.items.map(x=>({path:x.path,group:groups[x.group]||null,offline:'loading',
  in:x.in,out:x.out,transform:normalizeClipLook(x.transform),preferPowerpoint:x.preferPowerpoint,secondsPerPage:x.secondsPerPage,pageSeconds:x.pageSeconds}));
 playlist.push(...slots);
 showFocus=slots[data.focus]||null;focusPage=data.page||0;
 restoring=true;
 for(const slot of slots){
  try{await reopenEntry(slot,slot.path)}
  catch(e){slot.offline='missing';if(ads())logEvent('skip',slot.path+' · '+e)}
 }
 restoring=false;
 const missing=slots.filter(x=>x.offline).length;
 const chosen=showFocus&&!showFocus.offline?showFocus:ordered()[0];
 if(slots.length)notify(missing?'Có '+missing+' tệp chưa mở được. Nhấn vào tệp để tìm lại.':'Đã khôi phục '+slots.length+' mục',!!missing);
 restorePreview(chosen);
 if(mode)draw()
}
function missingMenu(x){
 const i=playlist.indexOf(x),anchor=one('.rail [data-act=offline][data-n="'+i+'"]');
 if(!anchor||x.offline==='loading')return;
 pop('<b>Không mở được tệp</b><small style="overflow-wrap:anywhere">'+esc(x.path)+'</small>'+
  btn('retryEntry','Thử lại','',i)+btn('linkEntry','Chọn lại tệp…','hot',i)+btn('forgetEntry','Bỏ khỏi danh sách','',i),anchor)
}
window.addEventListener('pagehide',saveShow);
root.addEventListener('change',()=>queueMicrotask(saveShow));

const railViews=[
 ['large','tiles','Ảnh lớn'],['compact','lines','Danh sách gọn'],
 ['two','twoColumns','Hai cột'],['three','threeColumns','Ba cột']
];
Object.assign(paths,{
 twoColumns:'M3 4h18v16H3zM12 4v16',
 threeColumns:'M2 4h20v16H2zM9 4v16M15 4v16'
});
const railView=()=>railViews.some(([key])=>key===pref.railView)?pref.railView:pref.compact?'compact':'large';
function rail(){
 const view=railView();
 const grid=view==='two'||view==='three';
 const modes=railViews.map(([key,icon,label])=>`<button data-act="railView" data-n="${key}" class="${view===key?'hot':''}" title="${label}" aria-label="${label}" aria-pressed="${view===key}">${ic(icon)}</button>`).join('');
 const renderItems=list=>list.filter(x=>x.offline||filter==='Tất cả'||isDoc(x)===(filter==='Slide')).map((x,i)=>{
  const marker='<small class="ordinal">'+pad(i+1)+'</small>';
  const dense=view==='compact',card=dense?'denseRow':grid?'tileRow':'';
  const classes=card;
  if(x.offline){
   const caption=x.offline==='loading'?'Đang mở…':'Tìm lại';
   return btn('offline',marker+'<span class="railThumb">'+ic('folder')+'</span><b>'+esc(base(x.path))+'</b><small class="railDuration">'+caption+'</small>','item offline '+classes,playlist.indexOf(x))
  }
  const desc=esc(lengthLabel(x)),name=esc(base(x.path));
  const image=thumb(x);
  const length=isDoc(x)?desc.split(' · ')[0]:desc.replace(/^00:/,'');
  const details=card?'<span class="railThumb">'+(image||ic('slides'))+'</span><b title="'+name+'">'+name+'</b><small class="railDuration">'+length+'</small>':image+'<div><b title="'+name+'">'+name+'</b><small>'+desc+'</small></div>';
  return btn('cue',marker+details,'item '+classes+(!camView&&x===selected()?' sel':'')+(x===liveItem()?' live':''),playlist.indexOf(x))
 }).join('');
 const items=g=>renderItems(members(g));
 const folders=groups.map((g,i)=>{
  const playing=session?.group===g;
  return '<section class="playlistGroup tint-'+(i%4)+' '+(targetGroup===g?'chosen':'')+'"><div class="groupHead '+(targetGroup===g?'chosen':'')+'" data-group="'+i+'">'+
   btn('fold',(g.closed?'▸ ':'▾ ')+ic('folder')+'<b class="ell">'+esc(g.name)+'</b>','flat',i)+
   '<small data-group-status class="'+(playing?'red':'')+'" '+(!playing&&queued!==g?'hidden':'')+'>'+(playing?'●':'Tiếp')+'</small>'+
   '<button data-act="runGroup" data-n="'+i+'" class="folderPlay folderIcon" title="Phát thư mục" aria-label="Phát thư mục">'+ic('play')+'</button>'+
   '<button data-act="repeatGroup" data-n="'+i+'" class="folderIcon '+(g.loop?'hot':'')+'" title="Lặp thư mục" aria-label="Lặp thư mục" aria-pressed="'+!!g.loop+'">'+ic('loop')+'</button>'+
   btn('inGroup','＋','flat',i)+btn('groupMenu','•••','flat',i)+'</div>'+
   (g.closed?'':'<div class="groupItems">'+items(g)+'</div>')+'</section>'
 }).join('');
 const current=selected();
 return '<div class="col rail" style="--digits:'+Math.max(3,String(playlist.length).length+1)+'ch">'+title('Danh sách phát',showState()+'<div class="segments railModes" role="group" aria-label="Chế độ danh sách">'+modes+'</div>')+
 pick('playback',[['stop','Dừng khi hết file'],['next','Phát tiếp'],['one','Lặp một file'],['all','Lặp danh sách']],playbackMode())+
 '<div class="railTools">'+btn('add','＋ Thêm')+btn('groupNew',ic('folder')+' Thư mục')+'</div>'+
 '<div class="list view-'+view+'">'+folders+
 (groups.length?btn('ungrouped','Ngoài thư mục','flat '+(!targetGroup?'cyan':'')):'')+ '<div class="railUngrouped">'+items(null)+'</div></div>'+
 '<div class="railEdit">'+pick('fileFilter',['Tất cả','Video','Slide'],filter)+
 (current&&!camView?btn('up','↑')+btn('down','↓')+btn('remove','Bỏ'):'')+'</div>'+
 '</div>'
}
function pop(content,anchor){
 by('showPop')?.remove();
 const el=document.createElement('div');el.id='showPop';el.innerHTML=content;root.append(el);
 const r=anchor.getBoundingClientRect();
 el.style.left=Math.max(5,Math.min(r.left,innerWidth-el.offsetWidth-8))+'px';
 el.style.top=Math.max(5,Math.min(r.bottom,innerHeight-el.offsetHeight-8))+'px';
 return el
}
function folderForm(g){
 const el=pop('<b>'+(g?'Đổi tên':'Tạo thư mục')+'</b><input maxlength="80" placeholder="Tên thư mục"><div class="flex">'+btn('closePop','Hủy')+btn('saveGroup','Lưu','hot')+'</div>',one('[data-act=groupNew]'));
 const input=el.querySelector('input');input.value=g?.name||'';input.focus();input.select();
 el.querySelector('[data-act=saveGroup]').onclick=e=>{
  e.stopPropagation();const name=input.value.trim();if(!name)return input.focus();
  if(!g){g={loop:false};groups.push(g)}
  g.name=name;g.closed=false;targetGroup=g;el.remove();draw();one('.rail .list').scrollTop=one('[data-group="'+groups.indexOf(g)+'"]').offsetTop-one('.rail .list').offsetTop
 };
 input.onkeydown=e=>{if(e.key==='Enter')el.querySelector('[data-act=saveGroup]').click()}
}
function groupMenu(i,anchor){
 const g=groups[i];
 pop('<b class="ell">'+esc(g.name)+'</b>'+btn('runGroup','▶ Phát ngay','',i)+btn('queueGroup',queued===g?'Hủy phát tiếp theo':'Phát tiếp theo','',i)+
 btn('onceGroup','Dừng sau khi phát hết thư mục','',i)+btn('inGroup','Thêm tệp vào thư mục','',i)+btn('renameGroup','Đổi tên','',i)+btn('dissolve','Bỏ thư mục, giữ tệp','',i),anchor)
}
function moveItem(x,g,before){
 if(x===before)return;
 if(session?.group&&x===liveItem())throw Error('Không di chuyển mục đang phát trong thư mục');
 playlist.splice(playlist.indexOf(x),1);
 x.group=g;targetGroup=g;if(g)g.closed=false;
 playlist.splice(before?playlist.indexOf(before):playlist.length,0,x);draw()
}
async function removeEntry(item){
 if(!item||!playlist.includes(item))return;
 if(liveItem()===item||pending)throw Error('Hãy chuyển Program sang nguồn khác trước');
 if(docs.includes(item)){
  if(exporting||videos.some(x=>x.path.includes('/hs-document-'))||music.some(x=>x.path.includes('/hs-document-')))throw Error('Tài liệu đang được dùng');
  await native('document_close',{ids:[item.id]})
 }
 const index=playlist.indexOf(item);
 if(index<0)return;
 const current=selected(),video=videos[videoIndex],doc=docs[docIndex];
 playlist.splice(index,1);
 const vi=videos.indexOf(item),di=docs.indexOf(item);
 if(vi>=0)videos.splice(vi,1);
 if(di>=0)docs.splice(di,1);
 videoIndex=Math.max(0,videos.indexOf(video));
 docIndex=Math.max(0,docs.indexOf(doc));
 if(stillDoc===item)stillDoc=null;
 if(showFocus===item){showFocus=null;focusPage=0}
 if(current===item){
  const replacement=playlist.slice(index).find(x=>!x.offline)||playlist.slice(0,index).reverse().find(x=>!x.offline);
  if(replacement){cue(replacement);return}
  page=0;preview.pause()
 }
 draw()
}
root.oncontextmenu=e=>{
 const h=e.target.closest('[data-group]'),b=e.target.closest('.item[data-act=cue],.item[data-act=offline]');
 const pageButton=e.target.closest('.pageStrip [data-act=page]');
 if(pageButton){
  e.preventDefault();
  const d=currentDoc(),index=+pageButton.dataset.n;
  const el=pop('<b>Thời lượng trang '+(index+1)+'</b><label>Giây <input type="number" min="1" max="3600" value="'+durationFor(d,index)+'"></label>'+btn('resetSeconds','Dùng thời lượng chung'),pageButton);
  const input=el.querySelector('input');
  input.onchange=()=>{d.pageSeconds??={};input.value=d.pageSeconds[index]=clamp(+input.value||1,1,3600);saveShow()};
  el.querySelector('button').onclick=e=>{e.stopPropagation();if(d.pageSeconds)delete d.pageSeconds[index];saveShow();el.remove()};
  return
 }
 if(!h&&!b)return;
 e.preventDefault();e.stopPropagation();
 if(h&&!b)return groupMenu(+h.dataset.group,h);
 const x=playlist[+b.dataset.n];
 const el=pop('<b class="ell">'+esc(base(x.path))+'</b>'+(isDoc(x)?'<label>Giây mỗi '+(x.still?'ảnh':'trang')+' <input type="number" min="1" max="3600" value="'+durationFor(x)+'"></label>':'')+
 '<small>Chuyển đến</small>'+groups.map((g,i)=>btn('moveTo',esc(g.name),'',i)).join('')+btn('moveTo','Ngoài thư mục','',-1)+btn('removeEntry','Xóa khỏi danh sách','danger',playlist.indexOf(x)),b);
 el.querySelector('input')?.addEventListener('change',e=>{x.secondsPerPage=clamp(+e.target.value||1,1,3600);e.target.value=x.secondsPerPage;if(x.still){const readout=b.querySelector('.railDuration')||b.querySelector(':scope > div > small');if(readout)readout.textContent=lengthLabel(x);saveShow()}});
 el.querySelectorAll('[data-act=moveTo]').forEach(t=>t.onclick=e=>{e.stopPropagation();el.remove();try{moveItem(x,groups[t.dataset.n]||null)}catch(err){fail(err)}})
};
let dragItem;
document.addEventListener('pointerdown',e=>{
 if(!e.target.closest('#showPop'))by('showPop')?.remove();
 const b=e.target.closest('.rail [data-act=cue]');
 if(b&&e.button===0)dragItem={x:playlist[b.dataset.n],y:e.clientY}
});
function dropTarget(t){
 const h=t?.closest('[data-group],[data-act=ungrouped],.rail [data-act=cue]');
 if(!h)return;
 const before=h.dataset.act==='cue'?playlist[+h.dataset.n]:null;
 return {h,g:groups[h.dataset.group]||before?.group||null,before}
}
root.ondragstart=e=>{if(e.target.closest('.rail'))e.preventDefault()};
document.addEventListener('pointermove',e=>{
 if(!dragItem||!(e.buttons&1))return;
 if(Math.abs(e.clientY-dragItem.y)>5)dragItem.moved=true;
 if(dragItem.moved){one('.dropHere')?.classList.remove('dropHere');dropTarget(document.elementFromPoint(e.clientX,e.clientY))?.h.classList.add('dropHere')}
});
document.addEventListener('pointerup',e=>{
 const drag=dragItem;dragItem=null;one('.dropHere')?.classList.remove('dropHere');
 if(!drag?.moved)return;
 const dst=dropTarget(document.elementFromPoint(e.clientX,e.clientY));
 if(dst)try{moveItem(drag.x,dst.g,dst.before)}catch(err){fail(err)}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')by('showPop')?.remove()});
async function runGroup(g){
 const first=playable(g)[0];
 if(!first)throw Error('Thư mục trống');
 if(pending)throw Error('Đang chuyển nguồn');
 g.closed=false;
 await playMember(first,g,0);
 if(session?.group===g){queued=null;notify('Đang phát thư mục · '+g.name)}
 draw()
}
function playMember(x,g,index){
 return isDoc(x)?take(3,index,x,true,g):take(2,videos.indexOf(x),null,true,g)
}
async function followGroup(delta){
 const s=session,g=s.group,x=liveItem();
 if(s.doc&&s.doc.pages[s.page+delta])return playMember(x,g,s.page+delta);
 const list=g?playable(g):[x];
 let next=list[list.indexOf(x)+delta];
 if(!next&&delta>0&&queued)return runGroup(queued);
 if(!next&&pref.repeatAll&&!g?.loop)return stepItem(delta,true);
 if(!next&&g?.loop)next=delta>0?list[0]:list.at(-1);
 if(!next){if(delta>0)await stop();return}
 return playMember(next,g,delta>0?0:(next.pages?.length||1)-1)
}
function captureDock(){
 return '<div class="captureDock"><b>Nguồn Capture</b><div class="camSlots">'+cams.map((c,i)=>{
  const label=letters[i],live=c&&liveInput(c);
  return c?btn('cameraPV','<img class="camPic" data-slot="'+i+'"><b>'+label+' · '+esc(c.name)+'</b><small id="signal'+i+'"></small>',live?'camLive':camView&&cam===c?'camPV':'',i):btn('pickCam','＋ Capture '+label,'cyan',i)
 }).join('')+'</div></div>'
}
function paintCamera(){
 for(const c of cams){
  if(!c)continue;
  const el=by('signal'+c.slot);
  if(!el)continue;
  const state=c.ready?'Có tín hiệu':c.error?'Lỗi':Date.now()-c.start>5000?'Mất tín hiệu':'Đang kết nối';
  el.textContent=liveInput(c)&&c.ready?'● Program':state;
  el.style.color=c.ready?liveInput(c)?'#ff7777':'#68e7ac':'#ffc875';
  for(const im of root.querySelectorAll('.camPic[data-slot="'+c.slot+'"]'))if(c.src&&im.dataset.id!==String(c.id)){im.src=c.src;im.dataset.id=c.id}
  if(cam===c&&by('camInfo')){
   by('camInfo').textContent=c.error||state+(c.ready?' · '+c.w+'×'+c.h+(c.fps?' · '+c.fps+' fps':''):'');
   transformCapture()
  }
 }
}
async function pollCamera(){
 if(mode<2)return;
 await Promise.all(cams.map(async c=>{
  if(!c||c.busy)return;
  c.busy=true;
  try{
   const compact=!camView||!stageCams().includes(c);
   const r=await api('cameraStatus',{slot:c.slot,last:c.id||0,compact,grid:camLayout==='grid'});
   if(cams[c.slot]!==c||r.uid!==c.uid)return;
   if(r.thumb)c.src='data:image/jpeg;base64,'+r.thumb;
   Object.assign(c,r)
  }finally{c.busy=false}
 }));paintCamera()
}
function cameraTransform(c=cam){
 const pos=pref.captureOffsets?.[c.uid];
 return {cameraZoom:clamp(Number(pref.captureZooms?.[c.uid])||1,.25,4),cameraX:pos?.x||0,cameraY:pos?.y||0}
}
function transformCapture(){
 const stage=by('camStage');if(!stage)return;
 const cfg=configure(),k=Math.min(stage.parentNode.clientWidth/cfg.w,stage.parentNode.clientHeight/cfg.h);
 stage.style.width=cfg.w*k+'px';stage.style.height=cfg.h*k+'px';
 const split=camLayout==='split',grid=camLayout==='grid';
 for(const c of stageCams()){
  if(!c)continue;
  const im=stage.querySelector('[data-slot="'+c.slot+'"]');if(!im)continue;
  im.style.visibility=grid&&!c.ready?'hidden':'visible';
  const r=(grid||split)?.5:c===cam?1:ratio;
  const {cameraZoom:z,cameraX:x,cameraY:y}=cameraTransform(c);
  Object.assign(im.parentNode.style,{width:r*100+'%',height:r*100+'%',
   left:(grid?c.slot%2*50:split?(c===cam?0:50):c===cam?0:corner&1?3:97-r*100)+'%',
   top:(grid?Math.floor(c.slot/2)*50:split?25:c===cam?0:corner&2?3:97-r*100)+'%'});
  im.style.objectFit=cfg.fit==='Stretch'?'fill':cfg.fit==='Fill'?'cover':'contain';
  im.style.transform='translate('+x*k*r+'px,'+y*k*r+'px) scale('+z+')'
 }
}
function cameraLayoutControls(){
 const other=otherCam();
 return '<div class="flex wrap camLayout"><div class="segments">'+
 [['single','Đơn'],['pip','PiP'],['split','Chia đôi'],['grid','2×2']].map(([key,name])=>btn('layoutCam',name,camLayout===key?'hot':'',key)).join('')+'</div>'+
 (other?btn('pairCam','+ '+letters[other.slot]):'')+
 (other&&camLayout==='pip'?btn('cornerCam',['↘','↙','↗','↖'][corner])+btn('sizeCam',Math.round(ratio*100)+'%'):'')+'</div>'
}
function cameraEdit(t,commit){
 if(!cam)return;
 const fields=['captureZoom','captureX','captureY'].map(by);
 const old=cameraTransform();
 if(!t){
  fields.forEach((f,i)=>f.value=i?0:100)
 }else if(!t.value||!t.validity.valid){
  if(!commit)return;
  t.value=t.value?clamp(Math.round(+t.value),+t.min,+t.max):[Math.round(old.cameraZoom*100),old.cameraX,old.cameraY][fields.indexOf(t)]
 }
 const [z,x,y]=fields.map(f=>Number(f.value));
 pref.captureZooms={...pref.captureZooms,[cam.uid]:z/100};
 pref.captureOffsets={...pref.captureOffsets,[cam.uid]:{x,y}};
 transformCapture();savePrefs();
 if(liveInput(cam)){
  const values=cameraTransform();
  const opt=session.options;
  Object.assign(opt.cameraGrid?.[cam.slot]||(opt.camera===cam.uid?opt:opt.second),values);
  api('adjust',{...values,cameraId:cam.uid}).catch(fail)
 }
}
function cameraDesk(){
 const {cameraZoom:z,cameraX:x,cameraY:y}=cameraTransform(),cut=pref.captureMode==='cut';
 const num=(id,title,value,min=-8192,max=8192)=>'<label>'+title+' <input data-cam-number id="capture'+id+'" type="number" step="1" min="'+min+'" max="'+max+'" value="'+value+'"></label>';
 return '<div class="grid showDesk">'+rail()+'<div class="col center">'+heading(letters[cam.slot]+' · '+cam.name)+
 '<div class="screen"><div id="camStage">'+stageCams().map(c=>'<div><img '+(c===cam?'id="captureImage" ':'')+'class="camPic" data-slot="'+c.slot+'"></div>').join('')+'</div></div><small id="camInfo"></small>'+
 cameraLayoutControls()+
 '<div class="flex wrap camScale">'+num('Zoom','Zoom %',Math.round(z*100),25,400)+num('X','X',x)+num('Y','Y',y)+btn('camReset','Đặt lại')+'</div>'+
 '<div class="flex wrap camTransition"><b>TAKE Capture</b><div class="segments">'+btn('camCut','Cut',cut?'hot':'')+btn('camFade','Fade',cut?'':'hot')+'</div>'+
 (cut?'':field('captureFade',pref.captureFade,.1,10,.1)+' giây')+'</div>'+
 '<div class="flex wrap">'+btn('cameraBack','← Danh sách')+btn('pickCam','Đổi nguồn','',cam.slot)+btn('cameraOff','Ngắt Capture')+'</div></div>'+monitor()+'</div>'
}
async function takeCamera(){
 const primary=camLayout==='grid'&&!cam?.ready?cams.find(c=>c?.ready):cam;
 if(!primary?.ready)throw Error('Capture chưa có tín hiệu');
 if(pending)return;
 pending=true;
 const other=otherCam();
 if(['pip','split'].includes(camLayout)&&!other?.ready){pending=false;throw Error('Cần hai nguồn Capture có tín hiệu')}
 const version=++takeVersion,title=camLayout==='grid'?'Capture 2×2 · '+cams.filter(c=>c?.ready).map(c=>letters[c.slot]).join(' '):letters[cam.slot]+' · '+cam.name+(other?' + '+other.name:'');
 try{
  const options={camera:primary.uid,...cameraTransform(primary),title,config:configure(),fade:pref.captureMode==='cut'?0:pref.captureFade};
  if(camLayout==='grid')options.cameraGrid=cams.map(c=>c?.ready?{camera:c.uid,...cameraTransform(c)}:null);
  if(other)options.second={camera:other.uid,...cameraTransform(other),layout:camLayout,corner,ratio};
  const r=await command('take',options);
  if(version!==takeVersion)return;
  queued=null;session={kind:4,title,seq:r.seq,at:Date.now(),options};notify('Program · '+title);
  draw()
 }finally{pending=false}
}
function cue(x){
 resumeFollow=false;
 if(!x||x.offline)return;
 if(restoring){showFocus=x;focusPage=0}
 camView=false;targetGroup=x.group||null;
 if(filter!=='Tất cả'&&isDoc(x)!==(filter==='Slide'))filter='Tất cả';
 preview.pause();inspectingProgram=false;
 if(isDoc(x)){stillDoc=x.still?x:null;if(!x.still)docIndex=docs.indexOf(x);page=0;x.track=undefined;tab(3)}
 else{videoIndex=videos.indexOf(x);tab(2)}
}
let resumeFollow=false;
function independentButton(){
 return '<button class="independentPreview '+(pref.independentPreview?'hot':'')+'" data-act="independentPreview" aria-pressed="'+!!pref.independentPreview+'" title="Bật để Preview chỉ đổi khi bạn chọn clip">Preview độc lập</button>'
}
// Keep the actual controls mounted while the native select menu is open.
function editingClip(){
 return !!root.querySelector('.clipProperties[open],#showPop')
}
function heading(name,pg=false){
 return '<div class="spread cueHead">'+btn('pv','● Preview',pg?'flat':'flat cyan')+'<h2 class="ell stretch">'+esc(name||'')+'</h2>'+independentButton()+btn('take','TAKE →','hot')+'</div>'
}
function coming(){
 const x=nextItem(selected());
 return x?'<div class="flex coming"><b>Tiếp theo</b>'+thumb(x)+btn('cue',esc(base(x.path))+' · '+lengthLabel(x),'flat ell',playlist.indexOf(x))+'</div>':'<div class="flex coming vacant" aria-hidden="true"></div>'
}
async function scanDisplays(){
 const next=(await api('screens')).screens.filter(d=>!d.main);
 const changed=JSON.stringify(next)!==JSON.stringify(displays);
 displays=next;
 if(mode>=2&&pref.route==='Màn hình'){
  queueOutputConfig();
  if(changed)draw()
 }
}
function outputButtons(){
 return status.route==='Display'?btn('detach','Ngắt màn hình','wide'):''
}
function outputRate(hz=60){return Math.min(hz||60,pref.outputFPS||60)}
function measuredOutput(){
 return session&&status.route==='Display'&&Number.isFinite(status.outputFPS)?String(status.outputFPS):'—'
}
function fpsSettings(){
 return '<label class="spread rateLine">Giới hạn FPS '+pick('outputFPS',[[0,'Tự động'],...[24,25,30,50,60].map(n=>[n,n+' fps'])],pref.outputFPS)+'</label>'
}
function screenSettings(){
 const d=outputDisplay(),preferred=ads()?ops.wall:pref.display;
 const choices=[['',ads()&&ops.autoDisplay?'Tự chọn màn hình ngoài':'Chọn màn hình ngoài'],...displays.map((x,i)=>[x.id,'Màn hình '+(i+2)+' · '+x.name])];
 if(preferred&&!displays.some(x=>x.id===preferred))choices.push([preferred,'Màn hình đã chọn đang ngắt']);
 return '<div class="flex">'+pick('display',choices,preferred)+btn('screens','↻')+'</div>'+
 (d?'<small>'+esc(d.name)+' · '+d.w+' × '+d.h+' · '+(d.hz||d.fps)+' Hz</small>':'<small class="warn">Chưa chọn màn hình ngoài</small>')+fpsSettings()
}
function monitor(){
 const pg=session?.kind===2;
 return '<div class="outputs"><div class="pinned"><div class="spread">'+btn(pg?'pg':'monitor','● Program','flat red')+'<b id="onAir"></b></div>'+
 '<div class="monitor '+(session?(ops.monitor?'active':'active quiet'):'')+'">'+(session?'<img id="outMonitor" alt="">':'Chưa phát')+'</div>'+
 '<div class="spread monitorSetting"><span id="renderReading">Render —</span><label>Monitor Program '+pick('monitorRate',[[0,'Tắt'],...[5,10,15,30].map(n=>[n,n+' fps'])],ops.monitor)+'</label></div>'+
 '<input hidden id="pgSeek" type="range" min="0" max="1" step="0.000001" value="0" aria-label="Tua Program" title="Tua Program">'+
 '<div class="spread"><b class="ell">'+esc(session?.title||'')+'</b><small id="pgTime"></small></div>'+
 (session&&!session.blackout?'<div class="flex quick">'+(btn('livePrev','◀')+btn('liveToggle',status.paused||status.ended?'Phát':'Dừng tạm')+btn('liveNext','▶'))+btn('black','Màn đen',status.black?'danger':'')+'</div><div class="spread programVolume"><small>Âm lượng Program</small>'+volumeSlider(true,'pgVol')+'</div>':'')+
 '</div><div class="col side">'+output()+'</div></div>'
}
function fxControls(){
 return '<span class="fxEdit">'+pick('videoMode',['Cut','Fade'],pref.fade?'Fade':'Cut')+
 '<label title="Thời gian Fade">'+field('fadeTime',pref.fadeTime,.05,30,.01)+' s</label></span>'
}
function trimFields(v){
 return '<span class="trimFields" title="Tính bằng giây · Enter hoặc rời ô để áp dụng">In '+field('in',v.in||0,0,v.seconds,'any')+' Out '+field('out',v.out||+v.seconds.toFixed(3),0,Math.max(v.seconds,+v.seconds.toFixed(3)),'any')+' s '+btn('resetTrim','Reset')+'</span>'
}
function deck(){
 const v=videos[videoIndex],pg=inspectingProgram&&session,cur=pg?session.item:v;
 return `<div class="grid showDesk">${rail()}<div class="col center">${pg?'<div class="spread cueHead"><b class="red">● Program</b><h2 class="ell stretch">'+esc(session.title)+'</h2>'+btn('pv','← Preview','hot')+'</div>':heading(base(v?.path))}
 <div class="screen" id="display">${pg?'<img id="program" alt="Program">':v?'':empty('play','Thả video hoặc ảnh PNG, JPG')}</div>
 <div class="spread"><small class="ell">${cur?.res?esc('Nguồn · '+cur.video+' · '+cur.res+' · '+Number(cur.fps).toFixed(2)+' fps'):''}</small><b id="clock5" title="Nhấn để nhập giờ:phút:giây" tabindex="0" role="button"></b></div>
 ${transport(pg)}
 ${v&&!pg?'<div class="flex wrap trim">'+trimFields(v)+'</div>':''}
 ${!pg&&v?clipProperties(v):''}${coming()}</div>${monitor()}</div>`;

}
const formats={wav:['16','24','32'],aiff:['16','24'],flac:['16','24'],mp3:['128','192','256','320'],m4a:['128','192','256'],opus:['96','128','160','192']};
const folder=k=>btn(k,ic('folder')+'<span class="ell">'+esc(pref[k]||'Chọn thư mục')+'</span>','wide');
function audioPanel(){
 const a=music[audioIndex],f=pref.format;
 return `<div class="grid music"><div class="col"><div class="tracks"><div class="track muted"><span>#</span><span>Tên file</span><span>Nguồn</span><span>Thời lượng</span><span>Trạng thái</span></div>
 ${music.map((x,i)=>btn('track',`<span>${i+1}</span><b class="ell">${esc(base(x.path))}</b><span class="ell muted">${esc(x.path)}</span><span>${time(x.duration_sec)}</span><span id="job${i}" class="ell">${x.error?'Lỗi':'Chờ'}</span>`,'track '+(audioIndex===i?'sel':''),i)).join('')||empty('sound','Thả nhạc hoặc video để tách tiếng')}</div>
 ${a?`<div class="spread"><b class="ell">${esc(base(a.path))}</b><small>${esc(a.format)} · ${a.sample_rate/1000} kHz · ${a.channels} kênh</small><b id="clock5" title="Nhấn để nhập giờ:phút:giây" tabindex="0" role="button"></b></div>${transport()}<div class="flex">${btn('compare',a.comparing?'Nghe bản gốc':'Nghe bản xuất')}${btn('remove','Bỏ khỏi danh sách')}${btn('clear','Xóa danh sách')}</div>`:''}
 </div><div class="col side"><h2>Thiết lập xuất</h2>${seg('format',['WAV','AIFF','FLAC','MP3','M4A','Opus'],f==='opus'?'Opus':f.toUpperCase(),'format')}
 ${label('Chất lượng',pick('quality',[['original','Gốc'],...formats[f].map(q=>[q,q+(+q<=32?' bit':' kbps')])],pref.quality))}
 ${label('Tần số mẫu',pick('hz',[[0,'Gốc'],[44100,'44.1 kHz'],[48000,'48 kHz'],[96000,'96 kHz']],pref.hz))}
 ${ck('keep_metadata','Giữ metadata',pref.keep_metadata)}${ck('keep_cover','Giữ ảnh bìa',pref.keep_cover)}${ck('keep_structure','Giữ thư mục con',pref.keep_structure)}${ck('lufs','Chuẩn hóa −16 LUFS',pref.lufs)}${ck('trim','Cắt lặng đầu và cuối',pref.trim)}
 ${label('Trùng tên',pick('on_conflict',[['rename','Tự đổi tên'],['skip','Bỏ qua'],['overwrite','Ghi đè']],pref.on_conflict))}
 ${label('Thư mục xuất',folder('out_dir'))}${ck('reveal_when_done','Mở khi hoàn tất',pref.reveal_when_done)}
 <div class="stretch"></div><div id="startAudio"></div></div></div>`;
}
function jobs5(){
 if(!by('startAudio'))return;
 music.forEach((a,i)=>{let p=batch.progress?.[a.id],el=by('job'+i);if(!el)return;
 el.textContent=a.error?'Lỗi':p?({done:'✓ Hoàn tất',running:Math.round(p.percent)+'%',error:'Lỗi',skipped:'Bỏ qua',cancelled:'Đã hủy'}[p.status]||'Chờ'):'Chờ';
 el.title=a.error||p?.message||'';el.classList.toggle('good',p?.status==='done');if(p?.status==='done')a.output=p.message});
 const html=batch.running?`<div class="flex">${btn('pauseAudio',batch.paused?'Tiếp tục':'Tạm dừng','hot stretch')}${btn('cancelAudio','Hủy')}</div>`:btn('start','Chuyển đổi ('+music.length+')','hot wide');
 if(by('startAudio').dataset.state!==html){by('startAudio').innerHTML=html;by('startAudio').dataset.state=html}
}

const docArgs=()=>({mode:pref.docMode,format:pref.fmt.toLowerCase(),sizing:pref.edge==='dpi'?{kind:'dpi',dpi:pref.dpi}:pref.edge==='custom'?{kind:'canvas',width:pref.dw,height:pref.dh}:{kind:'long_edge',pixels:+pref.edge}});
const pagesFor=d=>pref.docMode==='images'?d.images:pref.docMode==='media'?d.media:d.pages;
const tile=(d,i,k='pages')=>`<img data-page="${i}" data-kind="${k}" alt="Trang ${i+1}" ${d.cache[k+i]?'src="'+d.cache[k+i]+'"':''}>`;
function fontReport(d){
 const r=d?.report;
 if(!r?.renderer)return '';
 const lines=[];
 if(r.notice)lines.push(r.notice);
 if(r.missing.length)lines.push('Thiếu font '+r.missing.join(', ')+'. Có thể bị thay kiểu chữ hoặc xuống dòng.');
 if(r.bundled.length)lines.push((r.renderer==='PowerPoint'?'PowerPoint có thể thay font chưa cài trên Mac. Bản LibreOffice có sẵn ':'Font đi kèm HS File · ')+r.bundled.join(', '));
 const note=lines.join(' ');
 return '<div class="fontReport"><div class="spread"><b>'+esc(r.renderer)+'</b>'+btn('compareFont',r.renderer==='PowerPoint'?'Thêm bản LibreOffice':'Thêm bản PowerPoint','flat')+'</div>'+
 (note?'<div class="fontNote '+(r.missing.length||r.notice||r.renderer==='PowerPoint'?'warn':'')+'" role="status">'+esc(note)+'</div>':'')+'</div>'
}
function docPanel(){
 const d=currentDoc(),pages=d?pagesFor(d):[],select=pref.docMode==='pages';
 return `<div class="grid"><div class="col rail">${title('Tệp nguồn')}${plus()}<div class="list">${docs.map((x,i)=>row('document',i,i===docIndex,`<span class="ext">${esc(x.path.split('.').pop().toUpperCase())}</span><div><b>${esc(base(x.path))}</b><small>${x.pages.length} trang</small></div>`)).join('')}</div>${d?btn('remove','Bỏ tệp'):''}</div>
 <div class="col">${d?`<div>${title(base(d.path),btn('slides','Trình chiếu'))}<small>${d.pages.length} trang · ${d.images.length} ảnh nhúng · ${d.media.length} video / âm thanh</small></div>
 ${fontReport(d)}
 ${d.page_error?'<p class="warn">'+esc(d.page_error)+'</p>':''}
 ${d.media.length&&select?'<p class="warn">Ảnh tĩnh không phát video nhúng.</p>':''}
 ${pref.docMode==='media'?d.media.map((v,i)=>row('embedded',i,false,ic('play')+esc(v.name)+' · '+(v.bytes/1e6).toFixed(1)+' MB')).join(''):`<div class="tiles">${pages.map((x,i)=>`<label>${tile(d,i,pref.docMode)}<span class="flex">${select?`<input type="checkbox" data-pagepick="${i}" ${d.skip.has(i)?'':'checked'}>`:''}${select?'Trang':'Ảnh'} ${i+1} ${d.layout[i]?.media?.length&&select?' · Video':''}</span></label>`).join('')}</div>`}
 ${pages.length?'':'<p class="muted">Không có nội dung phù hợp.</p>'}`:empty('slides','Thả ảnh PNG hoặc JPG')}</div>
 <div class="col side"><h2>Nội dung xuất</h2>${[['pages','Từng trang'],['images','Ảnh nhúng gốc'],['media','Video và âm thanh']].map(([k,s])=>btn('docMode',(k===pref.docMode?'◉  ':'○  ')+s,k===pref.docMode?'hot':'',k)).join('')}
 ${select?`<hr><h3>Định dạng</h3>${seg('fmt',['PNG','JPG'],pref.fmt)}
 ${label('Kích thước',pick('edge',[[1920,'Cạnh dài 1920 px'],[3840,'Cạnh dài 3840 px'],['dpi','Theo DPI'],['custom','Canvas tùy chỉnh']],pref.edge))}
 ${pref.edge==='custom'?`<div class="flex">${field('dw',pref.dw,1,16384)}×${field('dh',pref.dh,1,16384)}</div>`:pref.edge==='dpi'?field('dpi',pref.dpi,24,600):''}${btn('choosePages','Chọn tất cả / Bỏ chọn')}`:''}
 ${ck('allDocs','Xuất tất cả tệp và trang',pref.allDocs)}${label('Thư mục xuất',folder('directory'))}<div class="stretch"></div>
 ${exporting?btn('cancelExport','Hủy xuất','danger'):btn('export',pref.allDocs?'Xuất tất cả tệp':'Xuất '+(pages.length-(select&&d?d.skip.size:0))+' mục','hot wide')}
 ${pref.directory?btn('reveal','Mở thư mục xuất'):''}${select?btn('sendDXV','Xuất và đưa vào DXV3'):''}</div></div>`;
}
const layout=d=>d?.layout[page]?.media||[];
function transitionControls(){
 const buttons=[['cut','Cut'],['fade','Fade'],['source','Theo file']].map(([k,label])=>
  '<button data-act="slideMode" data-n="'+k+'" aria-pressed="'+(pref.slideMode===k)+'" class="'+(pref.slideMode===k?'hot':'')+'">'+label+'</button>').join('');
 return '<div class="slideFX"><div class="segments" role="group" aria-label="Chuyển trang">'+buttons+'</div>'+
  (pref.slideMode==='fade'?field('slideFade',pref.slideFade,.1,10,.1)+' giây':'')+'</div>'
}
function slides(){
 if(currentDoc()?.still){
  const d=currentDoc();
  return `<div class="grid showDesk">${rail()}<div class="col center">${heading(base(d.path))}
  <div class="screen">${tile(d,0)}</div>
  <div class="flex wrap trim"><span class="trimFields">Thời lượng ảnh ${field('stillSeconds',durationFor(d),.1,3600,.1)} giây</span></div>
  ${clipProperties(d)}${coming()}</div>${monitor()}</div>`
 }
 const d=currentDoc(),pg=session?.kind===3,ppt=d&&/\.pptx?$/i.test(d.path),nativePPT=ppt&&pref.engine==='PowerPoint gốc';
 return `<div class="grid showDesk">${rail()}<div class="col center">
 ${heading(base(d?.path))}
 ${fontReport(d)}
 ${d?.page_error?'<p class="warn">'+esc(d.page_error)+'</p>':''}
 <div class="screen">${d?.pages.length?tile(d,page):empty('slides','Thêm video, ảnh hoặc tài liệu')}</div>
 ${d?`<div class="spread"><small>${esc(d.path.split('.').pop().toUpperCase())}</small><b>Trang ${page+1} / ${d.pages.length}</b></div>
 <div class="pageStrip">${d.pages.map((x,i)=>row('page',i,i===page,tile(d,i)+'<span>'+pad(i+1)+'</span>',pg&&session.doc===d&&session.page===i)).join('')}</div>
 <div class="flex wrap paging">${btn('prev','← Trang trước')}${btn('next','Trang sau →','hot')}${nativePPT?'':transitionControls()}</div>
 <div class="flex paging autoSlide">${ck('slideAuto','Tự chuyển',pref.slideAuto)}${field('interval',pref.interval,1,3600)} giây</div>
 ${pg&&(session.path||session.options.scroll)?`<div class="slideMedia"><div class="spread"><b id="embedLabel"></b><span id="clock5"></span></div>${transport(true)}</div>`:''}
 <details><summary>Media · Thu phóng</summary>${ppt?seg('engine',['HS Player','PowerPoint gốc'],pref.engine):''}
 ${nativePPT?`${btn('ppt','Mở PowerPoint')}<small>Bật trình chiếu cửa sổ trong PowerPoint, sau đó chọn cửa sổ. PowerPoint tự phát tiếng và điều khiển slide.</small>${btn('scan','Tìm cửa sổ')}${pick('window',[[0,'Chọn cửa sổ'],...(status.windows||[]).map(x=>[x.id,x.name])],pref.window)}`:
 `${ppt?ck('autoMedia','Tự phát video nhúng',pref.autoMedia):''}${!ppt?ck('scroll','Cuộn dọc khi chiếu',pref.scroll):''}${layout(d).length?label('Media nhúng',pick('track',[[0,'Chỉ ảnh'],...layout(d).map((x,i)=>[i+1,x.name.split('/').pop()])],d.track??1)):''}${ck('next','Chuyển trang khi hết video',pref.next)}`}
 ${pg&&!session.win?'<div class="flex"><label>Zoom<input aria-label="Zoom" id="pageZoom" type="range" min="1" max="4" step=".01" value="'+(session.zoom||1)+'"></label><label>Cuộn<input id="pan" aria-label="Cuộn" type="range" min="-3000" max="3000" value="'+(session.pan||0)+'"></label></div>':''}</details>`:''}${coming()}</div>${monitor()}</div>`;
}
let observer;
function draw(){
 saveShow();
 if(!mode)return;
 const popup=by('showPop'),focus=popup?.contains(document.activeElement)?document.activeElement:null;
 warmSlide();
 const openDetails=[...root.querySelectorAll('details[open] summary')].map(el=>el.textContent);
 let saved=[...root.querySelectorAll('.col,.tracks,.rail .list')].map(x=>x.scrollTop);
 let resume=preview.parentElement&&!preview.paused;
 const top=mode===1?`<div class="bar">${['DXV3','Nhạc','PDF · Word · PPT'].map((x,i)=>btn('sub',x,i===sub?'hot':'',i)).join('')}<div class="stretch"></div>${sub===1?btn('folderMusic','Thư mục')+plus():''}</div>`:'';
 root.innerHTML=top+(mode===1?sub===1?audioPanel():docPanel():camView?cameraDesk():mode===2?deck():slides())+`<div class="feedback"><span id="studioMessage"></span><b id="liveStatus"></b>${session?btn('stop','Dừng Program','danger'):''}</div>`;
 root.querySelectorAll('details summary').forEach(el=>{if(openDetails.includes(el.textContent))el.parentElement.open=true});
 if(by('outMonitor'))by('outMonitor').replaceWith(programImage);
 if(popup&&mode>=2){root.append(popup);focus?.focus()}
 paintCamera();previewTransform();notify(msg,tabError);jobs5();
 root.querySelectorAll('.col,.tracks,.rail .list').forEach((x,i)=>x.scrollTop=saved[i]||0);
 if(mode===3){
  const tile=root.querySelector('.pageStrip .sel');
  if(tile)tile.parentElement.scrollLeft=tile.offsetLeft-tile.parentElement.clientWidth/2+tile.offsetWidth/2;
 }
 if(mode>=2){
  const sel=root.querySelector('.rail .item.sel');
  if(sel){const list=sel.closest('.list'),b=sel.getBoundingClientRect(),r=list.getBoundingClientRect();
   if(b.top<r.top)list.scrollTop+=b.top-r.top;else if(b.bottom>r.bottom)list.scrollTop+=b.bottom-r.bottom}
 }
 if(mode===2&&!inspectingProgram&&!camView||mode===1&&sub===1){
  if(by('display'))mountPV();else{webVideo.hidden=true;root.append(webVideo)}
  preview.hidden=mode===1;loadMedia(source(),resume).catch(fail);
 }else preview.pause();
 if(mode>=2&&!ads()&&typeof IntersectionObserver==='undefined'){
  videos.forEach((x,i)=>{if(!x.art&&Math.abs(i-videoIndex)<12)art(x,i).catch(fail)})
 }
 if(mode>=2)for(const [i,v] of videos.entries())if(Math.abs(i-videoIndex)>12){delete v.film;delete v.wave}
 paintWave((mode===3||inspectingProgram?session?.item:source())?.wave);
 if(inspectingProgram&&mode===2&&by('film'))for(const src of session?.item?.film||[]){if(src){let im=new Image();im.src=src;by('film').append(im)}}
 if(mode===3&&by('film'))by('film').hidden=true;
 if(mode===3&&session?.kind===3&&session?.path&&session.item?.audio!=='—'&&!session.item?.wave){const item=session.item;api('wave',{path:item.path,duration:item.seconds}).then(arr=>{item.wave=arr;if(mode===3&&item===session?.item)paintWave(arr)}).catch(fail)}
 observer?.disconnect();
 if(typeof IntersectionObserver!=='undefined'){
  observer=new IntersectionObserver(list=>list.filter(x=>x.isIntersecting).forEach(x=>{const image=x.target;
   observer.unobserve(image);
   if(image.hasAttribute('data-art')){
    const index=+image.dataset.art,video=videos[index];
    if(video&&!video.art)art(video,index).catch(fail)
   }else loadPage(image,playlist[image.dataset.doc]||currentDoc()).catch(fail)}),{rootMargin:'200px'});
  if(!ads())root.querySelectorAll('img[data-art]:not([src])').forEach(el=>observer.observe(el));
  root.querySelectorAll('img[data-page]:not([src])').forEach(el=>observer.observe(el));
 }
 refresh();
}
let chain=Promise.resolve();
function serialWork(f){const p=chain.then(f);chain=p.catch(()=>{});return p}
async function loadPage(el,d){
 let {page:i,kind:k}=el.dataset;if(!d)return;
 let key=k+i;
 await serialWork(async()=>{if(!el.isConnected)return;
 if(d.still){d.url??=api('access',{path:d.path}).then(path=>window.__TAURI__.core.convertFileSrc(path));el.src=d.cache[key]=await d.url;return}
 if(!d.cache[key])d.cache[key]=(await native('document_preview',{id:d.id,index:+i,settings:{mode:k,format:'png',sizing:{kind:'long_edge',pixels:720}}})).url;
 el.src=d.cache[key]});
}
async function art(v,i){
 if(v.pending||ads())return;v.pending=true;
 try{v.art=await serialWork(()=>{
  if(ads()||videos[i]!==v||!root.querySelector('img[data-art="'+i+'"]'))return;
  return api('thumb',{path:v.path,time:Math.min(1,v.seconds/4)})
 });if(v.art&&videos[i]===v)root.querySelectorAll('[data-art="'+i+'"]').forEach(el=>el.src=v.art)}finally{v.pending=false}
}
function paintWave(arr){
 const c=root.querySelector('canvas.wave');
 const ctx=c?.getContext('2d');
 if(!ctx)return;
 ctx.clearRect(0,0,c.width,c.height);
 if(!arr)return;
 ctx.fillStyle='#20dfd1';let max=Math.max(100,...arr);
 arr.forEach((v,i)=>{let h=Math.max(1,100*v/max);ctx.fillRect(i,(110-h)/2,1,h)});
}
// AVFoundation fallback is a separate local player, with no broadcast route.
const pvImage=document.createElement('img');pvImage.alt='Preview';
let pvTail=Promise.resolve(),pvState={},pvVersion=0,pvBusy=false;
function pvSend(op,args={}){
 const epoch=pvVersion;
 const run=pvTail.then(()=>api(op,{...args,preview:true})).then(r=>{
  if(epoch!==pvVersion)return;
  if(r.error)throw Error(r.error);
  pvState=r;
  if(r.thumb)pvImage.src='data:image/jpeg;base64,'+r.thumb;
 });
 pvTail=run.catch(fail);return pvTail
}
const localPV={
 get parentElement(){return pvImage.parentElement},
 get currentTime(){return pvState.time||0},set currentTime(time){pvSend('seek',{time})},
 get duration(){return pvState.duration||source()?.seconds||0},
 get paused(){return !!(pvState.paused||pvState.ended)},get ended(){return pvState.ended},
 get volume(){return webVideo.volume},set volume(n){webVideo.volume=n;if(!this.muted)pvSend('adjust',{volume:n})},
 get muted(){return webVideo.muted},set muted(m){webVideo.muted=m;pvSend('adjust',{volume:m?0:this.volume})},
 set playbackRate(speed){pvSend('adjust',{speed})},set loop(loop){pvSend('adjust',{loop})},
 play(){return pvSend('play')},pause(){if(!this.paused)pvSend('pause')}
};
webVideo.onended=()=>{if(pref.loop&&preview===webVideo&&!inspectingProgram){webVideo.currentTime=source()?.in||0;webVideo.play().catch(fail)}};
function mountPV(){
 if(by('display')){by('display').replaceChildren(preview===localPV?pvImage:webVideo);previewTransform()}
}
function closePV(){
 if(preview===localPV){pvVersion++;pvSend('stop');preview=webVideo;pvImage.removeAttribute('src');pvState={}}
}
async function localPreview(v,path){
 if(activePreview!==path||mode!==2||inspectingProgram)return;
 webVideo.pause();webVideo.onerror=null;webVideo.removeAttribute('src');webVideo.load();
 pvVersion++;preview=localPV;pvState={paused:true};mountPV();
 await pvSend('take',{path,title:base(path),config:{w:960,h:540,route:'Preview',name:'Preview',fit:'Fit',uid:'',pair:0,delay:0,fps:ops.preview,silent:ops.silent},volume:preview.muted?0:preview.volume,startPaused:true,speed:pref.speed,time:v.position??v.in??0,in:v.in||0,out:v.out||0,loop:pref.loop});
 if(activePreview===path)notify('Preview · AVFoundation')
}
async function loadMedia(v,resume=false){
 if(!v||!ops.preview){
  if(activePreview)releasePreview();
  if(v&&by('display'))by('display').innerHTML='<small>Preview đã tắt · '+Signage.names[ops.profile]+'</small>';
  return
 }
 const path=v.comparing?v.output:(v.compat||v.path);
 if(activePreview!==path){
  const version=++previewVersion;preview.pause();activePreview=path;
  webVideo.poster=v.art||'';
  const canonical=await api('access',{path});if(version!==previewVersion)return;
  closePV();mountPV();
  if(!window.hsWin&&!window.hsWindows&&mode===2&&(ops.preview<30||v.nativeOnly||v.size>268435456)){
   await localPreview(v,path)
  }else{
   webVideo.onloadedmetadata=()=>{if(version===previewVersion&&activePreview===path)webVideo.currentTime=v.position??v.in??0};
   webVideo.onerror=async()=>{
    if(version!==previewVersion||activePreview!==path)return;
    if(mode===2&&!window.hsWin&&!window.hsWindows){v.nativeOnly=true;localPreview(v,path).catch(fail)}
    else if(window.hsWindows&&!v.compat&&!v.previewConverting){
     v.previewConverting=true;
     try{
       notify('Đang tạo bản xem trước · '+base(v.path));
       const copy=await api('compatible',{path:v.path});
       v.compat=copy;
       if(version===previewVersion&&activePreview===path&&selected()===v)await loadMedia(v,resume)
     }catch(e){if(version===previewVersion)fail(e)}
     finally{v.previewConverting=false}
    }else notify('Không mở được Preview. Program vẫn dùng tệp gốc qua libmpv.',true)
   };
   webVideo.src=window.__TAURI__.core.convertFileSrc(canonical);
  }
 }
 preview.playbackRate=pref.speed;
 if(resume)preview.play().catch(()=>{});
 if(ops.profile==='edit'&&by('film')&&mode===2){
  const film=by('film');
  for(let i=0;i<10;i++){let image=new Image();film.append(image);v.film??=[];
   serialWork(async()=>{if(!film.isConnected)return;if(!v.film[i]&&!preview.paused)await new Promise(r=>setTimeout(r,160));if(!film.isConnected)return;v.film[i]??=await api('thumb',{path,time:v.seconds*(i+.2)/10});if(v.film[i])image.src=v.film[i]}).catch(fail)}
 }
 if(ops.wave&&!v.wave&&!v.analyzing&&v.audio!=='—'){
  v.analyzing=true;
  try{v.wave=await api('wave',{path,duration:v.seconds||v.duration_sec})}finally{v.analyzing=false}
 }
 if(source()===v&&!inspectingProgram)paintWave(v.wave)
}
function programTime(t){
 if(!session?.item?.out)return time(t);
 const ms=Math.round(t*1000);
 return time(ms/1000)+(ms%1000?'.'+String(ms%1000).padStart(3,'0').replace(/0+$/,''):'')
}
function programBounds(){
 const d=status.duration||0,v=session?.item;
 const end=Math.min(v?.out||d,d),start=clamp(v?.in||0,0,end);
 return {start,end,span:end-start}
}
function applyTrim(v,rewind){
 const lo=v.in||0,hi=v.out||v.seconds,trim={in:lo,out:hi};
 saveShow();
 if(preview===localPV)pvSend('adjust',{trim,seq:pvState.seq});
 if(rewind||preview.currentTime>=hi||preview.currentTime<lo)preview.currentTime=lo;
 if(session?.item===v){
  Object.assign(session.options,trim);
  api('adjust',{trim,seq:session.seq}).catch(fail)
 }
 refresh()
}
function setText(element,value){
 if(element&&element.textContent!==value)element.textContent=value
}
function refresh(){
 setText(by('headerOutputFPS'),measuredOutput());
 syncGrade();syncClipLook();
 if(!mode)return;
 let pg=mode===3||mode===2&&inspectingProgram;
 let duration=(pg?status.duration:preview.duration)||0,t=(pg?status.time:preview.currentTime)||0;
 const mask=by('trimMask');
 if(mask){
  const v=mode===2&&!pg?source():null;
  const key=v?.seconds&&(v.in||v.out)?[v.seconds,v.in,v.out].join('/'):'';
  if(mask.dataset.range!==key){
   mask.dataset.range=key;mask.hidden=!key;
   if(key){
    mask.style.setProperty('--lo',(v.in||0)/v.seconds*100+'%');
    mask.style.setProperty('--hi',(v.out||v.seconds)/v.seconds*100+'%')
   }
  }
 }
 const scrub=by('scrub'),scrubbing=scrub?.matches(':active');
 if(seekLock&&seekLock.owner===(pg?session:activePreview))t=seekLock.time;
 if(scrub&&!scrubbing)scrub.value=duration?clamp(t/duration,0,1):0;
 if(!scrubbing&&by('clock5')&&!by('timeEdit')){
  const text=time(t)+' / '+time(duration)+'  ·  −'+time(Math.max(0,duration-t));
  if(by('clock5').textContent!==text)by('clock5').textContent=text
 }
 if(!scrubbing&&by('needle'))by('needle').style.left=(duration?clamp(t/duration*100,0,100):0)+'%';
 const play=by('playButton'),idle=pg?status.paused||status.ended:preview.paused;
 if(play){
  const glyph=idle?'▶':'Ⅱ';
  if(play.textContent!==glyph)play.textContent=glyph;
  play.title=idle?(pg&&status.ended?'Phát lại':'Phát'):'Tạm dừng'
 }
 if(by('embedLabel'))by('embedLabel').textContent=status.ended?'Phát lại video':status.paused?'Video nhúng · Nhấn ▶ để phát':'Video nhúng';
 if(by('onAir')){
  setText(by('onAir'),!session?'':status.error?'LỖI':status.black?'MÀN ĐEN':status.ended?'ĐÃ HẾT':status.paused?'TẠM DỪNG':'ĐANG PHÁT');
  const bar=by('pgSeek'),{start,end,span}=programBounds();
  bar.hidden=!(session&&span>0);
  const at=clamp(bar.dataset.drag?start+bar.value*span:seekLock&&seekLock.owner===session?seekLock.time:status.ended?end:status.time||0,start,end);
  if(!bar.hidden&&!bar.dataset.drag)bar.value=(at-start)/span;
  bar.style.setProperty('--played',(+bar.value*100)+'%');
  setText(by('pgTime'),session?.doc?.still&&pref.next?Math.max(0,durationFor(session.doc)-(status.time||0)).toFixed(1)+' s':bar.hidden?'':(at===end?programTime(at):time(at))+' / '+programTime(end));
  const stamp=programTime(at);
  if(bar.getAttribute('aria-valuetext')!==stamp)bar.setAttribute('aria-valuetext',stamp);
  const toggle=root.querySelector('[data-act=liveToggle]');setText(toggle,status.paused||status.ended?'Phát':'Tạm dừng');
 }
 setText(by('renderReading'),session&&Number.isFinite(status.fps)?'Render '+status.fps+' fps':'Render —');
 setText(by('liveStatus'),!session?'':status.route==='Display'?
  '● Màn hình ngoài · '+measuredOutput()+' fps'+(status.skippedPresents?' · '+status.skippedPresents+' bỏ qua':''):
  '● Program nội bộ');
 if(root.querySelector('.audioOutput[open]')){
  for(const k of ['L','R'])by('meter'+k).style.width=clamp(100*Math.sqrt(status[k]||0),0,100)+'%'
 }
 monitorUpdate();
 if(by('program')&&session&&status.monitorCanvas){
  let screen=by('program');
  if(screen.tagName!=='CANVAS'){
   const canvas=document.createElement('canvas');
   canvas.id='program';screen.replaceWith(canvas);screen=canvas
  }
  const frame=status.monitorCanvas;
  if(screen.width!==frame.width||screen.height!==frame.height){screen.width=frame.width;screen.height=frame.height}
  screen.getContext('2d').drawImage(frame,0,0)
 }
 for(let id of ['program'])if(by(id)&&session&&by(id).tagName==='IMG'){
 let im=by(id);im.hidden=false;im.style.visibility=status.black?'hidden':'visible';if(status.thumb&&im.dataset.frame!==String(status.frameID)){im.dataset.frame=status.frameID;im.src='data:image/jpeg;base64,'+status.thumb;}
 }
 checkPreviewOut()
}
function checkPreviewOut(){
 if(seekLock||mode!==2||inspectingProgram||preview!==webVideo||preview.paused)return;
 const v=source();
 if(!v?.out||preview.currentTime<v.out)return;
 preview.pause();
 if(pref.loop){preview.currentTime=v.in||0;preview.play().catch(fail)}
}
async function add(paths,preferPowerpoint=true,compare=false,dest=targetGroup){
 if(!paths?.length)return;
 if(locked||by('signage')?.open)return;
 if(mode>=2&&dest)dest.closed=false;
 const here=mode,section=sub,before=playlist.length;let issues=0;
 if(!here)return addReal(false,paths);
 if(here===1&&section===1){
  const rows=await native('convert_probe',{paths,recursive:true});
  for(const r of rows)if(!music.some(x=>x.id===r.id))music.push(r);
  notify('Đã đọc '+rows.length+' file');draw();return
 }
 for(const path of paths){
  try{
   notify('Đang đọc '+base(path));
   if(here===1&&!/\.(pptx?|docx?|pdf)$/i.test(path))throw Error('Chọn PDF, Word hoặc PowerPoint');
   const d=await readEntry(path,preferPowerpoint);
   d.group=here>=2&&groups.includes(dest)?dest:null;
   registerEntry(d);playlist.push(d);saveShow();
   if(isDoc(d)&&!d.still){
    if(here===1){docIndex=docs.length-1;page=0;}
    if(pref.docMode==='images')d.images=await native('document_images_info',{id:d.id});
    if(d.page_error)throw Error(d.page_error);
    if(d.mediaError)throw Error(d.mediaError);
    if(d.report?.renderer){
     const r=d.report;
     if(r.missing.length||r.notice||r.renderer==='PowerPoint'&&r.bundled.length)issues++;
     notify(r.renderer+' · '+base(path)+(issues?' · Kiểm tra thông báo font':'') ,!!issues);
     continue
    }
   }
   notify('Đã mở '+base(path));
  }catch(e){fail(e)}
 }
 if(issues&&paths.length>1)notify(issues+' tài liệu có cảnh báo. Chọn từng tệp để xem font.',true);
 if(compare&&mode===here&&playlist.length>before&&here>=2)return cue(playlist.at(-1));
 if(here>=2&&mode>=2&&playlist.length>before){filter='Tất cả';if(!camView&&(!before||!selected()))return cue(playlist[before])}
 draw()
}

async function command(op,data={}){
 const result=await api(op,data);if(!result.error)status=result;
 if(result.error)throw Object.assign(Error(result.error),{mediaFailed:!!result.mediaFailed});refresh();return result
}
function configure(){
 const {w,h,fit,zoom,zoomX,zoomY,x,y,angle,uid,pair,delay}=pref;
 const settings={fit,zoom,zoomX,zoomY,x,y,angle,uid,pair,delay,grade:pref.outputGrade};
 const d=outputDisplay();
 if(d)return {route:'Display',display:d.id,w:d.w,h:d.h,refreshHz:d.fps,fps:outputRate(d.fps),...settings};
 return {route:'Program',name:'Program',w,h,fps:outputRate(),...settings}
}
let outputConfigRequested=false,outputConfigBusy=false;
function queueOutputConfig(){
 outputConfigRequested=true;
 flushOutputConfig().catch(fail)
}
async function flushOutputConfig(){
 if(outputConfigBusy||pending||rotating||!outputConfigRequested)return;
 outputConfigRequested=false;
 const active=session;
 if(!active)return;
 const config=operationConfig({...configure(),clip:liveItem()?.transform});
 if(JSON.stringify(config)===JSON.stringify(active.options.config)&&!(config.route==='Display'&&status.route==='Program'))return;
 outputConfigBusy=true;
 try{
  const result=await api('config',{config,seq:active.seq});
  if(session!==active)return;
  if(result.error)throw Error(result.error);
  if(result.seq!==active.seq)return;
  active.options.config=config;
  status=result;draw()
 }finally{
  outputConfigBusy=false;
  if(outputConfigRequested)queueOutputConfig()
 }
}
// Reuse the in-flight render if TAKE arrives during preloading.
const prepared=new Map();
function prepareSlide(d,index,track,edge){
 if(d.still)return Promise.resolve({slide:d.path});
 const key=[d.id,index,track,edge].join('/');
 if(prepared.has(key))return prepared.get(key);
 const args={id:d.id,index,edge};
 const media=d.layout[index]?.media?.[track-1];
 const promise=Promise.all([native('slide',{...args,op:'render'}),(async()=>{
  if(!media)return {};
  if(media.index==null)throw Error('Media liên kết ngoài. Chọn PowerPoint gốc hoặc chỉ ảnh.');
  const path=await native('slide',{...args,index:media.index,op:'track'});
  return {path,box:media.rect,item:{path,...await call('info',{path})}}
 })()]).then(([slide,src])=>({slide,...src}));
 prepared.set(key,promise);
 if(prepared.size>24)prepared.delete(prepared.keys().next().value);
 promise.catch(()=>prepared.delete(key));return promise
}
function slideEdge(){const d=pref.route==='Màn hình'&&displays.find(x=>x.id===pref.display);return d?Math.max(d.w,d.h):Math.max(pref.w,pref.h)}
let warmTimer,warmGeneration=0;
async function stagePage(d,index,track,edge){
 if(!d?.pages[index])return;
 const ready=await prepareSlide(d,index,track,edge);
 if(ready.slide)await api('preload',{slide:ready.slide})
}
function autoTarget(){
 const x=liveItem();
 if(!x)return null;
 if(ads()){
  const list=slotItems(),i=list.indexOf(x);
  for(let j=1;j<=list.length;j++){
   const item=list[(i+j)%list.length];
   if(!(quarantined.get(item)>Date.now()))return item
  }
  return null
 }
 return pref.loop?null:autoCandidates(session)[0]?.item
}
function warmSlide(){
 clearTimeout(warmTimer);
 const d=currentDoc(),index=page,generation=++warmGeneration,live=session;
 const previewDoc=mode===3&&d&&!(pref.engine==='PowerPoint gốc'&&/\.pptx?$/i.test(d.path));
 warmTimer=setTimeout(async()=>{
  const edge=slideEdge(),tasks=[];
  const upcoming=live&&autoTarget();
  if(upcoming&&!isDoc(upcoming))api('warm',{path:window.hsWindows?upcoming.path:upcoming.compat||upcoming.path}).catch(()=>{});
  if(upcoming?.still)tasks.push([upcoming,0,1]);
  if(live?.doc&&!live.win)tasks.push([live.doc,live.page+1,1]);
  if(previewDoc)tasks.push([d,index,d.track??1],[d,index+1,1]);
  const seen=new Set();
  for(const [doc,i,track] of tasks){
   if(generation!==warmGeneration)return;
   const key=doc.id+'/'+i+'/'+track;
   if(seen.has(key))continue;
   seen.add(key);
   try{await stagePage(doc,i,track,edge)}catch{/* TAKE reports foreground errors. */}
  }
 },40)
}
let takeVersion=0;
async function take(kind=mode,index=kind===2?videoIndex:page,d=currentDoc(),automatic=false,group=null){
 if(pending||![2,3].includes(kind))return;
 if(ads()&&activeSlot()===Signage.blackout){
  if(!automatic){running=true;return rotateAds(null,true)}
  return
 }
 pending=true;
 const version=++takeVersion,previous=liveItem();
 try{
  let item=kind===2?videos[index]:null,title='',path='',slide='',box=[],win=0;
  let start=item?.in||0;
  if(kind===2){
   if(!item)throw Error('Hãy chọn video trước');
   if((item.in||0)>=(item.out||item.seconds))throw Object.assign(Error('Điểm Out phải sau In'),{mediaFailed:true});
   try{path=window.hsWindows?item.path:await loadCompatible(item)}catch(error){error.mediaFailed=true;throw error}
   title=base(item.path);
   if(version!==takeVersion)return;
   if(!automatic&&!inspectingProgram&&(path===activePreview||item.compat===activePreview&&item.compat))start=seekLock?.owner===path?seekLock.time:preview.currentTime;
   if(item.in!=null||item.out!=null||start>=(item.out||item.seconds)-.05)start=item.in||0;
  }else{
   if(!d)throw Error('Hãy chọn tài liệu');
   title=d.still?base(d.path):base(d.path)+' · '+pad(index+1)+' / '+d.pages.length;
   if(!group&&pref.engine==='PowerPoint gốc'&&/\.pptx?$/i.test(d.path)){
    win=+pref.window;if(!win)throw Error('Chọn cửa sổ trình chiếu PowerPoint');
    title='PowerPoint · '+base(d.path)
   }else{
    if(!d.pages[index])throw Error('Không có trang');
    notify('Đang chuẩn bị trang '+(index+1));
    let ready;
    try{ready=await prepareSlide(d,index,d.track??1,slideEdge())}catch(error){error.mediaFailed=true;throw error}
    slide=ready.slide;path=ready.path||'';box=ready.box||[];item=ready.item||null;
   }
  }
  const transition=slide&&pref.slideMode==='source'&&session?.doc===d&&session.page!==index?d.layout[index]?.transition:null;
  const slideFade=pref.slideMode==='fade'?pref.slideFade:transition?.seconds??0;
  const config=operationConfig({...configure()});
  config.clip=(kind===2?item:d)?.transform;
  const overlap=automatic&&session?.autoFade>0;
  const options={path,slide,box,title,transition,overlap,startPaused:!!(!group&&slide&&path&&!pref.autoMedia),scroll:kind===3&&!d?.still&&!path&&!win&&pref.scroll?durationFor(d,index):0,time:start,window:win,config,volume:ops.silent?0:pref.volume,speed:pref.speed,fade:overlap?session.autoFade:kind===3&&!d?.still?slideFade:pref.fade,loop:!ads()&&pref.loop&&!queued,in:item?.in||0,out:item?.out||0};
  if(version!==takeVersion)return;
  if(!automatic&&!preview.paused){preview.pause();if(preview===localPV)await pvTail}
  const result=await command('take',options);
  if(version!==takeVersion){await command('stop');return}
  if(!automatic)preview.pause();
  // Keep Program visible until the next decoded frame is ready.
  if(!group)queued=null;
  const oldSession=session;
  session={kind,group,item,doc:kind===3?d:null,page:index,title,path,win,seq:result.seq,at:Date.now(),options};
  noteTake(oldSession);
  const hold=automatic&&(pref.independentPreview||editingClip());
  const wantsFollow=automatic&&!ads()&&!camView&&mode>=2&&(selected()===previous||resumeFollow);
  resumeFollow=!!(hold&&wantsFollow&&!pref.independentPreview);
  if(hold&&mode>=2&&!camView&&!inspectingProgram&&selected()){
   notify('Program · '+title);syncTake(false);return
  }
  const follow=!hold&&wantsFollow&&selected()!==(kind===2?item:d);
  const fast=mode===2&&kind===2&&!camView&&!inspectingProgram&&by('display')&&selected()&&
   (!follow||filter!=='Slide')&&(automatic||selected()===item);
  if(follow&&fast){preview.pause();videoIndex=index;targetGroup=item.group||null}
  else if(follow){cue(kind===2?item:d);notify('Program · '+title);return}
  inspectingProgram=false;
  if(mode===3&&kind===3&&d===currentDoc()&&(!automatic||page===index||d!==previous)){page=Math.min(index+1,d.pages.length-1);d.track=undefined;}
  if(kind===2&&!automatic&&mode===2)videoIndex=index;
  notify('Program · '+title);
  if(fast)syncTake(follow);else if(ads()&&automatic&&mode===2&&by('display')&&selected()&&!inspectingProgram&&!camView)syncTake(false);else draw()
 }finally{pending=false}
}
async function stop(){
 running=false;runEpoch++;retryAt=0;quarantined.clear();
 if(ads()){logEvent('stop');await api('awake',{enabled:false}).catch(fail)}
 queued=null;
 ++takeVersion;
 await command('stop');session=null;clearMonitor();inspectingProgram=false;notify('Đã ngắt hình và tiếng');draw()
}
// Preserve the video element, timeline, scroll positions and focused fields on TAKE.
function syncTake(follow){
 const v=selected(),rail=root.querySelector('.rail'),side=root.querySelector('.side');
 for(const row of rail.querySelectorAll('[data-act=cue]')){
  const item=playlist[row.dataset.n];
  row.classList.toggle('live',item===liveItem());row.classList.toggle('sel',item===v)
 }
 for(const head of rail.querySelectorAll('.groupHead')){
  const group=groups[head.dataset.group];head.classList.toggle('chosen',group===targetGroup);
  const mark=head.querySelector('[data-group-status]');
  mark.hidden=group!==session.group&&group!==queued;
  mark.classList.toggle('red',group===session.group);mark.textContent=group===session.group?'●':'Tiếp';
 }
 const pinned=root.querySelector('.pinned');
 if(!pinned.querySelector('.quick')||!pinned.querySelector('[data-act=liveToggle]')){
  const tmp=document.createElement('div');tmp.innerHTML=monitor();
  pinned.replaceWith(tmp.querySelector('.pinned'));by('outMonitor').replaceWith(programImage);
  const scroll=side.scrollTop,opened=[...side.querySelectorAll('details[open] summary')].map(el=>el.textContent);
  side.innerHTML=output();
  for(const summary of side.querySelectorAll('details summary'))summary.parentElement.open=opened.includes(summary.textContent);
  side.scrollTop=scroll;
  if(!root.querySelector('.feedback [data-act=stop]'))root.querySelector('.feedback').insertAdjacentHTML('beforeend',btn('stop','Dừng Program','danger'))
 }
 root.querySelector('.pinned .ell').textContent=session.title;
 root.querySelector('[data-act=black]')?.classList.remove('danger');
 if(follow){
  const center=root.querySelector('.center');
  center.querySelector('h2').textContent=base(v.path);
  center.querySelector('#display + .spread small').textContent=v.res?'Nguồn · '+v.video+' · '+v.res+' · '+Number(v.fps).toFixed(2)+' fps':'';
  center.querySelector('.trimFields').outerHTML=trimFields(v);
  center.querySelector('.coming')?.remove();center.insertAdjacentHTML('beforeend',coming());
  center.querySelectorAll('.coming img[data-page]').forEach(el=>observer?.observe(el));
  const panel=center.querySelector('.clipProperties');
  if(panel){const open=panel.open;panel.outerHTML=clipProperties(v);center.querySelector('.clipProperties').open=open}
  previewTransform();
  loadMedia(v).catch(fail);
  const sel=rail.querySelector('.sel');if(sel)sel.scrollIntoView({block:'nearest'});
 }
 saveShow();warmSlide();refresh()
}
function stepItem(delta,live){
 const list=ordered(),i=list.indexOf(live?liveItem():selected()),x=list[i+delta]||(live&&pref.repeatAll?(delta>0?list[0]:list.at(-1)):null);
 if(i<0||!x)return;
 if(!live)return cue(x);
 return isDoc(x)?take(3,delta>0?0:x.pages.length-1,x,true):take(2,videos.indexOf(x),null,true)
}
async function advance(delta,live){
 if(live&&delta===1&&!ads()&&session&&[2,3].includes(session.kind))return advanceAutomatically(session);
 if(live&&session&&(session.group||queued))return followGroup(delta);
 if(!live&&camView)return;
 const kind=live?session?.kind:mode;
 if(kind===3){
  const d=live?session.doc:currentDoc();if(!d)return;
  const target=(live?session.page:page)+delta;
  if(target<0||target>=d.pages.length)return stepItem(delta,live);
  if(live)return take(3,target,d,true);
  page=target;d.track=undefined
 }else if(kind===2){
  return stepItem(delta,live)
 }else if(kind===1){audioIndex=clamp(audioIndex+delta,0,Math.max(music.length-1,0))}
 preview.pause();draw()
}
async function exportDocs(dxv){
 if(exporting)return;const d=currentDoc();if(!d)return;
 if(!pref.directory)await action('directory');
 if(!pref.directory)return;
 const items=pref.allDocs?docs:[d],settings=docArgs();
 const selection=!pref.allDocs&&settings.mode==='pages'?d.pages.map((_,i)=>i).filter(i=>!d.skip.has(i)):[];
 if(!pref.allDocs&&settings.mode==='pages'&&!selection.length)throw Error('Chưa chọn trang');
 exporting=true;draw();
 try{
  let paths=[],count=0;
  for(const item of items){
   const r=await native('document_export',{ids:[item.id],settings,directory:pref.directory,selection});
   if(r.cancelled){notify('Đã hủy xuất');return}
   if(r.errors.length)throw Error(r.errors.join(' · '));
   count+=r.count;
   if(dxv&&r.directory)paths.push(...await api('rendered',{path:r.directory}))
  }
  notify('Đã xuất '+count+' mục vào '+pref.directory);
  if(paths.length){tab(0);await addReal(false,paths)}
 }finally{exporting=false;draw()}
}
async function action(id,n,remoteCommand=false){
 let pg=remoteCommand||mode===3||mode===2&&inspectingProgram;
 const current=source(),d=currentDoc();
 switch(id){
 case 'imageStep':{const [scope,key,delta]=n.split('/');editImageValue(scope,key,null,+delta);return}
 case 'resetGrade':setGrade(defaultGrade);savePrefs();return;
 case 'railView':pref.railView=n;break;
 case 'independentPreview':{
  pref.independentPreview=!pref.independentPreview;savePrefs();
  resumeFollow=!pref.independentPreview&&!!session;
  const button=root.querySelector('.independentPreview');
  button.classList.toggle('hot',pref.independentPreview);
  button.setAttribute('aria-pressed',String(pref.independentPreview));
  return
 }
 case 'removeEntry':return removeEntry(playlist[+n]);
 case 'openProject':case 'saveProject':return projectAction(id==='saveProject');
 case 'chooseClipFit':{
  const menu=root.querySelector('.clipFitMenu[open]');
  const item=selected();
  if(!item||!menu||!['',...fitModes].includes(n))return;
  item.transform={...item.transform,fit:n||undefined};
  menu.querySelector('summary').textContent=n||'Theo đầu ra';
  for(const option of menu.querySelectorAll('button'))option.classList.toggle('hot',option.dataset.n===n);
  menu.open=false;menu.querySelector('summary').focus();
  saveShow();previewTransform();syncClipLook();return
 }
 case 'resetClip':{const item=selected();if(item){delete item.transform;previewTransform();saveShow();syncClipLook();draw()}return}
 case 'resetTransform':moveOutput(neutralTransform);savePrefs();return;
 case 'closePop':by('showPop')?.remove();return;
 case 'compact':case 'large':pref.compact=id==='compact';break;
 case 'offline':return missingMenu(playlist[+n]);
 case 'forgetEntry':{
  const slot=playlist[+n];
  if(slot?.offline==='missing')playlist.splice(+n,1);
  break
 }
 case 'retryEntry':case 'linkEntry':{
  const x=playlist[+n];
  if(x?.offline!=='missing')return;
  const path=id==='retryEntry'?x.path:(await api('open'))?.[0];
  if(!path)return;
  x.offline='loading';draw();
  try{await reopenEntry(x,path);saveShow();notify('Đã kết nối lại '+base(path));return cue(x)}
  catch(err){x.offline='missing';draw();throw err}
 }
 case 'groupNew':return folderForm(null);
 case 'renameGroup':return folderForm(groups[n]);
 case 'fold':targetGroup=groups[n];targetGroup.closed=!targetGroup.closed;break;
 case 'ungrouped':targetGroup=null;break;
 case 'groupMenu':return groupMenu(n,one('[data-group="'+n+'"]'));
 case 'inGroup':targetGroup=groups[n];targetGroup.closed=false;draw();return action('add');
 case 'runGroup':return runGroup(groups[n]);
 case 'repeatGroup':groups[n].loop=!groups[n].loop;break;
 case 'onceGroup':{
  const g=groups[n];g.loop=false;
  if(session?.group!==g){notify(g.name+' sẽ dừng sau một lượt');break}
  queued=null;notify('Sẽ dừng khi hết '+g.name);break
 }
 case 'queueGroup':{
  const g=groups[n];
  if(!playable(g).length)throw Error('Thư mục trống');
  if(!session)return runGroup(g);
  if(session.kind===4||session.win)throw Error('Nguồn trực tiếp không có điểm kết thúc. Chọn Phát ngay.');
  queued=queued===g?null:g;
  if(session.path)await command('adjust',{loop:queued||session.group?false:pref.loop});
  session.advanced=false;notify(queued?'Tiếp theo · '+g.name:'Đã hủy phát tiếp theo');break
 }
 case 'dissolve':{
  const g=groups[n];if(session?.group===g)throw Error('Thư mục đang phát');
  for(const x of members(g))x.group=null;
  if(targetGroup===g)targetGroup=null;if(queued===g)queued=null;
  groups.splice(+n,1);break
 }
 case 'cameras':return action('pickCam',cams.includes(null)?cams.indexOf(null):camView?cam.slot:0);
 case 'pickCam':{
  camSlot=+n;
  camDevices=(await api('cameraList')).devices||[];
  if(mode<2)return;
  pop('<b>Capture '+letters[camSlot]+'</b>'+(camDevices.map((c,i)=>cams.some(x=>x&&x.slot!==camSlot&&x.uid===c.uid)?'':btn('cameraOpen',esc(c.name),'',i)).join('')||'<small>Không có nguồn khác</small>')+btn('pickCam','Tải lại','',camSlot),
  one('[data-act=cameras]'));return
 }
 case 'cameraOpen':{
  const slot=camSlot,c=camDevices[n],r=await api('cameraOpen',{uid:c.uid,slot});if(r.error)throw Error(r.error);
  cams[slot]={...c,slot,start:Date.now()};return action('cameraPV',slot)
 }
 case 'cameraPV':if(!cams[n])return;if(cam&&+n===pairSlot&&cam!==cams[n])pairSlot=cam.slot;cam=cams[n];preview.pause();closePV();activePreview=null;previewVersion++;camView=true;inspectingProgram=false;return tab(2);
 case 'cameraOff':{
  const c=cam,r=await api('cameraClose',{slot:c.slot});if(r.error)throw Error(r.error);
  cams[c.slot]=null;camLayout='single';if(cam===c){cam=null;camView=false}break
 }
 case 'layoutCam':
  if(['pip','split'].includes(n)&&!partners().length)throw Error('Chọn thêm nguồn Capture thứ hai');
  camLayout=n;break;
 case 'pairCam':{
  const list=partners();pairSlot=list[(list.indexOf(otherCam())+1)%list.length].slot;break
 }
 case 'cornerCam':corner=(corner+1)%4;break;
 case 'sizeCam':ratio=ratio===.3?.4:ratio===.4?.5:ratio===.5?.2:.3;break;
 case 'camReset':cameraEdit(null,true);return;
 case 'camCut':case 'camFade':pref.captureMode=id==='camCut'?'cut':'fade';break;
 case 'cameraBack':camView=false;break;
 case 'compareFont':if(d?.report?.renderer)return add([d.path],d.report.renderer!=='PowerPoint',true);return;
 case 'reloadDevices':return reloadDevices(true);
 case 'sub':sub=+n||1;preview.pause();tab(+n?1:0);return;
 case 'add':{const dest=targetGroup;return add(await api('open'),true,false,dest)}
 case 'folderMusic':{let path=await native('pick_folder');if(path)return add([path]);return}
 case 'cue':return cue(playlist[+n]);
 case 'slideMode':pref.slideMode=n;break;
 case 'filter':filter=n;break;
 case 'screens':return scanDisplays();
 case 'route':pref.route=n;if(n==='Màn hình')scanDisplays().catch(fail);break;
 case 'liveNext':case 'livePrev':return advance(id==='liveNext'?1:-1,true);
 case 'liveToggle':return programPlayback('togglePlayback');
 case 'monitor':if(session?.kind===4){
  const extra=session.options.second;
  camLayout=session.options.cameraGrid?'grid':extra?.layout||'single';
  if(extra){pairSlot=cams.findIndex(c=>c?.uid===extra.camera);corner=extra.corner;ratio=extra.ratio}
  return action('cameraPV',cams.findIndex(c=>c?.uid===session.options.camera))
 }if(session?.doc){cue(session.doc);page=session.page;draw()}return;
 case 'up':case 'down':{
  const list=members(current?.group||null),i=playlist.indexOf(current),j=playlist.indexOf(list[list.indexOf(current)+(id==='up'?-1:1)]);
  if(i<0||!playlist[j])return;
  [playlist[i],playlist[j]]=[playlist[j],playlist[i]];break
 }
 case 'track':preview.pause();audioIndex=+n;break;
 case 'document':docIndex=+n;page=0;if(pref.docMode==='images')currentDoc().images=await native('document_images_info',{id:currentDoc().id});break;
 case 'page':page=+n;d.track=undefined;break;
 case 'slides':stillDoc=null;filter='Tất cả';page=0;tab(3);return;
 case 'pg':camView=false;if(session?.kind!==2)throw Error('Program chưa phát video');preview.pause();videoIndex=videos.indexOf(session.item);return tab(2,true);
 case 'pv':inspectingProgram=false;break;
 case 'previousLive':if(session?.kind===3&&session.doc===d&&session.page>0&&!session.win)return advance(-1,true);return;
 case 'take':if(camView)return takeCamera();if(inspectingProgram&&!remoteCommand)throw Error('Chọn Preview để TAKE');return take();
 case 'detach':
  pref.display='';ops.wall='';ops.autoDisplay=false;savePrefs();saveOps();queueOutputConfig();draw();return;
 case 'stop':return stop();
 case 'resetTrim':{
  const v=source();if(!v)return;
  delete v.in;delete v.out;delete v.position;
  root.querySelector('.trimFields').outerHTML=trimFields(v);
  applyTrim(v,true);notify('Đã bỏ In và Out · Phát toàn bộ video');return
 }
 case 'black':if(!session)throw Error('Program chưa phát');await command(id);break;
 case 'play':case 'pause':return programPlayback(id);
 case 'toggle':if(!pg&&mode===2&&!ops.preview){notify('Bật Preview trong Chế độ vận hành để xem trước');return}if(pg)return programPlayback('togglePlayback');
 if(preview.paused){if(!activePreview)return;if(preview.ended||preview.currentTime<(current?.in||0)||current?.out&&preview.currentTime>=current.out-.03)preview.currentTime=current?.in||0;await preview.play()}else preview.pause();return;
 case 'back':case 'forward':return seekTo((pg?status.time:preview.currentTime)+(id==='back'?-5:5),pg);
 case 'prev':case 'previous':case 'next':return advance(id==='next'?1:-1,remoteCommand||pg&&mode===2);
 case 'loop':if(ads())return notify('Chế độ 24/7 luôn lặp danh sách');return setPlayback(pref.loop?'stop':'one');
 case 'mute':
  if(ops.silent)return;
  if(pg)await setProgramVolume(pref.volume?0:pref.lastVolume||.65);
  else setPreviewVolume(preview.muted?preview.volume||lastPreviewVolume:preview.volume,!preview.muted);
  savePrefs();return;
 case 'fit':pref.fit=n;savePrefs();queueOutputConfig();draw();return;
 case 'engine':case 'fmt':pref[id]=n;break;
 case 'format':pref.format=n.toLowerCase();pref.quality='original';break;
 case 'docMode':pref.docMode=n;if(d&&n==='images')d.images=await native('document_images_info',{id:d.id});break;
 case 'choosePages':if(d)d.skip=d.skip.size?new Set():new Set(d.pages.map((_,i)=>i));break;
 case 'embedded':{const path=await native('slide',{id:d.id,index:+n,edge:0,op:'track'});if(d.media[n].kind==='video'){tab(2);videoIndex=videos.length}else{sub=1;tab(1);audioIndex=music.length}return add([path])}
 case 'export':case 'sendDXV':return exportDocs(id==='sendDXV');
 case 'cancelExport':return native('document_cancel_export');
 case 'reveal':return native('document_reveal',{directory:pref.directory});
 case 'out_dir':case 'directory':{const path=await native('pick_folder');if(path)pref[id]=path;break}
 case 'remove':case 'clear':{
  if(mode>=2)return removeEntry(selected());
  if(mode===1&&sub===1){if(batch.running)return;await native('convert_clear',{ids:(id==='clear'?music:[current]).map(x=>x.id)});music=await native('convert_files');audioIndex=0}
  else{if(session?.doc===d||exporting||videos.some(x=>x.path.includes('/hs-document-'))||music.some(x=>x.path.includes('/hs-document-')))throw Error('Tài liệu đang được dùng');await native('document_close',{ids:[d.id]});docs.splice(docIndex,1);docIndex=page=0}
  const removed=mode===2?current:d;
  if(mode>=2||sub!==1){
   const i=playlist.indexOf(removed);if(i>=0)playlist.splice(i,1);
   if(mode>=2&&ordered().length)return cue(playlist.slice(0,i).reverse().find(x=>!x.offline)||ordered()[0]);
  }
  preview.pause();break
 }
 case 'start':if(!music.length)throw Error('Thêm file trước');if(!pref.out_dir)await action('out_dir');if(!pref.out_dir)return;
 if(pref.on_conflict==='overwrite'&&!confirm('Ghi đè các bản xuất trùng tên?'))return;
 await native('convert_start',{options:pref,fileIds:music.map(x=>x.id)});batch=await native('convert_snapshot')||{};notify('Đang chuyển đổi');break;
 case 'pauseAudio':return native(batch.paused?'convert_resume':'convert_pause');
 case 'cancelAudio':return native('convert_cancel');
 case 'compare':if(!current?.output)throw Error('Chưa có bản xuất');current.comparing=!current.comparing;current.position=preview.currentTime;break;
 case 'ppt':return api('ppt',{path:d.path});
 case 'scan':await command('scan');notify('Đang tìm cửa sổ PowerPoint');setTimeout(()=>command('status').then(draw).catch(fail),1200);return;

 }
 savePrefs();draw()
}
let seekLock=null,seekQueue=Promise.resolve(),seekRevision=0;
async function seekTo(t,pg){
 const owner=pg?session:activePreview,duration=pg?status.duration:preview.duration;
 if(!owner||!duration||!Number.isFinite(t))return;
 const clip=pg?session?.item:source();
 const time=clamp(t,clip?.in||0,clip?.out||duration),lock=seekLock={time,owner};
 refresh();
 try{
  if(pg){
   seekRevision++;
   const send=seekQueue.then(async()=>{
    if(owner!==session||pending||seekLock!==lock)return;
    const r=await api('seek',{time});
    if(r.error)throw Error(r.error);
    if(owner===session&&r.seq===owner.seq)status=r
   });
   seekQueue=send.catch(()=>{});await send
  }else if(preview===localPV)await pvSend('seek',{time});
  else preview.currentTime=time
 }finally{
  if(pg)seekRevision++;
  if(seekLock===lock)seekLock=null;
  refresh()
 }
}
let toggles=Promise.resolve(),programTransport=Promise.resolve();
let controlVersion=0,programControlsPending=0;
function programPlayback(op){
 const target=session;
 if(!target)return;
 controlVersion++;programControlsPending++;
 const request=programTransport.then(async()=>{
  if(session!==target)return;
  const result=await api(op,{seq:target.seq});
  if(session!==target||result.seq!==target.seq)return;
  if(result.error)throw Error(result.error);
  status=result;refresh()
 }).finally(()=>{controlVersion++;programControlsPending--});
 programTransport=request.catch(()=>{});
 return request
}
function toggleTransport(){
 if(mode===3||inspectingProgram){programPlayback('togglePlayback')?.catch(fail);return}
 const version=previewVersion,view=mode;
 toggles=toggles.then(async()=>{
  if(version!==previewVersion||view!==mode||inspectingProgram)return;
  await action('toggle');refresh()
 }).catch(fail)
}
root.addEventListener('pointerdown',e=>{
 const b=e.target.closest('#playButton');
 if(b&&e.button===0)b.setPointerCapture?.(e.pointerId)
});
function editClock(){
 const clock=by('clock5');if(!clock||by('timeEdit')||mode!==2)return;
 const pg=inspectingProgram,input=document.createElement('input');
 input.id='timeEdit';input.type='text';input.value=clock.textContent.slice(0,8);
 input.setAttribute('aria-label','Giờ:phút:giây');
 input.onkeydown=e=>{
  if(e.key==='Escape'){input.blur();return}
  if(e.key!=='Enter')return;
  e.preventDefault();e.stopPropagation();
  const m=/^(\d+):([0-5]\d):([0-5]\d)$/.exec(input.value.trim());
  if(!m){notify('Nhập dạng 00:24:46',true);return}
  seekTo(+m[1]*3600 + +m[2]*60 + +m[3],pg).catch(fail);input.blur()
 };
 input.onblur=()=>{input.remove();refresh()};
 clock.replaceChildren(input);input.focus();input.select()
}
root.addEventListener('keydown',e=>{
 if(e.key==='Enter'&&e.target.type==='number'){e.preventDefault();e.stopPropagation();e.target.blur()}
});
root.onclick=e=>{if(e.target.id==='clock5')return editClock();const b=e.target.closest('[data-act]');if(b?.dataset.act==='toggle'){toggleTransport();return}if(b){if(b.closest('#showPop'))by('showPop').remove();action(b.dataset.act,b.dataset.n).catch(fail)}};
root.addEventListener('pointercancel',e=>{if(e.target.id==='pgSeek'){delete e.target.dataset.drag;refresh()}});
let lastPreviewVolume=.25;
function syncVolumeControls(pg,level,muted){
 const transport=by('vol');
 const transportIsProgram=mode===3||inspectingProgram;
 const controls=[transportIsProgram===pg?transport:null,pg?by('pgVol'):null];
 for(const control of controls){
  if(!control)continue;
  control.value=level;
  const percent=Math.round(level*100)+'%';
  control.setAttribute('aria-valuetext',percent);
  const readout=by(control.id+'Percent');
  if(readout)readout.textContent=percent;
 }
 if(transportIsProgram===pg){
  const button=root.querySelector('[data-act=mute]');
  if(button){
   button.innerHTML=volumeIcon(muted);
   button.setAttribute('aria-pressed',String(muted));
  }
 }
}
function setPreviewVolume(level,muted=level===0){
 if(ops.silent)return;
 if(level>0)lastPreviewVolume=level;
 webVideo.volume=level;
 webVideo.muted=muted;
 if(preview===localPV)pvSend('adjust',{volume:muted?0:level});
 syncVolumeControls(false,level,muted);
}
let programVolumeRequest=Promise.resolve();
function setProgramVolume(level){
 if(ops.silent)return Promise.resolve();
 pref.volume=level;
 if(level>0)pref.lastVolume=level;
 syncVolumeControls(true,level,level===0);
 const target=session;
 programVolumeRequest=programVolumeRequest.catch(()=>{}).then(async()=>{
  if(!target||session!==target||ops.silent||pref.volume!==level)return;
  const result=await api('adjust',{volume:level,seq:target.seq});
  if(result.error)throw Error(result.error);
 });
 return programVolumeRequest;
}
root.oninput=e=>{
 if(e.target.hasAttribute('data-cam-number'))return cameraEdit(e.target,false)
 const {clipSlider,gradeSlider,slide,n}=e.target.dataset;
 if(clipSlider){editImageValue(clipSlider,n,+e.target.value,0,false);return}
 if(gradeSlider){setGrade({[gradeSlider]:gradeValue(gradeSlider,+e.target.value)});return}
 if(slide){moveOutput({[slide]:transformValue(slide,+e.target.value/(isZoom(slide)?100:1))});return}
 if(e.target.id==='pgSeek'){e.target.dataset.drag='1';refresh();return}
 const t=e.target,pg=mode===3||inspectingProgram;
 if(t.id==='pan'||t.id==='pageZoom'){session[t.id==='pan'?'pan':'zoom']=+t.value;api('adjust',{[t.id]:+t.value}).catch(fail)}
 if(t.id==='scrub'){
  if(by('needle'))by('needle').style.left=t.value*100+'%';
  if(by('clock5'))by('clock5').textContent=time(t.value*(pg?status.duration:preview.duration));
 }
 if(t.id==='pgVol'||t.id==='vol'&&pg){setProgramVolume(+t.value).catch(fail);return}
 if(t.id==='vol')setPreviewVolume(+t.value);
};
root.onchange=e=>{
 if(e.target.hasAttribute('data-cam-number'))return cameraEdit(e.target,true)
 if(e.target.dataset.key==='captureFade'){
  const t=e.target;
  if(!t.value||!t.checkValidity()){t.value=pref.captureFade;return}
  pref.captureFade=+t.value;savePrefs();return
 }
 if(e.target.dataset.clipSlider){saveShow();return}
 if(e.target.dataset.slide||e.target.dataset.gradeSlider){savePrefs();return}
 if(e.target.dataset.imageField){
  const t=e.target;
  editImageValue(t.dataset.imageField,t.dataset.n,t.value.trim()&&Number.isFinite(+t.value)?+t.value:null);return
 }
 if(e.target.id==='pgSeek'){
  delete e.target.dataset.drag;
  if(!pending){const {start,span}=programBounds();seekTo(start+e.target.value*span,true).catch(fail)}
  return
 }
 const t=e.target,k=t.dataset.key,d=currentDoc();
 if(t.id==='vol'||t.id==='pgVol'){savePrefs();return}
 if(ads()&&(k==='playback'||k==='next')){notify('Chế độ 24/7 luôn lặp danh sách');draw();return}
 if(k==='playback'||k==='next'){setPlayback(k==='next'?(t.checked?'next':'stop'):t.value).catch(fail);return}
 if(k==='monitorRate'){
  ops.monitor=+t.value;saveOps();lastMonitor=0;
  if(!ops.monitor)clearMonitor();
  root.querySelector('.monitor')?.classList.toggle('quiet',!!session&&!ops.monitor);
  refresh();return
 }
 if(k==='outputFPS'){pref.outputFPS=+t.value;savePrefs();queueOutputConfig();draw();return}
 if(k==='display'){
  pref.display=t.value;
  if(ads()){ops.wall=t.value;saveOps()}
  savePrefs();queueOutputConfig();draw();return
 }
 if(k==='stillSeconds'){
  if(!t.value||!t.checkValidity()){t.value=durationFor(d);notify('Nhập từ '+t.min+' đến '+t.max+' giây',true);return}
  d.secondsPerPage=+t.value;saveShow();draw();
  return
 }
 if(k==='in'||k==='out'){
  const v=source(),n=+t.value,lo=k==='in'?n:v.in||0,hi=k==='out'?n:v.out||v.seconds;
  if(!t.value||lo<0||hi<=lo||hi>v.seconds+.0005||lo>=v.seconds){
   t.value=v[k]??(k==='in'?0:+v.seconds.toFixed(3));notify('Cần 0 ≤ In < Out ≤ '+v.seconds.toFixed(3)+' giây',true);return
  }
  v[k]=Math.min(n,v.seconds);applyTrim(v,k==='in');
  notify('Đã áp dụng · In '+lo+' s · Out '+(+hi.toFixed(3))+' s');return
 }
 if(k==='fileFilter'){filter=t.value;draw();return}
 if(t.id==='scrub'){
  const pg=mode===3||inspectingProgram;
  seekTo(t.value*(pg?status.duration:preview.duration),pg).catch(fail);return
 }
 if(t.dataset.pagepick!=null){d.skip[t.checked?'delete':'add'](+t.dataset.pagepick);draw();return}
 if(!k)return;
 if(t.type==='number'&&!t.checkValidity()){t.reportValidity();return}
 let value=t.type==='checkbox'?t.checked:t.value;
 if(k==='document'){action(k,value).catch(fail);return}
 if(k==='preset'){let size=value==='src'?source()?.res:value;if(size?.includes('×'))[pref.w,pref.h]=size.split('×').map(Number)}
 else if(k==='track')d.track=+value;

 else pref[k]=typeof pref[k]==='number'&&Number.isFinite(+value)||['edge','fps','pair','hz','speed','fade','window'].includes(k)&&Number.isFinite(+value)?+value:value;
 if(k==='slideFade'&&(!Number.isFinite(pref.slideFade)||pref.slideFade<.1)){t.value=pref.slideFade=.5}
 if(k==='uid')pref.pair=0;
 if(k==='speed'){if(!inspectingProgram&&mode===2)preview.playbackRate=pref.speed;if(inspectingProgram||mode===3||session?.item===source())api('adjust',{speed:pref.speed}).catch(fail)}
 if(['uid','pair','delay'].includes(k))queueOutputConfig();
 savePrefs();if(['display','slideMode','uid','preset','edge','track','allDocs'].includes(k))draw()
};
document.addEventListener('keydown',e=>{
 if(e.target.closest('.clipFitMenu')){
  if(e.key==='Escape'){const menu=e.target.closest('.clipFitMenu');menu.open=false;menu.querySelector('summary').focus()}
  return
 }
 if(locked||by('signage')?.open||by('showPop')||!mode||e.target.closest('input,select,textarea')||by('dialog')?.open)return;
 if(e.target.id==='clock5'&&e.key==='Enter'){e.preventDefault();editClock();return}
 const key={ArrowLeft:'prev',ArrowRight:'next',Enter:'take',' ':mode===3&&!session?.path?'take':'toggle'}[e.key];
 if(key){e.preventDefault();if(!e.repeat){if(key==='toggle')toggleTransport();else action(key).catch(fail)}}
});
function autoCandidates(live){
 const current=live.doc||live.item, group=live.group;
 if(!current)return [];
 const candidates=[];
 if(live.doc?.pages[live.page+1])candidates.push({item:current,group,page:live.page+1});
 const list=group?playable(group):queued?[current]:ordered();
 const index=list.indexOf(current);
 const append=(items,folder)=>items.forEach(item=>candidates.push({item,group:folder,page:0}));
 if(index>=0)append(list.slice(index+1),group);
 if(queued)append(playable(queued),queued);
 else if(group?.loop&&index>=0)append(list.slice(0,index+1),group);
 else if(pref.repeatAll){
  const all=ordered(), at=all.indexOf(current);
  if(group)append(all.slice(at+1).filter(item=>item.group!==group),null);
  append(all.slice(0,at+1).filter(item=>!group||item.group!==group),null);
 }
 return candidates
}
function autoCandidateKey(item,page){
 return JSON.stringify([item.path,isDoc(item)?page:0])
}
async function advanceAutomatically(live,mediaFailed=false){
 let version=takeVersion;
 const failures=mediaFailed?new Set(live.autoFailures):new Set();
 if(mediaFailed)failures.add(autoCandidateKey(live.doc||live.item,live.page));
 for(const {item,group,page} of autoCandidates(live)){
  if(session!==live||pending||takeVersion!==version)return;
  const key=autoCandidateKey(item,page);
  if(failures.has(key))continue;
  try{
   if(isDoc(item))await take(3,page,item,true,group);
   else await take(2,videos.indexOf(item),null,true,group);
   if(session===live)return;
   if(group&&session?.group===group&&group===queued){queued=null;syncTake(false)}
   if(session)session.autoFailures=failures;
   return
  }catch(error){
   if(!error.mediaFailed)throw error;
   if(session!==live||takeVersion!==version+1)return;
   failures.add(key);
   live.autoFade=0;
   version=takeVersion
  }
 }
 if(session!==live)return;
 if(failures.size){notify('Đã bỏ qua '+failures.size+' mục lỗi · Không còn mục phát tiếp');return}
 if(live.group||queued)await stop()
}
// Measure overlap in wall-clock seconds even when playback rate is not 1x.
function handoff(s,r){
 s.autoFade=0;
 if(s.kind!==2||!s.path||(!ads()&&pref.loop)||!(pref.next||s.group||queued))return false;
 if(r.ended)return true;
 if(!pref.fade||r.transitioning||r.black||!r.decoded||r.error)return false;
 const speed=r.speed||pref.speed||1,clip=s.item;
 const end=Math.min(clip.out||Infinity,r.duration||clip.seconds);
 const left=(end-r.time)/speed;
 if(left>pref.fade+1.5)return false;
 const target=autoTarget();
 if(!target)return false;
 const nextLength=target.still?durationFor(target):((target.out||target.seconds)-(target.in||0))/pref.speed;
 const length=Math.min(pref.fade,(end-(clip.in||0))/(2*speed),nextLength/2);
 if(!(length>0))return false;
 if(!target.still&&left<=length+1.5){
  const key=[target.compat||target.path,target.in||0,ops.silent].join('|');
  if(s.primeKey!==key){
   s.primeKey=key;
   api('warm',{path:window.hsWindows?target.path:target.compat||target.path,prime:true,in:target.in||0,silent:ops.silent}).catch(()=>{if(s===session)s.primeKey=null})
  }
 }
 if(left>length+.012)return false;
 s.autoFade=length;return true
}
let drawnAt=0,drawnSeq,checking=false,cycles=0,lastLocal=0;
async function update(){
 if(checking)return;checking=true;
 try{
  cycles++;
  await flushOutputConfig();
  if(session&&!pending&&!rotating&&!programControlsPending){
   const old=session,rev=controlVersion,seekRev=seekRevision;
   const hz=document.hidden||locked?0:ops.monitor,now=performance.now();
   const monitor=hz>0&&now-lastMonitor>=1000/hz-3;
   if(monitor)lastMonitor=now;
   const r=await api('status',{monitor,monitorHz:hz,lastFrame:requestedFrame<0?0:requestedFrame});
   if(seekRev!==seekRevision||seekLock?.owner===old||rev!==controlVersion||programControlsPending||old.seq!==r.seq&&r.title)return;
   if(old===session&&!pending){
    const lostDisplay=status.route==='Display'&&r.route==='Program';
    const skipFailed=!ads()&&r.mediaFailed&&(pref.next||old.group||queued);
    status=r;if(r.error&&!skipFailed)notify(r.error,true);
    if(ads()&&running&&!rotating&&!retryAt){
     const reason=checkHealth(old,r);
     if(reason){await recoverAds(reason);return}
    }
    if(lostDisplay){if(ads())logEvent('disconnect');notify('Đã ngắt màn hình · Program vẫn chạy');scanDisplays().catch(fail);draw()}
    if(!r.title){queued=null;session=null;clearMonitor();inspectingProgram=false;notify('Đầu ra đã ngừng',true);draw()}
    else if(!r.seeking&&!old.advanced&&!old.win&&(skipFailed||!r.paused&&!r.freeze)&&(skipFailed||handoff(old,r)||(old.kind===3&&!old.path&&((old.doc?.still?pref.next:pref.slideAuto)||old.group||queued)&&r.time>=durationFor(old.doc,old.page)))){
     old.advanced=true;
     try{if(ads()&&running)await rotateAds(liveItem());else await advanceAutomatically(old,skipFailed)}
     catch(e){fail(e)}
     finally{old.autoFade=0}
    }
   }
  }
  if(cycles%15===0&&(batch.running||mode===1&&sub===1)){
   const was=batch.running;batch=await native('convert_snapshot')||{};
   if(was&&!batch.running&&batch.finished)notify('Hoàn tất '+batch.finished.done+' · Lỗi '+batch.finished.error+' · Hủy '+batch.finished.cancelled);
   jobs5()
  }
  if(document.hidden||locked)checkPreviewOut();
  else if(!ads()||ops.monitor||ops.preview||!session||session.seq!==drawnSeq||Date.now()-drawnAt>=950||seekLock){
   refresh();drawnAt=Date.now();drawnSeq=session?.seq
  }
 }catch(e){
  if(ads()&&running&&/Bộ phát|player|IPC/i.test(String(e)))await recoverAds('IPC · '+e);else throw e
 }finally{checking=false}
}
// Signage preferences are machine-local. Schedules travel with the playlist.
const opsKey='hs-lite.operations.v1';
let ops=Signage.defaults(),plan=Signage.plan(),locked=false,running=false,rotating=false,currentSlot='',retryAt=0,checkDisplayAt=0,lastMonitor=0,booting=true;
try{const saved=JSON.parse(localStorage.getItem(opsKey));if(saved&&Object.hasOwn(Signage.names,saved.profile))Object.assign(ops,saved)}catch{}
const ads=()=>ops.profile==='ads';
const saveOps=()=>localStorage.setItem(opsKey,JSON.stringify(ops));
const groupId=g=>g.uid??=(crypto.randomUUID?.()||String(Date.now()+Math.random()));
const outputDisplay=()=>Signage.display(displays,ads()?ops.wall:pref.display,ads()&&window.hsWindows&&ops.autoDisplay);
const activeSlot=()=>{
 const slot=Signage.active(plan);
 return slot===Signage.blackout&&!window.hsWindows?'*':slot
};
const hasProgram=()=>playlist.length||ops.backup||window.hsWindows&&(plan.home===Signage.blackout||plan.rules.some(r=>r.group===Signage.blackout));
const slotItems=(slot=activeSlot())=>slot==='*'?ordered():slot==='-'?playable(null):groups.filter(g=>groupId(g)===slot).flatMap(playable);
function safePlan(value){
 const key=k=>typeof k==='string'&&k.length<=100;
 const validTime=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
 return key(value?.home)&&Array.isArray(value.rules)&&value.rules.every(r=>r&&key(r.group)&&validTime(r.from)&&validTime(r.to)&&Array.isArray(r.days)&&r.days.every(n=>Number.isInteger(n)&&n>=0&&n<7))?value:Signage.plan()
}
function logEvent(event,detail='',s=session){
 const row={time:new Date().toISOString(),local:new Date().toLocaleString('vi-VN'),event,file:s?.doc?.path||s?.item?.path||s?.title||'',route:status.route||'',seconds:s?Math.round((Date.now()-s.at)/10)/100:0,detail:String(detail)};
 api('logPlay',{row}).catch(()=>notify('Không ghi được nhật ký',true))
}
function operationConfig(c){
 c.silent=ops.silent;
 if(c.silent){c.uid='';c.pair=0;c.delay=0}
 return c
}
function paintProfile(){
 const b=by('sgOpen');b.className=ops.profile;b.textContent=ads()?'● Quảng cáo 24/7':ops.profile==='eco'?'Tiết kiệm · 24/7':'Quảng cáo 24/7';
 by('machineStats')?.classList.toggle('fpsOnly',!ops.stats);
}
function lockDesk(){
 if(locked)return;
 locked=true;
 const cover=document.createElement('div');cover.id='sgUnlock';
 cover.innerHTML='<button>Đã khóa · Nhấn giữ 2 giây để mở</button>';document.body.append(cover);
 const b=cover.firstChild;let timer;
 b.onpointerdown=e=>{if(e.button!==0)return;clearTimeout(timer);timer=setTimeout(()=>{locked=false;cover.remove()},2000)};
 b.onpointerup=b.onpointerleave=b.onpointercancel=()=>clearTimeout(timer);
 document.activeElement?.blur();
}
document.addEventListener('keydown',e=>{
 if(locked){e.preventDefault();e.stopImmediatePropagation()}
 else if(by('signage')?.open)e.stopImmediatePropagation()
},true);
nav.insertAdjacentHTML('afterend',fxControls());
const headerTransition=nav.nextElementSibling;
headerTransition.id='headerTransition';
const transitionMode=headerTransition.querySelector('select');
const transitionTime=headerTransition.querySelector('input');
transitionMode.setAttribute('aria-label','Chuyển clip');
transitionTime.setAttribute('aria-label','Thời gian Fade (giây)');
function syncTransitionControls(){
 transitionMode.value=pref.fade?'Fade':'Cut';
 transitionTime.value=pref.fadeTime;
 transitionTime.disabled=!pref.fade;
}
headerTransition.onchange=({target})=>{
 if(target===transitionMode)pref.fade=target.value==='Fade'?pref.fadeTime:0;
 else if(target.value&&target.checkValidity())pref.fade=pref.fadeTime=+target.value;
 else notify('Nhập thời gian Fade từ 0,05 đến 30 giây',true);
 syncTransitionControls();savePrefs();saveShow()
};
syncTransitionControls();
const openOps=document.createElement('button');openOps.id='sgOpen';headerTransition.after(openOps);paintProfile();
openOps.onclick=async()=>{
 if(by('signage'))return;
 try{ops.login=await api('loginState')}catch{}
 Signage.show({settings:ops,program:plan,folders:groups.map(g=>[groupId(g),g.name]),api,escape:esc,lock:lockDesk,apply:applyOps,windows:!!window.hsWindows})
};
async function applyOps(draft,schedule){
 if(pending||rotating||restoring)throw Error('Đang chuyển nguồn hoặc tải lại dự án');
 const changed=JSON.stringify(schedule)!==JSON.stringify(plan),first=draft.profile==='ads'&&!ads();
 if(draft.login!==ops.login)await api('login',{enabled:draft.login});
 if(draft.profile!==ops.profile)await api('guard',{enabled:draft.profile==='ads'});
 if(first)draft.wall=pref.display||'';
 ops=draft;plan=schedule;saveOps();paintProfile();
 if(ads()){pref.repeatAll=pref.next=true;pref.loop=false;queued=null;savePrefs()}
 if(!ops.preview){releasePreview()}
 else if(preview===localPV){closePV();activePreview=null}
 if(ops.silent)webVideo.muted=true;
 if(!ops.monitor)clearMonitor();
 if(!ops.wave)for(const v of videos){delete v.wave;delete v.film}
 saveShow();
 if(!ads()&&session?.blackout)await stop();
 if(session){
  const config=operationConfig({...configure(),clip:liveItem()?.transform});
  await command('config',{config});session.options.config=config;
  await command('adjust',{loop:ads()?false:pref.loop,volume:ops.silent?0:pref.volume});
  if(ads())session.advanced=false
 }
 running=ads()&&!!session;
 await api('awake',{enabled:running});
 draw();
 if(ads()&&(first||changed||!session||session.fallback)){
  if(hasProgram()){running=true;await rotateAds(null,true)}
  else notify('Thêm tệp và nhấn TAKE để bắt đầu chạy 24/7')
 }
 if(!ads())notify(Signage.names[ops.profile]+' · Đã áp dụng');
}
function releasePreview(){
 preview.pause();closePV();previewVersion++;activePreview=null;
 webVideo.onerror=webVideo.onloadedmetadata=null;webVideo.removeAttribute('src');webVideo.removeAttribute('poster');webVideo.load()
}
async function loadCompatible(v){
 if(v.video!=='DXV3'&&!v.needsProxy)return v.path;
 if(v.compat){try{return await api('access',{path:v.compat})}catch{delete v.compat}}
 notify('Chuẩn bị bản phát H.264 cho '+base(v.path));
 return v.compat=await api('compatible',{path:v.path})
}
function noteTake(previous){
 if(ads()){
  if(previous)logEvent('end','',previous);
  if(!running)currentSlot=activeSlot();
  running=true;retryAt=0;
  session.progressAt=Date.now();session.decoded=0;session.loops=0;
  if(!previous)api('awake',{enabled:true}).catch(fail)
 }
}
const quarantined=new Map();
let runEpoch=0;
async function showScheduledBlack(token){
 if(session?.blackout&&status.black&&!status.error)return;
 const previous=session;
 const options={blackout:true,title:'Màn đen theo lịch',config:operationConfig(configure())};
 const result=await command('take',options);
 if(token!==runEpoch||!running)return;
 if(previous&&!previous.blackout)logEvent('end','',previous);
 session={kind:3,blackout:true,title:options.title,options,seq:result.seq,at:Date.now(),advanced:true};
 clearMonitor();
 await api('awake',{enabled:true});
 logEvent('blackout');notify(options.title);draw()
}
async function rotateAds(after,reset=false){
 if(rotating||pending||!running||!ads())return;
 const token=runEpoch;
 rotating=true;
 try{
  const slot=currentSlot=activeSlot();
  if(slot===Signage.blackout){
   retryAt=0;await showScheduledBlack(token);return
  }
  let list=slotItems(slot);
  if(!list.length&&slot!==plan.home)list=slotItems(plan.home);
  const start=reset?0:list.indexOf(after)+1;
  for(let n=0;n<list.length&&token===runEpoch&&running;n++){
   const x=list[(start+n)%list.length];
   if((quarantined.get(x)||0)>Date.now())continue;
   try{
    await playMember(x,null,0);
    if(session&&liveItem()===x)return;
   }catch(e){
    if(token!==runEpoch)return;
    quarantined.set(x,Date.now()+30000);logEvent('skip',x.path+' · '+e);notify('Bỏ qua · '+base(x.path),true)
   }
  }
  if(token!==runEpoch||!running||activeSlot()!==slot)return;
  retryAt=Date.now()+15000;
  if(ops.backup&&session?.fallback!==ops.backup){
   const config=operationConfig({...configure(),clip:{}});
   const options={slide:ops.backup,title:'Ảnh dự phòng',fade:0,config};
   const r=await command('take',options);
   if(token!==runEpoch)return;
   session={kind:3,title:options.title,fallback:ops.backup,options,seq:r.seq,at:Date.now(),advanced:true};
   await api('awake',{enabled:true});logEvent('fallback',ops.backup);draw()
  }else if(!ops.backup&&window.hsWindows&&plan.home===Signage.blackout){
   await showScheduledBlack(token)
  }
  notify('Không có tệp khả dụng · Thử lại sau 15 giây',true)
 }catch(e){logEvent('error',e);fail(e);retryAt=Date.now()+15000}
 finally{rotating=false}
}
async function recoverAds(reason){
 if(!running||!ads()||rotating||pending)return;
 const x=liveItem(),token=runEpoch;
 logEvent('recovery',reason);
 if(x&&(!String(reason).startsWith('IPC')||!session.announced))quarantined.set(x,Date.now()+25000);
 if(session)session.advanced=true;
 if(!status.title||/IPC|treo|Bộ phát/.test(String(reason))){
  await api('resetPlayer').catch(fail);status={};session=null;clearMonitor()
 }
 if(token===runEpoch)await rotateAds(x)
}
function checkHealth(s,r){
 const now=Date.now();
 if(!r.title||r.error)return r.error||'IPC · Bộ phát đã dừng';
 if(s.blackout)return;
 if(!s.announced&&(r.decoded||s.doc?.still)){
  s.announced=true;logEvent('start',currentSlot)
 }
 if(r.paused||r.freeze||r.black||r.ended){s.progressAt=now;return}
 if(!s.path)return;
 if(r.decoded!==s.decoded||r.loops!==s.loops){s.decoded=r.decoded;s.loops=r.loops;s.progressAt=now}
 if(now-s.progressAt>8000)return 'Video treo quá 8 giây';
}
let maintenanceBusy=false,repairAt=0;
async function maintenance(){
 if(maintenanceBusy||booting||!running||!ads()||pending||rotating||restoring)return;
 maintenanceBusy=true;
 const epoch=runEpoch;
 try{
  if(activeSlot()!==currentSlot){logEvent('schedule',activeSlot());await rotateAds(null,true)}
  if(Date.now()>repairAt){
   repairAt=Date.now()+30000;
   for(const slot of playlist.filter(x=>x.offline==='missing')){
    if(epoch!==runEpoch||!running)return;
    try{await reopenEntry(slot,slot.path);saveShow();draw()}catch{}
   }
  }
  if(retryAt&&Date.now()>=retryAt)await rotateAds(null,true);
  if((ops.wall||window.hsWindows&&ops.autoDisplay)&&Date.now()>=checkDisplayAt){
   checkDisplayAt=Date.now()+4000;
   await scanDisplays()
  }
 }catch(e){logEvent('maintenance',e);fail(e)}finally{maintenanceBusy=false}
}
async function checkShow(files) {
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const log=message=>api('testReport',{message});
 const assert=(cond,msg)=>{if(!cond)throw Error(msg)};
 async function until(fn,label,max=12000){
  const start=performance.now();
  while(!fn()){if(performance.now()-start>max)throw Error(label+' · '+msg+' · '+(status.error||'')+' · '+status.time+' PV='+webVideo.currentSrc+' paused='+webVideo.paused+' ready='+webVideo.readyState+' t='+webVideo.currentTime);await delay(45)}
 }
 const live=async x=>until(()=>!pending&&liveItem()===x&&status.seq===session?.seq&&status.time>0.12&&status.decoded>1,'Program '+x.path);
 const click=selector=>{const node=root.querySelector(selector);assert(node,selector);node.click()};
 await until(()=>!booting,'boot');
 pref.display='';ops.silent=true;ops.preview=30;pref.fade=0;pref.volume=0;
 if(!sessionStorage.hsTest){
  assert(!playlist.length,'Profile not empty');
  const g={name:'Thư mục thử',loop:true,closed:false};groups.push(g);
  await add(files.slice(0,2),true,false,g);await add(files.slice(2),true,false,null);
  assert(playlist.length===4,'Import '+playlist.length);
  saveShow();await log('Import 4 OK');sessionStorage.hsTest='reload';location.reload();return
 }
 assert(playlist.length===4&&playlist.every((x,i)=>!x.offline&&x.path===files[i]),'restore');
 await log('Restore 4 OK');
 await setPlayback('stop');
 for(const [i,x] of playlist.entries()){
  click('.rail [data-act=cue][data-n="'+i+'"]');
  await until(()=>selected()===x&&decodeURIComponent(webVideo.currentSrc).replaceAll(String.fromCharCode(92),"/").endsWith(x.path.replaceAll(String.fromCharCode(92),"/"))&&webVideo.readyState>=2&&webVideo.videoWidth>0&&activePreview===x.path,'Preview '+i);
  await until(()=>!webVideo.seeking,'Preview seek '+i);webVideo.currentTime=0;await webVideo.play();await until(()=>webVideo.currentTime>0.06,'Preview clock '+i);webVideo.pause();
  click('[data-act=take]');await live(x);
  await log('Preview TAKE Program '+i+' OK '+status.backend);
 }
 await action('liveToggle');await until(()=>status.paused,'pause');
 await action('liveToggle');await until(()=>!status.paused,'resume');
 await log('Pause/resume OK');
 await stop();pref.fade=0.45;
 await action('independentPreview');await runGroup(groups[0]);await live(playlist[0]);
 cue(playlist[3]);await until(()=>status.transitioning,'Fade');await live(playlist[1]);assert(selected()===playlist[3],'loop preview');
 await live(playlist[0]);assert(selected()===playlist[3],'loop wrap');
 await log('Fade + folder loop OK');
 await stop();await setPlayback('all');pref.fade=0;cue(playlist[2]);await take();await live(playlist[2]);cue(playlist[1]);
 await live(playlist[3]);assert(selected()===playlist[1],'list preview');
 await live(playlist[0]);assert(selected()===playlist[1],'list wrap');
 await log('Cut + list loop OK');
 await action('independentPreview');cue(playlist[0]);
 click('.clipProperties > summary');click('.clipFitMenu summary');click('[data-act=chooseClipFit][data-n=Fill]');click('.clipFitMenu summary');
 const fit=root.querySelector('.clipFitMenu summary');fit.focus();
 await live(playlist[1]);await live(playlist[2]);
 assert(fit===document.activeElement&&fit.isConnected&&fit.parentNode.open&&selected()===playlist[0]&&playlist[0].transform.fit==='Fill','Fill focus');
 click('.clipProperties > summary');await live(playlist[3]);assert(selected()===playlist[3],'resume follow');
 await log('Fill focus + follow OK');await stop();
 assert(headerTransition.nextElementSibling===openOps,'Cut/Fade placement');
 assert(by('headerOutputFPS')?.parentElement.previousElementSibling?.dataset.stat==='gpu','Output FPS placement');
 ops={...ops,profile:'ads',silent:true};
 plan={home:Signage.blackout,rules:[]};
 running=true;await rotateAds(null,true);
 assert(session?.blackout&&status.black,'Scheduled blackout');
 plan={home:groupId(groups[0]),rules:[]};
 await rotateAds(null,true);await live(playlist[0]);
 assert(!status.black&&status.backend==='libmpv / Direct3D 11','Scheduled resume via libmpv');
 await log('Scheduled blackout + libmpv resume OK');
 await stop();await log('PASS');
}


async function startOperations(){
 await restoreShow();booting=false;
 if(ads()){
  const t=Date.now(),recent=JSON.parse(localStorage.getItem('hsLiteStarts')||'[]').filter(x=>x>t-60000);
  localStorage.setItem('hsLiteStarts',JSON.stringify([...recent,t]));
  if(recent.length>=3){notify('Mở nhiều lần trong một phút · Tạm ngừng tự chạy. Nhấn TAKE để phát.',true);return}
  await api('guard',{enabled:true});
  await scanDisplays().catch(fail);
  pref.next=pref.repeatAll=true;pref.loop=false;savePrefs();draw();
  if(ops.auto&&hasProgram()){running=true;await rotateAds(null,true)}
 }else if(ops.auto&&selected())await playMember(selected(),null,0)
}
setInterval(()=>maintenance().catch(fail),1000);

if(native){
 tab(2);startOperations().catch(e=>{booting=false;fail(e)});
 if(window.hsTestFiles)checkShow(window.hsTestFiles).catch(e=>api('testReport',{message:'FAIL '+e.message+' '+e.stack}));

 reloadDevices().catch(fail);
 window.__TAURI__.event?.listen('tauri://drag-drop',e=>{const p=e.payload.position,d=p&&dropTarget(document.elementFromPoint(p.x/devicePixelRatio,p.y/devicePixelRatio));add(e.payload.paths,true,false,d?d.g:targetGroup).catch(fail)}).catch(fail);
 window.__TAURI__.event?.listen('document-image-progress',e=>notify('Đang xuất '+e.payload.completed+' / '+e.payload.total)).catch(fail);
 // Poll media independently of the display refresh rate. Keep tighter timing
 // near Out and during transitions, even with the operator window hidden.
 let pollTimer;
 function poll(){
  const visible=!document.hidden&&!locked;
  const local=visible&&!camView&&preview===localPV&&mode===2&&!inspectingProgram;
  const now=performance.now();
  const previewActive=mode===2&&!inspectingProgram&&activePreview&&!preview.paused;
  if(local&&!pvBusy&&ops.preview&&now-lastLocal>=1000/ops.preview-3&&(!pvState.paused||pvState.seeking||!pvImage.getAttribute('src')||now-lastLocal>450)){
   lastLocal=now;
   pvBusy=true;
   pvSend('status',{monitor:true,monitorHz:ops.preview,lastFrame:pvState.frameID||0}).finally(()=>{pvBusy=false;if(!session)refresh()})
  }
  const remaining=session?.doc?.still?durationFor(session.doc)-status.time:
   ((session?.item?.out||status.duration)-status.time)/(status.speed||1);
  const moving=session&&!status.paused&&!status.ended&&!status.freeze&&!session.fallback;
  const nearEnd=moving&&(pref.next||session.group||queued)&&remaining<pref.fade+.65;
  const transitioning=moving&&(status.transitioning||Date.now()-session.at<600);
  let delay=200;
  if(nearEnd||transitioning)delay=16;
  else if(previewActive&&source()?.out&&source().out-preview.currentTime<.5)delay=16;
  else if(visible&&(session||previewActive||local)){
   const hz=Math.max(session?ops.monitor:0,previewActive||pvState.seeking?ops.preview:0);
   if(hz)delay=Math.min(delay,Math.round(1000/hz))
  }
  if(session||batch.running||previewActive&&!local||outputConfigRequested)update().catch(fail);
  pollTimer=setTimeout(poll,delay)
 }
 function wake(){
  clearTimeout(pollTimer);
  pollTimer=setTimeout(poll,0)
 }
 document.addEventListener('visibilitychange',wake);
 root.addEventListener('click',wake);
 root.addEventListener('change',wake);
 document.addEventListener('keydown',wake);
 webVideo.addEventListener('play',wake);
 for(const event of ['pause','ended','seeked','loadedmetadata']){
  webVideo.addEventListener(event,()=>{if(preview===webVideo&&mode===2&&!inspectingProgram)refresh()})
 }
 poll()
}
window.addEventListener('DOMContentLoaded',()=>{
 const bar=document.createElement('div')
 bar.id='machineStats'
 const labels={cpu:'CPU toàn máy',ram:'RAM ước tính đang dùng, gồm bộ nhớ ứng dụng, hệ thống và bộ nhớ nén',gpu:'Mức sử dụng GPU'}
 for(const [key,label] of Object.entries(labels)){
  const cell=document.createElement('div')
  cell.title=label
  cell.innerHTML='<span>'+key.toUpperCase()+'</span><b>—</b>'
  cell.dataset.stat=key;bar.append(cell)
 }
 const output=document.createElement('div');
 output.dataset.stat='fps';
 output.title='Số khung hình thực tế mỗi giây trên màn hình ngoài';
 output.innerHTML='<span>FPS</span><b id="headerOutputFPS">'+measuredOutput()+'</b>';
 bar.append(output);
 openOps.after(bar)
 async function sample(){
  bar.classList.toggle('fpsOnly',!ops.stats);if(!ops.stats||document.hidden||locked)return;
  const values=await api('machineStats').catch(()=>({}))
  for(const cell of bar.children){
   const key=cell.dataset.stat,n=values[key],valid=Number.isFinite(n)
   if(key==='fps')continue;
   setText(cell.querySelector('b'),valid?n+'%':'—')
   cell.title=labels[key]+(!valid?' · Không có dữ liệu':'')
   cell.classList.toggle('high',valid&&n>=90)
  }
 }
 sample().finally(function again(){setTimeout(()=>sample().finally(again),ops.stats?2500:4000)})
})
})();
