mod embedded;
mod presentation;
mod media;
mod sizing;
mod staging;

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, GenericImageView, ImageFormat, RgbImage};
use serde::{Deserialize, Serialize};
use sizing::{PageSize, PixelSize, Sizing};
use tauri::{AppHandle, Emitter, Manager, State};
use tempfile::TempDir;

type Result<T> = std::result::Result<T, String>;

#[derive(Serialize)]
pub struct DocumentInfo {
    id: u64,
    pages: Vec<PageSize>,
    page_error: Option<String>,
    report: presentation::Report,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DocumentMode {
    Pages,
    Images,
    Media,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputFormat {
    Png,
    Jpg,
}

impl OutputFormat {
    fn ext(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpg => "jpg",
        }
    }

    fn image_format(self) -> ImageFormat {
        match self {
            Self::Png => ImageFormat::Png,
            Self::Jpg => ImageFormat::Jpeg,
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
pub struct ExportSettings {
    mode: DocumentMode,
    sizing: Sizing,
    format: OutputFormat,
}

#[derive(Serialize)]
pub struct DocumentPreview {
    size: PixelSize,
    url: String,
}

#[derive(Clone, Serialize)]
struct ExportProgress {
    id: u64,
    completed: usize,
    total: usize,
}

#[derive(Serialize)]
struct ExportResult {
    directory: String,
    count: usize,
}

#[derive(Serialize)]
pub struct BatchResult {
    count: usize,
    directory: Option<String>,
    errors: Vec<String>,
    cancelled: bool,
}

struct Document {
    report: presentation::Report,
    work: TempDir,
    source: PathBuf,
    stem: String,
    extension: String,
    pages: Result<Vec<PageSize>>,
    images: OnceLock<Result<Vec<embedded::Asset>>>,
    media: OnceLock<Result<media::MediaArchive>>,
}

impl Document {
    fn media(&self) -> Result<&media::MediaArchive> {
        self.media
            .get_or_init(|| media::collect(self))
            .as_ref()
            .map_err(Clone::clone)
    }

    fn pdf(&self) -> PathBuf {
        self.work.path().join("source.pdf")
    }

    fn images(&self) -> Result<&[embedded::Asset]> {
        self.images
            .get_or_init(|| embedded::collect(self))
            .as_deref()
            .map_err(Clone::clone)
    }
}

#[derive(Default)]
pub struct DocumentStore {
    next_id: AtomicU64,
    documents: Mutex<HashMap<u64, Arc<Document>>>,
    exporting: Arc<Mutex<Option<Arc<AtomicBool>>>>,
}

impl DocumentStore {
    pub(crate) fn is_exporting(&self) -> bool {
        self.exporting.lock().unwrap_or_else(|error| error.into_inner()).is_some()
    }

    fn start_export(&self) -> Result<ActiveExport> {
        let mut current = self.exporting.lock().map_err(problem)?;
        if current.is_some() { return Err("Đang có một batch xuất tài liệu.".into()); }
        let cancelled = Arc::new(AtomicBool::new(false));
        *current = Some(cancelled.clone());
        Ok(ActiveExport { current: self.exporting.clone(), cancelled })
    }

    fn get(&self, id: u64) -> Result<Arc<Document>> {
        self.documents
            .lock()
            .map_err(problem)?
            .get(&id)
            .cloned()
            .ok_or_else(|| "Tệp này đã được đóng.".into())
    }
}

struct ActiveExport {
    current: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    cancelled: Arc<AtomicBool>,
}

impl Drop for ActiveExport {
    fn drop(&mut self) {
        *self.current.lock().unwrap_or_else(|error| error.into_inner()) = None;
    }
}

fn staging_registry(app: &AppHandle) -> Result<PathBuf> {
    app.path().app_local_data_dir().map(|path| path.join("document-export-staging")).map_err(problem)
}

pub(crate) fn clean_orphaned_exports(app: &AppHandle) -> Result<()> {
    staging::clean_orphans(&staging_registry(app)?).map_err(problem)
}

fn problem(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn program(name: &str, hints: &[&str]) -> Option<PathBuf> {
    hints
        .iter()
        .map(PathBuf::from)
        .chain(
            std::env::var_os("PATH")
                .into_iter()
                .flat_map(|paths| std::env::split_paths(&paths).collect::<Vec<_>>())
                .filter(|path| path.is_absolute())
                .map(|dir| dir.join(name)),
        )
        .find(|path| path.is_file())
}

fn poppler(name: &str) -> Result<PathBuf> {
    program(
        name,
        &[
            &format!("/opt/homebrew/bin/{name}"),
            &format!("/usr/local/bin/{name}"),
        ],
    )
    .ok_or_else(|| {
        "Cần Poppler để xử lý PDF. Trên macOS có thể cài bằng brew install poppler.".into()
    })
}

fn soffice() -> Result<PathBuf> {
    let user = std::env::var_os("HOME")
        .map(PathBuf::from)
        .map(|home| home.join("Applications/LibreOffice.app/Contents/MacOS/soffice"));
    user.filter(|path| path.is_file())
        .or_else(|| {
            program(
                "soffice",
                &[
                    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
                    "/opt/homebrew/bin/soffice",
                    "/usr/local/bin/soffice",
                ],
            )
        })
        .ok_or_else(|| {
            "Cần LibreOffice để mở Word / PowerPoint. Tệp PDF có thể mở trực tiếp.".into()
        })
}

// Redirect to files so a noisy converter cannot deadlock on an unread pipe.
fn run(command: &mut Command, work: &Path, label: &str) -> Result<String> {
    let mut stdout = tempfile::tempfile_in(work).map_err(problem)?;
    let mut stderr = tempfile::tempfile_in(work).map_err(problem)?;
    let mut child = command
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(stdout.try_clone().map_err(problem)?)
        .stderr(stderr.try_clone().map_err(problem)?)
        .spawn()
        .map_err(|error| format!("{label}: {error}"))?;
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(problem)? {
            break status;
        }
        if start.elapsed() > Duration::from_secs(120) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{label} mất quá nhiều thời gian."));
        }
        std::thread::sleep(Duration::from_millis(15));
    };
    let read = |file: &mut fs::File, limit| -> Result<String> {
        use std::io::{Read, Seek};
        file.rewind().map_err(problem)?;
        let mut bytes = Vec::new();
        file.take(limit).read_to_end(&mut bytes).map_err(problem)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    };
    if !status.success() {
        let report = read(&mut stderr, 4096)?;
        let detail = report
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty() && !line.starts_with("Fontconfig warning:"));
        return Err(match detail {
            Some(detail) => format!("{label}: {detail}"),
            None => format!("{label}: {status}"),
        });
    }
    read(&mut stdout, 16 * 1024 * 1024)
}

fn convert_office(source: &Path, work: &Path, filter: &str) -> Result<()> {
    let profile = tauri::Url::from_directory_path(work.join("office-profile"))
        .map_err(|_| "Không tạo được đường dẫn hồ sơ tạm cho LibreOffice.".to_string())?;
    let profile = format!("-env:UserInstallation={profile}");
    let mut cmd=Command::new(soffice()?);
    presentation::configure(&mut cmd,work)?;
    run(
        cmd
            .current_dir(work)
            .args([
                &profile,
                "--headless",
                "--norestore",
                "--convert-to",
                filter,
                "--outdir",
            ])
            .arg(work)
            .arg(source),
        work,
        "LibreOffice",
    )?;
    Ok(())
}

fn read_page_sizes(pdf: &Path, work: &Path) -> Result<Vec<PageSize>> {
    let tool = poppler("pdfinfo")?;
    let summary = run(Command::new(&tool).arg(pdf), work, "Đọc PDF")?;
    let count: usize = summary
        .lines()
        .find_map(|line| line.strip_prefix("Pages:"))
        .and_then(|value| value.trim().parse().ok())
        .filter(|count| (1..=10000).contains(count))
        .ok_or_else(|| "PDF không có trang đọc được hoặc có quá 10.000 trang.".to_string())?;
    let report = run(
        Command::new(tool)
            .args(["-box", "-f", "1", "-l", &count.to_string()])
            .arg(pdf),
        work,
        "Đọc kích thước PDF",
    )?;
    parse_page_sizes(&report, count)
}

fn parse_page_sizes(report: &str, count: usize) -> Result<Vec<PageSize>> {
    let mut boxes = vec![None; count];
    let mut rotations = vec![0_i32; count];
    for line in report.lines() {
        let fields: Vec<_> = line.split_ascii_whitespace().collect();
        let ["Page", number, label, values @ ..] = fields.as_slice() else {
            continue;
        };
        let Some(index) = number
            .parse::<usize>()
            .ok()
            .filter(|n| (1..=count).contains(n))
        else {
            continue;
        };
        match (*label, values) {
            ("CropBox:", [x0, y0, x1, y1]) => {
                let edges: Vec<f64> = [x0, y0, x1, y1]
                    .into_iter()
                    .filter_map(|v| v.parse().ok())
                    .collect();
                if let [x0, y0, x1, y1] = edges.as_slice() {
                    boxes[index - 1] = Some(PageSize {
                        width: x1 - x0,
                        height: y1 - y0,
                    });
                }
            }
            ("rot:", [angle]) => rotations[index - 1] = angle.parse().unwrap_or(0),
            _ => {}
        }
    }
    boxes
        .into_iter()
        .zip(rotations)
        .map(|(size, angle)| {
            let mut size =
                size.ok_or_else(|| "Không đọc được khung hiển thị của trang PDF.".to_string())?;
            if angle.rem_euclid(180) == 90 {
                std::mem::swap(&mut size.width, &mut size.height);
            }
            Ok(size)
        })
        .collect()
}

#[cfg(test)]
fn prepare(path:&Path)->Result<Document>{prepare_with(path,false)}
fn prepare_with(path: &Path,prefer:bool) -> Result<Document> {
    let extension = path
        .extension()
        .and_then(OsStr::to_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "pdf" | "doc" | "docx" | "ppt" | "pptx") {
        return Err("Chọn tệp PDF, DOC, DOCX, PPT hoặc PPTX.".into());
    }
    if !path.is_absolute() || !path.is_file() {
        return Err("Không tìm thấy tệp nguồn.".into());
    }
    let stem = path
        .file_stem()
        .and_then(OsStr::to_str)
        .unwrap_or("Tai-lieu")
        .to_owned();
    let work = tempfile::Builder::new()
        .prefix("hs-document-")
        .tempdir()
        .map_err(problem)?;
    let source = work.path().join(format!("source.{extension}"));
    fs::copy(path, &source).map_err(problem)?;
    let pdf = work.path().join("source.pdf");
    let mut report=presentation::Report::default();
    let pages = (|| {
        match extension.as_str() {
            "doc" | "docx" => convert_office(&source, work.path(), "pdf:writer_pdf_Export")?,
            "ppt" | "pptx" => return presentation::render(&source,work.path(),prefer,&mut report),
            _ => {}
        }
        if !pdf.is_file() {
            return Err("Không mở được tài liệu. Kiểm tra tệp và mật khẩu bảo vệ.".into());
        }
        read_page_sizes(&pdf, work.path())
    })();
    Ok(Document {
        report,
        work,
        source,
        stem,
        extension,
        pages,
        images: OnceLock::new(),
        media: OnceLock::new(),
    })
}

fn load_image(path: &Path) -> Result<DynamicImage> {
    let reader = image::ImageReader::open(path)
        .map_err(problem)?
        .with_guessed_format()
        .map_err(problem)?;
    let (width, height) = reader.into_dimensions().map_err(problem)?;
    PixelSize { width, height }.validate()?;
    image::ImageReader::open(path)
        .map_err(problem)?
        .with_guessed_format()
        .map_err(problem)?
        .decode()
        .map_err(problem)
}

fn page_image(
    document: &Document,
    index: usize,
    size: PixelSize,
    canvas: PixelSize,
) -> Result<DynamicImage> {
    let render = tempfile::Builder::new()
        .prefix("render-")
        .tempdir_in(document.work.path())
        .map_err(problem)?;
    let prefix = render.path().join("page");
    let number = (index + 1).to_string();
    let width = size.width.to_string();
    let height = size.height.to_string();
    run(
        Command::new(poppler("pdftoppm")?)
            .args([
                "-f",
                &number,
                "-l",
                &number,
                "-singlefile",
                "-cropbox",
                "-png",
                "-scale-dimension-before-rotation",
                "-scale-to-x",
                &width,
                "-scale-to-y",
                &height,
            ])
            .arg(document.pdf())
            .arg(&prefix),
        render.path(),
        "Render trang PDF",
    )?;
    let mut image = load_image(&prefix.with_extension("png"))?;
    if image.dimensions() != (size.width, size.height) {
        image = image.resize_exact(
            size.width,
            size.height,
            image::imageops::FilterType::Lanczos3,
        );
    }
    if size == canvas {
        return Ok(image);
    }
    let mut padded = RgbImage::new(canvas.width, canvas.height);
    image::imageops::replace(
        &mut padded,
        &image.to_rgb8(),
        i64::from((canvas.width - size.width) / 2),
        i64::from((canvas.height - size.height) / 2),
    );
    Ok(DynamicImage::ImageRgb8(padded))
}

fn preview(document: &Document, index: usize, settings: ExportSettings) -> Result<DocumentPreview> {
    let (size, image) = match settings.mode {
        DocumentMode::Pages => {
            let pages = document.pages.as_ref().map_err(Clone::clone)?;
            let page = *pages
                .get(index)
                .ok_or_else(|| "Không tìm thấy trang.".to_string())?;
            let size = settings.sizing.output(page)?;
            let content = settings.sizing.content(page)?;
            let scale = (720.0 / f64::from(size.width.max(size.height))).min(1.0);
            let shrink = |pixels: PixelSize| PixelSize {
                width: (f64::from(pixels.width) * scale).round().max(1.0) as u32,
                height: (f64::from(pixels.height) * scale).round().max(1.0) as u32,
            };
            (
                size,
                page_image(document, index, shrink(content), shrink(size))?,
            )
        }
        DocumentMode::Images => {
            let asset = document
                .images()?
                .get(index)
                .ok_or_else(|| "Không tìm thấy ảnh.".to_string())?;
            (asset.size, load_image(&asset.path)?.thumbnail(720, 720))
        }
        DocumentMode::Media => return Err("Chế độ media hiển thị thông tin tệp.".into()),
    };
    let mut encoded = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut encoded, ImageFormat::Png)
        .map_err(problem)?;
    Ok(DocumentPreview {
        size,
        url: format!(
            "data:image/png;base64,{}",
            STANDARD.encode(encoded.into_inner())
        ),
    })
}

fn export(
    document: &Document,
    settings: ExportSettings,
    directory: &Path,
    output: &Path,
    cancelled: &AtomicBool,
    selection: &[usize],
    mut progress: impl FnMut(usize, usize),
) -> Result<ExportResult> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("Chọn thư mục lưu hợp lệ.".into());
    }
    let pages = match settings.mode {
        DocumentMode::Pages => document.pages.as_ref().map_err(Clone::clone)?.as_slice(),
        _ => &[],
    };
    let images = match settings.mode {
        DocumentMode::Images => document.images()?,
        _ => &[],
    };
    let media = match settings.mode {
        DocumentMode::Media => Some(document.media()?),
        _ => None,
    };
    let count = (if selection.is_empty(){pages.len()}else{pages.iter().enumerate().filter(|(i,_)|selection.contains(i)).count()}) + images.len() + media.map_or(0, |archive| archive.items.len());
    if count == 0 {
        return Err(if media.is_some() {
            "Tệp không có video hoặc âm thanh nhúng có thể xuất.".into()
        } else {
            "Tệp không có ảnh nhúng có thể xuất.".into()
        });
    }
    // Validate every page before starting a batch of mixed page sizes.
    for &page in pages {
        settings.sizing.output(page)?;
        settings.sizing.content(page)?;
    }
    let check_cancel = || {
        if cancelled.load(Ordering::Acquire) { Err("Đã hủy xuất tài liệu.".into()) } else { Ok(()) }
    };
    let stem: String = document.stem.trim_matches('.').chars().take(58).collect();
    let stem = if stem.trim().is_empty() {
        "Tai-lieu"
    } else {
        &stem
    };
    let digits = count.to_string().len().max(3);
    let target = |index: usize, ext: &str| {
        output.join(format!("{stem}_{index:0digits$}.{ext}"))
    };
    progress(0, count);
    let mut rendered=0;
    for (index, &page) in pages.iter().enumerate() {
        if !selection.is_empty()&&!selection.contains(&index){continue}
        check_cancel()?;
        page_image(
            document,
            index,
            settings.sizing.content(page)?,
            settings.sizing.output(page)?,
        )?
        .save_with_format(
            target(index + 1, settings.format.ext()),
            settings.format.image_format(),
        )
        .map_err(problem)?;
        rendered+=1; progress(rendered, count);
    }
    for (index, asset) in images.iter().enumerate() {
        check_cancel()?;
        fs::copy(&asset.path, target(index + 1, asset.extension)).map_err(problem)?;
        progress(index + 1, count);
    }
    if let Some(media) = media {
        media.write(target, |done, total| {
            progress(done, total);
            check_cancel()
        })?;
    }
    check_cancel()?;
    let mut suffix = 1;
    let directory = loop {
        let name = if suffix == 1 {
            stem.to_owned()
        } else {
            format!("{stem} ({suffix})")
        };
        let candidate = directory.join(name);
        match fs::create_dir(&candidate) {
            Ok(()) => break candidate,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => suffix += 1,
            Err(error) => return Err(problem(error)),
        }
    };
    let publish = check_cancel().and_then(|()| fs::rename(output, &directory).map_err(problem));
    if let Err(error) = publish {
        let _ = fs::remove_dir(&directory);
        return Err(error);
    }
    Ok(ExportResult {
        directory: directory.to_string_lossy().into_owned(),
        count,
    })
}

#[tauri::command]
pub async fn document_open(store: State<'_, DocumentStore>, path: String, prefer_powerpoint: Option<bool>) -> Result<DocumentInfo> {
    let document = tauri::async_runtime::spawn_blocking(move || prepare_with(Path::new(&path),prefer_powerpoint.unwrap_or(true)))
        .await
        .map_err(problem)??;
    let id = store.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let info = DocumentInfo {
        id,
        pages: document.pages.as_ref().cloned().unwrap_or_default(),
        report: document.report.clone(),
        page_error: document.pages.as_ref().err().cloned(),
    };
    store
        .documents
        .lock()
        .map_err(problem)?
        .insert(id, Arc::new(document));
    Ok(info)
}

#[tauri::command]
pub async fn document_images_info(
    store: State<'_, DocumentStore>,
    id: u64,
) -> Result<Vec<PixelSize>> {
    let document = store.get(id)?;
    tauri::async_runtime::spawn_blocking(move || {
        Ok(document.images()?.iter().map(|asset| asset.size).collect())
    })
    .await
    .map_err(problem)?
}

#[tauri::command]
pub async fn document_media_info(
    store: State<'_, DocumentStore>,
    id: u64,
) -> Result<Vec<media::MediaItem>> {
    let document = store.get(id)?;
    tauri::async_runtime::spawn_blocking(move || Ok(document.media()?.items.clone()))
        .await
        .map_err(problem)?
}

#[tauri::command]
pub async fn document_preview(
    store: State<'_, DocumentStore>,
    id: u64,
    index: usize,
    settings: ExportSettings,
) -> Result<DocumentPreview> {
    let document = store.get(id)?;
    tauri::async_runtime::spawn_blocking(move || preview(&document, index, settings))
        .await
        .map_err(problem)?
}

fn export_batch(
    documents: &[(u64, Arc<Document>)],
    settings: ExportSettings,
    directory: &Path,
    registry: &Path,
    batch: &ActiveExport,
    selection: &[usize],
    mut progress: impl FnMut(u64, usize, usize),
) -> Result<BatchResult> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err("Chọn thư mục lưu hợp lệ.".into());
    }
    let directory = directory.canonicalize().map_err(problem)?;
    let mut result = BatchResult { count: 0, directory: None, errors: Vec::new(), cancelled: false };
    for (id, document) in documents {
        if batch.cancelled.load(Ordering::Acquire) { break; }
        let staging = staging::Staging::new(registry, &directory)?;
        let exported = export(document, settings, &directory, &staging.output(), &batch.cancelled, selection,
            |completed, total| progress(*id, completed, total));
        // Keep the batch busy until even the cancelled job has no staging left.
        staging.clean()?;
        match exported {
            Ok(exported) => {
                result.count += exported.count;
                result.directory = Some(exported.directory);
            }
            Err(error) if !batch.cancelled.load(Ordering::Acquire) => {
                result.errors.push(format!("{}: {error}", document.stem));
            }
            Err(_) => {}
        }
    }
    result.cancelled = batch.cancelled.load(Ordering::Acquire);
    Ok(result)
}

#[tauri::command]
pub async fn document_export(
    app: AppHandle,
    store: State<'_, DocumentStore>,
    ids: Vec<u64>,
    settings: ExportSettings,
    directory: String,
    selection:Option<Vec<usize>>,
) -> Result<BatchResult> {
    let documents = ids.into_iter().map(|id| store.get(id).map(|document| (id, document)))
        .collect::<Result<Vec<_>>>()?;
    let registry = staging_registry(&app)?;
    let batch = store.start_export()?;
    tauri::async_runtime::spawn_blocking(move || {
        export_batch(&documents, settings, Path::new(&directory), &registry, &batch, selection.as_deref().unwrap_or_default(),
            |id, completed, total| {
                let _ = app.emit("document-image-progress", ExportProgress { id, completed, total });
            })
    })
    .await
    .map_err(problem)?
}

#[tauri::command]
pub fn document_cancel_export(store: State<'_, DocumentStore>) -> Result<()> {
    if let Some(cancelled) = store.exporting.lock().map_err(problem)?.as_deref() {
        cancelled.store(true, Ordering::Release);
    }
    Ok(())
}

#[tauri::command]
pub fn document_close(store: State<'_, DocumentStore>, ids: Vec<u64>) -> Result<()> {
    let mut documents = store.documents.lock().map_err(problem)?;
    for id in ids {
        documents.remove(&id);
    }
    Ok(())
}

#[tauri::command]
pub fn document_reveal(directory: String) -> Result<()> {
    let path = Path::new(&directory);
    if !path.is_absolute() || !path.is_dir() {
        return Err("Không tìm thấy thư mục ảnh.".into());
    }
    super::convert::reveal_dir(&directory);
    Ok(())
}

#[cfg(test)]
mod tests;

#[tauri::command]
pub async fn slide(store:State<'_,DocumentStore>,id:u64,index:usize,edge:u32,op:String)->Result<serde_json::Value>{
 let doc=store.get(id)?;
 tauri::async_runtime::spawn_blocking(move||{
 let dir=doc.work.path();
 match op.as_str(){
 "layout"=>doc.media()?.layout(),
 "track"=>Ok(serde_json::json!(doc.media()?.track(index,dir)?)),
 "render"=>{
  let p=dir.join(format!("slide-{index}-{edge}.png"));
  if !p.is_file(){
   let page=*doc.pages.as_ref().map_err(Clone::clone)?.get(index).ok_or("Thiếu trang")?;
   let size=Sizing::LongEdge{pixels:edge}.output(page)?;
   let f=tempfile::NamedTempFile::new_in(dir).map_err(problem)?;
   page_image(&doc,index,size,size)?.save_with_format(f.path(),ImageFormat::Png).map_err(problem)?;
   f.persist(&p).map_err(problem)?;
  }
  Ok(serde_json::json!(p))
 },
 _=>Err("Lệnh không hợp lệ".to_owned())
 }
 }).await.map_err(problem)?
}
