use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize)]
pub struct PageSize {
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct PixelSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Sizing {
    LongEdge { pixels: u32 },
    Dpi { dpi: u32 },
    Canvas { width: u32, height: u32 },
}

impl PixelSize {
    pub fn validate(self) -> Result<Self, String> {
        if self.width == 0
            || self.height == 0
            || self.width > 16_384
            || self.height > 16_384
            || u64::from(self.width) * u64::from(self.height) > 48_000_000
        {
            return Err(
                "Kích thước cần nằm trong 1–16384 px mỗi cạnh và tối đa 48 megapixel.".into(),
            );
        }
        Ok(self)
    }
}

impl Sizing {
    pub fn output(self, page: PageSize) -> Result<PixelSize, String> {
        match self {
            Self::Canvas { width, height } => PixelSize { width, height }.validate(),
            _ => self.content(page),
        }
    }

    pub fn content(self, page: PageSize) -> Result<PixelSize, String> {
        if !page.width.is_finite()
            || !page.height.is_finite()
            || page.width <= 0.0
            || page.height <= 0.0
        {
            return Err("Tài liệu có trang với kích thước không hợp lệ.".into());
        }
        let scale = match self {
            Self::LongEdge { pixels } if pixels > 0 => {
                f64::from(pixels) / page.width.max(page.height)
            }
            Self::Dpi { dpi } if (24..=600).contains(&dpi) => f64::from(dpi) / 72.0,
            Self::Canvas { width, height } => {
                PixelSize { width, height }.validate()?;
                (f64::from(width) / page.width).min(f64::from(height) / page.height)
            }
            _ => return Err("Độ phân giải không hợp lệ.".into()),
        };
        PixelSize {
            width: (page.width * scale).round().max(1.0) as u32,
            height: (page.height * scale).round().max(1.0) as u32,
        }
        .validate()
    }
}
