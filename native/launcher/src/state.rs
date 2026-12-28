//! `state.json`: per track `{current, previous, channel}`, and the install profile. Written to a temporary file in the
//! same folder and renamed over the old one, so a reader sees the old file or the new one, never a torn one.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::layout::Roots;

pub const FORMAT: u32 = 1;

/// `host.current` for a host the launcher adopted but did not start: the single-app install's, at the bridge (L9).
pub const ADOPTED: &str = "adopted";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrackState {
    pub current: Option<String>,
    pub previous: Option<String>,
    pub channel: String,
    /// L6: the client build was just applied by an update and has not yet come up (`updates::watch_client`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub trial: bool,
    /// L6: how many starts of the build on trial ended before it came up, in a row.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub quick_exits: u32,
}

fn is_false(b: &bool) -> bool {
    !*b
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct State {
    pub format: u32,
    pub profile: Option<String>,
    pub tracks: BTreeMap<String, TrackState>,
}

impl State {
    pub fn track(&self, track: &str) -> Option<&TrackState> {
        self.tracks.get(track)
    }
    /// `current` becomes `build`, and the old current becomes `previous`.
    pub fn point(&mut self, track: &str, build: &str, channel: &str) {
        self.format = FORMAT;
        let t = self.tracks.entry(track.to_string()).or_default();
        // An adopted host is never a rollback target (the launcher cannot start it again): `previous` stays the build the
        // bridge installed.
        let adopted = t.current.as_deref() == Some(ADOPTED);
        if adopted {
            t.current = None;
        }
        if t.current.as_deref() != Some(build) {
            if !adopted {
                t.previous = t.current.take();
            }
            t.trial = false;
            t.quick_exits = 0;
        }
        if adopted && t.previous.as_deref() == Some(build) {
            t.previous = None;
        }
        t.current = Some(build.to_string());
        t.channel = channel.to_string();
    }
}

impl State {
    /// L9: the host running now is one the launcher did not start (the single-app install's): `host.current` is
    /// `adopted`, and the build installed beside it waits as `previous`. `false` when it was already recorded.
    pub fn adopt(&mut self, track: &str) -> bool {
        self.format = FORMAT;
        let t = self.tracks.entry(track.to_string()).or_default();
        if t.current.as_deref() == Some(ADOPTED) {
            return false;
        }
        if t.current.is_some() {
            t.previous = t.current.take();
        }
        t.current = Some(ADOPTED.to_string());
        t.trial = false;
        t.quick_exits = 0;
        true
    }
    /// L9: the adopted host has gone, so `current` is the installed build again (`previous`, which it leaves). The build,
    /// or `None` when nothing was adopted.
    pub fn settle_adopted(&mut self, track: &str) -> Option<String> {
        let t = self.tracks.get_mut(track)?;
        if t.current.as_deref() != Some(ADOPTED) {
            return None;
        }
        t.current = t.previous.take();
        t.current.clone()
    }
    /// The installed build of a track: `current`, or under an adoption the build waiting as `previous`.
    pub fn installed(&self, track: &str) -> Option<String> {
        let t = self.track(track)?;
        if t.current.as_deref() == Some(ADOPTED) { t.previous.clone() } else { t.current.clone() }
    }
}

/// The state, or the empty state when there is no file yet. A file that is not a state refuses.
pub fn read(path: &Path) -> Result<State, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| format!("{} is not Genie's state ({e})", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(State { format: FORMAT, ..State::default() }),
        Err(e) => Err(format!("{} could not be read: {e}", path.display())),
    }
}

pub fn write_atomic(path: &Path, state: &State) -> std::io::Result<()> {
    let dir = path.parent().ok_or_else(|| std::io::Error::new(std::io::ErrorKind::InvalidInput, "no folder"))?;
    std::fs::create_dir_all(dir)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("state.json");
    let tmp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    let bytes = serde_json::to_vec_pretty(state).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    let result = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(&bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

/// One change of the state, `who` asking.
pub fn change<T>(_roots: &Roots, _who: &str, _what: impl FnOnce(&mut State) -> Result<T, String>) -> Result<T, String> {
    Err("not built yet".to_string())
}

/// A TEST'S HOLD (test builds only): the first to come to `place` once `<data root>/hold-<place>.txt` is there takes it
/// (it becomes `held-<place>.txt`) and stands still until the test removes that file; `went-on-<place>.txt` says it is
/// through, once what this returns is dropped. So a test says which of two goes first, and never guesses it by a clock.
pub struct Held(Option<PathBuf>);

impl Drop for Held {
    fn drop(&mut self) {
        if let Some(file) = &self.0 {
            let _ = std::fs::write(file, b"");
        }
    }
}

#[cfg(feature = "test-keys")]
pub fn held(roots: &Roots, place: &str) -> Held {
    let at = roots.data.join(format!("held-{place}.txt"));
    if std::fs::rename(roots.data.join(format!("hold-{place}.txt")), &at).is_err() {
        return Held(None);
    }
    let t = std::time::Instant::now();
    while at.exists() && t.elapsed() < std::time::Duration::from_secs(60) {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    Held(Some(roots.data.join(format!("went-on-{place}.txt"))))
}

#[cfg(not(feature = "test-keys"))]
pub fn held(_roots: &Roots, _place: &str) -> Held {
    Held(None)
}
