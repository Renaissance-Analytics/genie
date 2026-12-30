//! THE RELEASE A BUILD BELONGS TO (Tynn #1532): the version a person knows, `2.0.0-beta.70`, where `2026.12.29-1` is the build's.
//! No signed manifest names it. Every installed host and client carries it, in the app's own package.json; an installer
//! carries that file beside its packages (scripts/track-packages.mjs `hostPackageJson`), held to the hash the host's signed
//! manifest has for it. It is words for a person and nothing else: what is newer is decided by the builds.

use crate::layout::{Roots, Track};
use crate::manifest::{sha256_hex, Manifest};
use serde_json::Value;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// The app's package.json in the host's package, and the name an installer has it under.
pub const IN_HOST: &str = "app/package.json";
pub const BESIDE_PACKAGES: &str = "host-package.json";
/// Larger than any of these is, and small enough to read whole.
const MOST: u64 = 16 * 1024 * 1024;

/// A build, and its release version where that is known.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    pub build: String,
    pub release: Option<String>,
}

impl Version {
    /// As it is named by itself.
    pub fn name(&self) -> &str {
        self.release.as_deref().unwrap_or(&self.build)
    }
    /// As it is named next to `other`: with its build too when both are of the same release.
    pub fn beside(&self, other: &Version) -> String {
        match &self.release {
            Some(r) if other.release.as_ref() == Some(r) => format!("{r} ({})", self.build),
            _ => self.name().to_string(),
        }
    }
}

fn version_in(package_json: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(package_json).ok()?;
    let said = v["version"].as_str()?;
    let numbers = said.split('-').next().unwrap_or_default();
    let plain = said.len() <= 40 && said.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    let three = numbers.split('.').count() == 3 && numbers.split('.').all(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()));
    (plain && three).then(|| said.to_string())
}

/// The package.json at the top of an asar: four numbers (the last one the length of the list of files), the list, the files.
fn package_json_of_asar(asar: &Path) -> Option<Vec<u8>> {
    let mut f = std::fs::File::open(asar).ok()?;
    let mut head = [0u8; 16];
    f.read_exact(&mut head).ok()?;
    let number = |at: usize| u64::from(u32::from_le_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]));
    let (files_from, length) = (8 + number(4), number(12));
    if length > MOST {
        return None;
    }
    let mut list = vec![0u8; length as usize];
    f.read_exact(&mut list).ok()?;
    let list: Value = serde_json::from_slice(&list).ok()?;
    let entry = &list["files"]["package.json"];
    let size = entry["size"].as_u64().filter(|s| *s <= MOST)?;
    let offset: u64 = entry["offset"].as_str()?.parse().ok()?;
    f.seek(SeekFrom::Start(files_from.checked_add(offset)?)).ok()?;
    let mut data = vec![0u8; size as usize];
    f.read_exact(&mut data).ok()?;
    Some(data)
}

/// The version of `build` as it is installed here: by its host, else by its client.
pub fn installed(roots: &Roots, build: &str) -> Version {
    let host = roots.build_dir(Track::Host, build).and_then(|d| std::fs::read(d.join("app").join("package.json")).ok());
    let release = host.as_deref().and_then(version_in).or_else(|| {
        let client = roots.build_dir(Track::Client, build)?;
        version_in(&package_json_of_asar(&client.join("resources").join("app.asar"))?)
    });
    Version { build: build.to_string(), release }
}

/// The version of `build` as the installer in `from` brings it: by the file its host's checked manifest names.
pub fn brought(from: &Path, build: &str, host: Option<&Manifest>) -> Version {
    let release = host.filter(|m| m.build == build).and_then(|m| {
        let named = m.files.iter().find(|f| f.path == IN_HOST)?;
        let data = std::fs::read(from.join(BESIDE_PACKAGES)).ok()?;
        (sha256_hex(&data) == named.sha256).then(|| version_in(&data)).flatten()
    });
    Version { build: build.to_string(), release }
}
