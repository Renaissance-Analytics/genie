//! WHAT A PERSON ASKED TO UPDATE, KEPT ACROSS THE LAUNCHER'S OWN HAND-OVER (Tynn #1234). A stub: nothing is kept.

use crate::layout::{Roots, Track};
use std::time::Duration;

pub const MAX_AGE: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Asked {
    pub tracks: Vec<Track>,
    pub window: bool,
}

pub fn write(_roots: &Roots, _from: u32, _asked: &Asked) -> Result<(), String> {
    Ok(())
}
pub fn take(_roots: &Roots, _from: u32) -> Option<Asked> {
    None
}
pub fn read(_text: &str, _from: u32, _now: u64) -> Option<Asked> {
    None
}
