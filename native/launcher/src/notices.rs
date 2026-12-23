//! The licence and notices beside the launcher's program (Tynn #1202). NOT BUILT YET: the tests come first.
use std::path::Path;

pub const FILES: [&str; 3] = ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES"];

pub fn refresh(_from: &Path, _to: &Path) -> Vec<String> {
    Vec::new()
}
