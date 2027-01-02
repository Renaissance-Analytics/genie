//! A STAND-IN FOR genie-host AND genie-client in the launcher's tests (built only with the `test-keys` feature). As a
//! host it does what the launcher relies on: binds its endpoint, writes `host.token` and `host.json` (pid, endpoint,
//! protocol 4, its GENIE_HOST_BUILD), answers `hello` with the token by a `welcome`, `engine.ping`, and `engine.shutdown`
//! by exiting. As a client (any of `--host`, `--genie-browser`, `--open-window`, `--doctor`) it writes its arguments to
//! `<GENIE_HOME>/client-args.txt`, and its own path with what the launcher handed it (GENIE_LAUNCHER_EXE,
//! GENIE_LAUNCHER_HOST_BUILD) to `<GENIE_HOME>/client-env.txt`, and exits. As a host it prints the same, and its
//! GENIE_RESOURCES. FAKE_HOST_MODE=exit-at-boot makes the host exit at once.
//!
//! L5 (Tynn #1058): a mode may also be written in `<GENIE_HOME>/fake-host-mode.txt` (one test's host, not every child of
//! the test process). `slow-stop`: `engine.shutdown` takes ~2.5 s, writing its progress to `<runtime>/host-stopping.json`
//! every 250 ms as genie-host does (one process fewer each time), then a clean exit. `stall-stop`: it writes its progress
//! once and then never moves or exits. `slow-mail` (Tynn #1577): it is in its `mail` step for 30 s, the longest genie-host gives the
//! copy of the mail (MAIL_COPY_AT_STOP_MS), and says nothing meanwhile; so too after it asked for an update's swap. Every clean exit writes `<GENIE_HOME>/host-clean-exit.txt` last (genie-host's
//! clean-exit marker: a host ended before it is a crash at the next boot). As a client, `<GENIE_HOME>/fake-client-mode.txt`
//! = `stay` keeps it running: it attaches to the launcher (`launcher.attach`) and exits only when the launcher says
//! `launcher.closeUi`, writing `<GENIE_HOME>/client-closed-<pid>.txt` first. Tynn #1364: `fail` exits with 7 at once;
//! `linger` exits with 0 after 3 s; `never-up` stays without ever attaching. No mode: it exits with 0 at once, as Genie's
//! second start does when a window is open (it hands over to that one).
//!
//! L6 (updates): every host step is a line of `<GENIE_HOME>/journal.txt` (`boot <pid> <build> current=<state.json's host
//! current> prev-alive=<the host booted before it still running>`, `drain`, `stop`, `exit`, `restore`, `shutdown`), so a
//! test reads the order across processes. A mode may be one build's (`fake-host-mode-<build>.txt`); `hang` never writes
//! host.json or answers. `engine.updates install` is genie-host's install through its UpdateHost: the drain (who comes
//! back written to `<runtime>/running-at-quit.json`), the stop, `launcher.apply {track: host, afterPid}`, then the exit.
//! At boot a host that finds `running-at-quit.json` restores from it once and spends it. A staying client writes each
//! `launcher.updateReady` it is told to `<GENIE_HOME>/client-update-ready-<pid>.txt`. `--handover <pid>` is a new launcher
//! that never takes the pipe: it writes `<GENIE_HOME>/handover-pid.txt` and waits.
//!
//! Tynn #1129: as genie-host's UpdateHost does (src/main/updater.ts finishInstall), after the drain the host asks the
//! launcher again whether its update is still ready (`launcher.updates {tools: false}`, src/main/launcher-updates.ts
//! prepareInstall); if not, it journals `not-ready <pid>`, stops nothing and keeps running, its updater in `error`.
//! `engine.updates state` answers `{phase: installing}` while it drains, `{phase: error, error}` after such a failure,
//! else `{phase: idle}`. Mode `slow-drain`: the drain takes 4 s. Mode `refuse-after-drain`: the re-check always fails.
//! Mode `calls-off` (Tynn #1146): the launcher's yes does not reach it, so it stops nothing and its updater is in `error`.
//! `calls-off-stopped`: the same of a host from before that, which had stopped everything as it asked.
//! Mode `client-only-installing`: `state` answers `{phase: installing, scope: {kind: client-only}}`, as genie-host's
//! updater can read after a window-only install (it has no drain to go back from).
//!
//! L7 (the host's tools): `engine.toolchain` as genie-host answers the launcher (src/main/launcher-toolchain.ts): `state`
//! and `check` answer the rows in `<GENIE_HOME>/fake-host-tools.json` (else one Node row, 24.10.0 → 24.11.1), and write
//! `toolchain-state` / `toolchain-check` to `<GENIE_HOME>/toolchain.txt` (not the lifecycle journal); `update [{tool, version,
//! confirmed}]` writes `toolchain-update <pid> <tool>
//! <version> confirmed=<bool>` and answers `{started}`: the install is the host's, never the launcher's.

//!
//! Tynn #1153 (a new host is waited for while it moves; a host the launcher ended is no crash): the drain writes
//! `<runtime>/clean-exit.json` as genie-host does. Modes: `slow-start` writes a step to `<runtime>/host-starting.json` every
//! 500 ms for 10 s, then serves; `stuck-start` writes one step and hangs; `updates-first` is a host from before #1153: it
//! writes `<runtime>/startup-updates.json` (no pid) once, updates for 8 s, then serves; `spend-and-hang` takes the clean-exit
//! marker away and empties running-at-quit.json, then hangs; `crash-signed` signs the marker with its own boot and exits 3.
//! `engine.activity` answers `<GENIE_HOME>/fake-activity.json` when there is one (else unsupported, as before); its
//! `safeMode` part is said as the host's `safeMode.event`, before the answer.

use genie_launcher::local::LocalListener;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// The drain is under way (`engine.updates state` answers `installing`).
static DRAINING: AtomicBool = AtomicBool::new(false);
/// Why the last install did not happen (`engine.updates state` answers `error`).
static FAILED: Mutex<Option<String>> = Mutex::new(None);

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let home = PathBuf::from(std::env::var("GENIE_HOME").expect("GENIE_HOME"));
    println!("fake {} args {:?} cwd {}", std::process::id(), args, std::env::current_dir().unwrap().display());
    let env = |k: &str| std::env::var(k).unwrap_or_else(|_| "-".to_string());
    let exe = std::env::current_exe().unwrap().display().to_string();
    if args.iter().any(|a| a == "--handover") {
        let _ = std::fs::write(home.join("handover-pid.txt"), std::process::id().to_string());
        std::thread::sleep(std::time::Duration::from_secs(120));
        return;
    }
    if args.iter().any(|a| a == "--host" || a == "--genie-browser" || a == "--open-window" || a == "--doctor") {
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(home.join("client-args.txt")).unwrap();
        writeln!(f, "{}", args.join(" ")).unwrap();
        let mut e = std::fs::OpenOptions::new().create(true).append(true).open(home.join("client-env.txt")).unwrap();
        writeln!(e, "{} | exe={exe} launcher={} hostBuild={}", args.join(" "), env("GENIE_LAUNCHER_EXE"), env("GENIE_LAUNCHER_HOST_BUILD")).unwrap();
        drop(e);
        drop(f);
        if std::fs::read_to_string(home.join("fake-client-mode.txt")).map(|m| m.trim() == "stay").unwrap_or(false) && !args.iter().any(|a| a == "--genie-browser") {
            stay_attached(&home);
        }
        match std::fs::read_to_string(home.join("fake-client-mode.txt")).unwrap_or_default().trim() {
            "fail" => std::process::exit(7),
            "linger" => std::thread::sleep(std::time::Duration::from_secs(3)),
            "never-up" => std::thread::sleep(std::time::Duration::from_secs(60)),
            _ => {}
        }
        return;
    }
    println!("fake host env exe={exe} launcher={} resources={}", env("GENIE_LAUNCHER_EXE"), env("GENIE_RESOURCES"));
    let build = std::env::var("GENIE_HOST_BUILD").unwrap_or_default();
    let mode = std::env::var("FAKE_HOST_MODE")
        .ok()
        .or_else(|| std::fs::read_to_string(home.join(format!("fake-host-mode-{build}.txt"))).ok().map(|m| m.trim().to_string()))
        .or_else(|| std::fs::read_to_string(home.join("fake-host-mode.txt")).ok().map(|m| m.trim().to_string()))
        .unwrap_or_default();
    let me = std::process::id();
    let prev_alive = last_boot(&home).map(|p| p != me && genie_launcher::spawn::pid_alive(p)).unwrap_or(false);
    journal(&home, &format!("boot {me} {build} current={} prev-alive={prev_alive}", state_host_current()));
    if mode == "exit-at-boot" {
        journal(&home, &format!("exit-at-boot {me}"));
        std::process::exit(3);
    }
    // Its disk is full, or cannot be written: genie-host's exit codes for it (Tynn #1852).
    if let Some(code) = mode.strip_prefix("no-room-") {
        std::process::exit(code.parse().expect("no-room-<exit code>"));
    }
    if mode == "hang" {
        journal(&home, &format!("hang {me}"));
        loop {
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
    }
    let runtime = home.join("runtime");
    std::fs::create_dir_all(&runtime).unwrap();
    let hang = || loop {
        std::thread::sleep(std::time::Duration::from_secs(60));
    };
    let starting = |step: &str| {
        let _ = std::fs::write(runtime.join("host-starting.json.tmp"), json!({"pid": me, "step": step, "at": 0}).to_string());
        let _ = std::fs::rename(runtime.join("host-starting.json.tmp"), runtime.join("host-starting.json"));
    };
    match mode.as_str() {
        "slow-start" => {
            for n in 0..20 {
                starting(&format!("step {n}"));
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
            let _ = std::fs::remove_file(runtime.join("host-starting.json"));
        }
        "stuck-start" => {
            starting("hosting");
            hang();
        }
        "updates-first" => {
            let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
            let _ = std::fs::write(runtime.join("startup-updates.json"), json!({"step": "Updating Codex", "startedAt": at, "limitMs": 180_000}).to_string());
            std::thread::sleep(std::time::Duration::from_secs(8));
            let _ = std::fs::remove_file(runtime.join("startup-updates.json"));
        }
        "spend-and-hang" => {
            let _ = std::fs::remove_file(runtime.join("clean-exit.json"));
            let _ = std::fs::write(runtime.join("running-at-quit.json"), "[]");
            hang();
        }
        "crash-signed" => {
            let mut v: Value = std::fs::read_to_string(runtime.join("clean-exit.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
            v["boot"] = json!({"pid": me, "build": build, "at": 0});
            let _ = std::fs::write(runtime.join("clean-exit.json"), v.to_string());
            std::process::exit(3);
        }
        _ => {}
    }
    let endpoint = if cfg!(windows) { format!(r"\\.\pipe\genie-host-fake-{}", std::process::id()) } else { runtime.join("host.sock").display().to_string() };
    let listener = LocalListener::bind(&endpoint).expect("bind");
    let token = format!("t{}", std::process::id());
    std::fs::write(runtime.join("host.token"), &token).unwrap();
    let record = json!({"pid": std::process::id(), "endpoint": endpoint, "protocol": 4, "build": build, "startedAt": 1});
    std::fs::write(runtime.join("host.json.tmp"), record.to_string()).unwrap();
    std::fs::rename(runtime.join("host.json.tmp"), runtime.join("host.json")).unwrap();
    println!("fake host up on {endpoint}");
    // The once-only restore: the record is spent only by a restore that happened.
    let roster = runtime.join("running-at-quit.json");
    if let Ok(text) = std::fs::read_to_string(&roster) {
        journal(&home, &format!("restore {me} {}", text.trim()));
        let _ = std::fs::remove_file(&roster);
    }
    loop {
        let Ok(stream) = listener.accept() else { continue };
        let token = token.clone();
        let build = build.clone();
        let runtime = runtime.clone();
        let home = home.clone();
        let mode = mode.clone();
        std::thread::spawn(move || {
            let mut out = stream.try_clone().unwrap();
            let mut welcomed = false;
            for line in BufReader::new(stream).lines() {
                let Ok(line) = line else { return };
                let Ok(frame) = serde_json::from_str::<Value>(&line) else { return };
                if !welcomed {
                    if frame["kind"] == "hello" && frame["auth"]["token"] == token.as_str() {
                        welcomed = true;
                        let _ = writeln!(out, "{}", json!({"kind": "welcome", "connectionId": "c1", "host": "fake", "isOwner": true, "workspaceId": null, "protocol": 4, "build": build, "pid": std::process::id()}));
                        continue;
                    }
                    let _ = writeln!(out, "{}", json!({"kind": "refused", "reason": "bad token"}));
                    return;
                }
                let id = frame["id"].clone();
                match frame["method"].as_str() {
                    Some("engine.updates") if frame["args"][0] == "install" => {
                        let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": true, "value": {"installing": true}}));
                        let _ = out.flush();
                        let me = std::process::id();
                        DRAINING.store(true, Ordering::SeqCst);
                        *FAILED.lock().unwrap() = None;
                        journal(&home, &format!("drain {me}"));
                        // The mode as it is now (a test may set this build's after the host booted).
                        let mode = std::fs::read_to_string(home.join(format!("fake-host-mode-{build}.txt"))).map(|m| m.trim().to_string()).unwrap_or_else(|_| mode.clone());
                        if mode == "slow-drain" {
                            std::thread::sleep(std::time::Duration::from_secs(4));
                        }
                        // STILL THERE? As genie-host asks after its drain: the update is still ready at the launcher's.
                        let still = ask_launcher_value(&home, "launcher.updates", json!([{"tools": false}]));
                        let ready = mode != "refuse-after-drain"
                            && still.as_ref().and_then(|v| v["tracks"].as_array().cloned()).map_or(false, |rows| rows.iter().any(|r| r["track"] == "host" && r["state"] == "ready"));
                        if !ready {
                            journal(&home, &format!("not-ready {me}"));
                            *FAILED.lock().unwrap() = Some("That update is no longer ready here; check for updates again".to_string());
                            DRAINING.store(false, Ordering::SeqCst);
                            continue;
                        }
                        let _ = std::fs::write(runtime.join("running-at-quit.json"), r#"{"agents":["Researcher","Builder","Reviewer"]}"#);
                        journal(&home, &format!("stop {me}"));
                        let ask = if mode == "calls-off" { json!([{"track": "host", "afterPid": me, "stillRuns": true}]) } else { json!([{"track": "host", "afterPid": me}]) };
                        let asked = ask_launcher(&home, "launcher.apply", ask);
                        journal(&home, &format!("apply-asked {me} {asked}"));
                        if mode.starts_with("calls-off") {
                            *FAILED.lock().unwrap() = Some("Genie's launcher did not take the update: it took too long to answer".to_string());
                            DRAINING.store(false, Ordering::SeqCst);
                            continue;
                        }
                        if mode == "slow-mail" {
                            std::thread::sleep(std::time::Duration::from_secs(30));
                        }
                        let _ = std::fs::remove_file(runtime.join("host.json"));
                        let _ = std::fs::write(home.join("host-clean-exit.txt"), format!("{me}"));
                        let _ = std::fs::write(runtime.join("clean-exit.json"), json!({"at": 1, "reason": "an update is installing", "pid": me}).to_string());
                        journal(&home, &format!("exit {me}"));
                        std::process::exit(0);
                    }
                    Some("engine.toolchain") => {
                        let me = std::process::id();
                        let rows = || -> Value {
                            std::fs::read_to_string(home.join("fake-host-tools.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| {
                                json!({"rows": [{"tool": "node", "label": "Node", "installed": "24.10.0", "to": "24.11.1", "tone": "update-available"}], "checkedAt": 1, "checking": false})
                            })
                        };
                        let answer = match frame["args"][0].as_str() {
                            Some("state") => {
                                tool_journal(&home, &format!("toolchain-state {me}"));
                                json!({"kind": "result", "id": id, "ok": true, "value": rows()})
                            }
                            Some("check") => {
                                tool_journal(&home, &format!("toolchain-check {me}"));
                                json!({"kind": "result", "id": id, "ok": true, "value": rows()})
                            }
                            Some("update") => {
                                let a = &frame["args"][1][0];
                                let tool = a["tool"].as_str().unwrap_or("-");
                                let version = a["version"].as_str().unwrap_or("-");
                                tool_journal(&home, &format!("toolchain-update {me} {tool} {version} confirmed={}", a["confirmed"] == true));
                                json!({"kind": "result", "id": id, "ok": true, "value": {"started": true, "tool": tool, "version": version}})
                            }
                            other => json!({"kind": "result", "id": id, "ok": false, "reason": format!("Genie’s launcher may not ask the toolchain for {}.", other.unwrap_or("-"))}),
                        };
                        let _ = writeln!(out, "{answer}");
                    }
                    // The tray's "Open Genie Browser" (tests/tray_browser.rs): `engine.browser open [address, activation]`,
                    // held as genie-host holds it for a Browser not yet linked; a line of `<GENIE_HOME>/browser.txt`.
                    Some("engine.browser") => {
                        let method = frame["args"][0].as_str().unwrap_or("-");
                        let args = frame["args"].get(1).cloned().unwrap_or(json!([]));
                        browser_journal(&home, &format!("browser-{method} {} {args}", std::process::id()));
                        let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": true, "value": {"browserUp": false}}));
                    }
                    Some("engine.updates") if frame["args"][0] == "forceDrain" => {
                        journal(&home, &format!("force-drain {} {}", std::process::id(), frame["args"][1]));
                        let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": true, "value": true}));
                    }
                    Some("engine.updates") if frame["args"][0] == "state" => {
                        let failed = FAILED.lock().unwrap().clone();
                        let now = std::fs::read_to_string(home.join(format!("fake-host-mode-{build}.txt"))).map(|m| m.trim().to_string()).unwrap_or_else(|_| mode.clone());
                        let state = if now == "client-only-installing" {
                            json!({"phase": "installing", "error": null, "scope": {"kind": "client-only"}})
                        } else if DRAINING.load(Ordering::SeqCst) {
                            json!({"phase": "installing", "error": null})
                        } else if let Some(why) = failed {
                            json!({"phase": "error", "error": why})
                        } else {
                            json!({"phase": "idle", "error": null})
                        };
                        let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": true, "value": state}));
                    }
                    Some("engine.activity") if home.join("fake-activity.json").is_file() => {
                        let v: Value = std::fs::read_to_string(home.join("fake-activity.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
                        if v["safeMode"].is_boolean() {
                            let _ = writeln!(out, "{}", json!({"kind": "event", "channel": "safeMode.event", "payload": {"active": v["safeMode"]}}));
                        }
                        let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": true, "value": v}));
                    }
                    Some("engine.ping") => { let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": true, "value": "pong"})); }
                    Some("engine.shutdown") => {
                        let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": true, "value": true}));
                        let _ = out.flush();
                        println!("fake host shutting down ({})", if mode.is_empty() { "quick" } else { mode.as_str() });
                        let progress = |step: &str, remaining: u32| {
                            let tmp = runtime.join("host-stopping.json.tmp");
                            let _ = std::fs::write(&tmp, json!({"pid": std::process::id(), "step": step, "remaining": remaining, "at": 0}).to_string());
                            let _ = std::fs::rename(&tmp, runtime.join("host-stopping.json"));
                        };
                        if mode == "stall-stop" {
                            progress("hosting", 1);
                            loop {
                                std::thread::sleep(std::time::Duration::from_secs(60));
                            }
                        }
                        if mode == "slow-mail" {
                            progress("mail", 0);
                            std::thread::sleep(std::time::Duration::from_secs(30));
                        }
                        if mode == "slow-stop" {
                            for remaining in (0..10).rev() {
                                progress("processes", remaining);
                                std::thread::sleep(std::time::Duration::from_millis(250));
                            }
                        }
                        let _ = std::fs::remove_file(runtime.join("host.json"));
                        std::thread::sleep(std::time::Duration::from_millis(200));
                        let _ = std::fs::write(home.join("host-clean-exit.txt"), format!("{}", std::process::id()));
                        println!("fake host shut down");
                        journal(&home, &format!("shutdown {}", std::process::id()));
                        std::process::exit(0);
                    }
                    _ => { let _ = writeln!(out, "{}", json!({"kind": "result", "id": id, "ok": false, "reason": "unknown", "code": "unsupported"})); }
                }
            }
        });
    }
}

/// A client that stays: attached to the launcher until it says `launcher.closeUi` (then a clean exit), or two minutes.
fn stay_attached(home: &std::path::Path) {
    let me = std::process::id();
    let runtime = home.join("runtime");
    let attach = || -> Option<(genie_launcher::local::LocalStream, BufReader<genie_launcher::local::LocalStream>)> {
        let rec: Value = serde_json::from_str(&std::fs::read_to_string(runtime.join("launcher.json")).ok()?).ok()?;
        let token = std::fs::read_to_string(runtime.join("launcher.token")).ok()?;
        let stream = genie_launcher::local::LocalStream::connect(rec["endpoint"].as_str()?, std::time::Duration::from_secs(5)).ok()?;
        let mut out = stream.try_clone().ok()?;
        let mut lines = BufReader::new(stream);
        writeln!(out, "{}", json!({"kind": "hello", "auth": {"kind": "token", "token": token.trim()}, "label": "fake client", "track": "client", "build": "2026.11.25-1", "schema": "2026.11.25", "minSchema": "2026.10.26", "capabilities": ["launcher@1"]})).ok()?;
        out.flush().ok()?;
        let mut line = String::new();
        lines.read_line(&mut line).ok()?;
        writeln!(out, "{}", json!({"kind": "call", "id": 1, "method": "launcher.attach", "args": [{"pid": me}]})).ok()?;
        out.flush().ok()?;
        Some((out, lines))
    };
    let t = std::time::Instant::now();
    if let Some((_out, lines)) = attach() {
        for line in lines.lines() {
            let Ok(line) = line else { break };
            let Ok(frame) = serde_json::from_str::<Value>(&line) else { continue };
            if frame["kind"] == "event" && frame["name"] == "launcher.updateReady" {
                let mut f = std::fs::OpenOptions::new().create(true).append(true).open(home.join(format!("client-update-ready-{me}.txt"))).unwrap();
                let _ = writeln!(f, "{frame}");
                continue;
            }
            if frame["kind"] == "event" && frame["name"] == "launcher.closeUi" {
                let _ = std::fs::write(home.join(format!("client-closed-{me}.txt")), "closeUi");
                println!("fake client {me}: the launcher closed the UI");
                std::process::exit(0);
            }
        }
    }
    // Not attached, or the launcher went: it stays up anyway, so a launcher that does not close it is seen.
    while t.elapsed() < std::time::Duration::from_secs(120) {
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

/// One line of `<GENIE_HOME>/journal.txt`.
fn journal(home: &std::path::Path, line: &str) {
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(home.join("journal.txt")).unwrap();
    writeln!(f, "{line}").unwrap();
}

/// One line of `<GENIE_HOME>/browser.txt`: what the launcher asked of the host's browser service.
fn browser_journal(home: &std::path::Path, line: &str) {
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(home.join("browser.txt")).unwrap();
    writeln!(f, "{line}").unwrap();
}

/// One line of `<GENIE_HOME>/toolchain.txt`: what the launcher asked of the host's tools (L7). Kept apart from the
/// lifecycle journal, whose exact order the L6 tests read.
fn tool_journal(home: &std::path::Path, line: &str) {
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(home.join("toolchain.txt")).unwrap();
    writeln!(f, "{line}").unwrap();
}

/// The pid of the last host that booted, by the journal.
fn last_boot(home: &std::path::Path) -> Option<u32> {
    let text = std::fs::read_to_string(home.join("journal.txt")).ok()?;
    text.lines().rev().find_map(|l| l.strip_prefix("boot ").and_then(|r| r.split_whitespace().next()).and_then(|p| p.parse().ok()))
}

/// state.json's host `current`, as the launcher pointed it (GENIE_CODE_ROOT, inherited from the launcher).
fn state_host_current() -> String {
    let Some(code) = std::env::var_os("GENIE_CODE_ROOT") else { return "-".to_string() };
    let path = std::path::Path::new(&code).join("state.json");
    let v: Value = std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    v["tracks"]["host"]["current"].as_str().unwrap_or("-").to_string()
}

/// One call to this user's launcher, as genie-host makes it: `ok`, or why not.
fn ask_launcher(home: &std::path::Path, method: &str, args: Value) -> String {
    match launcher_result(home, method, args) {
        Some(v) if v["ok"] == true => "ok".to_string(),
        Some(v) => format!("refused: {}", v["reason"]),
        None => "no-launcher".to_string(),
    }
}

/// One call to this user's launcher: its answer's value, or None (refused, or no launcher answered).
fn ask_launcher_value(home: &std::path::Path, method: &str, args: Value) -> Option<Value> {
    launcher_result(home, method, args).filter(|v| v["ok"] == true).map(|v| v["value"].clone())
}

/// One call to this user's launcher: its result frame.
fn launcher_result(home: &std::path::Path, method: &str, args: Value) -> Option<Value> {
    let runtime = home.join("runtime");
    let run = || -> Option<Value> {
        let rec: Value = serde_json::from_str(&std::fs::read_to_string(runtime.join("launcher.json")).ok()?).ok()?;
        let token = std::fs::read_to_string(runtime.join("launcher.token")).ok()?;
        let stream = genie_launcher::local::LocalStream::connect(rec["endpoint"].as_str()?, std::time::Duration::from_secs(5)).ok()?;
        let mut out = stream.try_clone().ok()?;
        let mut lines = BufReader::new(stream);
        let hello = json!({"kind": "hello", "auth": {"kind": "token", "token": token.trim()}, "label": "genie host", "track": "host",
            "build": "2026.11.25-1", "schema": "2026.11.25", "minSchema": "2026.10.26", "capabilities": ["launcher@1"]});
        writeln!(out, "{hello}").ok()?;
        out.flush().ok()?;
        let mut line = String::new();
        lines.read_line(&mut line).ok()?;
        writeln!(out, "{}", json!({"kind": "call", "id": 1, "method": method, "args": args})).ok()?;
        out.flush().ok()?;
        loop {
            let mut line = String::new();
            if lines.read_line(&mut line).ok()? == 0 {
                return None;
            }
            let v: Value = serde_json::from_str(&line).ok()?;
            if v["kind"] == "result" {
                return Some(v);
            }
        }
    };
    run()
}
