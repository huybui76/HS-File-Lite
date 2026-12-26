// Run with node tests/program-range.cjs. Exercise the production clock functions.
const fs=require('node:fs'),assert=require('node:assert/strict');
const code=fs.readFileSync(require.resolve('../ui/studio.js'),'utf8');
const scope={session:{item:{}},status:{duration:25.42}};
const vm=require('node:vm');
vm.runInNewContext([code.match(/^const time=.*$/m)[0],code.match(/^const clamp=.*$/m)[0],
 code.slice(code.indexOf('function programTime('),code.indexOf('function applyTrim('))].join('\n'),scope);
const check=(start,end)=>{
 const range=scope.programBounds();
 assert.equal(range.start,start);
 assert.equal(range.end,end);
 assert.equal(range.span,end-start);
};
check(0,25.42);
scope.session.item={in:5,out:20.25};
check(5,20.25);
assert.equal(scope.programTime(20.25),'00:00:20.25');
scope.status.duration=18;
check(5,18);
scope.session.item={};
check(0,18);
console.log('PASS · full duration, In/Out, fractional time, shorter media, reset');
