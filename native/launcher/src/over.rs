//! THE DOWNLOADED INSTALLER OVER A GENIE THAT IS HERE (Tynn #1532). What a person downloads carries the packages of its build:
//! run over an installed Genie it updates that one as an update from inside Genie does, and never installs beside it.
//!
//! - **What is here and what comes** (`look`): every manifest's signature first, then each track's build against the installed
//!   one. Newer is offered, the same is said, an older one or one Genie's key did not sign is refused. Nothing is written.
//! - **The packages** are unpacked into their build folders as a download is (`install::stage_from_with`). `state.json` does
//!   not name them yet: a run that ends here, however it ends, leaves the Genie that was here as it was.
//! - **With Genie running** the launcher that runs does the update (`launcher.apply`): itself first, then the client, the
//!   browser and the host with its drain and its way back. It takes none of this program's word: whether a build is Genie's,
//!   whole and newer, it checks again itself, as after a download.
//! - **With Genie not running** the launcher's program is put in place whole (written beside, then renamed over), and one
//!   change of `state.json` names the new builds. Nothing is started.
//! - **Which of the two** is asked again once all is unpacked (`turn`), right before anything is changed: the person may have
//!   started Genie meanwhile, or shut it down. For the change itself the launcher's place is held, so none starts in the middle of it.
//! - **That Genie is updated** is said once the launcher and the host that run are the new ones by their own word (`what_runs`):
//!   `state.json` names the new builds before they run.
//!
//! On Windows the installer runs this program from its own temporary folder and the two talk through files in it (`Hand`): the
//! installer unpacks its packages only once they are wanted, and it alone can write its uninstaller and Windows' app entry.

use crate::control::{call_running, take_place, Place, HANDING_OVER};
use crate::folder::{verify_build, HashScope};
use crate::install::{self, Progress};
use crate::layout::{Roots, Track};
use crate::manifest::{check, this_arch, this_platform, Manifest, Wanted};
use crate::release::{self, Version};
use crate::spawn::pid_alive;
use crate::version::compare_track_builds;
use crate::{host, state, LAUNCHER_BUILD};
use ed25519_dalek::VerifyingKey;
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// How the run ended, as the installer passes it on.
pub const DONE: u8 = 0;
pub const CANCELLED: u8 = 1;
pub const REFUSED: u8 = 3;
/// `over look`: no Genie of the launcher's is here, so the install is an ordinary one.
pub const NOT_HERE: u8 = 10;

/// How long the installer may take over its packages, and over its own files.
const PACKAGES_WAIT: Duration = Duration::from_secs(15 * 60);
const FOLDER_WAIT: Duration = Duration::from_secs(2 * 60);
/// The launcher's own hand-over is bounded at 30 s; one that waits for a host's update under way, or for a host that is still
/// starting, waits up to 10 minutes. The time in which that start goes on does not count to the first of the two.
const LAUNCHER_WAIT: Duration = Duration::from_secs(90);
const LAUNCHER_WAIT_FOR_HOST: Duration = Duration::from_secs(12 * 60);
/// The whole of the rest: the host's drain waits for its agents, and a host that does not come up goes back.
const REST_WAIT: Duration = Duration::from_secs(30 * 60);
/// How long the launcher may have nothing to do before what is left is taken for not done.
const IDLE: Duration = Duration::from_secs(10);
/// How long the launcher may be away in the middle of it.
const SILENCE: Duration = Duration::from_secs(120);
/// How long a launcher that is starting has to answer, and a host that was changed to be there again.
const START_WAIT: Duration = Duration::from_secs(60);
/// How long a Genie.exe that found the place taken has to end.
#[cfg(windows)]
const LEAVE_WAIT: Duration = Duration::from_secs(10);

/// What is here against what this installer brings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Found {
    NotHere,
    Newer { from: Version, to: Version },
    Same { have: Version },
    Older { have: Version, brings: Version },
    /// Not one that may be installed here, with why.
    Refused(String),
}

/// The tracks of the Genie that is here: the launcher, and each installed one.
fn tracks_of(st: &state::State) -> Vec<Track> {
    [Track::Launcher, Track::Client, Track::Browser, Track::Host].into_iter().filter(|t| *t == Track::Launcher || st.installed(t.as_str()).is_some()).collect()
}

fn channel_of(st: &state::State, track: Track) -> String {
    st.track(track.as_str()).map(|t| t.channel.clone()).filter(|c| c == "dev" || c == "stable").unwrap_or_else(|| "stable".to_string())
}

/// The manifest `from` carries for `track`, its signature and shape checked. Not yet whether it is newer.
fn brings(from: &Path, st: &state::State, track: Track, keys: &[VerifyingKey]) -> Result<Manifest, String> {
    let (build, stem) = install::find_package(from, track)?;
    let read = |name: String| std::fs::read(from.join(&name)).map_err(|e| format!("{name}: {e}"));
    let (bytes, sig) = (read(format!("{stem}.manifest.json"))?, read(format!("{stem}.manifest.json.sig"))?);
    let channel = channel_of(st, track);
    let wanted = Wanted { track: track.as_str(), platform: this_platform(), arch: this_arch(), channel: &channel, current: None, launcher: Some(LAUNCHER_BUILD) };
    let m = check(&bytes, &sig, keys, &wanted).map_err(|r| r.to_string())?;
    if m.build != build {
        return Err(format!("The package {stem} is not the one its manifest names ({}). Nothing was installed.", m.build));
    }
    Ok(m)
}

/// What is here against what `from` brings. `running` is the build of the launcher that answers: on Windows an installer put it
/// there, and state.json need not name it.
pub fn look(roots: &Roots, from: &Path, keys: &[VerifyingKey], running: Option<&str>) -> Found {
    let st = match state::read(&roots.state_file()) {
        Ok(s) => s,
        Err(why) => return Found::Refused(why),
    };
    let Some(have) = st.installed(Track::Client.as_str()) else { return Found::NotHere };
    let mut all = Vec::new();
    for track in tracks_of(&st) {
        match brings(from, &st, track, keys) {
            Ok(m) => all.push((track, m)),
            Err(why) => return Found::Refused(why),
        }
    }
    let named = |build: &str| release::brought(from, build, host_of(&all));
    let mut to = have.clone();
    let mut older = false;
    for (track, m) in &all {
        let track = *track;
        let here = st.installed(track.as_str()).or_else(|| running.filter(|_| track == Track::Launcher).map(str::to_string));
        match here.map(|h| (compare_track_builds(&m.build, &h), h)) {
            // One part that is newer here is enough: never a downgrade of any of them.
            Some((Ordering::Less, h)) => return Found::Older { have: release::installed(roots, &h), brings: named(&m.build) },
            Some((Ordering::Greater, _)) => older = true,
            _ => {}
        }
        if track == Track::Client {
            to = m.build.clone();
        }
    }
    let have = release::installed(roots, &have);
    if older { Found::Newer { from: have, to: named(&to) } } else { Found::Same { have } }
}

fn host_of(all: &[(Track, Manifest)]) -> Option<&Manifest> {
    all.iter().find(|(t, _)| *t == Track::Host).map(|(_, m)| m)
}

/// Where the update is, for the window and the log.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// The packages are being unpacked and checked: how much of them, of 100.
    Unpack(u32),
    Launcher,
    Programs,
    Agents,
}

/// An update that ended: every part of Genie is the new one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Updated {
    Done,
    /// The person stopped the host meanwhile, so the new one is started with Genie.
    HostStopped,
}

const HOST_STOPPED: &str = "Genie's host is not running. Open Genie to start it.";

/// An update that did not end as it was asked, and what is known of the Genie that is here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failed {
    /// Every part of it is the one of before.
    NotChanged(String),
    /// The parts in `new` are the new ones already, or it is not known how far it went.
    Unfinished { why: String, new: Vec<Track> },
}

/// Why it stopped once Genie may be changed. `known`: what was not changed until then stays as it is. A plain error is not.
struct Stop {
    why: String,
    known: bool,
}

impl From<String> for Stop {
    fn from(why: String) -> Stop {
        Stop { why, known: false }
    }
}

fn known(why: impl Into<String>) -> Stop {
    Stop { why: why.into(), known: true }
}

/// The launcher that answers now, by its build; `None` with none.
fn answering(roots: &Roots) -> Result<Option<String>, String> {
    Ok(call_running(roots, "launcher.status", json!([]))?.and_then(|v| v["build"].as_str().map(str::to_string)))
}

/// The build of the running launcher, for `look`: what cannot be asked is not known.
pub fn running_launcher(roots: &Roots) -> Option<String> {
    answering(roots).ok().flatten()
}

pub fn host_runs(roots: &Roots) -> bool {
    host::read_record(roots).map_or(false, |r| pid_alive(r.pid))
}

/// The launcher's program as it is installed: on Windows Genie.exe in the installer's folder.
fn installed_launcher(roots: &Roots, folder: Option<&Path>) -> Result<crate::layout::Program, String> {
    let program = match folder {
        Some(f) => crate::layout::launcher_at(&f.join(crate::layout::launcher_executable_name())),
        None => state::read(&roots.state_file())?.installed(Track::Launcher.as_str()).and_then(|b| roots.program(Track::Launcher, &b)),
    };
    program.ok_or_else(|| "Genie's launcher was not found on this computer.".to_string())
}

/// Genie opened as its shortcut opens it.
pub fn open_genie(roots: &Roots, folder: Option<&Path>) -> Result<(), String> {
    crate::spawn::start_window(&installed_launcher(roots, folder)?, &[], &[], &roots.logs_dir().join("genie-launcher.log")).map(|_| ())
}

/// THE UPDATE, from the packages in `from`. `Err` says why it did not end as asked, and what is known of what is here now.
pub fn update(roots: &Roots, from: &Path, keys: &[VerifyingKey], folder: Option<&Path>, say: &mut dyn FnMut(Step)) -> Result<Updated, Failed> {
    let (turn, new) = ready(roots, from, keys, folder, say).map_err(Failed::NotChanged)?;
    let before = state::read(&roots.state_file()).map_err(Failed::NotChanged)?;
    let mut launcher_is_new = false;
    let result = match turn {
        Turn::Running { build, started } => by_the_running_launcher(roots, &new, keys, &build, started, &mut launcher_is_new, say),
        Turn::Ours(_place) => at_rest(roots, &new, folder, &mut launcher_is_new, say).map(|()| Updated::Done),
    };
    result.map_err(|stop| {
        let now = state::read(&roots.state_file()).ok();
        // The host is not among them: state.json names a new one before it has come up.
        let changed = |t: Track, build: &str| match t {
            Track::Launcher => launcher_is_new,
            Track::Client | Track::Browser => now.as_ref().map_or(false, |n| n.installed(t.as_str()).as_deref() == Some(build) && before.installed(t.as_str()).as_deref() != Some(build)),
            Track::Host => false,
        };
        let parts: Vec<Track> = new.iter().filter(|(t, b)| changed(*t, b)).map(|(t, _)| *t).collect();
        if stop.known && now.is_some() && parts.is_empty() { Failed::NotChanged(stop.why) } else { Failed::Unfinished { why: stop.why, new: parts } }
    })
}

/// Who changes Genie: the launcher that runs, by its build, or this program, with the launcher's place held until it is done.
enum Turn {
    /// `started`: since this installer first looked.
    Running { build: String, started: bool },
    Ours(Place),
}

/// All that comes before Genie is changed: the packages in their build folders, each file checked, and whose turn it then is.
fn ready(roots: &Roots, from: &Path, keys: &[VerifyingKey], folder: Option<&Path>, say: &mut dyn FnMut(Step)) -> Result<(Turn, Vec<(Track, String)>), String> {
    let running = match answering(roots)? {
        Some(b) => Some(b),
        // A host without its launcher (one that was ended): the launcher that is here is started again, to do the update.
        None if host_runs(roots) => Some(started_again(roots, folder)?),
        None => None,
    };
    // Looked at a second time, they do not count from the beginning again.
    let mut most = 0;
    let say: &mut dyn FnMut(Step) = &mut |step: Step| {
        if let Step::Unpack(p) = step {
            most = p.max(most);
        }
        say(if let Step::Unpack(_) = step { Step::Unpack(most) } else { step })
    };
    // A launcher that runs checks them itself, as after a download.
    let unpacked = unpack_all(roots, from, keys, say);
    match turn(roots, folder)? {
        // A launcher clears, as it starts, what was not whole yet: that is unpacked again. It has started, so it clears no more.
        Turn::Running { build, .. } if running.is_none() => Ok((Turn::Running { build, started: true }, unpack_all(roots, from, keys, say)?)),
        // One may have run until just now. As it starts it clears what is not whole, and after an update whole builds too that
        // state.json does not name; that update may have been to a newer Genie. While the place is held none does either, so all
        // is looked at now. One of before Tynn #1584 clears what is not whole before it finds the place taken: so a second time.
        // What fails then is wrong with the files.
        Turn::Ours(place) => Ok((Turn::Ours(place), unpack_and_check(roots, from, keys, say).or_else(|_| unpack_and_check(roots, from, keys, say))?)),
        turn => Ok((turn, unpacked?)),
    }
}

fn unpack_and_check(roots: &Roots, from: &Path, keys: &[VerifyingKey], say: &mut dyn FnMut(Step)) -> Result<Vec<(Track, String)>, String> {
    let new = unpack_all(roots, from, keys, say)?;
    for (track, build) in &new {
        verify_build(roots, *track, build, keys, HashScope::All).map_err(|why| not_whole(roots, &why))?;
    }
    Ok(new)
}

/// Whose turn it is now. A launcher that is starting has the place before it answers, so then it is waited for.
fn turn(roots: &Roots, folder: Option<&Path>) -> Result<Turn, String> {
    let t = Instant::now();
    loop {
        if let Ok(Some(build)) = answering(roots) {
            return Ok(Turn::Running { build, started: false });
        }
        if let Some(place) = take_place(roots)? {
            if !host_runs(roots) {
                return Ok(Turn::Ours(place));
            }
            drop(place);
            return started_again(roots, folder).map(|build| Turn::Running { build, started: false });
        }
        if t.elapsed() >= START_WAIT {
            return Err("Genie was started meanwhile and did not answer. Nothing was changed.".to_string());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

fn started_again(roots: &Roots, folder: Option<&Path>) -> Result<String, String> {
    crate::spawn::start_detached(&installed_launcher(roots, folder)?, &["serve".to_string()], &[], &roots.logs_dir().join("genie-launcher.log"))?;
    let t = Instant::now();
    while t.elapsed() < Duration::from_secs(60) {
        if let Ok(Some(b)) = answering(roots) {
            return Ok(b);
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    Err("Genie's host is running and its launcher did not answer. Nothing was changed.".to_string())
}

/// Each package that is not installed already, in its build folder; what `from` brings, by track.
fn unpack_all(roots: &Roots, from: &Path, keys: &[VerifyingKey], say: &mut dyn FnMut(Step)) -> Result<Vec<(Track, String)>, String> {
    say(Step::Unpack(0));
    let st = state::read(&roots.state_file())?;
    let mut all = Vec::new();
    for track in tracks_of(&st) {
        all.push((track, brings(from, &st, track, keys)?));
    }
    // The person may have waited at the question while an update from inside Genie went on.
    if let Some((t, m)) = all.iter().find(|(t, m)| st.installed(t.as_str()).map_or(false, |h| compare_track_builds(&m.build, &h) == Ordering::Less)) {
        let have = release::installed(roots, &st.installed(t.as_str()).unwrap_or_default());
        return Err(older_words(&have, &release::brought(from, &m.build, host_of(&all))));
    }
    let files: usize = all.iter().map(|(_, m)| m.files.len()).sum::<usize>().max(1);
    let mut done = 0usize;
    for (track, m) in &all {
        let there = st.installed(track.as_str()).as_deref() == Some(m.build.as_str()) || verify_build(roots, *track, &m.build, keys, HashScope::All).is_ok();
        if !there {
            let mut at = 0usize;
            install::stage_from_with(roots, from, *track, &channel_of(&st, *track), LAUNCHER_BUILD, keys, &mut |p| {
                if let Progress::File { done: d, .. } = p {
                    at = d;
                    say(Step::Unpack(((done + at) * 100 / files) as u32));
                }
            })
            .map_err(|why| if why.contains("do not match its signed manifest") { not_as_signed(roots, &why) } else { why })?;
        }
        done += m.files.len();
        say(Step::Unpack((done * 100 / files) as u32));
    }
    Ok(all.into_iter().map(|(t, m)| (t, m.build)).collect())
}

fn row<'a>(view: &'a Value, track: Track) -> &'a Value {
    view["tracks"].as_array().and_then(|r| r.iter().find(|r| r["track"] == track.as_str())).unwrap_or(&Value::Null)
}

/// Why `track` did not happen, if that was said since `before` was read.
fn failed_since(before: &Value, now: &Value, track: Track) -> Option<String> {
    let f = &row(now, track)["applyFailed"];
    (f.is_object() && *f != row(before, track)["applyFailed"]).then(|| f["why"].as_str().unwrap_or("it stopped").to_string())
}

/// WHAT RUNS NOW, by its own word (Tynn #1584): the launcher and the host that answer are the new ones. A host that ran while
/// Genie was updated (`ran`) has to be there again. One that never did was stopped by the person, and stays so. One the person
/// stopped after `since`, when the update began, is no host that failed.
fn what_runs(roots: &Roots, launcher: &str, host: Option<&str>, mut ran: bool, since: u64) -> Result<Updated, String> {
    let t = Instant::now();
    loop {
        let (l, h) = (answering(roots).ok().flatten(), host::answering(roots));
        ran |= h.is_some() || host_runs(roots);
        let is_new = |has: &Option<String>, to: &str| has.as_ref().map_or(false, |b| compare_track_builds(b, to) != Ordering::Less);
        let launcher_is = is_new(&l, launcher);
        let host_is = host.map_or(true, |to| if ran { is_new(&h, to) } else { t.elapsed() >= IDLE });
        if launcher_is && host_is {
            return Ok(Updated::Done);
        }
        if t.elapsed() >= START_WAIT {
            if launcher_is && h.is_none() && host::stopped_since(roots, since) {
                return Ok(Updated::HostStopped);
            }
            let what = match (launcher_is, l, h) {
                (false, Some(build), _) => format!("the launcher that runs is still {build}."),
                (false, None, _) => "Genie's launcher does not answer.".to_string(),
                (true, _, Some(build)) => format!("the host that runs is still {build}."),
                (true, _, None) => "Genie's host did not start.".to_string(),
            };
            return Err(format!("The new version is installed, but {what}"));
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

fn by_the_running_launcher(roots: &Roots, new: &[(Track, String)], keys: &[VerifyingKey], running: &str, started: bool, launcher_is_new: &mut bool, say: &mut dyn FnMut(Step)) -> Result<Updated, Stop> {
    let since = host::unix_ms();
    let of = |t: Track| new.iter().find(|(track, _)| *track == t).map(|(_, b)| b.as_str());
    let to = of(Track::Launcher).ok_or_else(|| known("this installer brings no launcher"))?;
    // A Genie started just now starts its host too, which may not be seen yet.
    let mut ran = started || host_runs(roots);
    if compare_track_builds(to, running) == Ordering::Greater {
        say(Step::Launcher);
        let mut start = host::StartSeen::new(roots);
        let answer = call_running(roots, "launcher.apply", json!([{"track": "launcher"}]))?.ok_or_else(|| "Genie's launcher closed before it could update.".to_string())?;
        // A launcher changes itself once the host it is starting is there.
        let bound = if answer["waitsForHost"] == true { LAUNCHER_WAIT_FOR_HOST } else { LAUNCHER_WAIT };
        let (t, mut moved) = (Instant::now(), Instant::now());
        loop {
            std::thread::sleep(Duration::from_millis(500));
            // Between the two launchers nobody answers, or one refuses while it leaves.
            match answering(roots) {
                Ok(Some(b)) if compare_track_builds(&b, to) != Ordering::Less => break,
                Ok(Some(_)) => {
                    let view = call_running(roots, "launcher.updates", json!([{"tools": false}])).ok().flatten().unwrap_or(Value::Null);
                    if let Some(why) = failed_since(&Value::Null, &view, Track::Launcher) {
                        return Err(known(why));
                    }
                }
                _ => {}
            }
            if start.moved(roots) {
                moved = Instant::now();
            }
            if moved.elapsed() >= bound || t.elapsed() >= LAUNCHER_WAIT_FOR_HOST {
                return Err(format!("Genie's launcher did not change to {to} in time.").into());
            }
        }
        *launcher_is_new = true;
    }
    say(Step::Programs);
    let before = call_running(roots, "launcher.updates", json!([])).ok().flatten().unwrap_or(Value::Null);
    let st = state::read(&roots.state_file())?;
    let due: Vec<(Track, &str)> = new.iter().filter(|(t, b)| *t != Track::Launcher && st.installed(t.as_str()).as_deref() != Some(b.as_str())).map(|(t, b)| (*t, b.as_str())).collect();
    if due.is_empty() {
        return what_runs(roots, to, of(Track::Host), ran, since).map_err(Stop::from);
    }
    let asked = ask_for_the_rest(roots, of(Track::Host))?;
    let t = Instant::now();
    let mut heard = Instant::now();
    let mut busy = Instant::now();
    loop {
        std::thread::sleep(Duration::from_secs(1));
        ran |= host_runs(roots);
        let st = state::read(&roots.state_file())?;
        let view = call_running(roots, "launcher.updates", json!([])).ok().flatten();
        if view.is_some() {
            heard = Instant::now();
        }
        let view = view.unwrap_or(Value::Null);
        // Until then it may still be changing the other parts.
        let at_rest_now = view["atWork"] == false;
        let h = &view["hostUpdate"];
        let news = h.is_object() && *h != before["hostUpdate"];
        if news && matches!(h["phase"].as_str(), Some("failed" | "rolled-back")) {
            return Err(Stop { why: h["said"].as_str().unwrap_or("The host's update did not happen.").to_string(), known: at_rest_now });
        }
        for (track, _) in &due {
            if let Some(why) = failed_since(&before, &view, *track) {
                return Err(Stop { why, known: at_rest_now });
            }
        }
        let under_way = news && h["phase"] != "done";
        if under_way {
            say(Step::Agents);
        }
        let left: Vec<&(Track, &str)> = due.iter().filter(|(t, b)| st.installed(t.as_str()).as_deref() != Some(*b)).collect();
        // The host is pointed at before it has come up, and goes back when it does not.
        if left.is_empty() && view.is_object() && !under_way {
            return what_runs(roots, to, of(Track::Host), ran, since).map_err(Stop::from);
        }
        if !at_rest_now || under_way {
            busy = Instant::now();
        }
        // The launcher is done, and not with everything. What it did not take up it checked itself, and does not run.
        if busy.elapsed() >= IDLE {
            if let Some((track, build)) = left.first() {
                let name = track.as_str();
                return Err(known(if asked.iter().any(|a| a == name) {
                    format!("Genie's launcher ended the update without the {name} {build}. Its log is in {}.", roots.logs_dir().display())
                } else {
                    let why = verify_build(roots, *track, build, keys, HashScope::All).err();
                    not_whole(roots, &format!("the launcher that runs did not accept the {name} {build}: {}", why.unwrap_or_else(|| "its files are not the ones its signed manifest names".to_string())))
                }));
            }
        }
        if heard.elapsed() >= SILENCE {
            return Err("Genie's launcher stopped answering in the middle of the update.".to_string().into());
        }
        if t.elapsed() >= REST_WAIT {
            return Err("The update has not ended after 30 minutes.".to_string().into());
        }
    }
}

/// Update all, asked of the launcher; what it takes up. One that has just taken over may still say that it is not ready.
fn ask_for_the_rest(roots: &Roots, host: Option<&str>) -> Result<Vec<String>, String> {
    let t = Instant::now();
    loop {
        match call_running(roots, "launcher.apply", json!([{"all": true, "brought": host}])) {
            Ok(Some(v)) => return Ok(v["asked"].as_array().into_iter().flatten().filter_map(|a| a.as_str().map(str::to_string)).collect()),
            Err(why) if why != HANDING_OVER => return Err(why),
            _ if t.elapsed() >= Duration::from_secs(30) => return Err("Genie's launcher did not answer.".to_string()),
            _ => std::thread::sleep(Duration::from_millis(500)),
        }
    }
}

/// Nothing of Genie runs, and nothing can start: its launcher first, since a launcher runs older builds and an older one may
/// not run newer ones.
fn at_rest(roots: &Roots, new: &[(Track, String)], folder: Option<&Path>, launcher_is_new: &mut bool, say: &mut dyn FnMut(Step)) -> Result<(), Stop> {
    say(Step::Programs);
    let launcher = new.iter().find(|(t, _)| *t == Track::Launcher).map(|(_, b)| b.clone()).ok_or_else(|| known("this installer brings no launcher"))?;
    place_launcher(roots, &launcher, folder)?;
    *launcher_is_new = true;
    state::change(roots, "over", |st| {
        for (track, build) in new {
            let channel = channel_of(st, *track);
            let changes = st.installed(track.as_str()).as_deref() != Some(build.as_str());
            st.point(track.as_str(), build, &channel);
            if let Some(t) = st.tracks.get_mut(track.as_str()).filter(|_| *track == Track::Client && changes) {
                t.trial = true;
            }
        }
        Ok(())
    })?;
    // No launcher runs, since its place is held. A host that does came from before.
    match host::read_record(roots).filter(|r| pid_alive(r.pid)) {
        Some(r) => Err(format!("The new version is installed, but the host that runs is still {}.", r.build).into()),
        None => Ok(()),
    }
}

/// The rename is the last thing that can fail: until then Genie.exe is the one of before.
#[cfg(windows)]
fn place_launcher(roots: &Roots, build: &str, folder: Option<&Path>) -> Result<(), Stop> {
    let folder = folder.ok_or_else(|| known("the folder Genie is installed in was not named"))?;
    let new = roots.program(Track::Launcher, build).ok_or_else(|| known("not a track build"))?;
    let exe = folder.join(crate::layout::launcher_executable_name());
    let part = folder.join("Genie.exe.new");
    let put = std::fs::copy(new.path(), &part).and_then(|_| std::fs::OpenOptions::new().write(true).open(&part)?.sync_all()).and_then(|_| {
        let t = Instant::now();
        loop {
            match std::fs::rename(&part, &exe) {
                // One the person started just now has found the place taken, and is ending.
                Err(_) if t.elapsed() < LEAVE_WAIT => std::thread::sleep(Duration::from_millis(100)),
                done => return done,
            }
        }
    });
    if let Err(e) = put {
        let _ = std::fs::remove_file(&part);
        return Err(known(format!("{} could not be replaced: {e}. Nothing was changed.", exe.display())));
    }
    for why in crate::notices::refresh(new.folder(), folder) {
        eprintln!("genie: {why}");
    }
    Ok(())
}

/// The link is moved before the desktop entry is written, so a failure here says nothing of the link.
#[cfg(unix)]
fn place_launcher(roots: &Roots, build: &str, _folder: Option<&Path>) -> Result<(), Stop> {
    Ok(crate::desktop::write_entries(roots, build)?)
}

// --- the installer around it (Windows) --------------------------------------------------------------------------------

/// The installer this program runs for, and the folder they talk through: each asks with a file `want-<what>`, and is
/// answered with `have-<what>` or `no-<what>`.
#[derive(Debug, Clone)]
pub struct Hand {
    pub dir: PathBuf,
    pub installer: u32,
}

impl Hand {
    fn ask(&self, what: &str, bound: Duration) -> Result<(), String> {
        let at = |answer: &str| self.dir.join(format!("{answer}-{what}"));
        for old in ["have", "no"] {
            let _ = std::fs::remove_file(at(old));
        }
        std::fs::write(at("want"), b"").map_err(|e| format!("{} could not be written: {e}", at("want").display()))?;
        let t = Instant::now();
        loop {
            if at("have").is_file() {
                return Ok(());
            }
            if at("no").is_file() {
                return Err(match what {
                    "packages" => "This installer could not be unpacked. There may not be enough room on the disk.".to_string(),
                    _ => "The installer's own files could not be written.".to_string(),
                });
            }
            if !pid_alive(self.installer) {
                return Err("The installer was closed.".to_string());
            }
            if t.elapsed() >= bound {
                return Err("The installer did not answer.".to_string());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

/// One run of it.
#[derive(Clone)]
pub struct Run {
    pub roots: Roots,
    pub keys: Vec<VerifyingKey>,
    /// The manifests (and, on Linux, the packages beside them).
    pub from: PathBuf,
    /// Where Genie.exe is (Windows).
    pub folder: Option<PathBuf>,
    pub hand: Option<Hand>,
    /// The installer's folder is not whole: an earlier installer took its uninstaller and licences away.
    pub damaged: bool,
}

impl Run {
    pub fn look(&self) -> Found {
        look(&self.roots, &self.from, &self.keys, running_launcher(&self.roots).as_deref())
    }
    /// The installer's own files written anew.
    pub fn mend(&self) -> Result<(), String> {
        self.hand.as_ref().map_or(Ok(()), |h| h.ask("folder", FOLDER_WAIT))
    }
    pub fn update(&self, say: &mut dyn FnMut(Step)) -> Result<Updated, Failed> {
        say(Step::Unpack(0));
        if self.damaged {
            self.mend().map_err(Failed::NotChanged)?;
        }
        let packages = match &self.hand {
            Some(h) => {
                h.ask("packages", PACKAGES_WAIT).map_err(Failed::NotChanged)?;
                h.dir.join("files").join("packages")
            }
            None => self.from.clone(),
        };
        let updated = update(&self.roots, &packages, &self.keys, self.folder.as_deref(), say)?;
        // Genie is the new one by now: its uninstaller of before works on it too, so this is said and no failure.
        if let Err(why) = self.mend() {
            self.log(&why);
        }
        Ok(updated)
    }
    /// `<data root>/logs/installer.log`.
    pub fn log(&self, line: &str) {
        log(&self.roots, line);
    }
    /// The one line of a silent run's end, for whoever started the installer.
    pub fn said(&self, line: &str) {
        self.log(line);
        println!("{line}");
        if let Some(h) = &self.hand {
            let _ = std::fs::write(h.dir.join("said"), line);
        }
    }
}

fn log(roots: &Roots, line: &str) {
    let dir = roots.logs_dir();
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("installer.log")) {
        let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "{secs} over: {line}");
    }
}

/// What the person is told when a file is not the one Genie signed. `why` names the file, for the log.
fn not_as_signed(roots: &Roots, why: &str) -> String {
    log(roots, why);
    "The files of the new version are not the ones Genie signed. Download Genie again from its own page.".to_string()
}

/// The same for a build in its folder, of which a file may also just be gone.
fn not_whole(roots: &Roots, why: &str) -> String {
    if why.contains(" is missing") || why.contains(crate::folder::COMPLETE) {
        log(roots, why);
        return "Files of the new version were removed while it was being unpacked. Start this installer again.".to_string();
    }
    not_as_signed(roots, why)
}

fn older_words(have: &Version, brings: &Version) -> String {
    format!("The Genie on this computer ({}) is newer than the one in this installer ({}). Genie never goes back to an older version.", have.beside(brings), brings.beside(have))
}

/// What each screen says. `screen` is ask, work, done, same, failed or unfinished.
pub fn screen_of(found: &Found, running: bool) -> Value {
    match found {
        Found::Newer { from, to } => json!({"screen": "ask", "title": "Update Genie?", "from": from.beside(to), "to": to.beside(from),
            "lead": format!("Genie {} is on this computer. This installer brings {}.", from.beside(to), to.beside(from)),
            "note": if running { "Agents that are working are restarted, and then go on with their work." } else { "Genie is not running, so no agent has to be restarted." }}),
        Found::Same { have } => json!({"screen": "same", "title": "Genie is up to date", "lead": format!("Version {} is already installed on this computer.", have.name())}),
        Found::Older { have, brings } => json!({"screen": "failed", "title": "This installer is older", "lead": older_words(have, brings), "note": "Nothing was changed."}),
        Found::Refused(why) if why.contains("signature is not Genie's") => json!({"screen": "failed", "title": "This installer isn’t Genie’s",
            "lead": "It is not signed by Genie, so it was not installed. Download Genie again from its own page.", "note": "Nothing was changed."}),
        Found::Refused(why) => json!({"screen": "failed", "title": "Genie can’t be updated with this installer", "lead": why, "note": "Nothing was changed."}),
        Found::NotHere => Value::Null,
    }
}

/// Whether agents are to be restarted, as far as is known by now: also those of a Genie started since the question.
pub fn agents_now(roots: &Roots, before: bool, step: Step) -> bool {
    before || step == Step::Agents || host_runs(roots)
}

pub fn working(step: Step, running: bool) -> Value {
    let (at, percent) = match step {
        Step::Unpack(p) => (0, p.min(100) * 70 / 100),
        Step::Launcher => (1, 75),
        Step::Programs => (1, 82),
        Step::Agents => (2, 90),
    };
    let mut names = vec![["Check and unpack the new version", "Checking and unpacking the new version…", "Checked and unpacked the new version"], ["Update Genie", "Updating Genie…", "Updated Genie"]];
    if running {
        names.push(["Restart your agents", "Restarting your agents…", "Restarted your agents"]);
    }
    let steps: Vec<Value> = names.iter().enumerate().map(|(i, n)| {
        let (state, label) = if i < at { ("done", n[2]) } else if i == at { ("now", n[1]) } else { ("todo", n[0]) };
        json!({"state": state, "label": label})
    }).collect();
    json!({"screen": "work", "title": "Updating Genie…", "percent": percent, "steps": steps,
        "lead": if at == 2 { "Each agent stops at a safe point first. This can take a few minutes." } else { "You can go on working." }})
}

/// What is known of a Genie whose update did not finish, and where to look.
fn where_it_is(new: &[Track]) -> String {
    let names: Vec<&str> = new.iter().map(|t| match t {
        Track::Launcher => "launcher",
        Track::Client => "window",
        Track::Browser => "browser",
        Track::Host => "host",
    }).collect();
    let look = "Open Genie to see where it is.";
    match names.split_last() {
        None => look.to_string(),
        Some((one, [])) => format!("Genie's {one} is the new one already. {look}"),
        Some((last, others)) => format!("Genie's {} and {last} are the new ones already. {look}", others.join(", ")),
    }
}

/// What became of the agents, by the word of the host that runs now. `restarted`: what is taken of one that does not say it.
pub fn agents_note(roots: &Roots, restarted: bool) -> &'static str {
    let now = host::activity(roots).filter(|a| a["restored"].is_array());
    let state = |s: &str| now.as_ref().map_or(false, |a| a["restored"].as_array().map_or(false, |all| all.iter().any(|one| one["state"] == s)));
    let some = now.as_ref().map_or(restarted, |a| a["agents"].as_u64().unwrap_or(0) > 0 || state("back") || state("starting"));
    if state("not-started") {
        "Not every agent was started again. Open Genie to see which."
    } else if some {
        "Your agents were restarted and go on."
    } else {
        "No agent was running, so none was restarted."
    }
}

/// `agents`: what is said of them once Genie is updated.
pub fn ended(result: &Result<Updated, Failed>, to: &str, agents: &str) -> Value {
    match result {
        Ok(Updated::HostStopped) => json!({"screen": "done", "title": "Genie is updated", "to": to, "lead": HOST_STOPPED}),
        Ok(Updated::Done) => json!({"screen": "done", "title": "Genie is updated", "to": to, "lead": format!("Genie is now {to}."), "note": agents}),
        Err(Failed::NotChanged(why)) => json!({"screen": "failed", "title": "Genie was not updated", "lead": why, "note": "The Genie on this computer still works."}),
        Err(Failed::Unfinished { why, new }) => json!({"screen": "unfinished", "title": "The update did not finish", "lead": why, "note": where_it_is(new)}),
    }
}

/// `/S`: no window, no question. The exit code.
pub fn silent(run: &Run) -> u8 {
    match run.look() {
        Found::Newer { from, to } => {
            let to = to.beside(&from);
            let mut last = None;
            let result = run.update(&mut |s| {
                let kind = std::mem::discriminant(&s);
                if last.replace(kind) != Some(kind) {
                    run.log(&format!("{s:?}"));
                }
            });
            match result {
                Ok(updated) => {
                    let more = if updated == Updated::HostStopped { format!(" {HOST_STOPPED}") } else { String::new() };
                    run.said(&format!("Genie is updated to {to}.{more}"));
                    DONE
                }
                Err(Failed::NotChanged(why)) => {
                    run.said(&format!("Genie was not updated: {why}"));
                    REFUSED
                }
                Err(Failed::Unfinished { why, new }) => {
                    run.said(&format!("The update of Genie did not finish: {}. {}", why.trim_end_matches('.'), where_it_is(&new)));
                    REFUSED
                }
            }
        }
        Found::Same { have } => {
            let build = have.name();
            if let Some(why) = run.damaged.then(|| run.mend().err()).flatten() {
                run.said(&format!("Genie {build} is already installed, but its folder could not be repaired: {why}"));
                return REFUSED;
            }
            run.said(&format!("Genie {build} is already installed."));
            DONE
        }
        Found::Older { have, brings } => {
            run.said(&format!("{} Nothing was changed.", older_words(&have, &brings)));
            REFUSED
        }
        Found::Refused(why) => {
            run.said(&why);
            REFUSED
        }
        Found::NotHere => NOT_HERE,
    }
}
