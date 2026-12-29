//! THE PROGRAM ABOVE THE CLIENT'S BUILDS (Tynn #1456). On Windows the Start menu's Genie and the genie:// links name the
//! client's program, and that build is removed two client updates later. `<code root>/client/genie-client.exe` stays: a
//! copy of the launcher, put there by the launcher, that only starts the launcher where it is installed and ends.
mod common;

use common::live::*;
use common::*;
use genie_launcher::forward;
use genie_launcher::layout::{Roots, Track};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

const NOT_HERE: &str = "Genie’s launcher is not on this computer. Run Genie’s installer again.";

/// The forwarder of these roots, put there from this test's launcher.
fn placed(r: &Roots) -> PathBuf {
    std::fs::create_dir_all(r.code.join("client")).unwrap();
    assert_eq!(forward::place(r, Path::new(env!("CARGO_BIN_EXE_genie"))), Ok(true));
    let at = forward::path(r);
    assert!(at.is_file(), "nothing at {}", at.display());
    at
}

/// What Windows or a link starts: that program, with no launcher installed anywhere but where the record says.
fn forwarder(at: &Path, r: &Roots, key: &ed25519_dalek::SigningKey) -> Command {
    let mut c = genie_at(at, r, key);
    let nowhere = r.data.join("nowhere");
    c.env("LOCALAPPDATA", &nowhere).env("HOME", &nowhere).env("USERPROFILE", &nowhere);
    c
}

#[test]
fn it_is_a_copy_of_the_launcher_replaced_only_when_it_differs() {
    let base = temp_dir("forward-place");
    let r = roots(&base);
    let launcher = base.join("launcher-bytes");
    std::fs::write(&launcher, b"one").unwrap();
    assert_eq!(forward::place(&r, &launcher), Ok(false), "with no client here there is nothing above it");
    assert!(!r.code.join("client").exists());
    std::fs::create_dir_all(r.code.join("client")).unwrap();
    assert_eq!(forward::place(&r, &launcher), Ok(true));
    assert_eq!(std::fs::read(forward::path(&r)).unwrap(), b"one");
    assert_eq!(forward::place(&r, &launcher), Ok(false), "the same program is not written again");
    std::fs::write(&launcher, b"two").unwrap();
    assert_eq!(forward::place(&r, &launcher), Ok(true));
    assert_eq!(std::fs::read(forward::path(&r)).unwrap(), b"two");
    assert_eq!(std::fs::read_dir(r.code.join("client")).unwrap().count(), 1, "nothing else is left beside it");
}

#[test]
fn it_hands_on_what_it_was_started_with() {
    let said = |a: &[&str]| forward::handed(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    assert_eq!(said(&["genie://workstation/open?id=1"]), ["open", "--url", "genie://workstation/open?id=1"]);
    assert_eq!(said(&["--open-window", "--host", "relay:abc"]), ["open", "--host", "relay:abc"]);
    assert_eq!(said(&["--open-window", "--show", "genie://settings"]), ["open", "--show", "genie://settings"]);
    assert_eq!(said(&["--doctor"]), ["--doctor"]);
    // What Windows adds when a notice is pressed, and what is nobody's, only open Genie.
    assert!(said(&["-Embedding"]).is_empty());
    assert!(said(&["--host"]).is_empty());
    assert!(said(&["uninstall", "--yes"]).is_empty(), "it is never the launcher's command line");
    assert!(said(&[]).is_empty());
}

#[test]
fn with_a_link_nothing_else_is_handed_on() {
    let said = |a: &[&str]| forward::handed(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    let link = "genie://workstation/open?id=1";
    for beside in [["--host", "relay:abc"], ["--show", "genie://settings"], ["--doctor", "x"]] {
        assert_eq!(said(&[link, beside[0], beside[1]]), ["open", "--url", link], "{beside:?}");
        assert_eq!(said(&[beside[0], beside[1], link]), ["open", "--url", link], "{beside:?} before it");
        // Written in capitals or without its slashes it is no link Genie takes: Genie opens, and nothing else.
        assert!(said(&["GENIE://x", beside[0], beside[1]]).is_empty(), "{beside:?}");
        assert!(said(&["genie:x", beside[0], beside[1]]).is_empty(), "{beside:?}");
    }
    // The entry's own `--`; and an address Genie does not open from outside only opens Genie.
    assert_eq!(said(&["--", link]), ["open", "--url", link]);
    assert!(said(&["--", "genie://dashboard"]).is_empty());
}

#[test]
fn a_link_is_one_address_and_one_with_more_opens_nothing() {
    let more = |a: &[&str]| forward::more_than_a_link(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    let link = "genie://workstation/open?id=1";
    for alone in [&[link][..], &["--", link], &[], &["-Embedding"], &["--open-window", "--show", "genie://settings"], &["--host", "relay:abc"]] {
        assert!(!more(alone), "{alone:?}");
    }
    for with in [&[link, "--other"][..], &["--", link, "--other"], &["--other", link], &["--", link, "word"], &[link, link], &["genie:x", "--other"]] {
        assert!(more(with), "{with:?}");
    }
}

/// Started so, it starts no launcher and no client, and says why in the launcher's log.
#[test]
fn started_with_more_than_a_link_it_opens_nothing() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("forward-more");
    install_fakes(&r, &key, &base);
    let at = placed(&r);
    let _l = start(&r, &key);
    assert!(run(&mut forwarder(&at, &r, &key).args(["--", "genie://workstation/open?id=1", "--other"])).status.success());
    let log = std::fs::read_to_string(r.logs_dir().join("genie-launcher.log")).unwrap_or_default();
    assert!(log.contains("a link came with something beside it"), "{log}");
    std::thread::sleep(Duration::from_secs(2));
    assert!(!r.data.join("client-args.txt").exists(), "a client was started");
    // CONTROL: the same start with the link alone reaches the client.
    assert!(run(&mut forwarder(&at, &r, &key).args(["--", "genie://workstation/open?id=1"])).status.success());
    wait_for("the client is told the address", 20, || std::fs::read_to_string(r.data.join("client-args.txt")).unwrap_or_default().contains("--open-window genie://workstation/open?id=1"));
}

#[test]
fn what_the_launcher_would_refuse_only_opens_genie() {
    let said = |a: &[&str]| forward::handed(&a.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    assert!(said(&["--host", "--doctor-not"]).is_empty());
    assert!(said(&["--show", "genie://elsewhere"]).is_empty());
    assert!(said(&["--show", "settings"]).is_empty());
}

/// What cleans and lists the client's builds leaves the program above them, and one that is being written.
#[test]
fn nothing_that_cleans_the_builds_takes_it_or_reads_it_as_one() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("forward-kept");
    install_fakes(&r, &key, &base);
    let at = placed(&r);
    std::fs::write(forward::partial(&r), b"x").unwrap();
    // CONTROL: a build nobody names, and one that was never finished, do go.
    let old = r.code.join("client").join("2026.11.20-1");
    std::fs::create_dir_all(&old).unwrap();
    std::fs::write(old.join(".complete"), b"").unwrap();
    let half = r.code.join("client").join("2026.11.21-1");
    std::fs::create_dir_all(&half).unwrap();
    genie_launcher::folder::sweep(&r);
    assert!(!half.exists() && old.exists());
    let shared = genie_launcher::updates::Shared::default();
    assert_eq!(genie_launcher::updates::retain(&shared, &r, Track::Client), ["2026.11.20-1"]);
    assert!(at.is_file() && forward::partial(&r).is_file());
    assert!(genie_launcher::updates::ready_build(&r, &[verifying(&key)], Track::Client, None).is_some_and(|(b, _)| b == "2026.11.25-1"));
}

/// The program is running while the launcher would replace it. Windows refuses: it stays whole, nothing is left beside it,
/// and the next start writes it. Elsewhere a running file may be replaced.
#[test]
fn one_that_runs_is_replaced_at_the_next_start() {
    let base = temp_dir("forward-busy");
    let r = roots(&base);
    std::fs::create_dir_all(r.code.join("client")).unwrap();
    std::fs::create_dir_all(&r.data).unwrap();
    let fake = Path::new(env!("CARGO_BIN_EXE_genie-fake-host"));
    assert_eq!(forward::place(&r, fake), Ok(true));
    let mut child = Command::new(forward::path(&r)).args(["--handover", "1"]).env("GENIE_HOME", &r.data).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    wait_for("it runs", 20, || r.data.join("handover-pid.txt").exists());
    let launcher = Path::new(env!("CARGO_BIN_EXE_genie"));
    let busy = forward::place(&r, launcher);
    let there = std::fs::read(forward::path(&r)).unwrap();
    let left = forward::partial(&r).exists();
    let _ = child.kill();
    let _ = child.wait();
    assert!(!left, "a part is left beside it");
    if cfg!(windows) {
        assert!(busy.as_ref().is_err_and(|why| why.contains("could not be written")), "{busy:?}");
        assert!(there == std::fs::read(fake).unwrap(), "the running one is whole");
        assert_eq!(forward::place(&r, launcher), Ok(true), "the next start");
    } else {
        assert_eq!(busy, Ok(true));
    }
    assert!(std::fs::read(forward::path(&r)).unwrap() == std::fs::read(launcher).unwrap());
}

#[test]
fn started_it_opens_genie_through_the_launcher_and_ends() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("forward-run");
    install_fakes(&r, &key, &base);
    let at = placed(&r);
    let _l = start(&r, &key);
    let out = run(&mut forwarder(&at, &r, &key).arg("genie://workstation/open?id=1"));
    assert!(out.status.success(), "{}", text(&out));
    let args = r.data.join("client-args.txt");
    wait_for("the client is told the address", 20, || std::fs::read_to_string(&args).unwrap_or_default().lines().any(|l| l == "--open-window genie://workstation/open?id=1"));
    let log = r.runtime_dir().join("launcher.json");
    assert_eq!(launcher_pid(&r), Some(_l.child.id()), "the launcher in {} is still the first one", log.display());
}

#[test]
fn it_never_becomes_the_launcher_and_says_when_none_is_there() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("forward-alone");
    install_fakes(&r, &key, &base);
    let at = placed(&r);
    for args in [&[][..], &["serve"][..], &["genie://dashboard"][..]] {
        let mut child = forwarder(&at, &r, &key).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().unwrap();
        let mut ended = None;
        for _ in 0..200 {
            ended = child.try_wait().unwrap();
            if ended.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if ended.is_none() {
            let _ = child.kill();
        }
        let out = child.wait_with_output().unwrap();
        assert_eq!(ended.and_then(|s| s.code()), Some(125), "{args:?} did not end by itself: {}", text(&out));
        assert!(text(&out).contains(NOT_HERE), "{args:?}: {}", text(&out));
    }
    assert!(!r.runtime_dir().join("launcher.json").exists(), "no launcher was started");
    assert!(!r.data.join("client-args.txt").exists(), "no window was opened");
}

#[test]
fn a_record_that_names_the_forwarder_itself_or_something_else_is_not_followed() {
    let base = temp_dir("forward-self");
    let r = roots(&base);
    let at = placed(&r);
    let other = base.join("other.exe");
    std::fs::write(&other, b"x").unwrap();
    let genie = base.join(if cfg!(windows) { "Genie.exe" } else { "genie" });
    std::fs::write(&genie, b"x").unwrap();
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    let found = |exe: &Path| {
        std::fs::write(r.runtime_dir().join("launcher.json"), serde_json::json!({"pid": 1, "exe": exe}).to_string()).unwrap();
        forward::launcher(&r, None)
    };
    assert_eq!(found(&genie), Some(genie.clone()), "CONTROL: the launcher the record names");
    assert_eq!(found(&at), None);
    assert_eq!(found(&other), None);
    assert_eq!(found(&base.join("gone").join(genie.file_name().unwrap())), None);
    std::fs::remove_file(r.runtime_dir().join("launcher.json")).unwrap();
    assert_eq!(forward::launcher(&r, Some(genie.clone())), Some(genie), "with no record, where it is installed");
}

/// Windows alone: elsewhere the desktop entry names the launcher, and nothing names a client build.
#[test]
fn a_running_launcher_puts_it_there() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("forward-serve");
    install_fakes(&r, &key, &base);
    let _l = start(&r, &key);
    if cfg!(windows) {
        let mine = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
        wait_for("the forwarder is there", 20, || std::fs::read(forward::path(&r)).map(|b| b == mine).unwrap_or(false));
    } else {
        std::thread::sleep(Duration::from_secs(1));
        assert!(!forward::path(&r).exists());
    }
}
