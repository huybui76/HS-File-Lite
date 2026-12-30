'use strict';
(()=>{
if(!window.hsWindows)return;
const rpc=(op,args={})=>window.__TAURI__.core.invoke('studio',{a:{...args,op}});
async function url(path){
 const canonical=await rpc('access',{path});
 return window.__TAURI__.core.convertFileSrc(canonical)
}
let pg=null,wall=null,wallCtx,screenId,seq=0

const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{alpha:false})
const monitor=document.createElement('canvas')
const correctedWall=document.createElement('canvas')
const clock=()=>performance.now()/1000
const elapsed=()=>pg.v?pg.v.currentTime:pg.offset+(pg.paused?0:clock()-pg.start)
// Measure Program frames actually painted, separately from the UI refresh rate.
let paintCount=0,paintEpoch=clock(),paintFps=0
function measureFrames(){
 const now=clock(),dt=now-paintEpoch
 if(dt>=.95){paintFps=Math.round(paintCount/dt);paintCount=0;paintEpoch=now}
 return pg?paintFps:0
}
const colorFilters=new Map()
function renderColorFilter(id,grade){
 const cached=colorFilters.get(id)
 if(cached&&cached.grade===grade)return cached.url
 const value=(key,fallback,lo,hi)=>Number.isFinite(grade?.[key])?Math.min(hi,Math.max(lo,grade[key])):fallback
 const brightness=value('brightness',0,-100,100),contrast=value('contrast',100,0,200)/100,temp=value('temperature',0,-100,100)/100
 const red=value('red',255,0,255)/255,green=value('green',255,0,255)/255,blue=value('blue',255,0,255)/255
 if(!grade||!brightness&&contrast===1&&!temp&&red===1&&green===1&&blue===1){
  colorFilters.set(id,{grade,url:'none',matrix:cached?.matrix})
  return 'none'
 }
 let matrix=cached?.matrix
 if(!matrix){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('width','0');svg.setAttribute('height','0')
  svg.style.position='absolute'
  svg.innerHTML=`<filter id="${id}" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix"/></filter>`
  document.body.append(svg)
  matrix=svg.querySelector('feColorMatrix')
 }
 const exposure=1+brightness/100
 const gains=[red*(1+.22*temp),green,blue*(1-.22*temp)].map(gain=>gain*exposure)
 const coefficients=gains.flatMap((gain,i)=>[0,1,2].map(j=>i===j?gain*contrast:0).concat(0,gain*.18*(1-contrast)))
 matrix.setAttribute('values',[...coefficients,0,0,0,1,0].join(' '))
 const url=`url(#${id})`
 colorFilters.set(id,{grade,url,matrix})
 return url
}
function drawVideo(layer,video,c,source,w,h,filterId){
 const iw=video?.videoWidth||video?.naturalWidth,ih=video?.videoHeight||video?.naturalHeight
 if(!iw||!ih)return
 const local=c.clip||{},mode=local.fit||c.fit
 const scale=(mode==='Fill'?Math.max:Math.min)(w/iw,h/ih)
 const width=mode==='Stretch'?w:scale*iw,height=mode==='Stretch'?h:scale*ih
 layer.save()
 layer.translate(w/2+c.x,h/2+c.y+source.pan)
 layer.rotate(c.angle*Math.PI/180)
 layer.scale(c.zoom*source.zoom*(c.zoomX||1),c.zoom*source.zoom*(c.zoomY||1))
 layer.translate(local.x||0,local.y||0)
 layer.rotate((local.angle||0)*Math.PI/180)
 layer.scale((local.zoom||1)*(local.zoomX||1),(local.zoom||1)*(local.zoomY||1))
 layer.filter=renderColorFilter(filterId,local.grade)
 layer.drawImage(video,-width/2,-height/2,width,height)
 layer.restore()
}
function releaseVideo(video){
 if(!video)return;
 video.pause();
 video.removeAttribute('src');
 video.load()
}
function releaseOutgoing(){
 if(pg?.outgoing){releaseVideo(pg.outgoing.v);pg.outgoing=null}
}
let outputFrames=0,outputRate=null,outputAt=clock(),nextDraw=0
let wallPreviewFrame=canvas,paintGeneration=0,correctedAt=-1,correctedGrade;
let dirty=true,lastVideoFrame=-1;
function invalidate(){dirty=true}
function paint(){
 if(!pg)return
 const {pic,config:c}=pg,v=pg.v
 const img=v||pic,w=c.w,h=c.h
 const videoFrame=v?.getVideoPlaybackQuality().totalVideoFrames??0;
 if(!pg.freeze&&(dirty||pg.old||(v&&videoFrame!==lastVideoFrame))&&(!v||v.readyState>=2)){
  dirty=false;
  lastVideoFrame=videoFrame;
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
  ctx.save();ctx.fillStyle='black';ctx.fillRect(0,0,w,h)
  drawVideo(ctx,img,c,pg,w,h,'hsCurrentProgramColor')
  paintCount++;paintGeneration++;ctx.restore()
  if(pg.old){
   const remaining=1-((pg.fadePausedAt??clock())-pg.fadeStart)/pg.fade
   if(remaining>0){
    const old=pg.outgoing
    if(old&&old.v.readyState>=2&&(!old.out||old.v.currentTime<old.out)){
     const layer=pg.old.getContext('2d')
     layer.fillStyle='black';layer.fillRect(0,0,pg.old.width,pg.old.height)
     drawVideo(layer,old.v,old.config,old,pg.old.width,pg.old.height,'hsOutgoingProgramColor')
    }
    ctx.globalAlpha=remaining;ctx.drawImage(pg.old,0,0,w,h);ctx.globalAlpha=1
   }else{pg.old=null;releaseOutgoing()}
  }
 }
 if(wall&&!wall.closed){
  if(pg.black){wallCtx.fillStyle='black';wallCtx.fillRect(0,0,w,h)}
  else{
   wallPreviewFrame=wallFrame(c);
   wallCtx.drawImage(wallPreviewFrame,0,0,w,h)
  }
  outputFrames++
 }
}
function wallFrame(config){
 const filter=renderColorFilter('hsWallColor',config.grade)
 if(filter==='none')return canvas
 if(correctedWall.width!==canvas.width||correctedWall.height!==canvas.height){
  correctedWall.width=canvas.width;correctedWall.height=canvas.height
 }
 if(correctedAt!==paintGeneration||correctedGrade!==config.grade){
  const layer=correctedWall.getContext('2d',{alpha:false})
  layer.filter=filter
  layer.drawImage(canvas,0,0)
  correctedAt=paintGeneration;correctedGrade=config.grade
 }
 return correctedWall
}
let animationOwner=null,animationFrame=0;
function scheduleFrame(){
 if(!pg&&!wall)return;
 const owner=wall&&!wall.closed?wall:window;
 if(owner===animationOwner&&animationFrame)return;
 if(animationFrame){
  try{animationOwner.cancelAnimationFrame(animationFrame)}catch{}
 }
 animationOwner=owner;
 animationFrame=owner.requestAnimationFrame(()=>{
  animationFrame=0;
  scheduleFrame();
  drawFrame()
 })
}
function drawFrame(){
 if(!pg)return
 if(pg.v&&pg.loop&&pg.v.ended&&!pg.v.seeking){pg.v.currentTime=pg.lower;pg.v.play().catch(()=>{pg.ended=true})}
 if(pg.v&&pg.out&&pg.v.currentTime>=pg.out&&!pg.ended&&!pg.v.seeking){
  if(pg.loop)pg.v.currentTime=pg.lower
  else{pg.ended=true;pg.v.pause()}
 }
 if(wall?.closed){wall=null;pg.config.route='Program'}
 const now=clock()
 if(wall||pg.old){
  const step=1/(pg.config.fps||60)
  if(now+.002>=nextDraw){
   nextDraw=Math.max(nextDraw+step,now+step*.5)
   paint()
  }
 }
 if(now-outputAt>=1){
  outputRate=wall?Math.round(outputFrames/(now-outputAt)):null
  outputFrames=0;outputAt=now
 }
}
let lastTopologyCheck=0;
async function checkOutput(){
 if(wall?.closed){
  wall=null;
  if(pg)pg.config.route='Program';
  scheduleFrame()
 }
 if(!wall||clock()-lastTopologyCheck<2)return;
 lastTopologyCheck=clock();
 try{await rpc('screens')}catch{}
}
async function route(c){
 if(c.route==='Display'){
  if(!wall||wall.closed||screenId!==c.display){
   await rpc('wall',c)
   wall=window.open('about:blank','_blank')
   if(!wall)throw Error('Không mở được màn hình ngoài')
   screenId=c.display
   const surface=wall.document.createElement('canvas')
   surface.style.cssText='width:100vw;height:100vh;display:block'
   wall.document.body.style.cssText='margin:0;background:#000;cursor:none;overflow:hidden'
   wall.document.body.replaceChildren(surface)
   wallCtx=surface.getContext('2d',{alpha:false})
  }
  if(wallCtx.canvas.width!==c.w)wallCtx.canvas.width=c.w
  if(wallCtx.canvas.height!==c.h)wallCtx.canvas.height=c.h
 }else if(wall){wall=null;await rpc('hide')}
 scheduleFrame()
}
let standby=null
function primeVideo(path,start){
 if(standby?.path===path&&standby.start===start)return standby
 if(standby){standby.video.removeAttribute('src');standby.video.load()}
 const video=document.createElement('video')
 video.preload='auto';video.muted=true
 const entry={path,start,video}
 entry.ready=new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>finish(Error('Quá thời gian mở video')),8000)
  function finish(error){
   clearTimeout(timer);video.onloadeddata=video.onseeked=video.onerror=null
   if(error)reject(error);else resolve(video)
  }
  video.onerror=()=>finish(Error('Không đọc được video. Dùng MP4 H.264/AAC.'))
  video.onloadeddata=()=>{
   if(start>0&&Math.abs(video.currentTime-start)>.001){
    video.onseeked=()=>finish();video.currentTime=start
   }else finish()
  }
  url(path).then(src=>{video.src=src},error=>{video.onerror?.(error)})
 })
 entry.ready.catch(()=>{if(standby===entry)standby=null})
 standby=entry
 return entry
}
async function media(a){
 const next={title:a.title,config:a.config,start:clock(),offset:0,paused:!!a.startPaused,lower:a.in||0,out:a.out,loop:a.loop,pan:0,zoom:1}
 if(a.path){
  const prepared=primeVideo(a.path,a.time||a.in||0)
  const v=next.v=await prepared.ready
  if(standby===prepared)standby=null
  v.volume=a.volume??.65;v.playbackRate=a.speed||1;v.loop=a.loop&&!a.out&&!a.in
  try{
   if(a.config.uid)await v.setSinkId(a.config.uid)
   if(!a.startPaused)await v.play()
   v.muted=!!a.config.silent
  }catch(e){v.pause();throw e}
 }else{
  next.pic=new Image();next.pic.src=await url(a.slide);await next.pic.decode()
 }
 if(pg&&a.fade>0){
  if(pg)paint()
  next.old=document.createElement('canvas')
  next.old.width=pg?canvas.width:next.config.w
  next.old.height=pg?canvas.height:next.config.h
  const old=next.old.getContext('2d',{alpha:false})
  if(pg&&!pg.black)old.drawImage(canvas,0,0)
  next.fade=a.fade
 }
 try{await route(next.config)}catch{next.config.route='Program';await route(next.config)}
 releaseOutgoing()
 const old=pg
 if(next.old&&old?.v&&!old.black&&!old.freeze&&!old.v.paused&&!old.ended){
  old.v.muted=true;old.v.loop=false;next.outgoing=old
  if(a.overlap){
   const end=old.out||old.v.duration
   next.fade=Math.min(next.fade,Math.max(0,(end-old.v.currentTime)/old.v.playbackRate))
  }
 }else releaseVideo(old?.v)
 invalidate();lastVideoFrame=-1;nextDraw=0;next.fadeStart=next.start=clock();if(!pg){paintCount=0;paintEpoch=clock();paintFps=0}pg=next;seq++;scheduleFrame();paint()
}
async function player(a){
 let op=a.op
 if(a.seq!=null&&a.seq!==seq)op='status'
 if(op==='togglePlayback')op=(pg?.v?pg.v.paused||pg.ended:pg?.paused)?'play':'pause'
 if(op==='resetPlayer')op='stop'
 if(op==='preload')return {queued:false}
 if(op==='warm'){if(a.prime)primeVideo(a.path,a.in||0);return {queued:!!a.prime}}
 if(op==='take'){
  try{await media(a)}catch(error){return {mediaFailed:true,error:error.message}}
 }
 if(op==='stop'){releaseVideo(standby?.video);standby=null;releaseOutgoing();releaseVideo(pg?.v);pg=null;await route({})}
 if(!pg)return {title:'',seq}
 const v=pg.v
 if(op==='status')void checkOutput();
 if(op==='config'){
  if(v){if(v.sinkId!==(a.config.uid||''))await v.setSinkId(a.config.uid||'');v.muted=!!a.config.silent}
  await route(a.config);pg.config=a.config;invalidate();nextDraw=0;paint()
 }
 if(op==='play'){
  if(pg.fadePausedAt!=null){
   pg.fadeStart+=clock()-pg.fadePausedAt
   delete pg.fadePausedAt
   if(pg.outgoing)pg.outgoing.v.play().catch(releaseOutgoing)
  }
  if(v){if(v.ended||pg.ended)v.currentTime=pg.lower;pg.ended=false;await v.play()}
  else if(pg.paused){pg.start=clock();pg.paused=false}
 }
 if(op==='pause'){
  if(pg.old&&pg.fadePausedAt==null){pg.fadePausedAt=clock();pg.outgoing?.v.pause()}
  if(v)v.pause()
  else{pg.offset=elapsed();pg.paused=true}
 }
 if(op==='seek'&&v&&Number.isFinite(a.time)){
  pg.ended=false
  const upper=Math.max(pg.lower,Math.min(pg.out||v.duration,v.duration)-.001)
  v.currentTime=Math.max(pg.lower,Math.min(a.time,upper))
 }
 if(op==='adjust'){
  if(a.transform||a.grade||a.pan!=null)invalidate();
  if(v&&a.trim&&a.seq===seq){
   const trim=a.trim
   if(trim.reset||trim.in>=0&&trim.out>trim.in){
    const wasEnded=pg.ended||v.ended
    pg.lower=trim.reset?0:trim.in;pg.out=trim.reset?0:trim.out
    v.loop=pg.loop&&!pg.out&&!pg.lower
    if(wasEnded||v.currentTime<pg.lower||pg.out&&v.currentTime>=pg.out){
     v.currentTime=pg.lower;pg.ended=false
    }
   }
  }
  if(a.transform&&(a.seq==null||a.seq===seq)){
   for(const key of ['x','y','angle','zoom','zoomX','zoomY']){
    if(Number.isFinite(a.transform[key]))pg.config[key]=a.transform[key]
   }
   if(a.transform.clip&&typeof a.transform.clip==='object')pg.config.clip=a.transform.clip
   }
  if(a.grade&&a.seq===seq&&pg.config.route==='Display'){pg.config.grade=a.grade}
  if(v&&a.volume!=null)v.volume=a.volume
  if(v&&a.speed)v.playbackRate=a.speed
  if(v&&a.loop!=null){pg.loop=a.loop;v.loop=a.loop&&!pg.out&&!pg.lower}
  if(a.pan!=null)pg.pan=a.pan
 }
 if(op==='black'||op==='freeze'){pg[op]=!pg[op];invalidate();paint()}
 const ended=!!(pg.ended||v?.ended)
 const state={seq,title:pg.title,duration:v?.duration||0,time:elapsed(),paused:v?v.paused&&!ended:pg.paused,ended,black:pg.black,freeze:pg.freeze,seeking:v?.seeking,route:pg.config.route,clients:wall?1:0,fps:measureFrames(),outputFPS:wall?outputRate:null,speed:v?.playbackRate,mediaFailed:!!v?.error,error:v?.error?.message||'',decoded:v?.readyState>=2?1+Math.floor(v.currentTime*1000):0,transitioning:!!pg.old}
 if(a.monitor&&a.monitorHz){
  if(!wall&&!pg.old)paint()
  const height=Math.max(1,Math.round(480*canvas.height/canvas.width))
  if(monitor.width!==480||monitor.height!==height){monitor.width=480;monitor.height=height}
  const layer=monitor.getContext('2d',{alpha:false})
  if(pg.black){layer.fillStyle='black';layer.fillRect(0,0,monitor.width,monitor.height)}
  else layer.drawImage(wall?wallPreviewFrame:canvas,0,0,monitor.width,monitor.height)
  state.monitorCanvas=monitor
 }
 return state
}
const playbackOps=new Set(['warm','preload','status','take','play','pause','togglePlayback','stop','resetPlayer','config','black','freeze','seek','adjust'])
window.hsWindowsPlayer=async a=>{
 if(playbackOps.has(a.op)){
  try{return await player(a)}catch(error){return {error:String(error?.message||error),seq}}
 }
 if(a.op==='devices'){
  const devices=await navigator.mediaDevices.enumerateDevices();
  return {devices:devices.filter(d=>d.kind==='audiooutput'&&d.deviceId)
   .map(d=>({uid:d.deviceId,name:d.label||'Loa',channels:2}))}
 }
 return rpc(a.op,a)
};
})()
