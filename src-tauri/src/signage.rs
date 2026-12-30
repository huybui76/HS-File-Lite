use super::*;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read, Write};
#[cfg(not(windows))]
use std::path::PathBuf;
use std::process::Child;
use std::sync::Mutex;
type Response = Result<Value, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn cache_key(path: &Path, tag: &str) -> Result<String, String> {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    path.hash(&mut h);
    arena::stamp(path)?.hash(&mut h);
    tag.hash(&mut h);
    Ok(format!("{:016x}", h.finish()))
}
fn trim_cache(dir: &Path, limit: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut sizes: Vec<_> = entries
        .flatten()
        .filter_map(|entry| {
            let p = entry.path();
            let m = entry.metadata().ok()?;
            if !m.is_file() || !matches!(p.extension()?.to_str()?, "jpg" | "mp4") {
                return None;
            }
            Some((m.modified().ok()?, p, m.len()))
        })
        .collect();
    sizes.sort_by_key(|x| x.0);
    let mut total: u64 = sizes.iter().map(|x| x.2).sum();
    for (_, p, n) in sizes {
        if total <= limit {
            break;
        }
        if fs::remove_file(p).is_ok() {
            total -= n
        }
    }
}
static TRANSCODE: Mutex<()> = Mutex::new(());
pub fn compatible(src: &Path, cache: &Path) -> Response {
    let _lock = TRANSCODE.lock().map_err(err)?;
    let dir = cache.join("dxv-v1");
    fs::create_dir_all(&dir).map_err(err)?;
    let key = cache_key(src, "dxv")?;
    let output = dir.join(format!("{key}.mp4"));
    if output.is_file() && probe(&output).is_ok() {
        return Ok(json!(output));
    }
    let tmp = tempfile::Builder::new()
        .suffix(".mp4")
        .tempfile_in(&dir)
        .map_err(err)?;
    #[cfg(target_os="macos")]
    let hardware = &["-c:v", "h264_videotoolbox", "-q:v", "68"][..];
    #[cfg(windows)]
    let hardware = &["-c:v", "h264_mf", "-hw_encoding", "1"][..];
    for flags in [
        hardware,
        &[
            "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "17",
        ][..],
    ] {
        let mut proc = tool("ffmpeg")?
            .args(["-nostdin", "-y", "-threads", "2", "-i"])
            .arg(src)
            .args([
                "-map",
                "0:v:0",
                "-map",
                "0:a:0?",
                "-vf",
                "pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p",
            ])
            .args(flags)
            .args(["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"])
            .arg(tmp.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(err)?;
        let start = Instant::now();
        loop {
            if let Some(result) = proc.try_wait().map_err(err)? {
                if result.success() && probe(tmp.path()).is_ok() {
                    if key != cache_key(src, "dxv")? {
                        return Err("Tệp đã thay đổi khi chuyển DXV3".into());
                    }
                    let n = tmp.as_file().metadata().map_err(err)?.len();
                    trim_cache(&dir, (8_u64 << 30).saturating_sub(n));
                    tmp.persist(&output).map_err(err)?;
                    return Ok(json!(output));
                }
                break;
            }
            if start.elapsed().as_secs() > 1800 {
                let _ = proc.kill();
                let _ = proc.wait();
                return Err("Quá thời gian tạo bản phát".into());
            }
            std::thread::sleep(Duration::from_millis(80));
        }
    }
    Err("Không thể tạo bản phát DXV3. Kiểm tra file và dung lượng ổ đĩa.".into())
}
pub fn thumbnail(src: &Path, cache: &Path, a: &Value) -> Response {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let dir = cache.join("thumbs-v1");
    let key = cache_key(src, &a["time"].to_string())?;
    let file = dir.join(format!("{key}.jpg"));
    if let Ok(data) = fs::read(&file) {
        return Ok(json!(format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(data)
        )));
    }
    let result = studio::art(src, a)?;
    if let Some(data) = result
        .as_str()
        .and_then(|v| v.split_once(','))
        .and_then(|(_, v)| STANDARD.decode(v).ok())
    {
        let _ = fs::create_dir_all(&dir);
        if let Ok(mut f) = tempfile::NamedTempFile::new_in(&dir) {
            if f.write_all(&data).is_ok() {
                let _ = f.persist(&file);
            }
        }
        static COUNT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        if COUNT.fetch_add(1, Ordering::Relaxed) % 64 == 0 {
            trim_cache(&dir, 96 << 20)
        }
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dxv_cache_roundtrip() {
        let Some(src) = std::env::var_os("HS_DXV") else {
            return;
        };
        let root = tempfile::tempdir().unwrap();
        let a = compatible(Path::new(&src), root.path()).unwrap();
        let file = Path::new(a.as_str().unwrap());
        let stamp = arena::stamp(file).unwrap();
        assert_eq!(media::info(file).unwrap()["video"], "H264");
        assert_eq!(compatible(Path::new(&src), root.path()).unwrap(), a);
        assert_eq!(arena::stamp(file).unwrap(), stamp);
        if let Ok(dst) = std::env::var("HS_DXV_TEST_OUT") {
            fs::copy(file, dst).unwrap();
        }
    }
}

static GUARD: Mutex<Option<Child>> = Mutex::new(None);
static AWAKE: Mutex<Option<Child>> = Mutex::new(None);
static LOG: Mutex<()> = Mutex::new(());
#[cfg(not(windows))]
fn bundle() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(err)?;
    let app = exe.ancestors().nth(3).ok_or("Không tìm thấy ứng dụng")?;
    if app.extension().and_then(|x| x.to_str()) != Some("app") {
        return Err("Cần mở bản .app đã đóng gói".into());
    }
    Ok(app.to_owned())
}
pub fn guard_main() {
    // A clean exit writes one byte. Only unexpected EOF requests a restart.
    let mut msg = [0u8; 1];
    if matches!(std::io::stdin().read(&mut msg), Ok(0)) {
        #[cfg(windows)]
        if let Ok(exe) = std::env::current_exe() {
            std::thread::sleep(Duration::from_secs(4));
            let _ = Command::new(exe).spawn();
        }
        #[cfg(not(windows))]
        if let Ok(app) = bundle() {
            std::thread::sleep(Duration::from_secs(4));
            let _ = Command::new("/usr/bin/open").arg(app).status();
        }
    }
}
fn child_enabled(cell: &Mutex<Option<Child>>, enable: bool, guard: bool) -> Result<(), String> {
    let mut slot = cell.lock().map_err(err)?;
    if slot
        .as_mut()
        .map(|c| c.try_wait().ok().flatten().is_some())
        .unwrap_or(false)
    {
        *slot = None
    }
    if enable && slot.is_none() {
        let mut cmd = if guard {
            let mut c = Command::new(std::env::current_exe().map_err(err)?);
            c.arg("--hs-lite-recovery").stdin(Stdio::piped());
            c
        } else {
            #[cfg(windows)]
            let c = {
                let mut c = Command::new(std::env::current_exe().map_err(err)?);
                c.arg("--hs-lite-awake").stdin(Stdio::piped());
                c
            };
            #[cfg(not(windows))]
            let mut c = Command::new("/usr/bin/caffeinate");
            #[cfg(not(windows))]
            c.args(["-di", "-w", &std::process::id().to_string()]);
            c
        };
        *slot = Some(
            cmd.stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(err)?,
        )
    } else if !enable {
        if let Some(mut child) = slot.take() {
            if guard {
                if let Some(mut input) = child.stdin.take() {
                    let _ = input.write_all(b"Q");
                }
            } else {
                let _ = child.kill();
            }
            let _ = child.wait();
        }
    }
    Ok(())
}
pub fn shutdown() {
    let _ = child_enabled(&GUARD, false, true);
    let _ = child_enabled(&AWAKE, false, false);
}
#[cfg(not(windows))]
const LOGIN: &str = "studio.hs.hsfilelite.login";
#[cfg(not(windows))]
fn login_path() -> Result<PathBuf, String> {
    Ok(
        PathBuf::from(std::env::var_os("HOME").ok_or("Thiếu thư mục người dùng")?)
            .join("Library/LaunchAgents")
            .join(format!("{LOGIN}.plist")),
    )
}
#[cfg(not(windows))]
fn set_login(file: &Path, app: &Path, enabled: bool) -> Result<(), String> {
    if file.exists()
        && !fs::read_to_string(file)
            .map_err(err)?
            .contains(&format!("<string>{LOGIN}</string>"))
    {
        return Err("Tên mục đăng nhập đã được dùng".into());
    }
    if !enabled {
        if file.exists() {
            fs::remove_file(file).map_err(err)?
        }
        return Ok(());
    }
    if app.starts_with("/Volumes") || app.to_string_lossy().contains("/AppTranslocation/") {
        return Err("Chép ứng dụng vào Applications trước khi bật tự mở".into());
    }
    let dir = file.parent().ok_or("Thiếu thư mục")?;
    fs::create_dir_all(dir).map_err(err)?;
    let path = app
        .to_string_lossy()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    write!(
        tmp,
        r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>Label</key><string>{LOGIN}</string>
<key>ProgramArguments</key><array><string>/usr/bin/open</string><string>{path}</string></array>
<key>RunAtLoad</key><true/></dict></plist>"#
    )
    .map_err(err)?;
    tmp.persist(file).map_err(err)?;
    Ok(())
}
fn append(dir: &Path, row: &Value) -> Result<(), String> {
    let _lock = LOG.lock().map_err(err)?;
    fs::create_dir_all(dir).map_err(err)?;
    let file = dir.join("plays.jsonl");
    if file
        .metadata()
        .map(|m| m.len() > 4 * 1024 * 1024)
        .unwrap_or(false)
    {
        fs::rename(&file, dir.join("previous.jsonl")).map_err(err)?;
    }
    let mut out = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&file)
        .map_err(err)?;
    writeln!(out, "{row}").map_err(err)
}
fn summary(dir: &Path) -> Result<(), String> {
    use std::collections::BTreeMap;
    let _lock = LOG.lock().map_err(err)?;
    let mut counts: BTreeMap<String, (u64, u64, String)> = BTreeMap::new();
    let mut events = Vec::new();
    for name in ["previous.jsonl", "plays.jsonl"] {
        let Ok(text) = fs::read_to_string(dir.join(name)) else {
            continue;
        };
        for line in text.lines() {
            let Ok(row) = serde_json::from_str::<Value>(line) else {
                continue;
            };
            let event = row["event"].as_str().unwrap_or("");
            let time = row["local"]
                .as_str()
                .or_else(|| row["time"].as_str())
                .unwrap_or("");
            let path = row["file"].as_str().unwrap_or("");
            if event == "start" {
                let item = counts.entry(path.to_string()).or_default();
                item.0 += 1;
                if row["route"] == "Display" {
                    item.1 += 1
                }
                item.2 = time.to_owned();
            }
            if matches!(
                event,
                "skip" | "error" | "recovery" | "disconnect" | "fallback" | "maintenance"
            ) {
                events.push(format!(
                    "{} · {} · {} · {}",
                    time,
                    event,
                    path,
                    row["detail"].as_str().unwrap_or("")
                ));
            }
        }
    }
    let mut report = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    writeln!(report,"HS File Lite · Tổng số lượt bắt đầu trong nhật ký còn lưu\nLượt bắt đầu trên màn hình ngoài không xác nhận bảng đã phát hết file.\n").map_err(err)?;
    for (file, (count, display, time)) in counts {
        writeln!(
            report,
            "{file}\n  {count} lượt · {display} ngoài màn hình · Lần cuối {time}"
        )
        .map_err(err)?;
    }
    writeln!(report, "\nSự cố và khôi phục\n{}", events.join("\n")).map_err(err)?;
    report
        .persist(dir.join("Tong hop luot phat.txt"))
        .map_err(err)?;
    Ok(())
}
pub fn service(a: &Value, base: &Path) -> Response {
    let dir = base.join("Signage");
    match a["op"].as_str().unwrap_or_default() {
        "fallbackImage" => Ok(json!(rfd::FileDialog::new()
            .add_filter("PNG, JPEG", &["png", "jpg", "jpeg"])
            .pick_file())),
        #[cfg(windows)]
        "loginState" | "login" => crate::windows_host::login(a),
        #[cfg(not(windows))]
        "loginState" => Ok(json!(login_path()?.exists())),
        #[cfg(not(windows))]
        "login" => {
            set_login(&login_path()?, &bundle()?, a["enabled"] == true)?;
            Ok(Value::Null)
        }
        "guard" => {
            child_enabled(&GUARD, a["enabled"] == true, true)?;
            Ok(Value::Null)
        }
        "awake" => {
            child_enabled(&AWAKE, a["enabled"] == true, false)?;
            Ok(Value::Null)
        }
        "logPlay" => {
            append(&dir, &a["row"])?;
            Ok(Value::Null)
        }
        "openLog" => {
            fs::create_dir_all(&dir).map_err(err)?;
            summary(&dir)?;
            Command::new(if cfg!(windows) {"explorer.exe"} else {"/usr/bin/open"})
                .arg(&dir)
                .spawn()
                .map_err(err)?;
            Ok(json!(dir))
        }
        _ => Err("Lệnh không hợp lệ".into()),
    }
}
#[cfg(test)]
mod recovery_tests {
    use super::*;
    #[test]
    fn login_uses_exact_bundle_and_is_reversible() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("agent.plist");
        set_login(&file, Path::new("/Applications/HS & Lite.app"), true).unwrap();
        assert!(Command::new("/usr/bin/plutil")
            .arg("-lint")
            .arg(&file)
            .status()
            .unwrap()
            .success());
        assert!(fs::read_to_string(&file)
            .unwrap()
            .contains("HS &amp; Lite.app"));
        set_login(&file, Path::new("/Applications/HS & Lite.app"), false).unwrap();
        assert!(!file.exists());
    }
    #[test]
    fn count_display_starts() {
        let tmp = tempfile::tempdir().unwrap();
        for route in ["Program", "Display"] {
            append(
                tmp.path(),
                &json!({"event":"start","file":"a.mov","route":route}),
            )
            .unwrap();
        }
        summary(tmp.path()).unwrap();
        assert!(
            fs::read_to_string(tmp.path().join("Tong hop luot phat.txt"))
                .unwrap()
                .contains("2 lượt · 1 ngoài màn hình")
        );
    }
    #[test]
    fn journal_rotates() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("plays.jsonl");
        fs::File::create(&file).unwrap().set_len(4194305).unwrap();
        append(tmp.path(), &json!({"event":"start","name":"1.mp4"})).unwrap();
        assert!(tmp.path().join("previous.jsonl").exists());
        assert!(fs::read_to_string(file).unwrap().contains("1.mp4"))
    }
}
