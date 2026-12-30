use super::*;
use arena::stamp;
use std::{fs, process::Child};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
type R = Result<Value, String>;
fn io(e: std::io::Error) -> String {
    e.to_string()
}
fn streams(p: &Path) -> R {
    let o=tool("ffprobe")?.args(["-show_entries","stream=codec_type,codec_name,bits_per_sample,bits_per_raw_sample,width,height,duration,avg_frame_rate,nb_frames,pix_fmt,color_space,color_transfer,color_primaries,color_range,field_order,sample_rate,channels,duration_ts:stream_tags=alpha_mode:stream_side_data=rotation:format=duration,size","-of","json"]).arg(p).output().map_err(io)?;
    if !o.status.success() {
        return Err("Không đọc được nguồn".into());
    }
    serde_json::from_slice(&o.stdout).map_err(|e| e.to_string())
}
fn stream<'a>(m: &'a Value, t: &str) -> &'a Value {
    m["streams"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|v| v["codec_type"] == t)
        .unwrap_or(&Value::Null)
}
pub fn info(p: &Path) -> R {
    let sig = stamp(p)?;
    let m = streams(p)?;
    let v = stream(&m, "video");
    let a = stream(&m, "audio");
    if v.is_null() && !a.is_null() {
        return Ok(
            json!({"stamp":sig,"audioOnly":true,"video":"—","audio":a["codec_name"].as_str().unwrap_or("—").to_uppercase(),"channels":a["channels"],"rate":num(&a["sample_rate"])/1000.,"bits":a["bits_per_sample"],"res":"0×0","fps":0,"size":num(&m["format"]["size"]),"seconds":num(&m["format"]["duration"])}),
        );
    }
    let mut w = v["width"].as_u64().ok_or("Thiếu video")?;
    let mut h = v["height"].as_u64().unwrap_or_default();
    if v["side_data_list"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|x| x["rotation"].as_i64().unwrap_or_default() % 180 != 0)
    {
        std::mem::swap(&mut w, &mut h)
    }
    if w * h == 0 || w * h > 70000000 {
        return Err("Kích thước không hỗ trợ".into());
    }
    let pix = v["pix_fmt"].as_str().unwrap_or("");
    let vp9 = v["codec_name"] == "vp9" && v["tags"]["alpha_mode"] == "1";
    let alpha = vp9
        || [
            "yuva", "rgba", "bgra", "argb", "abgr", "gbrap", "ya", "pal8", "ayuv", "vuya",
        ]
        .iter()
        .any(|s| pix.starts_with(s));
    let (x, y) = v["avg_frame_rate"]
        .as_str()
        .unwrap_or("")
        .split_once('/')
        .unwrap_or(("0", "1"));
    let fps = x.parse::<f64>().unwrap_or_default() / y.parse::<f64>().unwrap_or(1.).max(1.);
    let dur = num(&v["duration"]).max(if v["duration"].is_null() {
        num(&m["format"]["duration"])
    } else {
        0.
    });
    let alpha = if v["codec_name"] == "dxv" {
        dxv_alpha(p)
    } else {
        Some(alpha)
    };
    let color = [
        "color_space",
        "color_primaries",
        "color_transfer",
        "color_range",
        "field_order",
    ]
    .iter()
    .filter_map(|k| v[*k].as_str())
    .collect::<Vec<_>>()
    .join(" · ");
    Ok(
        json!({"bits":a["bits_per_sample"],"vp9alpha":vp9,"stamp":sig,"video":if v["codec_name"]=="dxv"{"DXV3".to_string()}else{v["codec_name"].as_str().unwrap_or("?").to_uppercase()},"audio":a["codec_name"].as_str().unwrap_or("—").to_uppercase(),"rate":num(&a["sample_rate"])/1000.,"channels":a["channels"],"res":format!("{w}×{h}"),"fps":fps,"seconds":dur,"size":num(&m["format"]["size"]),"alpha":alpha,"color":color,"frames":num(&v["nb_frames"]),"audioDuration":num(&a["duration"]),"field":v["field_order"],"hdr":matches!(v["color_transfer"].as_str(),Some("smpte2084"|"arib-std-b67"))}),
    )
}
fn dxv_alpha(p: &Path) -> Option<bool> {
    use std::io::{Read, Seek, SeekFrom};
    let packet = tool("ffprobe")
        .ok()?
        .args([
            "-select_streams",
            "v:0",
            "-show_packets",
            "-show_entries",
            "packet=pos",
            "-read_intervals",
            "%+#1",
            "-of",
            "csv=p=0",
        ])
        .arg(p)
        .output()
        .ok()?;
    let position = std::str::from_utf8(&packet.stdout)
        .ok()?
        .trim()
        .split(',')
        .next()?
        .parse()
        .ok()?;
    let mut f = fs::File::open(p).ok()?;
    f.seek(SeekFrom::Start(position)).ok()?;
    let mut tag = [0; 4];
    f.read_exact(&mut tag).ok()?;
    match &tag {
        b"1TXD" | b"6GCY" => Some(false),
        b"5TXD" | b"01GY" => Some(true),
        _ => None,
    }
}
static CANCELLED: std::sync::LazyLock<
    std::sync::Mutex<std::collections::HashMap<String, Instant>>,
> = std::sync::LazyLock::new(Default::default);
pub fn cancel(token: &str) {
    let mut tokens = CANCELLED.lock().unwrap();
    tokens.retain(|_, t| t.elapsed().as_secs() < 86400);
    tokens.insert(token.into(), Instant::now());
}
pub fn is_cancelled(token: &str) -> bool {
    if token.is_empty() {
        CANCEL.load(Ordering::SeqCst)
    } else {
        CANCELLED.lock().unwrap().contains_key(token)
    }
}
fn wait(token: &str, mut children: Vec<Child>) -> Result<(), String> {
    loop {
        let mut done = true;
        let mut fail = is_cancelled(token);
        for c in &mut children {
            match c.try_wait() {
                Ok(Some(s)) => fail |= !s.success(),
                Ok(None) => done = false,
                Err(_) => fail = true,
            }
        }
        if fail {
            for c in &mut children {
                let _ = c.kill();
                let _ = c.wait();
            }
            return Err(if is_cancelled(token) {
                "Đã huỷ"
            } else {
                "Lỗi mã hoá hoặc giải mã"
            }
            .into());
        }
        if done {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(40))
    }
}
fn child(c: &mut Command, low: bool) -> Result<Child, String> {
    #[cfg(unix)]
    if low {
        unsafe {
            c.pre_exec(|| {
                libc::nice(15);
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    if low {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000 | 0x00004000);
    }
    c.spawn().map_err(io)
}
static JOBS: std::sync::LazyLock<
    std::sync::Mutex<std::collections::HashMap<String, std::path::PathBuf>>,
> = std::sync::LazyLock::new(Default::default);
struct Active(String);
impl Drop for Active {
    fn drop(&mut self) {
        JOBS.lock().unwrap().remove(&self.0);
    }
}
pub fn progress() -> Value {
    let mut jobs = json!({});
    for (key, dir) in JOBS.lock().unwrap().iter() {
        let decoding = dir.join("decode").exists();
        let n = count(&dir.join(if decoding { "decode" } else { "encode" })).unwrap_or_default();
        jobs[key] = json!({"checking":decoding,"n":n});
    }
    jobs
}
fn stats(c: &mut Command, dir: &Path, name: &str, audio: bool) {
    c.arg("-stats_enc_pre:v")
        .arg(dir.join(format!("{name}.pts")))
        .args(["-stats_enc_pre_fmt:v", "{t}"]);
    if audio {
        c.arg("-stats_enc_pre:a")
            .arg(dir.join(format!("{name}.pcm")))
            .args(["-stats_enc_pre_fmt:a", "{samp}"]);
    }
}
fn verify_stats(dir: &Path, n: u64, audio: bool) -> Result<(), String> {
    use std::io::{BufRead, BufReader};
    let lines = |name: &str| {
        fs::File::open(dir.join(name))
            .map(|f| BufReader::new(f).lines())
            .map_err(io)
    };
    let mut src = lines("in.pts")?;
    let mut dst = lines("out.pts")?;
    for _ in 0..n {
        let time = |it: &mut std::io::Lines<BufReader<fs::File>>| {
            it.next()
                .and_then(Result::ok)
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|x| x.is_finite())
                .ok_or("Thiếu mốc thời gian")
        };
        if (time(&mut src)? - time(&mut dst)?).abs() > 0.002 {
            return Err("Lệch thời gian khung hình".into());
        }
    }
    if src.next().is_some() || dst.next().is_some() {
        return Err("Thừa khung hình".into());
    }
    if audio {
        let sum = |name: &str| -> Result<u64, String> {
            lines(name)?.try_fold(0u64, |acc, l| {
                Ok(acc
                    + l.map_err(io)?
                        .parse::<u64>()
                        .map_err(|_| "Thiếu mẫu âm thanh")?)
            })
        };
        let samples = sum("in.pcm")?;
        if samples == 0 || samples != sum("out.pcm")? {
            return Err("Lệch số mẫu PCM".into());
        }
    }
    Ok(())
}
fn count(p: &Path) -> Result<u64, String> {
    fs::read_to_string(p)
        .map_err(io)?
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix("frame=")?.trim().parse().ok())
        .ok_or("Thiếu số khung hình".into())
}
pub fn convert(a: &Value) -> R {
    let p = Path::new(a["path"].as_str().ok_or("Thiếu file")?);
    let token = a["token"].as_str().unwrap_or("");
    if is_cancelled(token) {
        return Err("Đã huỷ".into());
    }
    let m = info(p)?;
    if m["audioOnly"] == true {
        return Err("File chỉ có âm thanh".into());
    }
    if m["stamp"] != a["stamp"] {
        return Err("Nguồn đã thay đổi, hãy quét lại".into());
    }
    if m["hdr"] == true {
        return Err("Cần xử lý HDR trước khi đổi".into());
    }
    let alpha =
        a["alpha"] == 1 || ((m["alpha"] == true || a["arenaAlpha"] == true) && a["alpha"] != 2);
    let audio = a["audio"] == true && m["audio"] != "—";
    let rate = match a["rate"].as_str() {
        Some("48") => 48000,
        Some("44,1") => 44100,
        _ => (m["rate"].as_f64().unwrap_or_default() * 1000.).round() as u64,
    };
    let low = a["mode"] == 0;
    let t = if low {
        "1"
    } else if a["mode"] == 1 {
        "3"
    } else {
        "6"
    };
    let dir = if let Some(s) = a["dir"].as_str() {
        Path::new(s).to_owned()
    } else {
        p.parent().ok_or("Thiếu thư mục")?.join("DXV3")
    };
    if !dir.is_absolute() {
        return Err("Cần đường dẫn tuyệt đối".into());
    }
    fs::create_dir_all(&dir).map_err(|e| format!("Thư mục đích · {e}"))?;
    let w = a["w"].as_u64().ok_or("Thiếu chiều rộng")?;
    let h = a["h"].as_u64().ok_or("Thiếu chiều cao")?;
    if !(1..=65535).contains(&w) || !(1..=65535).contains(&h) || w * h > 70000000 {
        return Err("Sai kích thước".into());
    }
    let dur = m["seconds"].as_f64().unwrap_or_default();
    let fps = m["fps"].as_f64().unwrap_or_default();
    let frames = m["frames"].as_f64().unwrap_or_default();
    let need =
        (w * h) as f64 * frames.max(fps * dur).max(1.) * 1.1 + dur * rate as f64 * 16. + 16777216.;
    #[cfg(unix)]
    let disk =
        std::ffi::CString::new(dir.as_os_str().as_encoded_bytes()).map_err(|_| "Sai thư mục")?;
    #[cfg(unix)]
    unsafe {
        let mut stat = std::mem::zeroed();
        if libc::statvfs(disk.as_ptr(), &mut stat) != 0
            || (stat.f_bavail as f64) * (stat.f_frsize as f64) < need
        {
            return Err("Không đủ dung lượng dự phòng".into());
        }
    }
    #[cfg(windows)]
    if crate::windows_host::free_bytes(&dir)? < need as u64 {
        return Err("Không đủ dung lượng dự phòng".into());
    }
    let tmp = tempfile::Builder::new()
        .prefix(".hs-file-")
        .tempdir_in(&dir)
        .map_err(|e| format!("Thư mục đích · {e}"))?;
    let _active = Active(p.display().to_string());
    JOBS.lock()
        .unwrap()
        .insert(_active.0.clone(), tmp.path().to_owned());
    let dst = tmp.path().join("video.mov");
    let progress = tmp.path().join("encode");
    let check = tmp.path().join("decode");
    let deint = if matches!(m["field"].as_str(), Some("tt" | "bb" | "tb" | "bt")) {
        "yadif=0:-1:0,"
    } else {
        ""
    };
    let mut c = tool("ffmpeg")?;
    c.stdin(Stdio::null())
        .args(["-xerror", "-progress"])
        .arg(&progress)
        .args(["-threads", t, "-filter_threads", t]);
    if m["vp9alpha"] == true {
        c.args(["-c:v", "libvpx-vp9"]);
    }
    c.arg("-i").arg(p);
    let native_audio =
        audio && a["coreAudio"] == true && a["audioMs"].as_f64().unwrap_or_default() > 0.;
    if native_audio {
        let wav = tmp.path().join("core.wav");
        let decoder = child(
            Command::new("/usr/bin/afconvert")
                .args(["-f", "WAVE", "-d", "LEI16"])
                .arg(p)
                .arg(&wav),
            low,
        )?;
        wait(token, vec![decoder])?;
        let decoded = info(&wav)?;
        let expected = a["audioMs"].as_f64().unwrap();
        if (decoded["seconds"].as_f64().unwrap_or_default() * 1000. - expected).abs() > 0.05
            || decoded["channels"] != m["channels"]
        {
            return Err("Âm thanh CoreAudio không khớp với Arena".into());
        }
        c.args(["-protocol_whitelist", "file,pipe", "-i"]).arg(wav);
    }
    c.args([
        "-map",
        "0:v:0",
        "-vf",
        &format!("{deint}scale={w}:{h}:flags=lanczos,setsar=1,format=rgba"),
        "-fps_mode",
        "passthrough",
        "-threads",
        t,
    ]);
    if a["sample"] == true {
        c.args(["-t", "4"]);
    }
    if audio {
        c.args([
            "-map",
            if native_audio { "1:a:0" } else { "0:a:0" },
            "-c:a",
            "pcm_s16le",
            "-ar",
            &rate.to_string(),
        ]);
    } else {
        c.arg("-an");
    }
    stats(&mut c, tmp.path(), "in", audio);
    if alpha {
        c.args(["-c:v", "rawvideo", "-f", "nut", "pipe:1"])
            .stdout(Stdio::piped());
        let mut dec = child(&mut c, low)?;
        let mut exe = std::env::current_exe().map_err(io)?;
        exe.set_file_name("hs-alpha");
        if !exe.is_file() {
            exe = option_env!("HS_ALPHA").ok_or("Bộ mã hóa DXV alpha chưa có trên Windows")?.into()
        }
        match child(
            Command::new(exe)
                .arg(&dst)
                .stdin(dec.stdout.take().unwrap()),
            low,
        ) {
            Ok(enc) => wait(token, vec![dec, enc])?,
            Err(e) => {
                let _ = dec.kill();
                let _ = dec.wait();
                return Err(e);
            }
        }
    } else {
        wait(token, vec![child(c.args(["-c:v", "dxv"]).arg(&dst), low)?])?
    }
    let n = count(&progress)?;
    let mut d = tool("ffmpeg")?;
    d.stdin(Stdio::null())
        .args(["-xerror", "-progress"])
        .arg(&check)
        .args(["-threads", t, "-i"])
        .arg(&dst);
    stats(&mut d, tmp.path(), "out", audio);
    d.args([
        "-map",
        "0:v",
        "-map",
        "0:a?",
        "-fps_mode",
        "passthrough",
        "-f",
        "null",
        "-",
    ]);
    wait(token, vec![child(&mut d, low)?])?;
    verify_stats(tmp.path(), n, audio)?;
    let o = info(&dst)?;
    if n == 0
        || count(&check)? != n
        || (a["sample"] != true && frames > 0. && n != frames as u64)
        || o["video"] != "DXV3"
        || o["alpha"] != alpha
        || o["res"] != format!("{w}×{h}")
        || (a["sample"] != true
            && dur > 0.
            && (dur - o["seconds"].as_f64().unwrap_or_default()).abs() > 0.05 + 1. / fps.max(1.))
    {
        return Err("Sai khung hình, kích thước hoặc thời lượng".into());
    }
    if audio {
        let length = if native_audio {
            a["audioMs"].as_f64().unwrap() / 1000.
        } else {
            m["audioDuration"].as_f64().unwrap_or_default()
        };
        if o["audio"] != "PCM_S16LE"
            || o["channels"] != m["channels"]
            || o["rate"] != rate as f64 / 1000.
            || (a["sample"] != true
                && length > 0.
                && (length - o["audioDuration"].as_f64().unwrap_or_default()).abs() > 0.05)
        {
            return Err("Âm thanh chưa đạt".into());
        }
    }
    if stamp(p)? != m["stamp"] || is_cancelled(token) {
        return Err("Nguồn thay đổi hoặc đã huỷ".into());
    }
    let stem = p.file_stem().unwrap().to_string_lossy();
    for i in 1..=9999 {
        let path = dir.join(if i == 1 {
            format!("{stem}_DXV3.mov")
        } else {
            format!("{stem}_DXV3_{i}.mov")
        });
        #[cfg(target_os = "macos")]
        let result = {
            let from = std::ffi::CString::new(dst.as_os_str().as_encoded_bytes()).unwrap();
            let to = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).unwrap();
            if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } == 0 {
                Ok(())
            } else {
                Err(std::io::Error::last_os_error())
            }
        };
        #[cfg(not(target_os = "macos"))]
        let result = std::fs::hard_link(&dst, &path);
        match result {
            Ok(()) => {
                return Ok(
                    json!({"out":path,"verified":stamp(&path)?,"n":n,"alpha":alpha,"duration":o["seconds"]}),
                )
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(io(e)),
        }
    }
    Err("Trùng quá nhiều tên".into())
}
#[test]
fn export_batch() {
    let tmp = tempfile::tempdir().unwrap();
    let root = std::path::PathBuf::from(std::env::var("HS_FIXTURES").expect("Run tests/check.sh"));
    for name in [
        "sample.mp4",
        "a.png",
        "a.mov",
        "a.gif",
        "sample.mp4",
        "photo.jpg",
        "movie.webm",
        "movie.mp4",
        "movie.avi",
        "fields.mpg",
    ] {
        let path = root.join(name);
        let m = info(&path).unwrap();
        let mut a = json!({"path":path,"stamp":m["stamp"],"audio":true,"mode":0,"rate":"48","w":224,"h":126,"dir":tmp.path()});
        let out = convert(&a).unwrap_or_else(|e| panic!("{name} {m} {e}"));
        println!("{name}: {out}");
        let dest = Path::new(out["out"].as_str().unwrap());
        if name == "a.png" || name == "a.mov" {
            let data = tool("ffmpeg")
                .unwrap()
                .arg("-i")
                .arg(dest)
                .args(["-frames:v", "1", "-pix_fmt", "rgba", "-f", "rawvideo", "-"])
                .output()
                .unwrap();
            assert!((120..=135).contains(&data.stdout[3]));
            assert!(data.stdout[0] > 230);
        }
        assert_eq!(stamp(&path).unwrap(), m["stamp"]);
        a["stamp"] = json!("changed");
        assert!(convert(&a).is_err());
    }
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 10);
}

#[test]
fn audio_cancel_bad_input() {
    let dir = tempfile::tempdir().unwrap();
    let path = std::path::PathBuf::from(std::env::var("HS_TEST").unwrap());
    let mut a = json!({"path":path,"stamp":stamp(&path).unwrap(),"audio":true,"alpha":1,"mode":1,"rate":"44,1","w":320,"h":180,"dir":dir.path()});
    let out = convert(&a).unwrap();
    let m = info(Path::new(out["out"].as_str().unwrap())).unwrap();
    assert_eq!(m["rate"], 44.1);
    a["audio"] = json!(false);
    let out = convert(&a).unwrap();
    assert_eq!(
        info(Path::new(out["out"].as_str().unwrap())).unwrap()["audio"],
        "—"
    );
    a["w"] = json!(4096);
    a["h"] = json!(2160);
    let cancel = std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(100));
        CANCEL.store(true, Ordering::SeqCst)
    });
    let res = convert(&a);
    cancel.join().unwrap();
    CANCEL.store(false, Ordering::SeqCst);
    assert_eq!(res.unwrap_err(), "Đã huỷ");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
    let bad = dir.path().join("bad.mov");
    fs::write(&bad, b"bad input").unwrap();
    assert!(info(&bad).is_err());
}

#[test]
fn independent_jobs_and_audio_file() {
    cancel("job-stop");
    assert!(is_cancelled("job-stop"));
    assert!(!is_cancelled("job-continue"));
    let dir = std::path::PathBuf::from(std::env::var("HS_FIXTURES").unwrap());
    let audio = info(&dir.join("sound.wav")).unwrap();
    assert_eq!(audio["audioOnly"], true);
    assert_eq!(audio["audio"], "PCM_S16LE");
    let path = dir.join("sample.mp4");
    let mut a = json!({"path":path,"stamp":stamp(&path).unwrap(),"audio":true,"token":"job-stop","mode":1,"w":320,"h":180,"dir":dir});
    assert_eq!(convert(&a).unwrap_err(), "Đã huỷ");
    a["token"] = json!("job-continue");
    let result = convert(&a).unwrap();
    assert_eq!(
        info(Path::new(result["out"].as_str().unwrap())).unwrap()["video"],
        "DXV3"
    );
}
