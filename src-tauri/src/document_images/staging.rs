use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

use super::{problem, Result};

const PREFIX: &str = ".hs-export-";
const MARKER: &str = ".hs-control-document-export";

pub(super) struct Staging {
    path: PathBuf,
    receipt: PathBuf,
    _lock: File,
}

impl Staging {
    pub(super) fn new(registry: &Path, destination: &Path) -> Result<Self> {
        fs::create_dir_all(registry).map_err(problem)?;
        let destination = destination.canonicalize().map_err(problem)?;
        let mut receipt = tempfile::Builder::new()
            .prefix(PREFIX)
            .tempfile_in(registry)
            .map_err(problem)?;
        receipt.as_file().lock().map_err(problem)?;
        serde_json::to_writer(receipt.as_file_mut(), &destination).map_err(problem)?;
        receipt.as_file().sync_all().map_err(problem)?;
        let name = receipt
            .path()
            .file_name()
            .ok_or("Thiếu tên thư mục staging.")?;
        let path = destination.join(name);
        fs::create_dir(&path).map_err(problem)?;
        let marker = fs::write(path.join(MARKER), name.as_encoded_bytes())
            .and_then(|_| fs::create_dir(path.join("output")));
        if let Err(error) = marker {
            let _ = fs::remove_dir_all(&path);
            return Err(problem(error));
        }
        let (lock, receipt) = match receipt.keep() {
            Ok(receipt) => receipt,
            Err(error) => {
                let _ = fs::remove_dir_all(&path);
                return Err(problem(error));
            }
        };
        Ok(Self {
            path,
            receipt,
            _lock: lock,
        })
    }

    pub(super) fn output(&self) -> PathBuf {
        self.path.join("output")
    }

    pub(super) fn clean(self) -> Result<()> {
        fs::remove_dir_all(&self.path).map_err(problem)?;
        fs::remove_file(&self.receipt).map_err(problem)
    }
}

pub(super) fn clean_orphans(registry: &Path) -> io::Result<()> {
    if !registry.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(registry)?.flatten() {
        let name = entry.file_name();
        if !name.to_string_lossy().starts_with(PREFIX)
            || !entry.file_type().is_ok_and(|kind| kind.is_file())
        {
            continue;
        }
        let Ok(receipt) = OpenOptions::new().read(true).write(true).open(entry.path()) else {
            continue;
        };
        if receipt.try_lock().is_err() {
            continue;
        }
        let Ok(destination) = serde_json::from_reader::<_, PathBuf>(&receipt) else {
            continue;
        };
        if !destination.is_absolute()
            || destination.canonicalize().ok().as_ref() != Some(&destination)
        {
            continue;
        }
        let stage = destination.join(&name);
        let marker = stage.join(MARKER);
        match fs::symlink_metadata(&stage) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Ok(meta)
                if meta.is_dir()
                    && fs::symlink_metadata(&marker).is_ok_and(|meta| meta.is_file())
                    && fs::read(&marker).is_ok_and(|bytes| bytes == name.as_encoded_bytes()) =>
            {
                if let Err(error) = fs::remove_dir_all(&stage) {
                    eprintln!("document export staging {}: {error}", stage.display());
                    continue;
                }
                eprintln!(
                    "Removed orphaned document export staging {}",
                    stage.display()
                );
            }
            _ => continue,
        }
        let _ = fs::remove_file(entry.path());
    }
    Ok(())
}
