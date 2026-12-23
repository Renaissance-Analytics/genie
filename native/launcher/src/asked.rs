//! WHAT A PERSON ASKED TO UPDATE, KEPT ACROSS THE LAUNCHER'S OWN HAND-OVER (Tynn #1234). The launcher always updates first,
//! since it is what updates the rest; the launcher that replaces it then does what is left of the one click. The file is
//! `<data root>/runtime/update-asked.json`: `{id, from, at, tracks, window}`.
//!
//! - **Written** by the launcher that is leaving, before it changes anything. `from` is its pid.
//! - **Taken** only by the launcher that was started with `--handover <that pid>`, once that process has gone, and only
//!   within MAX_AGE. A launcher started in any other way removes the file and does nothing with it.
//! - **Done at most once**: the file is removed BEFORE any of it is carried out, and with a file that cannot be removed
//!   nothing is. Carrying it out stops the host's agents; done again after a crash, that would be with nobody's click. What
//!   was then not done is still on offer on its row, and `host-update.json` says when a host's update stopped half way.
//! - **Names, never builds**: only which of the client, the browser and the host. What each is updated to is found and its
//!   signature checked at that moment, as for a click (`updates::ready_build`). Anything else in the file is not read.

use crate::layout::{Roots, Track};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// The order the rest is done in: what stops nothing first, then the host (its drain).
pub const REST: [Track; 3] = [Track::Client, Track::Browser, Track::Host];

/// How old a kept request may be. A hand-over is bounded at 30 s.
pub const MAX_AGE: Duration = Duration::from_secs(5 * 60);

/// What is left to do: the tracks, and whether the Updates window was open (it comes back).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Asked {
    pub tracks: Vec<Track>,
    pub window: bool,
}

pub fn file(roots: &Roots) -> PathBuf {
    roots.runtime_dir().join("update-asked.json")
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn write(roots: &Roots, from: u32, asked: &Asked) -> Result<(), String> {
    let at = now();
    let tracks: Vec<&str> = REST.into_iter().filter(|t| asked.tracks.contains(t)).map(Track::as_str).collect();
    let v = json!({"id": format!("{from}-{at}"), "from": from, "at": at, "tracks": tracks, "window": asked.window});
    let file = file(roots);
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, v.to_string()).and_then(|_| std::fs::rename(&tmp, &file)).map_err(|e| format!("{} could not be written: {e}", file.display()))
}

/// Nothing is asked of the next launcher. `false` when the file is still there.
pub fn clear(roots: &Roots) -> bool {
    match std::fs::remove_file(file(roots)) {
        Ok(()) => true,
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    }
}

/// What the launcher `from` left for the one that took over from it, removed from the disk first.
pub fn take(roots: &Roots, from: u32) -> Option<Asked> {
    let text = std::fs::read_to_string(file(roots)).ok()?;
    if !clear(roots) {
        eprintln!("genie: {} could not be removed, so what it asks for is not done", file(roots).display());
        return None;
    }
    read(&text, from, now())
}

/// The request in `text`, if it is `from`'s and not too old.
pub fn read(text: &str, from: u32, now: u64) -> Option<Asked> {
    let v: Value = serde_json::from_str(text).ok()?;
    let at = v["at"].as_u64()?;
    if v["from"].as_u64() != Some(from as u64) || at > now || now - at > MAX_AGE.as_secs() {
        return None;
    }
    let named: Vec<Track> = v["tracks"].as_array()?.iter().filter_map(|t| t.as_str().and_then(Track::parse)).collect();
    Some(Asked { tracks: REST.into_iter().filter(|t| named.contains(t)).collect(), window: v["window"] == true })
}
