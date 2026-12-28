use crate::layout::Roots;
use std::path::{Path, PathBuf};

pub fn path(roots: &Roots) -> PathBuf {
    roots.code.join("forwarder")
}

pub fn place(_roots: &Roots, _launcher: &Path) -> Result<bool, String> {
    Ok(false)
}

pub fn handed(_args: &[String]) -> Vec<String> {
    Vec::new()
}

pub fn launcher(_roots: &Roots, _installed: Option<PathBuf>) -> Option<PathBuf> {
    None
}
