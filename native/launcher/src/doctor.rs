//! THE DOCTOR'S OWN PROGRAM (Tynn #1440): `Genie Doctor.exe`, beside Genie.exe. Windows may name a running program after a
//! shortcut that starts it, and two shortcuts started Genie.exe: Genie, and Genie (doctor mode). The doctor's now starts this
//! one, so nothing that says doctor points at Genie.exe.
//!
//! It is a byte copy of the launcher, so it carries the launcher's signature, and it opens the doctor also when Genie.exe is
//! damaged or gone. The installer makes it; each start of the launcher makes it again where it is missing or another build's,
//! and only then are the shortcuts an earlier installer or the person made pointed at it.

use crate::layout::launcher_executable_name;
use std::path::{Path, PathBuf};

pub const PROGRAM: &str = "Genie Doctor.exe";

/// Whether this program is the doctor's.
pub fn is_doctor(exe: &Path) -> bool {
    exe.file_name().and_then(|n| n.to_str()).map_or(false, |n| n.eq_ignore_ascii_case(PROGRAM))
}

/// The launcher `exe` stands for, as its programs are told it: Genie's own beside the doctor's, or the doctor's itself where
/// Genie's is gone (it is the same program). Any other `exe` is the launcher.
pub fn launcher_of(exe: PathBuf) -> PathBuf {
    let genie = genie_beside(&exe);
    if genie.is_file() { genie } else { exe }
}

/// Where Genie's own program is or belongs, whichever of the two `exe` is.
pub fn genie_beside(exe: &Path) -> PathBuf {
    if is_doctor(exe) { exe.with_file_name(launcher_executable_name()) } else { exe.to_path_buf() }
}

/// The program above the client's builds made by the launcher that runs as `me`: from Genie's own program, since the doctor's
/// may still be an older build. Where Genie's is gone the doctor's makes only one that is missing.
pub fn place_forwarder(roots: &crate::layout::Roots, me: PathBuf) -> Result<bool, String> {
    let from = launcher_of(me);
    if is_doctor(&from) && crate::forward::path(roots).is_file() {
        return Ok(false);
    }
    crate::forward::place(roots, &from)
}

/// The doctor's program beside `launcher` made its own bytes: `true` when it was written, `false` when it already was.
pub fn place(launcher: &Path) -> Result<bool, String> {
    crate::forward::copy_when_different(launcher, &launcher.with_file_name(PROGRAM))
}

/// Whether a shortcut's arguments ask for the doctor.
#[cfg(windows)]
fn asks(arguments: &str) -> bool {
    arguments.split_whitespace().any(|a| a == "--doctor")
}

/// The shortcut `link` pointed at the doctor's program where it starts `launcher` with --doctor: `true` when it was, `false`
/// when it is another shortcut. Everything else it says stays.
#[cfg(windows)]
pub fn shortcut(launcher: &Path, link: &Path) -> Result<bool, String> {
    use crate::entries::{links, same, turn};
    let Some(was) = links::may_name(link, launcher_executable_name()) else { return Ok(false) };
    let _com = links::Com::start();
    if !links::target(link)?.map_or(false, |p| same(&p, launcher)) || !asks(&links::arguments(link)?) {
        return Ok(false);
    }
    turn(link, &was, &launcher.with_file_name(PROGRAM), &|_| false)
}

/// This launcher's own doctor, for `entries::correct`: the launcher when its doctor's program stands beside it. Only an
/// installed Genie.exe has one, never a build under another name.
#[cfg(windows)]
pub fn ready() -> Option<PathBuf> {
    let me = std::env::current_exe().ok().filter(|me| crate::layout::launcher_at(me).is_some())?;
    match place(&me) {
        Ok(_) => Some(me),
        Err(why) => {
            eprintln!("genie: the doctor's own program is not made: {why}");
            None
        }
    }
}
