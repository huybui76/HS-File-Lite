use super::*;
use std::sync::Mutex;
use tauri::Manager;

#[derive(Default)]
pub struct Preview {
    sequence: u64,
    file: Option<tempfile::TempDir>,
}

fn proxy(
    source: &Path,
    audio: Option<&Path>,
    output: &Path,
    ticket: u64,
    state: &Mutex<Preview>,
) -> Result<(), String> {
    let mut cmd = tool("ffmpeg")?;
    cmd.args(["-nostdin", "-threads", "2", "-i"]).arg(source);
    if let Some(track) = audio {
        cmd.args(["-protocol_whitelist", "file,pipe", "-i"])
            .arg(track);
    }
    cmd.args(["-map","0:v:0?","-map",if audio.is_some(){"1:a:0"}else{"0:a:0?"},
        "-vf","scale=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuv420p",
        "-c:v","libx264","-preset","ultrafast","-crf","25","-threads","2","-g","30","-c:a","aac","-ac","2","-movflags","+faststart"])
        .arg(output);
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    loop {
        if state.lock().unwrap().sequence != ticket {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Đã đóng xem trước".into());
        }
        if let Some(exit) = child.try_wait().map_err(|e| e.to_string())? {
            return if exit.success() {
                Ok(())
            } else {
                Err("Không tạo được bản xem trước".into())
            };
        }
        std::thread::sleep(Duration::from_millis(65))
    }
}

#[tauri::command]
pub async fn preview(
    app: tauri::AppHandle,
    path: Option<String>,
    audio: Option<String>,
    transcode: bool,
) -> Result<String, String> {
    let ticket = {
        let state = app.state::<Mutex<Preview>>();
        let mut current = state.lock().unwrap();
        current.sequence += 1;
        current.file = None;
        current.sequence
    };
    let Some(path) = path else {
        return Ok(String::new());
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<Preview>>();
        let source = Path::new(&path);
        if !source.is_absolute() {
            return Err("Thiếu đường dẫn nguồn".into());
        }
        arena::stamp(source)?;
        let mut temp = None;
        let file = if transcode || audio.is_some() {
            let folder = tempfile::Builder::new()
                .prefix("hs-preview-")
                .tempdir()
                .map_err(|e| e.to_string())?;
            let dst = folder.path().join("video.mp4");
            let track = audio.as_deref().map(Path::new);
            if let Some(p) = track {
                arena::stamp(p)?;
            }
            proxy(source, track, &dst, ticket, &state)?;
            temp = Some(folder);
            dst
        } else {
            source.to_owned()
        };
        let mut current = state.lock().unwrap();
        if current.sequence != ticket {
            return Err("Đã đổi clip".into());
        }
        app.asset_protocol_scope()
            .allow_file(&file)
            .map_err(|e| e.to_string())?;
        current.file = temp;
        Ok(file.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
fn preview_tracks() {
    let root = std::path::PathBuf::from(std::env::var("HS_FIXTURES").unwrap());
    let dir = tempfile::tempdir().unwrap();
    let dst = dir.path().join("proxy.mp4");
    let state = Mutex::new(Preview::default());
    proxy(
        &root.join("movie.avi"),
        Some(&root.join("sound.wav")),
        &dst,
        0,
        &state,
    )
    .unwrap();
    let m = media::info(&dst).unwrap();
    assert_eq!(m["video"], "H264");
    assert_eq!(m["audio"], "AAC");
    assert!(proxy(
        &root.join("sample.mp4"),
        None,
        &dir.path().join("stop.mp4"),
        1,
        &state
    )
    .is_err());
}
