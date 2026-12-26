use super::*;
use std::collections::{BTreeSet, HashSet};
use std::io::Read;

#[derive(Default, Clone, Serialize)]
pub(super) struct Report {
    renderer: String,
    notice: String,
    missing: Vec<String>,
    bundled: Vec<String>,
}

fn pack() -> PathBuf {
    let dir = std::env::current_exe()
        .unwrap_or_default()
        .parent()
        .unwrap_or(Path::new("."))
        .join("../Resources/show-fonts");
    if dir.is_dir() {
        dir
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("show-fonts")
    }
}

pub(super) fn configure(cmd: &mut Command, work: &Path) -> Result<()> {
    // The private profile belongs to this import. No user font or Office settings are changed.
    let fonts = work.join("office-profile/user/fonts");
    fs::create_dir_all(&fonts).map_err(problem)?;
    if let Ok(entries) = fs::read_dir(pack()) {
        for entry in entries.flatten() {
            if matches!(
                entry.path().extension().and_then(OsStr::to_str),
                Some("otf" | "ttf" | "ttc")
            ) {
                let link = fonts.join(entry.file_name());
                #[cfg(unix)]
                if !link.exists() {
                    std::os::unix::fs::symlink(entry.path(), link).map_err(problem)?;
                }
            }
        }
    }
    let cfg = work.join("hs-fonts.conf");
    let mut xml = String::from("<?xml version=\"1.0\"?><fontconfig>");
    for file in [
        "/opt/homebrew/etc/fonts/fonts.conf",
        "/usr/local/etc/fonts/fonts.conf",
        "/etc/fonts/fonts.conf",
    ] {
        if Path::new(file).is_file() {
            xml.push_str(&format!("<include>{file}</include>"));
            break;
        }
    }
    for dir in [
        "/System/Library/Fonts",
        "/Library/Fonts",
        "~/Library/Fonts",
        "/System/Library/AssetsV2/com_apple_MobileAsset_Font7",
        "/Applications/Microsoft PowerPoint.app/Contents/Resources/DFonts",
    ] {
        xml.push_str(&format!("<dir>{dir}</dir>"));
    }
    xml.push_str("<cachedir prefix=\"xdg\">fontconfig</cachedir></fontconfig>");
    fs::write(&cfg, xml).map_err(problem)?;
    cmd.env("FONTCONFIG_FILE", cfg);
    Ok(())
}

fn inventory(work: &Path) -> Result<HashSet<String>> {
    let mut list = Command::new(poppler("fc-list")?);
    configure(&mut list, work)?;
    let text = run(list.args(["-f", "%{family}\\n"]), work, "Fontconfig")?;
    let mut names: HashSet<_> = text
        .lines()
        .flat_map(|l| l.split(','))
        .map(|x| x.trim().to_lowercase())
        .collect();
    if names.is_empty() {
        return Err("Không đọc được danh sách phông chữ".into());
    }
    let resources = soffice()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("../Resources/fonts/truetype")));
    if resources.is_some_and(|d| d.join("DejaVuSans.ttf").exists()) {
        names.insert("dejavu sans".into());
    }
    Ok(names)
}

fn fonts(path: &Path) -> Result<(BTreeSet<String>, usize)> {
    use quick_xml::events::Event;
    let mut z = zip::ZipArchive::new(fs::File::open(path).map_err(problem)?).map_err(problem)?;
    let mut required = BTreeSet::new();
    let mut theme = HashMap::new();
    let mut embedded = HashSet::new();
    let mut count = 0;
    let mut remaining = 128 * 1024 * 1024u64;
    for i in 0..z.len() {
        let file = z.by_index(i).map_err(problem)?;
        let name = file.name();
        let is_theme = name.starts_with("ppt/theme/theme");
        let manifest = name == "ppt/presentation.xml";
        let slide = name.starts_with("ppt/slides/slide");
        if !name.ends_with(".xml") || !(is_theme || manifest || slide) {
            continue;
        }
        remaining = remaining
            .checked_sub(file.size())
            .ok_or("Tài liệu quá lớn để kiểm tra font")?;
        let mut buf = vec![];
        file.take(16 * 1024 * 1024)
            .read_to_end(&mut buf)
            .map_err(problem)?;
        let mut reader = quick_xml::Reader::from_reader(buf.as_slice());
        let mut group = "";
        loop {
            match reader.read_event().map_err(problem)? {
                Event::Start(e) | Event::Empty(e) => {
                    let tag = e.local_name();
                    let tag = tag.as_ref();
                    if manifest && tag == "sldId" {
                        count += 1
                    }
                    if is_theme && tag == "majorFont" {
                        group = "+mj";
                    }
                    if is_theme && tag == "minorFont" {
                        group = "+mn";
                    }
                    if !matches!(tag, "latin" | "ea" | "cs" | "sym" | "font") {
                        continue;
                    }
                    let Some(attr) = e
                        .attributes()
                        .flatten()
                        .find(|a| a.key.as_ref() == "typeface")
                    else {
                        continue;
                    };
                    let face = quick_xml::escape::unescape(&attr.value)
                        .map_err(problem)?
                        .trim()
                        .trim_start_matches('@')
                        .to_string();
                    if face.is_empty() {
                        continue;
                    }
                    if slide {
                        required.insert(face);
                    } else if manifest && tag == "font" {
                        embedded.insert(face);
                    } else if is_theme && !group.is_empty() && tag != "font" {
                        theme
                            .entry(format!(
                                "{group}-{}",
                                if tag == "latin" { "lt" } else { tag }
                            ))
                            .or_insert(face);
                    }
                }
                Event::Eof => break,
                _ => {}
            }
        }
    }
    let used = required
        .into_iter()
        .map(|f| theme.get(&f).cloned().unwrap_or(f))
        .filter(|f| !f.starts_with('+') && !embedded.contains(f))
        .collect();
    Ok((used, count))
}

fn inspect(src: &Path, work: &Path, report: &mut Report) -> Result<usize> {
    let path = if src.extension() == Some(OsStr::new("ppt")) {
        convert_office(src, work, "pptx:Impress MS PowerPoint 2007 XML")?;
        work.join("source.pptx")
    } else {
        src.to_owned()
    };
    let (used, n) = fonts(&path)?;
    let installed = inventory(work)?;
    for name in used {
        let key = name.to_lowercase();
        if !installed.contains(&key) {
            let file = match key.as_str() {
                "inter" => "inter400.ttf",
                "noto sans" => "NotoSans-Regular.ttf",
                "noto sans sc" => "notosc400.ttf",
                "noto sans cjk sc" => "NotoSansCJKsc-Regular.otf",
                "noto sans cjk jp" => "NotoSansCJKjp-Regular.otf",
                "noto sans cjk kr" => "NotoSansCJKkr-Regular.otf",
                _ => "unknown",
            };
            if pack().join(file).is_file() {
                report.bundled.push(name)
            } else {
                report.missing.push(name)
            }
        }
    }
    Ok(n)
}

fn native(src: &Path, work: &Path, expected: usize) -> Result<Vec<PageSize>> {
    static EXPORT: Mutex<()> = Mutex::new(());
    let _lock = EXPORT.lock().map_err(problem)?;
    if !Path::new("/Applications/Microsoft PowerPoint.app").exists()
        && !std::env::var_os("HOME").is_some_and(|h| {
            PathBuf::from(h)
                .join("Applications/Microsoft PowerPoint.app")
                .exists()
        })
    {
        return Err("Không tìm thấy PowerPoint".into());
    }
    let name = format!(
        "HS-{}.{}",
        work.file_name().unwrap().to_string_lossy(),
        src.extension().unwrap().to_string_lossy()
    );
    // PowerPoint exports into its own temporary workspace so each import
    // does not require access to a different HS File scratch directory.
    let base = PathBuf::from(std::env::var_os("HOME").ok_or("Thiếu thư mục người dùng")?)
        .join("Library/Containers/com.microsoft.Powerpoint/Data/tmp");
    let temp = tempfile::Builder::new()
        .prefix("hs-ppt-")
        .tempdir_in(base)
        .map_err(problem)?;
    let copy = temp.path().join(&name);
    fs::copy(src, &copy).map_err(problem)?;
    let dest = temp.path().join("native.pdf");
    let result = run(
        Command::new("/usr/bin/osascript")
            .args(["-e", include_str!("render.applescript")])
            .arg(&copy)
            .arg(&dest)
            .arg(&name),
        work,
        "PowerPoint",
    );
    let _ = fs::remove_file(copy);
    let n = result?.trim().parse::<usize>().map_err(problem)?;
    let pages = read_page_sizes(&dest, work)?;
    if pages.len() != n || (expected > 0 && n != expected) {
        return Err("PowerPoint xuất thiếu trang hoặc bỏ qua trang ẩn".into());
    }
    fs::rename(dest, work.join("source.pdf")).map_err(problem)?;
    Ok(pages)
}

pub(super) fn render(
    src: &Path,
    work: &Path,
    prefer: bool,
    report: &mut Report,
) -> Result<Vec<PageSize>> {
    let n = inspect(src, work, report).unwrap_or_else(|_| {
        report.notice = "Không kiểm tra được đầy đủ font.".into();
        0
    });
    if prefer {
        match native(src, work, n) {
            Ok(pages) => {
                report.renderer = "PowerPoint".into();
                return Ok(pages);
            }
            Err(e) => {
                let why = if e.contains("-1743") {
                    "Chưa cấp quyền điều khiển PowerPoint"
                } else if e.contains("trang ẩn") {
                    "PowerPoint bỏ qua trang ẩn"
                } else {
                    "PowerPoint không xuất được PDF"
                };
                report.notice = format!("{} {why}. Đã chuyển sang LibreOffice.", report.notice)
                    .trim()
                    .to_string();
            }
        }
    }
    report.renderer = "LibreOffice".into();
    convert_office(
        src,
        work,
        r#"pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}"#,
    )?;
    read_page_sizes(&work.join("source.pdf"), work)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires local presentation fixtures"]
    fn real_decks() {
        let dir = PathBuf::from(std::env::var_os("HS_FONT_DECKS").unwrap());
        let prefer = std::env::var_os("HS_USE_PPT").is_some();
        for entry in fs::read_dir(dir).unwrap().flatten() {
            let p = entry.path();
            if p.extension() != Some(OsStr::new("pptx"))
                || p.file_name().unwrap().to_string_lossy().starts_with("~$")
            {
                continue;
            }
            let d = prepare_with(&p, prefer).unwrap();
            let (_, n) = fonts(&p).unwrap();
            let info = &d.report;
            println!(
                "{} {} pages={} missing={:?} bundled={:?} {}",
                p.display(),
                info.renderer,
                n,
                info.missing,
                info.bundled,
                info.notice
            );
            assert_eq!(d.pages.as_ref().unwrap().len(), n);
            let out = PathBuf::from(std::env::var_os("HS_PROOF").unwrap());
            fs::copy(
                d.pdf(),
                out.join(p.file_name().unwrap()).with_extension("pdf"),
            )
            .unwrap();
        }
    }
}

#[cfg(test)]
mod scan_tests {
    use super::*;
    #[test]
    fn explicit_and_theme_fonts_ignore_unused_and_embedded() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("fonts.pptx");
        let mut z = zip::ZipWriter::new(fs::File::create(&f).unwrap());
        for (path, data) in [
            (
                "ppt/presentation.xml",
                r#"<p:presentation><p:sldId id="12"/><p:embeddedFont><p:font typeface="Packed"/></p:embeddedFont></p:presentation>"#,
            ),
            (
                "ppt/theme/theme1.xml",
                r#"<a:theme><a:majorFont><a:latin typeface="Title"/></a:majorFont><a:minorFont><a:latin typeface="Unused"/></a:minorFont></a:theme>"#,
            ),
            (
                "ppt/slides/slide1.xml",
                r#"<p:sld><a:latin typeface="+mj-lt"/><a:ea typeface="钉钉进步体"/><a:latin typeface="Packed"/><a:latin typeface="A &amp; B"/></p:sld>"#,
            ),
        ] {
            z.start_file(path, zip::write::SimpleFileOptions::default())
                .unwrap();
            std::io::Write::write_all(&mut z, data.as_bytes()).unwrap();
        }
        z.finish().unwrap();
        let (names, n) = fonts(&f).unwrap();
        assert_eq!(n, 1);
        assert_eq!(
            names,
            BTreeSet::from([
                "A & B".to_string(),
                "Title".to_string(),
                "钉钉进步体".to_string()
            ])
        );
    }
}
