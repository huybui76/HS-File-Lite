//! "Convert nhạc": batch audio transcoding driven by FFmpeg.
//!
//! This module is deliberately isolated from the show: it never touches the
//! project, the mixer or the audio engine. Transcoding runs in its own threads at
//! reduced priority because the operator may be running a show while it works, and
//! a convert that starved the audio callback would be audible as clicks.
//!
//! Safety rules that shape the code below:
//!
//! * No shell strings. Every FFmpeg call is an argument vector, so a file whose
//!   name starts with `-` or contains spaces, quotes or Vietnamese diacritics is
//!   passed literally.
//! * `-nostdin` always, because a waiting FFmpeg would otherwise consume the
//!   parent's stdin.
//! * Transcoding writes an exclusively owned `.part` and renames only on success, so a
//!   cancel or a crash never leaves a half-written file masquerading as audio.
//! * A source file is never overwritten or deleted. If the destination resolves to
//!   the source path, the conflict policy is forced to "rename".

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// Audio extensions the dialog accepts. Lowercase; matching is case-insensitive.
pub const AUDIO_EXTS: &[&str] = &[
    "mp3", "wav", "flac", "m4a", "aac", "aif", "aiff", "opus", "mp4","mov","mkv","webm","m4v",
];

/// How many FFmpeg processes may run at once. Two keeps a modern machine busy
/// without competing with the show for every core.
const MAX_PARALLEL: usize = 2;

/// Transcode output formats offered in the dialog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutFormat {
    Wav,
    Aiff,
    Flac,
    Mp3,
    M4a,
    Opus,
}

impl OutFormat {
    pub fn ext(self) -> &'static str {
        match self {
            OutFormat::Wav => "wav",
            OutFormat::Aiff => "aiff",
            OutFormat::Flac => "flac",
            OutFormat::Mp3 => "mp3",
            OutFormat::M4a => "m4a",
            OutFormat::Opus => "opus",
        }
    }

    fn supports_cover(self) -> bool {
        matches!(self, OutFormat::Mp3 | OutFormat::Flac | OutFormat::M4a)
    }

    /// True when the format stores samples losslessly.
    #[allow(dead_code)]
    pub fn is_lossless(self) -> bool {
        matches!(self, OutFormat::Wav | OutFormat::Aiff | OutFormat::Flac)
    }

    /// FFmpeg muxer name.
    ///
    /// Required because the output is written to a temporary `.part`: FFmpeg
    /// infers the container from the extension, and `.part` has none, so without
    /// this every conversion failed with "Unable to choose an output format".
    pub fn muxer(self) -> &'static str {
        match self {
            OutFormat::Wav => "wav",
            OutFormat::Aiff => "aiff",
            OutFormat::Flac => "flac",
            OutFormat::Mp3 => "mp3",
            OutFormat::M4a => "ipod",
            OutFormat::Opus => "opus",
        }
    }

    /// Encoder FFmpeg needs for this container, as reported by `-encoders`.
    pub fn encoder_name(self) -> &'static str {
        match self {
            OutFormat::Wav => "pcm_s16le",
            OutFormat::Aiff => "pcm_s16be",
            OutFormat::Flac => "flac",
            OutFormat::Mp3 => "libmp3lame",
            OutFormat::M4a => "aac",
            OutFormat::Opus => "libopus",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Conflict {
    Rename,
    Overwrite,
    Skip,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileStatus {
    Waiting,
    Running,
    Done,
    Error,
    Skipped,
    Cancelled,
}

impl FileStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            FileStatus::Waiting => "waiting",
            FileStatus::Running => "running",
            FileStatus::Done => "done",
            FileStatus::Error => "error",
            FileStatus::Skipped => "skipped",
            FileStatus::Cancelled => "cancelled",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConvertOptions {
    pub format: OutFormat,
    /// `original` keeps the source's bit depth (lossless) or a sane default
    /// bitrate (lossy). Otherwise a preset such as `320` or `16`.
    pub quality: String,
    #[serde(default)] pub lufs: bool,
    #[serde(default)] pub trim: bool,
    #[serde(default)] pub hz: u32,
    pub out_dir: String,
    pub keep_structure: bool,
    pub keep_metadata: bool,
    #[serde(default = "default_keep_cover")]
    pub keep_cover: bool,
    pub on_conflict: Conflict,
    pub reveal_when_done: bool,
}

fn default_keep_cover() -> bool { true }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbedFile {
    pub id: String,
    pub path: String,
    /// Path relative to the directory the operator added; empty for a bare file.
    pub relative_path: String,
    pub format: String,
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub channels: u32,
    pub bit_depth: Option<u32>,
    #[serde(default)]
    pub pcm_float: bool,
    #[serde(default)]
    pub cover_stream: Option<u32>,
    pub size_bytes: u64,
    /// Set when the file could not be probed; the dialog shows it as an error row.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FfmpegStatus {
    pub ok: bool,
    pub version: String,
    /// "sidecar" or "system".
    pub source: String,
    /// Containers this build can actually write. A dialog must not offer MP3 when
    /// the bundled FFmpeg has no MP3 encoder.
    pub formats: Vec<String>,
    pub ffmpeg: String,
    pub ffprobe: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProgressEvent {
    pub run_id: u64,
    pub file_id: String,
    pub status: &'static str,
    pub percent: f64,
    pub overall_done: usize,
    pub overall_total: usize,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FinishedEvent {
    pub run_id: u64,
    pub done: usize,
    pub error: usize,
    pub skipped: usize,
    pub cancelled: usize,
    pub out_dir: String,
}

#[derive(Clone, Serialize)]
pub struct RunSnapshot {
    run_id: u64,
    running: bool,
    paused: bool,
    jobs: Vec<ProbedFile>,
    progress: HashMap<String, ProgressEvent>,
    done: u64,
    total: u64,
    finished: Option<FinishedEvent>,
}

// ---- locating the binaries -------------------------------------------------

/// Name FFmpeg is shipped under next to the app binary for a given triple.
pub fn sidecar_name(base: &str, triple: &str, windows: bool) -> String {
    let ext = if windows { ".exe" } else { "" };
    format!("{base}-{triple}{ext}")
}

/// Directories that may hold a sidecar, most specific first.
fn sidecar_dirs() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            out.push(dir.to_path_buf());
        }
    }
    if let Ok(res) = std::env::var("RESOURCE_DIR") {
        out.push(PathBuf::from(res));
    }
    out
}

/// Enumerate candidates so a broken sidecar cannot hide a working install.
fn candidates(base: &str, triple: &str) -> Vec<(PathBuf, &'static str)> {
    let binary = if cfg!(windows) { format!("{base}.exe") } else { base.to_owned() };
    let names = [sidecar_name(base, triple, cfg!(windows)), binary.clone()];
    let mut paths = Vec::new();
    for dir in sidecar_dirs() {
        for name in &names { paths.push((dir.join(name), "sidecar")); }
    }
    if let Some(path) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&path).filter(|directory| directory.is_absolute())
            .map(|directory| (directory.join(&binary), "system")));
    }
    #[cfg(target_os = "macos")]
    for directory in ["/opt/homebrew/bin", "/usr/local/bin"] {
        paths.push((Path::new(directory).join(&binary), "system"));
    }
    let mut seen = HashSet::new();
    paths.retain(|(path, _)| path.is_file() && seen.insert(path.clone()));
    paths
}

/// Run a program capturing stdout, with a timeout-free blocking wait.
fn run_capture(prog: &Path, args: &[&str]) -> std::io::Result<(bool, String)> {
    let out = Command::new(prog)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()?;
    let mut text = String::from_utf8_lossy(&out.stdout).to_string();
    // ffprobe prints an empty JSON object to stdout even when it fails, so a
    // failed run must report stderr or the row says "{}" instead of the reason.
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).to_string();
        if !err.trim().is_empty() { text = err; }
    } else if text.trim().is_empty() {
        text = String::from_utf8_lossy(&out.stderr).to_string();
    }
    Ok((out.status.success(), text))
}

/// Which of our formats this FFmpeg can write, by asking it for its encoders.
pub fn parse_encoders(listing: &str) -> Vec<String> {
    let has = |name: &str| {
        listing.lines().any(|l| {
            // Lines look like " A....D libmp3lame   libmp3lame MP3 (MPEG audio layer 3)"
            let mut it = l.split_whitespace();
            let _flags = it.next();
            it.next().map(|enc| enc == name).unwrap_or(false)
        })
    };
    let mut out = Vec::new();
    for f in [OutFormat::Wav, OutFormat::Aiff, OutFormat::Flac, OutFormat::Mp3,
              OutFormat::M4a, OutFormat::Opus] {
        if has(f.encoder_name()) {
            out.push(f.ext().to_string());
        }
    }
    out
}

pub fn status(triple: &str) -> FfmpegStatus {
    status_with_candidates(candidates("ffmpeg", triple), candidates("ffprobe", triple))
}

fn check_output(program: &Path, args: &[&str]) -> Option<String> {
    use std::io::{Seek, SeekFrom};
    use std::time::{Duration, Instant};

    let mut output = tempfile::tempfile().ok()?;
    let mut child = Command::new(program).args(args).stdin(Stdio::null())
        .stdout(output.try_clone().ok()?).stderr(Stdio::null()).spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    output.seek(SeekFrom::Start(0)).ok()?;
    let mut text = String::new();
    output.take(1024 * 1024).read_to_string(&mut text).ok()?;
    Some(text)
}

fn status_with_candidates(
    ff: impl IntoIterator<Item = (PathBuf, &'static str)>,
    fp: impl IntoIterator<Item = (PathBuf, &'static str)>,
) -> FfmpegStatus {
    use std::io::Write;
    let unavailable = || FfmpegStatus {
        ok: false, version: String::new(), source: "none".into(), formats: Vec::new(),
        ffmpeg: String::new(), ffprobe: String::new(),
    };
    let Ok(mut sample) = tempfile::NamedTempFile::new() else { return unavailable() };
    // Mono 8 kHz PCM with one silent 16-bit sample.
    let pcm = b"RIFF&\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data\x02\0\0\0\0\0";
    if sample.write_all(pcm).is_err() { return unavailable(); }
    let input = sample.path().to_string_lossy();
    let ffmpeg = ff.into_iter().find_map(|(path, source)| {
        let version = check_output(&path, &["-hide_banner", "-version"])?;
        let version = version.lines().next()?.trim();
        if !version.starts_with("ffmpeg version ") { return None; }
        let formats = parse_encoders(&check_output(&path, &["-hide_banner", "-encoders"])?);
        if formats.is_empty() { return None; }
        check_output(&path, &["-nostdin", "-v", "error", "-i", &input, "-f", "null", "-"])?;
        Some((path, source, version.to_owned(), formats))
    });
    let Some((ffmpeg, source, version, formats)) = ffmpeg else { return unavailable() };
    let ffprobe = fp.into_iter().find_map(|(path, _)| {
        let version = check_output(&path, &["-version"])?;
        if !version.lines().next()?.starts_with("ffprobe version ") { return None; }
        let json = check_output(&path, &["-v", "error", "-of", "json", "-show_streams", &input])?;
        (parse_probe_json(&json).sample_rate == 8_000).then_some(path)
    });
    let Some(ffprobe) = ffprobe else { return unavailable() };
    FfmpegStatus {
        ok: true, source: source.to_owned(), version, formats,
        ffmpeg: ffmpeg.display().to_string(), ffprobe: ffprobe.display().to_string(),
    }
}

// ---- probing ---------------------------------------------------------------

/// Recursively list audio files, sorted so the dialog's order is stable.
pub fn collect_audio(root: &Path, recursive: bool) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<PathBuf> = rd.filter_map(|e| e.ok()).map(|e| e.path()).collect();
        entries.sort();
        for p in entries {
            if p.is_dir() {
                if recursive { stack.push(p); }
                continue;
            }
            let is_audio = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| AUDIO_EXTS.contains(&e.to_ascii_lowercase().as_str()))
                .unwrap_or(false);
            if is_audio { out.push(p); }
        }
    }
    out.sort();
    out
}

#[derive(Debug, Default)]
pub struct ProbeFacts {
    format: String,
    duration_sec: f64,
    sample_rate: u32,
    channels: u32,
    bit_depth: Option<u32>,
    pcm_float: bool,
    cover_stream: Option<u32>,
}

/// Read the facts FFmpeg already reports, from `ffprobe -of json`.
pub fn parse_probe_json(json: &str) -> ProbeFacts {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else {
        return ProbeFacts::default();
    };
    let mut f = ProbeFacts::default();
    if let Some(fmt) = v.get("format") {
        f.format = fmt.get("format_name").and_then(|x| x.as_str()).unwrap_or("").to_string();
        f.duration_sec = fmt
            .get("duration")
            .and_then(|x| x.as_str())
            .and_then(|x| x.parse::<f64>().ok())
            .filter(|d| d.is_finite() && *d >= 0.0)
            .unwrap_or(0.0);
    }
    let streams = v["streams"].as_array().map(Vec::as_slice).unwrap_or_default();
    f.cover_stream = streams.iter()
        .filter(|stream| stream["codec_type"] == "video" && stream["disposition"]["attached_pic"] == 1)
        .find_map(|stream| u32::try_from(stream["index"].as_u64()?).ok());
    let stream = streams.iter().find(|s| s["codec_type"] == "audio");
    if let Some(s) = stream {
        if f.format.is_empty() {
            f.format = s.get("codec_name").and_then(|c| c.as_str()).unwrap_or("").to_string();
        }
        f.sample_rate = s
            .get("sample_rate")
            .and_then(|x| x.as_str())
            .and_then(|x| x.parse::<u32>().ok())
            .unwrap_or(0);
        f.channels = s.get("channels").and_then(|x| x.as_u64()).unwrap_or(0) as u32;
        f.bit_depth = ["bits_per_raw_sample", "bits_per_sample"].iter().find_map(|field| {
            let value = s.get(*field)?;
            value.as_u64().and_then(|bits| u32::try_from(bits).ok())
                .or_else(|| value.as_str()?.parse().ok()).filter(|bits| *bits > 0)
        });
        let codec = s["codec_name"].as_str().unwrap_or("");
        let sample = s["sample_fmt"].as_str().unwrap_or("");
        f.pcm_float = codec.starts_with("pcm_f")
            || (!codec.starts_with("pcm_") && f.bit_depth.is_some() && matches!(sample, "flt" | "dbl"));
        if f.bit_depth.is_none() && codec.starts_with("pcm_") {
            f.bit_depth = match sample {
                "u8" => Some(8), "s16" => Some(16), "s32" => Some(32),
                "flt" => Some(32), "dbl" => Some(64), _ => None,
            };
        }
    }
    f
}

fn probe_one(ffprobe: &Path, path: &Path, id: &str, rel: &str) -> ProbedFile {
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let path_str = path.display().to_string();
    let mut out = ProbedFile {
        id: id.to_string(),
        path: path_str.clone(),
        relative_path: rel.to_string(),
        format: ext_of(path),
        duration_sec: 0.0,
        sample_rate: 0,
        channels: 0,
        bit_depth: None,
        pcm_float: false,
        cover_stream: None,
        size_bytes: size,
        error: None,
    };
    match run_capture(ffprobe, &[
        "-v", "error", "-print_format", "json",
        "-show_format", "-show_streams", &path_str,
    ]) {
        Ok((ok, text)) => {
            if !ok {
                out.error = Some(last_lines(&text, 3));
                return out;
            }
            let facts = parse_probe_json(&text);
            if facts.format.is_empty() && facts.duration_sec == 0.0 && facts.sample_rate == 0 {
                out.error = Some("không đọc được thông tin audio".into());
                return out;
            }
            out.format = ext_of(path);
            out.duration_sec = facts.duration_sec;
            out.sample_rate = facts.sample_rate;
            out.channels = facts.channels;
            out.bit_depth = facts.bit_depth;
            out.pcm_float = facts.pcm_float;
            out.cover_stream = facts.cover_stream;
        }
        Err(e) => out.error = Some(e.to_string()),
    }
    out
}

fn ext_of(p: &Path) -> String {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default()
}

fn last_lines(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let from = lines.len().saturating_sub(n);
    lines[from..].join("\n")
}

/// Expand the operator's added paths into probed files.
///
/// A directory contributes its audio files, with `relative_path` set so
/// "keep folder structure" can recreate it. Duplicates (same absolute path) are
/// dropped: adding the same folder twice must not transcode twice.
pub fn probe_paths(
    ffprobe: &Path, inputs: &[String], existing: &HashMap<String, ()>, recursive: bool,
) -> Vec<ProbedFile>
{
    let mut out = Vec::new();
    let mut seen: Vec<String> = existing.keys().cloned().collect();
    for input in inputs {
        let p = PathBuf::from(input);
        if p.is_dir() {
            for file in collect_audio(&p, recursive) {
                let rel = file
                    .strip_prefix(&p)
                    .map(|r| r.to_string_lossy().to_string())
                    .unwrap_or_default();
                let key = file.display().to_string();
                if seen.contains(&key) { continue; }
                seen.push(key.clone());
                out.push(probe_one(ffprobe, &file, &key, &rel));
            }
        } else if p.is_file() && !matches!(ext_of(&p).as_str(), "ogg" | "oga") {
            let key = p.display().to_string();
            if seen.contains(&key) { continue; }
            seen.push(key.clone());
            let rel = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            out.push(probe_one(ffprobe, &p, &key, &rel));
        }
    }
    out
}

// ---- destination planning --------------------------------------------------

/// Strip `.ext` and add the new one.
pub fn with_ext(file_name: &str, ext: &str) -> String {
    let stem = match file_name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.contains(' ') => s,
        _ => file_name,
    };
    format!("{stem}.{ext}")
}

/// Path of the `n`th name candidate: "Tên.wav", "Tên (1).wav", "Tên (2).wav".
pub fn numbered_name(file_name: &str, ext: &str, n: u32) -> String {
    if n == 0 {
        return with_ext(file_name, ext);
    }
    let base = match file_name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.contains(' ') => s,
        _ => file_name,
    };
    format!("{base} ({n}).{ext}")
}

struct Destination {
    path: PathBuf,
    overwrite: bool,
}

fn destination_key(path: &Path) -> String {
    // Use the physical parent while preserving the final directory entry.
    // Fold names conservatively so a case-insensitive volume never gives two
    // workers the same destination, even before either file exists.
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let canonical = parent.ancestors().find_map(|ancestor| {
        let suffix = parent.strip_prefix(ancestor).ok()?;
        let ancestor = if ancestor.as_os_str().is_empty() { Path::new(".") } else { ancestor };
        Some(ancestor.canonicalize().ok()?.join(suffix))
    }).unwrap_or_else(|| parent.to_owned());
    let path = path.file_name().map_or(canonical.clone(), |name| canonical.join(name));
    path.to_string_lossy().to_lowercase()
}

#[derive(Default)]
struct BatchInputs {
    paths: HashSet<String>,
    #[cfg(unix)]
    files: HashSet<(u64, u64)>,
}

#[cfg(unix)]
fn file_identity(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    let metadata = path.metadata().ok()?;
    Some((metadata.dev(), metadata.ino()))
}

impl BatchInputs {
    fn new(inputs: impl IntoIterator<Item = PathBuf>) -> Self {
        let mut protected = Self::default();
        for input in inputs {
            protected.paths.insert(destination_key(&input));
            if let Ok(canonical) = input.canonicalize() {
                protected.paths.insert(destination_key(&canonical));
            }
            #[cfg(unix)]
            if let Some(file) = file_identity(&input) {
                protected.files.insert(file);
            }
        }
        protected
    }

    fn contains(&self, path: &Path) -> bool {
        #[cfg(unix)]
        if file_identity(path).is_some_and(|file| self.files.contains(&file)) {
            return true;
        }
        self.paths.contains(&destination_key(path))
            || path.canonicalize().ok().is_some_and(|real| self.paths.contains(&destination_key(&real)))
    }
}

fn reserve_destination(
    run: &Run, out: &Path, source: &Path, relative: &str,
    keep_structure: bool, ext: &str, conflict: Conflict,
) -> Option<Destination> {
    let mut dir = out.to_owned();
    let relative = Path::new(relative);
    if keep_structure && relative.components().all(|part| matches!(part, std::path::Component::Normal(_))) {
        if let Some(parent) = relative.parent() { dir.push(parent); }
    }
    let file = relative.file_name().or_else(|| source.file_name())
        .map(|name| name.to_string_lossy()).unwrap_or("audio".into());
    let base = dir.join(with_ext(&file, ext));
    let force_rename = run.inputs.contains(&base);
    for n in 0..10_000 {
        let path = if n == 0 { base.clone() } else { dir.join(numbered_name(&file, ext, n)) };
        if run.inputs.contains(&path) { continue; }
        let overwrite = n == 0 && conflict == Conflict::Overwrite;
        let occupied = match path.symlink_metadata() {
            Ok(_) => true,
            Err(error) => error.kind() != std::io::ErrorKind::NotFound,
        };
        if !overwrite && occupied {
            if conflict == Conflict::Skip && !force_rename { return None; }
            continue;
        }
        let key = destination_key(&path);
        if run.destinations.lock().ok()?.insert(key) {
            return Some(Destination { path, overwrite });
        }
        if conflict == Conflict::Skip && !force_rename { return None; }
    }
    None
}

#[cfg(test)]
fn plan_destination(
    out: &Path, source: &Path, relative: &str, keep_structure: bool, ext: &str, conflict: Conflict,
) -> Option<PathBuf> {
    let run = Run::with_inputs(1, [source.to_owned()]);
    reserve_destination(&run, out, source, relative, keep_structure, ext, conflict)
        .map(|destination| destination.path)
}

// ---- FFmpeg argument mapping ----------------------------------------------

/// Codec + bit-depth arguments for one output format.
///
/// "original" is the default the operator sees. For a lossless container it keeps
/// the source's integer/float PCM representation where WAV supports it and for a lossy one it picks a high-quality default bitrate, because a
/// lossy format has no "original" to preserve.
pub fn codec_args(
    format: OutFormat, quality: &str, src_bit_depth: Option<u32>, src_float: bool, sample_rate: u32, channels: u32,
) -> Vec<String> {
    let q = quality.trim().to_ascii_lowercase();
    let original = q.is_empty() || q == "original" || q == "keep";
    let mut a: Vec<String> = Vec::new();
    match format {
        OutFormat::Wav => {
            let codec = if original {
                match (src_bit_depth.unwrap_or(if src_float { 32 } else { 16 }), src_float) {
                    (0..=32, true) => "pcm_f32le",
                    (_, true) => "pcm_f64le",
                    (0..=8, false) => "pcm_u8",
                    (9..=16, false) => "pcm_s16le",
                    (17..=24, false) => "pcm_s24le",
                    (25..=32, false) => "pcm_s32le",
                    (_, false) => "pcm_s64le",
                }
            } else if q.starts_with("24") {
                "pcm_s24le"
            } else if q.starts_with("32") || q.contains("float") {
                "pcm_f32le"
            } else {
                "pcm_s16le"
            };
            a.extend(["-c:a".into(), codec.into()]);
        }
        OutFormat::Aiff => {
            let codec = if original {
                match src_bit_depth.unwrap_or(16) {
                    0..=16 => "pcm_s16be",
                    _ => "pcm_s24be",
                }
            } else if q.starts_with("24") {
                "pcm_s24be"
            } else {
                "pcm_s16be"
            };
            a.extend(["-c:a".into(), codec.into()]);
        }
        OutFormat::Flac => {
            a.extend(["-c:a".into(), "flac".into(), "-compression_level".into(), "5".into()]);
            // FLAC carries at most 24 bits; a 32-bit float source must be reduced
            // rather than silently written as an invalid stream.
            let bits = if original { src_bit_depth.unwrap_or(24).min(24) } else {
                if q.starts_with("24") { 24 } else { 16 }
            };
            a.extend(["-sample_fmt".into(), if bits > 16 { "s32" } else { "s16" }.into()]);
        }
        OutFormat::Mp3 => {
            let br = if original { "320k".to_string() } else { preset_kbps(&q, &["128", "192", "256", "320"], "320k") };
            a.extend(["-c:a".into(), "libmp3lame".into(), "-b:a".into(), br]);
        }
        OutFormat::M4a => {
            let br = if original { "256k".to_string() } else { preset_kbps(&q, &["128", "192", "256"], "256k") };
            a.extend(["-c:a".into(), "aac".into(), "-b:a".into(), br]);
        }
        OutFormat::Opus => {
            let br = if original { "160k".to_string() } else { preset_kbps(&q, &["96", "128", "160", "192"], "160k") };
            a.extend(["-c:a".into(), "libopus".into(), "-b:a".into(), br.clone()]);
            // Opus is defined at 48 kHz; resampling is part of the format, not a
            // quality decision, so it is applied unconditionally.
            a.extend(["-ar".into(), "48000".into()]);
            let _ = br;
        }
    }
    // Sample rate and channel count are preserved, never changed: the operator
    // asked for a format, not a remix. Only Opus fixes its own rate above.
    let _ = (sample_rate, channels);
    a
}

/// Turn a preset like "192 kbps" into FFmpeg's "192k", clamped to a known list.
fn preset_kbps(q: &str, allowed: &[&str], fallback: &str) -> String {
    let digits: String = q.chars().filter(|c| c.is_ascii_digit()).collect();
    for a in allowed {
        if digits == *a { return format!("{a}k"); }
    }
    fallback.to_string()
}

/// The complete FFmpeg argument vector for one file.
///
/// `destination` is the `.part` path: FFmpeg never writes the final name directly.
#[allow(clippy::too_many_arguments)]
pub fn build_args(
    src: &Path, destination: &Path, format: OutFormat, quality: &str,
    src_bit_depth: Option<u32>, src_float: bool, sample_rate: u32, channels: u32, keep_metadata: bool,
    ffmpeg_path: &Path, cover_stream: Option<u32>,
) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-loglevel".into(), "error".into(),
        "-progress".into(), "pipe:1".into(),
        "-nostats".into(),
        "-y".into(),
        "-i".into(), src.display().to_string(),
    ];
    if let Some(cover) = cover_stream.filter(|_| format.supports_cover()) {
        a.extend(["-map".into(), "0:a:0".into(), "-map".into(), format!("0:{cover}"),
            "-c:v".into(), "png".into(), "-disposition:v:0".into(), "attached_pic".into()]);
    } else {
        a.push("-vn".into());
    }
    a.extend(codec_args(format, quality, src_bit_depth, src_float, sample_rate, channels));
    if keep_metadata {
        a.extend(["-map_metadata".into(), "0".into()]);
    } else {
        a.extend(["-map_metadata".into(), "-1".into()]);
    }
    // Explicit muxer: the destination FFmpeg sees is `.part`, so it cannot infer
    // the container from the name.
    a.extend(["-f".into(), format.muxer().into()]);
    a.push(destination.display().to_string());
    let _ = ffmpeg_path;
    a
}

// ---- progress parsing ------------------------------------------------------

/// Bytes of `-progress` output, as the numbers a progress bar needs.
///
/// FFmpeg's `out_time_ms` is actually **microseconds**, which is a long-standing
/// naming bug in its output. Both keys are read so a future fix cannot break us.
#[derive(Debug, Default, Clone, Copy)]
pub struct ProgressFacts {
    pub out_secs: f64,
    pub done: bool,
}

pub fn parse_progress_line(line: &str) -> Option<ProgressFacts> {
    let (k, v) = line.trim().split_once('=')?;
    match k.trim() {
        "out_time_us" | "out_time_ms" => {
            let us: i64 = v.trim().parse().ok()?;
            Some(ProgressFacts { out_secs: us as f64 / 1e6, done: false })
        }
        "out_time" => {
            // HH:MM:SS.microseconds
            let parts: Vec<&str> = v.trim().split(':').collect();
            if parts.len() == 3 {
                let h: f64 = parts[0].parse().ok()?;
                let m: f64 = parts[1].parse().ok()?;
                let s: f64 = parts[2].parse().ok()?;
                Some(ProgressFacts { out_secs: h * 3600.0 + m * 60.0 + s, done: false })
            } else {
                None
            }
        }
        "progress" => Some(ProgressFacts { out_secs: 0.0, done: v.trim() == "end" }),
        _ => None,
    }
}

/// Percent complete, clamped so a rounding overshoot cannot print 101%.
pub fn percent_of(out_secs: f64, duration_secs: f64) -> f64 {
    // `!is_finite` also covers NaN, which `duration_secs <= 0.0` alone does not.
    if !duration_secs.is_finite() || duration_secs <= 0.0 { return 0.0; }
    ((out_secs / duration_secs) * 100.0).clamp(0.0, 100.0)
}

// ---- the job runner --------------------------------------------------------

type ChildHandle = Arc<Mutex<std::process::Child>>;

/// Shared state of one convert run.
pub struct Run {
    id: u64,
    jobs: Vec<ProbedFile>,
    progress: Mutex<HashMap<String, ProgressEvent>>,
    pub paused: AtomicBool,
    pub cancelled: AtomicBool,
    pub total: AtomicU64,
    pub done: AtomicU64,
    inputs: BatchInputs,
    destinations: Mutex<HashSet<String>>,
    children: Mutex<HashMap<u32, ChildHandle>>,
    parts: Mutex<HashSet<PathBuf>>,
}

struct PartEntry<'a> {
    run: &'a Run,
    path: PathBuf,
}

impl Drop for PartEntry<'_> {
    fn drop(&mut self) {
        self.run.parts.lock().unwrap().remove(&self.path);
    }
}

impl Run {
    fn register_child(&self, child: ChildHandle) -> Option<u32> {
        let id = child.lock().unwrap().id();
        {
            let mut children = self.children.lock().unwrap();
            if !self.cancelled.load(Ordering::Relaxed) {
                children.insert(id, child);
                return Some(id);
            }
        }
        // The child started before cancellation but was not yet in its snapshot.
        // This worker owns reaping it. The registry is unlocked before waiting.
        let mut child = child.lock().unwrap();
        let _ = child.kill();
        let _ = child.wait();
        None
    }

    fn request_cancel(&self) {
        let children: Vec<_> = {
            let children = self.children.lock().unwrap();
            self.cancelled.store(true, Ordering::Release);
            children.values().cloned().collect()
        };
        for child in children {
            let mut child = child.lock().unwrap();
            if !matches!(child.try_wait(), Ok(Some(_))) {
                let _ = child.kill();
            }
        }
    }

    fn track_part(&self, path: &Path) -> PartEntry<'_> {
        let path = path.to_owned();
        self.parts.lock().unwrap().insert(path.clone());
        PartEntry { run: self, path }
    }

    #[cfg(test)]
    fn new(total: usize) -> Self {
        Self::with_inputs(total, [])
    }

    fn with_inputs(total: usize, inputs: impl IntoIterator<Item = PathBuf>) -> Self {
        static NEXT_RUN: AtomicU64 = AtomicU64::new(1);
        Run {
            id: NEXT_RUN.fetch_add(1, Ordering::Relaxed),
            jobs: Vec::new(),
            progress: Mutex::new(HashMap::new()),
            paused: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
            total: AtomicU64::new(total as u64),
            done: AtomicU64::new(0),
            inputs: BatchInputs::new(inputs),
            destinations: Mutex::new(HashSet::new()),
            children: Mutex::new(HashMap::new()),
            parts: Mutex::new(HashSet::new()),
        }
    }
    fn snapshot(&self, finished: Option<FinishedEvent>) -> RunSnapshot {
        let running = finished.is_none();
        RunSnapshot {
            run_id: self.id,
            running,
            paused: running && !self.cancelled.load(Ordering::Acquire)
                && self.paused.load(Ordering::Acquire),
            jobs: self.jobs.clone(),
            progress: self.progress.lock().unwrap().clone(),
            done: self.done.load(Ordering::Acquire),
            total: self.total.load(Ordering::Relaxed),
            finished,
        }
    }

}

fn create_part(destination: &Path) -> Result<tempfile::TempPath, String> {
    let directory = destination.parent().ok_or("đích convert không có thư mục")?;
    std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    tempfile::Builder::new().prefix(".sc-convert-").suffix(".part").tempfile_in(directory)
        .map(tempfile::NamedTempFile::into_temp_path).map_err(|error| error.to_string())
}

/// Give the child reduced CPU priority so a transcode cannot starve the show.
///
/// `nice` runs in the child between fork and exec, so the very first slice FFmpeg
/// executes is already at low priority. Spawning `nice` as a wrapper would leave a
/// window where the encoder runs at the app's priority.
#[cfg(unix)]
fn lower_priority(cmd: &mut Command) {
    use std::os::unix::process::CommandExt;
    unsafe {
        cmd.pre_exec(|| {
            // 10: still finishes promptly, but yields to the audio callback and
            // the UI thread. Failure is not fatal — the transcode still works.
            libc_nice(10);
            Ok(())
        });
    }
}

#[cfg(unix)]
extern "C" {
    fn nice(inc: i32) -> i32;
}

#[cfg(unix)]
unsafe fn libc_nice(inc: i32) -> i32 { unsafe { nice(inc) } }

#[cfg(windows)]
fn lower_priority(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
    cmd.creation_flags(BELOW_NORMAL_PRIORITY_CLASS);
}

fn publish_part(run: &Run, part: tempfile::TempPath, destination: &Destination) -> Result<(), String> {
    let path = &destination.path;
    std::fs::OpenOptions::new().write(true).open(&part).and_then(|file| file.sync_all())
        .map_err(|error| format!("không ghi được {}: {error}", path.display()))?;
    if run.inputs.contains(path) {
        return Err(format!("đích trùng file nguồn của batch: {}", path.display()));
    }
    if run.cancelled.load(Ordering::Acquire) { return Err("cancelled".into()); }
    let result = if destination.overwrite { part.persist(path) } else { part.persist_noclobber(path) };
    result.map_err(|error| format!("không đổi tên được {}: {}", path.display(), error.error))
}

/// Transcode one file, reporting progress to `on_progress`.
///
/// Returns Ok(()) only after the temp file was renamed into place. Every failure
/// path removes the temp file, so a cancelled run leaves no `.part` behind.
#[allow(clippy::too_many_arguments)]
fn run_one(
    run: &Arc<Run>,
    ffmpeg: &Path,
    destination: &Destination,
    args: &[String],
    duration_secs: f64,
    mut on_progress: impl FnMut(f64),
) -> Result<(), String> {
    let part = create_part(&destination.path)?;
    let mut args = args.to_vec();
    let output = args.last_mut().ok_or("thiếu tham số đích FFmpeg")?;
    *output = part.display().to_string();
    let _entry = run.track_part(&part);

    let mut cmd = Command::new(ffmpeg);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    lower_priority(&mut cmd);
    if run.cancelled.load(Ordering::Acquire) { return Err("cancelled".into()); }
    let mut child = cmd.spawn().map_err(|e| format!("không chạy được FFmpeg: {e}"))?;
    let mut stderr = child.stderr.take();
    let stdout = child.stdout.take();
    let child = Arc::new(Mutex::new(child));
    let id = run.register_child(child.clone()).ok_or("cancelled")?;

    // stderr is drained on its own thread: a full pipe would block FFmpeg, and the
    // tail of it is what the operator needs when a file fails.
    let err_tail = Arc::new(Mutex::new(String::new()));
    let tail_out = err_tail.clone();
    let err_thread = std::thread::spawn(move || {
        if let Some(mut e) = stderr.take() {
            let mut buf = String::new();
            let _ = e.read_to_string(&mut buf);
            *tail_out.lock().unwrap() = buf;
        }
    });

    if let Some(out) = stdout {
        let reader = BufReader::new(out);
        for line in reader.lines().map_while(Result::ok) {
            if run.cancelled.load(Ordering::Relaxed) { break; }
            if let Some(f) = parse_progress_line(&line) {
                if f.done { break; }
                on_progress(percent_of(f.out_secs, duration_secs));
            }
        }
    }
    let status = loop {
        let waited = child.lock().unwrap().try_wait();
        match waited {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(10)),
            Err(error) => break Err(error.to_string()),
        }
    };
    if status.is_err() {
        let mut child = child.lock().unwrap();
        let _ = child.kill();
        let _ = child.wait();
    }
    let _ = err_thread.join();
    run.children.lock().unwrap().remove(&id);
    let status = status?;

    if run.cancelled.load(Ordering::Relaxed) {
        return Err("cancelled".into());
    }
    if !status.success() {
        let tail = err_tail.lock().unwrap().clone();
        let msg = last_lines(&tail, 4);
        return Err(if msg.trim().is_empty() { "FFmpeg lỗi".to_string() } else { msg });
    }
    publish_part(run, part, destination)
}

/// Check that `dir` can be written to, before starting a run that would fail on
/// the first file. The message names the directory: "permission denied" alone does
/// not tell the operator which field to fix.
pub fn check_writable(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("không tạo được thư mục {}: {e}", dir.display()))?;
    tempfile::Builder::new().prefix(".sc-convert-write-test-").tempfile_in(dir)
        .and_then(|probe| probe.close())
        .map_err(|e| format!("không ghi được vào {}: {e}", dir.display()))
}

// ---- Tauri commands --------------------------------------------------------

/// One filesystem entry the dialog keeps between calls. Only the facts the UI
/// renders live here; the path is the identity.
#[derive(Clone, Default)]
pub struct Store {
    pub files: Vec<ProbedFile>,
    pub run: Option<Arc<Run>>,
    finished: Option<RunSnapshot>,
}

impl Store {
    fn attach_run(&mut self, run: Arc<Run>) -> Result<(), String> {
        if self.run.is_some() { return Err("đang convert".into()); }
        begin_run_tally();
        self.finished = None;
        self.run = Some(run);
        Ok(())
    }

    fn finish_run(&mut self, run: &Arc<Run>, snapshot: RunSnapshot) {
        if self.run.as_ref().is_some_and(|current| Arc::ptr_eq(current, run)) {
            self.finished = Some(snapshot);
            self.run = None;
        }
    }

    fn detach_run(&mut self, run: &Arc<Run>) {
        if self.run.as_ref().is_some_and(|current| Arc::ptr_eq(current, run)) {
            self.run = None;
        }
    }
}

/// Dialog state, shared with the background workers.
///
/// Cloning is cheap on purpose: a `tauri::State` cannot be moved into a blocking
/// task, so the command clones the handle instead of restructuring the call.
#[derive(Default, Clone)]
pub struct ConvertState(pub Arc<Mutex<Store>>);

/// Target triple the app was built for.
///
/// `build.rs` writes the cargo `TARGET` into the binary, because the sidecar's
/// name embeds it. When that is missing (a plain `rustc` build), fall back to the
/// architecture/OS pair, which matches macOS triples well enough to find a
/// locally placed sidecar.
fn triple() -> String {
    option_env!("SC_TARGET_TRIPLE")
        .map(|s| s.to_string())
        .unwrap_or_else(|| match (std::env::consts::ARCH, std::env::consts::OS) {
            ("aarch64", "macos") => "aarch64-apple-darwin".to_string(),
            ("x86_64", "macos") => "x86_64-apple-darwin".to_string(),
            (a, o) => format!("{a}-{o}"),
        })
}

pub fn status_cmd() -> FfmpegStatus {
    status(&triple())
}

pub fn probe_cmd(
    st: &ConvertState, paths: Vec<String>, recursive: bool,
) -> Result<Vec<ProbedFile>, String> {
    let s = status_cmd();
    if !s.ok {
        return Err("không tìm thấy FFmpeg".into());
    }
    let existing: HashMap<String, ()> = {
        let g = st.0.lock().unwrap();
        g.files.iter().map(|f| (f.id.clone(), ())).collect()
    };
    let added = probe_paths(Path::new(&s.ffprobe), &paths, &existing, recursive);
    let mut g = st.0.lock().unwrap();
    g.files.extend(added.clone());
    Ok(added)
}

pub fn files_cmd(st: &ConvertState) -> Vec<ProbedFile> {
    st.0.lock().unwrap().files.clone()
}

pub fn snapshot_cmd(st: &ConvertState) -> Option<RunSnapshot> {
    let store = st.0.lock().unwrap();
    if let Some(run) = &store.run { Some(run.snapshot(None)) }
    else { store.finished.clone() }
}

pub fn clear_cmd(st: &ConvertState, ids: Vec<String>) {
    let mut g = st.0.lock().unwrap();
    if ids.is_empty() {
        g.files.clear();
        g.finished = None;
    } else {
        g.files.retain(|f| !ids.iter().any(|i| i == &f.id));
    }
}

pub fn pause_cmd(st: &ConvertState) {
    if let Some(run) = st.0.lock().unwrap().run.clone() {
        run.paused.store(true, Ordering::Relaxed);
    }
}

pub fn resume_cmd(st: &ConvertState) {
    if let Some(run) = st.0.lock().unwrap().run.clone() {
        run.paused.store(false, Ordering::Relaxed);
    }
}

pub fn cancel_cmd(st: &ConvertState) {
    let run = { st.0.lock().unwrap().run.clone() };
    if let Some(run) = run { run.request_cancel(); }
}

/// Kill every FFmpeg child and delete the temp files of an in-flight run.
///
/// Called from the Tauri run loop when the app really exits. Without it, quitting
/// mid-convert left the encoder processes parentless and the half-written
/// `.part` files on disk, because the threads that normally clean up die with
/// the process.
pub fn shutdown(st: &ConvertState) {
    let run = {
        let g = st.0.lock().unwrap();
        g.run.clone()
    };
    let Some(run) = run else { return };
    run.request_cancel();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(1);
    while run.done.load(Ordering::Acquire) < run.total.load(Ordering::Relaxed)
        && std::time::Instant::now() < deadline
    {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    // A forced application exit can stop the workers before their destructors.
    // Sweep only paths those jobs registered after exclusive creation.
    let parts: Vec<_> = run.parts.lock().unwrap().iter().cloned().collect();
    for part in parts { let _ = std::fs::remove_file(part); }
    if let Ok(mut store) = st.0.lock() {
        store.detach_run(&run);
    }
}

/// Start a run. Returns immediately: the work happens on background threads, and
/// the UI follows it through `convert://progress` events.
#[allow(clippy::too_many_arguments)]
pub fn start_cmd(
    app: AppHandle,
    st: &ConvertState,
    options: ConvertOptions,
    ids: Vec<String>,
) -> Result<usize, String> {
    let s = status_cmd();
    if !s.ok {
        return Err("không tìm thấy FFmpeg".into());
    }
    if !s.formats.iter().any(|f| f == options.format.ext()) {
        return Err(format!(
            "FFmpeg này không có encoder cho {}", options.format.ext().to_uppercase()));
    }
    let out_dir = PathBuf::from(&options.out_dir);
    if options.out_dir.trim().is_empty() {
        return Err("chưa chọn thư mục lưu".into());
    }
    check_writable(&out_dir)?;

    let jobs: Vec<ProbedFile> = {
        let g = st.0.lock().unwrap();
        g.files.iter().filter(|f| ids.iter().any(|i| i == &f.id)).cloned().collect()
    };
    if jobs.is_empty() {
        return Err("chưa chọn file nào".into());
    }

    let total = jobs.len();
    let mut run = Run::with_inputs(total, jobs.iter().map(|job| PathBuf::from(&job.path)));
    run.jobs = jobs.clone();
    let run = Arc::new(run);
    {
        let mut g = st.0.lock().unwrap();
        g.attach_run(run.clone())?;
    }

    let ffmpeg = PathBuf::from(&s.ffmpeg);
    let app2 = app.clone();
    let out = out_dir.clone();
    // The queue is served by a small pool; a paused run simply stops handing out
    // work, so files already encoding finish normally.
    let queue = Arc::new(Mutex::new(jobs));
    let workers = MAX_PARALLEL.min(total);
    for _ in 0..workers {
        let q = queue.clone();
        let run = run.clone();
        let app = app2.clone();
        let opts = options.clone();
        let out = out.clone();
        let ffmpeg = ffmpeg.clone();
        std::thread::spawn(move || loop {
            if run.cancelled.load(Ordering::Relaxed) {
                // Count every queued job that will never start. Without this the
                // completion watcher waits for a `done` that nobody will produce,
                // and the dialog stays "running" forever after a cancel.
                loop {
                    let job = { q.lock().unwrap().pop() };
                    let Some(job) = job else { break };
                    emit(&app, &job.id, FileStatus::Cancelled, 0.0, &run, None);
                    bump(3);
                    run.done.fetch_add(1, Ordering::Release);
                }
                break;
            }
            if run.paused.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(120));
                continue;
            }
            let job = { q.lock().unwrap().pop() };
            let Some(job) = job else { break };
            process_one(&app, &run, &ffmpeg, &opts, &out, job);
        });
    }

    // Completion watcher: emits `convert://finished` once every worker is idle.
    let app3 = app.clone();
    let run3 = run.clone();
    let out3 = options.out_dir.clone();
    let reveal = options.reveal_when_done;
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_millis(150));
            let busy = !run3.children.lock().unwrap().is_empty();
            let finished = run3.done.load(Ordering::Relaxed) as usize >= run3.total.load(Ordering::Relaxed) as usize;
            if busy || !finished { continue; }
            let summary = last_summary(&app3);
            let event = FinishedEvent {
                run_id: run3.id,
                done: summary.0,
                error: summary.1,
                skipped: summary.2,
                cancelled: summary.3,
                out_dir: out3.clone(),
            };
            if let Some(state) = app3.try_state::<ConvertState>() {
                let snapshot = run3.snapshot(Some(event.clone()));
                state.0.lock().unwrap().finish_run(&run3, snapshot);
            }
            let _ = app3.emit("convert://finished", event);
            if reveal && !out3.is_empty() {
                reveal_dir(&out3);
            }
            break;
        }
    });

    Ok(total)
}

/// Per-run tallies, kept in a module-level cell keyed by nothing: one run at a
/// time is asserted by `start_cmd`.
static TALLY: Mutex<(usize, usize, usize, usize)> = Mutex::new((0, 0, 0, 0));

fn bump(idx: usize) {
    let mut t = TALLY.lock().unwrap();
    match idx {
        0 => t.0 += 1,
        1 => t.1 += 1,
        2 => t.2 += 1,
        _ => t.3 += 1,
    }
}

fn reset_tally() {
    let mut t = TALLY.lock().unwrap();
    *t = (0, 0, 0, 0);
}

fn last_summary(_app: &AppHandle) -> (usize, usize, usize, usize) {
    *TALLY.lock().unwrap()
}

fn emit(app: &AppHandle, file_id: &str, status: FileStatus, percent: f64,
        run: &Run, message: Option<String>) {
    let event = ProgressEvent {
        run_id: run.id,
        file_id: file_id.to_string(),
        status: status.as_str(),
        percent,
        overall_done: run.done.load(Ordering::Relaxed) as usize,
        overall_total: run.total.load(Ordering::Relaxed) as usize,
        message,
    };
    run.progress.lock().unwrap().insert(file_id.to_owned(), event.clone());
    let _ = app.emit("convert://progress", event);
}

fn process_one(
    app: &AppHandle, run: &Arc<Run>, ffmpeg: &Path, opts: &ConvertOptions,
    out_dir: &Path, job: ProbedFile,
) {
    if run.cancelled.load(Ordering::Relaxed) {
        emit(app, &job.id, FileStatus::Cancelled, 0.0, run, None);
        bump(3);
        run.done.fetch_add(1, Ordering::Release);
        return;
    }
    if let Some(err) = &job.error {
        emit(app, &job.id, FileStatus::Error, 0.0, run, Some(err.clone()));
        bump(1);
        run.done.fetch_add(1, Ordering::Release);
        return;
    }
    let src = PathBuf::from(&job.path);
    let plan = reserve_destination(
        run, out_dir, &src, &job.relative_path, opts.keep_structure,
        opts.format.ext(), opts.on_conflict);
    let Some(destination) = plan else {
        emit(app, &job.id, FileStatus::Skipped, 0.0, run, Some("đã tồn tại".into()));
        bump(2);
        run.done.fetch_add(1, Ordering::Release);
        return;
    };
    let dest = &destination.path;
    if let Some(parent) = dest.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            emit(app, &job.id, FileStatus::Error, 0.0, run, Some(e.to_string()));
            bump(1);
            run.done.fetch_add(1, Ordering::Release);
            return;
        }
    }
    let mut args = build_args(
        &src, dest, opts.format, &opts.quality, job.bit_depth, job.pcm_float,
        job.sample_rate, job.channels, opts.keep_metadata, ffmpeg,
        if opts.keep_cover { job.cover_stream } else { None });
    let mut filters=Vec::new();
    if opts.trim {filters.push("silenceremove=start_periods=1:start_threshold=-55dB:start_duration=0.02,areverse,silenceremove=start_periods=1:start_threshold=-55dB:start_duration=0.02,areverse");}
    if opts.lufs {filters.push("loudnorm=I=-16:TP=-1.5:LRA=11");}
    if !filters.is_empty(){args.splice(args.len()-3..args.len()-3, ["-af".into(),filters.join(",")]);}
    if matches!(opts.hz,44100|48000|96000) && opts.format!=OutFormat::Opus {
        args.splice(args.len()-3..args.len()-3, ["-ar".into(),opts.hz.to_string()]);
    }
    emit(app, &job.id, FileStatus::Running, 0.0, run, None);
    // Throttle progress events to ~8/s per file. A 500-file run must not flood the
    // webview, and the dialog only shows whole percents anyway.
    let mut last_emit = std::time::Instant::now() - std::time::Duration::from_secs(1);
    let mut last_pct = -1.0f64;
    let app2 = app.clone();
    let id2 = job.id.clone();
    let run2 = run.clone();
    let result = run_one(run, ffmpeg, &destination, &args, job.duration_sec, |pct| {
        let now = std::time::Instant::now();
        if (pct - last_pct).abs() >= 1.0 || now.duration_since(last_emit).as_millis() >= 125 {
            last_pct = pct;
            last_emit = now;
            emit(&app2, &id2, FileStatus::Running, pct, &run2, None);
        }
    });
    match result {
        Ok(()) => {
            emit(app, &job.id, FileStatus::Done, 100.0, run, Some(dest.to_string_lossy().into_owned()));
            bump(0);
        }
        Err(e) if e == "cancelled" => {
            emit(app, &job.id, FileStatus::Cancelled, 0.0, run, None);
            bump(3);
        }
        Err(e) => {
            emit(app, &job.id, FileStatus::Error, 0.0, run, Some(e));
            bump(1);
        }
    }
    run.done.fetch_add(1, Ordering::Release);
}

/// Reset the tallies at the start of a run.
pub fn begin_run_tally() { reset_tally(); }

/// Reveal a directory in the OS file manager.
pub fn reveal_dir(dir: &str) {
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(dir).status();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("explorer").arg(dir).status();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = Command::new("xdg-open").arg(dir).status();
    }
}

// ---- tests -----------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sidecar_names_carry_the_target_triple() {
        assert_eq!(sidecar_name("ffmpeg", "aarch64-apple-darwin", false),
                   "ffmpeg-aarch64-apple-darwin");
        assert_eq!(sidecar_name("ffprobe", "x86_64-pc-windows-msvc", true),
                   "ffprobe-x86_64-pc-windows-msvc.exe");
    }

    #[test]
    fn audio_collection_is_extension_filtered_and_recursive() {
        let root = std::env::temp_dir().join(format!("sc-conv-{}", std::process::id()));
        let sub = root.join("nested");
        std::fs::create_dir_all(&sub).unwrap();
        for (dir, name) in [(&root, "a.mp3"), (&root, "b.WAV"), (&sub, "c.flac"),
                            (&sub, "skip.txt"), (&root, "d.opus")] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let all = collect_audio(&root, true);
        let names: Vec<String> = all.iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
        assert!(names.contains(&"a.mp3".to_string()));
        assert!(names.contains(&"b.WAV".to_string()), "the match must ignore case");
        assert!(names.contains(&"c.flac".to_string()));
        assert!(names.contains(&"d.opus".to_string()));
        assert!(!names.contains(&"skip.txt".to_string()));
        let flat = collect_audio(&root, false);
        assert_eq!(flat.len(), 3, "only this level");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_rename_candidate_appends_a_counter_before_the_extension() {
        assert_eq!(numbered_name("Tên bài.wav", "flac", 0), "Tên bài.flac");
        assert_eq!(numbered_name("Tên bài.wav", "flac", 2), "Tên bài (2).flac");
        assert_eq!(with_ext("no-extension", "wav"), "no-extension.wav");
    }

    #[test]
    fn keep_structure_recreates_the_folder_tree() {
        let fixture = tempfile::tempdir().unwrap();
        let out = fixture.path().join("out");
        let src = fixture.path().join("in/album/track.mp3");
        let p = plan_destination(&out, &src, "album/track.mp3", true, "wav", Conflict::Rename)
            .unwrap();
        assert_eq!(p, out.join("album/track.wav"));
        let flat = plan_destination(&out, &src, "album/track.mp3", false, "wav", Conflict::Rename)
            .unwrap();
        assert_eq!(flat, out.join("track.wav"));
    }

    #[test]
    fn a_destination_equal_to_the_source_is_never_returned() {
        let root = std::env::temp_dir().join(format!("sc-conv-same-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let src = root.join("song.wav");
        std::fs::write(&src, b"audio").unwrap();

        // WAV -> WAV into the same folder with "overwrite" is the dangerous case:
        // truncating the input would destroy the music.
        let p = plan_destination(&root, &src, "song.wav", false, "wav", Conflict::Overwrite)
            .expect("must pick another name");
        assert_ne!(p, src);
        assert_eq!(p.file_name().unwrap().to_string_lossy(), "song (1).wav");
        assert!(src.exists(), "the source file must still be there");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn skip_policy_reports_already_done_file() {
        let root = std::env::temp_dir().join(format!("sc-conv-skip-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let src = root.join("other.mp3");
        std::fs::write(&src, b"audio").unwrap();
        std::fs::write(root.join("track.wav"), b"existing").unwrap();

        let p = plan_destination(&root, &src, "track.mp3", false, "wav", Conflict::Skip);
        assert!(p.is_none(), "skip must not schedule the file");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn overwrite_policy_keeps_the_existing_name() {
        let root = std::env::temp_dir().join(format!("sc-conv-ow-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let src = root.join("in.mp3");
        std::fs::write(&src, b"audio").unwrap();
        let target = root.join("out.wav");
        std::fs::write(&target, b"old").unwrap();

        let p = plan_destination(&root, &src, "out.mp3", false, "wav", Conflict::Overwrite)
            .unwrap();
        assert_eq!(p, target);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn progress_reads_microseconds_and_reports_percent() {
        // `out_time_ms` is microseconds — 12 500 000 us is 12.5 s.
        let f = parse_progress_line("out_time_ms=12500000").unwrap();
        assert!((f.out_secs - 12.5).abs() < 1e-9);
        let f = parse_progress_line("out_time_us=2000000").unwrap();
        assert!((f.out_secs - 2.0).abs() < 1e-9);
        assert!(parse_progress_line("progress=end").unwrap().done);
        assert!(parse_progress_line("frame=12").is_none());
        assert_eq!(percent_of(5.0, 10.0), 50.0);
        assert_eq!(percent_of(20.0, 10.0), 100.0, "an overshoot is clamped");
        assert_eq!(percent_of(5.0, 0.0), 0.0, "unknown duration is not a divide by zero");
    }

    #[test]
    #[ignore = "requires FFmpeg and FFprobe with MP3, FLAC and AAC encoders"]
    fn b25_convert_preserves_synthetic_cover_and_tags_in_supported_containers() {
        let tools = status_cmd();
        assert!(tools.ok, "{tools:?}");
        let ffmpeg = Path::new(&tools.ffmpeg);
        let ffprobe = Path::new(&tools.ffprobe);
        let root = tempfile::tempdir().unwrap();
        let image = root.path().join("cover.png");
        image::RgbImage::from_pixel(24, 24, image::Rgb([128, 16, 32])).save(&image).unwrap();
        let source = root.path().join("source.flac");
        let source_text = source.to_str().unwrap();
        let create = run_capture(ffmpeg, &[
            "-nostdin", "-v", "error", "-f", "lavfi", "-i", "sine=duration=0.2",
            "-i", image.to_str().unwrap(), "-map", "0:a:0", "-map", "1:v:0",
            "-c:a", "flac", "-c:v", "png", "-disposition:v", "attached_pic",
            "-metadata", "title=Wave 6 fixture", source_text,
        ]).unwrap();
        assert!(create.0, "{}", create.1);

        let source_probe = probe_one(ffprobe, &source, "source", "source.flac");
        assert_eq!(source_probe.cover_stream, Some(1));
        for (format, keep_cover) in [
            (OutFormat::Mp3, true), (OutFormat::Flac, true), (OutFormat::M4a, true),
            (OutFormat::Wav, true), (OutFormat::Mp3, false),
        ] {
            let path = root.path().join(format!("test.{}", format.ext()));
            let args = build_args(&source, &path, format, "original", Some(16), false, 44100, 1, true, ffmpeg,
                source_probe.cover_stream.filter(|_| keep_cover));
            let result = run_capture(ffmpeg, &args.iter().map(String::as_str).collect::<Vec<_>>()).unwrap();
            assert!(result.0, "{}: {}", format.ext(), result.1);
            let (ok, json) = run_capture(ffprobe, &[
                "-v", "error", "-of", "json", "-show_streams", "-show_format", path.to_str().unwrap(),
            ]).unwrap();
            assert!(ok, "{json}");
            let data: serde_json::Value = serde_json::from_str(&json).unwrap();
            let streams = data["streams"].as_array().unwrap();
            assert_eq!(streams.iter().filter(|s| s["disposition"]["attached_pic"] == 1).count(),
                usize::from(format.supports_cover() && keep_cover), "{}", format.ext());
            assert!(data["format"]["tags"].as_object().is_some_and(|tags| tags.iter().any(
                |(key, value)| key.eq_ignore_ascii_case("title") && value == "Wave 6 fixture"
            )), "{}: {json}", format.ext());
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires FFmpeg installed in a standard macOS location"]
    fn b20_finds_installed_ffmpeg_with_finder_path() {
        assert_eq!(std::env::var("PATH").as_deref(), Ok("/usr/bin:/bin"));
        let found = status_cmd();
        assert!(found.ok, "{found:?}");
        assert!(found.formats.contains(&"wav".into()));
        eprintln!("Minimal PATH discovered {} + {}", found.ffmpeg, found.ffprobe);
    }

    #[cfg(unix)]
    #[test]
    fn b20_broken_binaries_cannot_mask_a_working_pair() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let executable = |name: &str, body: &str| {
            let path = root.path().join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
            path
        };
        let broken = executable("broken", "echo 'fake version on failure'; exit 1");
        let broken_probe = executable("broken-probe", "if [ \"$1\" = '-version' ]; then echo 'ffprobe version fixture'; exit 0; fi; exit 1");
        let ffmpeg = executable("good-ffmpeg", "case \"$*\" in *-version*) echo 'ffmpeg version fixture';; *-encoders*) echo ' A....D pcm_s16le';; esac");
        let ffprobe = executable("good-ffprobe", r#"if [ "$1" = '-version' ]; then echo 'ffprobe version fixture'; else echo '{"streams":[{"codec_type":"audio","sample_rate":"8000","channels":1}]}'; fi"#);
        let result = status_with_candidates(
            [(broken.clone(), "sidecar"), (ffmpeg.clone(), "system")],
            [(broken, "sidecar"), (broken_probe, "sidecar"), (ffprobe.clone(), "system")],
        );
        assert!(result.ok);
        assert_eq!(result.ffmpeg, ffmpeg.display().to_string());
        assert_eq!(result.ffprobe, ffprobe.display().to_string());
        assert_eq!(result.formats, ["wav"]);
    }

    #[test]
    fn b18_ogg_is_excluded_even_when_a_file_is_passed_directly() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("clip.ogg");
        std::fs::write(&file, []).unwrap();
        let inputs = [file.display().to_string(), root.path().display().to_string()];
        assert!(probe_paths(Path::new("unused"), &inputs, &HashMap::new(), true).is_empty());
    }

    #[test]
    fn b18_original_wav_keeps_integer_and_float_pcm() {
        use serde_json::json;
        for (depth, raw, sample, source_codec, output_codec) in [
            (json!(16), json!(null), "s16", "pcm_s16le", "pcm_s16le"),
            (json!("24"), json!("0"), "s32", "pcm_s24le", "pcm_s24le"),
            (json!(32), json!("32"), "s32", "pcm_s32le", "pcm_s32le"),
            (json!(32), json!(null), "flt", "pcm_f32le", "pcm_f32le"),
        ] {
            let expected_depth = if source_codec == "pcm_s24le" { 24 } else if source_codec == "pcm_s16le" { 16 } else { 32 };
            let probe = json!({"format":{"format_name":"wav"},"streams":[{
                "codec_type":"audio","codec_name":source_codec,"sample_fmt":sample,
                "bits_per_sample":depth,"bits_per_raw_sample":raw
            }]});
            let facts = parse_probe_json(&probe.to_string());
            assert_eq!(facts.bit_depth, Some(expected_depth));
            assert_eq!(codec_args(OutFormat::Wav, "original", facts.bit_depth, facts.pcm_float, 48000, 2)[1], output_codec);
        }
    }

    #[test]
    fn wav_bit_depth_follows_the_source_when_keeping_original() {
        let a = codec_args(OutFormat::Wav, "original", Some(24), false, 48000, 2);
        assert!(a.contains(&"pcm_s24le".to_string()));
        let a = codec_args(OutFormat::Wav, "original", Some(16), false, 44100, 2);
        assert!(a.contains(&"pcm_s16le".to_string()));
        let a = codec_args(OutFormat::Wav, "original", Some(32), true, 96000, 2);
        assert!(a.contains(&"pcm_f32le".to_string()));
        let a = codec_args(OutFormat::Wav, "16", Some(24), false, 48000, 2);
        assert!(a.contains(&"pcm_s16le".to_string()));
    }

    #[test]
    fn aiff_uses_big_endian_pcm() {
        assert!(codec_args(OutFormat::Aiff, "original", Some(16), false, 48000, 2)
                .contains(&"pcm_s16be".to_string()));
        assert!(codec_args(OutFormat::Aiff, "original", Some(24), false, 48000, 2)
                .contains(&"pcm_s24be".to_string()));
    }

    #[test]
    fn flac_keeps_compression_and_caps_the_depth_at_24() {
        let a = codec_args(OutFormat::Flac, "original", Some(32), false, 96000, 2);
        assert!(a.contains(&"flac".to_string()));
        assert!(a.contains(&"5".to_string()));
        assert!(a.contains(&"s32".to_string()), "24-bit uses s32 in FFmpeg");
    }

    #[test]
    fn lossy_defaults_are_high_quality_and_presets_are_honoured() {
        let mp3 = codec_args(OutFormat::Mp3, "original", None, false, 44100, 2);
        assert!(mp3.contains(&"libmp3lame".to_string()));
        assert!(mp3.contains(&"320k".to_string()), "original means 320k for MP3");
        let mp3 = codec_args(OutFormat::Mp3, "192", None, false, 44100, 2);
        assert!(mp3.contains(&"192k".to_string()));

        let m4a = codec_args(OutFormat::M4a, "original", None, false, 44100, 2);
        assert!(m4a.contains(&"256k".to_string()));

        let opus = codec_args(OutFormat::Opus, "original", None, false, 44100, 2);
        assert!(opus.contains(&"160k".to_string()));
        assert!(opus.contains(&"48000".to_string()), "Opus output is 48 kHz");
    }

    #[test]
    fn metadata_flags_follow_the_checkbox() {
        let args = build_args(Path::new("/in/a.mp3"), Path::new("/out/a.wav"),
                              OutFormat::Wav, "original", None, false, 44100, 2, true,
                              Path::new("/ffmpeg"), None);
        let i = args.iter().position(|a| a == "-map_metadata").unwrap();
        assert_eq!(args[i + 1], "0");
        let args = build_args(Path::new("/in/a.mp3"), Path::new("/out/a.wav"),
                              OutFormat::Wav, "original", None, false, 44100, 2, false,
                              Path::new("/ffmpeg"), None);
        let i = args.iter().position(|a| a == "-map_metadata").unwrap();
        assert_eq!(args[i + 1], "-1");
    }

    #[test]
    fn ffmpeg_args_are_an_argument_vector_with_nostdin_and_progress() {
        let args = build_args(Path::new("/in/-dash name.mp3"), Path::new("/out/a.wav"),
                              OutFormat::Wav, "original", None, false, 44100, 2, false,
                              Path::new("/ffmpeg"), None);
        assert!(args.contains(&"-nostdin".to_string()));
        assert!(args.iter().any(|a| a == "-progress"));
        assert!(args.contains(&"pipe:1".to_string()));
        // The path with a leading dash is the VALUE of -i, never a flag.
        let i = args.iter().position(|a| a == "-i").unwrap();
        assert_eq!(args[i + 1], "/in/-dash name.mp3");
        // The temp file ends in `.part`, so the muxer must be explicit or FFmpeg
        // cannot pick an output format.
        let f = args.iter().position(|a| a == "-f").unwrap();
        assert_eq!(args[f + 1], "wav");
        assert_eq!(args.last().unwrap(), "/out/a.wav");
        // No argument may contain a shell metacharacter sequence we build.
        assert!(args.iter().all(|a| !a.contains(';') && !a.contains("&&")));
    }

    #[test]
    fn every_format_names_its_muxer_because_the_temp_file_has_no_extension() {
        assert_eq!(OutFormat::Wav.muxer(), "wav");
        assert_eq!(OutFormat::Aiff.muxer(), "aiff");
        assert_eq!(OutFormat::Flac.muxer(), "flac");
        assert_eq!(OutFormat::Mp3.muxer(), "mp3");
        assert_eq!(OutFormat::M4a.muxer(), "ipod");
        assert!(serde_json::from_str::<OutFormat>(r#""ogg""#).is_err());
        assert_eq!(OutFormat::Opus.muxer(), "opus");
    }

    #[test]
    fn a_vietnamese_path_survives_planning_unchanged() {
        let fixture = tempfile::tempdir().unwrap();
        let out = fixture.path().join("out");
        let src = fixture.path().join("in/Ngày Rời Chuyến Bay.mp3");
        let p = plan_destination(&out, &src, "Ngày Rời Chuyến Bay.mp3", true, "flac",
                                 Conflict::Rename).unwrap();
        assert_eq!(p, out.join("Ngày Rời Chuyến Bay.flac"));
    }

    #[test]
    fn encoder_detection_ignores_flag_only_lines() {
        let listing = "\
Encoders:
 V..... = Video
 A....D = Audio (D = experimental)
 ------
 A....D libmp3lame           libmp3lame MP3
 A....D flac                 FLAC
 A....D pcm_s16le            PCM signed 16-bit little-endian
";
        let got = parse_encoders(listing);
        assert!(got.contains(&"mp3".to_string()));
        assert!(got.contains(&"flac".to_string()));
        assert!(got.contains(&"wav".to_string()));
        assert!(!got.contains(&"opus".to_string()), "libopus is absent from this build");
    }

    #[test]
    fn probe_json_reads_format_stream_and_bit_depth() {
        let json = r#"{
          "streams": [{"codec_type":"audio","codec_name":"flac","sample_rate":"44100",
                       "channels":2,"bits_per_raw_sample":"24"}],
          "format": {"format_name":"flac","duration":"12.5"}
        }"#;
        let f = parse_probe_json(json);
        assert_eq!(f.format, "flac");
        assert_eq!(f.duration_sec, 12.5);
        assert_eq!(f.sample_rate, 44100);
        assert_eq!(f.channels, 2);
        assert_eq!(f.bit_depth, Some(24));
    }

    #[test]
    fn probe_json_with_no_audio_stream_is_reported_as_empty() {
        let f = parse_probe_json(r#"{"streams":[{"codec_type":"video"}]}"#);
        assert_eq!(f.sample_rate, 0);
        assert_eq!(f.channels, 0);
    }

    #[test]
    fn b19_run_registration_is_atomic() {
        let store = Mutex::new(Store::default());
        let gate = std::sync::Barrier::new(2);
        let count = std::thread::scope(|scope| {
            let contender = || {
                let run = Arc::new(Run::new(1));
                gate.wait();
                store.lock().unwrap().attach_run(run).is_ok()
            };
            let first = scope.spawn(contender);
            let second = contender();
            usize::from(first.join().unwrap()) + usize::from(second)
        });
        assert_eq!(count, 1);
    }

    #[cfg(unix)]
    #[test]
    fn b19_cancel_reaps_a_child_spawned_before_registration() {
        let fixture = tempfile::tempdir().unwrap();
        let run = Run::new(1);
        let gate = std::sync::Barrier::new(2);
        let result = std::thread::scope(|scope| {
            let worker = scope.spawn(|| {
                let child = Command::new("/bin/sleep").arg("30").current_dir(fixture.path())
                    .spawn().unwrap();
                let child = Arc::new(Mutex::new(child));
                gate.wait();
                gate.wait();
                let registered = run.register_child(child.clone()).is_some();
                let mut child = child.lock().unwrap();
                let alive = child.try_wait().unwrap().is_none();
                if alive {
                    let _ = child.kill();
                    let _ = child.wait();
                }
                (registered, alive)
            });
            gate.wait();
            run.request_cancel();
            gate.wait();
            worker.join().unwrap()
        });
        assert_eq!(result, (false, false));
        assert!(run.children.lock().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn b19_failed_publish_releases_its_child_and_part() {
        use std::os::unix::fs::PermissionsExt;
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        let ffmpeg = root.join("fake-ffmpeg");
        std::fs::write(&ffmpeg, b"#!/bin/sh\nfor output do :; done\nprintf converted > \"$output\"\n").unwrap();
        std::fs::set_permissions(&ffmpeg, std::fs::Permissions::from_mode(0o700)).unwrap();
        let src = root.join("track.mp3");
        let dest = root.join("track.wav");
        std::fs::write(&src, b"source fixture").unwrap();
        std::fs::create_dir(&dest).unwrap();
        std::fs::write(dest.join("sentinel"), b"preserve").unwrap();
        let run = Arc::new(Run::new(1));
        let result = run_one(&run, &ffmpeg, &Destination { path: dest.clone(), overwrite: true },
            &[dest.to_string_lossy().into_owned()], 1.0, |_| {});
        assert!(result.is_err());
        assert_eq!(std::fs::read(dest.join("sentinel")).unwrap(), b"preserve");
        assert!(!std::fs::read_dir(root).unwrap().any(|entry| {
            entry.unwrap().path().extension().is_some_and(|extension| extension == "part")
        }));
        assert!(run.children.lock().unwrap().is_empty());
        assert!(run.parts.lock().unwrap().is_empty());
    }

    #[test]
    fn b09_parallel_jobs_reserve_distinct_outputs_under_all_conflict_policies() {
        let fixture = tempfile::tempdir().unwrap();
        let sources = ["a", "b"].map(|dir| {
            let directory = fixture.path().join(dir);
            std::fs::create_dir(&directory).unwrap();
            let path = directory.join("Track.mp3");
            std::fs::write(&path, b"fixture").unwrap();
            path
        });
        let mut counts = Vec::new();
        for (index, conflict) in [Conflict::Rename, Conflict::Skip, Conflict::Overwrite].into_iter().enumerate() {
            let out = fixture.path().join(index.to_string());
            std::fs::create_dir(&out).unwrap();
            let run = Run::with_inputs(2, sources.clone());
            let barrier = std::sync::Barrier::new(2);
            let paths = std::thread::scope(|scope| {
                let jobs = sources.iter().map(|source| {
                    let (out, run, barrier) = (&out, &run, &barrier);
                    scope.spawn(move || {
                        barrier.wait();
                        reserve_destination(run, out, source, "Track.mp3", false, "wav", conflict)
                            .map(|plan| plan.path)
                    })
                }).collect::<Vec<_>>();
                jobs.into_iter().filter_map(|job| job.join().unwrap()).collect::<Vec<_>>()
            });
            let distinct = paths.iter().collect::<std::collections::HashSet<_>>().len();
            counts.push((paths.len(), distinct));
        }
        assert_eq!(counts, [(2, 2), (1, 1), (2, 2)]);
    }

    #[test]
    fn b09_overwrite_cannot_replace_another_batch_input() {
        let fixture = tempfile::tempdir().unwrap();
        let out = fixture.path();
        let source = out.join("Track.mp3");
        let protected = out.join("Track.wav");
        std::fs::write(&source, b"mp3 input").unwrap();
        std::fs::write(&protected, b"wav input").unwrap();
        let before = std::fs::read(&protected).ok().unwrap();
        let run = Run::with_inputs(2, [source.clone(), protected.clone()]);
        let plan = reserve_destination(&run, out, &source, "Track.mp3", false, "wav", Conflict::Overwrite).unwrap();
        std::fs::write(plan.path, b"converted fixture").unwrap();
        assert_eq!(std::fs::read(&protected).ok().as_deref(), Some(before.as_slice()));
    }

    #[cfg(unix)]
    #[test]
    fn b09_in_flight_key_survives_creation_below_a_directory_alias() {
        let fixture = tempfile::tempdir().unwrap();
        let real = fixture.path().join("real");
        let alias = fixture.path().join("alias");
        std::fs::create_dir(&real).unwrap();
        std::os::unix::fs::symlink(&real, &alias).unwrap();
        let candidate = alias.join("album/track.wav");
        let before = destination_key(&candidate);
        std::fs::create_dir(real.join("album")).unwrap();
        assert_eq!(before, destination_key(&candidate));
    }

    #[test]
    fn b09_no_clobber_preserves_a_destination_created_during_encode() {
        let fixture = tempfile::tempdir().unwrap();
        let run = Run::new(1);
        let path = fixture.path().join("track.wav");
        let part = create_part(&path).unwrap();
        let temporary = part.to_path_buf();
        std::fs::write(&part, b"converted").unwrap();
        std::fs::write(&path, b"late writer").unwrap();
        assert!(publish_part(&run, part, &Destination { path: path.clone(), overwrite: false }).is_err());
        assert_eq!(std::fs::read(path).unwrap(), b"late writer");
        assert!(!temporary.exists());
    }

    #[cfg(unix)]
    #[test]
    fn b09_overwrite_protects_case_variants_and_symlink_aliases() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        let input = root.join("Track.wav");
        let source = root.join("track.mp3");
        std::fs::write(&input, b"original").unwrap();
        std::fs::write(&source, b"fixture").unwrap();
        let alias = root.join("alias.wav");
        std::os::unix::fs::symlink(&input, &alias).unwrap();
        let run = Run::with_inputs(2, [source.clone(), input]);
        for relative in ["track.mp3", "alias.mp3"] {
            let planned = reserve_destination(&run, root, &source, relative, false, "wav", Conflict::Overwrite).unwrap();
            assert!(!planned.overwrite);
            assert!(planned.path.file_name().unwrap().to_string_lossy().contains(" (1)"));
        }
    }

    #[cfg(unix)]
    #[test]
    fn b10_convert_preserves_preexisting_probe_and_part_files() {
        use std::os::unix::fs::PermissionsExt;
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path();
        let probe = root.join(".sc-convert-write-test");
        let sentinel_part = root.join("track.wav.part");
        std::fs::write(&probe, b"probe sentinel").unwrap();
        std::fs::write(&sentinel_part, b"part sentinel").unwrap();

        let ffmpeg = root.join("fake-ffmpeg");
        std::fs::write(&ffmpeg, b"#!/bin/sh\nfor output do :; done\nprintf converted > \"$output\"\n").unwrap();
        std::fs::set_permissions(&ffmpeg, std::fs::Permissions::from_mode(0o700)).unwrap();
        let src = root.join("track.mp3");
        let dest = root.join("track.wav");
        std::fs::write(&src, b"source fixture").unwrap();
        check_writable(root).unwrap();
        run_one(&Arc::new(Run::new(1)), &ffmpeg, &Destination { path: dest.clone(), overwrite: true },
            &[dest.to_string_lossy().into_owned()], 1.0, |_| {}).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"converted");
        assert_eq!(std::fs::read(probe).unwrap(), b"probe sentinel");
        assert_eq!(std::fs::read(sentinel_part).unwrap(), b"part sentinel");
    }

    #[test]
    fn part_files_are_unique_and_owned_beside_the_destination() {
        let fixture = tempfile::tempdir().unwrap();
        let dest = fixture.path().join("track.wav");
        let first = create_part(&dest).unwrap();
        let second = create_part(&dest).unwrap();
        assert_eq!(first.parent(), dest.parent());
        assert_eq!(first.extension().unwrap(), "part");
        assert_ne!(first.to_path_buf(), second.to_path_buf());
        let first_path = first.to_path_buf();
        drop(first);
        assert!(!first_path.exists());
        assert!(second.exists());
    }

    #[test]
    fn an_unwritable_directory_is_named_in_the_error() {
        // A path whose parent is a regular file cannot be created.
        let root = std::env::temp_dir().join(format!("sc-conv-ro-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let blocker = root.join("blocker");
        std::fs::write(&blocker, b"x").unwrap();
        let err = check_writable(&blocker.join("sub")).unwrap_err();
        assert!(err.contains("blocker"), "the message must name the path: {err}");
        let _ = std::fs::remove_dir_all(&root);
    }
}
