//! UPDATES FROM THE LAUNCHER (Tynn #1058 L6; the spec's "The update flow, per component", and the owner's 2026-11-26
//! rules: each item updates on its own; a host update always comes with its client; the client, the browser and later
//! GApps update with no host upgrade or shutdown).
//!
//! - **Check** (`launcher.check`, and every 4 hours): the feed's list (`feed`, with its ETag); per installed track the
//!   newest build on its channel, newer than `current`. Each is downloaded and verified into `<build>.partial`, then its
//!   folder with `.complete` last (`install::stage_from`): READY, never applied by a check. A host's client (`withClient`)
//!   is made ready with it. A refusal is said in words ("This update's signature is not Genie's. Nothing was installed.").
//! - **Client, browser** (`launcher.apply {track}`): `current` is pointed at the ready build. Windows already open stay on
//!   their build and are told (`launcher.updateReady`); the next window runs the new one. The host is never touched. A new
//!   client build that exits within 20 s of its start three times running (never coming up) sends the track back to
//!   `previous`, and is said on its row and, through `client-update.json`, in Genie's window (Tynn #1364).
//! - **Host**: applied only by a person (the Updates list, the tray, `host.update`). The launcher asks the running host to
//!   install (`engine.updates install`): its own UpdateHost drains (the notice, the roster, Force), writes who comes back,
//!   stops what it hosts and calls `launcher.apply {track: host, afterPid}` before it exits. The launcher then waits for
//!   that pid, points the host and its client, starts the new host, and the new host restores each agent once. A new host
//!   that has not answered within a minute, or that exits first, is ended; both tracks go back, the old host starts and
//!   restores the agents from the same record (spent only by a restore that happened), and the person is told why.
//! - **The launcher first** (Tynn #1234): whatever a person asks to update, an update of the launcher that is ready is done
//!   before it, and the new launcher does the rest (`control::update`; what is left is kept by `asked`).
//! - **The launcher itself**: see `control::self_update` (the pipe handed over, or the old launcher kept).
//! - **Retention**: per track `current` and `previous` are kept, and whatever a running program runs from; anything older
//!   is deleted once nothing runs from it.
//! - **The host's tools** (L7, #716): `launcher.updates` carries `tools` beside `tracks`, read from the running host
//!   (`engine.toolchain state`); a person's check asks the host to check them (`check`); `launcher.apply {tool}` is the
//!   host's own installer (`update`). With no host they say "Start the host to check its tools." The launcher installs no
//!   tool itself.

use crate::asked::{self, Asked, REST};
use crate::components::of_track;
use crate::feed::{self, Offer};
use crate::folder::{verify_build, HashScope};
use crate::layout::{Roots, Track};
use crate::manifest::{check, this_arch, this_platform, Manifest, Wanted};
use crate::spawn::{end, pid_alive, wait_gone};
use crate::version::{compare_track_builds, parse_track_build};
use crate::{host, install, keys, state, LAUNCHER_BUILD};
use ed25519_dalek::VerifyingKey;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// The tracks an Updates pass lists, in the list's order: the launcher at the top, since it updates first (Tynn #1234).
pub const ORDER: [Track; 4] = [Track::Launcher, Track::Host, Track::Client, Track::Browser];

/// How often the launcher checks by itself (the spec: every 4 hours, and when asked).
pub const AUTO_CHECK_EVERY: Duration = Duration::from_secs(4 * 60 * 60);
/// The first check after the launcher starts.
pub const AUTO_CHECK_FIRST: Duration = Duration::from_secs(90);

/// A client build that exits sooner than this after its start, without ever coming up, did not start.
pub const CLIENT_UP: Duration = Duration::from_secs(20);
/// How many such starts in a row send the client back to `previous`.
pub const CLIENT_TRIES: u32 = 3;

/// What the launcher knows of its updates while it runs (in `control::Context`).
#[derive(Default)]
pub struct Shared {
    /// The last check's rows, by track.
    rows: Mutex<Vec<Value>>,
    checked_at: Mutex<Option<u64>>,
    /// One check at a time.
    checking: Mutex<()>,
    /// The host update in flight or last done: `{phase, from, to, said, agents, at}`.
    host_update: Mutex<Value>,
    /// What the next window is told (a client that went back).
    said: Mutex<Option<String>>,
    /// Why the launcher's own last update did not happen.
    launcher_why: Mutex<Option<String>>,
    /// Clients that attached: a started client that attached came up.
    pub attaches: AtomicU64,
    /// Programs started by this launcher, with the track and build they run from (retention keeps those folders).
    started: Mutex<Vec<(u32, Track, String)>>,
    /// How many client windows were open when the host update in flight was asked for: they leave when the host installs
    /// (src/core/quit.ts installQuit), and Genie is opened again after the swap when there were any.
    pub windows_at_update: std::sync::atomic::AtomicUsize,
    /// L7: the host's tools as last read, and when (the Updates window redraws every second; the host is asked at most
    /// every TOOLS_FRESH).
    tools: Mutex<Option<(Instant, Value)>>,
    /// Tynn #1129: why an update a person (or a window) asked for did not happen, by what was asked (`host`, `client`,
    /// `browser`, `launcher`, `tool:<name>`): `{why, at}`, `at` counting up so the Updates window tells a second failure
    /// from the first it already answered with Retry. An update asked again clears it.
    apply_failed: Mutex<BTreeMap<String, Value>>,
    failures: AtomicU64,
    /// The host's swap was accepted (`launcher.apply {track: host, afterPid}`) and has not ended yet: the host has drained
    /// and is going, and only this launcher will point and start the new one.
    pub swap_pending: AtomicBool,
    /// The swap has ended and the windows that left for it are being opened again (Tynn #1129).
    pub reopening: AtomicBool,
    /// The launcher's own update, asked for while a host update was in flight: it runs once that has ended.
    deferred_launcher: Mutex<Option<String>>,
    /// Where the host's update is kept for the next launcher (Tynn #1129): `<runtime>/host-update.json`.
    kept: Mutex<Option<std::path::PathBuf>>,
    /// The host's last word on the agents of a host that went back, and when (`with_agent_states`).
    agent_states: Mutex<Option<(Instant, Vec<Value>)>>,
    /// The host's last word on whom its update waits for (null: none yet), and when to ask again (`with_waiting`).
    waiting_for: Mutex<Option<(Instant, Value)>>,
    /// The host update shown is one an earlier launcher began (`restore`).
    taken_up: AtomicBool,
    /// What a person asked to update and is not done yet (Tynn #1234).
    asking: Mutex<Asking>,
    /// This launcher is handing over to its own update now.
    pub own_update: AtomicBool,
    /// The host build a downloaded installer brought and asks for (Tynn #1532; `launcher.apply {all, brought}`), until what was
    /// asked with it is done.
    pub brought: Mutex<Option<String>>,
}

/// WHAT A PERSON ASKED TO UPDATE, IN THIS LAUNCHER (Tynn #1234; `control::update`). One lock for all of it, so an ask that
/// comes while another runs, or while the launcher hands over, is never lost and never done twice.
#[derive(Default)]
struct Asking {
    /// Somebody is doing it: another ask joins.
    running: bool,
    left: Vec<Track>,
    doing: Option<Track>,
    window: bool,
    /// It is on the disk for the next launcher, by this pid: an ask that joins is written there too.
    kept: Option<u32>,
}

fn write_kept(file: &std::path::Path, v: &Value) {
    let tmp = file.with_extension("json.tmp");
    if let Err(e) = std::fs::write(&tmp, v.to_string()).and_then(|_| std::fs::rename(&tmp, file)) {
        eprintln!("genie: what is known of an update could not be kept in {}: {e}", file.display());
    }
}

/// Why a client went back, as `client-update.json` says it: Genie has the sentence for each (src/main/launcher-failed-file.ts).
pub const CLIENT_CLOSED: &str = "closed-as-it-started";
/// A longer `client-update.json` is none this launcher wrote.
const CLIENT_KEPT_MAX: u64 = 4096;

fn client_closed_words(to: &str, from: &str) -> String {
    format!("Genie client {to} closed right after it started, {CLIENT_TRIES} times in a row, so Genie went back to {from}.")
}

/// The steps of a host update that is not over.
const IN_FLIGHT: [&str; 5] = ["draining", "stopping", "swapping", "starting", "rolling-back"];

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

impl Shared {
    pub fn host_update(&self) -> Value {
        self.host_update.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }
    /// Why `what` was not updated, said on its row until it is asked again.
    pub fn apply_failed(&self, what: &str, why: &str) {
        let build = if what == "host" { self.ready_host() } else { None };
        self.build_failed(what, build, why);
    }
    /// The same, with the build it was for (Tynn #1232): once a newer one is on offer, it is that old update's failure, not
    /// the newer one's (`view_tracks`).
    fn build_failed(&self, what: &str, build: Option<String>, why: &str) {
        let at = self.failures.fetch_add(1, Ordering::SeqCst) + 1;
        self.apply_failed.lock().unwrap_or_else(|p| p.into_inner()).insert(what.to_string(), json!({"why": why, "at": at, "build": build}));
        if what == "host" {
            self.keep();
        }
    }
    /// `what` is asked again: its last failure is no longer the news.
    pub fn apply_asked(&self, what: &str) {
        self.apply_failed.lock().unwrap_or_else(|p| p.into_inner()).remove(what);
        if what == "host" {
            self.keep();
        }
        if what == "client" {
            self.forget_client_back();
        }
    }
    /// `<runtime>/client-update.json` (Tynn #1364), beside the host's.
    fn client_file(&self) -> Option<std::path::PathBuf> {
        self.kept.lock().unwrap_or_else(|p| p.into_inner()).as_ref().map(|f| f.with_file_name("client-update.json"))
    }
    /// THE CLIENT WENT BACK, AND WHY (Tynn #1364): on its row, and on the disk for genie-host, whose window says it, and for the
    /// next launcher. It has gone back by now: a file that cannot be written is one line in the log.
    fn client_went_back(&self, to: &str, from: &str) {
        self.say(client_closed_words(to, from));
        self.build_failed("client", Some(to.to_string()), &client_closed_words(to, from));
        if let Some(file) = self.client_file() {
            write_kept(&file, &json!({"format": 1, "from": from, "to": to, "at": now(), "why": CLIENT_CLOSED}));
        }
    }
    fn forget_client_back(&self) {
        let Some(file) = self.client_file() else { return };
        match std::fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => eprintln!("genie: {} could not be removed: {e}", file.display()),
            _ => {}
        }
    }
    /// What `client-update.json` says, `(to, from)`; `None` for anything this launcher does not write.
    fn client_back(&self) -> Option<(String, String)> {
        let file = self.client_file()?;
        if std::fs::metadata(&file).ok()?.len() > CLIENT_KEPT_MAX {
            return None;
        }
        let v = serde_json::from_str::<Value>(&std::fs::read_to_string(&file).ok()?).ok()?;
        let build = |k: &str| v[k].as_str().filter(|b| !b.contains('+') && b.trim() == *b && parse_track_build(b).is_some()).map(str::to_string);
        if v["why"] != CLIENT_CLOSED {
            return None;
        }
        Some((build("to")?, build("from")?))
    }
    /// The client is on the build that went back, or a later one: nothing is left to say of it.
    fn client_is_in(&self, roots: &Roots) {
        let Some((to, _)) = self.client_back() else { return };
        let Ok(st) = state::read(&roots.state_file()) else { return };
        if current_of(&st, Track::Client).map_or(false, |b| compare_track_builds(&b, &to) != std::cmp::Ordering::Less) {
            self.apply_asked("client");
        }
    }
    pub fn keep_in(&self, roots: &Roots) {
        *self.kept.lock().unwrap_or_else(|p| p.into_inner()) = Some(roots.runtime_dir().join("host-update.json"));
    }
    /// THE HOST'S UPDATE, KEPT WHILE IT IS NEWS (Tynn #1129): under way, or not done and why. A launcher that was ended, or
    /// that updated itself after it, forgot that it had failed, and the row offered the update as if nothing had happened.
    fn keep(&self) {
        let Some(file) = self.kept.lock().unwrap_or_else(|p| p.into_inner()).clone() else { return };
        let failed = self.failure_of("host").map(|f| f["why"].clone()).unwrap_or(Value::Null);
        let update = self.host_update();
        let phase = update["phase"].as_str().unwrap_or("");
        let news = !failed.is_null() || IN_FLIGHT.contains(&phase) || phase == "rolled-back";
        if !news {
            let _ = std::fs::remove_file(&file);
            return;
        }
        write_kept(&file, &json!({"hostUpdate": update, "failed": failed}));
    }
    fn failure_of(&self, what: &str) -> Option<Value> {
        self.apply_failed.lock().unwrap_or_else(|p| p.into_inner()).get(what).cloned()
    }
    /// The launcher's own update, kept for when the host update in flight has ended (the newest asked wins).
    pub fn defer_launcher(&self, build: &str) -> bool {
        self.deferred_launcher.lock().unwrap_or_else(|p| p.into_inner()).replace(build.to_string()).is_none()
    }
    pub fn take_deferred_launcher(&self) -> Option<String> {
        self.deferred_launcher.lock().unwrap_or_else(|p| p.into_inner()).take()
    }
    fn set_host_update(&self, v: Value) {
        *self.host_update.lock().unwrap_or_else(|p| p.into_inner()) = v;
        self.taken_up.store(false, Ordering::SeqCst);
        self.keep();
    }
    /// The host update being drained for is of `build` and no other (`row_of_the_asked_host`).
    fn host_is_to_be(&self, build: &str) {
        {
            let mut h = self.host_update.lock().unwrap_or_else(|p| p.into_inner());
            if h["phase"] != "draining" || h["to"] != build {
                return;
            }
            h["exactly"] = json!(true);
        }
        self.keep();
    }
    /// Who the update under way pauses, by a host that did not say so before it began: those that run, and those it has stopped
    /// already (Tynn #1535). Kept with the update, for its later steps. Answers what the update holds then.
    fn paused_agents(&self, activity: &Value) -> Value {
        let Some(running) = activity["agentNames"].as_array() else { return Value::Null };
        let names: Vec<Value> = running.iter().chain(activity["waitingFor"]["stopped"].as_array().into_iter().flatten()).cloned().collect();
        let agents = {
            let mut h = self.host_update.lock().unwrap_or_else(|p| p.into_inner());
            if h["phase"] == "draining" && h["agents"].is_null() {
                h["agents"] = json!({"count": names.len(), "names": names});
            }
            h["agents"].clone()
        };
        self.keep();
        agents
    }
    fn host_phase(&self, phase: &str, from: Option<&str>, to: &str, said: Option<String>) {
        if phase == "failed" {
            let why = said.clone().unwrap_or_else(|| "The host's update did not happen.".to_string());
            self.build_failed("host", Some(to.to_string()).filter(|t| !t.is_empty()), &why);
        }
        if phase == "rolled-back" {
            self.build_failed("host", Some(to.to_string()), said.as_deref().unwrap_or("Genie went back to the host it had."));
        }
        if phase == "done" {
            self.apply_asked("host");
        }
        let mut h = self.host_update.lock().unwrap_or_else(|p| p.into_inner());
        let agents = h.get("agents").cloned().unwrap_or(Value::Null);
        // Every step of this update, in order: a step can last less than a second (a new host that exits at once), so what
        // was passed through is kept, not only where it is now.
        let mut steps: Vec<Value> = h.get("steps").and_then(Value::as_array).cloned().unwrap_or_default();
        if steps.last().and_then(Value::as_str) != Some(phase) {
            steps.push(json!(phase));
        }
        *h = json!({"phase": phase, "from": from, "to": to, "said": said, "agents": agents, "steps": steps, "at": now()});
        drop(h);
        self.taken_up.store(false, Ordering::SeqCst);
        self.keep();
    }
    /// THE PERSON HAS SEEN "BACK ON THE VERSION THAT WORKED" (Tynn #1232): a button of it, or the Updates window closed with it.
    /// Kept with the host's update, so neither the next window nor the next launcher shows it again; the host's row says it.
    pub fn dismiss_back(&self) {
        {
            let mut h = self.host_update.lock().unwrap_or_else(|p| p.into_inner());
            if h["phase"] != "rolled-back" || h["dismissed"] == true {
                return;
            }
            h["dismissed"] = json!(true);
        }
        self.keep();
    }
    /// Why the launcher's own update to `build` did not happen, on its row with Retry.
    pub fn own_update_failed(&self, build: &str, why: &str) {
        *self.launcher_why.lock().unwrap_or_else(|p| p.into_inner()) = Some(why.to_string());
        self.build_failed(Track::Launcher.as_str(), Some(build.to_string()), why);
    }
    fn asking(&self) -> std::sync::MutexGuard<'_, Asking> {
        self.asking.lock().unwrap_or_else(|p| p.into_inner())
    }
    /// `tracks` asked for. `true` when nobody is at it: the caller does it, taking each from `next_asked`.
    pub fn ask(&self, roots: &Roots, tracks: &[Track], window: bool) -> bool {
        let mut a = self.asking();
        for t in REST {
            if tracks.contains(&t) && !a.left.contains(&t) && a.doing != Some(t) {
                a.left.push(t);
            }
        }
        a.window |= window;
        if let Some(from) = a.kept {
            if let Err(why) = asked::write(roots, from, &Asked { tracks: a.left.clone(), window: a.window }) {
                eprintln!("genie: {why}");
            }
        }
        !std::mem::replace(&mut a.running, true)
    }
    /// The next of what was asked, in REST's order; `None` when all of it is done.
    pub fn next_asked(&self) -> Option<Track> {
        let mut a = self.asking();
        let next = REST.into_iter().find(|t| a.left.contains(t));
        a.left.retain(|t| Some(*t) != next);
        a.doing = next;
        if next.is_none() {
            a.running = false;
            a.window = false;
            *self.brought.lock().unwrap_or_else(|p| p.into_inner()) = None;
        }
        next
    }
    /// What is left, kept for the launcher that takes over from this one (`asked`). With nothing left and no window to bring
    /// back, nothing is kept.
    pub fn keep_asked(&self, roots: &Roots, window: bool) -> Result<(), String> {
        let mut a = self.asking();
        a.kept = Some(std::process::id());
        let asked = Asked { tracks: a.left.clone(), window: a.window || window };
        if asked == Asked::default() {
            asked::clear(roots);
            return Ok(());
        }
        asked::write(roots, std::process::id(), &asked)
    }
    /// This launcher was kept: what is left is its own to do again.
    pub fn unkeep_asked(&self, roots: &Roots) {
        self.asking().kept = None;
        asked::clear(roots);
    }
    /// Where `track` is in what was asked: "updating", "waiting", or not in it.
    fn step_of(&self, track: Track) -> Option<&'static str> {
        if track == Track::Launcher {
            return if self.own_update.load(Ordering::SeqCst) {
                Some("updating")
            } else {
                self.deferred_launcher.lock().unwrap_or_else(|p| p.into_inner()).is_some().then_some("waiting")
            };
        }
        let a = self.asking();
        if a.doing == Some(track) { Some("updating") } else { a.left.contains(&track).then_some("waiting") }
    }
    fn at_work(&self) -> bool {
        self.asking().running || self.own_update.load(Ordering::SeqCst)
    }
    pub fn say(&self, words: String) {
        *self.said.lock().unwrap_or_else(|p| p.into_inner()) = Some(words);
    }
    /// A program this launcher started, and what it runs from.
    pub fn started(&self, pid: u32, track: Track, build: &str) {
        let mut s = self.started.lock().unwrap_or_else(|p| p.into_inner());
        s.retain(|(p, _, _)| pid_alive(*p));
        s.push((pid, track, build.to_string()));
    }
    fn running_builds(&self, track: Track) -> Vec<String> {
        let mut s = self.started.lock().unwrap_or_else(|p| p.into_inner());
        s.retain(|(p, _, _)| pid_alive(*p));
        s.iter().filter(|(_, t, _)| *t == track).map(|(_, _, b)| b.clone()).collect()
    }
    /// How many updates are ready to apply (the tray's count).
    pub fn ready_count(&self) -> usize {
        self.rows.lock().unwrap_or_else(|p| p.into_inner()).iter().filter(|r| r["state"] == "ready").count()
    }
    /// The host update's row when one is ready (the tray's offer).
    pub fn ready_host(&self) -> Option<String> {
        let rows = self.rows.lock().unwrap_or_else(|p| p.into_inner());
        rows.iter().find(|r| r["track"] == "host" && r["state"] == "ready").and_then(|r| r["offer"]["build"].as_str().map(str::to_string))
    }
}

/// The channel a track reads: its own in state.json, else `stable`.
fn channel_of(st: &state::State, track: Track) -> String {
    st.track(track.as_str()).map(|t| t.channel.clone()).filter(|c| c == "dev" || c == "stable").unwrap_or_else(|| "stable".to_string())
}

/// The installed build of a track; for the launcher on Windows (installed by NSIS, not a track folder) its own build.
/// Under an adoption (L9) the host's is the build installed beside the adopted one: what an update must be newer than,
/// and what a failed update goes back to.
fn current_of(st: &state::State, track: Track) -> Option<String> {
    let c = st.installed(track.as_str());
    if c.is_none() && track == Track::Launcher && crate::version::parse_track_build(LAUNCHER_BUILD).is_some() {
        return Some(LAUNCHER_BUILD.to_string());
    }
    c
}

/// Whether the launcher lists a track: installed, or the launcher itself.
fn listed(st: &state::State, track: Track) -> bool {
    track == Track::Launcher || st.track(track.as_str()).and_then(|t| t.current.as_ref()).is_some()
}

/// The newest complete build of `track` newer than `current` that verifies: an update made ready by a check.
pub fn ready_build(roots: &Roots, keys: &[VerifyingKey], track: Track, current: Option<&str>) -> Option<(String, Manifest)> {
    let mut builds: Vec<String> = std::fs::read_dir(roots.track_dir(track))
        .ok()?
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|b| roots.build_dir(track, b).is_some())
        .filter(|b| current.map_or(true, |c| compare_track_builds(b, c) == std::cmp::Ordering::Greater))
        .collect();
    builds.sort_by(|a, b| compare_track_builds(b, a));
    builds.into_iter().find_map(|b| verify_build(roots, track, &b, keys, HashScope::Executables).ok().map(|m| (b, m)))
}

/// Whether `track` has an update ready: its build here, newer, its signature checked now.
pub fn is_ready(roots: &Roots, track: Track) -> bool {
    let st = state::read(&roots.state_file()).unwrap_or_default();
    ready_build(roots, &keys::trusted_keys(roots), track, current_of(&st, track).as_deref()).is_some()
}

/// THE LAUNCHER'S OWN UPDATE THAT IS DUE (Tynn #1234): ready, and newer than the launcher that is running (state.json may
/// not name it: on Windows its installer put it here).
pub fn launcher_due(roots: &Roots) -> Option<String> {
    let st = state::read(&roots.state_file()).ok()?;
    let (build, _) = ready_build(roots, &keys::trusted_keys(roots), Track::Launcher, current_of(&st, Track::Launcher).as_deref())?;
    let newer = crate::version::parse_track_build(LAUNCHER_BUILD).is_none() || compare_track_builds(&build, LAUNCHER_BUILD) == std::cmp::Ordering::Greater;
    newer.then_some(build)
}

/// An offer downloaded and verified into its build folder (or found there already). Its manifest, or the words.
fn stage(roots: &Roots, keys: &[VerifyingKey], offer: &Offer, channel: &str, current: Option<&str>) -> Result<Manifest, String> {
    let name = format!("{} {}", offer.track.as_str(), offer.build);
    if let Ok(m) = verify_build(roots, offer.track, &offer.build, keys, HashScope::Executables) {
        return Ok(m);
    }
    let manifest = feed::fetch_small(&offer.manifest_url).map_err(|e| format!("{name}: {e}"))?;
    let sig = feed::fetch_small(&offer.signature_url).map_err(|e| format!("{name}: {e}"))?;
    // The signature and what the manifest names are checked before the package is downloaded at all.
    let wanted = Wanted { track: offer.track.as_str(), platform: this_platform(), arch: this_arch(), channel, current, launcher: Some(LAUNCHER_BUILD) };
    check(&manifest, &sig, keys, &wanted).map_err(|r| format!("{name}: {r}"))?;
    let dir = roots.code.join("downloads").join(offer.stem());
    let _ = std::fs::remove_dir_all(&dir);
    let result = (|| {
        std::fs::create_dir_all(&dir).map_err(|e| format!("{} could not be made: {e}", dir.display()))?;
        std::fs::write(dir.join(format!("{}.manifest.json", offer.stem())), &manifest).map_err(|e| e.to_string())?;
        std::fs::write(dir.join(format!("{}.manifest.json.sig", offer.stem())), &sig).map_err(|e| e.to_string())?;
        feed::download(&offer.archive_url, &dir.join(&offer.archive_name)).map_err(|e| format!("{name}: {e}"))?;
        install::stage_from(roots, &dir, offer.track, channel, LAUNCHER_BUILD, keys).map_err(|e| format!("{name}: {e}"))
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// The host's row while the host does an update this launcher asked it for (`ask_host`): that build, checked again here. The
/// host asks for a check first, and there is not always a feed that names what is here (Tynn #1532). With no answer from the
/// feed the update goes on. With one, a build it does not name was withdrawn, or is not for this channel: only an installer
/// the person started themselves goes on (`brought`). An update that goes on so is of that very build (`swap_host`).
fn row_of_the_asked_host(shared: &Shared, roots: &Roots, keys: &[VerifyingKey], st: &state::State, feed_answered: bool) -> Option<Value> {
    let current = current_of(st, Track::Host);
    let h = shared.host_update();
    if h["phase"] != "draining" || (feed_answered && h["brought"] != true) {
        return None;
    }
    let to = h["to"].as_str()?;
    let m = verify_build(roots, Track::Host, to, keys, HashScope::Executables).ok().filter(|_| newer_than(to, current.as_deref()))?;
    shared.host_is_to_be(to);
    Some(json!({"track": "host", "current": current, "channel": channel_of(st, Track::Host), "state": "ready", "withClient": m.with_client,
        "offer": {"build": to, "notes": null, "prerelease": null}, "restartsHost": of_track(Track::Host).map(|c| c.restarts_host).unwrap_or(false)}))
}

fn newer_than(build: &str, current: Option<&str>) -> bool {
    current.map_or(true, |c| compare_track_builds(build, c) == std::cmp::Ordering::Greater)
}

/// The last look at a host build the feed did not answer for, right before the swap: Genie's signature, every file of it and
/// of the client it brings, and newer than the host that is here.
fn exactly(roots: &Roots, keys: &[VerifyingKey], build: &str, from: Option<&str>) -> Result<Manifest, String> {
    if !newer_than(build, from) {
        return Err(format!("The host {build} is not newer than the one that is here."));
    }
    let m = verify_build(roots, Track::Host, build, keys, HashScope::All)?;
    if let Some(client) = &m.with_client {
        verify_build(roots, Track::Client, client, keys, HashScope::All)?;
    }
    Ok(m)
}

/// `launcher.check`: the feed read, every newer build made ready, the rows. Nothing is applied.
pub fn check_now(shared: &Shared, roots: &Roots) -> Result<Value, String> {
    let _one = shared.checking.lock().unwrap_or_else(|p| p.into_inner());
    let keys = keys::trusted_keys(roots);
    let st = state::read(&roots.state_file())?;
    let list = match feed::fetch_list(roots) {
        Ok(list) => list,
        Err(why) => {
            let asked = row_of_the_asked_host(shared, roots, &keys, &st, false).ok_or(why)?;
            let mut rows = shared.rows.lock().unwrap_or_else(|p| p.into_inner());
            rows.retain(|r| r["track"] != "host");
            rows.push(asked);
            drop(rows);
            return Ok(view_tracks(shared, roots));
        }
    };
    let mut rows = Vec::new();
    for track in ORDER {
        if !listed(&st, track) {
            continue;
        }
        let channel = channel_of(&st, track);
        let current = current_of(&st, track);
        let mut row = json!({"track": track.as_str(), "current": current, "channel": channel, "offer": null, "state": "up-to-date",
            "restartsHost": of_track(track).map(|c| c.restarts_host).unwrap_or(false)});
        if let Some(offer) = feed::newest(&list, track, &channel, current.as_deref()) {
            row["offer"] = json!({"build": offer.build, "notes": offer.notes, "prerelease": offer.prerelease});
            let staged = (|| -> Result<Manifest, String> {
                // A host comes with its client: that client is made ready first, from the same feed.
                if track == Track::Host {
                    let manifest = feed::fetch_small(&offer.manifest_url)?;
                    let sig = feed::fetch_small(&offer.signature_url)?;
                    let wanted = Wanted { track: "host", platform: this_platform(), arch: this_arch(), channel: &channel, current: current.as_deref(), launcher: Some(LAUNCHER_BUILD) };
                    let m = check(&manifest, &sig, &keys, &wanted).map_err(|r| format!("host {}: {r}", offer.build))?;
                    let client = m.with_client.clone().ok_or_else(|| format!("The host {} names no client build. Nothing was installed.", offer.build))?;
                    let client_current = current_of(&st, Track::Client);
                    if client_current.as_deref() != Some(client.as_str()) {
                        let c = feed::exact(&list, Track::Client, &channel, &client).ok_or_else(|| format!("The host {} ships with client {client}, which the feed does not offer. Nothing was installed.", offer.build))?;
                        stage(roots, &keys, &c, &channel, client_current.as_deref())?;
                    }
                }
                stage(roots, &keys, &offer, &channel, current.as_deref())
            })();
            match staged {
                Ok(m) => {
                    row["state"] = json!("ready");
                    if let Some(c) = m.with_client {
                        row["withClient"] = json!(c);
                    }
                }
                Err(why) => {
                    row["state"] = json!(if why.contains("Nothing was installed") { "refused" } else { "failed" });
                    row["why"] = json!(why);
                }
            }
        }
        // Read as late as this: the host may have been asked while the feed was read.
        if track == Track::Host {
            if let Some(asked) = row_of_the_asked_host(shared, roots, &keys, &st, true) {
                let feeds = if row["state"] == "ready" { row["offer"]["build"].as_str() } else { None };
                if feeds.map_or(true, |b| asked["offer"]["build"].as_str().map_or(false, |a| compare_track_builds(a, b) == std::cmp::Ordering::Greater)) {
                    row = asked;
                }
            }
        }
        rows.push(row);
    }
    *shared.rows.lock().unwrap_or_else(|p| p.into_inner()) = rows;
    *shared.checked_at.lock().unwrap_or_else(|p| p.into_inner()) = Some(now());
    Ok(view_tracks(shared, roots))
}

// --- L7 (Tynn #716): the host's tools ----------------------------------------------------------------------------------

/// What the tool rows say when no host is running to tell them.
pub const NO_HOST_TOOLS: &str = "Start the host to check its tools.";
/// How long a read of the host's tools may take (`launcher.updates` is read whenever the Updates window draws).
pub const TOOLS_READ: Duration = Duration::from_secs(5);
/// How long the host's own check of its tools may take (it asks each tool's source for its newest version).
pub const TOOLS_CHECK: Duration = Duration::from_secs(180);
/// How long the host has to say an update has started (it is answered at its start, not at its end).
pub const TOOLS_UPDATE: Duration = Duration::from_secs(30);

fn host_running(roots: &Roots) -> bool {
    host::read_record(roots).filter(|r| pid_alive(r.pid)).is_some()
}

/// THE HOST'S TOOLS, beside the tracks: `{host, rows, checkedAt, checking}` from the running host (`engine.toolchain
/// state`, or `check` for its own forced check), or `{host: false, rows: [], why}`. The launcher reads them and asks; it
/// never installs a tool itself.
pub fn tools(roots: &Roots, how: &str, bound: Duration) -> Value {
    if !host_running(roots) {
        return json!({"host": false, "rows": [], "why": NO_HOST_TOOLS});
    }
    match host::call(roots, "engine.toolchain", json!([how, []]), bound) {
        Ok(v) => json!({"host": true, "rows": v["rows"].as_array().cloned().unwrap_or_default(), "checkedAt": v["checkedAt"], "checking": v["checking"] == true}),
        Err(why) => json!({"host": true, "rows": [], "why": format!("The host did not say what its tools are: {why}.")}),
    }
}

/// `launcher.apply {tool, version?, confirmed?}`: the host's own installer asked to update that tool. With no host running,
/// nothing is started for it and the person is told why.
pub fn apply_tool(roots: &Roots, a: &Value) -> Result<Value, String> {
    let tool = a["tool"].as_str().filter(|t| !t.is_empty()).ok_or("launcher.apply needs {track} or {tool}")?;
    if !host_running(roots) {
        return Err(NO_HOST_TOOLS.to_string());
    }
    let mut ask = json!({"tool": tool});
    if let Some(v) = a["version"].as_str().filter(|v| !v.is_empty()) {
        ask["version"] = json!(v);
    }
    if a["confirmed"] == true {
        ask["confirmed"] = json!(true);
    }
    host::call(roots, "engine.toolchain", json!(["update", [ask]]), TOOLS_UPDATE)
}

/// Whether a caller of `launcher.updates` / `launcher.check` wants the host's tools: every caller but one that says
/// `{tools: false}` (the host's own updater, which must not be asked about its tools while it asks about its build).
pub fn wants_tools(args: &[Value]) -> bool {
    args.first().map_or(true, |a| a["tools"] != false)
}

/// `launcher.check` for a person: the tracks checked, then the host asked to check its tools; the rows with both. A
/// failed feed is still said, once the tools were checked.
pub fn check_with_tools(shared: &Shared, roots: &Roots) -> Result<Value, String> {
    let tracks = check_now(shared, roots);
    let tools = tools(roots, "check", TOOLS_CHECK);
    *shared.tools.lock().unwrap_or_else(|p| p.into_inner()) = Some((Instant::now(), tools.clone()));
    let mut v = tracks?;
    v["tools"] = tools;
    Ok(v)
}

/// How long a read of the host's tools is shown before the host is asked again.
pub const TOOLS_FRESH: Duration = Duration::from_secs(3);

/// `launcher.updates` with the host's tools (read, never checked; at most every TOOLS_FRESH).
pub fn view(shared: &Shared, roots: &Roots) -> Value {
    host_gave_up(shared, roots);
    let mut v = view_tracks(shared, roots);
    let fresh = shared.tools.lock().unwrap_or_else(|p| p.into_inner()).as_ref().filter(|(at, _)| at.elapsed() < TOOLS_FRESH).map(|(_, t)| t.clone());
    v["tools"] = fresh.unwrap_or_else(|| {
        let t = tools(roots, "state", TOOLS_READ);
        *shared.tools.lock().unwrap_or_else(|p| p.into_inner()) = Some((Instant::now(), t.clone()));
        t
    });
    if let Some(rows) = v["tools"]["rows"].as_array_mut() {
        for r in rows.iter_mut() {
            if let Some(f) = r["tool"].as_str().and_then(|t| shared.failure_of(&format!("tool:{t}"))) {
                r["applyFailed"] = f;
            }
        }
    }
    v
}

/// What the running host's updater says it is doing (`engine.updates state`): its phase and error, or None.
fn host_updater(roots: &Roots) -> Option<Value> {
    if !host_running(roots) {
        return None;
    }
    host::call(roots, "engine.updates", json!(["state", []]), Duration::from_secs(3)).ok()
}

/// A HOST UPDATE IN FLIGHT (Tynn #1129): its swap accepted and not ended, a step of the swap under way, or the host
/// draining for its own install (the launcher's or one a window asked of the host itself: the host's updater says
/// `installing` an update that is not the window's alone). The launcher's own update waits for it: handing over in the
/// middle lost the swap, or left the host's question after its drain to a launcher that had not checked yet. A
/// client-only install never drains, and the host's updater may still read `installing` after it (src/main/updater.ts
/// cancelDrain has no state to go back to), so it is not one.
pub fn host_update_in_flight(shared: &Shared, roots: &Roots) -> bool {
    if shared.swap_pending.load(Ordering::SeqCst) || shared.reopening.load(Ordering::SeqCst) {
        return true;
    }
    if matches!(shared.host_update()["phase"].as_str(), Some("stopping" | "swapping" | "starting" | "rolling-back")) {
        return true;
    }
    host_updater(roots).map_or(false, |u| u["phase"] == "installing" && u["scope"]["kind"] != "client-only")
}

/// The longest the launcher's own update waits for a host update to end. The host's drain is bounded (a 120 s safe-point
/// wait, then the stops) and its swap by the new host's start; past this, something else holds the host, and the launcher
/// updates as it always did rather than never.
pub const SELF_UPDATE_WAITS: Duration = Duration::from_secs(10 * 60);

/// A drain the launcher asked for that the host gave up (Tynn #1129): the host found, after its drain, that it could not
/// go on, stopped nothing and kept running. It never calls back, so the window would say "Updating the host" for good.
/// The host's own words are said on the host row, with which part did not happen, and the update can be asked again.
fn host_gave_up(shared: &Shared, roots: &Roots) {
    let h = shared.host_update();
    if h["phase"] != "draining" || shared.swap_pending.load(Ordering::SeqCst) {
        return;
    }
    let taken_up = shared.taken_up.load(Ordering::SeqCst);
    let Some(u) = host_updater(roots) else { return };
    if u["phase"] != "error" {
        // An update an earlier launcher asked for, and the host is not at it any more: nobody will finish it.
        if taken_up && u["phase"] != "installing" {
            stopped_in_the_middle(shared, roots, &h);
        }
        return;
    }
    let from = h["from"].as_str().map(str::to_string);
    let to = h["to"].as_str().unwrap_or("").to_string();
    let why = u["error"].as_str().filter(|e| !e.is_empty()).unwrap_or("it stopped");
    let still = from.as_deref().map(|f| format!("Nothing was stopped; the host is still on {f}.")).unwrap_or_else(|| "Nothing was stopped.".to_string());
    shared.host_phase("failed", from.as_deref(), &to, Some(format!("The host did not finish its update to {to}: {why}. {still}")));
}

/// A host update an earlier launcher began and nobody is doing now.
fn stopped_in_the_middle(shared: &Shared, roots: &Roots, h: &Value) {
    let from = h["from"].as_str().map(str::to_string);
    let to = h["to"].as_str().unwrap_or("").to_string();
    let still = match host::read_record(roots).filter(|r| pid_alive(r.pid)) {
        Some(r) => format!("The host is still on {}.", r.build),
        None => "The host is not running; open Genie to start it.".to_string(),
    };
    shared.host_phase("failed", from.as_deref(), &to, Some(format!("Genie's launcher stopped in the middle of the host's update to {to}. {still}")));
}

/// WHAT AN EARLIER LAUNCHER KNEW OF THE HOST'S UPDATE (`Shared::keep`), taken up as this one starts: a failure is said on the
/// host's row until the update is asked again; one under way goes on (the host asks THIS launcher for the swap after its
/// drain), or is said to have stopped. Over once the host is on the build it was for.
pub fn restore(shared: &Shared, roots: &Roots) {
    shared.client_is_in(roots);
    if let Some((to, from)) = shared.client_back() {
        shared.build_failed("client", Some(to.clone()), &client_closed_words(&to, &from));
    }
    let Some(file) = shared.kept.lock().unwrap_or_else(|p| p.into_inner()).clone() else { return };
    let Some(v) = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return };
    let h = v["hostUpdate"].clone();
    let to = h["to"].as_str().unwrap_or("").to_string();
    let st = state::read(&roots.state_file()).unwrap_or_default();
    let here = host::read_record(roots).filter(|r| pid_alive(r.pid)).map(|r| r.build).or_else(|| current_of(&st, Track::Host));
    if !to.is_empty() && here.map_or(false, |b| compare_track_builds(&b, &to) != std::cmp::Ordering::Less) {
        let _ = std::fs::remove_file(&file);
        return;
    }
    let phase = h["phase"].as_str().unwrap_or("");
    if IN_FLIGHT.contains(&phase) {
        if phase == "draining" && host_running(roots) {
            shared.set_host_update(h);
            shared.taken_up.store(true, Ordering::SeqCst);
        } else {
            stopped_in_the_middle(shared, roots, &h);
        }
        return;
    }
    // Over, and not done: its words on the host's row. A host that went back has its screen once too, unless it was dismissed.
    // A launcher from before Tynn #1232 kept no `failed` of it and showed the screen at every opening: there it was seen.
    if phase == "rolled-back" {
        let mut back = h.clone();
        if v["failed"].is_null() {
            back["dismissed"] = json!(true);
        }
        shared.set_host_update(back);
    }
    if let Some(why) = v["failed"].as_str().or_else(|| h["said"].as_str()) {
        shared.build_failed("host", Some(to).filter(|t| !t.is_empty()), why);
        if phase == "rolled-back" {
            return;
        }
        // As it was read: the build it was for says when it is over, to the launcher after this one too.
        write_kept(&file, &v);
    }
}

/// What was read of the host's tools is old once one is asked to update (its step is read at the next draw).
pub fn tools_changed(shared: &Shared) {
    *shared.tools.lock().unwrap_or_else(|p| p.into_inner()) = None;
}

/// How long the host's word on its agents is shown before it is asked again (the window draws once a second).
const STATES_FRESH: Duration = Duration::from_secs(1);

/// THE HOST WENT BACK: WHERE EACH AGENT IS, asked of the host at each look, never assumed (Tynn #1153, issue #840: every agent
/// was ticked "back" while none ran). `agents.states` for the window's list, and their count in the sentence.
fn with_agent_states(shared: &Shared, roots: &Roots, mut h: Value) -> Value {
    // A host that went back, or that runs again after an update that failed once it had stopped (Tynn #1146).
    let stopped = h["steps"].as_array().map_or(false, |s| s.iter().any(|p| p == "stopping"));
    if h["phase"] != "rolled-back" && !(h["phase"] == "failed" && stopped) {
        return h;
    }
    let names: Vec<String> = h["agents"]["names"].as_array().into_iter().flatten().filter_map(|n| n.as_str().map(str::to_string)).collect();
    if names.is_empty() {
        return h;
    }
    let mut kept = shared.agent_states.lock().unwrap_or_else(|p| p.into_inner());
    let states = match kept.as_ref().filter(|(at, s)| at.elapsed() < STATES_FRESH && s.len() == names.len()) {
        Some((_, s)) => s.clone(),
        None => {
            let s = host::agent_states(roots, &names);
            *kept = Some((Instant::now(), s.clone()));
            s
        }
    };
    drop(kept);
    let said = h["said"].as_str().unwrap_or("").to_string();
    let (head, log) = said.split_once(" The host's log:").map(|(a, b)| (a.to_string(), format!(" The host's log:{b}"))).unwrap_or((said, String::new()));
    h["said"] = json!(format!("{head} {}{log}", states_words(&states)));
    h["agents"]["states"] = json!(states);
    h
}

/// WHOM THE HOST'S UPDATE WAITS FOR (Tynn #1535), asked of the host at each look while it drains: `agents.waiting` (names) and
/// `agents.ready` (how many). After the drain nobody is waited for. An older host does not say, and nothing is added.
/// A busy host may not have answered the one look before the update began (`apply_host`): who is paused is then taken from its
/// first answer here. One that is slow to answer is left alone as long as it took, so the window does not only wait for it.
fn with_waiting(shared: &Shared, roots: &Roots, mut h: Value) -> Value {
    let mut kept = shared.waiting_for.lock().unwrap_or_else(|p| p.into_inner());
    match h["phase"].as_str().unwrap_or("") {
        "draining" => {
            if kept.as_ref().map_or(true, |(again, _)| Instant::now() >= *again) {
                let asked = Instant::now();
                let activity = host::activity(roots);
                if let (Some(a), true) = (&activity, h["agents"].is_null()) {
                    h["agents"] = shared.paused_agents(a);
                }
                let said = activity.and_then(|a| a.get("waitingFor").cloned()).map(|w| if w.is_null() { json!({"names": [], "ready": null}) } else { w });
                // No answer this time: what it said last stands.
                let w = said.or_else(|| kept.as_ref().map(|(_, w)| w.clone())).unwrap_or(Value::Null);
                *kept = Some((Instant::now() + asked.elapsed().max(STATES_FRESH), w));
            }
        }
        "stopping" | "swapping" | "starting" | "rolling-back" => {
            if let Some((_, w)) = kept.as_mut().filter(|(_, w)| !w.is_null()) {
                *w = json!({"names": [], "ready": h["agents"]["count"]});
            }
        }
        _ => *kept = None,
    }
    if let (Some((_, w)), true) = (kept.as_ref().filter(|(_, w)| !w.is_null()), h["agents"].is_object()) {
        h["agents"]["waiting"] = w["names"].clone();
        h["agents"]["ready"] = w["ready"].clone();
    }
    h
}

/// "All 3 of your agents are back." / "1 of your 3 agents is back, 1 is starting, 1 did not start."
fn states_words(states: &[Value]) -> String {
    let count = |s: &str| states.iter().filter(|a| a["state"] == s).count();
    let (all, back, starting, not, unknown) = (states.len(), count("back"), count("starting"), count("not-started"), count("unknown"));
    let are = |n: usize| if n == 1 { "is" } else { "are" };
    if unknown > 0 {
        return "The host has not said yet which of your agents are back.".to_string();
    }
    if back == all {
        return if all == 1 { "Your agent is back.".to_string() } else { format!("All {all} of your agents are back.") };
    }
    let mut words = format!("{back} of your {all} {} {} back", if all == 1 { "agent" } else { "agents" }, are(back));
    if starting > 0 {
        words.push_str(&format!(", {starting} {} starting", are(starting)));
    }
    if not > 0 {
        words.push_str(&format!(", {not} did not start"));
    }
    words.push('.');
    words
}

/// `launcher.updates`: the last check's rows (with what is ready now, and why the launcher's own did not happen), the host
/// update in flight or last done, and what the next window is told. No network.
pub fn view_tracks(shared: &Shared, roots: &Roots) -> Value {
    let keys = keys::trusted_keys(roots);
    let st = state::read(&roots.state_file()).unwrap_or_default();
    let last = shared.rows.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let mut rows = Vec::new();
    for track in ORDER {
        if !listed(&st, track) {
            continue;
        }
        let current = current_of(&st, track);
        let mut row = last.iter().find(|r| r["track"] == track.as_str()).cloned().unwrap_or_else(|| {
            json!({"track": track.as_str(), "offer": null, "state": "unchecked", "restartsHost": of_track(track).map(|c| c.restarts_host).unwrap_or(false)})
        });
        row["current"] = json!(current);
        row["channel"] = json!(channel_of(&st, track));
        // A build this launcher verified and made ready before is ready now, checked yet or not (Tynn #1129): a launcher
        // that has just taken over has no rows until its first check, and the host asks it, after its drain, whether its
        // update is still ready. "Unchecked" there left the host on the old build.
        if row["state"] == "unchecked" {
            if let Some((build, m)) = ready_build(roots, &keys, track, current.as_deref()) {
                row["state"] = json!("ready");
                row["offer"] = json!({"build": build, "notes": null, "prerelease": null});
                if let Some(c) = m.with_client {
                    row["withClient"] = json!(c);
                }
            }
        }
        // What was applied since the check is no longer on offer. The launcher's own is pointed at before the new one has
        // taken over, so it stays on offer until then.
        let handing_over = track == Track::Launcher && shared.own_update.load(Ordering::SeqCst);
        if row["state"] == "ready" && !handing_over && ready_build(roots, &keys, track, current.as_deref()).is_none() {
            row["state"] = json!("up-to-date");
            row["offer"] = Value::Null;
        }
        if track == Track::Launcher {
            if let Some(why) = shared.launcher_why.lock().unwrap_or_else(|p| p.into_inner()).clone() {
                row["why"] = json!(why);
            }
        }
        if row["state"] == "ready" {
            if let Some(f) = shared.failure_of(track.as_str()) {
                // The failure of an older update than the one on offer (Tynn #1232) is a line about the past, no reason to Retry.
                let older = matches!((f["build"].as_str(), row["offer"]["build"].as_str()), (Some(was), Some(now)) if compare_track_builds(now, was) == std::cmp::Ordering::Greater);
                row[if older { "earlier" } else { "applyFailed" }] = f;
            }
            if let Some(step) = shared.step_of(track) {
                row["step"] = json!(step);
            }
        }
        rows.push(row);
    }
    let mut update = with_agent_states(shared, roots, with_waiting(shared, roots, shared.host_update()));
    // The host went back, and a newer update than the one that failed is ready: the list is what the person needs (Tynn #1232).
    if update["phase"] == "rolled-back" {
        let failed = update["to"].as_str().unwrap_or("").to_string();
        let newer = rows.iter().any(|r| r["track"] == "host" && r["state"] == "ready" && r["offer"]["build"].as_str().map_or(false, |b| compare_track_builds(b, &failed) == std::cmp::Ordering::Greater));
        update["newer"] = json!(newer);
    }
    json!({
        "tracks": rows,
        "checkedAt": *shared.checked_at.lock().unwrap_or_else(|p| p.into_inner()),
        "hostUpdate": update,
        "atWork": shared.at_work(),
        "said": shared.said.lock().unwrap_or_else(|p| p.into_inner()).clone(),
        "ready": shared.ready_count(),
    })
}

/// `launcher.channel {channel}` (every track) or `{track, channel}`.
pub fn set_channel(roots: &Roots, args: &Value) -> Result<Value, String> {
    let channel = args["channel"].as_str().filter(|c| *c == "stable" || *c == "dev").ok_or("launcher.channel needs {channel: stable|dev}")?;
    let only = args["track"].as_str().map(|t| Track::parse(t).ok_or_else(|| format!("there is no track '{t}'"))).transpose()?;
    state::change(roots, "channel", |st| {
        for track in Track::ALL {
            if only.map_or(true, |o| o == track) {
                if let Some(t) = st.tracks.get_mut(track.as_str()) {
                    t.channel = channel.to_string();
                } else if track == Track::Launcher {
                    st.tracks.insert(track.as_str().to_string(), state::TrackState { channel: channel.to_string(), ..Default::default() });
                }
            }
        }
        Ok(())
    })?;
    Ok(json!({"channel": channel}))
}

/// RETENTION: every build folder of `track` but `current`, `previous` and what a running program runs from is deleted.
pub fn retain(shared: &Shared, roots: &Roots, track: Track) -> Vec<String> {
    let Ok(st) = state::read(&roots.state_file()) else { return Vec::new() };
    let mut keep: Vec<String> = st.track(track.as_str()).map(|t| [t.current.clone(), t.previous.clone()].into_iter().flatten().collect()).unwrap_or_default();
    keep.extend(shared.running_builds(track));
    match track {
        Track::Host => keep.extend(host::read_record(roots).filter(|r| pid_alive(r.pid)).map(|r| r.build)),
        // The browser runs on the client build its manifest names.
        Track::Client => {
            let keys = keys::trusted_keys(roots);
            for b in st.track(Track::Browser.as_str()).map(|t| [t.current.clone(), t.previous.clone()]).into_iter().flatten().flatten() {
                if let Ok(m) = verify_build(roots, Track::Browser, &b, &keys, HashScope::Executables) {
                    keep.extend(m.with_client);
                }
            }
        }
        Track::Launcher => keep.extend(std::env::current_exe().ok().and_then(|p| p.parent().and_then(|d| d.file_name()).map(|n| n.to_string_lossy().into_owned()))),
        Track::Browser => {}
    }
    let mut gone = Vec::new();
    let Ok(entries) = std::fs::read_dir(roots.track_dir(track)) else { return gone };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if roots.build_dir(track, &name).is_none() || keep.contains(&name) || !e.path().is_dir() {
            continue;
        }
        if std::fs::remove_dir_all(e.path()).is_ok() {
            gone.push(name);
        }
    }
    gone
}

/// The client or the browser: `current` pointed at its ready build; nothing running is touched. `(build, told)`, where
/// `told` is run with what every open window is told.
pub fn apply_window(shared: &Shared, roots: &Roots, track: Track) -> Result<(String, Value), String> {
    let keys = keys::trusted_keys(roots);
    let none = || format!("There is no {} update ready to apply.", track.as_str());
    let current = current_of(&state::read(&roots.state_file())?, track);
    // Its files are checked here, before the lock; what is installed is looked at again under it.
    let (build, m) = ready_build(roots, &keys, track, current.as_deref()).ok_or_else(none)?;
    state::change(roots, "apply", |st| {
        if current_of(st, track).map_or(false, |c| compare_track_builds(&build, &c) != std::cmp::Ordering::Greater) {
            return Err(none());
        }
        if track == Track::Browser {
            let client = current_of(st, Track::Client);
            let wanted = m.with_client.clone().unwrap_or_default();
            if client.as_deref() != Some(wanted.as_str()) {
                return Err(format!("The browser {build} runs on client {wanted}; update the client first."));
            }
        }
        let channel = channel_of(st, track);
        st.point(track.as_str(), &build, &channel);
        if track == Track::Client {
            if let Some(t) = st.tracks.get_mut(track.as_str()) {
                t.trial = true;
                t.quick_exits = 0;
            }
        }
        Ok(())
    })?;
    // The client before this one may have named itself for the genie:// links when it started (entries.rs).
    #[cfg(windows)]
    if track == Track::Client {
        let roots = roots.clone();
        std::thread::spawn(move || crate::entries::correct(&roots));
    }
    retain(shared, roots, track);
    // The browser runs on a client build: once it has moved, a client build only its old previous needed can go.
    if track == Track::Browser {
        retain(shared, roots, Track::Client);
    }
    Ok((build.clone(), json!({"kind": "event", "name": "launcher.updateReady", "track": track.as_str(), "build": build})))
}

/// A client this launcher started, watched for its first 20 s while its build is on trial (just applied): one that exits
/// first without ever attaching did not come up; three in a row send the client back to `previous`. Genie runs once: a start
/// that ends with 0 while another window is open (`window_open`, asked as it ends) handed over to that one, and says nothing
/// of its build, for it or against it (Tynn #1364). So does the Genie Browser (`browser`) that ends with 0: it never attaches,
/// and a person closing its last window ends it so. An error counts, and so does an end whose code cannot be read.
pub fn watch_client(shared: std::sync::Arc<Shared>, roots: Roots, pid: u32, build: String, browser: bool, window_open: impl Fn() -> bool) {
    let attaches = shared.attaches.load(Ordering::SeqCst);
    let t = Instant::now();
    while t.elapsed() < CLIENT_UP && pid_alive(pid) {
        std::thread::sleep(Duration::from_millis(200));
    }
    let came_up = pid_alive(pid) || shared.attaches.load(Ordering::SeqCst) != attaches;
    if !came_up {
        let beside = window_open();
        let took = t.elapsed().as_millis();
        let code = crate::spawn::exit_code(pid);
        let says_nothing = code == Some(0) && (browser || beside);
        eprintln!(
            "genie: {} {build} (pid {pid}) ended {took} ms after it was started, exit code {}, another window open: {beside}, counted: {}",
            if browser { "the Genie Browser on client" } else { "Genie" },
            code.map_or("unknown".to_string(), |c| c.to_string()),
            !says_nothing
        );
        if says_nothing {
            return;
        }
    }
    // The build it went back to, when this was the last try.
    let judged = state::change(&roots, "watch", |st| {
        let Some(t) = st.tracks.get_mut(Track::Client.as_str()) else { return Ok(None) };
        if !t.trial || t.current.as_deref() != Some(build.as_str()) {
            return Ok(None);
        }
        if came_up {
            t.trial = false;
            t.quick_exits = 0;
            return Ok(None);
        }
        t.quick_exits += 1;
        if t.quick_exits < CLIENT_TRIES {
            return Ok(None);
        }
        let Some(prev) = t.previous.clone() else { return Ok(None) };
        t.previous = Some(build.clone());
        t.current = Some(prev.clone());
        t.trial = false;
        t.quick_exits = 0;
        Ok(Some(prev))
    });
    match judged {
        Ok(Some(prev)) => shared.client_went_back(&build, &prev),
        Ok(None) => {}
        Err(why) => eprintln!("genie: how Genie {build} started could not be kept: {why}"),
    }
}

/// A host update asked for by a person (no host pid yet): a running host is asked to install, through its own drain; with
/// no host running the pointers move and the next start runs it.
pub fn ask_host(shared: &Shared, roots: &Roots, windows_open: usize) -> Result<Value, String> {
    shared.windows_at_update.store(windows_open, Ordering::SeqCst);
    let keys = keys::trusted_keys(roots);
    let st = state::read(&roots.state_file())?;
    let from = current_of(&st, Track::Host);
    let (to, m) = ready_build(roots, &keys, Track::Host, from.as_deref()).ok_or("There is no host update ready to apply.")?;
    let client = m.with_client.clone().ok_or_else(|| format!("The host {to} names no client build."))?;
    if current_of(&st, Track::Client).as_deref() != Some(client.as_str()) && verify_build(roots, Track::Client, &client, &keys, HashScope::Executables).is_err() {
        return Err(format!("The host {to} ships with client {client}, which is not ready here. Check for updates again."));
    }
    let mut running = host::read_record(roots).filter(|r| pid_alive(r.pid));
    let adopted = st.track(Track::Host.as_str()).and_then(|t| t.current.as_deref()) == Some(state::ADOPTED);
    if adopted && running.is_some() {
        // THE ADOPTED HOST (L9) is the single-app install's: asked to install, it would run its own electron-updater
        // helper against the old feed. It is given the graceful stop instead (`engine.shutdown`, as any host), then the
        // new host is pointed at and started. Only the unchanged-host bridge leaves a host to adopt; the changed-host
        // bridge has drained and stopped it before the installer ran.
        shared.set_host_update(json!({"phase": "stopping", "from": from, "to": to, "said": null, "agents": null, "steps": ["stopping"], "at": now()}));
        host::stop_host(roots).map_err(|why| format!("The host Genie ran before its launcher did not stop: {why}"))?;
        host::remove_single_app_copy(roots);
        running = None;
    }
    if running.is_none() {
        point_host(roots, &to, Some(&client))?;
        if adopted {
            host::ensure_host(roots, &keys).map_err(|why| format!("The new host {to} did not start: {why}"))?;
        }
        shared.host_phase("done", from.as_deref(), &to, None);
        shared.client_is_in(roots);
        retain(shared, roots, Track::Host);
        retain(shared, roots, Track::Client);
        return Ok(json!({"applied": true, "build": to, "hostRunning": false}));
    }
    // Who the drain will pause, for the Updates window's "keeping agents" screen.
    let agents = host::activity(roots).map(|a| json!({"count": a["agents"], "names": a["agentNames"]})).unwrap_or(Value::Null);
    let brought = shared.brought.lock().unwrap_or_else(|p| p.into_inner()).as_deref() == Some(to.as_str());
    shared.set_host_update(json!({"phase": "draining", "from": from, "to": to, "said": null, "agents": agents, "steps": ["draining"], "at": now(), "brought": brought}));
    match host::call(roots, "engine.updates", json!(["install", [{"from": "launcher", "build": to}]]), Duration::from_secs(30)) {
        Ok(v) => Ok(json!({"asked": true, "build": to, "host": v})),
        Err(why) => {
            shared.host_phase("failed", from.as_deref(), &to, Some(format!("The host did not take the update: {why}. Nothing was stopped.")));
            Err(format!("The host did not take the update: {why}"))
        }
    }
}

fn point_host(roots: &Roots, host_build: &str, client: Option<&str>) -> Result<(), String> {
    state::change(roots, "point-host", |st| {
        let channel = channel_of(st, Track::Host);
        st.point(Track::Host.as_str(), host_build, &channel);
        if let Some(c) = client {
            let channel = channel_of(st, Track::Client);
            st.point(Track::Client.as_str(), c, &channel);
        }
        Ok(())
    })
}

/// THE HOST THAT GAVE THE UPDATE OVER, WAITED FOR UNTIL IT HAS GONE: nothing is started while it lives (Tynn #1146). It asks for
/// the swap while it still runs everything, and stops its agents and sites after the yes. As long as its stop moves it is
/// waited for, up to `StopBounds`' maximum; one that stands still for `host::host_gone` is ended. What it says it is at
/// meanwhile is in the Updates window (Tynn #1684).
fn wait_host_gone(shared: &Shared, roots: &Roots, pid: u32, from: Option<&str>, to: &str) {
    let (asked_at, mut moved) = (Instant::now(), Instant::now());
    let (mut said, mut at) = (None, None);
    while !wait_gone(pid, Duration::from_millis(250)) {
        let step = host::stop_progress(roots, pid);
        if step != at {
            at = step;
            moved = Instant::now();
        }
        if moved.elapsed() >= host::host_gone() || asked_at.elapsed() >= host::StopBounds::DEFAULT.max {
            end(pid);
            wait_gone(pid, Duration::from_secs(10));
            return;
        }
        let now = host::stopping_said(roots, pid);
        if now != said {
            said = now;
            shared.host_phase("stopping", from, to, said.clone());
        }
    }
}

/// AN UPDATE THAT FAILED ONCE THE HOST HAD STOPPED (Tynn #1146): the host that is installed is started, which brings back what
/// ran, and only then is it said, with what runs now. Where each agent is, is the host's word at each look (`with_agent_states`).
fn runs_again(shared: &Shared, roots: &Roots, keys: &[VerifyingKey], from: Option<&str>, to: &str, why: &str) {
    let why = why.trim_end_matches('.');
    let now = match host::ensure_host_within(roots, keys, host::StartBounds::from_env()) {
        Ok(_) => format!("Genie runs on {} again.", host::read_record(roots).map(|r| r.build).or_else(|| from.map(str::to_string)).unwrap_or_else(|| "the host it had".to_string())),
        Err(e) => format!("The host did not start again ({}); open Genie to start it. The host's log: {}", e.words, host::host_log(roots).display()),
    };
    shared.host_phase("failed", from, to, Some(format!("{why}. {now}")));
}

/// THE SWAP, once the host that drained has said it is going (`launcher.apply {track: host, afterPid}`): wait for its pid,
/// point the host and its client, start the new host; a new host whose start stands still is ended and the old one
/// started again, with what the drain recorded put back (Tynn #1153). What every open window is told, when the client moved.
pub fn swap_host(shared: &Shared, roots: &Roots, after_pid: u32) -> Option<Value> {
    let keys = keys::trusted_keys(roots);
    let asked = shared.host_update();
    let st = match state::read(&roots.state_file()) {
        Ok(st) => st,
        Err(why) => {
            let (from, to) = (asked["from"].as_str(), asked["to"].as_str().unwrap_or(""));
            shared.host_phase("stopping", from, to, None);
            wait_host_gone(shared, roots, after_pid, from, to);
            runs_again(shared, roots, &keys, from, to, &format!("The host was not updated: {why}"));
            return None;
        }
    };
    let from = current_of(&st, Track::Host);
    let prev_client = current_of(&st, Track::Client);
    let exact = asked["to"].as_str().filter(|_| asked["phase"] == "draining" && asked["exactly"] == true);
    let found = match exact {
        Some(b) => verify_build(roots, Track::Host, b, &keys, HashScope::Executables).ok().map(|m| (b.to_string(), m)),
        None => ready_build(roots, &keys, Track::Host, from.as_deref()),
    };
    let Some((to, m)) = found else {
        let to = asked["to"].as_str().unwrap_or("").to_string();
        shared.host_phase("stopping", from.as_deref(), &to, None);
        wait_host_gone(shared, roots, after_pid, from.as_deref(), &to);
        runs_again(shared, roots, &keys, from.as_deref(), &to, "The host stopped for an update, but no host update is ready here");
        return None;
    };
    shared.host_phase("stopping", from.as_deref(), &to, None);
    wait_host_gone(shared, roots, after_pid, from.as_deref(), &to);
    if exact.is_some() {
        if let Err(why) = exactly(roots, &keys, &to, from.as_deref()) {
            runs_again(shared, roots, &keys, from.as_deref(), &to, &format!("The host {to} was looked at again right before the change and was not used: {why}"));
            return None;
        }
    }
    shared.host_phase("swapping", from.as_deref(), &to, None);
    if let Err(why) = point_host(roots, &to, m.with_client.as_deref()) {
        runs_again(shared, roots, &keys, from.as_deref(), &to, &why);
        return None;
    }
    shared.host_phase("starting", from.as_deref(), &to, None);
    let drained = host::QuitRecord::read(roots);
    match host::ensure_host_within(roots, &keys, host::StartBounds::from_env()) {
        Ok(_) => {
            shared.host_phase("done", from.as_deref(), &to, None);
            shared.client_is_in(roots);
            retain(shared, roots, Track::Host);
            retain(shared, roots, Track::Client);
            m.with_client.filter(|c| prev_client.as_deref() != Some(c.as_str())).map(|c| json!({"kind": "event", "name": "launcher.updateReady", "track": "client", "build": c}))
        }
        Err(why) => {
            // A host this launcher ended to go back is no crash: the drained host's clean end counts again. One that exited by
            // itself is one, and the host gone back to starts in safe mode.
            if why.fault == host::StartFault::Exited {
                if let Some(pid) = why.pid {
                    host::crashed_at_boot(roots, pid);
                }
            } else {
                drained.clean_again(roots);
            }
            drained.put_back(roots);
            let short = match why.fault {
                host::StartFault::Exited => "closed as it started",
                host::StartFault::Ended => "did not answer in time",
                host::StartFault::NotStarted => "could not be started",
            };
            let why = why.words;
            eprintln!("genie: the new host {to} did not come up ({why}); going back");
            let log = host::host_log(roots);
            let Some(back) = from.clone() else {
                shared.host_phase("failed", None, &to, Some(format!("The new host did not start ({why}), and there is no earlier host to go back to. The host's log: {}", log.display())));
                return None;
            };
            shared.host_phase("rolling-back", Some(&back), &to, None);
            if let Err(e) = point_host(roots, &back, prev_client.as_deref()) {
                // Still pointed at the new one, whose start may go better now than no host at all.
                runs_again(shared, roots, &keys, Some(&back), &to, &format!("The new host {short}, and Genie could not go back to {back}: {e}"));
                return None;
            }
            match host::ensure_host_within(roots, &keys, host::StartBounds::from_env()) {
                Ok(_) => shared.host_phase(
                    "rolled-back",
                    Some(&back),
                    &to,
                    // What its agents do is said as the host says it, at each look (`with_agent_states`).
                    Some(format!("The new host {short}, so Genie went back to {back}. The host's log: {}", log.display())),
                ),
                Err(again) => shared.host_phase(
                    "failed",
                    Some(&back),
                    &to,
                    Some(format!("The new host {short}, and {back} did not start again either ({}). The host's log: {}", again.words, log.display())),
                ),
            }
            None
        }
    }
}
