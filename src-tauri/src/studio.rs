use super::*;
use base64::{engine::general_purpose::STANDARD,Engine};
use std::io::{BufReader,Write};
#[cfg(not(windows))]
use std::{io::BufRead,process::{Child,ChildStdout},sync::{Mutex,atomic::AtomicU64},net::UdpSocket};
use tauri::Manager;
#[cfg(not(windows))]
use std::os::fd::AsRawFd;
#[cfg(not(windows))]
struct Player { child:Child, reader:BufReader<ChildStdout> }
#[cfg(not(windows))]
impl Drop for Player { fn drop(&mut self){self.child.stdin.take();
 for _ in 0..20{if matches!(self.child.try_wait(),Ok(Some(_))){return}std::thread::sleep(Duration::from_millis(10));}
 let _=self.child.kill();let _=self.child.wait();} }
#[cfg(not(windows))]
static PLAYER:Mutex<Option<Player>>=Mutex::new(None);
#[cfg(not(windows))]
pub fn shutdown(){PV.lock().unwrap().take();PLAYER.lock().unwrap().take();REMOTE.fetch_add(1,Ordering::Relaxed);}
#[cfg(not(windows))]
static PV:Mutex<Option<Player>>=Mutex::new(None);
#[cfg(not(windows))]
fn relay(a:Value)->Result<Value,String>{
 let mut guard=if a["preview"]==true{&PV}else{&PLAYER}.lock().map_err(|_|"Lỗi player")?;
 if a["op"]=="resetPlayer"{
  guard.take();return Ok(Value::Null)
 }
 if guard.is_none(){
  let path=std::env::current_exe().map_err(io)?.with_file_name("hs-player");
  let bundled=path.with_file_name("../Helpers/HS File Player.app/Contents/MacOS/hs-player");
  let path=if bundled.is_file(){bundled.canonicalize().map_err(io)?}else{path};
  let mut child=Command::new(path).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().map_err(io)?;
  let reader=BufReader::new(child.stdout.take().unwrap());
  *guard=Some(Player{child,reader});
 }
 let p=guard.as_mut().unwrap();
 let mut line=String::new();
 let mut fd=libc::pollfd{fd:p.reader.get_ref().as_raw_fd(),events:libc::POLLIN,revents:0};
 if writeln!(p.child.stdin.as_mut().unwrap(),"{}",a).is_err()||
    unsafe{libc::poll(&mut fd,1,6500)}<=0||p.reader.read_line(&mut line).unwrap_or(0)==0{
  guard.take();return Err("Bộ phát đã dừng. Kiểm tra nguồn trước khi TAKE lại.".into())
 }
 serde_json::from_str(&line).map_err(|e|e.to_string())
}
#[cfg(windows)]
pub fn shutdown() { crate::windows_playback::shutdown(); }
fn io(e:std::io::Error)->String{e.to_string()}
#[cfg(not(windows))]
static REMOTE:AtomicU64=AtomicU64::new(0);
#[cfg(not(windows))]
static EVENTS:Mutex<Vec<String>>=Mutex::new(Vec::new());
#[cfg(not(windows))]
fn push(s:&str){if let Ok(mut q)=EVENTS.lock(){if q.len()<32{q.push(s.to_owned())}}}
#[cfg(not(windows))]
fn osc(packet:rosc::OscPacket){
 match packet{
 rosc::OscPacket::Bundle(b)=>for msg in b.content{osc(msg)},
 rosc::OscPacket::Message(m)=>if let Some(cmd)=m.addr.strip_prefix("/hsfile/"){
 if matches!(cmd,"take"|"next"|"previous"|"play"|"pause"|"black"|"freeze"|"stop"){
 if !matches!(m.args.first(),Some(rosc::OscType::Float(0.)|rosc::OscType::Int(0))){push(cmd)}
 }else if matches!(cmd,"seek"|"volume"|"speed"){if let Some(rosc::OscType::Float(x))=m.args.first(){if x.is_finite(){push(&format!("{cmd}:{x}"))}}}
 }
 }
}
#[cfg(not(windows))]
fn remote(a:&Value)->Result<Value,String>{
 use midir::os::unix::VirtualInput;
 let id=REMOTE.fetch_add(1,Ordering::Relaxed)+1;
 EVENTS.lock().unwrap().clear();
 if a["enable"]!=true{return Ok(json!(false))}
 let port=a["port"].as_u64().filter(|x|(1024..=65535).contains(x)).ok_or("Sai cổng")?;
 let socket=UdpSocket::bind(("127.0.0.1",port as u16)).map_err(io)?;
 socket.set_read_timeout(Some(Duration::from_millis(100))).map_err(io)?;
 let midi=midir::MidiInput::new("HS File").map_err(|e|e.to_string())?.create_virtual("HS File",|_,m,_|{
 if m.len()==3&&m[0]&240==144&&m[2]>0{
 if let Some(cmd)=["take","play","pause","next","previous","black","freeze","stop"].get(m[1].wrapping_sub(60) as usize){push(cmd)}
 }else if m.len()==3&&m[0]&240==176&&m[1]==7{push(&format!("volume:{}",m[2] as f32/127.))}
 },()).map_err(|e|e.to_string())?;
 std::thread::spawn(move||{
 let mut buf=[0;2048];
 while REMOTE.load(Ordering::Relaxed)==id{
 if let Ok(n)=socket.recv(&mut buf){if let Ok((_,p))=rosc::decoder::decode_udp(&buf[..n]){osc(p)}}
 }
 drop(midi);
 });
 Ok(json!(true))
}
fn valid(p:&Path)->Result<(),String>{
 if !p.is_absolute()||!p.is_file(){return Err("Không tìm thấy nguồn".into())}
 let ext=p.extension().unwrap_or_default().to_string_lossy().to_lowercase();
 if !"mov mp4 m4v mkv avi webm wav mp3 aif aiff aac flac m4a opus png jpg jpeg".split_whitespace().any(|s|s==ext){return Err("Định dạng không hỗ trợ".into())}Ok(())
}
pub fn art(p:&Path,a:&Value)->Result<Value,String>{
 valid(p)?;
 let mut cmd=tool("ffmpeg")?;
 cmd.args(["-nostdin","-threads","2","-filter_threads","2"]);
 if a["op"]=="wave"{
 let mut run=cmd.args(["-vn","-i"]).arg(p).args(["-vn","-ac","1","-ar","4000","-f","s16le","pipe:1"]).stdout(Stdio::piped()).spawn().map_err(io)?;
 let mut samples=vec![0u16;1100];let mut i=0u64;
 let count=(a["duration"].as_f64().unwrap_or(1.).max(1.)*4000.)as u64;
 use std::io::Read;
 let mut reader=BufReader::new(run.stdout.take().unwrap());let mut b=[0u8;2];
 while reader.read_exact(&mut b).is_ok(){let k=((i*1100/count)as usize).min(1099); samples[k]=samples[k].max(i16::from_le_bytes(b).unsigned_abs());i+=1;}
 let _=run.wait();return Ok(json!(samples))
 }
 let out=cmd.args(["-ss",&a["time"].as_f64().unwrap_or(0.).max(0.).to_string(),"-i"]).arg(p).args(["-an","-vf","scale=240:135:force_original_aspect_ratio=decrease","-frames:v","1","-c:v","mjpeg","-f","image2pipe","pipe:1"]).output().map_err(io)?;
 if out.stdout.is_empty(){return Ok(Value::Null)}
 Ok(json!(format!("data:image/jpeg;base64,{}",STANDARD.encode(out.stdout))))
}
#[tauri::command]
pub async fn studio(app:tauri::AppHandle,a:Value)->Result<Value,String>{
 tauri::async_runtime::spawn_blocking(move||{
 let path=Path::new(a["path"].as_str().unwrap_or(""));
 #[cfg(windows)]
 let relay=|args| crate::windows_playback::service(&app,args);
 match a["op"].as_str().unwrap_or(""){
 "login"|"loginState"|"guard"|"awake"|"openLog"|"logPlay"|"fallbackImage"=>signage::service(&a,&app.path().app_data_dir().map_err(|e|e.to_string())?),
 #[cfg(windows)]
 "screens"|"machineStats"=>crate::windows_host::service(&app,&a),
 #[cfg(windows)]
 "devices"|"status"|"config"|"play"|"pause"|"togglePlayback"|"seek"|"stop"|"black"|"freeze"|"adjust"=>relay(a),
 "resetPlayer"=>relay(a),
 "warm"=>{valid(path)?;relay(a)},
 "saveProject"=>{
  let Some(file)=rfd::FileDialog::new().add_filter("HS File Lite",&["hslite"]).set_file_name("Show.hslite").save_file() else{return Ok(Value::Null)};
  let data=a["project"].as_str().ok_or("Thiếu dữ liệu dự án")?;
  let mut tmp=tempfile::NamedTempFile::new_in(file.parent().ok_or("Thiếu thư mục")?).map_err(io)?;
  tmp.write_all(data.as_bytes()).map_err(io)?;
  tmp.as_file().sync_all().map_err(io)?;
  tmp.persist(&file).map_err(|e|io(e.error))?;
  Ok(json!(file))
 },
 "openProject"=>{
  let Some(file)=rfd::FileDialog::new().add_filter("HS File Lite",&["hslite"]).pick_file() else{return Ok(Value::Null)};
  if file.metadata().map_err(io)?.len()>8*1024*1024{return Err("Tệp dự án quá lớn".into())}
  Ok(json!({"file":file,"data":std::fs::read_to_string(&file).map_err(io)?}))
 },
 "open"=>Ok(json!(rfd::FileDialog::new().add_filter("HS File Lite",&["mov","mp4","m4v","mkv","avi","webm","png","jpg","jpeg"]).pick_files().unwrap_or_default())),
 "rendered"=>{
 if !path.is_absolute()||!path.is_dir(){return Err("Không tìm thấy thư mục xuất".into())}
 let mut files:Vec<_>=std::fs::read_dir(path).map_err(io)?.flatten().map(|f|f.path()).filter(|p|p.is_file()&&matches!(p.extension().and_then(|x|x.to_str()),Some("png"|"jpg"))).collect();
 files.sort();Ok(json!(files))
 },
 #[cfg(windows)]
 "testReport" if std::env::args().nth(1).as_deref()==Some("--hs-check-show")=>{
   let msg=a["message"].as_str().unwrap_or("");
   eprintln!("{}",msg);
   if msg=="PASS"||msg.starts_with("FAIL"){app.exit(if msg=="PASS"{0}else{1});}
   Ok(Value::Null)
 },
 #[cfg(windows)]
 "verifyClip"=>{
   valid(path)?;
   let out=crate::tool("ffmpeg")?.args(["-nostdin","-threads","2","-i"]).arg(path)
     .args(["-map","0:v:0","-frames:v","1","-an","-sn","-vf","scale=16:16","-pix_fmt","rgb24","-f","rawvideo","pipe:1"])
     .output().map_err(io)?;
   if !out.status.success() || out.stdout.len()<768{return Err(format!("Không đọc được khung hình đầu của {}. Kiểm tra tệp hoặc quyền đọc.",path.file_name().unwrap_or_default().to_string_lossy()))}
   Ok(json!(true))
 },
 "access"=>{valid(path)?;let path=path.canonicalize().map_err(io)?;
 #[cfg(windows)]
 let path=dunce::simplified(&path).to_owned();
 app.asset_protocol_scope().allow_file(&path).map_err(|e|e.to_string())?;Ok(json!(path))},
 "thumb"=>signage::thumbnail(path,&app.path().app_cache_dir().map_err(|e|e.to_string())?,&a),
 "compatible"=>{valid(path)?;signage::compatible(path,&app.path().app_cache_dir().map_err(|e|e.to_string())?)},
 "wave"=>art(path,&a),
 #[cfg(not(windows))]
 "remote"=>remote(&a),
#[cfg(not(windows))]
 "events"=>Ok(json!(std::mem::take(&mut *EVENTS.lock().unwrap()))),
 "ppt"=>{if !path.is_absolute()||!path.is_file()||!matches!(path.extension().unwrap_or_default().to_string_lossy().to_lowercase().as_str(),"ppt"|"pptx"){return Err("Chọn PowerPoint".into())}
 Command::new("/usr/bin/open").args(["-a","Microsoft PowerPoint"]).arg(path).spawn().map_err(io)?;Ok(Value::Null)},
 "preload"=>{valid(Path::new(a["slide"].as_str().unwrap_or("")))?;relay(a)},
 "take"=>{
  for key in ["path","slide"]{
   if let Some(p)=a[key].as_str().filter(|p|!p.is_empty()){
    if let Err(error)=valid(Path::new(p)){
     return Ok(json!({"error":error,"mediaFailed":true}));
    }
   }
  }
  relay(a)
 },
#[cfg(not(windows))]
 "machineStats"|"cameraList"|"cameraOpen"|"cameraClose"|"cameraStatus"|"screens"|"devices"|"scan"|"status"|"config"|"play"|"pause"|"togglePlayback"|"seek"|"stop"|"black"|"freeze"|"adjust"=>relay(a),
 _=>Err("Lệnh không hỗ trợ".into())
 }
 }).await.map_err(|e|e.to_string())?
}
