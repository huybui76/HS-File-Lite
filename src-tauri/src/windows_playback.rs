use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use std::{
    ffi::c_void,
    path::Path,
    ptr::null_mut,
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};
use tauri::AppHandle;

type Engine = *mut c_void;
type NativeSource = *mut c_void;
type Result<T> = std::result::Result<T, String>;

#[repr(C)]
#[derive(Default)]
struct Params {
    rows: [[f32; 4]; 4],
    gains: [[f32; 4]; 3],
    offsets: [[f32; 4]; 3],
    blend: [f32; 4],
}

#[repr(C)]
#[derive(Default)]
struct MediaInfo {
    time: f64,
    duration: f64,
    decoded: u32,
    paused: i32,
    ended: i32,
    seeking: i32,
    error: i32,
}

extern "C" {
    fn hs_create(out: *mut Engine) -> i32;
    fn hs_destroy(engine: Engine);
    fn hs_pump();
    fn hs_timer(enabled: i32);
    fn hs_video(engine: Engine, url: *const u16, out: *mut NativeSource) -> i32;
    fn hs_image(engine: Engine, bgra: *const u8, w: u32, h: u32, out: *mut NativeSource) -> i32;
    fn hs_source_free(source: NativeSource);
    fn hs_dimensions(source: NativeSource, w: *mut u32, h: *mut u32);
    fn hs_frame(engine: Engine, source: NativeSource, prime: i32) -> i32;
    fn hs_ready(source: NativeSource) -> i32;
    fn hs_info(source: NativeSource) -> MediaInfo;
    fn hs_play(source: NativeSource, play: i32) -> i32;
    fn hs_seek(source: NativeSource, seconds: f64) -> i32;
    fn hs_audio(
        source: NativeSource,
        volume: f64,
        rate: f64,
        mute: i32,
        endpoint: *const u16,
    ) -> i32;
    fn hs_output(engine: Engine, x: i32, y: i32, w: u32, h: u32) -> i32;
    fn hs_render(
        engine: Engine,
        current: NativeSource,
        old: NativeSource,
        params: &Params,
        w: u32,
        h: u32,
        redraw: i32,
    ) -> i32;
    fn hs_monitor(engine: Engine, pixels: *mut u8, w: u32, h: u32) -> i32;
    fn hs_devices(engine: Engine) -> u32;
    fn hs_device(engine: Engine, index: u32, id: *mut u16, name: *mut u16, size: u32) -> i32;
}

fn checked(hr: i32, operation: &str) -> Result<i32> {
    if hr < 0 {
        Err(format!("{operation} (0x{:08X})", hr as u32))
    } else {
        Ok(hr)
    }
}
fn num(value: &Value, default: f64) -> f64 {
    value.as_f64().filter(|n| n.is_finite()).unwrap_or(default)
}
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

struct Gpu(Engine);
impl Drop for Gpu {
    fn drop(&mut self) {
        unsafe { hs_destroy(self.0) }
    }
}
struct Source {
    raw: NativeSource,
    video: bool,
}
impl Drop for Source {
    fn drop(&mut self) {
        unsafe { hs_source_free(self.raw) }
    }
}
impl Source {
    fn info(&self) -> MediaInfo {
        unsafe { hs_info(self.raw) }
    }
    fn dimensions(&self) -> (u32, u32) {
        let (mut w, mut h) = (0, 0);
        unsafe { hs_dimensions(self.raw, &mut w, &mut h) };
        (w, h)
    }
    fn play(&self, play: bool) -> Result<()> {
        if self.video {
            checked(
                unsafe { hs_play(self.raw, play as i32) },
                "Không đổi được trạng thái phát",
            )?;
        }
        Ok(())
    }
    fn seek(&self, seconds: f64) -> Result<()> {
        if self.video {
            checked(
                unsafe { hs_seek(self.raw, seconds) },
                "Không tua được video",
            )?;
        }
        Ok(())
    }
}

struct Item {
    source: Source,
    config: Value,
    clock: Instant,
    offset: f64,
    paused: bool,
    ended: bool,
    trim_pending: bool,
    looping: bool,
    lower: f64,
    upper: f64,
    title: String,
    volume: f64,
    speed: f64,
    pan: f64,
    zoom: f64,
}
impl Item {
    fn elapsed(&self) -> f64 {
        if self.source.video {
            self.source.info().time
        } else {
            self.offset
                + if self.paused {
                    0.
                } else {
                    self.clock.elapsed().as_secs_f64()
                }
        }
    }
    fn pause(&mut self, pause: bool) -> Result<()> {
        if self.paused == pause {
            return Ok(());
        }
        self.source.play(!pause)?;
        self.offset = self.elapsed();
        self.clock = Instant::now();
        self.paused = pause;
        Ok(())
    }
    fn audio(&self, set_device: bool, silent: bool) -> Result<()> {
        if !self.source.video {
            return Ok(());
        }
        let id = wide(self.config["uid"].as_str().unwrap_or(""));
        let endpoint = if set_device {
            id.as_ptr()
        } else {
            std::ptr::null()
        };
        checked(
            unsafe {
                hs_audio(
                    self.source.raw,
                    self.volume,
                    self.speed,
                    (silent || self.config["silent"] == true) as i32,
                    endpoint,
                )
            },
            "Không thiết lập được âm thanh",
        )?;
        Ok(())
    }
}

struct Fade {
    old: Item,
    started: Instant,
    duration: f64,
    paused: Option<Instant>,
}
impl Fade {
    fn remaining(&self) -> f32 {
        let elapsed = self
            .paused
            .unwrap_or_else(Instant::now)
            .duration_since(self.started)
            .as_secs_f64();
        (1. - elapsed / self.duration).clamp(0., 1.) as f32
    }
}

struct Prepared {
    path: String,
    source: Source,
    start: f64,
    seeked: bool,

}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Screen {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    fps: u32,
}

struct Player {
    // Media engines must shut down before the hardware device and MF services.
    current: Option<Item>,
    fade: Option<Fade>,
    warm: Option<Prepared>,
    gpu: Gpu,
    seq: u64,
    screen: Option<Screen>,
    size: (u32, u32),
    fps: u32,
    next_frame: Instant,
    frames: u32,
    draws: u32,
    skipped: u64,
    fps_time: Instant,
    output_fps: f64,
    render_fps: f64,
    dirty: bool,
    frozen: bool,
    black: bool,
    fault: Option<String>,
    frame_id: u64,
    monitor_time: Instant,
    monitor_jpeg: String,
    monitor_pixels: Vec<u8>,
}
impl Player {
    fn new() -> Result<Self> {
        let mut handle = null_mut();
        checked(
            unsafe { hs_create(&mut handle) },
            "Không khởi tạo được libmpv / Direct3D 11",
        )?;
        let now = Instant::now();
        Ok(Self {
            current: None,
            fade: None,
            warm: None,
            gpu: Gpu(handle),
            seq: 0,
            screen: None,
            size: (1920, 1080),
            fps: 60,
            next_frame: now,
            frames: 0,
            draws: 0,
            skipped: 0,
            fps_time: now,
            output_fps: 0.,
            render_fps: 0.,
            dirty: true,
            frozen: false,
            black: false,
            fault: None,
            frame_id: 0,
            monitor_time: now,
            monitor_jpeg: String::new(),
            monitor_pixels: Vec::new(),
        })
    }

    fn load(&self, path: &str, video: bool) -> Result<Source> {
        let mut raw = null_mut();
        if video {
            let file = Path::new(path).canonicalize().map_err(|e| e.to_string())?;
            let name = dunce::simplified(&file).to_str().ok_or("Đường dẫn không hợp lệ")?;
            checked(
                unsafe { hs_video(self.gpu.0, wide(name).as_ptr(), &mut raw) },
                "libmpv không mở được video",
            )?;
        } else {
            let mut decoded = image::open(path).map_err(|e| e.to_string())?.into_rgba8();
            let (w, h) = decoded.dimensions();
            for pixel in decoded.chunks_exact_mut(4) {
                pixel.swap(0, 2);
            }
            return self.load_pixels(&decoded, w, h);
        }
        Ok(Source { raw, video })
    }

    fn load_pixels(&self, bgra: &[u8], width: u32, height: u32) -> Result<Source> {
        let mut raw = null_mut();
        checked(
            unsafe { hs_image(self.gpu.0, bgra.as_ptr(), width, height, &mut raw) },
            "Không tải được ảnh vào GPU",
        )?;
        Ok(Source { raw, video: false })
    }

    fn prepare(&mut self, path: &str, video: bool, start: f64) -> Result<()> {
        if self
            .warm
            .as_ref()
            .is_some_and(|old| old.path == path && old.start == start)
        {
            return Ok(());
        }
        self.warm = Some(Prepared {
            path: path.to_owned(),
            source: self.load(path, video)?,
            start,
            seeked: false,

        });
        Ok(())
    }

    fn prime(&mut self) -> Result<bool> {
        let Some(source) = self.warm.as_mut() else {
            return Ok(false);
        };
        if !source.source.video {
            return Ok(true);
        }
        let info = source.source.info();
        checked(info.error, "libmpv không giải mã được video")?;
        if unsafe { hs_ready(source.source.raw) } < 2 {
            return Ok(false);
        }
        if source.start > 0. && !source.seeked {
            let time = if info.duration.is_finite() {
                source.start.min((info.duration - 0.01).max(0.))
            } else {
                source.start
            };
            source.source.seek(time)?;
            source.seeked = true;
            return Ok(false);
        }
        if info.seeking != 0 {
            return Ok(false);
        }
        if info.decoded == 0 {
            let result=unsafe { hs_frame(self.gpu.0,source.source.raw,1) };
            checked(result,"Không dựng được hình libmpv")?;
            if result!=0{return Ok(false)}
        }
        Ok(true)
    }

    fn apply_output(&mut self, c: &Value, display: Option<Screen>) -> Result<()> {
        let requested = |key, default| {
            c[key]
                .as_u64()
                .filter(|n| (1..=16384).contains(n))
                .map_or(default, |n| n as u32)
        };
        let size = display.map_or((requested("w", 1920), requested("h", 1080)), |d| (d.w, d.h));
        if display != self.screen {
            let (x, y, w, h) = display.map_or((0, 0, 0, 0), |d| (d.x, d.y, d.w, d.h));
            checked(
                unsafe { hs_output(self.gpu.0, x, y, w, h) },
                "Không mở được đầu ra Direct3D 11",
            )?;
            self.screen = display;
            self.output_fps = 0.;
            self.frames = 0;
            self.fps_time = Instant::now();
        }
        self.size = size;
        self.fps = requested("fps", 60)
            .clamp(1, 60)
            .min(display.map_or(60, |d| d.fps.max(1)));
        self.dirty = true;
        Ok(())
    }

    fn take(&mut self, a: &Value, screen: Option<Screen>) -> Result<()> {
        let blackout = a["blackout"] == true;
        let lower = num(&a["in"], 0.).max(0.);
        let source = if blackout {
            self.warm = None;
            self.load_pixels(&[0, 0, 0, 255], 1, 1)?
        } else {
            let video = a["path"].as_str().is_some_and(|s| !s.is_empty());
            let path = a[if video { "path" } else { "slide" }]
                .as_str()
                .ok_or("Thiếu nguồn phát")?;
            self.prepare(path, video, num(&a["time"], lower).max(lower))?;
            let deadline = Instant::now() + Duration::from_secs(7);
            while !self.prime()? {
                if Instant::now() >= deadline {
                    self.warm = None;
                    return Err("Hết thời gian chờ khung hình libmpv".into());
                }
                self.tick();
                std::thread::sleep(Duration::from_millis(2));
            }
            self.warm.take().unwrap().source
        };
        let mut item = Item {
            source,
            config: a["config"].clone(),
            clock: Instant::now(),
            offset: 0.,
            paused: true,
            ended: false,
            trim_pending: false,
            looping: a["loop"] == true,
            lower,
            upper: num(&a["out"], 0.),
            title: a["title"].as_str().unwrap_or("").to_owned(),
            volume: num(&a["volume"], 0.65).clamp(0., 1.),
            speed: num(&a["speed"], 1.).clamp(0.25, 2.),
            pan: 0.,
            zoom: 1.,
        };
        item.audio(
            item.config["uid"]
                .as_str()
                .is_some_and(|uid| !uid.is_empty()),
            false,
        )?;
        if !blackout && a["startPaused"] != true {
            item.pause(false)?;
        }
        self.apply_output(&item.config, screen)?;
        self.fade = None;
        if let Some(old) = self.current.take() {
            let mut duration = num(&a["fade"], 0.).clamp(0., 10.);
            if a["overlap"] == true && old.source.video {
                let info = old.source.info();
                let upper = if old.upper > 0. {
                    old.upper
                } else {
                    info.duration
                };
                duration = duration.min(((upper - info.time) / old.speed).max(0.));
            }
            if duration > 0. && !blackout && !self.black {
                let _ = old.audio(false, true);
                if self.frozen {
                    let _ = old.source.play(false);
                }
                self.fade = Some(Fade {
                    old,
                    started: Instant::now(),
                    duration,
                    paused: None,
                });
            }
        }
        self.current = Some(item);
        self.seq += 1;
        self.black = blackout;
        self.frozen = false;
        self.monitor_jpeg.clear();
        self.frame_id += 1;
        self.fault = None;
        self.dirty = true;
        self.next_frame = Instant::now();
        self.tick();
        Ok(())
    }

    fn tick(&mut self) {
        unsafe { hs_pump() };
        let now = Instant::now();
        if self.current.is_none() || now + Duration::from_micros(250) < self.next_frame {
            return;
        }
        let interval = Duration::from_secs_f64(1. / f64::from(self.fps));
        self.next_frame = (self.next_frame + interval).max(now + interval / 2);
        let item = self.current.as_mut().unwrap();
        if item.source.video {
            let info = item.source.info();
            if !item.paused
                && !item.ended
                && info.seeking == 0
                && !item.trim_pending
                && (info.ended != 0 || item.upper > 0. && info.time >= item.upper)
            {
                if item.looping {
                    if item
                        .source
                        .seek(item.lower)
                        .and_then(|()| item.source.play(true))
                        .is_ok()
                    {
                        item.trim_pending = true;
                    } else {
                        item.ended = true;
                    }
                } else {
                    let _ = item.source.play(false);
                    item.ended = true;
                }
            }
            if item.trim_pending
                && info.seeking == 0
                && (item.upper <= 0. || info.time < item.upper)
                && info.ended == 0
            {
                item.trim_pending = false;
            }
            if !self.frozen {
                let hr = unsafe { hs_frame(self.gpu.0, item.source.raw, 0) };
                self.dirty |= hr == 0;
            }
        }
        let blend = self.fade.as_ref().map_or(0., Fade::remaining);
        if self.fade.is_some() && blend <= 0. {
            self.fade = None;
            self.dirty = true;
        }
        if let Some(fade) = self.fade.as_ref() {
            if !self.frozen && fade.old.source.video {
                let _ = unsafe { hs_frame(self.gpu.0, fade.old.source.raw, 0) };
            }
        }
        let mut params = Params::default();
        let mut raw = item.source.raw;
        let old = self.fade.as_ref().map_or(null_mut(), |f| f.old.source.raw);
        if self.black {
            raw = null_mut();
        }
        layer(&mut params, 0, item, self.size);
        if let Some(f) = self.fade.as_ref() {
            layer(&mut params, 1, &f.old, self.size);
        }
        grade(
            &mut params,
            2,
            if self.screen.is_some() {
                &item.config["grade"]
            } else {
                &Value::Null
            },
        );
        let grading = (0..3).any(|layer| {
            (0..3).any(|channel| {
                params.gains[layer][channel] != 1. || params.offsets[layer][channel] != 0.
            }) && (layer != 1 || blend > 0.)
        });
        params.blend = [
            if self.black { 0. } else { blend },
            if self.black { 0. } else { 1. },
            if grading { 1. } else { 0. },
            0.,
        ];
        let draw = self.dirty || self.fade.is_some() && !self.frozen;
        if draw || self.screen.is_some() {
            let hr = unsafe {
                hs_render(
                    self.gpu.0,
                    raw,
                    old,
                    &params,
                    self.size.0,
                    self.size.1,
                    draw as i32,
                )
            };
            if draw && hr >= 0 {
                self.draws += 1;
                self.dirty = false;
            }
            if self.screen.is_some() {
                if hr == 0 {
                    self.frames += 1;
                }
                if hr == 1 {
                    self.skipped += 1;
                }
                if hr < 0 {
                    let _ = unsafe { hs_output(self.gpu.0, 0, 0, 0, 0) };
                    self.screen = None;
                    self.output_fps = 0.;
                    // Device loss requires recreation of the decoder and renderer.
                    if hr as u32 != 0x8007048F {
                        self.fault = checked(hr, "Bộ phát mất thiết bị Direct3D 11").err();
                    }
                }
            }
        }
        let elapsed = self.fps_time.elapsed().as_secs_f64();
        if elapsed >= 1. {
            self.output_fps = (f64::from(self.frames) / elapsed).min(f64::from(self.fps));
            self.render_fps = f64::from(self.draws) / elapsed;
            self.frames = 0;
            self.draws = 0;
            self.fps_time = now;
        }
    }

    fn devices(&self) -> Value {
        let count = unsafe { hs_devices(self.gpu.0) };
        let mut devices = Vec::new();
        for i in 0..count {
            let (mut id, mut name) = ([0u16; 1024], [0u16; 1024]);
            if unsafe { hs_device(self.gpu.0, i, id.as_mut_ptr(), name.as_mut_ptr(), 1024) } >= 0 {
                let string = |s: &[u16]| {
                    String::from_utf16_lossy(s.split(|n| *n == 0).next().unwrap_or_default())
                };
                // Media Engine exposes stereo output per Windows endpoint.
                devices.push(json!({"uid":string(&id),"name":string(&name),"channels":2}));
            }
        }
        json!({"devices":devices})
    }

    fn monitor(&mut self, a: &Value) {
        let rate = num(&a["monitorHz"], 0.).clamp(0., 30.);
        if rate == 0.
            || a["monitor"] != true
            || self.monitor_time.elapsed().as_secs_f64() < 1. / rate
        {
            return;
        }
        self.monitor_time = Instant::now();
        let width = 480;
        let height = (width * self.size.1 / self.size.0).clamp(1, 480);
        self.monitor_pixels.resize((width * height * 4) as usize, 0);
        if unsafe { hs_monitor(self.gpu.0, self.monitor_pixels.as_mut_ptr(), width, height) } != 0 {
            return;
        }
        let mut rgb = Vec::with_capacity((width * height * 3) as usize);
        for bgra in self.monitor_pixels.chunks_exact(4) {
            rgb.extend_from_slice(&[bgra[2], bgra[1], bgra[0]]);
        }
        let mut jpeg = Vec::new();
        if image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 72)
            .encode(&rgb, width, height, image::ExtendedColorType::Rgb8)
            .is_ok()
        {
            self.frame_id += 1;
            self.monitor_jpeg = STANDARD.encode(jpeg);
        }
    }

    fn state(&mut self, a: &Value) -> Value {
        let Some(item) = self.current.as_ref() else {
            return json!({"title":"","seq":self.seq});
        };
        let info = item.source.info();
        let mut status = json!({
            "seq":self.seq,"title":item.title,
            "time":if item.source.video{info.time}else{item.elapsed()},"duration":info.duration,
            "paused":item.paused&&!item.ended,"ended":item.ended||info.ended!=0,
            "seeking":info.seeking!=0,"black":self.black,"freeze":self.frozen,
            "route":if self.screen.is_some(){"Display"}else{"Program"},
            "clients":if self.screen.is_some(){1}else{0},
            "fps":self.render_fps.round(),"outputFPS":if self.screen.is_some(){Some(self.output_fps.round())}else{None},
            "skippedPresents":self.skipped,"speed":item.speed,"decoded":info.decoded,"transitioning":self.fade.is_some(),
            "mediaFailed":info.error<0,
            "error":if info.error<0{checked(info.error,"Lỗi giải mã libmpv").err()}else{self.fault.clone()},
            "backend":"libmpv / Direct3D 11",
        });
        self.monitor(a);
        if a["monitor"] == true && a["lastFrame"] != self.frame_id && !self.monitor_jpeg.is_empty()
        {
            status["frameID"] = json!(self.frame_id);
            status["thumb"] = json!(self.monitor_jpeg);
        }
        status
    }

    fn command(&mut self, a: &Value, screen: Option<Screen>) -> Result<Value> {
        let mut op = a["op"].as_str().unwrap_or("");
        if a["seq"].as_u64().is_some_and(|seq| seq != self.seq) {
            op = "status";
        }
        match op {
            "devices" => return Ok(self.devices()),
            "warm" | "preload" => {
                let video = op == "warm";
                if video && a["prime"] != true {
                    return Ok(json!({"queued":false}));
                }
                let key = if video { "path" } else { "slide" };
                self.prepare(
                    a[key].as_str().ok_or("Thiếu nguồn phát")?,
                    video,
                    num(&a["in"], 0.),
                )?;
                return Ok(json!({"queued":true}));
            }
            "take" => {
                if let Err(error) = self.take(a, screen) {
                    return Ok(json!({"error":error,"mediaFailed":true}));
                }
            }
            "stop" | "resetPlayer" => {
                self.current = None;
                self.fade = None;
                self.warm = None;
                self.fault = None;
                self.apply_output(&Value::Null, None)?;
                self.seq += 1;
            }
            "config" => {
                if self.current.is_some() {
                    self.apply_output(&a["config"], screen)?;
                    let item = self.current.as_mut().unwrap();
                    let changed = item.config["uid"] != a["config"]["uid"];
                    let old = std::mem::replace(&mut item.config, a["config"].clone());
                    if let Err(e) = item.audio(changed, false) {
                        item.config = old;
                        return Err(e);
                    }
                }
            }
            _ => {
                let Some(item) = self.current.as_mut() else {
                    return Ok(self.state(a));
                };
                match op {
                    "status" => {}
                    "play" | "pause" | "togglePlayback" => {
                        let pause =
                            op == "pause" || op == "togglePlayback" && !item.paused && !item.ended;
                        if !pause && item.ended {
                            item.source.seek(item.lower)?;
                            item.ended = false;
                            item.paused = true;
                        }
                        item.pause(pause)?;
                        if let Some(fade) = self.fade.as_mut() {
                            if pause && fade.paused.is_none() {
                                fade.paused = Some(Instant::now());
                                fade.old.source.play(false)?;
                            } else if !pause {
                                if let Some(time) = fade.paused.take() {
                                    fade.started += time.elapsed();
                                    fade.old.source.play(true)?;
                                }
                            }
                        }
                    }
                    "seek" => {
                        let duration = item.source.info().duration;
                        let upper = if item.upper > 0. {
                            item.upper
                        } else {
                            duration
                        };
                        item.source.seek(
                            num(&a["time"], item.lower)
                                .clamp(item.lower, (upper - 0.001).max(item.lower)),
                        )?;
                        item.ended = false;
                        self.dirty = true;
                    }
                    "black" => {
                        self.black = !self.black;
                        self.dirty = true;
                    }
                    "freeze" => {
                        self.frozen = !self.frozen;
                        self.dirty = !self.frozen;
                    }
                    "adjust" => {
                        if let Some(transform) = a["transform"].as_object() {
                            for (name, value) in transform {
                                if matches!(
                                    name.as_str(),
                                    "x" | "y"
                                        | "angle"
                                        | "zoom"
                                        | "zoomX"
                                        | "zoomY"
                                        | "clip"
                                        | "fit"
                                ) {
                                    item.config[name] = value.clone();
                                }
                            }
                            self.dirty = true;
                        }
                        if a["grade"].is_object() {
                            item.config["grade"] = a["grade"].clone();
                            self.dirty = true;
                        }
                        if a["pan"].is_number() {
                            item.pan = num(&a["pan"], 0.);
                            self.dirty = true;
                        }
                        if a["pageZoom"].is_number() {
                            item.zoom = num(&a["pageZoom"], 1.).clamp(0.05, 20.);
                            self.dirty = true;
                        }
                        if let Some(v) = a["loop"].as_bool() {
                            item.looping = v;
                        }
                        if a["volume"].is_number() || a["speed"].is_number() {
                            item.volume = num(&a["volume"], item.volume).clamp(0., 1.);
                            item.speed = num(&a["speed"], item.speed).clamp(0.25, 2.);
                            item.audio(false, false)?;
                        }
                        if a["trim"].is_object() {
                            let trim = &a["trim"];
                            let (lo, hi) = (num(&trim["in"], 0.), num(&trim["out"], 0.));
                            if trim["reset"] == true || lo >= 0. && hi > lo {
                                let reset = trim["reset"] == true;
                                item.lower = if reset { 0. } else { lo };
                                item.upper = if reset { 0. } else { hi };
                                let time = item.elapsed();
                                if item.ended
                                    || time < item.lower
                                    || item.upper > 0. && time >= item.upper
                                {
                                    item.source.seek(item.lower)?;
                                    item.ended = false;
                                }
                            }
                        }
                    }
                    _ => return Err("Lệnh bộ phát Windows không hỗ trợ".into()),
                }
            }
        }
        Ok(self.state(a))
    }
}

// Work in normalized output coordinates. The shader performs inverse mapping
// for each layer so rotated or letterboxed edges stay transparent over black.
fn layer(p: &mut Params, n: usize, item: &Item, size: (u32, u32)) {
    let c = &item.config;
    let local = &c["clip"];
    let (w, h) = (f64::from(size.0), f64::from(size.1));
    let (iw, ih) = item.source.dimensions();
    let (iw, ih) = (f64::from(iw.max(1)), f64::from(ih.max(1)));
    let fit = local["fit"]
        .as_str()
        .or_else(|| c["fit"].as_str())
        .unwrap_or("Fit");
    let scale = if fit == "Fill" {
        (w / iw).max(h / ih)
    } else {
        (w / iw).min(h / ih)
    };
    let (fw, fh) = if fit == "Stretch" {
        (w, h)
    } else {
        (iw * scale, ih * scale)
    };
    let zoom = |z: &Value| num(z, 1.).clamp(0.01, 20.);
    let affine = |u: f64, v: f64| {
        let x = u * w - w / 2. - num(&c["x"], 0.);
        let y = v * h - h / 2. - num(&c["y"], 0.) - item.pan;
        let (s, co) = num(&c["angle"], 0.).to_radians().sin_cos();
        let x1 = (co * x + s * y) / (zoom(&c["zoom"]) * zoom(&c["zoomX"]) * item.zoom)
            - num(&local["x"], 0.);
        let y1 = (-s * x + co * y) / (zoom(&c["zoom"]) * zoom(&c["zoomY"]) * item.zoom)
            - num(&local["y"], 0.);
        let (s, co) = num(&local["angle"], 0.).to_radians().sin_cos();
        [
            (co * x1 + s * y1) / (fw * zoom(&local["zoom"]) * zoom(&local["zoomX"])) + 0.5,
            (-s * x1 + co * y1) / (fh * zoom(&local["zoom"]) * zoom(&local["zoomY"])) + 0.5,
        ]
    };
    let o = affine(0., 0.);
    let x = affine(1., 0.);
    let y = affine(0., 1.);
    for i in 0..2 {
        p.rows[n * 2 + i] = [(x[i] - o[i]) as f32, (y[i] - o[i]) as f32, o[i] as f32, 0.];
    }
    grade(p, n, &local["grade"]);
    p.gains[n][3] = if item.source.video { 0. } else { 1. };
}
fn grade(p: &mut Params, n: usize, g: &Value) {
    let contrast = num(&g["contrast"], 100.).clamp(0., 200.) / 100.;
    let brightness = 1. + num(&g["brightness"], 0.).clamp(-100., 100.) / 100.;
    let temp = num(&g["temperature"], 0.).clamp(-100., 100.) * 0.0022;
    for (i, (name, temperature)) in [("red", 1. + temp), ("green", 1.), ("blue", 1. - temp)]
        .into_iter()
        .enumerate()
    {
        let gain = num(&g[name], 255.).clamp(0., 255.) / 255. * temperature * brightness;
        p.gains[n][i] = (gain * contrast) as f32;
        p.offsets[n][i] = (gain * 0.18 * (1. - contrast)) as f32;
    }
}

struct Message {
    args: Value,
    screen: Option<Screen>,
    reply: mpsc::SyncSender<Result<Value>>,
}
static WORKER: Mutex<Option<mpsc::SyncSender<Message>>> = Mutex::new(None);

fn worker(messages: mpsc::Receiver<Message>) {
    let mut player: Option<Player> = None;
    let mut precise_timer = false;
    loop {
        let active = player
            .as_ref()
            .is_some_and(|p| p.current.is_some() || p.warm.is_some());
        if active != precise_timer {
            unsafe { hs_timer(i32::from(active)) };
            precise_timer = active;
        }
        let delay = player
            .as_ref()
            .filter(|p| p.current.is_some())
            .map_or(Duration::from_millis(250), |p| {
                p.next_frame.saturating_duration_since(Instant::now())
            });
        match messages.recv_timeout(delay) {
            Ok(msg) => {
                if msg.args["op"] == "resetPlayer" {
                    player = None;
                    let _ = msg.reply.send(Ok(json!({"title":"","seq":0})));
                    continue;
                }
                let result = (|| {
                    if player.is_none() {
                        player = Some(Player::new()?);
                    }
                    player.as_mut().unwrap().command(&msg.args, msg.screen)
                })();
                let _ = msg.reply.send(result);
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if let Some(p) = player.as_mut() {
            p.tick();
            if p.warm.is_some() && p.prime().is_err() {
                p.warm = None;
            }
        }
    }
    if precise_timer {
        unsafe { hs_timer(0) };
    }
}

pub fn service(app: &AppHandle, args: Value) -> Result<Value> {
    let config = &args["config"];
    let screen = if config["route"] == "Display" {
        match crate::windows_host::screen_info(app, config["display"].as_str().unwrap_or("")) {
            Ok((x, y, w, h, fps)) => Some(Screen { x, y, w, h, fps }),
            Err(_) if args["op"] == "take" => None,
            Err(error) => return Err(error),
        }
    } else {
        None
    };
    let sender = {
        let mut slot = WORKER.lock().map_err(|e| e.to_string())?;
        if slot.is_none() {
            let (tx, rx) = mpsc::sync_channel(4);
            std::thread::Builder::new()
                .name("hs-d3d11".into())
                .spawn(move || worker(rx))
                .map_err(|e| e.to_string())?;
            *slot = Some(tx);
        }
        slot.as_ref().unwrap().clone()
    };
    let (reply, result) = mpsc::sync_channel(1);
    sender
        .try_send(Message {
            args,
            screen,
            reply,
        })
        .map_err(|e| e.to_string())?;
    result
        .recv_timeout(Duration::from_secs(10))
        .map_err(|_| "Bộ phát Windows không phản hồi".to_owned())?
}
pub fn check_installation(file: &Path) -> i32 {
    let Some(path) = file.to_str().filter(|_| file.is_file()) else {
        return 22;
    };
    let Ok(mut player) = Player::new() else {
        return 20;
    };
    let options = json!({
        "path": path,
        "title": "Kiểm tra H.264",
        "startPaused": true,
        "config": {"w": 64, "h": 64, "fps": 30, "silent": true}
    });
    match player.take(&options, None) {
        Ok(()) if player.current.as_ref().is_some_and(|item| item.source.info().decoded > 0) => 0,
        _ => 21,
    }
}

pub fn shutdown() {
    if let Ok(mut worker) = WORKER.lock() {
        worker.take();
    }
}

pub fn check_player(path:&str)->Result<()> {
 let mut p=Player::new()?;
 let param=json!({"path":path,"volume":0,"title":"check","config":{"w":640,"h":360,"fps":30}});
 p.take(&param,None)?;
 let mut last=0;
 for step in 0..2 {
   let deadline=Instant::now()+Duration::from_secs(5);
   loop {
     p.tick();
     let state=p.state(&json!({"monitor":true,"monitorHz":15}));
     if let Some(e)=state["error"].as_str(){return Err(e.into())}
     if p.frame_id>last+1 && state["decoded"].as_u64().unwrap_or(0)>2 && p.monitor_pixels.chunks_exact(4).any(|px| px[..3].iter().any(|c| *c>24)) && num(&state["time"],0.)>0.20 {break}
     if Instant::now()>deadline{return Err(format!("No frames {} {} {}",p.frame_id,state["time"],state["decoded"]))}
     std::thread::sleep(Duration::from_millis(8));
   }
   if step==0 {
    p.current.as_mut().unwrap().pause(true)?;
    p.current.as_mut().unwrap().pause(false)?;
    last=p.frame_id;
    let mut next=param.clone();next["fade"]=json!(0.12);
    p.take(&next,None)?;
   }
 }
 Ok(())
}
