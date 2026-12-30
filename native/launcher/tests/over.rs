//! THE DOWNLOADED INSTALLER OVER A GENIE THAT IS HERE (Tynn #1532; src/over.rs): what it finds, that asking changes nothing, the
//! update of a Genie that does not run, and how it talks with the installer around it. The update of a running one is the
//! gate's `installer-over` rows (scripts/installer-over-running-row.mjs), with a published version before.
mod common;

use common::live::{browser_package, fake_client_package, fake_host_package, install_fakes, setup};
use common::*;
use genie_launcher::layout::{host_executable_name, launcher_executable_name, Roots, Track};
use genie_launcher::local::LocalListener;
use genie_launcher::over::{self, look, Failed, Found, Hand, Run, Step};
use genie_launcher::release::{Version, BESIDE_PACKAGES, IN_HOST};
use genie_launcher::state;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};

const OLD: &str = "2026.11.25-1";
const NEW: &str = "2026.11.26-1";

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
    assert_eq!(over::ended(&Err(Failed::NotChanged("it stopped".into())), NEW, true)["lead"], "it stopped");
}

#[test]
fn it_says_that_genie_was_not_updated_and_still_works_only_where_that_is_known() {
    let v = over::ended(&Err(Failed::NotChanged("It stopped.".into())), NEW, true);
    assert_eq!((v["screen"].as_str(), v["title"].as_str(), v["note"].as_str()), (Some("failed"), Some("Genie was not updated"), Some("The Genie on this computer still works.")));
    let v = over::ended(&Err(Failed::Unfinished { why: "It stopped.".into(), new: vec![] }), NEW, true);
    assert_eq!((v["screen"].as_str(), v["title"].as_str()), (Some("unfinished"), Some("The update did not finish")));
    assert_eq!((v["lead"].as_str(), v["note"].as_str()), (Some("It stopped."), Some("Open Genie to see where it is.")));
    let v = over::ended(&Err(Failed::Unfinished { why: "It stopped.".into(), new: vec![Track::Launcher, Track::Client, Track::Browser] }), NEW, true);
    assert_eq!(v["note"], "Genie's launcher, window and browser are the new ones already. Open Genie to see where it is.");
    let v = over::ended(&Err(Failed::Unfinished { why: "It stopped.".into(), new: vec![Track::Client] }), NEW, true);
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
