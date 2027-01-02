//! STARTING AND STOPPING THE HOST. `ensure_host`: adopt a live host that answers a `hello` on the engine protocol the
//! launcher speaks, else start `host.current` from its verified folder, detached, inheriting only its log, and wait for
//! it to write `host.json` and answer, for as long as its start moves (Tynn #1153). `stop_host`: the graceful stop (`engine.shutdown`), then wait for its pid.

use crate::layout::Roots;
use ed25519_dalek::VerifyingKey;
use serde_json::Value;
use std::time::Duration;

/// How long a new host's start may stand still before it has written host.json and answered a hello (the spec's rollback
/// bound, 60 s). Until Tynn #1153 it was the whole of its start.
pub const HOST_READY: Duration = Duration::from_secs(60);
/// How long a host has to go after `engine.shutdown`: above the longest its stop waits for agents, a tool, the copy of the mail and the
/// saves, 160 s together when a busy disk holds the copy back (Tynn #1684). Ending the processes and the hosting is not in those 160 s.
pub const HOST_GONE: Duration = Duration::from_secs(180);

/// `HOST_GONE`, or GENIE_LAUNCHER_HOST_GONE_MS (a test's).
pub fn host_gone() -> Duration {
    env_ms("GENIE_LAUNCHER_HOST_GONE_MS").unwrap_or(HOST_GONE)
}

/// `<data root>/runtime/host.json`, as genie-host writes it (`src/core/engine-protocol.ts` `HostRecord`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostRecord {
    pub pid: u32,
    pub endpoint: String,
    pub protocol: u64,
    pub build: String,
}

use crate::folder::{verify_build, HashScope};
use crate::layout::{Track, HOST_ENTRY};
use crate::local::LocalStream;
use crate::spawn::{end, pid_alive, start_detached, wait_gone};
use crate::{state, ENGINE_PROTOCOL};
use serde_json::json;
use std::io::{BufRead, BufReader, Write};
use std::sync::mpsc;
use std::time::Instant;

/// What the launcher says in its hello to a host.
pub const LINK_LABEL: &str = "genie launcher";

pub fn parse_record(text: &str) -> Option<HostRecord> {
    let v: Value = serde_json::from_str(text).ok()?;
    let pid = u32::try_from(v.get("pid")?.as_u64()?).ok()?;
    let endpoint = v.get("endpoint")?.as_str()?.to_string();
    let protocol = v.get("protocol")?.as_u64()?;
    let build = v.get("build")?.as_str()?.to_string();
    v.get("startedAt")?.as_f64()?;
    Some(HostRecord { pid, endpoint, protocol, build })
}

pub fn read_record(roots: &Roots) -> Option<HostRecord> {
    parse_record(&std::fs::read_to_string(roots.runtime_dir().join("host.json")).ok()?)
}

fn read_token(roots: &Roots) -> Result<String, String> {
    std::fs::read_to_string(roots.runtime_dir().join("host.token")).map(|t| t.trim().to_string()).map_err(|_| "the host left no token".to_string())
}

/// One conversation with the host, bounded by `timeout`: hello, then each call in turn. The welcome, then each result.
fn converse(record: &HostRecord, token: &str, calls: &[(&str, Value)], timeout: Duration) -> Result<Vec<Value>, String> {
    converse_hearing(record, token, calls, timeout).map(|(answers, _)| answers)
}

/// `converse`, and whether the host is in safe mode, which it tells every link as it opens (`safeMode.event`).
fn converse_hearing(record: &HostRecord, token: &str, calls: &[(&str, Value)], timeout: Duration) -> Result<(Vec<Value>, Option<bool>), String> {
    let endpoint = record.endpoint.clone();
    let token = token.to_string();
    let calls: Vec<(String, Value)> = calls.iter().map(|(m, a)| (m.to_string(), a.clone())).collect();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let run = || -> Result<(Vec<Value>, Option<bool>), String> {
            let mut safe = None;
            let stream = LocalStream::connect(&endpoint, timeout).map_err(|e| format!("the host's endpoint did not answer ({e})"))?;
            let mut out = stream.try_clone().map_err(|e| e.to_string())?;
            let mut lines = BufReader::new(stream);
            let mut read = |what: &str| -> Result<Value, String> {
                let mut line = String::new();
                match lines.read_line(&mut line) {
                    Ok(0) => Err(format!("the host closed the link before {what}")),
                    Ok(_) => serde_json::from_str(&line).map_err(|_| format!("the host's {what} is not JSON")),
                    Err(e) => Err(format!("the host's link failed before {what} ({e})")),
                }
            };
            writeln!(out, "{}", json!({"kind": "hello", "auth": {"kind": "token", "token": token}, "label": LINK_LABEL})).map_err(|e| e.to_string())?;
            out.flush().map_err(|e| e.to_string())?;
            let welcome = read("its welcome")?;
            if welcome["kind"] != "welcome" {
                return Err(format!("the host refused the launcher: {}", welcome["reason"].as_str().unwrap_or("no reason given")));
            }
            let mut answers = vec![welcome];
            for (i, (method, args)) in calls.iter().enumerate() {
                let id = i as u64 + 1;
                writeln!(out, "{}", json!({"kind": "call", "id": id, "method": method, "args": args})).map_err(|e| e.to_string())?;
                out.flush().map_err(|e| e.to_string())?;
                loop {
                    let v = read(method)?;
                    if v["kind"] == "event" && v["channel"] == "safeMode.event" {
                        safe = v["payload"]["active"].as_bool();
                    }
                    if v["kind"] == "result" && v["id"] == id {
                        answers.push(v);
                        break;
                    }
                }
            }
            Ok((answers, safe))
        };
        let _ = tx.send(run());
    });
    rx.recv_timeout(timeout).unwrap_or_else(|_| Err(format!("the host did not answer within {} s", timeout.as_secs())))
}

/// `hello` with the host's token; its `welcome`, or why not.
pub fn hello(record: &HostRecord, token: &str, timeout: Duration) -> Result<Value, String> {
    let mut answers = converse(record, token, &[], timeout)?;
    let welcome = answers.remove(0);
    if welcome["protocol"].as_u64() != Some(ENGINE_PROTOCOL) {
        return Err(format!("the host speaks engine protocol {}, this launcher {ENGINE_PROTOCOL}", welcome["protocol"]));
    }
    Ok(welcome)
}

/// The build the host that runs says it is; `None` when none answers.
pub fn answering(roots: &Roots) -> Option<String> {
    let rec = read_record(roots).filter(|r| pid_alive(r.pid))?;
    let welcome = hello(&rec, &read_token(roots).ok()?, Duration::from_secs(5)).ok()?;
    Some(welcome["build"].as_str().unwrap_or(&rec.build).to_string())
}

pub fn host_log(roots: &Roots) -> std::path::PathBuf {
    roots.logs_dir().join("genie-host.log")
}

/// `{how: adopted|started, pid, build}`, or the person's words.
pub fn ensure_host(roots: &Roots, keys: &[VerifyingKey]) -> Result<Value, String> {
    ensure_host_within(roots, keys, StartBounds::from_env()).map_err(|e| e.words)
}

/// How a new host is waited for (Tynn #1153, issue #840), as `StopBounds` is for its stop: as long as its start moves, up to
/// `max`; one that stands still for `stall` is ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StartBounds {
    pub stall: Duration,
    pub max: Duration,
}

impl StartBounds {
    /// `stall`: `ready_bound`. `max`: ten minutes, or GENIE_LAUNCHER_HOST_START_MAX_MS (a VM row's: with 60 000 this launcher
    /// waits as one from before #1153 did).
    pub fn from_env() -> StartBounds {
        StartBounds { stall: ready_bound(), max: env_ms("GENIE_LAUNCHER_HOST_START_MAX_MS").unwrap_or(Duration::from_secs(10 * 60)) }
    }
}

/// How a start did not come up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartFault {
    /// Nothing was started (no build, a build that does not verify), or a running host does not answer.
    NotStarted,
    /// It exited by itself before it answered.
    Exited,
    /// This launcher ended it: it stood still, or passed the maximum.
    Ended,
    /// It ended because its disk is full or cannot be written (Tynn #1852): no crash, and it left everything as it was.
    NoRoom,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartError {
    pub fault: StartFault,
    /// The pid it had, when it was started.
    pub pid: Option<u32>,
    pub words: String,
}

impl From<String> for StartError {
    fn from(words: String) -> StartError {
        StartError { fault: StartFault::NotStarted, pid: None, words }
    }
}

impl From<&str> for StartError {
    fn from(words: &str) -> StartError {
        words.to_string().into()
    }
}

/// How long a new host has to write host.json and answer: HOST_READY, or GENIE_LAUNCHER_HOST_READY_MS (a test's, a VM
/// row's rollback case).
pub fn ready_bound() -> Duration {
    env_ms("GENIE_LAUNCHER_HOST_READY_MS").unwrap_or(HOST_READY)
}

fn env_ms(name: &str) -> Option<Duration> {
    std::env::var(name).ok().and_then(|v| v.parse::<u64>().ok()).filter(|ms| *ms > 0).map(Duration::from_millis)
}

/// One call to the running host on the launcher's link: its result's value, or why not.
pub fn call(roots: &Roots, method: &str, args: Value, timeout: Duration) -> Result<Value, String> {
    let rec = read_record(roots).filter(|r| pid_alive(r.pid)).ok_or("No host is running.")?;
    let token = read_token(roots)?;
    let answers = converse(&rec, &token, &[(method, args)], timeout)?;
    let r = &answers[1];
    if r["ok"] == true { Ok(r["value"].clone()) } else { Err(r["reason"].as_str().unwrap_or("the host refused").to_string()) }
}

/// `ensure_host`, a new host waited for within `bounds`.
pub fn ensure_host_within(roots: &Roots, keys: &[VerifyingKey], bounds: StartBounds) -> Result<Value, StartError> {
    ensure_host_noted(roots, keys, bounds, None, &mut |_| {})
}

/// The same for a start that another launcher may have to go on with (Tynn #1146): `note` hears its pid, and `starting` is the one a
/// launcher before this one started, which still starts: that one is waited for, and no second one is started beside it.
pub fn ensure_host_noted(roots: &Roots, keys: &[VerifyingKey], bounds: StartBounds, starting: Option<u32>, note: &mut dyn FnMut(u32)) -> Result<Value, StartError> {
    if let Some(rec) = read_record(roots).filter(|r| pid_alive(r.pid)) {
        let token = read_token(roots)?;
        return match hello(&rec, &token, Duration::from_secs(10)) {
            Ok(_) => {
                // THE BRIDGE (L9): a host no launcher started (the single-app install's, running from its own copy under
                // `<data root>/host/`, with the old app's build) is adopted as it is: its pid and its agents are kept,
                // and `host.current` says `adopted`, the installed build waiting as `previous`.
                if crate::version::parse_track_build(&rec.build).is_none() {
                    let known = state::read(&roots.state_file())?.track(Track::Host.as_str()).and_then(|t| t.current.as_deref()) == Some(state::ADOPTED);
                    if !known && state::change(roots, "adopt", |st| Ok(st.adopt(Track::Host.as_str())))? {
                        eprintln!("genie: adopted the host Genie was running before its launcher (pid {}, build {})", rec.pid, rec.build);
                    }
                }
                Ok(json!({"how": "adopted", "pid": rec.pid, "build": rec.build}))
            }
            Err(why) => Err(format!("A host is running (pid {}) that does not answer this launcher: {why}.", rec.pid).into()),
        };
    }
    let current = || -> Result<Option<String>, String> { Ok(state::read(&roots.state_file())?.track(Track::Host.as_str()).and_then(|t| t.current.clone())) };
    if current()?.as_deref() == Some(state::ADOPTED) && state::change(roots, "settle", |st| Ok(st.settle_adopted(Track::Host.as_str())))?.is_some() {
        // The adopted host has gone: the installed build is current again, and the single app's copy is removed.
        remove_single_app_copy(roots);
    }
    let build = current()?.ok_or("No host is installed on this computer.")?;
    verify_build(roots, Track::Host, &build, keys, HashScope::Executables)?;
    let program = roots.host_program(&build).ok_or("the host's build is not a track build")?;
    let entry = HOST_ENTRY.split('/').fold(program.folder().to_path_buf(), |p, seg| p.join(seg));
    // What the window used to hand the host it started (main.ts): its home, its build, the launcher whose Windows modes
    // it uses (genie-launch.exe's, folded into the launcher: win-launcher.ts), and its OWN resources folder, where the
    // bundled Caddy is (the host package's resources/runtime). Never anything of the client's.
    let env = [
        ("ELECTRON_RUN_AS_NODE".to_string(), "1".to_string()),
        ("GENIE_HOME".to_string(), roots.data.display().to_string()),
        ("GENIE_HOST_BUILD".to_string(), build.clone()),
        ("GENIE_LAUNCHER_EXE".to_string(), crate::control::launcher_exe()?),
        ("GENIE_RESOURCES".to_string(), program.folder().join("resources").display().to_string()),
    ];
    let log = host_log(roots);
    let launched = unix_ms();
    let pid = match starting {
        Some(pid) => pid,
        None => {
            let pid = start_detached(&program, &[entry.display().to_string()], &env, &log)?;
            note(pid);
            pid
        }
    };
    let t = Instant::now();
    let mut moved = Instant::now();
    let mut last: Option<String> = None;
    loop {
        if !pid_alive(pid) {
            if let Some(full) = crate::spawn::exit_code(pid).and_then(no_room) {
                return Err(StartError { fault: StartFault::NoRoom, pid: Some(pid), words: no_room_words(&roots.data, full) });
            }
            return Err(StartError { fault: StartFault::Exited, pid: Some(pid), words: format!("The new host exited before it answered. The host's log: {}", log.display()) });
        }
        if let Some(rec) = read_record(roots).filter(|r| r.pid == pid) {
            if let Ok(token) = read_token(roots) {
                if hello(&rec, &token, Duration::from_secs(5)).is_ok() {
                    return Ok(json!({"how": "started", "pid": pid, "build": build}));
                }
            }
        }
        // ITS START MOVES: each change of its step is progress, never a clock, so a host stuck in one step is a stall. An
        // older host's updates are one step for as long as they themselves said they may take.
        let step = start_step(roots, pid);
        if step.is_some() && step != last {
            last = step;
            moved = Instant::now();
        } else if older_host_updating(roots, launched) {
            moved = Instant::now();
        }
        let stalled = moved.elapsed() >= bounds.stall;
        if stalled || t.elapsed() >= bounds.max {
            end(pid);
            wait_gone(pid, Duration::from_secs(10));
            let at = last.map(|s| format!(" (its last step: {s})")).unwrap_or_default();
            let why = if stalled { format!("made no progress for {} s", bounds.stall.as_secs()) } else { format!("was still starting after {} s", bounds.max.as_secs()) };
            return Err(StartError { fault: StartFault::Ended, pid: Some(pid), words: format!("The new host {why} as it started{at}, so it was ended. The host's log: {}", log.display()) });
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// What genie-host ends with when its disk did not let it start (src/core/no-room.ts).
const EXIT_DISK_FULL: i32 = 28;
const EXIT_DISK_READ_ONLY: i32 = 30;

/// `true`: full; `false`: it cannot be written.
fn no_room(code: i32) -> Option<bool> {
    match code {
        EXIT_DISK_FULL => Some(true),
        EXIT_DISK_READ_ONLY => Some(false),
        _ => None,
    }
}

/// For the person: which disk, and what to do. Not how Genie then comes up: after a crash that is safe mode (the hosts window knows these words: src/core/host-directory.ts).
pub fn no_room_words(data: &std::path::Path, full: bool) -> String {
    let disk = disk_of(data);
    if full {
        format!("The disk {disk} is full, so Genie could not start. Make some room on it, then start Genie again.")
    } else {
        format!("The disk {disk} cannot be written, so Genie could not start. Once it can be, start Genie again.")
    }
}

/// The disk a folder is on, as a person knows it: `D:`, or the folder it is mounted at.
#[cfg(windows)]
pub fn disk_of(path: &std::path::Path) -> String {
    use std::path::{Component, Prefix};
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    match real.components().next() {
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => format!("{}:", letter as char),
            Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => format!("{} on {}", share.to_string_lossy(), server.to_string_lossy()),
            _ => real.display().to_string(),
        },
        _ => real.display().to_string(),
    }
}

#[cfg(unix)]
pub fn disk_of(path: &std::path::Path) -> String {
    use std::os::unix::fs::MetadataExt;
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let device = |p: &std::path::Path| std::fs::metadata(p).ok().map(|m| m.dev());
    let (mut at, of) = (real.as_path(), device(&real));
    while let Some(above) = at.parent() {
        if of.is_none() || device(above) != of {
            break;
        }
        at = above;
    }
    at.display().to_string()
}

/// `<runtime>/host-starting.json` as genie-host writes it (src/core/start-progress.ts): the boot step that ended last, when
/// it is this pid's.
pub const START_PROGRESS_FILE: &str = "host-starting.json";

fn start_step(roots: &Roots, pid: u32) -> Option<String> {
    last_step(roots).filter(|(of, _)| *of == pid as u64).map(|(_, step)| step)
}

/// That step, and the pid it is of.
fn last_step(roots: &Roots) -> Option<(u64, String)> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(roots.runtime_dir().join(START_PROGRESS_FILE)).ok()?).ok()?;
    Some((v["pid"].as_u64()?, v["step"].as_str()?.to_string()))
}

/// A host's start, seen by one that did not start it (Tynn #1584): the installer, while the launcher waits for that host.
pub struct StartSeen(Option<(u64, String)>);

impl StartSeen {
    /// What an earlier start left is where this begins, and no progress.
    pub fn new(roots: &Roots) -> StartSeen {
        StartSeen(last_step(roots))
    }
    /// Whether a start went on since the last look, as `start_host` judges it.
    pub fn moved(&mut self, roots: &Roots) -> bool {
        let step = last_step(roots);
        let on = step.is_some() && step != self.0;
        if on {
            self.0 = step;
        }
        on || older_host_updating(roots, 0)
    }
}

/// A HOST FROM BEFORE TYNN #1153 updates its tools before it serves and says only that (`<runtime>/startup-updates.json`,
/// src/main/startup-updates-file.ts, with no pid): within the limit it gives itself it is not stalled. It must be this
/// start's (written since `launched`), never one a host that died left. A host with a pid in it serves meanwhile.
fn older_host_updating(roots: &Roots, launched: u64) -> bool {
    let Some(v) = std::fs::read_to_string(roots.runtime_dir().join("startup-updates.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return false };
    let (Some(at), Some(limit)) = (v["startedAt"].as_u64(), v["limitMs"].as_u64()) else { return false };
    v["pid"].is_null() && at >= launched && unix_ms() <= at.saturating_add(limit)
}

pub fn unix_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// genie-host's clean-exit marker (src/core/safe-mode.ts): without it the next host starts in safe mode.
pub const CLEAN_EXIT_FILE: &str = "clean-exit.json";

/// Why a host ended that was told to by `engine.shutdown` (src/main/genie-host.ts), as Genie's own Stop does it. One that ends
/// for an update, idle or by a signal says so.
const TOLD_TO_STOP: &str = "a window asked";

/// Whether the person stopped the last host at `since` (ms since 1970) or later, and none has started since. A host that
/// starts signs the marker with its own boot until it serves; that one is no end of a host.
pub fn stopped_since(roots: &Roots, since: u64) -> bool {
    let marker = std::fs::read_to_string(roots.runtime_dir().join(CLEAN_EXIT_FILE)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    marker.map_or(false, |v| v["boot"].is_null() && v["reason"] == TOLD_TO_STOP && v["at"].as_u64().map_or(false, |at| at >= since))
}

/// A HOST THAT STOPS FOR AN UPDATE AND THAT THIS LAUNCHER ENDED IS NO CRASH (Tynn #1146): it stood still in its stop, after it had
/// recorded who comes back. Its clean end is written for it, so that the host after it starts them instead of its safe mode.
pub fn ended_for_update(roots: &Roots, pid: u32) {
    let marker = json!({"at": unix_ms(), "reason": "the launcher ended it for an update", "pid": pid});
    write_whole(&roots.runtime_dir().join(CLEAN_EXIT_FILE), &marker.to_string());
}

/// The agents the last host's end recorded, for the next to start again (src/main/store.ts).
const QUIT_LISTS: [&str; 2] = ["running-at-quit.json", "interrupted-at-quit.json"];

/// WHAT A DRAINED HOST LEFT FOR THE NEXT ONE (Tynn #1153, issue #840), read before the new host starts. A new host that dies
/// partway spends some of it: an older one takes the clean-exit marker at its boot, and one that had begun to restore has
/// taken the agents it started off the lists. A launcher that goes back puts it back.
pub struct QuitRecord {
    lists: Vec<(&'static str, Option<String>)>,
    clean_exit: Option<String>,
}

impl QuitRecord {
    pub fn read(roots: &Roots) -> QuitRecord {
        let read = |name: &str| std::fs::read_to_string(roots.runtime_dir().join(name)).ok();
        QuitRecord { lists: QUIT_LISTS.iter().map(|n| (*n, read(n))).collect(), clean_exit: read(CLEAN_EXIT_FILE) }
    }

    /// The agents: every one the drain recorded, then any the ended host added.
    pub fn put_back(&self, roots: &Roots) {
        for (name, was) in &self.lists {
            let Some(was) = was else { continue };
            let file = roots.runtime_dir().join(name);
            let now = std::fs::read_to_string(&file).ok();
            if now.as_deref() == Some(was.as_str()) {
                continue;
            }
            let ids = |t: &str| serde_json::from_str::<Vec<Value>>(t).ok();
            let text = match (ids(was), now.as_deref().and_then(ids)) {
                (Some(mut all), Some(now)) => {
                    let more: Vec<Value> = now.into_iter().filter(|id| !all.contains(id)).collect();
                    all.extend(more);
                    Value::Array(all).to_string()
                }
                _ => was.clone(),
            };
            write_whole(&file, &text);
        }
    }

    /// After a host THIS LAUNCHER ended to go back: that was no crash, so the drained host's clean end counts again (nothing
    /// is written when it had not ended cleanly).
    pub fn clean_again(&self, roots: &Roots) {
        if let Some(was) = &self.clean_exit {
            write_whole(&roots.runtime_dir().join(CLEAN_EXIT_FILE), was);
        }
    }
}

/// After a new host that exited BY ITSELF before it served: a crash. It keeps the marker of the host before it, signed with
/// its own boot, until it serves, and an end the host could not see (a native fault) leaves it there; taken away, so the next
/// host is in safe mode as it always was.
pub fn crashed_at_boot(roots: &Roots, pid: u32) {
    let file = roots.runtime_dir().join(CLEAN_EXIT_FILE);
    let signed = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["boot"]["pid"].as_u64());
    if signed == Some(pid as u64) {
        let _ = std::fs::remove_file(&file);
    }
}

fn write_whole(file: &std::path::Path, text: &str) {
    let tmp = file.with_extension("json.launcher.tmp");
    if let Err(e) = std::fs::write(&tmp, text).and_then(|_| std::fs::rename(&tmp, file)) {
        eprintln!("genie: {} could not be written: {e}", file.display());
    }
}

/// The single-app install's host copy (P6-1's `<data root>/host/`: `runtime-<electron>-host/` and each bundle committed by
/// its `.complete` marker), removed once the host adopted from it has gone. Nothing else there is touched, and the folder
/// goes only when that leaves it empty.
pub fn remove_single_app_copy(roots: &Roots) {
    let dir = roots.data.join("host");
    let Ok(entries) = std::fs::read_dir(&dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let path = e.path();
        let p6_copy = (name.starts_with("runtime-") && name.ends_with("-host")) || path.join(".complete").is_file();
        if p6_copy && path.is_dir() {
            match std::fs::remove_dir_all(&path) {
                Ok(()) => eprintln!("genie: removed the single-app host copy {}", path.display()),
                Err(e) => eprintln!("genie: the single-app host copy {} could not be removed: {e}", path.display()),
            }
        }
    }
    let _ = std::fs::remove_dir(&dir);
}

/// How the graceful stop waits for the host (Tynn #1079): as long as the host's own stop progress
/// (`<runtime>/host-stopping.json`) keeps moving, up to `max`; a host whose progress stands still for `stall` is ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StopBounds {
    pub stall: Duration,
    pub max: Duration,
}

impl StopBounds {
    pub const DEFAULT: StopBounds = StopBounds { stall: Duration::from_secs(45), max: Duration::from_secs(15 * 60) };
}

/// `{stopped: true, pid}` once the host has gone; `{stopped: false}` when none was running.
pub fn stop_host(roots: &Roots) -> Result<Value, String> {
    stop_host_with(roots, StopBounds::DEFAULT)
}

/// The graceful stop, waited for within `bounds`: `engine.shutdown`, then the host's own progress watched until its pid
/// has gone. Each change of its step or of what is left in it is progress; a host whose progress stands still for
/// `bounds.stall` is ended and said (Tynn #1079: a slow, clean stop is never cut short, so it is never a crash).
pub fn stop_host_with(roots: &Roots, bounds: StopBounds) -> Result<Value, String> {
    let Some(rec) = read_record(roots).filter(|r| pid_alive(r.pid)) else {
        return Ok(json!({"stopped": false}));
    };
    let token = read_token(roots)?;
    let progress_file = roots.runtime_dir().join(STOP_PROGRESS_FILE);
    let _ = std::fs::remove_file(&progress_file);
    let answers = converse(&rec, &token, &[("engine.shutdown", json!([]))], Duration::from_secs(30))?;
    let result = &answers[1];
    if result["ok"] != true {
        return Err(format!("The host refused to stop: {}", result["reason"].as_str().unwrap_or("no reason given")));
    }
    let started = Instant::now();
    let mut moved = Instant::now();
    let mut last: Option<(String, u64)> = None;
    loop {
        if !pid_alive(rec.pid) {
            let _ = std::fs::remove_file(&progress_file);
            return Ok(json!({"stopped": true, "pid": rec.pid, "seconds": started.elapsed().as_secs()}));
        }
        if let Some((pid, step, remaining)) = read_progress(&progress_file) {
            if pid == rec.pid && last.as_ref() != Some(&(step.clone(), remaining)) {
                last = Some((step, remaining));
                moved = Instant::now();
            }
        }
        let at = last.as_ref().map(|(s, n)| format!("{s}, {n} left")).unwrap_or_else(|| "before its first step".to_string());
        if moved.elapsed() >= bounds.stall {
            end(rec.pid);
            wait_gone(rec.pid, Duration::from_secs(10));
            return Err(format!("The host (pid {}) made no progress for {} s while stopping ({at}), so it was ended.", rec.pid, bounds.stall.as_secs()));
        }
        if started.elapsed() >= bounds.max {
            end(rec.pid);
            wait_gone(rec.pid, Duration::from_secs(10));
            return Err(format!("The host (pid {}) was still stopping after {} s ({at}), so it was ended.", rec.pid, bounds.max.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// What the host runs now, by its own count (`engine.activity`: agents and their names, terminals, kept processes,
/// services): the tray's line and its questions. `None` from a host that does not answer it within 3 s, or has none.
pub fn activity(roots: &Roots) -> Option<Value> {
    let rec = read_record(roots).filter(|r| pid_alive(r.pid))?;
    let token = read_token(roots).ok()?;
    let (answers, safe) = converse_hearing(&rec, &token, &[("engine.activity", json!([]))], Duration::from_secs(3)).ok()?;
    let r = answers.get(1)?;
    if r["ok"] != true {
        return None;
    }
    let mut v = r["value"].clone();
    if let (Some(safe), true) = (safe, v.is_object()) {
        v["safeMode"] = json!(safe);
    }
    Some(v)
}

/// `<runtime>/host-stopping.json` as genie-host writes it (src/core/stop-progress.ts): its pid, its step, what is left.
pub const STOP_PROGRESS_FILE: &str = "host-stopping.json";

fn read_progress(file: &std::path::Path) -> Option<(u32, String, u64)> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
    Some((u32::try_from(v["pid"].as_u64()?).ok()?, v["step"].as_str()?.to_string(), v["remaining"].as_u64().unwrap_or(0)))
}

/// Where the host's stop is, read from its own file: `None` while it has written none, or another process did.
pub fn stop_progress(roots: &Roots, pid: u32) -> Option<(String, u64)> {
    read_progress(&roots.runtime_dir().join(STOP_PROGRESS_FILE)).filter(|(p, _, _)| *p == pid).map(|(_, step, left)| (step, left))
}

/// What the host `pid` says it is at while it stops, for the person who waits (Tynn #1684); `None` when it says nothing.
pub fn stopping_said(roots: &Roots, pid: u32) -> Option<String> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(roots.runtime_dir().join(STOP_PROGRESS_FILE)).ok()?).ok()?;
    if v["pid"].as_u64() != Some(u64::from(pid)) {
        return None;
    }
    v["said"].as_str().map(str::to_string)
}

/// WHERE EACH OF `names` IS NOW, BY THE HOST'S OWN WORD (Tynn #1153): `[{name, state}]`, state `back`, `starting`,
/// `not-started`, or `unknown` when the host does not answer. A host from before it says who runs, and (to every link, as it
/// opens) whether it is in safe mode, which starts nobody; whoever else is still to come.
pub fn agent_states(roots: &Roots, names: &[String]) -> Vec<Value> {
    let said = activity(roots);
    // Two agents may have one name: each is matched once.
    let mut told: Vec<(String, String)> = Vec::new();
    let mut rest = "unknown";
    if let Some(a) = &said {
        let word = |v: &Value| v.as_str().unwrap_or("").to_string();
        match a["restored"].as_array() {
            Some(rows) => told.extend(rows.iter().map(|r| (word(&r["name"]), word(&r["state"])))),
            None => rest = if a["safeMode"] == true { "not-started" } else { "starting" },
        }
        for n in a["agentNames"].as_array().into_iter().flatten().map(word) {
            // Running is back, whatever its restore says; one the host did not have to restore is running too.
            let restored = a["restored"].is_array();
            if let Some(i) = told.iter().position(|(name, state)| restored && *name == n && state != "back") {
                told[i].1 = "back".to_string();
            } else if !restored || !told.iter().any(|(name, _)| *name == n) {
                told.push((n, "back".to_string()));
            }
        }
        if a["restored"].is_array() {
            rest = "not-started";
        }
    }
    names
        .iter()
        .map(|name| {
            let state = told.iter().position(|(n, _)| n == name).map(|i| told.remove(i).1).unwrap_or_else(|| rest.to_string());
            json!({"name": name, "state": state})
        })
        .collect()
}
