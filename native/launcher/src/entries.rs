//! What on this computer still names one build of Genie's client (Tynn #1456). Not made yet: nothing is corrected.
use crate::layout::Roots;
use std::path::Path;

/// The command Windows starts for a genie:// link, below HKEY_CURRENT_USER.
pub const LINK_KEY: &str = r"Software\Classes\genie\shell\open\command";

pub fn names_a_build(_roots: &Roots, _program: &Path) -> bool {
    false
}

pub fn turned(_roots: &Roots, _command: &str) -> Option<String> {
    None
}

#[cfg(windows)]
pub fn command(_roots: &Roots, _key: &str) -> Result<bool, String> {
    Ok(false)
}

#[cfg(windows)]
pub fn shortcut(_roots: &Roots, _link: &Path) -> Result<bool, String> {
    Ok(false)
}
