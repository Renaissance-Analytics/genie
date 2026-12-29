//! composer.exe with a stand-in PHP: the real program, started as a shell starts it. Real shells: test/live/composer-1396.live.ts.
#![cfg(feature = "test-php")]
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Mutex, MutexGuard};

const PHP: &str = if cfg!(windows) { "php.exe" } else { "php" };

/// One test at a time. Each copies programs and starts them, and Linux starts no program while a file of it is open for writing. A
/// program that another test starts in that moment holds that file open too, until it runs.
static ONE: Mutex<()> = Mutex::new(());

struct Rig {
    root: PathBuf,
    _alone: MutexGuard<'static, ()>,
}
impl Rig {
    fn new(name: &str) -> Rig {
        // A test that failed leaves nothing the next one uses.
        let alone = ONE.lock().unwrap_or_else(|failed| failed.into_inner());
        let root = std::env::temp_dir().join(format!("composer-1396-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for d in ["bin", "php one", "repo"] {
            std::fs::create_dir_all(root.join(d)).unwrap();
        }
        std::fs::copy(env!("CARGO_BIN_EXE_composer"), root.join("bin").join(exe())).unwrap();
        std::fs::write(root.join("bin").join("composer.php"), "<?php").unwrap();
        Rig { root: plain(root.canonicalize().unwrap()), _alone: alone }
    }
    fn php(&self, dir: &str) {
        std::fs::copy(env!("CARGO_BIN_EXE_stand-in-php"), self.root.join(dir).join(PHP)).unwrap();
    }
    fn run(&self, path: &[&Path], args: &[&str], exit: &str) -> Output {
        let mut child = Command::new(self.root.join("bin").join(exe()))
            .args(args)
            .current_dir(self.root.join("repo"))
            .env("PATH", std::env::join_paths(path).unwrap())
            .env("EXIT_WITH", exit)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let _ = child.stdin.take().unwrap().write_all(b"typed\n");
        child.wait_with_output().unwrap()
    }
}
impl Drop for Rig {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
fn exe() -> &'static str {
    if cfg!(windows) { "composer.exe" } else { "composer" }
}
fn plain(p: PathBuf) -> PathBuf {
    PathBuf::from(p.to_string_lossy().trim_start_matches(r"\\?\").to_string())
}
/// What the stand-in PHP said of itself under this name. With nothing said it never ran, and then the starter's own words tell why.
fn lines(o: &Output, key: &str) -> Vec<String> {
    assert!(!o.stdout.is_empty(), "no PHP ran: {}, {}", o.status, String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout).lines().filter_map(|l| l.strip_prefix(key).map(str::to_string)).collect()
}

#[test]
fn every_argument_arrives_unchanged_after_the_script() {
    let r = Rig::new("args");
    r.php("php one");
    let args = ["require", "x/y:^4.0", "a b", "say \"hi\"", "%PATH%", "wow!", "a&b|c>d<e", "", "back\\", "sp ace\\", "ünï"];
    let o = r.run(&[&r.root.join("php one")], &args, "0");
    let got = lines(&o, "arg=");
    assert_eq!(got[0], r.root.join("bin").join("composer.php").to_string_lossy());
    assert_eq!(got[1..], args);
}

#[test]
fn the_exit_code_the_input_and_the_folder_are_phps() {
    let r = Rig::new("code");
    r.php("php one");
    let o = r.run(&[&r.root.join("php one")], &["install"], "7");
    assert_eq!(o.status.code(), Some(7));
    assert_eq!(lines(&o, "in="), ["typed"]);
    assert_eq!(lines(&o, "cwd="), [r.root.join("repo").to_string_lossy()]);
}

#[test]
fn a_php_planted_in_the_current_folder_is_never_started() {
    let r = Rig::new("planted");
    r.php("repo");
    // On the PATH only by names that mean the folder it runs in.
    let o = r.run(&[Path::new("."), Path::new(""), Path::new("sub")], &["install"], "0");
    assert!(o.stdout.is_empty(), "the planted PHP ran");
    assert_eq!(o.status.code(), Some(127));
    assert!(String::from_utf8_lossy(&o.stderr).contains("no PHP"), "{}", String::from_utf8_lossy(&o.stderr));
    // And the real one, further on, is what runs.
    r.php("php one");
    let o = r.run(&[Path::new("."), &r.root.join("php one")], &["install"], "0");
    assert_eq!(lines(&o, "me="), [r.root.join("php one").join(PHP).to_string_lossy()]);
}

#[test]
fn the_first_php_on_the_path_is_the_one() {
    let r = Rig::new("first");
    std::fs::create_dir_all(r.root.join("two")).unwrap();
    r.php("php one");
    r.php("two");
    let o = r.run(&[&r.root.join("two"), &r.root.join("php one")], &[], "0");
    assert_eq!(lines(&o, "me="), [r.root.join("two").join(PHP).to_string_lossy()]);
}
