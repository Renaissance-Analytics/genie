//! `state.json`: per track `{current, previous, channel}`, and the install profile. Written to a temporary file in the
//! same folder and renamed over the old one, so a reader sees the old file or the new one, never a torn one.
//!
//! It is changed in one way only, `change` (Tynn #1445): the lock of the operating system on `state.lock` beside it is held
//! from the read to the write, so what one thread or one `genie` process writes is never undone by another that had read the
//! file before. Reading needs no lock.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::layout::Roots;

pub const FORMAT: u32 = 1;

/// How long a change waits for the others' to end (each is one read and one write) before it is refused.
const LOCK_BOUND: Duration = Duration::from_secs(10);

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

fn write_atomic(path: &Path, state: &State) -> std::io::Result<()> {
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

/// THE ONE WAY state.json IS CHANGED: the lock taken, the file read as it is now, `what` run on it, the result written, the
/// lock let go. `what` does nothing but the change: whatever takes time (unpacking, checking a build, starting or stopping a
/// program) is done before or after, and the updates' lock (`Context::busy`) may be held around a change but is never taken
/// inside one (tests/source_guard.rs holds both). Where `what` refuses, or changes nothing, nothing is written. A lock that
/// cannot be had refuses the change, in words; only on a file system that knows no locks (`knows_no_locks`) is it made
/// without one, as before there was a lock. `who` names the caller, for the tests.
pub fn change<T>(roots: &Roots, who: &str, what: impl FnOnce(&mut State) -> Result<T, String>) -> Result<T, String> {
    let _lock = Lock::take(roots, who)?;
    let file = roots.state_file();
    let mut st = read(&file)?;
    let before = st.clone();
    let _held = held(roots, who);
    let answer = what(&mut st)?;
    if st != before {
        write_atomic(&file, &st).map_err(|e| format!("state.json could not be written: {e}"))?;
    }
    Ok(answer)
}

/// The system's exclusive lock on `state.lock`. Opened anew for each change, so it also holds between two threads of one
/// process; the system lets it go when its process dies. Not state.json itself, which every write replaces.
struct Lock(std::fs::File);

impl Lock {
    fn take(roots: &Roots, who: &str) -> Result<Lock, String> {
        let path = roots.state_lock_file();
        let cannot = |e: std::io::Error| format!("{} could not be locked: {e}. Nothing was changed.", path.display());
        std::fs::create_dir_all(&roots.code).map_err(cannot)?;
        let mut options = std::fs::OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let file = options.open(&path).map_err(cannot)?;
        let t = Instant::now();
        let mut waits = false;
        loop {
            match answered_for_a_test(roots).map_or_else(|| try_lock(&file), Err) {
                Ok(true) => break,
                Ok(false) => {}
                // An install that worked on such a file system goes on working.
                Err(e) if e.raw_os_error().map_or(false, knows_no_locks) => {
                    said_no_locks(roots, &path, &e);
                    break;
                }
                Err(e) => return Err(cannot(e)),
            }
            if !waits {
                waits = true;
                said_waiting(roots, who);
            }
            if t.elapsed() >= LOCK_BOUND {
                return Err("Another part of Genie is still changing what is installed here. Nothing was changed; try again.".to_string());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        Ok(Lock(file))
    }
}

/// The system's answers that mean this file system has no locks at all, not that this one cannot be had.
#[cfg(unix)]
pub fn knows_no_locks(code: i32) -> bool {
    [libc::ENOTSUP, libc::EOPNOTSUPP, libc::ENOSYS, libc::ENOLCK].contains(&code)
}

/// The system's answers that mean this file system has no locks at all, not that this one cannot be had.
#[cfg(windows)]
pub fn knows_no_locks(code: i32) -> bool {
    use windows_sys::Win32::Foundation::{ERROR_INVALID_FUNCTION, ERROR_NOT_SUPPORTED};
    [ERROR_NOT_SUPPORTED, ERROR_INVALID_FUNCTION].contains(&(code as u32))
}

/// Said once in the life of this program, however many changes it makes.
fn said_no_locks(_roots: &Roots, path: &Path, e: &std::io::Error) {
    static SAID: std::sync::Once = std::sync::Once::new();
    SAID.call_once(|| {
        eprintln!("genie: the file system of {} knows no locks ({e}), so what is installed is changed without one", path.display());
        #[cfg(feature = "test-keys")]
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(_roots.data.join("state-no-locks.txt")) {
            let _ = writeln!(f, "{e}");
        }
    });
}

/// For the tests (test builds only): the error the system is to answer with, a code in `<data root>/lock-error.txt`.
fn answered_for_a_test(_roots: &Roots) -> Option<std::io::Error> {
    #[cfg(feature = "test-keys")]
    if let Ok(code) = std::fs::read_to_string(_roots.data.join("lock-error.txt")) {
        return code.trim().parse().ok().map(std::io::Error::from_raw_os_error);
    }
    None
}

/// `false` while another holds it.
#[cfg(unix)]
fn try_lock(file: &std::fs::File) -> std::io::Result<bool> {
    use std::os::unix::io::AsRawFd;
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        return Ok(true);
    }
    let e = std::io::Error::last_os_error();
    match e.kind() {
        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::Interrupted => Ok(false),
        _ => Err(e),
    }
}

/// `false` while another holds it.
#[cfg(windows)]
fn try_lock(file: &std::fs::File) -> std::io::Result<bool> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{ERROR_IO_PENDING, ERROR_LOCK_VIOLATION};
    use windows_sys::Win32::Storage::FileSystem::{LockFileEx, LOCKFILE_EXCLUSIVE_LOCK, LOCKFILE_FAIL_IMMEDIATELY};
    let mut at: windows_sys::Win32::System::IO::OVERLAPPED = unsafe { std::mem::zeroed() };
    if unsafe { LockFileEx(file.as_raw_handle(), LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &mut at) } != 0 {
        return Ok(true);
    }
    let e = std::io::Error::last_os_error();
    match e.raw_os_error().map(|c| c as u32) {
        Some(ERROR_LOCK_VIOLATION | ERROR_IO_PENDING) => Ok(false),
        _ => Err(e),
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        // Closing the file lets go too, but Windows does not say how soon.
        #[cfg(unix)]
        unsafe {
            use std::os::unix::io::AsRawFd;
            libc::flock(self.0.as_raw_fd(), libc::LOCK_UN);
        }
        #[cfg(windows)]
        unsafe {
            use std::os::windows::io::AsRawHandle;
            let mut at: windows_sys::Win32::System::IO::OVERLAPPED = std::mem::zeroed();
            windows_sys::Win32::Storage::FileSystem::UnlockFileEx(self.0.as_raw_handle(), 0, 1, 0, &mut at);
        }
    }
}

/// For the tests: `who` has found the lock taken (a line of `<data root>/state-waits.txt`).
fn said_waiting(_roots: &Roots, _who: &str) {
    #[cfg(feature = "test-keys")]
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(_roots.data.join("state-waits.txt")) {
        let _ = writeln!(f, "{_who}");
    }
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
