const {JSDOM}=require('jsdom'),fs=require('fs'),assert=require('node:assert/strict');
const dom=new JSDOM(fs.readFileSync('ui/index.html','utf8'),{url:'http://127.0.0.1',runScripts:'outside-only'});
const w=dom.window;
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
w.HTMLDialogElement.prototype.close=function(){this.open=false};
const slot=(column,path,extra={})=>({composition:'RAPPER',deckId:7,deck:'main',layer:4,column,id:column,path,online:true,live:false,state:'Disconnected',...extra});
let rows=[slot(1,'/a.mp4',{clipName:'Ánh đèn'}),slot(15,'/b.mp4',{separate:true,audioPath:'/track.wav'}),slot(6,'/c.mp4'),slot(8,'/sound.wav'),slot(10,'/d.mp4')];
let controlsByToken={},events=[],valid=true;
w.__TAURI__={core:{invoke:async(cmd,{op,a})=>{
 if(cmd==='preview')return '/preview.mp4';
 events.push([op,a]);
 switch(op){
 case 'hosts':return [];
 case 'scan':return {rows,composition:'RAPPER',deckId:7,deck:'main',decks:[{id:7,name:'main'}]};
 case 'info':return {fps:25,seconds:2,video:'H264',res:'1920×1080',audio:'AAC',rate:48,channels:2,size:2048,stamp:'src',audioOnly:a.path.endsWith('.wav')};
 case 'stamps':return Object.fromEntries(a.paths.map(p=>[p,p.endsWith('.mov')?(valid?'ok':null):'src']));
 case 'convert':if(a.dir==='/bad')throw 'Thư mục đích · không ghi được';
 return new Promise((resolve,reject)=>controlsByToken[a.token]={reject,done:()=>resolve({out:a.path+'.mov',verified:'ok',n:50})});
 case 'replace':assert.equal(a.slot.live,false);return true;
 case 'cancel':return controlsByToken[a.token].reject('Đã huỷ');
 default:throw Error(op)
 }
}}};
Object.assign(w,{assert,events,controlsByToken,drop:()=>{rows=rows.filter(s=>s.column!==1)},invalidate:()=>{valid=false}});
w.eval(['ui/app.js','ui/inspect.js','ui/live.js'].map(f=>fs.readFileSync(f,'utf8')).join('\n')+`
;(async()=>{
const tick=()=>new Promise(r=>setTimeout(r,10));
await poll(true);await tick();
$('rows').querySelector('tr[data-id="0"]').click();
assert.equal($('dialog').open,false);
assert.equal($('panel').hidden,false);
assert.equal(chosen.size,0);
assert.equal($('quick').querySelector('[aria-pressed=true]').textContent,'Gốc');
for(const [r,expected] of [[15,'1632×918'],[25,'1440×810'],[35,'1248×702'],[100,'1920×1080'],[0,'1920×1080']]){
 $('quick').querySelector('[data-r="'+r+'"]').click();assert.equal(size(files[0]),expected)
}
const slider=$('quick').querySelector('input');slider.value='32';slider.dispatchEvent(new Event('input'));
assert.equal(size(files[0]),'1306×734');
$('rows').querySelector('tr[data-id="2"]').click();
assert.equal(size(files[2]),'1920×1080');
assert.equal($('quick').querySelector('[aria-pressed=true]').textContent,'Gốc');
$('hidePanel').click();assert($('panel').hidden);
assert.equal(listView().count.join(','),'5,3,0,0,0,1,1,0');
const filter=q=>{$('search').value=q;render();return listView().visible};
assert.equal(filter('L4/C1').length,1);
assert.equal(filter('anh den')[0].path,'/a.mp4');
assert.equal(filter('H.264').length,5);
assert.equal(filter('L4 C15')[0].slots[0].audioPath,'/track.wav');
assert($('go').disabled);
filter('');$('all').click();assert.equal(chosen.size,3);
filter('L4 C6');assert.equal(filteredPick(listView().visible).length,1);
assert($('totals').innerText?.includes('2 ẩn')||$('totals').textContent.includes('2 ẩn'));
filter('');cfg.parallel=2;cfg.mode=2;cfg.fallback='/backup';files[0].dir='/bad';
$('go').click();$('confirm').click();await tick();
assert.equal(jobs.length,3);assert(events.some(([op,a])=>op==='convert'&&a.dir==='/backup'));
stopOne(files[0]);await tick();assert.equal(jobs.length,2);
controlsByToken[files[2].token].done();await tick();
assert.equal(events.filter(x=>x[0]==='replace').length,1);assert.equal(jobs.length,1);
controlsByToken[files[4].token].done();await tick();assert.equal(jobs.length,0);
assert.equal(events.filter(x=>x[0]==='replace').length,2);
drop();await poll(true);assert.equal(filter('L4 C1').length,0);
filter('');assert.equal(category(files[2]),3);assert(canReplace(files[2]));
invalidate();await poll(true);assert.equal(files[2].out,null);assert(canEncode(files[2]));
assert(!events.some(([op,a])=>op==='replace'&&a.path==='/b.mp4'));
console.log('PASS 0.4 · exact location / accent / audio / hidden selection / fallback / independent cancel / parallel replace / stale output and slots');
})()`).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>w.close());
