const {JSDOM}=require('jsdom'),fs=require('fs');
const dom=new JSDOM(fs.readFileSync('ui/index.html','utf8'),{runScripts:'outside-only'});
const w=dom.window;
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};
w.HTMLDialogElement.prototype.close=function(){this.open=false};
w.HTMLElement.prototype.scrollIntoView=function(){};
try {
console.log(w.eval(fs.readFileSync('ui/app.js','utf8')+'\n;'+fs.readFileSync('tests/flows.js','utf8')))
} finally { w.close() }
