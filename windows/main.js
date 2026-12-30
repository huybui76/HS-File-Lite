const {app,BrowserWindow,ipcMain,screen,dialog,shell,powerSaveBlocker}=require('electron')
const path=require('path'),fs=require('fs'),{execFile}=require('child_process')
const {promisify}=require('util'),run=promisify(execFile),p=fs.promises
const slash=x=>x.replaceAll('\\','/')
const perf=require('./performance')
app.on('before-quit',perf.close)
let main,wall,target,tmp,awake,guard=false
const logDir=path.join(app.getPath('userData'),'Playback')
const projectFilter=[{name:'HS File Lite',extensions:['hslite']}]
app.setAppUserModelId('studio.hs.hsfilelite')
if(!app.requestSingleInstanceLock())app.quit()
app.on('second-instance',()=>{if(main){main.restore();main.focus()}})
const screens=()=>screen.getAllDisplays().filter(x=>x.id!==screen.getPrimaryDisplay().id)
const closeWall=()=>{if(wall&&!wall.isDestroyed())wall.destroy();wall=null;target=null}
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required')
app.on('web-contents-created',(_,contents)=>{
 contents.on('before-input-event',(event,input)=>{
  if(input.key==='F5'||input.key==='BrowserRefresh'||((input.control||input.meta)&&!input.alt&&input.code==='KeyR'))event.preventDefault()
 })
})
app.whenReady().then(()=>{
 tmp=fs.mkdtempSync(path.join(app.getPath('temp'),'hs-file-'))
 main=new BrowserWindow({width:1380,height:860,minWidth:900,minHeight:620,backgroundColor:'#101c2d',icon:path.join(__dirname,'icon.ico'),autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'preload.js'),backgroundThrottling:false,contextIsolation:true,sandbox:true}})
 main.removeMenu()
 main.webContents.on('render-process-gone',()=>{
  closeWall()
  if(guard&&!main.isDestroyed())main.reload()
 })
 main.webContents.on('will-attach-webview',e=>e.preventDefault())
 main.webContents.on('will-navigate',e=>e.preventDefault())
 main.webContents.setWindowOpenHandler(({url})=>{
  const d=screens().find(x=>x.id===target)
  if(!d||url!=='about:blank')return {action:'deny'}
  return {action:'allow',overrideBrowserWindowOptions:{...d.bounds,show:false,frame:false,hasShadow:false,fullscreenable:true,alwaysOnTop:true,skipTaskbar:true,focusable:false,backgroundColor:'#000000',webPreferences:{backgroundThrottling:false,preload:undefined,contextIsolation:true,sandbox:true}}}
 })
 main.webContents.on('did-create-window',w=>{
  wall=w;w.removeMenu();w.setIgnoreMouseEvents(true)
  const d=screens().find(x=>x.id===target)
  if(!d){closeWall();return}
  w.setBounds(d.bounds)
  if(process.platform==='win32'){
   w.setFullScreen(true)
   w.setAlwaysOnTop(true,'screen-saver')
  }
  w.showInactive()
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  w.webContents.on('will-navigate',e=>e.preventDefault())
  w.on('closed',()=>{if(wall===w)wall=null})
 })
 screen.on('display-removed',(_,d)=>{if(d.id===target)closeWall()})
 screen.on('display-metrics-changed',(_,d,changes)=>{
  if(!wall)return
  if(!screens().some(x=>x.id===target))return closeWall()
  if(d.id===target&&changes.some(k=>['bounds','scaleFactor','rotation'].includes(k)))closeWall()
 })
 main.on('closed',()=>{closeWall();app.quit()})
 main.loadFile(path.join(__dirname,'ui','index.html'))
})
app.on('will-quit',()=>{if(tmp)fs.rmSync(tmp,{recursive:true,force:true,maxRetries:1})})
const tool=name=>process.platform==='win32'?path.join(__dirname,'bin',name+'.exe'):'/opt/homebrew/bin/'+name
const opts={windowsHide:true,encoding:'buffer',maxBuffer:128*1024*1024}
const probe=async path=>{
 const {stdout}=await run(tool('ffprobe'),['-v','error','-protocol_whitelist','file,pipe','-show_streams','-show_format','-of','json',path],opts)
 const {streams,format}=JSON.parse(stdout),v=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic),a=streams.find(s=>s.codec_type==='audio')
 const [n,d]=(v?.avg_frame_rate||'0/1').split('/'),fps=n/d||0,seconds=Number(format.duration)||0
 return {path,needsProxy:!['h264','vp8','vp9','av1'].includes(v?.codec_name)||/\.(avi|mkv)$/i.test(path),stamp:stamp(path),video:v?.codec_name==='dxv'?'DXV3':v?.codec_name.toUpperCase()||'—',audio:a?.codec_name.toUpperCase()||'—',audioOnly:!v,res:v?v.width+'×'+v.height:'',fps,seconds,frames:+v?.nb_frames||Math.round(seconds*fps),size:+format.size,alpha:/^(yuva|gbrap|rgba|bgra|argb|abgr)/.test(v?.pix_fmt),hdr:['smpte2084','arib-std-b67'].includes(v?.color_transfer),channels:a?.channels,sample_rate:+a?.sample_rate||0,format:a?.codec_name||'—',duration_sec:seconds}
}
function stamp(x){try{const s=fs.statSync(x);return s.size+'-'+s.mtimeMs}catch{return ''}}
const proxies=new Map()
async function ff(args){
 try{
  const result=await run(tool('ffmpeg'),['-nostdin','-v','error','-n','-protocol_whitelist','file,pipe',...args],opts)
  return result.stdout
 }catch(e){throw Error(e.stderr?.toString().slice(-600)||'Không xử lý được tệp')}
}
async function openFiles(){
 const result=await dialog.showOpenDialog(main,{properties:['openFile','multiSelections'],
  filters:[{name:'Video và ảnh',extensions:['mp4','mov','m4v','mkv','avi','webm','png','jpg','jpeg']}]})
 return result.filePaths.map(slash)
}
async function compatible(file){
 const key=JSON.stringify([file,stamp(file)])
 if(!proxies.has(key)){
  const output=path.join(tmp,require('node:crypto').randomUUID()+'.mp4')
  const task=ff(['-i',file,'-map','0:v:0','-map','0:a:0?','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2','-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac',output])
    .then(()=>slash(output)).catch(async error=>{
     proxies.delete(key)
     await p.rm(output,{force:true})
     throw error
    })
  proxies.set(key,task)
 }
 return proxies.get(key)
}
ipcMain.handle('hs',async(e,cmd,a)=>{
 if(e.sender!==main.webContents)throw Error('Cửa sổ không hợp lệ')
 switch(cmd){
 case 'machineStats':return perf.stats()
 case 'loginState':return app.getLoginItemSettings().openAtLogin
 case 'login':app.setLoginItemSettings({openAtLogin:!!a.enabled});return
 case 'guard':guard=!!a.enabled;return
 case 'awake':
  if(a.enabled&&awake===undefined)awake=powerSaveBlocker.start('prevent-display-sleep')
  if(!a.enabled&&awake!==undefined){powerSaveBlocker.stop(awake);awake=undefined}
  return
 case 'openLog':
  await p.mkdir(logDir,{recursive:true})
  return shell.openPath(logDir)
 case 'logPlay':{
  await p.mkdir(logDir,{recursive:true})
  const log=path.join(logDir,new Date().toISOString().slice(0,10)+'.jsonl')
  return p.appendFile(log,JSON.stringify(a.row)+'\n')
 }
 case 'fallbackImage':{
  const pick=await dialog.showOpenDialog(main,{filters:[{name:'Ảnh',extensions:['png','jpg','jpeg']}]})
  return pick.filePaths.map(slash)[0]
 }
 case 'saveProject':{
  const {filePath}=await dialog.showSaveDialog(main,{defaultPath:'Show.hslite',filters:projectFilter})
  if(!filePath)return
  const temp=filePath+'.'+require('node:crypto').randomUUID()+'.tmp'
  try{
   await p.writeFile(temp,a.project,{flag:'wx'})
   await p.rename(temp,filePath)
  }finally{await p.rm(temp,{force:true})}
  return slash(filePath)
 }
 case 'openProject':{
  const {filePaths}=await dialog.showOpenDialog(main,{filters:projectFilter})
  if(!filePaths.length)return
  return {data:await p.readFile(filePaths[0],'utf8')}
 }
 case 'compatible':return compatible(a.path)
 case 'open':case 'files':return openFiles()
 case 'info':return probe(a.path)
 case 'access':await p.access(a.path,fs.constants.R_OK);return a.path
 case 'preview':return a.path
 case 'screens':return {screens:screens().map(d=>({id:String(d.id),name:d.label||'LED',w:Math.round(d.bounds.width*d.scaleFactor),h:Math.round(d.bounds.height*d.scaleFactor),fps:Math.round(d.displayFrequency)||60}))}
 case 'wall':{
  const d=screens().find(x=>String(x.id)===a.display)
  if(!d)throw Error('Không tìm thấy màn hình ngoài')
  closeWall();target=d.id;return true
 }
 case 'hide':closeWall();return
 case 'thumb':{
  const b=await ff(['-ss',String(a.time||0),'-i',a.path,'-frames:v','1','-vf','scale=240:135:force_original_aspect_ratio=decrease','-f','image2pipe','-c:v','mjpeg','pipe:1'])
  return b.length?'data:image/jpeg;base64,'+b.toString('base64'):null
 }
 case 'wave':{
  const b=await ff(['-i',a.path,'-vn','-ac','1','-ar','2000','-f','s16le','pipe:1'])
  const wave=Array(1100).fill(0)
  for(let i=0;i<b.length-1;i+=2){const j=Math.floor(1100*i/b.length);wave[j]=Math.max(wave[j],Math.abs(b.readInt16LE(i)))}
  return wave
 }
 default:throw Error('Lệnh không được hỗ trợ: '+cmd)
 }
})
