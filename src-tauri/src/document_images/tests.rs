use std::io::{Cursor, Write};

use image::RgbaImage;

use super::*;

fn export_fixture(
    document: &Document,
    settings: ExportSettings,
    directory: &Path,
    progress: impl FnMut(usize, usize),
) -> Result<ExportResult> {
    let registry = tempfile::tempdir().unwrap();
    let stage = staging::Staging::new(registry.path(), directory)?;
    let result = export(document, settings, directory, &stage.output(), &AtomicBool::new(false), &[], progress);
    stage.clean()?;
    result
}

fn write_pdf(path: &Path, objects: &[&str]) {
    let mut data = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (index, body) in objects.iter().enumerate() {
        offsets.push(data.len());
        writeln!(data, "{} 0 obj\n{body}\nendobj", index + 1).unwrap();
    }
    let table = data.len();
    writeln!(data, "xref\n0 {}\n0000000000 65535 f ", objects.len() + 1).unwrap();
    for offset in offsets {
        writeln!(data, "{offset:010} 00000 n ").unwrap();
    }
    writeln!(
        data,
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{table}\n%%EOF",
        objects.len() + 1
    )
    .unwrap();
    fs::write(path, data).unwrap();
}

fn stream(parameters: &str, content: &str) -> String {
    format!(
        "<< {parameters} /Length {} >>\nstream\n{content}\nendstream",
        content.len()
    )
}

#[test]
#[ignore = "requires Poppler"]
fn pdf_crop_rotation_canvas_and_repeat_export() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("Sơ đồ LED.pdf");
    write_pdf(&source, &[
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /CropBox [20 10 320 210] /Contents 5 0 R >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /CropBox [20 10 320 210] /Rotate 90 /Contents 5 0 R >>",
        &stream("", "1 0 0 rg 20 10 150 200 re f\n0 1 0 rg 170 10 150 200 re f"),
    ]);
    let document = prepare(&source).unwrap();
    let sizes = document.pages.as_ref().unwrap();
    assert_eq!((sizes[0].width, sizes[0].height), (300.0, 200.0));
    assert_eq!((sizes[1].width, sizes[1].height), (200.0, 300.0));
    let settings = || ExportSettings {
        mode: DocumentMode::Pages,
        sizing: Sizing::Canvas {
            width: 1920,
            height: 1080,
        },
        format: OutputFormat::Png,
    };
    let preview = preview(&document, 1, settings()).unwrap();
    assert_eq!(
        preview.size,
        PixelSize {
            width: 1920,
            height: 1080
        }
    );
    assert!(preview.url.starts_with("data:image/png;base64,"));
    let mut events = Vec::new();
    let result = export_fixture(&document, settings(), temp.path(), |done, total| {
        events.push((done, total))
    })
    .unwrap();
    assert_eq!(result.count, 2);
    assert_eq!(events, [(0, 2), (1, 2), (2, 2)]);
    let folder = Path::new(&result.directory);
    let landscape = load_image(&folder.join("Sơ đồ LED_001.png"))
        .unwrap()
        .to_rgb8();
    let portrait = load_image(&folder.join("Sơ đồ LED_002.png"))
        .unwrap()
        .to_rgb8();
    assert_eq!(landscape.dimensions(), (1920, 1080));
    assert_eq!(portrait.dimensions(), (1920, 1080));
    assert_eq!(landscape.get_pixel(300, 540).0, [255, 0, 0]);
    assert_eq!(landscape.get_pixel(1500, 540).0, [0, 255, 0]);
    assert_eq!(portrait.get_pixel(599, 270).0, [0, 0, 0]);
    assert_eq!(portrait.get_pixel(601, 270).0, [255, 0, 0]);
    assert_eq!(portrait.get_pixel(960, 810).0, [0, 255, 0]);
    let again = export_fixture(&document, settings(), temp.path(), |_, _| {}).unwrap();
    assert_ne!(again.directory, result.directory);
    assert!(folder.join("Sơ đồ LED_002.png").is_file());
}

#[test]
#[ignore = "requires Poppler"]
fn pdf_embedded_image_preserves_pixels_and_alpha() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("alpha.pdf");
    write_pdf(&source, &[
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 360] /Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R >>",
        &stream("", "q 720 0 0 360 0 0 cm /Im Do Q"),
        &stream("/Type /XObject /Subtype /Image /Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /SMask 6 0 R", "FF000000FF00>"),
        &stream("/Type /XObject /Subtype /Image /Width 2 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode", "FF80>"),
    ]);
    let document = prepare(&source).unwrap();
    let assets = document.images().unwrap();
    assert_eq!(assets.len(), 1);
    let rgba = load_image(&assets[0].path).unwrap().to_rgba8();
    assert_eq!(rgba.dimensions(), (2, 1));
    assert_eq!(rgba.get_pixel(0, 0).0, [255, 0, 0, 255]);
    assert_eq!(rgba.get_pixel(1, 0).0, [0, 255, 0, 128]);
}

#[test]
fn office_raster_is_exported_byte_for_byte_at_original_size() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("Ảnh nguồn.pptx");
    let mut original = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(RgbaImage::new(31, 19))
        .write_to(&mut original, ImageFormat::Png)
        .unwrap();
    let bytes = original.into_inner();
    let mut container = zip::ZipWriter::new(fs::File::create(&source).unwrap());
    container
        .start_file(
            "ppt/media/image1.png",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
    container.write_all(&bytes).unwrap();
    container.finish().unwrap();
    let work = tempfile::tempdir().unwrap();
    let document = Document {
        report: Default::default(),
        work,
        source,
        stem: "Ảnh nguồn".into(),
        extension: "pptx".into(),
        pages: Err("fixture contains only an embedded image".into()),
        images: OnceLock::new(),
        media: OnceLock::new(),
    };
    let settings = ExportSettings {
        mode: DocumentMode::Images,
        sizing: Sizing::Canvas {
            width: 1920,
            height: 1080,
        },
        format: OutputFormat::Jpg,
    };
    let result = export_fixture(&document, settings, temp.path(), |_, _| {}).unwrap();
    let asset = Path::new(&result.directory).join("Ảnh nguồn_001.png");
    assert_eq!(fs::read(&asset).unwrap(), bytes);
    assert_eq!(load_image(&asset).unwrap().dimensions(), (31, 19));
}

#[test]
#[ignore = "requires LibreOffice, Poppler and HS_DOCUMENT_FIXTURES"]
fn office_legacy_and_open_xml_convert_to_resolume_frames() {
    let fixture_dir =
        PathBuf::from(std::env::var_os("HS_DOCUMENT_FIXTURES").expect("fixture directory"));
    let destination = tempfile::tempdir().unwrap();
    for extension in ["doc", "docx", "ppt", "pptx"] {
        let document = prepare(&fixture_dir.join(format!("sample.{extension}"))).unwrap();
        let pages = document
            .pages
            .as_ref()
            .unwrap_or_else(|error| panic!("{extension}: {error}"));
        assert_eq!(pages.len(), 1, "{extension}");
        let result = export_fixture(
            &document,
            ExportSettings {
                mode: DocumentMode::Pages,
                sizing: Sizing::Canvas {
                    width: 1920,
                    height: 1080,
                },
                format: OutputFormat::Jpg,
            },
            destination.path(),
            |_, _| {},
        )
        .unwrap();
        let file = Path::new(&result.directory).join("sample_001.jpg");
        assert_eq!(
            load_image(&file).unwrap().dimensions(),
            (1920, 1080),
            "{extension}"
        );
        assert_eq!(result.count, 1);
    }
}

#[test]
fn powerpoint_media_export_keeps_video_and_audio_bytes() {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("show.pptx");
    let mut zip = zip::ZipWriter::new(fs::File::create(&source).unwrap());
    for (name, bytes) in [
        ("ppt/media/clip.mp4", &b"test video"[..]),
        ("ppt/media/music.wav", &b"test audio"[..]),
        ("ppt/media/preview.png", &b"poster"[..]),
    ] {
        zip.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
    let document = prepare(&source).unwrap();
    let settings = ExportSettings {
        mode: DocumentMode::Media,
        sizing: Sizing::LongEdge { pixels: 1920 },
        format: OutputFormat::Png,
    };
    let result = export_fixture(&document, settings, root.path(), |_, _| {}).unwrap();
    assert_eq!(result.count, 2);
    let output = Path::new(&result.directory);
    assert_eq!(
        fs::read(output.join("show_001.mp4")).unwrap(),
        b"test video"
    );
    assert_eq!(
        fs::read(output.join("show_002.wav")).unwrap(),
        b"test audio"
    );
}

#[test]
fn u06_cancellation_discards_incomplete_staging_and_stops_remaining_jobs() {
    let root = tempfile::tempdir().unwrap();
    let destination = root.path().join("output");
    let registry = root.path().join("registry");
    fs::create_dir(&destination).unwrap();
    let source = root.path().join("batch.pptx");
    let mut zip = zip::ZipWriter::new(fs::File::create(&source).unwrap());
    for item in ["one.mp4", "two.wav"] {
        zip.start_file(format!("ppt/media/{item}"), zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"fixture").unwrap();
    }
    zip.finish().unwrap();
    let document = Arc::new(prepare(&source).unwrap());
    let store = DocumentStore::default();
    let batch = store.start_export().unwrap();
    let mut progress = Vec::new();
    let result = export_batch(
        &[(1, document.clone()), (2, document)],
        ExportSettings { mode: DocumentMode::Media, sizing: Sizing::LongEdge { pixels: 1920 }, format: OutputFormat::Png },
        &destination, &registry, &batch, &[],
        |id, completed, total| {
            assert!(store.is_exporting());
            assert!(store.start_export().is_err());
            progress.push((id, completed, total));
            if completed == 1 { batch.cancelled.store(true, Ordering::Release); }
        },
    ).unwrap();
    assert!(result.cancelled);
    assert_eq!(result.count, 0);
    assert_eq!(progress, [(1, 0, 2), (1, 1, 2)]);
    assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);
    assert_eq!(fs::read_dir(&registry).unwrap().count(), 0);
    drop(batch);
    assert!(!store.is_exporting());
}

#[test]
fn u06_startup_cleans_only_marked_unlocked_staging() {
    let root = tempfile::tempdir().unwrap();
    let registry = root.path().join("registry");
    let destination = root.path().join("output");
    fs::create_dir(&destination).unwrap();
    let abandoned = staging::Staging::new(&registry, &destination).unwrap();
    let abandoned_path = abandoned.output().parent().unwrap().to_owned();
    fs::write(abandoned.output().join("partial.png"), "fixture").unwrap();
    drop(abandoned); // Release the process lock without running normal cleanup.

    let active = staging::Staging::new(&registry, &destination).unwrap();
    let unmarked = staging::Staging::new(&registry, &destination).unwrap();
    let unmarked_path = unmarked.output().parent().unwrap().to_owned();
    fs::remove_file(unmarked_path.join(".hs-control-document-export")).unwrap();
    drop(unmarked);
    let unrelated = destination.join(".hs-export-unrelated");
    fs::create_dir(&unrelated).unwrap();
    fs::write(unrelated.join(".hs-control-document-export"), ".hs-export-unrelated").unwrap();

    staging::clean_orphans(&registry).unwrap();
    assert!(!abandoned_path.exists());
    assert!(active.output().is_dir());
    assert!(unmarked_path.is_dir());
    assert!(unrelated.is_dir());
    active.clean().unwrap();
}
