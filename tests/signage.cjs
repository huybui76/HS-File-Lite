const assert=require('node:assert/strict');
const {active,matches,presets,blackout,display,twoShifts}=require('../ui/signage.js');
const at=(day,h,m)=>new Date(2026,11,21+day,h,m);
const hours={days:[1],from:'08:00',to:'17:00',group:'a'};
const night={days:[1],from:'23:15',to:'03:00',group:'b'};
const plan={home:'-',rules:[hours,night]};
assert.equal(at(0,8,0).getDay(),1);
assert.equal(active(plan,at(0,7,59)),'-');
assert.equal(active(plan,at(0,8,0)),'a');
assert.equal(active(plan,at(0,17,0)),'-');
assert.equal(active(plan,at(0,23,15)),'b');
assert.equal(active(plan,at(1,2,59)),'b');
assert.equal(active(plan,at(1,3,0)),'-');
assert.equal(matches(night,at(0,1,0)),false);
plan.rules.push({...hours,group:'c'});
assert.equal(active(plan,at(0,12,0)),'a');
assert(presets.ads.silent&&presets.ads.auto&&!presets.ads.monitor&&!presets.ads.preview);
const led={
 home:blackout,
 rules:[
  {days:[1],from:'06:00',to:'11:00',group:'a'},
  {days:[1],from:'11:00',to:'13:00',group:blackout},
  {days:[1],from:'13:00',to:'22:00',group:'a'}
 ]
};
assert.equal(active(led,at(0,5,59)),blackout);
assert.equal(active(led,at(0,6,0)),'a');
assert.equal(active(led,at(0,11,0)),blackout);
assert.equal(active(led,at(0,12,59)),blackout);
assert.equal(active(led,at(0,13,0)),'a');
assert.equal(active(led,at(0,22,0)),blackout);
const shifts=twoShifts('folder1','folder2');
assert.equal(active(shifts,at(0,5,59)),blackout);
assert.equal(active(shifts,at(0,6,0)),'folder1');
assert.equal(active(shifts,at(0,11,59)),'folder1');
assert.equal(active(shifts,at(0,12,0)),blackout);
assert.equal(active(shifts,at(0,12,59)),blackout);
assert.equal(active(shifts,at(0,13,0)),'folder2');
assert.equal(active(shifts,at(0,17,59)),'folder2');
assert.equal(active(shifts,at(0,18,0)),blackout);
assert.equal(active(shifts,at(6,14,30)),'folder2');
const main={id:'main',main:true}, wall={id:'led'}, other={id:'other'};
assert.equal(display([main],'main',true),undefined);
assert.equal(display([main,wall],'',false),undefined);
assert.equal(display([main,wall],'',true),wall);
assert.equal(display([main,other,wall],'led',true),wall);
assert.equal(display([main,other,wall],'',true),undefined);
assert.equal(display([main,other,wall],'led',false),wall);
assert.equal(display([main,wall],'gone',true),wall);
console.log('PASS · profile, weekday, boundaries, priority, overnight, blackout, external display');
