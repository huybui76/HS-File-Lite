'use strict';
// Local time, start inclusive and end exclusive. Overnight rules belong to their start day.
const Signage=(()=>{
 const presets={
  edit:{monitor:30,preview:30,silent:false,stats:true,wave:true,auto:false},
  eco:{monitor:5,preview:10,silent:false,stats:false,wave:false,auto:false},
  ads:{monitor:0,preview:0,silent:true,stats:false,wave:false,auto:true}
 };
 function matches(rule,now){
  const day=now.getDay(),time=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  const overnight=rule.from>rule.to;
  return rule.days.includes(overnight&&time<rule.to?(day+6)%7:day)&&
    (overnight?time>=rule.from||time<rule.to:time>=rule.from&&time<rule.to)
 }
 function active(plan,now=new Date()){
  return plan.rules.find(r=>matches(r,now))?.group||plan.home||'*'
 }
 const defaults=()=>({profile:'edit',...presets.edit,backup:'',wall:'',login:false});
 const plan=()=>({home:'*',rules:[]});
 const names={edit:'Chỉnh sửa',eco:'Tiết kiệm',ads:'Quảng cáo 24/7'};
 function show({settings,program,folders,api,apply,escape,lock}){
  const dlg=document.createElement('dialog');dlg.id='signage';
  let draft={...settings},schedule=JSON.parse(JSON.stringify(program));
  const find=id=>dlg.querySelector('#'+id);
  const opt=(v,t,value)=>'<option value="'+escape(String(v))+'" '+(String(value)===String(v)?'selected':'')+'>'+escape(t)+'</option>';
  const group=value=>[['*','Toàn bộ danh sách'],['-','Ngoài thư mục'],...folders,...(value!=='*'&&value!=='-'&&!folders.some(([id])=>id===value)?[[value,'⚠ Chọn lại thư mục']]:[])].map(([id,t])=>opt(id,t,value)).join('');
  const hz=k=>'<select id="'+k+'">'+[0,5,10,15,30].map(x=>opt(x,x?x+' fps':'Tắt',draft[k])).join('')+'</select>';
  const ck=(k,t)=>'<label><input type="checkbox" id="'+k+'" '+(draft[k]?'checked':'')+'> '+t+'</label>';
  function render(){
   dlg.innerHTML=`<div class="sgTop"><h2>Chế độ vận hành</h2><button id="sgClose" aria-label="Đóng">×</button></div>
   <div class="sgModes">${Object.keys(names).map(k=>'<button data-profile="'+k+'" class="'+(k===draft.profile?'active':'')+'">'+names[k]+'</button>').join('')}</div>
   <small>Đầu ra LED giữ tốc độ riêng. Áp dụng chế độ 24/7 sẽ chạy danh sách ngay.</small>
   <div class="sgPair"><label>Preview ${hz('preview')}</label><label>Monitor Program ${hz('monitor')}</label></div>
   <div class="sgPair">${ck('silent','Tắt âm thanh')}${ck('wave','Vẽ sóng âm')}${ck('stats','Thống kê hệ thống')}${ck('auto','Tự phát khi mở ứng dụng')}${ck('login','Mở khi đăng nhập Mac')}</div>
   <section><b>Quảng cáo 24/7</b><small>Tự lặp, chống ngủ, bỏ qua file lỗi và tự phục hồi. Chỉ nối lại đúng màn hình đã xuất.</small>
   <div class="sgTop"><button id="chooseBackup">Ảnh dự phòng…</button><span id="backupName"></span><button id="clearBackup">Bỏ</button></div>
   <label>Danh sách mặc định <select id="home">${group(schedule.home)}</select></label>
   <div class="sgTop"><b>Lịch phát</b><button id="newRule">＋ Thêm giờ</button></div>
   <div id="rules"></div><small>Toàn bộ danh sách bao gồm cả các thư mục có lịch. Giờ trên máy Mac. Khi trùng giờ, dòng trên được ưu tiên. Hết lịch sẽ trở về danh sách mặc định.</small></section>
   <div id="sgError" role="alert"></div>
   <div class="sgTop"><button id="showLog">Nhật ký</button><button id="lockDesk">Khóa giao diện</button><button class="active" id="sgApply">Áp dụng</button></div>`;
   const backup=()=>find('backupName').textContent=draft.backup?.split('/').pop()||'Chưa chọn ảnh';
   backup();
   for(const b of dlg.querySelectorAll('[data-profile]'))b.onclick=()=>{
    draft.profile=b.dataset.profile;Object.assign(draft,presets[draft.profile]);render()
   };
   for(const k of ['preview','monitor','silent','stats','wave','auto','login'])find(k).onchange=e=>draft[k]=e.target.type==='checkbox'?e.target.checked:+e.target.value;
   find('home').onchange=e=>schedule.home=e.target.value;
   find('sgClose').onclick=()=>dlg.close();
   const warn=e=>find('sgError').textContent=String(e.message||e);
   find('showLog').onclick=()=>api('openLog').catch(warn);
   find('lockDesk').onclick=()=>{dlg.close();lock()};
   find('chooseBackup').onclick=async()=>{try{const path=await api('fallbackImage');if(path){draft.backup=path;backup()}}catch(e){warn(e)}};
   find('clearBackup').onclick=()=>{draft.backup='';backup()};
   function rows(){
    find('rules').replaceChildren();
    for(const [i,r] of schedule.rules.entries()){
     const line=document.createElement('div');line.className='sgRule';
     line.innerHTML=`<div class="sgTop"><select>${group(r.group)}</select><input aria-label="Bắt đầu" type="time"><span>–</span><input aria-label="Kết thúc" type="time"><button aria-label="Bỏ lịch">×</button></div>
      <div class="sgDays">${[1,2,3,4,5,6,0].map(n=>'<label><input type="checkbox" value="'+n+'" '+(r.days.includes(n)?'checked':'')+'>'+(n?'T'+(n+1):'CN')+'</label>').join('')}</div>`;
     line.querySelector('select').onchange=e=>r.group=e.target.value;
     line.querySelectorAll('[type=time]').forEach((el,n)=>{const k=n?'to':'from';el.value=r[k];el.oninput=()=>r[k]=el.value});
     line.querySelectorAll('[type=checkbox]').forEach(el=>el.onchange=()=>r.days=Array.from(line.querySelectorAll(':checked[type=checkbox]'),x=>+x.value));
     line.querySelector('button').onclick=()=>{schedule.rules.splice(i,1);rows()};
     find('rules').append(line)
    }
   }
   rows();
   find('newRule').onclick=()=>{schedule.rules.push({group:folders[0]?.[0]||'-',days:[0,1,2,3,4,5,6],from:'08:00',to:'18:00'});rows();find('rules').lastChild.scrollIntoView({block:'nearest'})};
   find('sgApply').onclick=async e=>{
    const button=e.currentTarget;
    try{
     button.disabled=true;
     if(schedule.rules.some(r=>!r.days.length||!r.from||!r.to||r.from===r.to))throw Error('Chọn ngày và hai mốc giờ khác nhau.');
     if([schedule.home,...schedule.rules.map(x=>x.group)].some(id=>!['*','-'].includes(id)&&!folders.some(([uid])=>id===uid)))throw Error('Chọn lại thư mục.');
     await apply(draft,schedule);dlg.close()
    }catch(error){warn(error);button.disabled=false}
   }
  }
  document.body.append(dlg);render();dlg.onclose=()=>dlg.remove();dlg.showModal()
 }
 return {defaults,plan,matches,active,show,names,presets}
})();
if(typeof module!=='undefined')module.exports=Signage;
