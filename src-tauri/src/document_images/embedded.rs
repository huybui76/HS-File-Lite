use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::Command;

use image::{ImageFormat, ImageReader};

use super::{load_image, poppler, problem, run, Document, PixelSize, Result};

pub(super) struct Asset {
    pub path: PathBuf,
    pub size: PixelSize,
    pub extension: &'static str,
}

fn raster_asset(path: PathBuf) -> Result<Option<Asset>> {
    let reader = ImageReader::open(&path)
        .map_err(problem)?
        .with_guessed_format()
        .map_err(problem)?;
    let Some(format) = reader.format() else {
        return Ok(None);
    };
    let extension = match format {
        ImageFormat::Png => Some("png"),
        ImageFormat::Jpeg => Some("jpg"),
        ImageFormat::Tiff => Some("tiff"),
        ImageFormat::Bmp | ImageFormat::Gif | ImageFormat::Ico | ImageFormat::WebP => None,
        _ => return Ok(None),
    };
    let (width, height) = reader.into_dimensions().map_err(problem)?;
    let size = PixelSize { width, height };
    if let Some(extension) = extension {
        return Ok(Some(Asset {
            path,
            size,
            extension,
        }));
    }
    let converted = path.with_extension("png");
    load_image(&path)?
        .save_with_format(&converted, ImageFormat::Png)
        .map_err(problem)?;
    Ok(Some(Asset {
        path: converted,
        size,
        extension: "png",
    }))
}

fn office_images(document: &Document, dir: &Path) -> Result<Vec<Asset>> {
    let folder = if document.extension == "docx" {
        "word/media/"
    } else {
        "ppt/media/"
    };
    let mut archive =
        zip::ZipArchive::new(File::open(&document.source).map_err(problem)?).map_err(problem)?;
    let mut result = Vec::new();
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(problem)?;
        if !entry.is_file() || !entry.name().starts_with(folder) {
            continue;
        }
        let path = dir.join(format!("office-{index:05}.bin"));
        let mut output = File::create(&path).map_err(problem)?;
        const MAX_BYTES: u64 = 256 * 1024 * 1024;
        if io::copy(&mut (&mut entry).take(MAX_BYTES + 1), &mut output).map_err(problem)?
            > MAX_BYTES
        {
            return Err("Tài liệu có ảnh nhúng vượt quá 256 MB.".into());
        }
        if let Some(asset) = raster_asset(path)? {
            result.push(asset);
        }
    }
    Ok(result)
}

fn pdf_images(document: &Document, dir: &Path) -> Result<Vec<Asset>> {
    let tool = poppler("pdfimages")?;
    let pdf = document.pdf();
    let report = run(
        Command::new(&tool).arg("-list").arg(&pdf),
        dir,
        "Đọc ảnh nhúng PDF",
    )?;
    let entries: Vec<_> = report
        .lines()
        .filter_map(|line| {
            let mut columns = line.split_ascii_whitespace();
            let page: usize = columns.next()?.parse().ok()?;
            let index: usize = columns.next()?.parse().ok()?;
            Some((page, index, columns.next()?))
        })
        .collect();
    if !entries.iter().any(|entry| entry.2 == "image") {
        return Ok(Vec::new());
    }
    let prefix = dir.join("pdf");
    run(
        Command::new(tool).args(["-png", "-j"]).arg(pdf).arg(prefix),
        dir,
        "Tách ảnh nhúng PDF",
    )?;
    let path_for = |index| -> Result<PathBuf> {
        ["png", "jpg"]
            .into_iter()
            .map(|ext| dir.join(format!("pdf-{index:03}.{ext}")))
            .find(|path| path.is_file())
            .ok_or_else(|| "Thiếu ảnh đầu ra từ PDF.".into())
    };

    let mut assets = Vec::new();
    for (row, &(page, index, kind)) in entries.iter().enumerate() {
        if kind != "image" {
            continue;
        }
        let mut path = path_for(index)?;
        if let Some(&(mask_page, mask_index, "mask" | "smask")) = entries.get(row + 1) {
            if mask_page == page && mask_index == index + 1 {
                let mut color = load_image(&path)?.to_rgba8();
                let alpha = load_image(&path_for(mask_index)?)?.to_luma8();
                let alpha = if alpha.dimensions() == color.dimensions() {
                    alpha
                } else {
                    image::imageops::resize(
                        &alpha,
                        color.width(),
                        color.height(),
                        image::imageops::FilterType::Triangle,
                    )
                };
                for (pixel, alpha) in color.pixels_mut().zip(alpha.pixels()) {
                    pixel.0[3] = alpha.0[0];
                }
                path = dir.join(format!("pdf-alpha-{index:03}.png"));
                color.save(&path).map_err(problem)?;
            }
        }
        if let Some(asset) = raster_asset(path)? {
            assets.push(asset);
        }
    }
    Ok(assets)
}

pub(super) fn collect(document: &Document) -> Result<Vec<Asset>> {
    let dir = document.work.path().join("images");
    fs::create_dir(&dir).map_err(problem)?;
    match document.extension.as_str() {
        "docx" | "pptx" => office_images(document, &dir),
        "pdf" => pdf_images(document, &dir),
        _ => Err("DOC/PPT đời cũ hỗ trợ xuất nguyên trang. Để tách ảnh, lưu thành DOCX/PPTX từ Office rồi mở lại.".into()),
    }
}
