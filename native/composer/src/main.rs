//! `composer` on Windows (Tynn #1396). It finds PHP on the PATH as that is now, and starts it with composer.php, which lies beside
//! it, and every argument as it came. Its folders, its input and output, its Ctrl+C and its exit code are PHP's.
//!
//! PHP is looked for in whole paths only: never in the folder it is started in, nor in one named from there, where a repository
//! could have a php.exe of its own.
use std::ffi::OsStr;
use std::path::PathBuf;
use std::process::{exit, Command};

/// In a folder, the first of these is its PHP. A php.bat is how some PHP installers put the chosen version on the PATH.
const NAMES: &[&str] = if cfg!(windows) { &["php.exe", "php.bat", "php.cmd"] } else { &["php"] };

fn php_on(path: &OsStr) -> Option<PathBuf> {
    std::env::split_paths(path)
        .filter(|dir| dir.is_absolute())
        .find_map(|dir| NAMES.iter().map(|name| dir.join(name)).find(|php| php.is_file()))
}

fn stop(why: &str, code: i32) -> ! {
    eprintln!("composer: {why}");
    exit(code)
}

/// Ctrl+C goes to every program of the console. PHP's answer to it is the one that counts, so this one waits for it.
#[cfg(windows)]
fn leave_ctrl_c_to_php() {
    extern "system" fn handled(_event: u32) -> i32 {
        1
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleCtrlHandler(handler: extern "system" fn(u32) -> i32, add: i32) -> i32;
    }
    // SAFETY: the handler touches nothing and lives as long as the program.
    unsafe { SetConsoleCtrlHandler(handled, 1) };
}
#[cfg(not(windows))]
fn leave_ctrl_c_to_php() {}

fn main() {
    let script = match std::env::current_exe() {
        Ok(me) => me.with_file_name("composer.php"),
        Err(e) => stop(&format!("it could not tell where it is ({e})"), 1),
    };
    let Some(php) = std::env::var_os("PATH").and_then(|path| php_on(&path)) else {
        stop("there is no PHP on the PATH, and Composer needs one. Genie's Toolchain installs it.", 127)
    };
    leave_ctrl_c_to_php();
    match Command::new(&php).arg(script).args(std::env::args_os().skip(1)).status() {
        Ok(status) => exit(status.code().unwrap_or(1)),
        Err(e) => stop(&format!("{} could not be started ({e})", php.display()), 126),
    }
}
