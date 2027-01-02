// A WINDOWS PROGRAM (Tynn #1058 L9; the coordinator, 2026-11-27): started from a shortcut, at logon or by the installer, no
// console window is ever made for it. The command line attaches to its caller's console instead (attach_parent_console).
#![cfg_attr(windows, windows_subsystem = "windows")]
//! `Genie.exe` / `genie`: the launcher's command line (Tynn #1058 L2).
//!
//!   genie                         open Genie, as the Start menu and the desktop entry run it: with a launcher already
//!                                 running, ask it for a window and exit; else run the launcher (one per user), start
//!                                 the host (profile both) and open a client window
//!   genie open [--url <genie://link> | --host <address> | --show <page>]
//!                                 the same, and the window is told what it was asked for: a client program started past
//!                                 the launcher hands over so (Tynn #1456). `genie <genie://link>`, as the Linux desktop
//!                                 entry gives a link, is `open --url`
//!   genie serve | --hidden        run the launcher alone: its control wire and its tray, until it is ended
//!   genie --logon                 what the logon entry runs (L5): the logon table decides; with nothing to start it exits
//!                                 (Genie stays down until it is opened), else the host and, unless start-minimised, a
//!                                 window, and the launcher stays in the tray
//!   genie setup --from <folder> [--channel stable|dev]
//!                                 the setup window (direction C): Install, install with its progress, ready, Open Genie.
//!                                 `genie` alone does the same on a machine with nothing installed and packages\ beside
//!                                 the launcher (the NSIS installer's bare install). Without a webview:
//!                                 installed bare, said on the console
//!   genie --doctor                Genie's doctor mode: the client's --doctor, nothing else started
//!   genie uninstall [--yes]       stop the host gracefully and remove the programs folder (the data root is kept)
//!   genie over [look] --from <manifests> [--folder <installer's folder>] [--hand <folder> --installer <pid>] [--silent] [--damaged]
//!                                 the downloaded installer over a Genie that is here (Windows; src/over.rs): `look` says with
//!                                 its exit code whether there is one, else the question, the update and its end
//!   genie install --from <folder> [--profile both|client] [--channel stable|dev] [--yes]
//!                                 `--profile` is for the tests: without it, what this computer has
//!   genie status [--json]         what is installed and running
//!   genie ensure-host             adopt the running host or start the current one
//!   genie stop-host               the graceful stop
//!   genie close-ui                "Just close the UI": every client window closes; the host and the launcher keep running
//!   genie shut-down               "Shut down everything": the host's graceful stop, then the launcher exits (waited for)
//!   genie logon-settings on|off on|off   start on logon, start minimised: what the client says; the entry follows
//!   genie tray-menu | tray-act <action>  the tray's menu as words, and one of its items (GENIE_LAUNCHER_TRAY_PROBE=1 only:
//!                                 the VM rows' screenshots)
//!   genie version                 this launcher's build
//!   genie detach|job|pipe-owner-only ...   genie-launch.exe's modes (Windows), same contracts
//!   genie owner-check ...         Windows Hello, asked for the host (Windows; src/owner_check.rs)
//!   genie meter                   what every program Genie started costs, as JSON lines (Windows, Tynn #1439; src/meter.rs)

use genie_launcher::{control, host, install, keys, layout::Roots, secure, LAUNCHER_BUILD, LAUNCH_FAILED};
use std::ffi::OsString;
use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    #[cfg(windows)]
    unsafe {
        // No DLL is loaded from the working folder or PATH: System32 only (the planted-DLL class of #1031's RCE).
        windows_sys::Win32::System::LibraryLoader::SetDefaultDllDirectories(windows_sys::Win32::System::LibraryLoader::LOAD_LIBRARY_SEARCH_SYSTEM32);
    }
    let mut args: Vec<OsString> = std::env::args_os().collect();
    // Under the client's name, above its builds, this program only starts the launcher (forward.rs), before anything else.
    if std::env::current_exe().map_or(false, |me| genie_launcher::forward::is_forwarder(&me)) {
        let given: Vec<String> = args.iter().skip(1).map(|a| a.to_string_lossy().into_owned()).collect();
        return match genie_launcher::forward::run(&given) {
            Ok(()) => ExitCode::SUCCESS,
            Err(why) => {
                genie_launcher::forward::say(&why);
                ExitCode::from(LAUNCH_FAILED as u8)
            }
        };
    }
    // The doctor's own program (doctor.rs), opened by itself: the doctor, never the launcher.
    if args.len() < 2 && std::env::current_exe().map_or(false, |me| genie_launcher::doctor::is_doctor(&me)) {
        args.resize(1, OsString::new());
        args.push("--doctor".into());
    }
    let first = args.get(1).and_then(|a| a.to_str()).unwrap_or("");
    // The command line (and genie-launch.exe's modes) answer in the terminal that started them; what a person opens stays
    // windowless.
    if !shown_to_a_person(Some(first).filter(|f| !f.is_empty())) {
        attach_parent_console();
    }
    console_probe();
    match first {
        "detach" | "job" | "pipe-owner-only" | "owner-check" | "meter" => return code(compat(first, &args)),
        _ => {}
    }
    let text: Vec<String> = match args.iter().skip(1).map(|a| a.to_str().map(str::to_owned)).collect::<Option<Vec<_>>>() {
        Some(t) => t,
        None => return fail("an argument is not valid Unicode"),
    };
    let roots = match Roots::from_env() {
        Ok(r) => r,
        Err(why) => return fail(&why),
    };
    // THE BRIDGE APPIMAGE (L9): run from its own mount, this launcher installs what it carries and hands over.
    #[cfg(unix)]
    if let Some(packages) = bridge_packages() {
        return cmd_bridge(roots, packages, text);
    }
    match text.first().map(String::as_str) {
        // `--updated`: what electron-updater's NSIS run starts the installed app with (L9: the bridge's installer
        // starts the launcher so), and Genie opens.
        None | Some("--updated") => cmd_open(roots, serde_json::Value::Null),
        Some("open") => match open_asked(&text[1..]) {
            Ok(asked) => cmd_open(roots, asked),
            Err(why) => fail(&why),
        },
        // A link as the Linux desktop entry gives it: one address, alone. One Genie does not open from outside opens Genie.
        Some(link) if link.starts_with(control::GENIE_LINK) => match text.len() {
            1 if control::routed_host(link) => cmd_open(roots, serde_json::json!({"url": link})),
            1 => cmd_open(roots, serde_json::Value::Null),
            _ => fail("a link came with something beside it; nothing was opened"),
        },
        Some("--doctor") => match control::start_doctor(&roots) {
            Ok(_) => ExitCode::SUCCESS,
            Err(why) => fail(&why),
        },
        Some("uninstall") => cmd_uninstall(&roots),
        Some("setup") => {
            let mut from: Option<PathBuf> = None;
            let mut channel = "stable".to_string();
            let rest = &text[1..];
            let mut i = 0;
            while i < rest.len() {
                match (rest[i].as_str(), rest.get(i + 1)) {
                    ("--from", Some(v)) => from = Some(PathBuf::from(v)),
                    ("--channel", Some(v)) if v == "stable" || v == "dev" => channel = v.clone(),
                    (other, _) => return fail(&format!("setup: unknown option '{other}'")),
                }
                i += 2;
            }
            let Some(from) = from else { return fail("setup needs --from <folder>") };
            match cmd_setup(&roots, from, channel, false).and_then(|_| hand_over_to_installed(&roots)) {
                Ok(true) => ExitCode::SUCCESS,
                Ok(false) => cmd_open(roots, serde_json::Value::Null),
                Err(why) => fail(&why),
            }
        }
        Some("--logon") => cmd_logon(roots),
        Some("over") => cmd_over(roots, &text[1..]),
        // THE MIGRATION'S CARD (L9): the Windows installer starts it on an update, before the packages install; it closes
        // once the launcher has a client window attached.
        Some("moving-card") => {
            #[cfg(feature = "ui")]
            if let Err(why) = genie_launcher::ui::run_moving_card(&roots, None) {
                eprintln!("genie: {why}");
            }
            ExitCode::SUCCESS
        }
        Some("serve") | Some("--hidden") => {
            if let Err(why) = private_code_root(&roots) {
                return fail(&why);
            }
            // `serve --handover <pid>` (L6): a new launcher taking over from the one that updated itself.
            let handover = match text.iter().position(|a| a == "--handover") {
                Some(i) => match text.get(i + 1).and_then(|p| p.parse::<u32>().ok()) {
                    Some(pid) => Some(pid),
                    None => return fail("--handover needs the old launcher's pid"),
                },
                None => None,
            };
            match control::serve_then(roots, handover, |_| {}) {
                Ok(()) => ExitCode::SUCCESS,
                Err(why) => fail(&why),
            }
        }
        Some("install") => cmd_install(&roots, &text[1..]),
        Some("status") => {
            let json = control::status(&roots);
            if text.iter().any(|a| a == "--json") {
                println!("{}", json);
            } else {
                println!("{}", serde_json::to_string_pretty(&json).unwrap_or_default());
            }
            ExitCode::SUCCESS
        }
        Some("ensure-host") => {
            if let Err(why) = private_code_root(&roots) {
                return fail(&why);
            }
            let keys = keys::trusted_keys(&roots);
            match host::ensure_host(&roots, &keys) {
                Ok(v) => {
                    println!("{}", v);
                    ExitCode::SUCCESS
                }
                Err(why) => fail(&why),
            }
        }
        Some("stop-host") => match host::stop_host(&roots) {
            Ok(v) => {
                println!("{}", v);
                ExitCode::SUCCESS
            }
            Err(why) => fail(&why),
        },
        Some("close-ui") => print_call(&roots, "launcher.closeUi", serde_json::json!([])),
        Some("shut-down") => cmd_shut_down(&roots),
        Some("logon-settings") => {
            let on = |v: Option<&String>| match v.map(String::as_str) {
                Some("on") => Some(true),
                Some("off") => Some(false),
                _ => None,
            };
            let (Some(setting), Some(start_minimized)) = (on(text.get(1)), on(text.get(2))) else {
                return fail("logon-settings <start on logon: on|off> <start minimised: on|off>");
            };
            let args = serde_json::json!([{"setting": setting, "startMinimized": start_minimized}]);
            match control::call_running(&roots, "launcher.logon", args) {
                Ok(Some(v)) => {
                    println!("{v}");
                    ExitCode::SUCCESS
                }
                Ok(None) => {
                    use genie_launcher::logon;
                    match logon::write_settings(&roots, logon::LogonSettings { setting, start_minimized }).and_then(|_| logon::entry_exe()).and_then(|exe| logon::apply(&roots, &logon::place(), &exe)) {
                        Ok(said) => {
                            println!("{said}");
                            ExitCode::SUCCESS
                        }
                        Err(why) => fail(&why),
                    }
                }
                Err(why) => fail(&why),
            }
        }
        Some("tray-menu") => print_call(&roots, "launcher.trayMenu", serde_json::json!([])),
        Some("tray-act") => match text.get(1) {
            Some(a) => print_call(&roots, "launcher.trayAct", serde_json::json!([{"action": a}])),
            None => fail("tray-act <openGenie|openBrowser|startHost|stopHost|closeUi|shutDown>"),
        },
        Some("version") | Some("--version") => {
            println!("{}", LAUNCHER_BUILD);
            ExitCode::SUCCESS
        }
        Some(other) => fail(&format!("unknown command '{other}' (install, status, ensure-host, stop-host, uninstall, version, --doctor, serve, or none to open Genie)")),
    }
}

/// The modes a person sees (Genie opened, the logon run, the resident launcher, the setup window, the doctor, the
/// migration's card), as against the command line's (status, install, version, ...).
/// Attach to the console of the program that started this one, when it has one (a terminal): the CLI's output goes
/// there. Standard handles the caller already gave (a pipe, a file: the installer's log, a test) are kept; only missing
/// ones are pointed at that console. With no console to attach to, nothing: the process stays windowless.
fn attach_parent_console() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::Storage::FileSystem::{CreateFileW, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};
        use windows_sys::Win32::System::Console::{AttachConsole, GetStdHandle, SetStdHandle, ATTACH_PARENT_PROCESS, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
        let valid = |h: HANDLE| !h.is_null() && h != INVALID_HANDLE_VALUE;
        let which = [(STD_INPUT_HANDLE, "CONIN$"), (STD_OUTPUT_HANDLE, "CONOUT$"), (STD_ERROR_HANDLE, "CONOUT$")];
        let had: Vec<bool> = which.iter().map(|(k, _)| valid(GetStdHandle(*k))).collect();
        if AttachConsole(ATTACH_PARENT_PROCESS) == 0 {
            return;
        }
        for (i, (k, name)) in which.iter().enumerate() {
            if had[i] {
                continue;
            }
            let w: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
            let h = CreateFileW(w.as_ptr(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, std::ptr::null(), OPEN_EXISTING, 0, std::ptr::null_mut());
            if valid(h) {
                SetStdHandle(*k, h);
            }
        }
    }
}

/// A test build's word on this process's console (GENIE_LAUNCHER_CONSOLE_PROBE names the file): `console=true|false`.
fn console_probe() {
    #[cfg(all(windows, feature = "test-keys"))]
    if let Some(file) = std::env::var_os("GENIE_LAUNCHER_CONSOLE_PROBE") {
        let has = unsafe { !windows_sys::Win32::System::Console::GetConsoleWindow().is_null() };
        let _ = std::fs::write(file, format!("console={has}
"));
    }
}

fn shown_to_a_person(first: Option<&str>) -> bool {
    first.map_or(false, |f| f.starts_with(control::GENIE_LINK)) || matches!(first, None | Some("open" | "--updated" | "--logon" | "serve" | "--hidden" | "setup" | "--doctor" | "moving-card" | "over"))
}

/// Open Genie. A launcher already running is asked for a window; otherwise this one becomes the launcher, starts the host
/// when this computer has one (profile both), then opens a client window. A host that cannot start is said in the client
/// log's words and the window still opens (it shows the host as stopped: L4).
/// The packages the NSIS installer left beside the launcher for its first run.
fn packages_beside_me() -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.join("packages");
    dir.is_dir().then_some(dir)
}

/// The setup window (`ui`), or without one the same installed bare. On Linux the program running it is the
/// downloaded launcher, so once installed it hands over to the installed one (its own track's folder) and exits.
fn cmd_setup(roots: &Roots, from: PathBuf, channel: String, beside: bool) -> Result<(), String> {
    std::fs::create_dir_all(&roots.code).map_err(|e| format!("the programs folder {} could not be made: {e}", roots.code.display()))?;
    secure::check_private(&roots.code)?;
    let keys = keys::trusted_keys(roots);
    let options = install::InstallOptions { from: from.clone(), profile: install::kept_profile(roots), channel, launcher_build: LAUNCHER_BUILD.to_string() };
    #[cfg(feature = "ui")]
    let shown: Result<bool, String> = genie_launcher::ui::run_setup(roots, options.clone(), keys.clone()).map(|o| matches!(o, genie_launcher::ui::SetupOutcome::Opened(_)));
    #[cfg(not(feature = "ui"))]
    let shown: Result<bool, String> = Err("this launcher was built without its window".to_string());
    match shown {
        Ok(true) => {}
        Ok(false) => return Err("Genie was not set up: the setup window was closed before Genie was installed.".to_string()),
        Err(why) => {
            eprintln!("genie: {why}; installing Genie without the window");
            for d in install::install_from(roots, &options, &keys)? {
                println!("installed {} {}", d.track.as_str(), d.build);
            }
        }
    }
    if beside {
        let _ = std::fs::remove_dir_all(&from);
    }
    genie_launcher::migrate::carry_over_here(roots);
    Ok(())
}

/// On Linux the setup ran in the downloaded launcher: the installed one (in its own track's folder) takes over and opens
/// Genie, and this one exits. `true` when it handed over.
fn hand_over_to_installed(roots: &Roots) -> Result<bool, String> {
    if !cfg!(unix) {
        return Ok(false);
    }
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    if me.starts_with(&roots.code) {
        return Ok(false);
    }
    let st = genie_launcher::state::read(&roots.state_file())?;
    let Some(build) = st.track("launcher").and_then(|t| t.current.clone()) else { return Ok(false) };
    let program = roots.program(genie_launcher::layout::Track::Launcher, &build).ok_or("not a track build")?;
    genie_launcher::spawn::start_window(&program, &[], &[], &roots.logs_dir().join("genie-launcher.log"))?;
    Ok(true)
}

/// What the logon entry runs (Tynn #1058 L5): `logonEntry`'s table (logon.rs) decides whether the host starts and a window
/// opens; with neither, the launcher removes a stale entry and exits, so Genie stays down until it is opened.
fn cmd_logon(roots: Roots) -> ExitCode {
    use genie_launcher::logon;
    if let Err(why) = private_code_root(&roots) {
        return fail(&why);
    }
    let input = logon::input(&roots);
    let plan = logon::at_logon(logon::logon_entry(input));
    eprintln!("genie: at logon: left running {}, start on logon {}, start minimised {}: {}", input.left_running, input.setting, input.start_minimized,
        if !plan.start_host { "Genie stays down until it is opened" } else if plan.open_window { "the host starts and a window opens" } else { "the host starts; Genie stays in the tray" });
    if !plan.start_host && !plan.open_window {
        logon::apply_here(&roots);
        return ExitCode::SUCCESS;
    }
    let served = control::serve_then(roots, None, move |ctx| {
        // What was open before this logon does not open by itself: the person's setting says whether a window does.
        ctx.updates.windows_at_update.store(0, std::sync::atomic::Ordering::SeqCst);
        let roots = &ctx.roots;
        let has_host = genie_launcher::state::read(&roots.state_file()).ok().and_then(|s| s.track("host").and_then(|t| t.current.clone())).is_some();
        if plan.start_host && has_host {
            if let Err(why) = host::ensure_host(roots, &keys::trusted_keys(roots)) {
                eprintln!("genie: {why}");
            }
        }
        if plan.open_window {
            if let Err(why) = control::start_watched(ctx, "client", vec!["--open-window".to_string()]) {
                eprintln!("genie: {why}");
            }
        }
    });
    match served {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => fail(&why),
    }
}

/// What `genie open` was asked for, as `launcher.openWindow` takes it; refused here, before anything is started.
fn open_asked(rest: &[String]) -> Result<serde_json::Value, String> {
    let asked = match rest {
        [] => serde_json::Value::Null,
        [option, value] if matches!(option.as_str(), "--url" | "--host" | "--show") => serde_json::json!({ (&option[2..]): value }),
        _ => return Err("open takes one of --url <genie://link>, --host <address> or --show <page>".to_string()),
    };
    control::window_args(&asked).map(|_| asked)
}

fn cmd_open(roots: Roots, asked: serde_json::Value) -> ExitCode {
    let args = match control::window_args(&asked) {
        Ok(a) => a,
        Err(why) => return fail(&why),
    };
    let installed = genie_launcher::state::read(&roots.state_file()).ok().and_then(|s| s.track("client").and_then(|t| t.current.clone())).is_some();
    if !installed {
        let Some(from) = packages_beside_me() else {
            return fail("Genie is not installed on this computer: run its installer, or `genie setup --from <packages>`.");
        };
        if let Err(why) = cmd_setup(&roots, from, "stable".to_string(), true) {
            return fail(&why);
        }
    }
    match control::call_running(&roots, "launcher.openWindow", if asked.is_null() { serde_json::json!([]) } else { serde_json::json!([asked]) }) {
        Ok(Some(_)) => return ExitCode::SUCCESS,
        Ok(None) => {}
        Err(why) => return fail(&why),
    }
    if let Err(why) = private_code_root(&roots) {
        return fail(&why);
    }
    let opened = control::serve_then(roots, None, move |ctx| {
        let roots = &ctx.roots;
        control::opened(roots);
        let has_host = genie_launcher::state::read(&roots.state_file()).ok().and_then(|s| s.track("host").and_then(|t| t.current.clone())).is_some();
        if has_host {
            if let Err(why) = host::ensure_host(roots, &keys::trusted_keys(roots)) {
                eprintln!("genie: {why}");
            }
        }
        if let Err(why) = control::start_watched(ctx, "client", args) {
            eprintln!("genie: {why}");
        }
    });
    match opened {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => fail(&why),
    }
}

/// The NSIS uninstaller's (and Linux's) way out: the host stopped gracefully, then the running launcher ended (on Windows
/// it serves from the Genie.exe the uninstaller removes next), then what the launcher installed removed and nothing else
/// (uninstall.rs; the programs folder itself only when that leaves it empty). The data root
/// (`~/.genie`) is kept, as it always was (`deleteAppDataOnUninstall: false`).
fn cmd_uninstall(roots: &Roots) -> ExitCode {
    // NOTHING BUT WHAT THE LAUNCHER OWNS (Tynn #1058 L4): a code root that is a drive root, or is or holds the home folder
    // or the data root, is refused before anything is stopped or removed.
    if let Some(why) = genie_launcher::uninstall::refusal(&roots.code, &roots.data, genie_launcher::uninstall::home_from_env().as_deref()) {
        return fail(&why);
    }
    if let Err(why) = host::stop_host(roots) {
        return fail(&why);
    }
    if let Err(why) = end_running_launcher(roots) {
        return fail(&why);
    }
    #[cfg(unix)]
    genie_launcher::desktop::remove_entries(roots);
    match genie_launcher::uninstall::remove_owned(roots) {
        Ok(removed) => {
            for path in &removed {
                println!("removed {}", path.display());
            }
        }
        Err(why) => return fail(&format!("the programs folder {} was not fully removed: {why}", roots.code.display())),
    }
    if roots.code.exists() {
        println!("kept {}: it holds files Genie did not install", roots.code.display());
    }
    println!("uninstalled: {}", roots.code.display());
    ExitCode::SUCCESS
}

/// The launcher running for this user, ended (it holds no state: the host is stopped first). Only the pid launcher.json
/// names, never this process.
fn end_running_launcher(roots: &Roots) -> Result<(), String> {
    use genie_launcher::spawn::{end, pid_alive, wait_gone};
    let Some(pid) = std::fs::read_to_string(roots.runtime_dir().join("launcher.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["pid"].as_u64())
        .map(|p| p as u32)
    else {
        return Ok(());
    };
    if pid == std::process::id() || !pid_alive(pid) {
        return Ok(());
    }
    end(pid);
    if wait_gone(pid, std::time::Duration::from_secs(10)) {
        Ok(())
    } else {
        Err(format!("Genie's launcher (pid {pid}) did not end, so its programs could not be removed."))
    }
}

/// One call to the running launcher, its answer printed.
fn print_call(roots: &Roots, method: &str, args: serde_json::Value) -> ExitCode {
    match control::call_running(roots, method, args) {
        Ok(Some(v)) => {
            println!("{v}");
            ExitCode::SUCCESS
        }
        Ok(None) => fail("Genie's launcher is not running."),
        Err(why) => fail(&why),
    }
}

/// "Shut down everything" from outside (an uninstaller, a script): asked of the running launcher, then waited for until it
/// has exited (it exits only after the host's graceful stop).
fn cmd_shut_down(roots: &Roots) -> ExitCode {
    let pid = std::fs::read_to_string(roots.runtime_dir().join("launcher.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["pid"].as_u64())
        .map(|p| p as u32);
    match control::call_running(roots, "launcher.shutDown", serde_json::json!([])) {
        Ok(Some(_)) => {}
        Ok(None) => return fail("Genie's launcher is not running."),
        Err(why) => return fail(&why),
    }
    let Some(pid) = pid else { return ExitCode::SUCCESS };
    if genie_launcher::spawn::wait_gone(pid, std::time::Duration::from_secs(16 * 60)) {
        println!("shut down: the launcher (pid {pid}) has exited");
        ExitCode::SUCCESS
    } else {
        fail(&format!("the launcher (pid {pid}) is still running"))
    }
}

fn private_code_root(roots: &Roots) -> Result<(), String> {
    if roots.code.exists() {
        secure::check_private(&roots.code)
    } else {
        Ok(())
    }
}

fn cmd_install(roots: &Roots, rest: &[String]) -> ExitCode {
    let mut from: Option<PathBuf> = None;
    let mut profile = install::kept_profile(roots);
    let mut channel = "stable".to_string();
    let mut i = 0;
    while i < rest.len() {
        let value = rest.get(i + 1).cloned();
        match rest[i].as_str() {
            "--from" => {
                from = value.map(PathBuf::from);
                i += 2;
            }
            "--profile" => {
                match value.as_deref().and_then(install::Profile::parse) {
                    Some(p) => profile = p,
                    None => return fail(&format!("install: unknown profile '{}'", value.unwrap_or_default())),
                }
                i += 2;
            }
            "--channel" => {
                match value.as_deref() {
                    Some(c @ ("stable" | "dev")) => channel = c.to_string(),
                    _ => return fail("--channel is stable or dev"),
                }
                i += 2;
            }
            "--yes" => i += 1,
            other => return fail(&format!("install: unknown option '{other}'")),
        }
    }
    let Some(from) = from else {
        return fail("install needs --from <folder> (downloads arrive with L6)");
    };
    if let Err(why) = std::fs::create_dir_all(&roots.code) {
        return fail(&format!("the programs folder {} could not be made: {why}", roots.code.display()));
    }
    if let Err(why) = secure::check_private(&roots.code) {
        return fail(&why);
    }
    let keys = keys::trusted_keys(roots);
    let options = install::InstallOptions { from, profile, channel, launcher_build: LAUNCHER_BUILD.to_string() };
    match install::install_from(roots, &options, &keys) {
        Ok(done) => {
            for d in done {
                println!("installed {} {}", d.track.as_str(), d.build);
            }
            // THE BRIDGE (L9): the bridge's installer runs this over the single-app install; its logon entry is replaced
            // by the launcher's and its two settings carried over. On any other install there is nothing to replace.
            genie_launcher::migrate::carry_over_here(roots);
            ExitCode::SUCCESS
        }
        Err(why) => fail(&why),
    }
}

/// The downloaded installer over a Genie that is here (Tynn #1532; over.rs). `look` is asked first: with no Genie of the
/// launcher's here the installer goes its ordinary way.
fn cmd_over(roots: Roots, rest: &[String]) -> ExitCode {
    use genie_launcher::over::{self, Found, Hand, Run};
    let look = rest.first().map_or(false, |a| a == "look");
    let mut from: Option<PathBuf> = None;
    let mut folder: Option<PathBuf> = None;
    let mut dir: Option<PathBuf> = None;
    let mut installer: Option<u32> = None;
    let (mut silent, mut damaged) = (false, false);
    let mut i = usize::from(look);
    while i < rest.len() {
        let value = rest.get(i + 1).cloned();
        i += match rest[i].as_str() {
            "--silent" => {
                silent = true;
                1
            }
            "--damaged" => {
                damaged = true;
                1
            }
            "--from" => {
                from = value.map(PathBuf::from);
                2
            }
            "--folder" => {
                folder = value.map(PathBuf::from);
                2
            }
            "--hand" => {
                dir = value.map(PathBuf::from);
                2
            }
            "--installer" => {
                installer = value.and_then(|v| v.parse().ok());
                2
            }
            other => return fail(&format!("over: unknown option '{other}'")),
        };
    }
    let Some(from) = from else { return fail("over needs --from <folder>") };
    let keys = keys::trusted_keys(&roots);
    let hand = dir.zip(installer).map(|(dir, installer)| Hand { dir, installer });
    let run = Run { roots, keys, from, folder, hand, damaged };
    if look {
        return ExitCode::from(if run.look() == Found::NotHere { over::NOT_HERE } else { over::DONE });
    }
    if let Err(why) = private_code_root(&run.roots) {
        run.said(&why);
        return ExitCode::from(over::REFUSED);
    }
    ExitCode::from(if silent { over::silent(&run) } else { over_window(&run) })
}

/// The question in Genie's own window. Where no window can be made nothing is changed, and that is said.
fn over_window(run: &genie_launcher::over::Run) -> u8 {
    #[cfg(feature = "ui")]
    let shown = genie_launcher::ui::run_over(run);
    #[cfg(not(feature = "ui"))]
    let shown: Result<u8, String> = Err("this launcher was built without its window".to_string());
    shown.unwrap_or_else(|why| {
        let words = format!("Genie was not updated: its window could not be shown ({why}). Nothing was changed.");
        run.said(&words);
        genie_launcher::forward::say(&words);
        genie_launcher::over::REFUSED
    })
}

/// The packages the bridge AppImage carries, when this launcher runs from its mount: `$APPDIR/packages` beside this
/// program, with `$APPIMAGE` set by the AppImage's runtime.
#[cfg(unix)]
fn bridge_packages() -> Option<PathBuf> {
    let appdir = PathBuf::from(std::env::var_os("APPDIR").filter(|v| !v.is_empty())?);
    std::env::var_os("APPIMAGE").filter(|v| !v.is_empty())?;
    let me = std::env::current_exe().ok()?;
    if !me.starts_with(&appdir) {
        return None;
    }
    packages_beside_me()
}

/// THE BRIDGE APPIMAGE (Tynn #1058 L9). electron-updater replaces the single app's AppImage with this one at the same
/// path, so a pinned or remembered path keeps working, and runs it (`APPIMAGE_SILENT_INSTALL=true`). Its first act is the
/// install of what it carries, the launcher included, as `genie install --from <its packages>` does: silent where Genie
/// was already here (the update, or the data root there), the setup window for a person running it fresh. Then the
/// installed launcher takes over with the same arguments; from then on this AppImage only starts it.
#[cfg(unix)]
fn cmd_bridge(roots: Roots, packages: PathBuf, text: Vec<String>) -> ExitCode {
    let exit_after = std::env::var("APPIMAGE_EXIT_AFTER_INSTALL").as_deref() == Ok("true");
    let was_here = bridge_installed(&roots).is_some();
    if !was_here {
        let silent = std::env::var("APPIMAGE_SILENT_INSTALL").as_deref() == Ok("true") || roots.runtime_dir().is_dir();
        eprintln!("genie: the bridge AppImage installs Genie's programs from {} ({})", packages.display(), if silent { "Genie was here: silently" } else { "the setup window" });
        if silent {
            // THE MOVE IS NEVER A BLANK SCREEN (the coordinator, 2026-11-27): the card from this first act until the
            // launcher's client window is up, the install and the hand-over on another thread meanwhile.
            let code = std::sync::Arc::new(std::sync::Mutex::new(ExitCode::SUCCESS));
            let out = code.clone();
            let r = roots.clone();
            let from = packages.clone();
            let work: Box<dyn FnOnce() + Send> = Box::new(move || {
                let c = bridge_install(&r, &from, text, exit_after);
                *out.lock().unwrap_or_else(|p| p.into_inner()) = c;
            });
            #[cfg(feature = "ui")]
            if exit_after {
                work();
            } else if let Err(why) = genie_launcher::ui::run_moving_card(&roots, Some(work)) {
                eprintln!("genie: the moving card: {why}");
            }
            #[cfg(not(feature = "ui"))]
            work();
            let c = *code.lock().unwrap_or_else(|p| p.into_inner());
            return c;
        }
        let done = match cmd_setup(&roots, packages.clone(), "stable".to_string(), false) {
            Ok(()) => ExitCode::SUCCESS,
            Err(why) => fail(&why),
        };
        if bridge_installed(&roots).is_none() {
            return done;
        }
    }
    if exit_after {
        return ExitCode::SUCCESS;
    }
    // OPENED BY A PERSON OVER A GENIE THAT IS HERE (Tynn #1532): an AppImage that brings a newer one asks, and updates it. This
    // file is also what many people start Genie with, long after that Genie has updated itself: with the same or an older
    // one in it, it opens the installed Genie, as it always did. A link or an option is for that Genie too.
    let plain = text.iter().all(|a| a == "--no-sandbox") && std::env::var("APPIMAGE_SILENT_INSTALL").as_deref() != Ok("true");
    if was_here && plain {
        if let Some(code) = bridge_over(&roots, &packages) {
            return code;
        }
    }
    hand_over_from_bridge(&roots, text)
}

/// The update by what this AppImage brings: `None` when Genie is to be opened as it is.
#[cfg(unix)]
fn bridge_over(roots: &Roots, packages: &std::path::Path) -> Option<ExitCode> {
    use genie_launcher::over::{self, Found, Run};
    let run = Run { roots: roots.clone(), keys: keys::trusted_keys(roots), from: packages.to_path_buf(), folder: None, hand: None, damaged: false };
    match run.look() {
        Found::Newer { .. } | Found::Refused(_) => {}
        Found::Same { have } => {
            run.log(&format!("this AppImage brings {}, which is installed: Genie is opened", have.build));
            return None;
        }
        Found::Older { have, brings } => {
            run.log(&format!("this AppImage brings {}, and the newer {} is installed: nothing is changed and Genie is opened", brings.build, have.build));
            return None;
        }
        Found::NotHere => return None,
    }
    let code = over_window(&run);
    // Cancelled with no Genie running: the person still wanted Genie.
    if code == over::CANCELLED && over::running_launcher(roots).is_none() {
        return None;
    }
    Some(ExitCode::from(code))
}

#[cfg(unix)]
fn bridge_installed(r: &Roots) -> Option<String> {
    genie_launcher::state::read(&r.state_file()).ok().and_then(|s| s.track("launcher").and_then(|t| t.current.clone()))
}

/// The bridge's silent install of what it carries, then the hand-over to the installed launcher (unless electron-updater
/// asked it to exit after the install).
#[cfg(unix)]
fn bridge_install(roots: &Roots, packages: &std::path::Path, text: Vec<String>, exit_after: bool) -> ExitCode {
    let done = cmd_install(roots, &["--from".to_string(), packages.display().to_string(), "--yes".to_string()]);
    if bridge_installed(roots).is_none() {
        genie_launcher::migrate::log_line(roots, "the bridge's install did not complete");
        return done;
    }
    genie_launcher::migrate::log_line(roots, "the bridge installed Genie's programs");
    if exit_after {
        return ExitCode::SUCCESS;
    }
    hand_over_from_bridge(roots, text)
}

/// The installed launcher started with the bridge's arguments (less the Electron ones), and this bridge done.
#[cfg(unix)]
fn hand_over_from_bridge(roots: &Roots, text: Vec<String>) -> ExitCode {
    let Some(build) = bridge_installed(roots) else { return fail("the bridge installed no launcher") };
    let Some(program) = roots.program(genie_launcher::layout::Track::Launcher, &build) else { return fail("not a track build") };
    // What the old updater and the AppImage's desktop entry add for an Electron app (`--updated`, `--no-sandbox`) means
    // nothing to the launcher.
    let args: Vec<String> = text.into_iter().filter(|a| a != "--updated" && a != "--no-sandbox").collect();
    match genie_launcher::spawn::start_window(&program, &args, &[], &roots.logs_dir().join("genie-launcher.log")) {
        Ok(pid) => {
            genie_launcher::migrate::log_line(roots, &format!("the bridge handed over to the installed launcher {build} (pid {pid})"));
            ExitCode::SUCCESS
        }
        Err(why) => fail(&why),
    }
}

#[cfg(windows)]
fn compat(mode: &str, args: &[OsString]) -> i32 {
    match mode {
        "detach" => genie_launcher::win::detach_main(args),
        "job" => genie_launcher::win::job_main(args),
        "owner-check" => genie_launcher::owner_check::owner_check_main(args),
        "meter" => genie_launcher::meter::main(),
        _ => genie_launcher::win::pipe_owner_only_main(args),
    }
}

#[cfg(not(windows))]
fn compat(mode: &str, _args: &[OsString]) -> i32 {
    eprintln!("genie: {mode} is a Windows mode (genie-launch.exe's)");
    LAUNCH_FAILED
}

fn code(n: i32) -> ExitCode {
    // The child's own code, as genie-launch.exe returned it (job): the low byte is what an exit status can carry
    // everywhere; Windows keeps the whole value through std::process::exit.
    #[cfg(windows)]
    {
        std::process::exit(n);
    }
    #[cfg(not(windows))]
    {
        ExitCode::from((n & 0xff) as u8)
    }
}

fn fail(why: &str) -> ExitCode {
    eprintln!("genie: {why}");
    ExitCode::from(LAUNCH_FAILED as u8)
}
