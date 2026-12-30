#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod signage;
#[cfg(windows)]
mod windows_host;
#[cfg(windows)]
mod windows_playback;
mod arena;mod studio;
mod document_images;
mod convert;
use tauri::State;
mod media;
mod preview;
use serde_json::{json, Value};
use std::{
    path::Path,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);
fn tool(name: &str) -> Result<Command, String> {
    #[cfg(windows)]
    let directories = {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let root = exe.parent().ok_or("Không tìm thấy thư mục ứng dụng")?;
        [root.join("bin"), root.to_owned()]
    };
    #[cfg(not(windows))]
    let directories = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(std::path::PathBuf::from);
    for dir in directories {
        let p = dir.join(if cfg!(windows) { format!("{name}.exe") } else { name.to_owned() });
        if p.is_file() {
            let mut c = Command::new(p);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                c.creation_flags(0x08000000);
            }
            c.args(["-v", "error", "-protocol_whitelist", "file,pipe"]);
            return Ok(c);
        }
    }
    Err(format!("Không tìm thấy {name}."))
}
fn probe(p: &Path) -> Result<Value, String> {
    let out=tool("ffprobe")?.args(["-select_streams","v:0","-show_entries","stream=width,height,avg_frame_rate,duration,pix_fmt,nb_frames,field_order:format=duration","-of","json"]).arg(p).output().map_err(|e|e.to_string())?;
    serde_json::from_slice(&out.stdout).map_err(|_| "Không đọc được video.".into())
}
fn run(c: &mut Command) -> Result<(), String> {
    let now = Instant::now();
    let mut child = c
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    loop {
        if CANCEL.load(Ordering::Relaxed) || now.elapsed().as_secs() > 90 {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Đã huỷ hoặc quá thời gian đo.".into());
        }
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
            return if s.success() {
                Ok(())
            } else {
                Err("FFmpeg không xử lý được mẫu này.".into())
            };
        }
        std::thread::sleep(Duration::from_millis(15));
    }
}
fn num(v: &Value) -> f64 {
    v.as_str().and_then(|s| s.parse().ok()).unwrap_or(0.)
}
fn measure(
    p: &Path,
    reduce: u32,
    mode: usize,
    audio: bool,
    rate: u32,
    drop_alpha: bool,
) -> Result<Value, String> {
    let meta = probe(p)?;
    let v = &meta["streams"][0];
    let pix = v["pix_fmt"].as_str().unwrap_or("");
    if !drop_alpha
        && (pix.starts_with("yuva")
            || pix.starts_with("gbrap")
            || ["rgba", "bgra", "argb", "abgr", "pal8"].contains(&pix))
    {
        return Err("Nguồn có thể chứa alpha. Chỉ hỗ trợ đo DXV không alpha.".into());
    }
    let w = v["width"].as_u64().unwrap_or(0) as f64;
    let h = v["height"].as_u64().unwrap_or(0) as f64;
    let dur = match num(&v["duration"]) {
        0. => num(&meta["format"]["duration"]),
        d => d,
    };
    let (a, b) = v["avg_frame_rate"]
        .as_str()
        .unwrap_or("")
        .split_once('/')
        .ok_or("Thiếu FPS.")?;
    let fps = a.parse::<f64>().unwrap_or(0.) / b.parse::<f64>().unwrap_or(0.);
    if !(1.0..=300.).contains(&fps) || dur <= 0. || w * h < 1. || w * h > 70000000. || reduce > 100
    {
        return Err("Thiếu thông số hoặc video vượt giới hạn đo.".into());
    }
    let k = if reduce == 100 {
        (1920. / w).min(1080. / h).min(1.)
    } else {
        1. - reduce as f64 / 100.
    };
    let width = (w * k).round() as u64;
    let height = (h * k).round() as u64;
    if width < 1 || height < 1 {
        return Err("Kích thước quá nhỏ.".into());
    }
    let threads = ["1", "3", "6"][mode.min(2)];
    let n = (360000000 / (width * height)).clamp(6, 150);
    let seconds = (n as f64 / fps).min(dur).min(4.);
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let dest = dir.path().join("sample.mov");
    let mut c = tool("ffmpeg")?;
    let deint = match v["field_order"].as_str() {
        Some("tt" | "bb" | "tb" | "bt") => "yadif=0:-1:0,",
        _ => "",
    };
    c.args([
        "-threads",
        threads,
        "-filter_threads",
        threads,
        "-ss",
        &((dur - seconds) * 0.35).to_string(),
        "-noautorotate",
        "-i",
    ])
    .arg(p)
    .args([
        "-t",
        &seconds.to_string(),
        "-map",
        "0:v:0",
        "-vf",
        &format!("{deint}scale={width}:{height}:flags=lanczos"),
        "-c:v",
        "dxv",
        "-threads",
        threads,
    ]);
    if audio {
        c.args(["-map", "0:a:0?", "-c:a", "pcm_s16le"]);
        if rate == 44100 || rate == 48000 {
            c.args(["-ar", &rate.to_string()]);
        }
    } else {
        c.arg("-an");
    }
    let start = Instant::now();
    run(c.arg(&dest))?;
    run(tool("ffmpeg")?
        .args(["-xerror", "-threads", threads, "-i"])
        .arg(&dest)
        .args(["-f", "null", "-"]))?;
    let elapsed = start.elapsed().as_secs_f64();
    let actual = probe(&dest)?;
    let video = &actual["streams"][0];
    let frames = num(&video["nb_frames"]);
    if frames < 1. || video["width"] != width || video["height"] != height {
        return Err("Mẫu không hợp lệ.".into());
    }
    let total = num(&v["nb_frames"]).max(dur * fps);
    Ok(
        json!({"name":p.file_name().unwrap_or_default().to_string_lossy(),"src":format!("{w}×{h}"),"res":format!("{width}×{height}"),"frames":frames,"seconds":elapsed,"estimate":elapsed*(total/frames).max(1.)}),
    )
}
#[tauri::command]
fn pick_folder() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}
#[tauri::command]
fn stop_sample() {
    CANCEL.store(true, Ordering::Relaxed)
}
#[tauri::command]
async fn benchmark(
    reduce: u32,
    mode: usize,
    audio: bool,
    rate: u32,
    drop_alpha: bool,
    force_alpha: bool,
) -> Result<Value, String> {
    if BUSY.swap(true, Ordering::Relaxed) {
        return Err("Đang đo mẫu.".into());
    }
    CANCEL.store(false, Ordering::Relaxed);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let p = rfd::FileDialog::new()
            .add_filter("Video", &["mp4", "mov", "mkv", "mxf", "avi", "webm", "m4v"])
            .pick_file()
            .ok_or("Đã huỷ chọn file.")?;
        let m=media::info(&p)?;
        if force_alpha||(!drop_alpha&&m["alpha"]==true){
         let res=m["res"].as_str().unwrap_or_default();
         let (w,h)=res.split_once('×').ok_or("Thiếu kích thước")?;
         let (w,h)=(w.parse::<f64>().unwrap_or_default(),h.parse::<f64>().unwrap_or_default());
         if reduce>100{return Err("Sai tỉ lệ".into())}
         let k=if reduce==100{(1920./w).min(1080./h).min(1.)}else{1.-reduce as f64/100.};
         let width=(k*w).round() as u64;let height=(k*h).round() as u64;
         let dir=tempfile::tempdir().map_err(|e|e.to_string())?;
         let now=Instant::now();
         let out=media::convert(&json!({"path":p,"dir":dir.path(),"w":width,"h":height,"stamp":m["stamp"],"audio":audio,"alpha":1,"rate":match rate{48000=>"48",44100=>"44,1",_=>"source"},"sample":true,"mode":mode}))?;
         let elapsed=now.elapsed().as_secs_f64();
         let total=m["seconds"].as_f64().unwrap_or_default();
         return Ok(json!({"name":p.file_name().unwrap_or_default().to_string_lossy(),"src":res,"res":format!("{width}×{height}"),"frames":out["n"],"seconds":elapsed,"estimate":elapsed*(total/4.).max(1.)}))
        }
        measure(&p, reduce, mode, audio, rate, drop_alpha)
    })
    .await;
    BUSY.store(false, Ordering::Relaxed);
    result.map_err(|e| e.to_string())?
}
extern "C" fn on_normal_exit(){signage::shutdown()}
fn main() {
    #[cfg(windows)]
    if std::env::current_exe().is_ok_and(|p|p.with_file_name("cpu-only.flag").is_file()){std::env::set_var("HS_LITE_CPU","1");}
    #[cfg(windows)]
    if std::env::args().nth(1).as_deref()==Some("--hs-check-player"){
        let file=std::env::args().nth(2).unwrap_or_default();
        if let Err(e)=windows_playback::check_player(&file){eprintln!("{}",e);std::process::exit(1)}
        return
    }
    if std::env::args().nth(1).as_deref()==Some("--hs-lite-recovery"){signage::guard_main();return}
    #[cfg(windows)]
    if std::env::args().nth(1).as_deref()==Some("--hs-lite-awake"){windows_host::awake();return}
    #[cfg(windows)]
    if std::env::args_os().nth(1).as_deref()==Some(std::ffi::OsStr::new("--hs-lite-check-playback")){
        let code = std::env::args_os().nth(2).map_or(22, |file| {
            windows_playback::check_installation(Path::new(&file))
        });
        std::process::exit(code);
    }
    unsafe{libc::atexit(on_normal_exit);}
    tauri::Builder::default()
        .manage(std::sync::Mutex::new(preview::Preview::default()))
        .setup(|app|{
            #[cfg(windows)]
            windows_host::setup(app)?;
            let _=document_images::clean_orphaned_exports(app.handle());Ok(())})
        .manage(convert::ConvertState::default())
        .manage(document_images::DocumentStore::default())
        .on_window_event(|w,e| {
            use tauri::Manager;
            if w.label()=="main" && matches!(e,tauri::WindowEvent::Destroyed) {
                signage::shutdown();studio::shutdown();convert::shutdown(&w.state::<convert::ConvertState>());
                let _=document_images::document_cancel_export(w.state());
            }
        })
        .invoke_handler(tauri::generate_handler![
            preview::preview,studio::studio,
            convert_probe,convert_start,convert_clear,convert_snapshot,convert_files,convert_pause,convert_resume,convert_cancel,
            document_images::slide,document_images::document_open,document_images::document_close,document_images::document_preview,
            document_images::document_export,document_images::document_cancel_export,document_images::document_reveal,
            document_images::document_images_info,document_images::document_media_info,
            real,
            pick_folder,
            benchmark,
            stop_sample
        ])
        .build(tauri::generate_context!())
        .expect("HS File Lite")
        .run(|_,event|if matches!(event,tauri::RunEvent::ExitRequested{..}|tauri::RunEvent::Exit){signage::shutdown()})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sample() {
        if let Ok(p) = std::env::var("HS_TEST") {
            for r in [0, 30, 40, 100] {
                let out = measure(Path::new(&p), r, 0, true, 48000, true).unwrap();
                println!("{out}");
                assert!(out["estimate"].as_f64().unwrap() > 0.);
            }
        }
    }
}

#[tauri::command]
async fn real(op: String, a: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || match op.as_str() {
        "reveal" => {
            let p = a["path"].as_str().ok_or("Thiếu đường dẫn")?;
            arena::stamp(Path::new(p))?;
            Command::new("/usr/bin/open")
                .args(["-R", p])
                .spawn()
                .map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        "progress" => Ok(media::progress()),
        "hosts" => Ok(json!(arena::hosts())),
        "files" => Ok(json!(rfd::FileDialog::new()
            .add_filter(
                "Media",
                &[
                    "wav", "mp3", "aiff", "flac", "m4a", "mp4", "mov", "avi", "mkv", "webm", "m4v",
                    "mxf", "png", "jpg", "jpeg", "gif", "hevc", "mpg", "mpeg", "ts", "tif", "tiff"
                ]
            )
            .pick_files()
            .unwrap_or_default())),
        "avc" => {
            let path = rfd::FileDialog::new()
                .add_filter("Resolume", &["avc"])
                .pick_file()
                .ok_or("Đã huỷ")?;
            arena::avc(&path)
        }
        "scan" => arena::library(&a),
        "slot" => arena::state(&a),
        "cancel" => {
            media::cancel(a["token"].as_str().ok_or("Thiếu tác vụ")?);
            Ok(Value::Null)
        }
        "stamps" => {
            let mut data = json!({});
            for x in a["paths"].as_array().ok_or("Thiếu danh sách")? {
                if let Some(path) = x.as_str() {
                    data[path] = json!(arena::stamp(Path::new(path)).ok());
                }
            }
            Ok(data)
        }
        "replace" => arena::replace(&a),
        "info" => media::info(Path::new(a["path"].as_str().ok_or("Thiếu nguồn")?)),
        "reset_cancel" => {
            CANCEL.store(false, Ordering::SeqCst);
            Ok(Value::Null)
        }
        "convert" => media::convert(&a),
        _ => Err("Lệnh không hợp lệ".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn convert_probe(
    st: State<'_, convert::ConvertState>, paths: Vec<String>, recursive: Option<bool>,
) -> Result<Vec<convert::ProbedFile>, String> {
    let state = st.inner().clone();
    let recursive = recursive.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || convert::probe_cmd(&state, paths, recursive))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn convert_files(st: State<convert::ConvertState>) -> Vec<convert::ProbedFile> {
    convert::files_cmd(&st)
}

#[tauri::command]
fn convert_snapshot(st: State<convert::ConvertState>) -> Option<convert::RunSnapshot> {
    convert::snapshot_cmd(&st)
}

#[tauri::command]
fn convert_clear(st: State<convert::ConvertState>, ids: Vec<String>) {
    convert::clear_cmd(&st, ids);
}

#[tauri::command]
async fn convert_start(
    app: tauri::AppHandle, st: State<'_, convert::ConvertState>,
    options: convert::ConvertOptions, file_ids: Vec<String>,
) -> Result<usize, String> {
    // Starting is quick (it only spawns threads), but the writability probe and the
    // encoder check touch the filesystem, so keep them off the UI thread.
    let state = st.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        convert::start_cmd(app, &state, options, file_ids)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn convert_pause(st: State<convert::ConvertState>) {
    convert::pause_cmd(&st);
}

#[tauri::command]
fn convert_resume(st: State<convert::ConvertState>) {
    convert::resume_cmd(&st);
}

#[tauri::command]
fn convert_cancel(st: State<convert::ConvertState>) {
    convert::cancel_cmd(&st);
}

