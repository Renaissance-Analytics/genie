//! THE DOWNLOADED INSTALLER OVER A GENIE THAT IS HERE (Tynn #1532; src/over.rs): what it finds, that asking changes nothing, the
//! update of a Genie that does not run, and how it talks with the installer around it. The update of a running one is the
//! gate's `installer-over` rows (scripts/installer-over-running-row.mjs), with a published version before.
mod common;

use common::live::{browser_package, fake_client_package, fake_host_package, install_fakes, setup};
use common::*;
use genie_launcher::layout::{host_executable_name, launcher_executable_name, Roots, Track};
use genie_launcher::local::LocalListener;
use genie_launcher::over::{self, look, Failed, Found, Hand, Run, Step, Updated};
use genie_launcher::release::{Version, BESIDE_PACKAGES, IN_HOST};
use genie_launcher::state;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

const OLD: &str = "2026.11.25-1";
const NEW: &str = "2026.11.26-1";
/// On Windows the launcher's place is one for the whole user: the tests that take it, or need it free, go one after the other.
static PLACE: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn alone() -> std::sync::MutexGuard<'static, ()> {
    PLACE.lock().unwrap_or_else(|p| p.into_inner())
}
/// The launcher's place, once the launcher of the test before is gone: Windows gives a pipe back only when the ended process is cleared away.
fn free_place(r: &Roots) -> genie_launcher::control::Place {
    let until = std::time::Instant::now() + Duration::from_secs(20);
    loop {
        if let Some(place) = genie_launcher::control::take_place(r).unwrap() {
            return place;
        }
        assert!(std::time::Instant::now() < until, "a launcher still has the place after 20 s");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn launcher_package(build: &str) -> Package<'_> {
    Package::new("launcher", build, vec![(launcher_executable_name().to_string(), format!("the launcher {build}").into_bytes()), ("LICENSE".to_string(), b"new licence".to_vec())])
}

/// A build whose release is not known.
fn plain(build: &str) -> Version {
    Version { build: build.to_string(), release: None }
}

/// What an installer of `build` carries, signed with `key`.
fn carries(dir: &Path, key: &ed25519_dalek::SigningKey, build: &str) -> PathBuf {
    for p in [fake_client_package(build), browser_package(build), fake_host_package(build), launcher_package(build)] {
        write_package(dir, key, &p);
    }
    dir.to_path_buf()
}

/// Its manifests and signatures alone, as the Windows installer has them before it unpacks.
fn manifests_of(from: &Path, to: &Path) -> PathBuf {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.contains(".manifest.json") {
            std::fs::copy(e.path(), to.join(name)).unwrap();
        }
    }
    to.to_path_buf()
}

fn builds(r: &Roots) -> Vec<(String, Option<String>, String)> {
    let st = state::read(&r.state_file()).unwrap();
    st.tracks.iter().map(|(t, s)| (t.clone(), s.current.clone(), s.channel.clone())).collect()
}

fn text_of(r: &Roots) -> Vec<u8> {
    std::fs::read(r.state_file()).unwrap()
}

#[test]
fn it_finds_nothing_the_same_a_newer_or_an_older_genie_from_the_manifests_alone_and_writes_nothing() {
    let (base, r, key) = setup("over-look");
    let keys = [verifying(&key)];
    let new = manifests_of(&carries(&base.join("new"), &key, NEW), &base.join("new-manifests"));
    assert_eq!(look(&r, &new, &keys, None), Found::NotHere, "nothing installed: an ordinary install");
    install_fakes(&r, &key, &base);
    let before = text_of(&r);
    assert_eq!(look(&r, &new, &keys, Some(OLD)), Found::Newer { from: plain(OLD), to: plain(NEW) });
    let same = manifests_of(&carries(&base.join("same"), &key, OLD), &base.join("same-manifests"));
    assert_eq!(look(&r, &same, &keys, Some(OLD)), Found::Same { have: plain(OLD) });
    let old = manifests_of(&carries(&base.join("old"), &key, "2026.11.24-1"), &base.join("old-manifests"));
    assert_eq!(look(&r, &old, &keys, Some(OLD)), Found::Older { have: plain(OLD), brings: plain("2026.11.24-1") });
    assert_eq!(text_of(&r), before);
    assert!(!r.code.join("client").join(NEW).exists());
}

#[test]
fn one_part_that_is_newer_here_is_enough_to_refuse() {
    let (base, r, key) = setup("over-mixed");
    install_fakes(&r, &key, &base);
    state::change(&r, "test", |st| {
        st.point("browser", "2026.11.27-1", "stable");
        Ok(())
    })
    .unwrap();
    let new = carries(&base.join("new"), &key, NEW);
    assert_eq!(look(&r, &new, &[verifying(&key)], None), Found::Older { have: plain("2026.11.27-1"), brings: plain(NEW) });
    // The launcher that runs is one of the parts too, also where state.json does not name it.
    let (base, r, key) = setup("over-mixed-launcher");
    install_fakes(&r, &key, &base);
    let new = carries(&base.join("new"), &key, NEW);
    assert_eq!(look(&r, &new, &[verifying(&key)], Some("2026.11.27-1")), Found::Older { have: plain("2026.11.27-1"), brings: plain(NEW) });
}

#[test]
fn packages_genies_key_did_not_sign_are_refused_before_anything_is_said_of_their_version() {
    let (base, r, key) = setup("over-foreign");
    install_fakes(&r, &key, &base);
    let theirs = carries(&base.join("theirs"), &throwaway_key(), NEW);
    let Found::Refused(why) = look(&r, &theirs, &[verifying(&key)], None) else { panic!("refused") };
    assert!(why.contains("signature is not Genie's"), "{why}");
    let v = over::screen_of(&Found::Refused(why), true);
    assert_eq!(v["screen"], "failed");
    assert!(v["lead"].as_str().unwrap().contains("not signed by Genie"), "{v}");
    assert!(!v.to_string().contains("signature"), "the reason in our own words is for the log: {v}");
}

#[test]
fn a_genie_that_does_not_run_gets_every_part_at_once_and_keeps_its_channel_and_nothing_is_started() {
    let _alone = alone();
    let (base, r, key) = setup("over-rest");
    let keys = [verifying(&key)];
    install_fakes(&r, &key, &base);
    state::change(&r, "test", |st| {
        for t in st.tracks.values_mut() {
            t.channel = "dev".into();
        }
        Ok(())
    })
    .unwrap();
    let from = carries(&base.join("new"), &key, NEW);
    let folder = base.join("programs");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join(launcher_executable_name()), b"the launcher of before").unwrap();
    let mut steps = Vec::new();
    // Linux writes the person's link and desktop entry: tests/desktop.rs has those, in a home of their own.
    if cfg!(windows) {
        over::update(&r, &from, &keys, Some(&folder), &mut |s| steps.push(s)).unwrap();
        assert_eq!(std::fs::read_to_string(folder.join("Genie.exe")).unwrap(), format!("the launcher {NEW}"));
        assert_eq!(std::fs::read_to_string(folder.join("LICENSE")).unwrap(), "new licence");
        assert!(!folder.join("Genie.exe.new").exists());
        for (track, build, channel) in builds(&r) {
            assert_eq!((build.as_deref(), channel.as_str()), (Some(NEW), if track == "launcher" { "stable" } else { "dev" }), "{track}");
        }
        assert_eq!(steps.first(), Some(&Step::Unpack(0)));
        assert!(steps.contains(&Step::Unpack(100)) && !steps.contains(&Step::Agents), "{steps:?}");
        assert!(!r.runtime_dir().join("launcher.json").exists() && !r.runtime_dir().join("host.json").exists(), "nothing was started");
    }
}

#[test]
fn a_package_that_is_not_what_its_manifest_names_changes_nothing_that_is_installed() {
    let _alone = alone();
    let (base, r, key) = setup("over-damaged");
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    let host = fake_host_package(NEW);
    let mut files = host.files.clone();
    files[0].1 = b"another program".to_vec();
    write_package_with(&from, &key, &host, &manifest_bytes(&host), &files);
    let folder = base.join("programs");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join(launcher_executable_name()), b"the launcher of before").unwrap();
    let before = text_of(&r);
    let why = over::update(&r, &from, &[verifying(&key)], Some(&folder), &mut |_| {}).unwrap_err();
    assert_eq!(why, Failed::NotChanged("The files of the new version are not the ones Genie signed. Download Genie again from its own page.".into()));
    let log = std::fs::read_to_string(r.logs_dir().join("installer.log")).unwrap();
    assert!(log.contains("do not match its signed manifest") && log.contains(host_executable_name()), "the log says which file: {log}");
    assert_eq!(text_of(&r), before);
    assert_eq!(std::fs::read(folder.join(launcher_executable_name())).unwrap(), b"the launcher of before");
}

fn run_with(base: &Path, r: &Roots, key: &ed25519_dalek::SigningKey, from: PathBuf, installer: u32) -> Run {
    let dir = base.join("hand");
    std::fs::create_dir_all(&dir).unwrap();
    Run { roots: r.clone(), keys: vec![verifying(key)], from, folder: Some(base.join("programs")), hand: Some(Hand { dir, installer }), damaged: true }
}

#[test]
fn the_installer_is_asked_for_its_files_and_one_that_was_closed_ends_it() {
    let (base, r, key) = setup("over-hand");
    install_fakes(&r, &key, &base);
    let same = carries(&base.join("same"), &key, OLD);
    // An installer that answers.
    let run = run_with(&base, &r, &key, same, std::process::id());
    let dir = base.join("hand");
    let answers = std::thread::spawn(move || {
        while !dir.join("want-folder").exists() {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        std::fs::write(dir.join("have-folder"), b"").unwrap();
    });
    assert_eq!(over::silent(&run), over::DONE, "the same version: its folder is mended and that is all");
    answers.join().unwrap();
    assert!(std::fs::read_to_string(base.join("hand").join("said")).unwrap().contains("already installed"));
    // One that has gone.
    let mut child = genie().arg("version").spawn().unwrap();
    child.wait().unwrap();
    let gone = Run { hand: Some(Hand { dir: base.join("hand"), installer: child.id() }), ..run };
    let before = text_of(&r);
    assert_eq!(over::silent(&gone), over::REFUSED);
    assert_eq!(text_of(&r), before);
}

#[test]
fn an_older_installer_run_silently_says_why_and_does_not_end_with_0() {
    let (base, r, key) = setup("over-older");
    install_fakes(&r, &key, &base);
    let old = carries(&base.join("old"), &key, "2026.11.24-1");
    let run = run_with(&base, &r, &key, old, std::process::id());
    assert_eq!(over::silent(&run), over::REFUSED);
    let said = std::fs::read_to_string(base.join("hand").join("said")).unwrap();
    assert!(said.contains("newer") && said.contains(OLD) && said.contains("Nothing was changed"), "{said}");
    assert!(std::fs::read_to_string(r.logs_dir().join("installer.log")).unwrap().contains(&said));
}

#[test]
fn the_question_names_both_versions_and_says_that_agents_are_restarted_only_where_a_host_runs() {
    let newer = Found::Newer { from: plain(OLD), to: plain(NEW) };
    let v = over::screen_of(&newer, true);
    assert_eq!((v["screen"].as_str(), v["from"].as_str(), v["to"].as_str()), (Some("ask"), Some(OLD), Some(NEW)));
    assert!(v["note"].as_str().unwrap().contains("restarted"), "{v}");
    assert!(over::screen_of(&newer, false)["note"].as_str().unwrap().contains("no agent has to be restarted"));
    assert_eq!(over::working(Step::Unpack(50), true)["steps"].as_array().unwrap().len(), 3);
    assert_eq!(over::working(Step::Programs, false)["steps"].as_array().unwrap().len(), 2);
    assert_eq!(over::ended(&Err(Failed::NotChanged("it stopped".into())), NEW, "")["lead"], "it stopped");
}

#[test]
fn it_says_that_genie_was_not_updated_and_still_works_only_where_that_is_known() {
    let v = over::ended(&Err(Failed::NotChanged("It stopped.".into())), NEW, "");
    assert_eq!((v["screen"].as_str(), v["title"].as_str(), v["note"].as_str()), (Some("failed"), Some("Genie was not updated"), Some("The Genie on this computer still works.")));
    let v = over::ended(&Err(Failed::Unfinished { why: "It stopped.".into(), new: vec![] }), NEW, "");
    assert_eq!((v["screen"].as_str(), v["title"].as_str()), (Some("unfinished"), Some("The update did not finish")));
    assert_eq!((v["lead"].as_str(), v["note"].as_str()), (Some("It stopped."), Some("Open Genie to see where it is.")));
    let v = over::ended(&Err(Failed::Unfinished { why: "It stopped.".into(), new: vec![Track::Launcher, Track::Client, Track::Browser] }), NEW, "");
    assert_eq!(v["note"], "Genie's launcher, window and browser are the new ones already. Open Genie to see where it is.");
    let v = over::ended(&Err(Failed::Unfinished { why: "It stopped.".into(), new: vec![Track::Client] }), NEW, "");
    assert_eq!(v["note"], "Genie's window is the new one already. Open Genie to see where it is.");
}

/// A launcher that runs, as far as the installer sees one: what it answers to a method is the test's (`None` closes the link).
/// It has the process number of a program that does nothing.
struct StandIn(std::process::Child);
impl Drop for StandIn {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn stand_in(r: &Roots, name: &str, mut answers: impl FnMut(&str, &Value) -> Option<Value> + Send + 'static) -> StandIn {
    let mut idle = std::process::Command::new(if cfg!(windows) { "ping" } else { "sleep" });
    if cfg!(windows) { idle.args(["-n", "600", "127.0.0.1"]) } else { idle.arg("600") };
    let child = idle.stdout(std::process::Stdio::null()).spawn().unwrap();
    let runtime = r.runtime_dir();
    std::fs::create_dir_all(&runtime).unwrap();
    let endpoint = if cfg!(windows) { format!(r"\\.\pipe\genie-launcher-{name}-{}", std::process::id()) } else { runtime.join("launcher.sock").display().to_string() };
    let listener = LocalListener::bind(&endpoint).unwrap();
    std::fs::write(runtime.join("launcher.token"), "t").unwrap();
    std::fs::write(runtime.join("launcher.json"), json!({"pid": child.id(), "endpoint": endpoint}).to_string()).unwrap();
    std::thread::spawn(move || loop {
        let Ok(stream) = listener.accept() else { continue };
        let mut out = stream.try_clone().unwrap();
        let mut lines = BufReader::new(stream).lines().map_while(Result::ok);
        if lines.next().is_none() || writeln!(out, "{}", json!({"kind": "welcome"})).is_err() {
            continue;
        }
        let Some(call) = lines.next().and_then(|l| serde_json::from_str::<Value>(&l).ok()) else { continue };
        if let Some(value) = answers(call["method"].as_str().unwrap_or(""), &call["args"]) {
            let _ = writeln!(out, "{}", json!({"kind": "result", "id": 1, "ok": true, "value": value}));
        }
    });
    StandIn(child)
}

/// What the update ends with when the launcher that runs is `running`, and `then` is what it says and does once it was asked
/// for the rest (`None`: it closes the link).
fn asked_of(name: &str, running: &'static str, then: impl Fn(&Roots) -> Option<Value> + Send + 'static) -> Failed {
    with_launcher(name, running, then, |base, r, from, key| over::update(r, from, &[verifying(key)], Some(&base.join("programs")), &mut |_| {}).unwrap_err())
}

fn with_launcher<T>(name: &str, running: &'static str, then: impl Fn(&Roots) -> Option<Value> + Send + 'static, test: impl FnOnce(&Path, &Roots, &Path, &ed25519_dalek::SigningKey) -> T) -> T {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    let (roots, mut build, mut now) = (r.clone(), running, json!({"tracks": [], "hostUpdate": null, "atWork": false}));
    let _launcher = stand_in(&r, name, move |method, args| match method {
        "launcher.status" => Some(json!({"build": build})),
        "launcher.updates" => Some(now.clone()),
        "launcher.apply" if args[0]["track"] == "launcher" => {
            build = NEW;
            Some(json!({}))
        }
        "launcher.apply" => {
            now = then(&roots)?;
            Some(json!({"asked": ["client", "browser", "host"]}))
        }
        _ => None,
    });
    test(&base, &r, &from, &key)
}

#[test]
fn a_silent_run_says_that_the_update_did_not_finish_and_does_not_end_with_0() {
    with_launcher("over-kind-silent", NEW, |_| Some(host_went_back(true)), |base, r, from, key| {
        let run = Run { hand: None, damaged: false, ..run_with(base, r, key, from.to_path_buf(), std::process::id()) };
        assert_eq!(over::silent(&run), over::REFUSED);
        let log = std::fs::read_to_string(r.logs_dir().join("installer.log")).unwrap();
        assert!(log.contains(&format!("The update of Genie did not finish: {WENT_BACK} Open Genie to see where it is.")) && !log.contains("was not updated"), "{log}");
    });
}

const WENT_BACK: &str = "The new host did not start, so the one of before runs again.";
fn host_went_back(at_work: bool) -> Value {
    json!({"tracks": [], "hostUpdate": {"phase": "rolled-back", "said": WENT_BACK}, "atWork": at_work})
}

#[test]
fn a_launcher_that_goes_away_after_it_was_asked_leaves_it_open_how_far_it_went() {
    let Failed::Unfinished { new, .. } = asked_of("over-kind-away", NEW, |_| None) else { panic!("it is not known that nothing changed") };
    assert!(new.is_empty(), "{new:?}");
}

#[test]
fn a_host_that_went_back_after_other_parts_were_changed_is_no_genie_that_was_not_updated() {
    let ended = asked_of("over-kind-parts", OLD, |r| {
        state::change(r, "test", |st| {
            st.point("client", NEW, "stable");
            Ok(())
        })
        .unwrap();
        Some(host_went_back(false))
    });
    assert_eq!(ended, Failed::Unfinished { why: WENT_BACK.into(), new: vec![Track::Launcher, Track::Client] });
}

#[test]
fn a_host_that_went_back_with_nothing_else_changed_is_the_genie_of_before() {
    assert_eq!(asked_of("over-kind-none", NEW, |_| Some(host_went_back(false))), Failed::NotChanged(WENT_BACK.into()));
}

/// A Genie that was not running and is started by the person when `moment` says so: what the installer asks of it, and how the
/// update ended. `starting` is what a launcher does before it answers, which is `after` that.
fn started_meanwhile(name: &str, moment: impl Fn(Step) -> bool, starting: impl Fn(&Roots), after: Duration) -> (Result<Updated, Failed>, Vec<String>) {
    started_with(name, moment, starting, after, true)
}

/// `host`: its new host comes up.
fn started_with(name: &str, moment: impl Fn(Step) -> bool, starting: impl Fn(&Roots), after: Duration, host: bool) -> (Result<Updated, Failed>, Vec<String>) {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    let folder = base.join("programs");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join(launcher_executable_name()), b"the launcher of before").unwrap();
    let asked = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let mut launcher = None;
    let public = verifying(&key);
    let result = over::update(&r, &from, &[public], Some(&folder), &mut |step| {
        if launcher.is_some() || !moment(step) {
            return;
        }
        starting(&r);
        let (roots, asked, mut build, named) = (r.clone(), asked.clone(), OLD, name.to_string());
        let answers = move |method: &str, args: &Value| match method {
            "launcher.status" => Some(json!({"build": build})),
            "launcher.updates" => Some(json!({"tracks": [], "hostUpdate": null, "atWork": false})),
            "launcher.apply" if args[0]["track"] == "launcher" => {
                // As the launcher does with its own new build too.
                let whole = genie_launcher::folder::verify_build(&roots, Track::Launcher, NEW, &[public], genie_launcher::folder::HashScope::All).is_ok();
                asked.lock().unwrap().push(if whole { "the launcher" } else { "a launcher that is not whole" }.to_string());
                build = NEW;
                Some(json!({}))
            }
            "launcher.apply" => {
                // As the launcher does: a build that is not whole is not taken up.
                let whole: Vec<&str> = [("client", Track::Client), ("browser", Track::Browser), ("host", Track::Host)].into_iter()
                    .filter(|(_, t)| genie_launcher::folder::verify_build(&roots, *t, NEW, &[public], genie_launcher::folder::HashScope::All).is_ok()).map(|(n, _)| n).collect();
                asked.lock().unwrap().push(whole.join(" "));
                state::change(&roots, "test", |st| {
                    for t in &whole {
                        st.point(t, NEW, "stable");
                    }
                    Ok(())
                })
                .unwrap();
                if host {
                    host_that_is(&roots, &named, NEW);
                }
                Some(json!({"asked": whole}))
            }
            _ => None,
        };
        let (r, name) = (r.clone(), name.to_string());
        let start = std::thread::spawn(move || {
            std::thread::sleep(after);
            stand_in(&r, &name, answers)
        });
        launcher = Some(if after.is_zero() { Ok(start.join().unwrap()) } else { Err(start) });
    });
    let _launcher = launcher.expect("CONTROL: the moment came").unwrap_or_else(|start| start.join().unwrap());
    assert_eq!(std::fs::read(folder.join(launcher_executable_name())).unwrap(), b"the launcher of before", "a program that runs is its launcher's to change");
    let asked = asked.lock().unwrap().clone();
    (result, asked)
}

#[test]
fn a_genie_started_once_all_is_unpacked_does_the_update_itself() {
    let (result, asked) = started_meanwhile("over-meanwhile", |s| s == Step::Unpack(100), |_| {}, Duration::ZERO);
    assert_eq!(asked, ["the launcher", "client browser host"]);
    assert_eq!(result, Ok(Updated::Done));
}

/// A Genie started since the question starts its host too: one that does not come up is said, also when none was ever seen.
#[test]
fn genie_is_not_updated_when_the_host_of_a_genie_started_meanwhile_does_not_come_up() {
    let (result, _) = started_with("over-meanwhile-no-host", |s| s == Step::Unpack(100), |_| {}, Duration::ZERO, false);
    let Err(Failed::Unfinished { why, .. }) = result else { panic!("{result:?}") };
    assert_eq!(why, "The new version is installed, but Genie's host did not start.");
}

/// A launcher that finds the place taken ends, and does nothing before that: the installer that has it may be unpacking.
#[test]
fn a_genie_that_finds_its_place_taken_clears_nothing_away() {
    let _alone = alone();
    let (_base, r, key) = setup("over-place-sweep");
    let half = r.track_dir(Track::Client).join(format!("{NEW}{}", genie_launcher::folder::PARTIAL_SUFFIX));
    std::fs::create_dir_all(&half).unwrap();
    let place = free_place(&r);
    let out = genie_in(&r, &key).arg("serve").output().unwrap();
    assert!(!out.status.success() && String::from_utf8_lossy(&out.stderr).contains("already running"), "{out:?}");
    assert!(half.is_dir(), "it was cleared away");
    drop(place);
    let _launcher = common::live::start(&r, &key);
    common::live::wait_for("CONTROL: a launcher that has the place clears it away", 20, || !half.exists());
}

/// A launcher whose host is still starting changes itself only once that host is there: longer than the installer waits for one
/// that does nothing. `moves`: the host's start goes on meanwhile. Otherwise what it said last stays as it is.
fn a_launcher_whose_host_starts(name: &'static str, moves: bool) -> Result<Updated, Failed> {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    let says = |r: &Roots, step: u64| std::fs::write(r.runtime_dir().join(genie_launcher::host::START_PROGRESS_FILE), json!({"pid": 4242, "step": format!("step {step}")}).to_string()).unwrap();
    says(&r, 0);
    let (roots, mut asked) = (r.clone(), None::<std::time::Instant>);
    let _launcher = stand_in(&r, name, move |method, args| match method {
        "launcher.status" => Some(json!({"build": if moves && asked.map_or(false, |t| t.elapsed() > Duration::from_secs(100)) { NEW } else { OLD }})),
        "launcher.updates" => Some(json!({"tracks": [], "hostUpdate": null, "atWork": false})),
        "launcher.apply" if args[0]["track"] == "launcher" => {
            asked = Some(std::time::Instant::now());
            if moves {
                let r = roots.clone();
                std::thread::spawn(move || {
                    for step in 1..=4 {
                        std::thread::sleep(Duration::from_secs(20));
                        says(&r, step);
                    }
                });
            }
            Some(json!({"handingOver": true}))
        }
        "launcher.apply" => {
            state::change(&roots, "test", |st| {
                for t in ["client", "browser", "host"] {
                    st.point(t, NEW, "stable");
                }
                Ok(())
            })
            .unwrap();
            host_that_is(&roots, name, NEW);
            Some(json!({"asked": ["client", "browser", "host"]}))
        }
        _ => None,
    });
    over::update(&r, &from, &[verifying(&key)], Some(&base.join("programs")), &mut |_| {})
}

#[test]
fn a_launcher_whose_host_is_still_starting_is_waited_for_and_the_update_goes_on() {
    assert_eq!(a_launcher_whose_host_starts("over-slow-host", true), Ok(Updated::Done));
}

#[test]
fn a_launcher_that_does_not_change_while_nothing_moves_is_given_up() {
    let Err(Failed::Unfinished { why, new }) = a_launcher_whose_host_starts("over-still-host", false) else { panic!("it ended well") };
    assert_eq!((why, new), (format!("Genie's launcher did not change to {NEW} in time."), vec![]));
}

/// A launcher takes its place before it answers: in between nothing is changed under it.
#[test]
fn a_genie_that_is_still_starting_is_waited_for() {
    let _alone = alone();
    let (result, asked) = started_meanwhile("over-meanwhile-starting", |s| s == Step::Unpack(100), |r| {
        let place = free_place(r);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(4));
            drop(place);
        });
    }, Duration::from_secs(2));
    assert_eq!(asked, ["the launcher", "client browser host"]);
    assert_eq!(result, Ok(Updated::Done));
}

/// While the installer has the place no launcher starts, and one starts again afterwards.
#[test]
fn no_launcher_starts_while_its_place_is_taken() {
    let _alone = alone();
    let (_base, r, key) = setup("over-place");
    let place = free_place(&r);
    assert!(genie_launcher::control::take_place(&r).unwrap().is_none());
    let out = genie_in(&r, &key).arg("serve").output().unwrap();
    assert!(!out.status.success() && String::from_utf8_lossy(&out.stderr).contains("already running"), "{out:?}");
    drop(place);
    let _launcher = common::live::start(&r, &key);
    assert!(genie_launcher::control::take_place(&r).unwrap().is_none(), "a launcher that runs has it");
}

/// A host that runs, as far as the installer sees one: its record, with the process number of this test, the build it says it is,
/// and what it says that it runs, from `activity.json` beside the record.
fn host_that_is(r: &Roots, name: &str, build: &'static str) {
    let runtime = r.runtime_dir();
    std::fs::create_dir_all(&runtime).unwrap();
    let short = if build == NEW { "n" } else { "o" };
    let endpoint = if cfg!(windows) { format!(r"\\.\pipe\genie-host-{name}-{short}-{}", std::process::id()) } else { runtime.join(format!("{short}.sock")).display().to_string() };
    let listener = LocalListener::bind(&endpoint).unwrap();
    std::fs::write(runtime.join("host.token"), "t").unwrap();
    let activity = runtime.join("activity.json");
    std::thread::spawn(move || loop {
        let Ok(stream) = listener.accept() else { continue };
        let (mut out, activity) = (stream.try_clone().unwrap(), activity.clone());
        std::thread::spawn(move || {
            for (at, line) in BufReader::new(stream).lines().map_while(Result::ok).enumerate() {
                let says = if at == 0 {
                    json!({"kind": "welcome", "protocol": genie_launcher::ENGINE_PROTOCOL, "build": build})
                } else {
                    let id = serde_json::from_str::<Value>(&line).unwrap_or(Value::Null)["id"].clone();
                    match std::fs::read_to_string(&activity) {
                        Ok(text) => json!({"kind": "result", "id": id, "ok": true, "value": serde_json::from_str::<Value>(&text).unwrap()}),
                        Err(_) => json!({"kind": "result", "id": id, "ok": false, "reason": "not said"}),
                    }
                };
                let _ = writeln!(out, "{says}");
            }
        });
    });
    std::fs::write(runtime.join("host.json"), json!({"pid": std::process::id(), "build": build, "endpoint": endpoint, "protocol": genie_launcher::ENGINE_PROTOCOL, "startedAt": 1}).to_string()).unwrap();
}

/// The end of an update whose launcher says that all is done, and names every new part in state.json: a host of before ran, the
/// launcher that answers from then on is `launcher`, and `then` is what becomes of the host.
fn all_named_new(name: &'static str, launcher: &'static str, then: impl Fn(&Roots) + Send + 'static) -> (Result<Updated, Failed>, Roots) {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    host_that_is(&r, name, OLD);
    let (roots, mut build) = (r.clone(), NEW);
    let _launcher = stand_in(&r, name, move |method, _| match method {
        "launcher.status" => Some(json!({"build": build})),
        "launcher.updates" => Some(json!({"tracks": [], "hostUpdate": null, "atWork": false})),
        "launcher.apply" => {
            state::change(&roots, "test", |st| {
                for t in ["client", "browser", "host"] {
                    st.point(t, NEW, "stable");
                }
                Ok(())
            })
            .unwrap();
            build = launcher;
            then(&roots);
            Some(json!({"asked": ["client", "browser", "host"]}))
        }
        _ => None,
    });
    (over::update(&r, &from, &[verifying(&key)], Some(&base.join("programs")), &mut |_| {}), r)
}

fn why_not_finished(result: Result<Updated, Failed>) -> String {
    match result {
        Err(Failed::Unfinished { why, new }) => {
            assert_eq!(new, [Track::Client, Track::Browser], "the parts that are the new ones");
            why
        }
        other => panic!("{other:?}"),
    }
}

/// What runs is asked, and not read from state.json, which names the new build first.
#[test]
fn genie_is_not_updated_while_the_host_of_before_is_the_one_that_runs() {
    assert_eq!(why_not_finished(all_named_new("over-runs-old", NEW, |_| {}).0), format!("The new version is installed, but the host that runs is still {OLD}."));
}

#[test]
fn genie_is_not_updated_when_its_host_does_not_come_back() {
    let ended = all_named_new("over-runs-none", NEW, |r| std::fs::remove_file(r.runtime_dir().join("host.json")).unwrap()).0;
    assert_eq!(why_not_finished(ended), "The new version is installed, but Genie's host did not start.");
}

/// What genie-host writes as its last word (src/main/genie-host.ts `shutdown`): told to stop, and for an update.
const TOLD_TO_STOP: &str = "a window asked";
const FOR_AN_UPDATE: &str = "an update is installing";

#[test]
fn the_host_ends_with_the_words_that_are_looked_for() {
    let host = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/main/genie-host.ts")).unwrap();
    for (from, why) in [("onShutdown: () => void", TOLD_TO_STOP), ("exit: () =>", FOR_AN_UPDATE)] {
        assert!(host.contains(&format!("{from} shutdown('{why}')")), "{why}");
    }
}

/// How a host ends on its own word, `at` milliseconds since 1970; `boot` once a later host has read it as it starts.
fn host_ended(r: &Roots, reason: &str, at: u128, boot: Value) {
    std::fs::remove_file(r.runtime_dir().join("host.json")).unwrap();
    std::fs::write(r.runtime_dir().join(genie_launcher::host::CLEAN_EXIT_FILE), json!({"at": at as u64, "reason": reason, "pid": 1, "boot": boot}).to_string()).unwrap();
}
fn now_ms() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis()
}

#[test]
fn a_host_the_person_stopped_during_the_update_is_not_one_that_failed() {
    let ended = all_named_new("over-runs-stopped", NEW, |r| host_ended(r, TOLD_TO_STOP, now_ms(), Value::Null)).0;
    assert_eq!(ended, Ok(Updated::HostStopped));
    let v = over::ended(&ended, NEW, NONE_RAN);
    assert_eq!((v["screen"].as_str(), v["title"].as_str()), (Some("done"), Some("Genie is updated")));
    assert_eq!((v["lead"].as_str(), v["note"].as_str()), (Some("Genie's host is not running. Open Genie to start it."), None), "all of it is installed");
}

#[test]
fn a_silent_run_whose_host_the_person_stopped_ends_well_and_says_it() {
    let then = |r: &Roots| {
        state::change(r, "test", |st| {
            for t in ["client", "browser", "host"] {
                st.point(t, NEW, "stable");
            }
            Ok(())
        })
        .unwrap();
        host_ended(r, TOLD_TO_STOP, now_ms(), Value::Null);
        Some(json!({"tracks": [], "hostUpdate": null, "atWork": false}))
    };
    with_launcher("over-silent-stopped", NEW, then, |base, r, from, key| {
        host_that_is(r, "over-silent-stopped", OLD);
        let run = Run { hand: None, damaged: false, ..run_with(base, r, key, from.to_path_buf(), std::process::id()) };
        assert_eq!(over::silent(&run), over::DONE);
        let log = std::fs::read_to_string(r.logs_dir().join("installer.log")).unwrap();
        assert!(log.contains(&format!("Genie is updated to {NEW}. Genie's host is not running. Open Genie to start it.")), "{log}");
    });
}

/// The host of before ends the same way for the update itself: a new one that never came up after it has failed.
#[test]
fn a_new_host_that_did_not_start_after_the_updates_own_drain_has_failed() {
    let ended = all_named_new("over-runs-drained", NEW, |r| host_ended(r, FOR_AN_UPDATE, now_ms(), Value::Null)).0;
    assert_eq!(why_not_finished(ended), "The new version is installed, but Genie's host did not start.");
}

/// What an earlier run left, and what a host that is starting keeps until it serves, say nothing of the host of now.
#[test]
fn a_host_that_failed_is_not_taken_for_one_the_person_stopped() {
    let earlier = std::thread::spawn(|| all_named_new("over-runs-stopped-before", NEW, |r| host_ended(r, TOLD_TO_STOP, now_ms() - 3_600_000, Value::Null)).0);
    let starting = all_named_new("over-runs-stopped-boot", NEW, |r| host_ended(r, TOLD_TO_STOP, now_ms(), json!({"pid": 2, "build": NEW}))).0;
    for ended in [starting, earlier.join().unwrap()] {
        assert_eq!(why_not_finished(ended), "The new version is installed, but Genie's host did not start.");
    }
}

#[test]
fn genie_is_not_updated_while_the_launcher_of_before_is_the_one_that_answers() {
    let ended = all_named_new("over-runs-launcher", OLD, |r| host_that_is(r, "over-runs-launcher", NEW)).0;
    assert_eq!(why_not_finished(ended), format!("The new version is installed, but the launcher that runs is still {OLD}."));
}

#[test]
fn a_host_that_is_still_coming_up_is_waited_for() {
    let (ended, r) = all_named_new("over-runs-soon", NEW, |r| {
        std::fs::remove_file(r.runtime_dir().join("host.json")).unwrap();
        let r = r.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(4));
            host_that_is(&r, "over-runs-soon", NEW);
        });
    });
    assert_eq!(ended, Ok(Updated::Done));
    assert_eq!(genie_launcher::host::read_record(&r).map(|h| h.build).as_deref(), Some(NEW), "it is not said before the new host runs");
}

/// A file that went away while it was unpacked is not one that somebody else signed.
#[test]
fn a_file_that_was_only_cleared_away_is_not_called_unsigned() {
    let _alone = alone();
    let (base, r, key) = setup("over-cleared");
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    let before = text_of(&r);
    let mut cleared = 0;
    let result = over::update(&r, &from, &[verifying(&key)], Some(&base.join("programs")), &mut |s| {
        // It says 100 before the last file is in its place as well.
        if s == Step::Unpack(100) && std::fs::remove_file(r.build_dir(Track::Host, NEW).unwrap().join(host_executable_name())).is_ok() {
            cleared += 1;
        }
    });
    assert!(cleared > 0, "CONTROL: it was cleared away");
    assert_eq!(result, Err(Failed::NotChanged("Files of the new version were removed while it was being unpacked. Start this installer again.".into())));
    assert_eq!(text_of(&r), before);
}

/// A Genie that was started and shut down again while it unpacks: what it cleared away is unpacked again, and Genie is updated.
#[cfg(windows)]
#[test]
fn what_a_genie_that_has_gone_again_cleared_away_is_unpacked_again() {
    let _alone = alone();
    let (base, r, key) = setup("over-cleared-once");
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    std::fs::create_dir_all(base.join("programs")).unwrap();
    let mut cleared = Vec::new();
    let result = over::update(&r, &from, &[verifying(&key)], Some(&base.join("programs")), &mut |s| {
        if cleared.is_empty() && matches!(s, Step::Unpack(p) if p > 0) {
            cleared = genie_launcher::folder::sweep(&r);
        }
    });
    assert!(!cleared.is_empty(), "CONTROL: it cleared something");
    assert_eq!(result, Ok(Updated::Done));
    assert!(builds(&r).iter().all(|(_, build, _)| build.as_deref() == Some(NEW)), "{:?}", builds(&r));
}

/// A Genie of before clears what is not whole before it asks for the place: also while the installer has it.
#[cfg(windows)]
#[test]
fn what_is_cleared_away_while_the_place_is_held_is_unpacked_once_more() {
    let _alone = alone();
    let (base, r, key) = setup("over-cleared-held");
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    std::fs::create_dir_all(base.join("programs")).unwrap();
    let (mut first, mut held) = (Vec::new(), Vec::new());
    let result = over::update(&r, &from, &[verifying(&key)], Some(&base.join("programs")), &mut |s| {
        if !matches!(s, Step::Unpack(p) if p > 0) {
            return;
        }
        if first.is_empty() {
            first = genie_launcher::folder::sweep(&r);
        } else if held.is_empty() && genie_launcher::control::take_place(&r).unwrap().is_none() {
            held = genie_launcher::folder::sweep(&r);
        }
    });
    assert!(!held.is_empty(), "CONTROL: it cleared something while the place was held");
    assert_eq!(result, Ok(Updated::Done));
    assert!(builds(&r).iter().all(|(_, build, _)| build.as_deref() == Some(NEW)), "{:?}", builds(&r));
}

/// Nothing may run once it was changed at rest: a host that does is one of before.
#[cfg(windows)]
#[test]
fn a_host_that_runs_after_genie_was_changed_at_rest_is_told_of() {
    let _alone = alone();
    let (base, r, key) = setup("over-rest-host");
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    std::fs::create_dir_all(base.join("programs")).unwrap();
    let result = over::update(&r, &from, &[verifying(&key)], Some(&base.join("programs")), &mut |s| {
        if s == Step::Programs {
            host_that_is(&r, "over-rest-host", OLD);
        }
    });
    let Err(Failed::Unfinished { why, .. }) = result else { panic!("{result:?}") };
    assert_eq!(why, format!("The new version is installed, but the host that runs is still {OLD}."));
}

/// Windows changes no program that runs: one that was started just then, and ends as the place is taken, is waited for.
#[cfg(windows)]
#[test]
fn a_program_that_is_just_ending_is_waited_for() {
    let _alone = alone();
    let (base, r, key) = setup("over-ending");
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    let folder = base.join("programs");
    std::fs::create_dir_all(&folder).unwrap();
    let exe = folder.join("Genie.exe");
    std::fs::copy("C:/Windows/System32/ping.exe", &exe).unwrap();
    let mut ending = None;
    let result = over::update(&r, &from, &[verifying(&key)], Some(&folder), &mut |s| {
        if s == Step::Programs {
            ending = Some(std::process::Command::new(&exe).args(["-n", "4", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap());
        }
    });
    ending.expect("CONTROL: it was started").wait().unwrap();
    assert_eq!(result, Ok(Updated::Done));
    assert_eq!(std::fs::read_to_string(&exe).unwrap(), format!("the launcher {NEW}"));
}

/// The other way round. Linux writes the person's link here too (tests/desktop.rs).
#[cfg(windows)]
#[test]
fn a_genie_shut_down_while_it_unpacks_is_changed_at_rest() {
    let _alone = alone();
    let (base, r, key) = setup("over-shut-meanwhile");
    install_fakes(&r, &key, &base);
    let from = carries(&base.join("new"), &key, NEW);
    std::fs::create_dir_all(base.join("programs")).unwrap();
    let mut launcher = Some(stand_in(&r, "over-shut-meanwhile", |method, _| (method == "launcher.status").then(|| json!({"build": OLD}))));
    let result = over::update(&r, &from, &[verifying(&key)], Some(&base.join("programs")), &mut |s| {
        if s == Step::Unpack(100) {
            launcher.take();
        }
    });
    assert_eq!(result, Ok(Updated::Done));
    assert!(builds(&r).iter().all(|(_, build, _)| build.as_deref() == Some(NEW)), "{:?}", builds(&r));
}

/// A Genie that runs as the installer unpacks, does `last` once all of it is unpacked, and is shut down.
fn shut_down_after(name: &str, last: impl Fn(&Roots, &Path)) -> (Result<Updated, Failed>, Roots, ed25519_dalek::VerifyingKey) {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    let public = verifying(&key);
    let from = carries(&base.join("new"), &key, NEW);
    std::fs::create_dir_all(base.join("programs")).unwrap();
    let mut launcher = Some(stand_in(&r, name, |method, _| (method == "launcher.status").then(|| json!({"build": OLD}))));
    let whole = |t: Track| genie_launcher::folder::verify_build(&r, t, NEW, &[public], genie_launcher::folder::HashScope::All).is_ok();
    let result = over::update(&r, &from, &[public], Some(&base.join("programs")), &mut |s| {
        // It says 100 before the last file is in its place as well.
        if s == Step::Unpack(100) && launcher.is_some() && Track::ALL.into_iter().all(whole) {
            last(&r, &from);
            launcher.take();
        }
    });
    assert!(launcher.is_none(), "CONTROL: the moment came");
    (result, r, public)
}

/// A launcher that ends an update removes whole builds that Genie's state does not name: those of this installer among them.
#[cfg(windows)]
#[test]
fn a_whole_build_that_was_removed_before_the_place_was_taken_is_unpacked_again() {
    let _alone = alone();
    let (result, r, key) = shut_down_after("over-removed", |r, _| {
        for t in [Track::Client, Track::Host] {
            std::fs::remove_dir_all(r.build_dir(t, NEW).unwrap()).unwrap();
        }
    });
    assert_eq!(result, Ok(Updated::Done));
    assert!(builds(&r).iter().all(|(_, build, _)| build.as_deref() == Some(NEW)), "{:?}", builds(&r));
    for t in Track::ALL {
        genie_launcher::folder::verify_build(&r, t, NEW, &[key], genie_launcher::folder::HashScope::All).unwrap();
    }
}

/// The same on both systems, with an end before Linux writes the person's link: what is gone is looked for, and cannot be had.
#[test]
fn a_whole_build_that_was_removed_and_cannot_be_unpacked_again_changes_nothing() {
    let _alone = alone();
    let (result, r, _) = shut_down_after("over-removed-for-good", |r, from| {
        std::fs::remove_dir_all(r.build_dir(Track::Client, NEW).unwrap()).unwrap();
        let packed: Vec<PathBuf> = std::fs::read_dir(from).unwrap().flatten().map(|e| e.path())
            .filter(|p| p.file_name().map_or(false, |n| n.to_string_lossy().contains("client")) && matches!(p.extension().and_then(|e| e.to_str()), Some("zip" | "zst"))).collect();
        assert_eq!(packed.len(), 1, "CONTROL: {packed:?}");
        std::fs::remove_file(&packed[0]).unwrap();
    });
    assert!(matches!(result, Err(Failed::NotChanged(_))), "{result:?}");
    assert!(builds(&r).iter().all(|(_, build, _)| build.as_deref() == Some(OLD)), "{:?}", builds(&r));
}

/// And that update may have brought a newer Genie than this installer does.
#[test]
fn a_genie_that_became_newer_before_the_place_was_taken_is_not_taken_back() {
    let _alone = alone();
    let newer = "2026.11.27-1";
    let (result, r, _) = shut_down_after("over-became-newer", |r, _| {
        state::change(r, "test", |st| {
            st.point("client", newer, "stable");
            Ok(())
        })
        .unwrap();
    });
    let Err(Failed::NotChanged(why)) = result else { panic!("{result:?}") };
    assert!(why.contains("never goes back to an older version"), "{why}");
    assert_eq!(state::read(&r.state_file()).unwrap().installed("client").as_deref(), Some(newer));
}

#[test]
fn agents_that_run_since_the_question_are_told_of_before_they_are_restarted() {
    let (_base, r, _key) = setup("over-agents-now");
    let none = Step::Unpack(40);
    assert!(!over::agents_now(&r, false, none));
    assert!(over::agents_now(&r, true, none) && over::agents_now(&r, false, Step::Agents));
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    std::fs::write(r.runtime_dir().join("host.json"), json!({"pid": std::process::id(), "build": OLD, "endpoint": "none", "protocol": 1, "startedAt": 1}).to_string()).unwrap();
    assert!(over::agents_now(&r, false, none), "a host runs now");
}

const NONE_RAN: &str = "No agent was running, so none was restarted.";
const GO_ON: &str = "Your agents were restarted and go on.";

#[test]
fn an_update_with_no_agent_running_says_that_none_was_restarted() {
    let (_base, r, _key) = setup("over-note-none");
    assert_eq!(over::ended(&Ok(Updated::Done), NEW, over::agents_note(&r, false))["note"], NONE_RAN);
    assert_eq!(over::ended(&Ok(Updated::Done), NEW, over::agents_note(&r, true))["note"], GO_ON, "a host that does not say it");
}

/// What became of the agents is the new host's word: that a host ran does not mean that an agent did.
#[test]
fn what_is_said_of_the_agents_is_what_the_new_host_says() {
    let (_base, r, _key) = setup("over-note");
    host_that_is(&r, "over-note", NEW);
    let said = |v: Value| {
        std::fs::write(r.runtime_dir().join("activity.json"), v.to_string()).unwrap();
        over::agents_note(&r, true)
    };
    assert_eq!(said(json!({"agents": 0, "agentNames": [], "restored": []})), NONE_RAN, "a host that ran with no agent");
    assert_eq!(said(json!({"agents": 1, "agentNames": ["Builder"], "restored": [{"name": "Builder", "state": "back"}]})), GO_ON);
    assert_eq!(said(json!({"agents": 0, "agentNames": [], "restored": [{"name": "Builder", "state": "starting"}]})), GO_ON, "they start one after the other");
    assert_eq!(
        said(json!({"agents": 1, "agentNames": ["Builder"], "restored": [{"name": "Builder", "state": "back"}, {"name": "Reviewer", "state": "not-started"}]})),
        "Not every agent was started again. Open Genie to see which."
    );
}

/// A launcher clears what is not whole as it starts, and what is being unpacked is not whole.
#[test]
fn what_a_genie_that_starts_clears_away_is_unpacked_again() {
    let cleared = std::cell::RefCell::new(Vec::new());
    let (result, asked) = started_meanwhile("over-meanwhile-early", |s| matches!(s, Step::Unpack(p) if p > 0), |r| cleared.borrow_mut().extend(genie_launcher::folder::sweep(r)), Duration::ZERO);
    assert!(!cleared.borrow().is_empty(), "CONTROL: it cleared something");
    assert_eq!(asked, ["the launcher", "client browser host"]);
    assert_eq!(result, Ok(Updated::Done));
}

#[test]
fn while_the_launcher_is_still_at_work_nothing_is_said_of_the_other_parts() {
    assert_eq!(asked_of("over-kind-at-work", NEW, |_| Some(host_went_back(true))), Failed::Unfinished { why: WENT_BACK.into(), new: vec![] });
}

/// The app's package.json for `release`, as the host's package holds it.
fn package_json(release: &str) -> Vec<u8> {
    serde_json::json!({"name": "genie", "version": release}).to_string().into_bytes()
}

/// An installer of `build` whose host is of `release`, with that file beside its packages.
fn carries_release(dir: &Path, key: &ed25519_dalek::SigningKey, build: &str, release: &str) -> PathBuf {
    carries(dir, key, build);
    let mut host = fake_host_package(build);
    host.files.push((IN_HOST.to_string(), package_json(release)));
    write_package(dir, key, &host);
    std::fs::write(dir.join(BESIDE_PACKAGES), package_json(release)).unwrap();
    dir.to_path_buf()
}

/// `release` as the installed host of `build` says it.
fn host_says(r: &Roots, build: &str, release: &str) {
    let app = r.code.join("host").join(build).join("app");
    std::fs::create_dir_all(&app).unwrap();
    std::fs::write(app.join("package.json"), package_json(release)).unwrap();
}

/// `release` as an installed client's app.asar says it, behind another file, as electron-builder packs them.
fn client_says(r: &Roots, build: &str, release: &str) {
    let (other, mine) = (b"something else".to_vec(), package_json(release));
    let list = serde_json::json!({"files": {"a.js": {"size": other.len(), "offset": "0"}, "package.json": {"size": mine.len(), "offset": other.len().to_string()}}}).to_string();
    let padded = (list.len() + 3) / 4 * 4;
    let mut asar = Vec::new();
    for n in [4, padded + 8, padded + 4, list.len()] {
        asar.extend_from_slice(&(n as u32).to_le_bytes());
    }
    asar.extend_from_slice(list.as_bytes());
    asar.resize(16 + padded, 0);
    asar.extend_from_slice(&other);
    asar.extend_from_slice(&mine);
    let resources = r.code.join("client").join(build).join("resources");
    std::fs::create_dir_all(&resources).unwrap();
    std::fs::write(resources.join("app.asar"), asar).unwrap();
}

#[test]
fn a_person_reads_the_release_they_know_and_the_build_beside_it_only_where_both_are_of_one_release() {
    let (base, r, key) = setup("over-release");
    install_fakes(&r, &key, &base);
    let keys = [verifying(&key)];
    host_says(&r, OLD, "2.0.0-beta.70");
    let next = carries_release(&base.join("next"), &key, NEW, "2.0.0-beta.71");
    let v = over::screen_of(&look(&r, &next, &keys, None), true);
    assert_eq!((v["from"].as_str(), v["to"].as_str()), (Some("2.0.0-beta.70"), Some("2.0.0-beta.71")));
    let again = carries_release(&base.join("again"), &key, NEW, "2.0.0-beta.70");
    let v = over::screen_of(&look(&r, &again, &keys, None), true);
    assert_eq!((v["from"].as_str(), v["to"].as_str()), (Some("2.0.0-beta.70 (2026.11.25-1)"), Some("2.0.0-beta.70 (2026.11.26-1)")));
    let same = carries_release(&base.join("same"), &key, OLD, "2.0.0-beta.70");
    let v = over::screen_of(&look(&r, &same, &keys, None), true);
    assert_eq!(v["lead"], "Version 2.0.0-beta.70 is already installed on this computer.");
    let old = carries_release(&base.join("old"), &key, "2026.11.24-1", "2.0.0-beta.69");
    let v = over::screen_of(&look(&r, &old, &keys, None), true);
    assert!(v["lead"].as_str().unwrap().contains("(2.0.0-beta.70) is newer than the one in this installer (2.0.0-beta.69)"), "{v}");
}

#[test]
fn a_build_without_a_host_here_has_its_release_from_its_client() {
    let (base, r, key) = setup("over-release-client");
    install_fakes(&r, &key, &base);
    client_says(&r, OLD, "2.0.0-beta.70");
    let same = carries(&base.join("same"), &key, OLD);
    let Found::Same { have } = look(&r, &same, &[verifying(&key)], None) else { panic!("the same") };
    assert_eq!(have.name(), "2.0.0-beta.70");
}

#[test]
fn a_release_the_signed_manifest_does_not_vouch_for_or_that_is_no_version_is_not_shown() {
    let (base, r, key) = setup("over-release-claimed");
    install_fakes(&r, &key, &base);
    let keys = [verifying(&key)];
    let new = carries_release(&base.join("new"), &key, NEW, "2.0.0-beta.71");
    let to = |from: &Path| match look(&r, from, &keys, None) {
        Found::Newer { to, .. } => to,
        other => panic!("{other:?}"),
    };
    assert_eq!(to(&new).release.as_deref(), Some("2.0.0-beta.71"), "CONTROL: it is read");
    std::fs::write(new.join(BESIDE_PACKAGES), package_json("9.0.0")).unwrap();
    assert_eq!(to(&new), plain(NEW), "changed after it was signed");
    let odd = carries_release(&base.join("odd"), &key, NEW, "9.0.0-call this number");
    assert_eq!(to(&odd), plain(NEW));
    // A damaged client says nothing, and nothing goes wrong over it.
    let resources = r.code.join("client").join(OLD).join("resources");
    std::fs::create_dir_all(&resources).unwrap();
    for bytes in [vec![], vec![255u8; 16], vec![255u8; 400]] {
        std::fs::write(resources.join("app.asar"), bytes).unwrap();
        assert!(matches!(look(&r, &new, &keys, None), Found::Newer { from, .. } if from == plain(OLD)));
    }
}

/// The page takes what `over` says, and has a button for each answer (its id is what the gate's row clicks).
#[cfg(feature = "ui")]
#[test]
fn the_page_has_every_screen_and_its_buttons() {
    let html = genie_launcher::ui::over_html();
    assert!(html.contains("<title>Update Genie</title>") && !html.contains("/*GENIE_CSS*/"));
    for id in ["update", "cancel", "open", "close"] {
        assert!(html.contains(&format!("id=\"{id}\"")), "{id}");
    }
    for screen in ["ask", "work", "done", "same", "failed", "unfinished"] {
        assert!(html.contains(&format!("{screen}: [")), "{screen}");
    }
    assert!(!html.contains("http://") && !html.contains("https://"), "it fetches nothing");
}
