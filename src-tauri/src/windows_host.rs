use serde_json::{json, Value};
use std::{os::windows::ffi::OsStrExt, path::Path, sync::Mutex};
use tauri::{webview::NewWindowResponse, App, AppHandle, Manager, Monitor, WebviewWindowBuilder};
use windows_sys::Win32::{
    Foundation::{FILETIME, POINT},
    Graphics::Gdi::{
        EnumDisplaySettingsW, GetMonitorInfoW, MonitorFromPoint, DEVMODEW, ENUM_CURRENT_SETTINGS,
        MONITORINFOEXW, MONITOR_DEFAULTTONEAREST,
    },
    Storage::FileSystem::GetDiskFreeSpaceExW,
    System::{
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::GetSystemTimes,
    },
};

static CPU: Mutex<Option<(u64, u64)>> = Mutex::new(None);

fn id(monitor: &Monitor) -> String {
    format!("{}:{}", monitor.position().x, monitor.position().y)
}

fn external(app: &AppHandle) -> Result<Vec<Monitor>, String> {
    let main = app
        .get_webview_window("main")
        .ok_or("Thiếu cửa sổ điều khiển")?;
    let Some(primary) = main.primary_monitor().map_err(|e| e.to_string())? else {
        return Ok(Vec::new());
    };
    let primary_id = id(&primary);
    Ok(main
        .available_monitors()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|monitor| id(monitor) != primary_id)
        .collect())
}

fn refresh_rate(monitor: &Monitor) -> u32 {
    unsafe {
        let mut info: MONITORINFOEXW = std::mem::zeroed();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        let pos = monitor.position();
        let handle = MonitorFromPoint(POINT { x: pos.x, y: pos.y }, MONITOR_DEFAULTTONEAREST);
        let mut mode: DEVMODEW = std::mem::zeroed();
        mode.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        if GetMonitorInfoW(handle, &mut info.monitorInfo) != 0
            && EnumDisplaySettingsW(info.szDevice.as_ptr(), ENUM_CURRENT_SETTINGS, &mut mode) != 0
            && mode.dmDisplayFrequency > 1
        {
            return mode.dmDisplayFrequency;
        }
    }
    60
}

pub fn screen_info(app: &AppHandle, display: &str) -> Result<(i32, i32, u32, u32, u32), String> {
    let monitor = external(app)?
        .into_iter()
        .find(|monitor| id(monitor) == display)
        .ok_or("Không tìm thấy màn hình ngoài")?;
    let pos = monitor.position();
    let size = monitor.size();
    Ok((
        pos.x,
        pos.y,
        size.width,
        size.height,
        refresh_rate(&monitor),
    ))
}

pub fn setup(app: &mut App) -> tauri::Result<()> {
    let mut builder=WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
    if std::env::args().nth(1).as_deref()==Some("--hs-check-show") {
        let files:Vec<String>=std::env::args().skip(2).collect();
        let testdir=tempfile::tempdir().expect("test profile").keep();
        builder=builder.data_directory(testdir).visible(false).initialization_script(format!("window.hsTestFiles={};",json!(files)));
    }
    builder
        .additional_browser_args("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows")
        .initialization_script("window.hsWindows = true;")
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    Ok(())
}

pub fn free_bytes(dir: &Path) -> Result<u64, String> {
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0;
    if unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(free)
}

fn machine_stats() -> Value {
    let cpu = unsafe {
        let mut idle: FILETIME = std::mem::zeroed();
        let mut kernel: FILETIME = std::mem::zeroed();
        let mut user: FILETIME = std::mem::zeroed();
        let ticks = |t: FILETIME| ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64;
        if GetSystemTimes(&mut idle, &mut kernel, &mut user) != 0 {
            let now = (ticks(idle), ticks(kernel) + ticks(user));
            CPU.lock()
                .ok()
                .and_then(|mut prev| prev.replace(now))
                .and_then(|(idle, total)| {
                    let elapsed = now.1.saturating_sub(total);
                    (elapsed > 0).then(|| {
                        (100.0 * (1.0 - now.0.saturating_sub(idle) as f64 / elapsed as f64))
                            .round()
                            .clamp(0.0, 100.0)
                    })
                })
        } else {
            None
        }
    };
    let ram = unsafe {
        let mut mem: MEMORYSTATUSEX = std::mem::zeroed();
        mem.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        (GlobalMemoryStatusEx(&mut mem) != 0).then_some(mem.dwMemoryLoad)
    };
    json!({"cpu":cpu,"ram":ram,"gpu":gpu_load()})
}

pub fn service(app: &AppHandle, args: &Value) -> Result<Value, String> {
    match args["op"].as_str() {
        Some("screens") => {
            let monitors = external(app)?;
            let screens: Vec<_> = monitors.iter().map(|m| json!({
                "id":id(m),"name":m.name(),"w":m.size().width,"h":m.size().height,"fps":refresh_rate(m)
            })).collect();
            Ok(json!({"screens":screens}))
        }
        Some("machineStats") => Ok(machine_stats()),
        _ => Err("Lệnh không hỗ trợ".into()),
    }
}

pub fn awake() {
    use std::io::Read;
    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };
    unsafe {
        SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED);
    }
    let _ = std::io::stdin().read(&mut [0u8; 1]);
    unsafe {
        SetThreadExecutionState(ES_CONTINUOUS);
    }
}

pub fn login(args: &Value) -> Result<Value, String> {
    use std::os::windows::process::CommandExt;
    const RUN: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const NAME: &str = "HS File Lite Rust";
    let mut reg = std::process::Command::new("reg.exe");
    reg.creation_flags(0x08000000);
    let installed = reg
        .args(["query", RUN, "/v", NAME])
        .output()
        .map_err(|e| e.to_string())?
        .status
        .success();
    if args["op"] == "loginState" {
        return Ok(json!(installed));
    }
    let mut reg = std::process::Command::new("reg.exe");
    reg.creation_flags(0x08000000);
    let status = if args["enabled"] == true {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        reg.args(["add", RUN, "/v", NAME, "/t", "REG_SZ", "/d"])
            .arg(format!("\"{}\"", exe.display()))
            .arg("/f")
            .output()
    } else if installed {
        reg.args(["delete", RUN, "/v", NAME, "/f"]).output()
    } else {
        return Ok(Value::Null);
    }
    .map_err(|e| e.to_string())?
    .status;
    if !status.success() {
        return Err("Không cập nhật được mục tự mở cùng Windows".into());
    }
    Ok(Value::Null)
}

fn gpu_load() -> Option<u32> {
    use std::collections::HashMap;
    use std::mem::size_of;
    use std::ptr::null_mut;
    use windows_sys::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
        PdhOpenQueryW, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE,
    };
    // The query lives as long as the process. Store its opaque handle as an integer.
    static QUERY: Mutex<Option<(usize, usize)>> = Mutex::new(None);
    let mut slot = QUERY.lock().ok()?;
    unsafe {
        let (query, counter) = if let Some((query, counter)) = *slot {
            (query as *mut _, counter as *mut _)
        } else {
            let mut query = null_mut();
            let mut counter = null_mut();
            let path: Vec<u16> = r"\GPU Engine(*)\Utilization Percentage"
                .encode_utf16()
                .chain(Some(0))
                .collect();
            if PdhOpenQueryW(std::ptr::null(), 0, &mut query) != 0 {
                return None;
            }
            if PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) != 0 {
                PdhCloseQuery(query);
                return None;
            }
            *slot = Some((query as usize, counter as usize));
            (query, counter)
        };
        if PdhCollectQueryData(query) != 0 {
            return None;
        }
        let (mut bytes, mut count) = (0, 0);
        PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, null_mut());
        if bytes == 0 || bytes > 4 * 1024 * 1024 {
            return None;
        }
        let mut items = vec![
            PDH_FMT_COUNTERVALUE_ITEM_W::default();
            (bytes as usize).div_ceil(size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>())
        ];
        if PdhGetFormattedCounterArrayW(
            counter,
            PDH_FMT_DOUBLE,
            &mut bytes,
            &mut count,
            items.as_mut_ptr(),
        ) != 0
        {
            return None;
        }
        let mut engines = HashMap::new();
        for item in items.iter().take(count as usize) {
            if item.szName.is_null() || item.FmtValue.CStatus > 1 {
                continue;
            }
            let mut len = 0;
            while *item.szName.add(len) != 0 {
                len += 1;
            }
            let name = String::from_utf16_lossy(std::slice::from_raw_parts(item.szName, len));
            let value = item.FmtValue.Anonymous.doubleValue;
            if let Some((_, engine)) = name.split_once("_luid_") {
                if value.is_finite() {
                    *engines.entry(engine.to_owned()).or_insert(0.0) += value;
                }
            }
        }
        engines
            .into_values()
            .reduce(f64::max)
            .map(|value| value.round().clamp(0.0, 100.0) as u32)
    }
}
