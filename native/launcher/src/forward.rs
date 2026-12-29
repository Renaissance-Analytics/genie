//! THE PROGRAM ABOVE THE CLIENT'S BUILDS (Tynn #1456): `<code root>/client/genie-client.exe`. On Windows, Electron makes the
//! Start menu's Genie name the client's program, and a build is removed two client updates later: the entry then opened
//! nothing. Where this file stands Electron names it instead, for every build (its notice's shortcut takes a program of the
//! same name above its own folder), and the client gives it the genie:// links.
//!
//! It is a byte copy of the launcher, so it carries the launcher's signature, and it knows itself by its file's name. It is
//! never a launcher: it starts the one that is installed, hands over what it was started with, and ends. The launcher puts
//! it there each time it starts (`place`), so one that was removed comes back.

use crate::layout::{client_executable_name, launcher_at, Roots, Track};
use std::path::{Path, PathBuf};

/// What a person reads when there is no launcher to start.
pub const NOT_HERE: &str = "Genie’s launcher is not on this computer. Run Genie’s installer again.";

pub fn path(roots: &Roots) -> PathBuf {
    roots.track_dir(Track::Client).join(client_executable_name())
}

/// Where it is written before it takes its place: a half-written one is never started.
pub fn partial(roots: &Roots) -> PathBuf {
    roots.track_dir(Track::Client).join(format!("{}.new", client_executable_name()))
}

/// Whether this program is the forwarder: the launcher under the client's name.
pub fn is_forwarder(exe: &Path) -> bool {
    exe.file_name().and_then(|n| n.to_str()).map_or(false, |n| n.eq_ignore_ascii_case(client_executable_name()))
}

/// The forwarder made this launcher's own bytes: `true` when it was written, `false` when it already was or when no client
/// is here.
pub fn place(roots: &Roots, launcher: &Path) -> Result<bool, String> {
    if !roots.track_dir(Track::Client).is_dir() {
        return Ok(false);
    }
    copy_when_different(launcher, &path(roots))
}

/// `at` made `launcher`'s own bytes, by way of `<at>.new`: it is always a whole program, the old one or the new.
pub fn copy_when_different(launcher: &Path, at: &Path) -> Result<bool, String> {
    let new = at.with_file_name(format!("{}.new", at.file_name().and_then(|n| n.to_str()).unwrap_or_default()));
    let mine = std::fs::read(launcher).map_err(|e| format!("{} could not be read: {e}", launcher.display()))?;
    if std::fs::read(at).map_or(false, |there| there == mine) {
        return Ok(false);
    }
    std::fs::copy(launcher, &new).and_then(|_| std::fs::rename(&new, at)).map_err(|e| {
        let _ = std::fs::remove_file(&new);
        format!("{} could not be written: {e}", at.display())
    })?;
    Ok(true)
}

/// The launcher's command line for what this program was started with: a genie:// link, the doctor, another computer's host
/// or a page of the tray's. Anything else only opens Genie (Windows' own `-Embedding` too), and so does what the launcher
/// would refuse: nobody waits here to read why.
///
/// (The word after `--show` is the tray's page, not a link.) What stands beside a link is `more_than_a_link`'s.
pub fn handed(args: &[String]) -> Vec<String> {
    let told = |option: &str, value: &str| match crate::control::window_args(&serde_json::json!({ (option): value })) {
        Ok(_) => vec!["open".to_string(), format!("--{option}"), value.to_string()],
        Err(_) => Vec::new(),
    };
    let is_link = |i: usize| args[i].to_ascii_lowercase().starts_with("genie:") && (i == 0 || args[i - 1] != "--show");
    let links: Vec<&String> = (0..args.len()).filter(|i| is_link(*i)).map(|i| &args[i]).collect();
    if !links.is_empty() {
        return links.iter().find(|l| l.starts_with(crate::control::GENIE_LINK)).map_or(Vec::new(), |l| told("url", l));
    }
    if args.iter().any(|a| a == "--doctor") {
        return vec!["--doctor".to_string()];
    }
    let after = |option: &str| args.iter().position(|a| a == option).and_then(|i| args.get(i + 1));
    if let Some(host) = after("--host") {
        return told("host", host);
    }
    after("--show").map_or(Vec::new(), |page| told("show", page))
}

/// Whether something stands beside a link. A link is one address: the entry adds a `--` before it and nothing else, so a
/// start that carries more opens nothing.
pub fn more_than_a_link(args: &[String]) -> bool {
    let link = |i: usize| args[i].to_ascii_lowercase().starts_with("genie:") && (i == 0 || args[i - 1] != "--show");
    (0..args.len()).any(link) && args.iter().filter(|a| *a != "--").count() > 1
}

/// Where the installer puts the launcher.
fn installed_place() -> Option<PathBuf> {
    let from = |var: &str| std::env::var_os(var).filter(|v| !v.is_empty()).map(PathBuf::from);
    if cfg!(windows) {
        from("LOCALAPPDATA").map(|l| l.join("Programs").join("Genie").join("Genie.exe"))
    } else {
        from("HOME").map(|h| h.join(".local").join("bin").join("genie"))
    }
}

/// The launcher to start: the one its record names (`launcher.json`'s `exe`), else the `installed` one; only a program
/// named as the launcher, and there.
pub fn launcher(roots: &Roots, installed: Option<PathBuf>) -> Option<PathBuf> {
    let said = std::fs::read_to_string(roots.runtime_dir().join("launcher.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["exe"].as_str().map(PathBuf::from));
    [said, installed].into_iter().flatten().find(|p| launcher_at(p).is_some() && p.is_file())
}

/// Start the launcher with what this program was started with. It is not waited for.
pub fn run(args: &[String]) -> Result<(), String> {
    let roots = Roots::from_env()?;
    if more_than_a_link(args) {
        use std::io::Write;
        let _ = std::fs::create_dir_all(roots.logs_dir());
        if let Ok(mut log) = std::fs::OpenOptions::new().create(true).append(true).open(roots.logs_dir().join("genie-launcher.log")) {
            let _ = writeln!(log, "genie: a link came with something beside it; nothing was opened");
        }
        return Ok(());
    }
    let program = launcher(&roots, installed_place()).and_then(|p| launcher_at(&p)).ok_or_else(|| NOT_HERE.to_string())?;
    crate::spawn::start_window(&program, &handed(args), &[], &roots.logs_dir().join("genie-launcher.log"))
        .map(|_| ())
        .map_err(|why| format!("Genie’s launcher could not be started: {why}"))
}

/// Said to the person: this program has no window and no terminal. A test's build says it on stderr alone.
pub fn say(why: &str) {
    eprintln!("genie: {why}");
    #[cfg(all(windows, not(feature = "test-keys")))]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND};
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        MessageBoxW(std::ptr::null_mut(), wide(why).as_ptr(), wide("Genie").as_ptr(), MB_OK | MB_ICONERROR | MB_SETFOREGROUND);
    }
}
