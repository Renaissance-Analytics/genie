//! STUB (red): starts `php` by its name, as Composer's own .bat does.
use std::process::{exit, Command};

fn main() {
    let script = std::env::current_exe().unwrap().with_file_name("composer.php");
    exit(Command::new("php").arg(script).args(std::env::args_os().skip(1)).status().ok().and_then(|s| s.code()).unwrap_or(1));
}
