//! THE PROGRAM ABOVE THE CLIENT'S BUILDS (Tynn #1456). On Windows the Start menu's Genie and the genie:// links name the
//! client's program, and that build is removed two client updates later. `<code root>/client/genie-client.exe` stays: a
//! copy of the launcher, put there by the launcher, that only starts the launcher where it is installed and ends.
mod common;

use common::live::*;
use common::*;
use genie_launcher::forward;
use genie_launcher::layout::Roots;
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
fn started_it_opens_genie_through_the_launcher_and_ends() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("forward-run");
    install_fakes(&r, &key, &base);
    let at = placed(&r);
    let _l = start(&r, &key);
    let out = run(&mut forwarder(&at, &r, &key).arg("genie://dashboard"));
    assert!(out.status.success(), "{}", text(&out));
    let args = r.data.join("client-args.txt");
    wait_for("the client is told the link", 20, || std::fs::read_to_string(&args).unwrap_or_default().lines().any(|l| l == "--open-window genie://dashboard"));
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
    assert_eq!(found(&base.join("gone").join("Genie.exe")), None);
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
