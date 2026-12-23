//! THE LICENCE AND NOTICES BESIDE THE LAUNCHER (Tynn #1202). On Windows the launcher runs from the installer's folder, and its
//! self-update puts only the new Genie.exe there: the files beside it would stay an older launcher's, and an install made
//! before them would never have them. The new launcher puts its own there, from its build's folder.
//!
//! THE UPDATE NEVER DEPENDS ON IT. It runs once the old launcher's process has gone, when nothing is left to put back; it
//! touches these three names alone; and a file that cannot be written is said in the log, and that is all.
use std::path::Path;

pub const FILES: [&str; 3] = ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES"];

/// Each file of `FILES` in `from`, put in `to` (beside it first, then renamed over the old one). What could not be put is returned.
pub fn refresh(from: &Path, to: &Path) -> Vec<String> {
    let mut said = Vec::new();
    for name in FILES {
        let Ok(new) = std::fs::read(from.join(name)) else { continue };
        let at = to.join(name);
        if std::fs::read(&at).map_or(false, |old| old == new) {
            continue;
        }
        let part = to.join(format!("{name}.new"));
        if let Err(e) = std::fs::write(&part, &new).and_then(|_| std::fs::rename(&part, &at)) {
            let _ = std::fs::remove_file(&part);
            said.push(format!("{} could not be written: {e}", at.display()));
        }
    }
    said
}
