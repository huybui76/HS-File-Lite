const {JSDOM}=require('jsdom'),fs=require('fs'),assert=require('node:assert/strict');
const dom=new JSDOM(fs.readFileSync('ui/index.html','utf8'),{url:'http://127.0.0.1',runScripts:'outside-only'});
const w=dom.window;
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
w.HTMLDialogElement.prototype.close=function(){this.open=false};
let requests=[],online=false,playing=true;
const path='/tmp/clip & <b>.mp4';
w.__TAURI__={core:{invoke:async(cmd,{op,a}={})=>{
 requests.push(op);
 switch(op){
 case 'slot':return {path,live:playing,state:playing?'Connected':'Disconnected'};case 'stamps':return {[path]:'test','/tmp/out.mov':'ok'};case 'hosts':return ['127.0.0.1'];
 case 'scan':if(!online)throw Error('offline');return [1,2].map(id=>({id,path,composition:'RAPPER',layer:1,column:id,deck:'Deck',deckId:7,online:true,live:id===2&&playing}));
 case 'info':return {fps:25,seconds:2,video:'H264',res:'1920×1080',audio:'AAC',rate:48,channels:2,size:2048,stamp:'test'};
 case 'convert':assert.equal(a.w,1344);return {out:'/tmp/out.mov',verified:'ok',n:50};
 case 'replace':assert.ok(!a.slot.live);return true;
 case 'files':return ['/tmp/file.mov'];
 case 'reset_cancel':return null;
 default:throw Error('unexpected '+op)
 }
}}};
w.assert=assert;w.online=v=>online=v;w.playing=v=>playing=v;w.calls=op=>requests.filter(x=>x===op).length;
w.eval(['ui/app.js','ui/inspect.js','ui/live.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n')+`
;(async()=>{
const sleep=()=>new Promise(r=>setTimeout(r,20));
await sleep();
assert.equal(files.length,0);assert.equal(connected,false);
$('settings').click();$('confirm').click();await sleep();
online(true);await poll(true);assert.equal(files.length,1);assert.equal(files[0].slots.length,2);assert.equal($('rows').querySelector('b'),null);
$('batch').click();const bar=$('dialog').querySelector('.customSize input');bar.value=30;bar.dispatchEvent(new Event('input'));$('confirm').click();
$('go').click();$('confirm').click();await sleep();
assert.equal(calls('convert'),1);assert.equal(calls('replace'),1);assert.equal(files[0].stage,'waiting');
online(false);await poll();assert.equal(calls('replace'),1);
playing(false);online(true);await poll();await sleep();assert.equal(calls('replace'),2);assert.equal(files[0].stage,'ready');
await poll(true);assert.equal(calls('replace'),2);assert.equal(calls('convert'),1);
await addReal(false);assert.equal(files.length,2);assert.equal(files[1].slots[0].local,true);
$('auto').click();$('confirm').click();assert(countdown>0);$('go').click();assert.equal(countdown,0);
assert.equal(JSON.parse(localStorage.getItem('hs-library-4')).files.length,2);
console.log('PASS native UI · offline / settings / duplicate / escaping / resize / queue / live / reconnect / import / cancel / persistence');
})()`).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>w.close())
