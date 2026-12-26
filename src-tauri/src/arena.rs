use super::*;
use quick_xml::{
    events::{BytesStart, Event},
    Reader,
};
use std::{fs, net::Ipv4Addr};
type R = Result<Value, String>;
pub fn avc(path: &Path) -> R {
    let mut xml = Reader::from_file(path).map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    let mut list = vec![];
    let mut names = std::collections::HashMap::new();
    let mut deck = String::new();
    let mut clip = Value::Null;
    let attr = |e: &BytesStart, key: &str| {
        e.try_get_attribute(key)
            .ok()
            .flatten()
            .and_then(|a| {
                a.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                    .ok()
                    .map(|s| s.into_owned())
            })
            .unwrap_or_default()
    };
    loop {
        match xml.read_event_into(&mut buf).map_err(|e| e.to_string())? {
            Event::Eof => break,
            Event::Start(e) | Event::Empty(e) => match e.name().as_ref() {
                "DeckInfo" => {
                    names.insert(attr(&e, "id"), attr(&e, "name"));
                }
                "Deck" => deck = attr(&e, "uniqueId"),
                "Clip" => {
                    clip = json!({"id":attr(&e,"uniqueId"),"deck":names.get(&deck),"deckId":deck,"layer":attr(&e,"layerIndex").parse::<usize>().unwrap_or_default()+1,"column":attr(&e,"columnIndex").parse::<usize>().unwrap_or_default()+1})
                }
                "VideoFile" | "AudioFile" if !clip.is_null() => {
                    let p = attr(&e, "value");
                    if !p.is_empty() {
                        let key = if e.name().as_ref() == "AudioFile" {
                            "audioPath"
                        } else {
                            "path"
                        };
                        clip[key] = json!(if Path::new(&p).is_absolute() {
                            p
                        } else {
                            path.parent().unwrap().join(p).display().to_string()
                        });
                    }
                }
                _ => {}
            },
            Event::End(e) if e.name().as_ref() == "Clip" => {
                if clip["path"].is_null() && clip["audioPath"].is_string() {
                    clip["path"] = clip["audioPath"].clone();
                    clip["audioOnly"] = json!(true);
                }
                if clip["path"].is_string() {
                    clip["separate"] =
                        json!(clip["audioPath"].is_string() && clip["audioPath"] != clip["path"]);
                    list.push(clip.take());
                }
                clip = Value::Null;
            }
            _ => {}
        }
        buf.clear()
    }
    Ok(json!(list))
}
pub fn hosts() -> Vec<String> {
    let mut v = vec!["127.0.0.1".to_owned()];
    if let Ok(o) = Command::new("/sbin/ifconfig").output() {
        for l in String::from_utf8_lossy(&o.stdout).lines() {
            let mut it = l.split_whitespace();
            if it.next() == Some("inet") {
                if let Some(ip) = it.next() {
                    if ip.parse::<Ipv4Addr>().is_ok_and(|x| x.is_private()) {
                        v.push(ip.into())
                    }
                }
            }
        }
    }
    v
}
fn api(a: &Value, suffix: &str, data: Option<&str>) -> R {
    request(a, suffix, data, false)
}
// Only deserialize the fields used by the library. Large compositions can
// contain tens of MB of effect parameters and automation curves.
#[derive(serde::Deserialize, serde::Serialize)]
struct CompositionSummary {
    name: Value,
    decks: Vec<Value>,
    layers: Vec<LayerSummary>,
}
#[derive(serde::Deserialize, serde::Serialize)]
struct LayerSummary {
    #[serde(default)]
    name: Value,
    clips: Vec<ClipSummary>,
}
#[derive(serde::Deserialize, serde::Serialize)]
struct ClipSummary {
    id: Value,
    #[serde(default)]
    name: Value,
    connected: Value,
    video: Option<TrackSummary>,
    audio: Option<TrackSummary>,
}
#[derive(serde::Deserialize, serde::Serialize)]
struct TrackSummary {
    #[serde(default)]
    a: Value,
    #[serde(default)]
    fileinfo: Value,
}
fn request(a: &Value, suffix: &str, data: Option<&str>, put: bool) -> R {
    let ip = a["host"].as_str().ok_or("Thiếu IP")?;
    if ip != "127.0.0.1" && !hosts().iter().any(|v| v == ip) {
        return Err("Chọn IP của máy Mac đang chạy Arena.".into());
    }
    let port = a["port"]
        .as_u64()
        .filter(|p| (1..=65535).contains(p))
        .ok_or("Sai cổng")?;
    let mut c = Command::new("/usr/bin/curl");
    c.args([
        "-q",
        "-fsS",
        "--noproxy",
        "*",
        "--connect-timeout",
        "1",
        "--max-time",
        "12",
        "--max-filesize",
        "134217728",
    ]);
    if let Some(url) = data {
        if put {
            c.args(["-X", "PUT", "-H", "Content-Type: application/json"]);
        } else {
            c.args(["-H", "Content-Type: text/plain"]);
        }
        c.args(["--data-binary", url]);
    }
    c.stderr(std::process::Stdio::null());
    let out = c
        .arg(if suffix == "@product" {
            format!("http://{ip}:{port}/api/v1/product")
        } else {
            format!("http://{ip}:{port}/api/v1/composition{suffix}")
        })
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!("Không kết nối được Arena tại {ip}:{port}"));
    }
    if data.is_some() {
        return Ok(Value::Null);
    }
    if suffix.is_empty() {
        let compact: CompositionSummary = serde_json::from_slice(&out.stdout)
            .map_err(|e| format!("Không đọc được composition · {e}"))?;
        return serde_json::to_value(compact).map_err(|e| e.to_string());
    }
    serde_json::from_slice(&out.stdout).map_err(|_| "Phản hồi REST không hợp lệ".into())
}
fn stopped(c: &Value) -> bool {
    c["connected"]["index"] == 1 && c["connected"]["value"] == "Disconnected"
}
fn video(c: &Value) -> &Value {
    &c["video"]["fileinfo"]["path"]
}
fn snapshot(comp: &Value) -> R {
    let ds = comp["decks"].as_array().ok_or("Thiếu deck")?;
    let d = ds
        .iter()
        .find(|d| d["selected"]["value"] == true)
        .ok_or("Thiếu deck hiện tại")?;
    let mut list = vec![];
    let mut playing = false;
    for (i, l) in comp["layers"]
        .as_array()
        .ok_or("Thiếu layer")?
        .iter()
        .enumerate()
    {
        for (j, c) in l["clips"].as_array().into_iter().flatten().enumerate() {
            playing |= !matches!(c["connected"]["index"].as_u64(), Some(0 | 1));
            let vi = &c["video"]["fileinfo"];
            let au = &c["audio"]["fileinfo"];
            let vp = vi["path"].as_str().filter(|s| !s.is_empty());
            let ap = au["path"].as_str().filter(|s| !s.is_empty());
            if let Some(p) = vp.or(ap) {
                let separate = vp.is_some() && ap.is_some() && vp != ap;
                list.push(json!({"path":p,"deck":d["name"]["value"],"deckId":d["id"],"composition":comp["name"]["value"],"layer":i+1,"column":j+1,"id":c["id"],"clipName":c["name"]["value"],"layerName":l["name"]["value"],"live":!stopped(c),"state":c["connected"]["value"],"online":true,"audioOnly":vp.is_none(),"audioPath":ap,"audioMs":au["duration_ms"],"coreAudio":au["format"]=="CoreAudio supported file","arenaAlpha":c["video"]["a"]["value"],"separate":separate,"format":vi["format"],"exists":if vp.is_some(){&vi["exists"]}else{&au["exists"]}}));
            }
        }
    }
    let decks: Vec<Value> = ds
        .iter()
        .map(|v| json!({"id":v["id"],"name":v["name"]["value"],"closed":v["closed"]}))
        .collect();
    Ok(
        json!({"rows":list,"composition":comp["name"]["value"],"deckId":d["id"],"deck":d["name"]["value"],"decks":decks,"playing":playing}),
    )
}
pub fn scan(a: &Value) -> R {
    Ok(snapshot(&api(a, "", None)?)?["rows"].take())
}
pub fn library(a: &Value) -> R {
    let mut home = snapshot(&api(a, "", None)?)?;
    let product = api(a, "@product", None)?;
    home["product"] = product;
    if a["all"] != true {
        return Ok(home);
    }
    if home["playing"] != false {
        return Err("Đang phát hoặc xem trước. Dừng các clip trước khi quét toàn bộ.".into());
    }
    let first = home["deckId"].as_u64().ok_or("Thiếu ID deck")?;
    let decks = home["decks"].as_array().unwrap().clone();
    let mut last = first;
    let select = |id: u64| -> R {
        api(a, &format!("/decks/by-id/{id}/select"), Some(""))?;
        // Arena can publish selected=true before swapping the clip grid.
        // Require two consistent reads and reject a stale copy of the previous deck.
        let mut previous = None;
        for _ in 0..10 {
            std::thread::sleep(Duration::from_millis(260));
            let current = snapshot(&api(a, "", None)?)?;
            if current["composition"] != home["composition"] || current["playing"] != false {
                return Err("Show thay đổi hoặc có clip phát khi chuyển deck".into());
            }
            if current["deckId"] != id {
                previous = None;
                continue;
            }
            let ids = |v: &Value| {
                v["rows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|s| s["id"].as_u64())
                    .collect::<Vec<_>>()
            };
            let grid = ids(&current);
            if id == first && grid != ids(&home) {
                previous = None;
                continue;
            }
            if previous.as_ref() == Some(&grid) {
                return Ok(current);
            }
            previous = Some(grid);
        }
        Err("Chuyển deck quá thời gian".into())
    };
    let mut rows = vec![];
    let outcome = (|| -> Result<(), String> {
        for d in decks {
            let id = d["id"].as_u64().ok_or("Thiếu ID deck")?;
            if id == first {
                continue;
            }
            let safe = snapshot(&api(a, "", None)?)?;
            if safe["playing"] != false
                || safe["deckId"] != last
                || safe["composition"] != home["composition"]
            {
                return Err("Arena đã đổi trạng thái, dừng quét.".into());
            }
            last = id;
            let result = select(id)?;
            if result["composition"] != home["composition"] || result["playing"] != false {
                return Err("Dừng quét vì show thay đổi hoặc có clip phát".into());
            }
            for row in result["rows"].as_array().unwrap() {
                if home["rows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .chain(rows.iter())
                    .any(|s| s["id"] == row["id"])
                {
                    return Err("Deck chưa tải xong, gặp ID clip trùng. Hãy quét lại.".into());
                }
                rows.push(row.clone());
            }
        }
        Ok(())
    })();
    if last != first {
        let cur = snapshot(&api(a, "", None)?)?;
        if cur["deckId"] == last
            && cur["composition"] == home["composition"]
            && cur["playing"] == false
        {
            let restored = select(first)?;
            if restored["composition"] != home["composition"] {
                return Err("Show đã thay đổi".into());
            }
            home["rows"] = restored["rows"].clone();
        } else if cur["deckId"] != first {
            return Err("Đã dừng quét. Kiểm tra deck hiện tại trong Arena.".into());
        }
    }
    outcome?;
    home["rows"].as_array_mut().unwrap().extend(rows);
    Ok(home)
}
pub fn state(a: &Value) -> R {
    let id = a["id"].as_u64().ok_or("Thiếu ID")?;
    let c = api(a, &format!("/clips/by-id/{id}"), None)?;
    if c["id"] != id {
        return Err("Sai ID clip".into());
    }
    Ok(
        json!({"live":!stopped(&c),"path":video(&c),"state":c["connected"]["value"],"audio":c["audio"]["fileinfo"]["path"]}),
    )
}
pub fn stamp(p: &Path) -> Result<String, String> {
    let m = fs::metadata(p).map_err(|_| format!("Không tìm thấy {}", p.display()))?;
    if !m.is_file() {
        return Err("Nguồn không phải file".into());
    }
    Ok(format!("{}-{:?}", m.len(), m.modified()))
}
fn settings_diff(before: &Value, after: &Value) -> Vec<String> {
    fn compare(a: &Value, b: &Value, path: &str, out: &mut Vec<String>) {
        match (a, b) {
            (Value::Object(left), Value::Object(right)) => {
                for (key, v) in left {
                    if matches!(key.as_str(), "id" | "view" | "options" | "valuetype") {
                        continue;
                    }
                    let field = format!("{path}/{key}");
                    if matches!(
                        field.as_str(),
                        "/connected"
                            | "/selected"
                            | "/thumbnail"
                            | "/video/description"
                            | "/audio/description"
                            | "/video/fileinfo"
                            | "/audio/fileinfo"
                            | "/transport/position/value"
                    ) {
                        continue;
                    }
                    compare(v, right.get(key).unwrap_or(&Value::Null), &field, out);
                }
            }
            (Value::Array(l), Value::Array(r)) if l.len() == r.len() => {
                for (i, (x, y)) in l.iter().zip(r).enumerate() {
                    compare(x, y, &format!("{path}/{i}"), out)
                }
            }
            (Value::Number(x), Value::Number(y))
                if (x.as_f64().unwrap_or_default() - y.as_f64().unwrap_or_default()).abs()
                    <= 1e-6 => {}
            _ if a == b => {}
            _ => out.push(path.into()),
        }
    }
    let mut changed = Vec::new();
    compare(before, after, "", &mut changed);
    changed
}
fn selected(a: &Value) -> Result<u64, String> {
    api(a, "/clips/selected", None)?["id"]
        .as_u64()
        .filter(|id| *id > 0)
        .ok_or("Chưa xác định được ô đang chọn".into())
}
fn verify_open(a: &Value, id: u64, prior: u64, endpoint: &str, before: &Value) -> R {
    // /open selects the opened clip. Only undo that specific selection.
    // A third selection belongs to the operator and must take precedence.
    let mut restored = false;
    let mut renamed = false;
    for _ in 0..24 {
        std::thread::sleep(Duration::from_millis(100));
        let after = api(a, endpoint, None)?;
        if after["id"] != id {
            return Err("ID ô đã đổi".into());
        }
        if video(&after) != &a["out"] {
            continue;
        }
        if prior != id && !restored && after["selected"]["value"] == true && selected(a)? == id {
            api(a, &format!("/clips/by-id/{prior}/select"), Some(""))?;
            restored = true;
            continue;
        }
        if restored && selected(a)? == id {
            continue;
        }
        if after["video"]["fileinfo"]["exists"] != true
            || !after["video"]["fileinfo"]["format"]
                .as_str()
                .unwrap_or_default()
                .starts_with("DXV 3")
        {
            continue;
        }
        // Only undo a name derived by Arena from the new filename. Leave user edits intact.
        if !renamed
            && before["name"]["value"] != after["name"]["value"]
            && before["name"]["value"].is_string()
            && stopped(&after)
        {
            let dst = Path::new(a["out"].as_str().ok_or("Thiếu đường dẫn")?);
            let generated = [dst.file_name(), dst.file_stem()]
                .into_iter()
                .flatten()
                .any(|part| part.to_str() == after["name"]["value"].as_str());
            if generated {
                let body = json!({"name":before["name"]["value"]}).to_string();
                request(a, endpoint, Some(&body), true)?;
                renamed = true;
                continue;
            }
        }
        let changed = settings_diff(before, &after);
        if !changed.is_empty() {
            return Err(format!(
                "Thông số khác sau khi thay: {}",
                changed.join(", ")
            ));
        }
        if !before["audio"]["fileinfo"]["path"].is_null()
            && after["audio"]["fileinfo"]["path"] != a["out"]
        {
            return Err("Đường âm thanh đã đổi".into());
        }
        return Ok(json!(true));
    }
    Err("Không xác minh được file DXV3 hoặc ô đã chọn".into())
}

pub fn replace(a: &Value) -> R {
    let s = &a["slot"];
    let id = s["id"].as_u64().filter(|v| *v > 0).ok_or("Thiếu ID")?;
    let source = a["path"].as_str().ok_or("Thiếu nguồn")?;
    let dst = Path::new(a["out"].as_str().ok_or("Thiếu đích")?);
    let url = tauri::Url::from_file_path(dst).map_err(|_| "Sai đường dẫn")?;
    if stamp(Path::new(source))? != a["stamp"] || stamp(dst)? != a["verified"] {
        return Err("File đã thay đổi".into());
    }
    let slots = scan(a)?;
    let now = slots
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == id)
        .ok_or("Chờ đúng deck")?;
    if ["composition", "deckId", "layer", "column", "path"]
        .iter()
        .any(|k| now[*k] != s[*k])
        || now["path"] != source
        || !now["deckId"].is_number()
        || !now["composition"].is_string()
    {
        return Err("Ô hoặc show đã thay đổi".into());
    }
    let endpoint = format!("/clips/by-id/{id}");
    if now["live"] != false {
        return Err("Chờ dừng".into());
    }
    let prior = selected(a)?;
    let before = api(a, &endpoint, None)?;
    if !stopped(&before) || before["id"] != id || video(&before) != source {
        return Err("Chờ dừng".into());
    }
    let audio = &before["audio"]["fileinfo"]["path"];
    if audio.is_string() && audio != source {
        return Err("Có đường âm thanh riêng".into());
    }
    if audio.is_string() && a["keepAudio"] != true {
        return Err("Đã xuất không âm thanh, giữ nguyên clip có audio.".into());
    }
    if audio.is_string() {
        let source_ms = before["audio"]["fileinfo"]["duration_ms"]
            .as_f64()
            .unwrap_or_default();
        let output = media::info(dst)?;
        let actual_ms = output["audioDuration"].as_f64().unwrap_or_default() * 1000.;
        if source_ms > 0. && (actual_ms - source_ms).abs() > 0.05 {
            return Err(
                "Thời lượng âm thanh không trùng Arena. Giữ nguyên ô, hãy xuất lại.".into(),
            );
        }
        let fresh = api(a, &endpoint, None)?;
        if fresh["id"] != id
            || !stopped(&fresh)
            || video(&fresh) != source
            || fresh["audio"]["fileinfo"]["path"] != source
            || fresh["selected"] != before["selected"]
            || !settings_diff(&before, &fresh).is_empty()
        {
            return Err("Chờ trạng thái clip ổn định".into());
        }
    }
    if before["selected"]["value"] != json!(prior == id) {
        return Err("Chờ lựa chọn ổn định".into());
    }
    if let Some(token) = a["token"].as_str() {
        if media::is_cancelled(token) {
            return Err("Đã huỷ".into());
        }
    }
    // Once submitted, a lost response must not cause an automatic retry.
    api(a, &format!("{endpoint}/open"), Some(url.as_str()))
        .map_err(|_| "Kiểm tra lại ô trong Arena")?;
    verify_open(a, id, prior, &endpoint, &before)
        .map_err(|e| format!("Kiểm tra lại ô trong Arena · {e}"))
}
#[test]
fn read_show() {
    if let Ok(p) = std::env::var("HS_SHOW") {
        let v = avc(Path::new(&p)).unwrap();
        println!("{} slots", v.as_array().unwrap().len());
        assert!(v[0]["path"].is_string());
    }
    assert!(!stopped(&json!({})));
}
#[test]
fn rest_guard() {
    use std::io::{BufRead, BufReader, Read, Write};
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("source.mp4");
    let out = d.path().join("đèn 1.mov");
    fs::write(&src, "source").unwrap();
    fs::write(&out, "verified").unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let mut a = json!({"host":"127.0.0.1","port":port,"path":src,"stamp":stamp(&src).unwrap(),"out":out,"verified":stamp(&out).unwrap()});
    let server = std::thread::spawn(move || {
        for route in [
            "",
            "",
            "/clips/selected",
            "/clips/by-id/17",
            "",
            "",
            "/clips/selected",
            "/clips/by-id/17",
            "/clips/by-id/17/open",
            "/clips/by-id/17",
            "/clips/selected",
            "/clips/by-id/11/select",
            "/clips/by-id/17",
            "/clips/selected",
            "/clips/by-id/17",
            "/clips/by-id/17",
            "/clips/selected",
        ]
        .iter()
        .enumerate()
        {
            let (step, route) = route;
            let (mut sock, _) = listener.accept().unwrap();
            let mut r = BufReader::new(&sock);
            let mut line = String::new();
            r.read_line(&mut line).unwrap();
            assert_eq!(
                line.split_whitespace().nth(1).unwrap(),
                format!("/api/v1/composition{route}")
            );
            let mut len = 0;
            loop {
                line.clear();
                r.read_line(&mut line).unwrap();
                if line == "\r\n" {
                    break;
                }
                if let Some(x) = line.strip_prefix("Content-Length: ") {
                    len = x.trim().parse().unwrap()
                }
            }
            let mut body = vec![0; len];
            r.read_exact(&mut body).unwrap();
            if step == 14 {
                assert_eq!(
                    serde_json::from_slice::<Value>(&body).unwrap(),
                    json!({"name":"đèn gốc"})
                );
            } else if step == 8 {
                assert_eq!(
                    String::from_utf8(body).unwrap(),
                    tauri::Url::from_file_path(&out).unwrap().as_str()
                )
            } else {
                assert_eq!(len, 0)
            }
            let state = if step == 3 {
                json!({"index":3,"value":"Connected"})
            } else {
                json!({"index":1,"value":"Disconnected"})
            };
            let clip = if *route == "/clips/selected" {
                json!({"id":if step==10{17}else{11}})
            } else {
                json!({"id":17,"name":{"value":if (9..=13).contains(&step){"đèn 1"}else{"đèn gốc"}},"selected":{"value":step==9},"connected":state,"video":{"fileinfo":{"exists":true,"format":"DXV 3.0","path":if step>=9{&out}else{&src}}}})
            };
            let data=if route.is_empty(){json!({"name":{"value":"test"},"decks":[{"id":8,"name":{"value":"Deck"},"selected":{"value":true}}],"layers":[{"clips":[clip]}]})}else{clip}.to_string();
            write!(
                sock,
                "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
                data.len(),
                data
            )
            .unwrap();
        }
    });
    a["slot"] = scan(&a).unwrap()[0].clone();
    assert_eq!(replace(&a).unwrap_err(), "Chờ dừng");
    a["slot"]["column"] = json!(3);
    assert!(replace(&a).unwrap_err().contains("thay đổi"));
    a["slot"]["column"] = json!(1);
    assert_eq!(replace(&a).unwrap(), true);
    server.join().unwrap();
    a["verified"] = json!("unverified");
    assert!(replace(&a).is_err());
}

#[test]
fn nested_settings() {
    let old = json!({"transport":{"position":{"in":300,"out":880,"value":325},"controls":{"speed":{"value":0.75}}},"video":{"effects":[{"params":{"Position X":{"value":57}}}],"opacity":{"value":0.67}}});
    let mut new = old.clone();
    new["transport"]["position"]["value"] = json!(850);
    assert!(settings_diff(&old, &new).is_empty());
    new["video"]["effects"][0]["params"]["Position X"]["value"] = json!(5);
    new["video"]["opacity"]["value"] = json!(1.0);
    new["transport"]["controls"]["speed"]["value"] = json!(1.0);
    new["transport"]["position"]["in"] = json!(0);
    assert_eq!(settings_diff(&old, &new).len(), 4);
    for index in [0, 2, 3, 4] {
        assert!(!stopped(
            &json!({"connected":{"value":"Disconnected","index":index}})
        ))
    }
}

#[test]
fn local_read_only() {
    if std::env::var_os("HS_READ_LOCAL").is_none() {
        return;
    }
    let start = std::time::Instant::now();
    let live = library(&json!({"host":"127.0.0.1","port":8080})).unwrap();
    println!(
        "scan {:?} {} rows, playing {}",
        start.elapsed(),
        live["rows"].as_array().unwrap().len(),
        live["playing"]
    );
    assert!(live["composition"].is_string());
}

#[test]
fn offline_tracks() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("tracks.avc");
    fs::write(&path,r#"<Composition><Deck uniqueId="1"><Clip uniqueId="81"><PreloadData><AudioFile value="song.wav"/></PreloadData></Clip><Clip uniqueId="82"><PreloadData><AudioFile value="song.wav"/><VideoFile value="video.mov"/></PreloadData></Clip></Deck></Composition>"#).unwrap();
    let r = avc(&path).unwrap();
    assert_eq!(r.as_array().unwrap().len(), 2);
    assert_eq!(r[0]["audioOnly"], true);
    assert_eq!(r[1]["separate"], true);
    assert_eq!(r[1]["path"], json!(folder.path().join("video.mov")));
}
