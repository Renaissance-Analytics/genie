//! UPDATES FROM THE LAUNCHER (Tynn #1058, slice L6). The spec's "The update flow, per component", and the owner's rules
//! (2026-11-26): each item updates on its own; a host update always comes with its client; the client, the browser (and
//! later GApps) update without the host upgrading or shutting down.
//!
//! - The feed: GitHub's REST release list (here a local one, tests/common/feed.rs) read with an ETag, per channel.
//! - A check downloads and verifies what is newer into `<build>.partial`, then its folder; nothing is applied by a check.
//! - A client (or browser) update: pointed at; open windows stay on their build and are told; the host is never touched.
//! - A host update: the host's own drain and stop, the launcher waits for its pid, points, starts the new host, which
//!   restores each agent once. A new host that does not answer is ended and the old one is back, restoring the agents.
//! - The launcher's own update: the new launcher takes the pipe from the old; one that does not is ended and the old kept.
//!
//! Every launcher here reads the local feed (GENIE_LAUNCHER_FEED), checks only when asked (GENIE_LAUNCHER_AUTO_CHECK=0),
//! and is given short bounds where a test waits for a failure (GENIE_LAUNCHER_HOST_READY_MS, GENIE_LAUNCHER_HANDOVER_MS).
mod common;

use common::feed::Feed;
use common::live::*;
use common::*;
use genie_launcher::install::{install_from, InstallOptions, Profile};
use genie_launcher::layout::{launcher_executable_name, Roots, Track};
use genie_launcher::spawn::pid_alive;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

const OLD: &str = "2026.11.25-1";
const NEW: &str = "2026.11.26-1";
/// `launcher.trayAct` runs the tray item's own handler (tests/tray_browser.rs).
const TRAY: &[(&str, &str)] = &[("GENIE_LAUNCHER_TRAY_PROBE", "1")];

/// A launcher in `r` reading `feed`, with what the test adds.
fn launcher_reading(r: &Roots, key: &ed25519_dalek::SigningKey, feed: &Feed, program: Option<&Path>, extra: &[(&str, &str)]) -> Command {
    let mut c = match program {
        Some(p) => genie_at(p, r, key),
        None => genie_in(r, key),
    };
    c.env("GENIE_LAUNCHER_FEED", feed.url()).env("GENIE_LAUNCHER_AUTO_CHECK", "0");
    for (k, v) in extra {
        c.env(k, v);
    }
    c
}

fn state(r: &Roots) -> Value {
    serde_json::from_str(&std::fs::read_to_string(r.state_file()).expect("state.json")).expect("state.json is JSON")
}

fn current(r: &Roots, track: &str) -> Value {
    state(r)["tracks"][track]["current"].clone()
}

/// The fake host's journal: (verb, pid, the rest of the line).
fn journal(r: &Roots) -> Vec<(String, u32, String)> {
    std::fs::read_to_string(r.data.join("journal.txt"))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let mut parts = l.splitn(3, ' ');
            let verb = parts.next()?.to_string();
            let pid = parts.next()?.parse().ok()?;
            Some((verb, pid, parts.next().unwrap_or("").to_string()))
        })
        .collect()
}

fn verbs(r: &Roots) -> Vec<String> {
    journal(r).into_iter().map(|(v, _, _)| v).collect()
}

fn ok(v: &Value) -> &Value {
    assert_eq!(v["ok"], true, "{v}");
    &v["value"]
}

/// The track's row in a `launcher.check` / `launcher.updates` answer.
fn row<'a>(answer: &'a Value, track: &str) -> &'a Value {
    answer["tracks"].as_array().and_then(|rows| rows.iter().find(|t| t["track"] == track)).unwrap_or_else(|| panic!("no {track} row in {answer}"))
}

fn host_pid(r: &Roots) -> Option<u32> {
    genie_launcher::host::read_record(r).filter(|h| pid_alive(h.pid)).map(|h| h.pid)
}

fn host_build(r: &Roots) -> Option<String> {
    genie_launcher::host::read_record(r).filter(|h| pid_alive(h.pid)).map(|h| h.build)
}

// --- the feed ---------------------------------------------------------------------------------------------------------

#[test]
fn a_check_reads_the_feed_with_an_etag_per_channel_and_applies_nothing() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-feed");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let dev = "2026.11.27-1";
    let mut pre = fake_client_package(dev);
    pre.channel = "dev";
    write_package(&feed.dir, &key, &pre);
    feed.publish("client", dev, true);
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);

    let first = w.call("launcher.check", json!([]));
    let client = row(ok(&first), "client");
    assert_eq!(client["current"], OLD, "{first}");
    assert_eq!(client["offer"]["build"], NEW, "stable reads full releases only: {first}");
    assert_eq!(client["state"], "ready", "downloaded and verified: {first}");
    assert!(r.code.join("client").join(NEW).join(".complete").is_file(), "the build's folder is complete");
    assert!(!r.code.join("client").join(format!("{NEW}.partial")).exists(), "no partial folder is left");
    assert_eq!(current(&r, "client"), OLD, "a check applies nothing");

    let again = w.call("launcher.check", json!([]));
    assert_eq!(row(ok(&again), "client")["offer"]["build"], NEW, "{again}");
    let hits = feed.hits();
    assert_eq!(hits.lists, 2, "{hits:?}");
    assert_eq!(hits.not_modified, 1, "the second list is a 304 by its ETag: {hits:?}");
    assert_eq!(hits.assets.iter().filter(|a| a.contains(NEW)).count(), 3, "what is downloaded is not downloaded again: {hits:?}");

    ok(&w.call("launcher.channel", json!([{"channel": "dev"}])));
    assert_eq!(state(&r)["tracks"]["client"]["channel"], "dev");
    let dev_check = w.call("launcher.check", json!([]));
    assert_eq!(row(ok(&dev_check), "client")["offer"]["build"], dev, "dev reads prereleases too: {dev_check}");
}

#[test]
fn an_update_whose_signature_is_not_genies_installs_nothing_and_says_so() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-sig");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    let stranger = throwaway_key();
    write_package(&feed.dir, &stranger, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    let check = w.call("launcher.check", json!([]));
    let client = row(ok(&check), "client");
    assert_eq!(client["state"], "refused", "{check}");
    let why = client["why"].as_str().unwrap_or("");
    assert!(why.contains("This update's signature is not Genie's. Nothing was installed."), "{why}");
    assert!(why.contains("client") && why.contains(NEW), "the words name the track and the build: {why}");
    assert!(!r.code.join("client").join(NEW).exists() && !r.code.join("client").join(format!("{NEW}.partial")).exists(), "nothing landed");
    let applied = w.call("launcher.apply", json!([{"track": "client"}]));
    assert_eq!(applied["ok"], false, "nothing ready is never applied: {applied}");
    assert_eq!(current(&r, "client"), OLD);
}

// --- the client: open windows stay, the host is never touched ----------------------------------------------------------

#[test]
fn a_client_update_leaves_open_windows_alone_and_the_next_window_runs_the_new_build() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-client");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    let (host, window) = host_and_staying_client(&r, &mut w);

    ok(&w.call("launcher.check", json!([])));
    let applied = w.call("launcher.apply", json!([{"track": "client"}]));
    assert_eq!(ok(&applied)["build"], NEW, "{applied}");
    std::thread::sleep(Duration::from_millis(1500));
    assert!(pid_alive(window), "the open window keeps running on its build");
    let told = std::fs::read_to_string(r.data.join(format!("client-update-ready-{window}.txt"))).unwrap_or_default();
    assert!(told.contains(NEW), "the open window is told an update is ready: {told:?}");
    assert!(r.code.join("client").join(OLD).join(".complete").is_file(), "the build the open window runs is kept");
    assert_eq!(current(&r, "client"), NEW);
    assert_eq!(state(&r)["tracks"]["client"]["previous"], OLD);
    assert_eq!(host_pid(&r), Some(host), "the host was not touched");

    std::fs::write(r.data.join("fake-client-mode.txt"), "").unwrap();
    ok(&w.call("launcher.openWindow", json!([])));
    wait_for("the next window ran", 15, || std::fs::read_to_string(r.data.join("client-env.txt")).map(|t| t.lines().count() >= 2).unwrap_or(false));
    let env = std::fs::read_to_string(r.data.join("client-env.txt")).unwrap();
    let last = env.lines().last().unwrap();
    let new_dir = r.code.join("client").join(NEW).display().to_string();
    assert!(last.contains(&new_dir), "the next window is the new build ({new_dir}): {last}");
}

/// A client from before Tynn #1456 names its own build for the genie:// links each time it starts. Its last window may be
/// closed after the update and no other opened: the link then has to open Genie through the launcher all the same.
#[cfg(windows)]
#[test]
fn after_a_client_update_the_links_name_no_build() {
    use common::shortcuts::{key_says, LinkEntry};
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-links");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    ok(&w.call("launcher.check", json!([])));
    // Only now, as the old window would: what the launcher corrected at its own start is over.
    let old = r.code.join("client").join(OLD).join(genie_launcher::layout::client_executable_name());
    let _entry = LinkEntry::set(&format!("\"{}\" \"%1\"", old.display()));
    ok(&w.call("launcher.apply", json!([{"track": "client"}])));
    let above = format!("\"{}\" -- \"%1\"", genie_launcher::forward::path(&r).display());
    wait_for("the links name no build", 15, || key_says(genie_launcher::entries::LINK_KEY).as_deref() == Some(above.as_str()));
}

#[test]
fn a_client_or_browser_update_never_touches_the_hosts_pid() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-hostpid");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    write_package(&feed.dir, &key, &browser_package(NEW));
    feed.publish("browser", NEW, false);
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    let host = ok(&w.call("launcher.ensureHost", json!([])))["pid"].as_u64().unwrap() as u32;

    ok(&w.call("launcher.check", json!([])));
    ok(&w.call("launcher.apply", json!([{"track": "client"}])));
    ok(&w.call("launcher.apply", json!([{"track": "browser"}])));
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!(host_pid(&r), Some(host), "the same host, still running");
    assert_eq!(host_build(&r).as_deref(), Some(OLD));
    assert_eq!(verbs(&r), vec!["boot".to_string()], "the host booted once and was never drained, stopped or restarted");
    assert!(!r.data.join("host-clean-exit.txt").exists(), "the host never exited");
    assert_eq!(current(&r, "client"), NEW);
    assert_eq!(current(&r, "browser"), NEW);
    assert_eq!(current(&r, "host"), OLD);
}

#[test]
fn retention_keeps_current_and_previous_and_deletes_what_nothing_runs() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-retain");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    // Each client with its browser: the browser runs on the client build its manifest names, so a client build a kept
    // browser needs is kept too.
    for build in [NEW, "2026.11.27-1"] {
        write_package(&feed.dir, &key, &fake_client_package(build));
        feed.publish("client", build, false);
        write_package(&feed.dir, &key, &browser_package(build));
        feed.publish("browser", build, false);
        ok(&w.call("launcher.check", json!([])));
        ok(&w.call("launcher.apply", json!([{"track": "client"}])));
        ok(&w.call("launcher.apply", json!([{"track": "browser"}])));
    }
    assert_eq!(current(&r, "client"), "2026.11.27-1");
    assert_eq!(state(&r)["tracks"]["client"]["previous"], NEW);
    assert!(r.code.join("client").join(NEW).is_dir(), "previous is kept (a rollback goes there)");
    assert!(!r.code.join("client").join(OLD).exists(), "the client build before previous, run by nothing, is deleted");
    assert!(!r.code.join("browser").join(OLD).exists(), "and the browser's");
    assert!(r.code.join("browser").join(NEW).is_dir() && r.code.join("browser").join("2026.11.27-1").is_dir());
}

/// A launcher with the client NEW just applied; a window it opens is the fake client.
fn client_applied(name: &str) -> (PathBuf, Roots, ed25519_dalek::SigningKey, Feed, Launcher, Wire) {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    apply_new_client(base, r, key)
}

/// The same on a computer where the fakes are installed already. The tray's items can be pressed (`tray_act`).
fn apply_new_client(base: PathBuf, r: Roots, key: ed25519_dalek::SigningKey) -> (PathBuf, Roots, ed25519_dalek::SigningKey, Feed, Launcher, Wire) {
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, TRAY));
    let mut w = Wire::hello(&r);
    ok(&w.call("launcher.check", json!([])));
    ok(&w.call("launcher.apply", json!([{"track": "client"}])));
    (base, r, key, feed, l, w)
}

/// The fake client exits at once and never attaches: a build that does not come up.
fn closes_at_once(w: &mut Wire, times: u32) {
    for _ in 0..times {
        ok(&w.call("launcher.openWindow", json!([])));
        std::thread::sleep(Duration::from_millis(1500));
    }
}

fn client_file(r: &Roots) -> PathBuf {
    r.runtime_dir().join("client-update.json")
}

#[test]
fn a_new_client_that_exits_at_once_three_times_running_goes_back_to_previous() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w) = client_applied("u-client-back");
    closes_at_once(&mut w, 2);
    assert_eq!(current(&r, "client"), NEW, "twice is not three times");
    assert!(!client_file(&r).exists(), "and nothing is said of it yet");
    closes_at_once(&mut w, 1);
    wait_for("the client went back to previous", 15, || current(&r, "client") == OLD);
    let updates = ok(&w.call("launcher.updates", json!([]))).clone();
    let said = updates["said"].as_str().unwrap_or("");
    assert!(said.contains(NEW) && said.contains(OLD), "the next window is told why: {updates}");
    // Kept for genie-host, whose window says it (Tynn #1364): the two builds, when, and a code for why; no words.
    wait_for("it is kept", 5, || client_file(&r).exists());
    let kept: Value = serde_json::from_str(&std::fs::read_to_string(client_file(&r)).unwrap()).unwrap();
    assert!(kept["at"].as_u64().map_or(false, |at| at > 1_700_000_000), "{kept}");
    assert_eq!(kept, json!({"format": 1, "from": OLD, "to": NEW, "at": kept["at"], "why": "closed-as-it-started"}));
    let why = |v: &Value| row(v, "client")["applyFailed"]["why"].as_str().unwrap_or("").to_string();
    assert!(why(&updates).contains(NEW) && why(&updates).contains(OLD), "its row says why too: {updates}");
    // The next launcher knows it as well.
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    let v = ok(&w2.call("launcher.updates", json!([]))).clone();
    assert_eq!(why(&v), why(&updates), "{v}");
    assert!(client_file(&r).exists());
    // Asked again: it is no longer the news.
    ok(&w2.call("launcher.apply", json!([{"track": "client"}])));
    assert!(!client_file(&r).exists(), "asked again, it is gone");
    let v = ok(&w2.call("launcher.updates", json!([]))).clone();
    assert_eq!(why(&v), "", "{v}");
    assert_eq!(current(&r, "client"), NEW);
}

#[test]
fn a_client_goes_back_also_when_that_cannot_be_kept() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w) = client_applied("u-client-back-unkept");
    // A folder stands where the file is written first: the write fails.
    std::fs::create_dir_all(r.runtime_dir().join("client-update.json.tmp").join("in-the-way")).unwrap();
    closes_at_once(&mut w, 3);
    wait_for("the client went back to previous", 15, || current(&r, "client") == OLD);
    wait_for("its row says why", 5, || row(ok(&w.call("launcher.updates", json!([]))), "client")["applyFailed"]["why"].as_str().map_or(false, |y| y.contains(NEW)));
    assert!(!client_file(&r).exists());
    // The launcher goes on: the update can be asked again.
    ok(&w.call("launcher.apply", json!([{"track": "client"}])));
    assert_eq!(current(&r, "client"), NEW);
}

#[test]
fn a_client_that_came_up_and_is_closed_three_times_quickly_stays() {
    // A person who opens Genie and closes it at once: it had come up, so the update stays, as before Tynn #1364.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w) = client_applied("u-client-closed-by-hand");
    std::fs::write(r.data.join("fake-client-mode.txt"), "stay").unwrap();
    for _ in 0..3 {
        let c = w.call("launcher.openWindow", json!([]));
        let pid = ok(&c)["pid"].as_u64().unwrap() as u32;
        std::thread::sleep(Duration::from_millis(1500));
        kill(pid);
        wait_for("it is closed", 10, || !pid_alive(pid));
        std::thread::sleep(Duration::from_millis(500));
    }
    assert_eq!(current(&r, "client"), NEW);
    assert_ne!(state(&r)["tracks"]["client"]["trial"], true, "{}", state(&r));
    assert!(!client_file(&r).exists());
}

/// The client NEW applied while a window of OLD is open: that window's pid.
fn client_applied_beside_a_window(name: &str) -> (Roots, Feed, Launcher, Wire, u32) {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, TRAY));
    let mut w = Wire::hello(&r);
    client_mode(&r, "stay");
    let window = ok(&w.call("launcher.openWindow", json!([])))["pid"].as_u64().unwrap() as u32;
    wait_for("the window attached", 15, || attached(&mut w).contains(&window));
    ok(&w.call("launcher.check", json!([])));
    ok(&w.call("launcher.apply", json!([{"track": "client"}])));
    assert_eq!(quick(&r), (true, 0), "CONTROL: it is on trial");
    (r, feed, l, w, window)
}

fn client_mode(r: &Roots, mode: &str) {
    std::fs::write(r.data.join("fake-client-mode.txt"), mode).unwrap();
}

fn attached(w: &mut Wire) -> Vec<u32> {
    ok(&w.call("launcher.status", json!([])))["clients"].as_array().unwrap().iter().map(|p| p.as_u64().unwrap() as u32).collect()
}

/// The client's trial, and how many starts in a row ended before it came up.
fn quick(r: &Roots) -> (bool, u64) {
    let t = &state(r)["tracks"]["client"];
    (t["trial"] == true, t["quick_exits"].as_u64().unwrap_or(0))
}

#[test]
fn a_start_that_hands_over_to_the_open_window_is_no_try_of_the_new_client() {
    // Genie runs once: a second start hands over to the open window and ends with 0 (Tynn #1364).
    let _one = one_at_a_time();
    let (r, _feed, _l, mut w, window) = client_applied_beside_a_window("u-client-hands-over");
    client_mode(&r, "fail");
    closes_at_once(&mut w, 1);
    assert_eq!(quick(&r), (true, 1), "CONTROL: an error is a try");
    client_mode(&r, "");
    closes_at_once(&mut w, 3);
    assert_eq!(current(&r, "client"), NEW, "a good update is not taken back");
    assert_eq!(quick(&r), (true, 1), "neither for it nor against it: {}", state(&r));
    assert!(!client_file(&r).exists());
    // The window is closed: the next starts are tries again.
    kill(window);
    wait_for("the window is gone", 10, || !attached(&mut w).contains(&window));
    closes_at_once(&mut w, 1);
    assert_eq!(quick(&r), (true, 2), "with no window open, an end with 0 counts");
    closes_at_once(&mut w, 1);
    wait_for("the client went back to previous", 15, || current(&r, "client") == OLD);
}

#[test]
fn a_new_client_that_ends_with_an_error_goes_back_also_beside_an_open_window() {
    let _one = one_at_a_time();
    let (r, _feed, _l, mut w, window) = client_applied_beside_a_window("u-client-fails-beside");
    client_mode(&r, "fail");
    closes_at_once(&mut w, 3);
    wait_for("the client went back to previous", 15, || current(&r, "client") == OLD);
    wait_for("it is kept", 5, || client_file(&r).exists());
    assert!(attached(&mut w).contains(&window), "CONTROL: the window was open all along");
}

#[test]
fn a_start_counts_when_the_open_window_was_closed_before_it_ended() {
    let _one = one_at_a_time();
    let (r, _feed, _l, mut w, window) = client_applied_beside_a_window("u-client-window-closed");
    client_mode(&r, "linger");
    ok(&w.call("launcher.openWindow", json!([])));
    assert!(attached(&mut w).contains(&window), "CONTROL: open as it starts");
    kill(window);
    wait_for("the try is counted", 15, || quick(&r) == (true, 1));
}

#[test]
fn a_start_ended_from_outside_counts_beside_an_open_window() {
    // On Linux a process ended by a signal has no exit code; on Windows it is an error's.
    let _one = one_at_a_time();
    let (r, _feed, _l, mut w, window) = client_applied_beside_a_window("u-client-no-code");
    client_mode(&r, "never-up");
    let pid = ok(&w.call("launcher.openWindow", json!([])))["pid"].as_u64().unwrap() as u32;
    std::thread::sleep(Duration::from_millis(1000));
    kill(pid);
    wait_for("the try is counted", 15, || quick(&r) == (true, 1));
    assert!(attached(&mut w).contains(&window), "CONTROL: the window was open all along");
}

/// The client NEW and the browser that runs on it applied, with no window open.
fn browser_applied(name: &str) -> (PathBuf, Roots, Feed, Launcher, Wire) {
    let (base, r, key, feed, l, mut w) = client_applied(name);
    write_package(&feed.dir, &key, &browser_package(NEW));
    feed.publish("browser", NEW, false);
    ok(&w.call("launcher.check", json!([])));
    ok(&w.call("launcher.apply", json!([{"track": "browser"}])));
    assert_eq!(quick(&r), (true, 0), "CONTROL: the client is on trial");
    (base, r, feed, l, w)
}

fn browser_closes_at_once(w: &mut Wire, times: u32) {
    for _ in 0..times {
        let v = w.call("launcher.startBrowser", json!([]));
        assert_eq!(ok(&v)["program"], NEW, "CONTROL: it runs on the client on trial: {v}");
        std::thread::sleep(Duration::from_millis(1500));
    }
}

#[test]
fn a_genie_browser_closed_by_its_person_is_no_try_of_the_new_client() {
    // The browser never attaches, and closing its last window ends it with 0 (Tynn #1364).
    let _one = one_at_a_time();
    let (_base, r, _feed, _l, mut w) = browser_applied("u-browser-closed");
    client_mode(&r, "fail");
    browser_closes_at_once(&mut w, 1);
    assert_eq!(quick(&r), (true, 1), "CONTROL: an error is a try");
    client_mode(&r, "");
    browser_closes_at_once(&mut w, 3);
    assert_eq!(current(&r, "client"), NEW, "a good update is not taken back");
    assert_eq!(quick(&r), (true, 1), "neither for it nor against it: {}", state(&r));
    assert!(!client_file(&r).exists());
    // Genie's own window that ends with 0, and none open, is a try as before.
    closes_at_once(&mut w, 1);
    assert_eq!(quick(&r), (true, 2), "{}", state(&r));
}

#[test]
fn a_genie_browser_that_ends_with_an_error_is_a_try_of_the_new_client() {
    let _one = one_at_a_time();
    let (_base, r, _feed, _l, mut w) = browser_applied("u-browser-fails");
    client_mode(&r, "fail");
    browser_closes_at_once(&mut w, 3);
    wait_for("the client went back to previous", 15, || current(&r, "client") == OLD);
    wait_for("it is kept", 5, || client_file(&r).exists());
}

// --- EVERY START OF GENIE IS WATCHED, WHOEVER ASKS FOR IT (Tynn #1429): the tray, Restart, the logon, the icon. ---

fn tray_act(w: &mut Wire, action: &str) {
    ok(&w.call("launcher.trayAct", json!([{"action": action}])));
}

/// How many clients the launcher has started so far.
fn starts(r: &Roots) -> usize {
    std::fs::read_to_string(r.data.join("client-args.txt")).unwrap_or_default().lines().count()
}

/// The tray's item pressed once; back when its start has ended or, for one that stays, is up.
fn tray_opens(r: &Roots, w: &mut Wire, action: &str) {
    let before = starts(r);
    tray_act(w, action);
    wait_for(&format!("{action} started a client"), 15, || starts(r) > before);
    std::thread::sleep(Duration::from_millis(1500));
}

/// The launcher ended, and `genie <args>` run in its place as the person or the logon entry runs it.
fn started_as(l: &mut Launcher, r: &Roots, key: &ed25519_dalek::SigningKey, feed: &Feed, args: &[&str]) -> Launcher {
    let _ = l.child.kill();
    let _ = l.child.wait();
    let _ = std::fs::remove_file(r.runtime_dir().join("launcher.json"));
    let err = std::fs::File::create(r.data.join("started-as-stderr.log")).unwrap();
    let child = launcher_reading(r, key, feed, None, &[]).args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(err).spawn().expect("the launcher starts");
    Launcher { child, roots: r.clone() }
}

#[test]
fn opened_from_the_tray_a_new_client_that_ends_at_once_three_times_goes_back_and_it_is_said() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w) = client_applied("u-tray-back");
    client_mode(&r, "fail");
    // Any of the tray's items that opens Genie.
    tray_opens(&r, &mut w, "openGenie");
    tray_opens(&r, &mut w, "openSettings");
    assert_eq!(quick(&r), (true, 2), "each start was a try: {}", state(&r));
    assert_eq!(current(&r, "client"), NEW, "twice is not three times");
    tray_opens(&r, &mut w, "openGenie");
    wait_for("the client went back to previous", 15, || current(&r, "client") == OLD);
    wait_for("it is kept for the window that says it", 5, || client_file(&r).exists());
    let kept: Value = serde_json::from_str(&std::fs::read_to_string(client_file(&r)).unwrap()).unwrap();
    assert_eq!((&kept["from"], &kept["to"]), (&json!(OLD), &json!(NEW)), "{kept}");
}

#[test]
fn opened_from_the_tray_beside_an_open_window_a_good_update_is_not_taken_back() {
    let _one = one_at_a_time();
    let (r, _feed, _l, mut w, window) = client_applied_beside_a_window("u-tray-beside");
    client_mode(&r, "fail");
    tray_opens(&r, &mut w, "openGenie");
    assert_eq!(quick(&r), (true, 1), "CONTROL: an error is a try");
    client_mode(&r, "");
    for _ in 0..3 {
        tray_opens(&r, &mut w, "openGenie");
    }
    assert_eq!((current(&r, "client"), quick(&r)), (json!(NEW), (true, 1)), "{}", state(&r));
    assert!(attached(&mut w).contains(&window), "CONTROL: the window was open all along");
}

#[test]
fn opened_from_the_tray_a_new_client_that_stays_ends_its_trial() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w) = client_applied("u-tray-stays");
    client_mode(&r, "fail");
    tray_opens(&r, &mut w, "openGenie");
    assert_eq!(quick(&r), (true, 1), "CONTROL: an error is a try");
    client_mode(&r, "stay");
    tray_opens(&r, &mut w, "openGenie");
    wait_for("the trial is over", 30, || quick(&r) == (false, 0));
    assert_eq!(current(&r, "client"), NEW);
}

#[test]
fn the_browser_the_tray_starts_itself_is_a_try_when_it_ends_with_an_error() {
    // A computer with no host of its own: the tray starts the browser, no host does.
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-tray-browser");
    let from = base.join("from");
    write_package(&from, &key, &fake_client_package(OLD));
    write_package(&from, &key, &browser_package(OLD));
    let options = InstallOptions { from, profile: Profile::Client, channel: "stable".into(), launcher_build: OLD.into() };
    install_from(&r, &options, &[verifying(&key)]).expect("the fakes install");
    let (_base, r, key, feed, _l, mut w) = apply_new_client(base, r, key);
    write_package(&feed.dir, &key, &browser_package(NEW));
    feed.publish("browser", NEW, false);
    ok(&w.call("launcher.check", json!([])));
    ok(&w.call("launcher.apply", json!([{"track": "browser"}])));
    client_mode(&r, "fail");
    tray_opens(&r, &mut w, "openBrowser");
    assert_eq!(quick(&r), (true, 1), "an error is a try: {}", state(&r));
    client_mode(&r, "");
    tray_opens(&r, &mut w, "openBrowser");
    assert_eq!(quick(&r), (true, 1), "closed by its person it is none");
}

#[test]
fn the_window_a_restart_opens_is_a_try_of_the_new_client() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w) = client_applied("u-restart-try");
    client_mode(&r, "fail");
    ok(&w.call("launcher.restart", json!([])));
    wait_for("Genie was started again", 60, || starts(&r) > 0);
    wait_for("the try is counted", 15, || quick(&r) == (true, 1));
}

#[test]
fn the_window_opened_at_logon_is_a_try_of_the_new_client() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, _w) = client_applied("u-logon-try");
    client_mode(&r, "fail");
    std::fs::write(r.runtime_dir().join("logon.json"), json!({"setting": true, "startMinimized": false}).to_string()).unwrap();
    let _again = started_as(&mut l, &r, &key, &feed, &["--logon"]);
    wait_for("Genie was started at logon", 60, || starts(&r) > 0);
    wait_for("the try is counted", 15, || quick(&r) == (true, 1));
}

#[test]
fn the_window_the_icon_opens_with_no_launcher_running_is_a_try_of_the_new_client() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, _w) = client_applied("u-icon-try");
    client_mode(&r, "fail");
    let _again = started_as(&mut l, &r, &key, &feed, &[]);
    wait_for("Genie was started from the icon", 60, || starts(&r) > 0);
    wait_for("the try is counted", 15, || quick(&r) == (true, 1));
}

#[test]
fn a_host_update_that_brings_the_client_that_went_back_ends_it_with_a_host_running_or_none() {
    for running in [true, false] {
        let _one = one_at_a_time();
        let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready(if running { "u-client-by-host" } else { "u-client-by-host-off" }, &[], None);
        if !running {
            ok(&w.call("launcher.stopHost", json!([])));
        }
        std::fs::write(client_file(&r), json!({"format": 1, "from": OLD, "to": NEW, "at": 7, "why": "closed-as-it-started"}).to_string()).unwrap();
        ok(&w.call("launcher.apply", json!([{"track": "host"}])));
        wait_for("the client came with the host", 60, || current(&r, "client") == NEW);
        wait_for("nothing is left to say of it", 60, || !client_file(&r).exists());
    }
}

#[test]
fn a_client_that_went_back_is_not_said_once_that_build_or_a_later_one_is_in_nor_from_a_file_that_is_not_the_launchers() {
    let (_base, r, _key) = setup("u-client-back-over");
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    std::fs::create_dir_all(r.state_file().parent().unwrap()).unwrap();
    let client_on = |build: &str| {
        let mut st = genie_launcher::state::State::default();
        st.point("client", build, "stable");
        genie_launcher::state::change(&r, "test", |now| Ok(*now = st)).unwrap();
    };
    let start = || {
        let shared = genie_launcher::updates::Shared::default();
        shared.keep_in(&r);
        genie_launcher::updates::restore(&shared, &r);
    };
    let back = json!({"format": 1, "from": OLD, "to": NEW, "at": 7, "why": "closed-as-it-started"});
    let keep = |v: String| std::fs::write(client_file(&r), v).unwrap();
    client_on(OLD);
    keep(back.to_string());
    start();
    assert!(client_file(&r).exists(), "CONTROL: still on the old one, it is kept");
    for build in [NEW, "2026.11.27-1"] {
        client_on(build);
        keep(back.to_string());
        start();
        assert!(!client_file(&r).exists(), "{build} is in");
    }
    // Not as the launcher writes it: it is left alone, and the launcher starts.
    for bad in ["{".to_string(), "7".to_string(), json!({"from": OLD, "to": "words", "at": 7, "why": "closed-as-it-started"}).to_string(), json!({"from": OLD, "to": NEW, "at": 7, "why": "words"}).to_string(), format!("{}{}", back, " ".repeat(5000))] {
        keep(bad.clone());
        start();
        assert_eq!(std::fs::read_to_string(client_file(&r)).ok(), Some(bad), "what the launcher did not write so is left alone");
    }
}

// --- the host: drain, stop, wait for the pid, point, start, restore once; or back ------------------------------------

fn host_update_ready(name: &str, extra: &[(&str, &str)], new_mode: Option<&str>) -> (PathBuf, Roots, ed25519_dalek::SigningKey, Feed, Launcher, Wire, u32) {
    let (base, r, key) = setup(name);
    install_fakes(&r, &key, &base);
    if let Some(mode) = new_mode {
        std::fs::write(r.data.join(format!("fake-host-mode-{NEW}.txt")), mode).unwrap();
    }
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_host_package(NEW));
    feed.publish("host", NEW, false);
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, extra));
    let mut w = Wire::hello(&r);
    let old = ok(&w.call("launcher.ensureHost", json!([])))["pid"].as_u64().unwrap() as u32;
    let check = w.call("launcher.check", json!([]));
    let host = row(ok(&check), "host");
    assert_eq!(host["offer"]["build"], NEW, "{check}");
    assert_eq!(host["state"], "ready", "{check}");
    assert_eq!(host["restartsHost"], true, "{check}");
    assert_eq!(host["withClient"], NEW, "a host update comes with its client: {check}");
    assert_eq!(current(&r, "host"), OLD, "a host update waits for a person's Install");
    assert_eq!(host_pid(&r), Some(old));
    (base, r, key, feed, l, w, old)
}

#[test]
fn a_host_update_drains_stops_waits_for_the_pid_points_starts_and_restores_once() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-host", &[], None);
    let applied = w.call("launcher.apply", json!([{"track": "host"}]));
    ok(&applied);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("the new host restored the agents", 20, || verbs(&r).iter().any(|v| v == "restore"));
    let j = journal(&r);
    let got: Vec<&str> = j.iter().map(|(v, _, _)| v.as_str()).collect();
    assert_eq!(got, vec!["boot", "drain", "stop", "apply-asked", "exit", "boot", "restore"], "{j:?}");
    assert!(j[..5].iter().all(|(_, pid, _)| *pid == old), "the old host drained, stopped and exited: {j:?}");
    let (_, new_pid, boot) = &j[5];
    assert_ne!(*new_pid, old);
    assert!(boot.starts_with(&format!("{NEW} current={NEW} ")), "pointed before it was started: {boot}");
    assert!(boot.ends_with("prev-alive=false"), "started only once the old pid had gone: {boot}");
    assert!(j[3].2.ends_with("ok"), "the launcher took the host's apply: {j:?}");
    assert_eq!(j[6].1, *new_pid, "the new host restored");
    assert_eq!(current(&r, "host"), NEW);
    assert_eq!(state(&r)["tracks"]["host"]["previous"], OLD);
    assert_eq!(current(&r, "client"), NEW, "the host's client came with it");
    // The swap says it is done once the new host has answered its hello (a moment after it wrote host.json).
    wait_for("the swap said it is done", 20, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] != "starting");
    let updates = ok(&w.call("launcher.updates", json!([]))).clone();
    assert_eq!(updates["hostUpdate"]["phase"], "done", "{updates}");
    assert_eq!(updates["hostUpdate"]["to"], NEW, "{updates}");
}

/// Tynn #1577: the host that goes takes 30 s for the copy of the mail. It ends by itself, and the update goes on: no going back.
#[test]
fn an_update_waits_for_a_host_that_is_long_at_the_copy_of_the_mail() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-slow-mail", &[], None);
    // Read at each request: the running host is the one that is slow.
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "slow-mail").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the new host runs", 120, || host_build(&r).as_deref() == Some(NEW));
    let j = journal(&r);
    assert!(j.iter().any(|(v, pid, _)| v == "exit" && *pid == old), "the old host ended by itself, it was not ended: {j:?}");
    assert!(j.iter().any(|(v, _, rest)| v == "boot" && rest.starts_with(&format!("{NEW} ")) && rest.ends_with("prev-alive=false")), "{j:?}");
    wait_for("the swap said it is done", 20, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] != "starting");
    let updates = ok(&w.call("launcher.updates", json!([]))).clone();
    assert_eq!(updates["hostUpdate"]["phase"], "done", "{updates}");
    assert_eq!(current(&r, "host"), NEW);
}

#[test]
fn a_new_host_that_never_answers_is_ended_and_the_old_one_comes_back_with_the_agents() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-host-back", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("hang"));
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the old build runs again", 60, || host_build(&r).as_deref() == Some(OLD) && host_pid(&r) != Some(old));
    wait_for("the agents were restored", 20, || verbs(&r).iter().any(|v| v == "restore"));
    let j = journal(&r);
    let got: Vec<&str> = j.iter().map(|(v, _, _)| v.as_str()).collect();
    assert_eq!(got, vec!["boot", "drain", "stop", "apply-asked", "exit", "boot", "hang", "boot", "restore"], "{j:?}");
    let hung = j[5].1;
    assert!(j[5].2.starts_with(NEW), "the new build was tried: {j:?}");
    assert!(!pid_alive(hung), "the host that never answered was ended");
    assert!(j[7].2.starts_with(&format!("{OLD} current={OLD} ")), "pointed back before the old one started: {j:?}");
    assert_eq!(j[8].1, j[7].1, "the old build restored the agents, once (the record was not spent by the host that hung)");
    assert_eq!(current(&r, "host"), OLD);
    assert_eq!(current(&r, "client"), OLD, "its client went back with it");
    // The old host restores as it starts; the launcher says that it went back a moment later, once that host has answered.
    wait_for("the swap said that it went back", 20, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] != "rolling-back");
    let updates = ok(&w.call("launcher.updates", json!([]))).clone();
    assert_eq!(updates["hostUpdate"]["phase"], "rolled-back", "{updates}");
    assert_eq!(updates["hostUpdate"]["steps"], json!(["draining", "stopping", "swapping", "starting", "rolling-back", "rolled-back"]), "every step, in order: {updates}");
    let said = updates["hostUpdate"]["said"].as_str().unwrap_or("");
    assert!(said.contains(&format!("so Genie went back to {OLD}.")), "{said}");
    assert!(said.contains("did not answer in time"), "why, in words: {said}");
    assert!(!said.contains("agents are back"), "this host never said its agents run, so the launcher does not either: {said}");
    assert!(said.contains("genie-host.log"), "the host's log is named: {said}");
}

// --- a new host is waited for while it moves, and one the launcher ended is no crash (Tynn #1153) ----------------------

/// The host update applied, and the phase it ended in.
fn swapped(w: &mut Wire) -> Value {
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the swap ended", 60, || matches!(ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"].as_str(), Some("done" | "rolled-back" | "failed")));
    ok(&w.call("launcher.updates", json!([])))["hostUpdate"].clone()
}

fn millis() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64
}

#[test]
fn a_new_host_whose_start_moves_is_waited_for_past_the_bound() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-start-moves", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("slow-start"));
    assert_eq!(swapped(&mut w)["phase"], "done");
    assert_eq!(host_build(&r).as_deref(), Some(NEW));
}

#[test]
fn a_host_from_before_that_updates_its_tools_first_is_waited_for() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-start-updates", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("updates-first"));
    assert_eq!(swapped(&mut w)["phase"], "done");
    assert_eq!(host_build(&r).as_deref(), Some(NEW));
}

#[test]
fn a_start_that_stands_still_or_never_ends_is_ended_and_so_is_one_beside_a_stale_file() {
    let _one = one_at_a_time();
    for (name, mode, extra) in [
        ("u-start-stuck", "stuck-start", ("GENIE_LAUNCHER_HOST_READY_MS", "4000")),
        ("u-start-stale", "hang", ("GENIE_LAUNCHER_HOST_READY_MS", "4000")),
        ("u-start-max", "slow-start", ("GENIE_LAUNCHER_HOST_START_MAX_MS", "4000")),
    ] {
        let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready(name, &[extra], Some(mode));
        if name == "u-start-stale" {
            // Another start's file: begun before this one, its limit still ahead.
            std::fs::write(r.runtime_dir().join("startup-updates.json"), json!({"step": "Updating Codex", "startedAt": millis() - 30_000, "limitMs": 180_000}).to_string()).unwrap();
        }
        let t = std::time::Instant::now();
        assert_eq!(swapped(&mut w)["phase"], "rolled-back", "{name}");
        assert!(t.elapsed() < Duration::from_secs(30), "{name}: bounded ({:?})", t.elapsed());
        assert_eq!(host_build(&r).as_deref(), Some(OLD), "{name}");
    }
}

#[test]
fn the_host_gone_back_to_may_update_its_tools_first_too() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-back-updates", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("hang"));
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "updates-first").unwrap();
    assert_eq!(swapped(&mut w)["phase"], "rolled-back");
    assert_eq!(host_build(&r).as_deref(), Some(OLD));
}

#[test]
fn a_host_ended_for_a_rollback_leaves_the_clean_end_and_the_agents_of_the_one_before_it() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-back-clean", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("spend-and-hang"));
    assert_eq!(swapped(&mut w)["phase"], "rolled-back");
    let marker: Value = serde_json::from_str(&std::fs::read_to_string(r.runtime_dir().join("clean-exit.json")).expect("the marker is back")).unwrap();
    assert_eq!((marker["reason"].as_str(), marker["pid"].as_u64()), (Some("an update is installing"), Some(old as u64)), "the drained host's own: {marker}");
    wait_for("the agents were restored", 20, || verbs(&r).iter().any(|v| v == "restore"));
    let restored = journal(&r).into_iter().find(|(v, _, _)| v == "restore").unwrap().2;
    assert!(restored.contains("Researcher") && restored.contains("Reviewer"), "the drain's record, not what the ended host left: {restored}");
}

#[test]
fn a_new_host_that_crashed_is_still_a_crash() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-back-crash", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("crash-signed"));
    let update = swapped(&mut w);
    assert_eq!(update["phase"], "rolled-back");
    assert!(update["said"].as_str().unwrap_or("").contains("closed as it started"), "{update}");
    assert!(!r.runtime_dir().join("clean-exit.json").exists(), "it ended by itself, before it served: the next host reads a crash");
}

#[test]
fn an_agent_the_ended_host_had_started_is_put_back_on_the_list() {
    let (_base, r, _key) = setup("u-quit-record");
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    let file = |n: &str| r.runtime_dir().join(n);
    std::fs::write(file("running-at-quit.json"), r#"["a","b"]"#).unwrap();
    std::fs::write(file("interrupted-at-quit.json"), r#"["b"]"#).unwrap();
    let kept = genie_launcher::host::QuitRecord::read(&r);
    std::fs::write(file("running-at-quit.json"), r#"["b","c"]"#).unwrap();
    std::fs::write(file("interrupted-at-quit.json"), "[]").unwrap();
    kept.put_back(&r);
    let read = |n: &str| serde_json::from_str::<Value>(&std::fs::read_to_string(file(n)).unwrap()).unwrap();
    assert_eq!(read("running-at-quit.json"), json!(["a", "b", "c"]));
    assert_eq!(read("interrupted-at-quit.json"), json!(["b"]));
    assert!(!file("clean-exit.json").exists(), "no clean end is invented where there was none");
}

#[test]
fn after_a_rollback_each_agents_state_is_what_the_host_says() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-back-truth", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("hang"));
    let says = |v: Value| std::fs::write(r.data.join("fake-activity.json"), v.to_string()).unwrap();
    says(json!({"agents": 3, "agentNames": ["Researcher", "Builder", "Reviewer"]}));
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    says(json!({"agents": 1, "agentNames": ["Researcher"], "restored": [
        {"name": "Researcher", "state": "back"}, {"name": "Builder", "state": "starting"}, {"name": "Reviewer", "state": "not-started"}]}));
    wait_for("the host went back", 60, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "rolled-back");
    let mut now = |want: Value| {
        wait_for(&format!("the states {want}"), 15, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["agents"]["states"].as_array().map(|a| a.iter().map(|s| s["state"].clone()).collect::<Vec<_>>()) == want.as_array().cloned());
        ok(&w.call("launcher.updates", json!([])))["hostUpdate"].clone()
    };
    let one = now(json!(["back", "starting", "not-started"]));
    let said = one["said"].as_str().unwrap_or("");
    assert!(said.contains("1 of your 3 agents is back, 1 is starting, 1 did not start."), "{said}");
    // An older host has no `restored`: who runs is by its names, the rest by whether it is in safe mode.
    says(json!({"agents": 1, "agentNames": ["Researcher"], "safeMode": true}));
    let safe = now(json!(["back", "not-started", "not-started"]));
    assert!(safe["said"].as_str().unwrap_or("").contains("1 of your 3 agents is back, 2 did not start."), "{safe}");
    says(json!({"agents": 1, "agentNames": ["Builder"], "safeMode": false}));
    now(json!(["starting", "back", "starting"]));
    says(json!({"agents": 3, "agentNames": ["Reviewer", "Builder", "Researcher"], "safeMode": false}));
    assert!(now(json!(["back", "back", "back"]))["said"].as_str().unwrap_or("").contains("All 3 of your agents are back."));
}

#[test]
fn while_a_host_update_waits_the_window_is_told_whom_for_at_each_look() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-waits-for", &[], None);
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "slow-drain").unwrap();
    let says = |waiting: Value| {
        let mut v = json!({"agents": 3, "agentNames": ["Researcher", "Builder", "Reviewer"]});
        if !waiting.is_string() {
            v["waitingFor"] = waiting;
        }
        std::fs::write(r.data.join("fake-activity.json"), v.to_string()).unwrap()
    };
    says(Value::Null);
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    let mut look = |want: Value, ready: Value| {
        wait_for(&format!("waiting {want}"), 5, || {
            let a = ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["agents"].clone();
            a["waiting"] == want && a["ready"] == ready
        });
        ok(&w.call("launcher.updates", json!([])))["hostUpdate"].clone()
    };
    look(json!([]), Value::Null);
    says(json!({"names": ["Builder"], "ready": 2}));
    let h = look(json!(["Builder"]), json!(2));
    assert_eq!(h["phase"], "draining", "{h}");
    assert_eq!(h["agents"]["names"], json!(["Researcher", "Builder", "Reviewer"]), "who comes back is still known: {h}");
    // A workspace on its way to another folder (Tynn #1778): it can be cancelled, or not waited for, from this window.
    says(json!({"names": [], "ready": 0, "moving": ["orbit"], "movesCancel": true}));
    let h = look(json!([]), json!(0));
    assert_eq!((&h["agents"]["moving"], &h["agents"]["movesCancel"]), (&json!(["orbit"]), &json!(true)), "{h}");
    for kind in ["cancelMoves", "hostNow"] {
        genie_launcher::updates::end_wait(&r, kind).expect("the host took it");
    }
    let asked: Vec<String> = journal(&r).into_iter().filter(|(v, _, _)| v == "force-drain").map(|(_, _, rest)| rest).collect();
    assert_eq!(asked, ["[\"cancel-moves\"]", "[]"]);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
}

/// A busy host may not answer the one look before the update is asked for (Tynn #1535): the first answer after it tells who is
/// paused, with those the host has stopped already because they were ready, and it is kept for the steps after the wait.
#[test]
fn a_host_that_did_not_answer_at_the_start_is_asked_again_who_is_paused() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-asked-again", &[], None);
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "slow-drain").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    let before = ok(&w.call("launcher.updates", json!([])))["hostUpdate"].clone();
    assert_eq!((&before["phase"], &before["agents"]), (&json!("draining"), &Value::Null), "CONTROL: nothing was answered: {before}");
    let v = json!({"agents": 2, "agentNames": ["Researcher", "Builder"], "waitingFor": {"names": ["Builder"], "ready": 2, "stopped": ["Reviewer"]}});
    std::fs::write(r.data.join("fake-activity.json"), v.to_string()).unwrap();
    wait_for("who is paused is known", 5, || {
        let a = ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["agents"].clone();
        a["names"] == json!(["Researcher", "Builder", "Reviewer"]) && a["count"] == 3 && a["waiting"] == json!(["Builder"]) && a["ready"] == 2
    });
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    let after = ok(&w.call("launcher.updates", json!([])))["hostUpdate"].clone();
    assert_eq!(after["agents"]["names"], json!(["Researcher", "Builder", "Reviewer"]), "and after the wait: {after}");
}

// --- the launcher's own update: the pipe handed over, or the old one kept ---------------------------------------------

/// The licence and notices beside the launcher (Tynn #1202): a self-update replaces Genie.exe alone, so the new launcher puts
/// its own beside it, once the old one has gone.
#[test]
fn the_licence_and_notices_beside_the_launcher_become_the_new_builds() {
    let base = temp_dir("u-notices");
    let (from, to) = (base.join("build"), base.join("beside"));
    std::fs::create_dir_all(&from).unwrap();
    std::fs::create_dir_all(&to).unwrap();
    for f in genie_launcher::notices::FILES {
        std::fs::write(from.join(f), format!("new {f}")).unwrap();
    }
    std::fs::write(to.join("LICENSE"), "old").unwrap();
    std::fs::write(to.join("Genie.exe"), "the program").unwrap();
    assert_eq!(genie_launcher::notices::refresh(&from, &to), Vec::<String>::new());
    for f in genie_launcher::notices::FILES {
        assert_eq!(std::fs::read_to_string(to.join(f)).unwrap_or_default(), format!("new {f}"));
    }
    assert_eq!(std::fs::read_to_string(to.join("Genie.exe")).unwrap(), "the program");
    assert_eq!(std::fs::read_dir(&to).unwrap().count(), 4, "nothing else is left there");
    // One the build does not hold leaves the old one; one that cannot be put there is said, and the others are still put.
    std::fs::remove_file(from.join("NOTICE")).unwrap();
    std::fs::write(from.join("LICENSE"), "newer").unwrap();
    std::fs::write(from.join("THIRD-PARTY-NOTICES"), "newer").unwrap();
    std::fs::remove_file(to.join("LICENSE")).unwrap();
    std::fs::create_dir_all(to.join("LICENSE").join("in-the-way")).unwrap();
    let said = genie_launcher::notices::refresh(&from, &to);
    assert_eq!(said.len(), 1, "{said:?}");
    assert!(said[0].contains("LICENSE"), "{said:?}");
    assert_eq!(std::fs::read_to_string(to.join("NOTICE")).unwrap(), "new NOTICE");
    assert_eq!(std::fs::read_to_string(to.join("THIRD-PARTY-NOTICES")).unwrap(), "newer");
}

/// The launcher as installed, run from there: on Linux `<code>/launcher/<OLD>/genie` (with `~/.local/bin/genie` in the
/// test's own home), on Windows a copy standing for the NSIS folder's Genie.exe.
fn installed_launcher(base: &Path, r: &Roots, key: &ed25519_dalek::SigningKey) -> PathBuf {
    let me = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
    if cfg!(windows) {
        let nsis = base.join("nsis");
        std::fs::create_dir_all(&nsis).unwrap();
        let exe = nsis.join("Genie.exe");
        std::fs::write(&exe, me).unwrap();
        exe
    } else {
        // The CLI's install reads every track of its profile from the folder: the fakes, and this launcher.
        let from = base.join("launcher-from");
        write_package(&from, key, &fake_host_package(OLD));
        write_package(&from, key, &fake_client_package(OLD));
        write_package(&from, key, &browser_package(OLD));
        write_package(&from, key, &Package::new("launcher", OLD, vec![(launcher_executable_name().into(), me)]));
        let out = run(genie_in(r, key).env("HOME", base.join("home")).env_remove("XDG_DATA_HOME").args(["install", "--profile", "both", "--yes", "--from"]).arg(&from));
        assert!(out.status.success(), "{}", text(&out));
        r.code.join("launcher").join(OLD).join("genie")
    }
}

fn self_update_ready(name: &str, program_bytes: Vec<u8>, extra: &[(&str, &str)]) -> (PathBuf, Roots, PathBuf, Feed, Launcher, u32) {
    self_update_ready_in(name, program_bytes, extra, |exe| exe.to_path_buf())
}

/// The same, with the launcher that serves run from what `program` makes of the installed one.
fn self_update_ready_in(name: &str, program_bytes: Vec<u8>, extra: &[(&str, &str)], program: impl Fn(&Path) -> PathBuf) -> (PathBuf, Roots, PathBuf, Feed, Launcher, u32) {
    let (base, r, key) = setup(name);
    if cfg!(windows) {
        install_fakes(&r, &key, &base);
    }
    let exe = installed_launcher(&base, &r, &key);
    let feed = Feed::start(&base.join("feed"));
    let mut held = vec![(launcher_executable_name().to_string(), program_bytes)];
    held.extend(genie_launcher::notices::FILES.iter().map(|f| (f.to_string(), format!("{f} of {NEW}").into_bytes())));
    write_package(&feed.dir, &key, &Package::new("launcher", NEW, held));
    feed.publish("launcher", NEW, false);
    let mut c = launcher_reading(&r, &key, &feed, Some(&program(&exe)), extra);
    c.env("HOME", base.join("home")).env_remove("XDG_DATA_HOME");
    let l = start_with(&r, &key, c);
    let old = l.child.id();
    let mut w = Wire::hello(&r);
    let check = w.call("launcher.check", json!([]));
    let row = row(ok(&check), "launcher");
    assert_eq!(row["offer"]["build"], NEW, "{check}");
    assert_eq!(row["state"], "ready", "{check}");
    (base, r, exe, feed, l, old)
}

#[test]
fn a_launcher_self_update_hands_over_the_pipe_and_the_old_one_exits() {
    let _one = one_at_a_time();
    let me = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
    let (base, r, exe, _feed, mut l, old) = self_update_ready("u-self", me, &[]);
    let host = ok(&Wire::hello(&r).call("launcher.ensureHost", json!([])))["pid"].as_u64().unwrap() as u32;
    let mut w = Wire::hello(&r);
    let applied = w.call("launcher.apply", json!([{"track": "launcher"}]));
    ok(&applied);
    wait_for("a new launcher answers in launcher.json", 30, || launcher_pid(&r).map_or(false, |p| p != old && pid_alive(p)));
    wait_for("the old launcher exited", 30, || matches!(l.child.try_wait(), Ok(Some(_))));
    let new = launcher_pid(&r).unwrap();
    let (_w2, welcome) = Wire::hello_welcome(&r);
    assert_eq!(welcome["pid"], new, "the pipe is the new launcher's: {welcome}");
    assert_eq!(host_pid(&r), Some(host), "the host was not touched");
    assert_eq!(current(&r, "launcher"), NEW);
    if cfg!(windows) {
        assert!(exe.is_file(), "Genie.exe is where every shortcut points");
        wait_for("Genie.exe.old is cleared once the old launcher has gone", 15, || !exe.with_file_name("Genie.exe.old").exists());
        wait_for("the licence and notices beside Genie.exe are the new build's", 15, || {
            genie_launcher::notices::FILES.iter().all(|f| std::fs::read_to_string(exe.with_file_name(f)).map_or(false, |t| t == format!("{f} of {NEW}")))
        });
    } else {
        let link = std::fs::read_link(base.join("home/.local/bin/genie")).expect("~/.local/bin/genie");
        assert_eq!(link, r.code.join("launcher").join(NEW).join("genie"), "the link points at the new build");
        #[cfg(unix)]
        assert_eq!(std::fs::read_link(format!("/proc/{new}/exe")).unwrap(), r.code.join("launcher").join(NEW).join("genie"), "the new launcher runs from its build");
        assert_eq!(state(&r)["tracks"]["launcher"]["previous"], OLD);
    }
}

/// Tynn #1440: the doctor's program is the launcher too, under a name of its own, and could be told to serve.
#[cfg(windows)]
fn the_doctors(exe: &Path) -> PathBuf {
    let copy = exe.with_file_name(genie_launcher::doctor::PROGRAM);
    std::fs::copy(exe, &copy).unwrap();
    copy
}

#[cfg(windows)]
#[test]
fn an_update_asked_of_the_doctors_program_changes_genies_and_not_the_doctors() {
    let _one = one_at_a_time();
    let me = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
    let newer = [me.clone(), b"a newer build".to_vec()].concat();
    let (_base, r, exe, _feed, mut l, old) = self_update_ready_in("u-self-doctor", newer.clone(), &[], the_doctors);
    ok(&Wire::hello(&r).call("launcher.apply", json!([{"track": "launcher"}])));
    wait_for("a new launcher answers in launcher.json", 30, || launcher_pid(&r).map_or(false, |p| p != old && pid_alive(p)));
    wait_for("the old launcher exited", 30, || matches!(l.child.try_wait(), Ok(Some(_))));
    assert!(std::fs::read(&exe).unwrap() == newer, "Genie.exe is the new build");
    assert!(std::fs::read(exe.with_file_name(genie_launcher::doctor::PROGRAM)).unwrap() == me, "the program that ran is as it was");
    assert_eq!(current(&r, "launcher"), NEW);
}

#[cfg(windows)]
#[test]
fn an_update_asked_of_the_doctors_program_brings_genies_back_where_it_is_gone() {
    let _one = one_at_a_time();
    let me = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
    let alone = |exe: &Path| {
        let copy = the_doctors(exe);
        std::fs::remove_file(exe).unwrap();
        copy
    };
    let (_base, r, exe, _feed, mut l, old) = self_update_ready_in("u-self-doctor-alone", me.clone(), &[], alone);
    ok(&Wire::hello(&r).call("launcher.apply", json!([{"track": "launcher"}])));
    wait_for("a new launcher answers in launcher.json", 30, || launcher_pid(&r).map_or(false, |p| p != old && pid_alive(p)));
    wait_for("the old launcher exited", 30, || matches!(l.child.try_wait(), Ok(Some(_))));
    assert!(std::fs::read(&exe).map_or(false, |b| b == me), "Genie.exe is there again");
    assert_eq!(current(&r, "launcher"), NEW);
}

/// And where that new build does not take over, everything is as it was: no Genie.exe that does not work is left there.
#[cfg(windows)]
#[test]
fn an_update_of_the_doctors_program_that_fails_leaves_no_genie_that_was_not_there() {
    let _one = one_at_a_time();
    let alone = |exe: &Path| {
        let copy = the_doctors(exe);
        std::fs::remove_file(exe).unwrap();
        copy
    };
    let (_base, r, exe, _feed, mut l, old) = self_update_ready_in("u-self-doctor-back", fake_bytes(), &[("GENIE_LAUNCHER_HANDOVER_MS", "4000")], alone);
    let was = current(&r, "launcher");
    ok(&Wire::hello(&r).call("launcher.apply", json!([{"track": "launcher"}])));
    wait_for("the new launcher was started", 20, || r.data.join("handover-pid.txt").is_file());
    let new: u32 = std::fs::read_to_string(r.data.join("handover-pid.txt")).unwrap().trim().parse().unwrap();
    wait_for("the new launcher that did not take the pipe was ended", 30, || !pid_alive(new));
    wait_for("what did not take over is not left there", 15, || !exe.exists());
    wait_for("the state is as it was", 15, || current(&r, "launcher") == was);
    assert!(matches!(l.child.try_wait(), Ok(None)), "the launcher that was asked still runs");
    assert_eq!(launcher_pid(&r), Some(old));
    assert!(exe.with_file_name(genie_launcher::doctor::PROGRAM).is_file(), "and its own program is there");
}

#[test]
fn a_new_launcher_that_does_not_take_the_pipe_is_ended_and_the_old_one_kept() {
    let _one = one_at_a_time();
    let (base, r, exe, _feed, mut l, old) = self_update_ready("u-self-back", fake_bytes(), &[("GENIE_LAUNCHER_HANDOVER_MS", "4000")]);
    let before = std::fs::read(&exe).unwrap();
    let was = current(&r, "launcher");
    let mut w = Wire::hello(&r);
    ok(&w.call("launcher.apply", json!([{"track": "launcher"}])));
    wait_for("the new launcher was started", 20, || r.data.join("handover-pid.txt").is_file());
    let new: u32 = std::fs::read_to_string(r.data.join("handover-pid.txt")).unwrap().trim().parse().unwrap();
    wait_for("the new launcher that did not take the pipe was ended", 30, || !pid_alive(new));
    std::thread::sleep(Duration::from_millis(500));
    assert!(matches!(l.child.try_wait(), Ok(None)), "the old launcher is still running");
    assert_eq!(launcher_pid(&r), Some(old), "launcher.json names the old launcher");
    let (mut w2, welcome) = Wire::hello_welcome(&r);
    assert_eq!(welcome["pid"], old, "the old launcher answers the pipe: {welcome}");
    assert_eq!(current(&r, "launcher"), was, "previous is restored");
    let updates = ok(&w2.call("launcher.updates", json!([]))).clone();
    let said = row(&updates, "launcher")["why"].as_str().unwrap_or("").to_string();
    assert!(said.contains("did not take over"), "{updates}");
    if cfg!(windows) {
        assert_eq!(std::fs::read(&exe).unwrap(), before, "Genie.exe is the old launcher again");
        assert!(!exe.with_file_name("Genie.exe.old").exists(), "nothing is left beside it");
        assert!(genie_launcher::notices::FILES.iter().all(|f| !exe.with_file_name(f).exists()), "nor the notices of the build that was not kept");
    } else {
        let link = std::fs::read_link(base.join("home/.local/bin/genie")).expect("~/.local/bin/genie");
        assert_eq!(link, r.code.join("launcher").join(OLD).join("genie"), "the link points at the old build again");
    }
}

// --- Tynn #1129: a host update is never left half done ------------------------------------------------------------
//
// On the owner's Windows machine "Update all" left the client, the browser and the launcher on the new round and the host
// on the old one. The launcher's own update handed over while the host was still draining: the old launcher went, and
// with it the host's swap; the new launcher had not checked yet, so the host's question after its drain ("is my update
// still ready?") was answered no, and the host stayed old with nothing said.

/// A host update and a launcher update ready at once: the launcher as installed, the old host draining slowly.
fn host_and_launcher_ready(name: &str, host_mode: &str) -> (PathBuf, Roots, Feed, Launcher, Wire, u32, u32) {
    let me = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
    everything_ready(name, host_mode, me, &[])
}

/// The same, with the new launcher's program and what the old one is started with.
fn everything_ready(name: &str, host_mode: &str, new_launcher: Vec<u8>, extra: &[(&str, &str)]) -> (PathBuf, Roots, Feed, Launcher, Wire, u32, u32) {
    let (base, r, key) = setup(name);
    if cfg!(windows) {
        install_fakes(&r, &key, &base);
    }
    let exe = installed_launcher(&base, &r, &key);
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), host_mode).unwrap();
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &Package::new("launcher", NEW, vec![(launcher_executable_name().into(), new_launcher)]));
    feed.publish("launcher", NEW, false);
    write_package(&feed.dir, &key, &fake_host_package(NEW));
    feed.publish("host", NEW, false);
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let mut c = launcher_reading(&r, &key, &feed, Some(&exe), extra);
    c.env("HOME", base.join("home")).env_remove("XDG_DATA_HOME");
    let l = start_with(&r, &key, c);
    let old_launcher = l.child.id();
    let mut w = Wire::hello(&r);
    let old_host = ok(&w.call("launcher.ensureHost", json!([])))["pid"].as_u64().unwrap() as u32;
    let check = w.call("launcher.check", json!([]));
    assert_eq!(row(ok(&check), "host")["state"], "ready", "{check}");
    assert_eq!(row(ok(&check), "launcher")["state"], "ready", "{check}");
    assert_eq!(current(&r, "host"), OLD);
    (base, r, feed, l, w, old_launcher, old_host)
}

#[test]
fn a_launcher_update_asked_while_the_host_drains_waits_for_the_hosts_swap_and_both_end_new() {
    let _one = one_at_a_time();
    let (_base, r, _feed, mut l, mut w, old_launcher, old_host) = host_and_launcher_ready("u-host-then-self", "slow-drain");
    // Asked of the host itself, as a Genie window's own update does it (the launcher asks for its own update first, Tynn #1234).
    genie_launcher::host::call(&r, "engine.updates", json!(["install", [{"from": "window"}]]), Duration::from_secs(30)).expect("the host took the update");
    wait_for("the host drains", 15, || verbs(&r).iter().any(|v| v == "drain"));
    // The launcher's own is asked for now: the host is still draining.
    let asked = w.call("launcher.apply", json!([{"track": "launcher"}]));
    ok(&asked);
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(launcher_pid(&r), Some(old_launcher), "the launcher did not hand over in the middle of the host's update: {asked}");
    assert!(matches!(l.child.try_wait(), Ok(None)), "the launcher that is swapping the host is still running");
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("then the launcher handed over", 60, || launcher_pid(&r).map_or(false, |p| p != old_launcher && pid_alive(p)));
    let j = journal(&r);
    let got: Vec<&str> = j.iter().map(|(v, _, _)| v.as_str()).collect();
    assert!(!got.contains(&"not-ready"), "the host's update was still ready after its drain: {j:?}");
    assert!(j.iter().any(|(v, pid, rest)| v == "apply-asked" && *pid == old_host && rest.ends_with("ok")), "the launcher took the host's swap: {j:?}");
    assert_eq!(current(&r, "host"), NEW, "the host is on the new build");
    assert_eq!(current(&r, "client"), NEW, "with its client");
    assert_eq!(current(&r, "launcher"), NEW, "and the launcher after it");
}

#[test]
fn a_window_only_install_the_hosts_updater_still_reads_as_installing_does_not_hold_the_launchers_update() {
    // genie-host's updater can read `installing` after a client-only install (it never drained): no host update is in
    // flight, so the launcher's own update hands over at once, as it always did.
    let _one = one_at_a_time();
    let me = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
    let (_base, r, _exe, _feed, mut l, old) = self_update_ready("u-self-client-only", me, &[]);
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "client-only-installing").unwrap();
    ok(&Wire::hello(&r).call("launcher.ensureHost", json!([])));
    let applied = Wire::hello(&r).call("launcher.apply", json!([{"track": "launcher"}]));
    assert_eq!(ok(&applied)["handingOver"], true, "{applied}");
    wait_for("a new launcher answers in launcher.json", 30, || launcher_pid(&r).map_or(false, |p| p != old && pid_alive(p)));
    wait_for("the old launcher exited", 30, || matches!(l.child.try_wait(), Ok(Some(_))));
    assert_eq!(current(&r, "launcher"), NEW);
}

#[test]
fn a_host_that_gives_up_after_its_drain_is_said_on_the_host_row_and_can_be_asked_again() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-host-gives-up", &[], None);
    // The old host, asked to install, drains and then finds its update no longer ready (read when its install starts).
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "refuse-after-drain").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the host gave up after its drain", 20, || verbs(&r).iter().any(|v| v == "not-ready"));
    // The Updates window's view (`launcher.updates` with the host's tools, as the window reads it).
    wait_for("the update is no longer said to be in progress", 20, || {
        let v = ok(&w.call("launcher.updates", json!([]))).clone();
        v["hostUpdate"]["phase"] == "failed"
    });
    let v = ok(&w.call("launcher.updates", json!([]))).clone();
    let host = row(&v, "host");
    assert_eq!(host["state"], "ready", "the update is still there to try again: {v}");
    let why = host["applyFailed"]["why"].as_str().unwrap_or("");
    assert!(why.contains("no longer ready"), "the host's own words: {v}");
    assert!(why.contains(OLD), "which part failed: the host is still on {OLD}: {v}");
    assert!(host["applyFailed"]["at"].as_u64().unwrap_or(0) > 0, "each failure is stamped: {v}");
    assert_eq!(current(&r, "host"), OLD);
    assert_eq!(host_pid(&r), Some(old), "the old host is still running, nothing was stopped");
}

// --- Tynn #1532: a host build that is here and that the feed does not answer for ---------------------------------------------

/// `host_update_ready`, its host taking 4 s to drain: a check asked in that time is the one the host asks for itself.
fn asked_of_a_slow_host(name: &str) -> (PathBuf, Roots, ed25519_dalek::SigningKey, Feed, Launcher, Wire, u32) {
    let all = host_update_ready(name, &[], None);
    std::fs::write(all.1.data.join(format!("fake-host-mode-{OLD}.txt")), "slow-drain").unwrap();
    all
}

fn drains(w: &mut Wire) {
    wait_for("the host drains", 20, || ok(&w.call("launcher.updates", json!([{"tools": false}])))["hostUpdate"]["phase"] == "draining");
}

fn brings_new(w: &mut Wire) {
    ok(&w.call("launcher.apply", json!([{"all": true, "brought": NEW}])));
    drains(w);
}

#[test]
fn with_the_feed_out_of_reach_a_host_update_that_is_here_goes_on() {
    let _one = one_at_a_time();
    let (_base, r, _key, feed, _l, mut w, _old) = asked_of_a_slow_host("u-host-no-feed");
    feed.stop_answering();
    assert_ne!(w.call("launcher.check", json!([{"tools": false}]))["ok"], true, "nobody asked for it: the feed's failure is said");
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    drains(&mut w);
    let v = ok(&w.call("launcher.check", json!([{"tools": false}]))).clone();
    assert_eq!((row(&v, "host")["state"].as_str(), row(&v, "host")["offer"]["build"].as_str()), (Some("ready"), Some(NEW)), "{v}");
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
}

#[test]
fn a_host_build_the_feed_has_withdrawn_is_refused_when_asked_for_from_inside_genie() {
    let _one = one_at_a_time();
    let (_base, r, _key, feed, _l, mut w, old) = asked_of_a_slow_host("u-host-withdrawn");
    feed.withdraw();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    drains(&mut w);
    let v = ok(&w.call("launcher.check", json!([{"tools": false}]))).clone();
    assert_eq!(v["hostUpdate"]["phase"], "draining", "CONTROL: asked while the host is at it: {v}");
    assert_eq!(row(&v, "host")["state"], "up-to-date", "{v}");
    wait_for("the host finds it no longer ready", 20, || verbs(&r).iter().any(|v| v == "not-ready"));
    assert_eq!((current(&r, "host"), host_pid(&r)), (json!(OLD), Some(old)), "nothing was stopped");
}

#[test]
fn a_host_build_an_installer_brought_goes_on_though_the_feed_does_not_name_it() {
    let _one = one_at_a_time();
    let (_base, r, _key, feed, _l, mut w, _old) = asked_of_a_slow_host("u-host-brought");
    feed.withdraw();
    brings_new(&mut w);
    let v = ok(&w.call("launcher.check", json!([{"tools": false}]))).clone();
    assert_eq!((row(&v, "host")["state"].as_str(), row(&v, "host")["offer"]["build"].as_str()), (Some("ready"), Some(NEW)), "{v}");
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    assert_eq!(current(&r, "host"), NEW);
}

#[test]
fn a_file_of_that_build_changed_during_the_drain_is_found_before_the_swap_and_the_host_of_before_comes_back() {
    let _one = one_at_a_time();
    let (_base, r, _key, feed, _l, mut w, _old) = asked_of_a_slow_host("u-host-changed");
    feed.withdraw();
    brings_new(&mut w);
    ok(&w.call("launcher.check", json!([{"tools": false}])));
    // Of the client it brings, no program, and as long as it was: only every file's hash finds it.
    let dir = r.build_dir(Track::Client, NEW).unwrap();
    let file = "resources/build.txt";
    let mut bytes = std::fs::read(dir.join(file)).unwrap();
    bytes[0] ^= 1;
    std::fs::write(dir.join(file), bytes).unwrap();
    wait_for("the swap was asked for", 20, || verbs(&r).iter().any(|v| v == "apply-asked"));
    wait_for("it is said", 40, || ok(&w.call("launcher.updates", json!([{"tools": false}])))["hostUpdate"]["phase"] == "failed");
    let v = ok(&w.call("launcher.updates", json!([{"tools": false}]))).clone();
    assert!(v["hostUpdate"]["said"].as_str().unwrap().contains(file), "{v}");
    wait_for("the host of before runs again", 60, || host_build(&r).as_deref() == Some(OLD) && host_pid(&r).map_or(false, pid_alive));
    assert_eq!(current(&r, "host"), OLD);
}

#[test]
fn the_host_that_is_swapped_in_is_the_one_that_was_asked_for_and_not_a_newer_one_that_came_meanwhile() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, _l, mut w, _old) = asked_of_a_slow_host("u-host-exactly");
    feed.withdraw();
    brings_new(&mut w);
    ok(&w.call("launcher.check", json!([{"tools": false}])));
    write_package(&feed.dir, &key, &fake_host_package(NEWER));
    genie_launcher::install::stage_from(&r, &feed.dir, Track::Host, "stable", genie_launcher::LAUNCHER_BUILD, &[key.verifying_key()]).unwrap();
    assert!(!verbs(&r).iter().any(|v| v == "apply-asked"), "CONTROL: it came before the swap");
    wait_for("a new host runs", 60, || host_build(&r).map_or(false, |b| b != OLD));
    assert_eq!((host_build(&r).as_deref(), current(&r, "host")), (Some(NEW), json!(NEW)));
}

#[test]
fn a_launcher_that_has_not_checked_yet_lists_a_host_build_already_made_ready_as_ready() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, _w, _old) = host_update_ready("u-host-new-launcher", &[], None);
    // A launcher started again (a hand-over, a restart): its rows are empty until its first check, 90 s on.
    let _ = l.child.kill();
    let _ = l.child.wait();
    wait_for("the launcher is gone", 15, || launcher_pid(&r).map_or(true, |p| !pid_alive(p)));
    let _l2 = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    let v = ok(&w.call("launcher.updates", json!([{"tools": false}]))).clone();
    let host = row(&v, "host");
    assert_eq!(host["state"], "ready", "the host build it verified and made ready is ready: {v}");
    assert_eq!(host["offer"]["build"], NEW, "{v}");
}

#[test]
fn a_host_update_opens_genie_again_when_a_window_was_open_on_the_new_client() {
    // Under the launcher a window leaves when the host installs (src/core/quit.ts installQuit): the launcher swaps the
    // host, then opens Genie again, on the client the host came with (the owner: "drain and swap the host, then refresh
    // the UI"). The fake client stays attached until it is ended here, as the real one exits on the install.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-host-window", &[], None);
    std::fs::write(r.data.join("fake-client-mode.txt"), "stay").unwrap();
    let window = ok(&w.call("launcher.openWindow", json!([])))["pid"].as_u64().unwrap() as u32;
    wait_for("the window attached", 15, || ok(&w.call("launcher.status", json!([])))["clients"].as_array().map_or(false, |c| c.iter().any(|p| p == window)));
    std::fs::write(r.data.join("fake-client-mode.txt"), "").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    kill(window);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("Genie was opened again", 30, || std::fs::read_to_string(r.data.join("client-env.txt")).map(|t| t.lines().count() >= 2).unwrap_or(false));
    let env = std::fs::read_to_string(r.data.join("client-env.txt")).unwrap();
    let last = env.lines().last().unwrap();
    assert!(last.starts_with("--open-window"), "{last}");
    let new_dir = r.code.join("client").join(NEW).display().to_string();
    assert!(last.contains(&new_dir), "on the client the host came with ({new_dir}): {last}");
    assert!(last.contains(&format!("hostBuild={NEW}")), "linked to the new host: {last}");
}

#[test]
fn a_host_update_with_no_window_open_opens_none() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-host-nowindow", &[], None);
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("the swap said it is done", 20, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "done");
    std::thread::sleep(Duration::from_secs(2));
    assert!(!r.data.join("client-args.txt").exists(), "nobody had Genie open, so it is not opened");
}

#[test]
fn a_client_windows_updates_pill_opens_the_launchers_updates_window() {
    // The title bar's "Updates (N)" under the launcher (src/core/update-chip.ts) asks the host, which asks the launcher:
    // `launcher.openUpdates` is answered (its window opens once the answer is sent; with no window loop here, Genie opens
    // at its Settings instead, as the tray's Updates does).
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-open");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    let v = w.call("launcher.openUpdates", json!([]));
    assert_ne!(v["code"], "unsupported", "{v}");
    assert_eq!(ok(&v)["opening"], true, "{v}");
}

// --- Tynn #1129, what was left of issue #815: the swap in the launcher's hand-over, the failure a restart forgot, and
// the window that did not come back ------------------------------------------------------------------------------------

/// The launcher ended, as a crash or the owner's own restart ends it, and started again on the same roots.
fn launcher_again(l: &mut Launcher, r: &Roots, key: &ed25519_dalek::SigningKey, feed: &Feed) -> (Launcher, Wire) {
    let _ = l.child.kill();
    let _ = l.child.wait();
    wait_for("the launcher is gone", 15, || launcher_pid(r).map_or(true, |p| !pid_alive(p)));
    let _ = std::fs::remove_file(r.runtime_dir().join("launcher.json"));
    let again = start_with(r, key, launcher_reading(r, key, feed, None, &[]));
    let w = Wire::hello(r);
    (again, w)
}

#[test]
fn a_swap_asked_while_the_launcher_hands_over_is_told_so_and_not_taken() {
    // The old launcher still answers the links it has while the new one comes up. A swap it accepted there was lost: it
    // exits once the new one answers, and nobody starts the new host.
    let _one = one_at_a_time();
    let (_base, r, _exe, _feed, l, _old) = self_update_ready("u-swap-in-handover", fake_bytes(), &[("GENIE_LAUNCHER_HANDOVER_MS", "6000")]);
    let mut host_link = Wire::hello(&r);
    ok(&Wire::hello(&r).call("launcher.apply", json!([{"track": "launcher"}])));
    wait_for("the new launcher was started", 20, || r.data.join("handover-pid.txt").is_file());
    let asked = host_link.call("launcher.apply", json!([{"track": "host", "afterPid": 999_999_999u32}]));
    assert_eq!(asked["ok"], false, "a launcher that is leaving takes no swap: {asked}");
    assert_eq!(asked["code"], "handing-over", "and says so, for the host to ask the next one: {asked}");
    // The one it started never takes the pipe here: the old launcher ends it, and this test leaves nothing running.
    let new: u32 = std::fs::read_to_string(r.data.join("handover-pid.txt")).unwrap().trim().parse().unwrap();
    wait_for("the new launcher that did not take the pipe was ended", 30, || !pid_alive(new));
    drop(l);
}

#[test]
fn a_swap_asked_twice_is_one_swap() {
    // The host asks again when the link closed before the answer: the first ask may have been taken.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-swap-twice", &[], None);
    let ask = json!([{"track": "host", "afterPid": old}]);
    ok(&w.call("launcher.apply", ask.clone()));
    ok(&Wire::hello(&r).call("launcher.apply", ask));
    kill(old);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("the swap ended", 20, || matches!(ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"].as_str(), Some("done" | "failed")));
    std::thread::sleep(Duration::from_secs(2));
    let v = ok(&w.call("launcher.updates", json!([]))).clone();
    assert_eq!(v["hostUpdate"]["phase"], "done", "one swap, and nothing failed after it: {v}");
}

/// Tynn #1684: the old host saves a copy of the mail before it goes, which can take a minute on a busy disk. What it says of that is
/// in the update window, and gone with the host.
#[test]
fn while_the_old_host_stops_the_update_says_what_it_is_at() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-swap-says", &[], None);
    let says = |pid: u32, words: &str| std::fs::write(r.runtime_dir().join("host-stopping.json"), json!({"pid": pid, "step": "mail", "remaining": 9, "at": 0, "said": words}).to_string()).unwrap();
    says(old + 1, "Another host's words.");
    ok(&w.call("launcher.apply", json!([{"track": "host", "afterPid": old}])));
    wait_for("the old host is waited for", 20, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "stopping");
    std::thread::sleep(Duration::from_millis(600));
    assert!(ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["said"].is_null(), "what another process left there is not said");
    says(old, "Saving a copy of the agents' mail.");
    wait_for("its words are said", 10, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["said"] == "Saving a copy of the agents' mail.");
    kill(old);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("the swap ended", 20, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "done");
    assert_ne!(ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["said"], "Saving a copy of the agents' mail.");
}

// --- an update taken and not carried out: one host runs in the end, and says who is back (Tynn #1146) ---------------------

/// The swap as a host asks it while it still runs everything: its agents and sites stop after the launcher's yes.
fn taken(w: &mut Wire, r: &Roots, old: u32) {
    std::fs::write(r.data.join("fake-activity.json"), json!({"agents": 2, "agentNames": ["Researcher", "Reviewer"], "safeMode": false}).to_string()).unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host", "afterPid": old, "stillRuns": true}])));
}

/// How often a host was started.
fn boots(r: &Roots) -> usize {
    verbs(r).iter().filter(|v| *v == "boot").count()
}

fn ended(w: &mut Wire, phase: &str) -> Value {
    wait_for(&format!("the update is {phase}"), 60, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == phase);
    ok(&w.call("launcher.updates", json!([])))["hostUpdate"].clone()
}

#[test]
fn a_swap_that_could_not_go_well_is_refused_while_the_host_still_runs_everything() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-taken-no", &[], None);
    let ask = json!([{"track": "host", "afterPid": old, "stillRuns": true}]);
    // Nobody after this launcher would know of it.
    let blocked = r.runtime_dir().join("host-update.json.tmp");
    std::fs::create_dir_all(&blocked).unwrap();
    let no = w.call("launcher.apply", ask.clone());
    assert!(no["ok"] == false && no["reason"].as_str().unwrap_or("").contains("could not write down"), "{no}");
    std::fs::remove_dir(&blocked).unwrap();
    let away = r.data.join("the-new-host");
    std::fs::rename(r.build_dir(Track::Host, NEW).unwrap(), &away).unwrap();
    let no = w.call("launcher.apply", ask.clone());
    assert!(no["ok"] == false && no["reason"].as_str().unwrap_or("").contains("No host update is ready"), "{no}");
    std::thread::sleep(Duration::from_secs(1));
    assert!(pid_alive(old) && boots(&r) == 1, "the host goes on");
    assert_ne!(ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"], "stopping");
    // CONTROL: with both back it is taken.
    std::fs::rename(&away, r.build_dir(Track::Host, NEW).unwrap()).unwrap();
    ok(&w.call("launcher.apply", ask));
    kill(old);
    ended(&mut w, "done");
}

#[test]
fn a_build_that_is_gone_when_the_host_stops_ends_on_the_host_of_before() {
    // The old host was still going as the launcher asked for a host: it was found alive, and nobody started one after it.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-taken-gone", &[], None);
    taken(&mut w, &r, old);
    std::fs::remove_dir_all(r.build_dir(Track::Host, NEW).unwrap()).unwrap();
    std::thread::sleep(Duration::from_secs(3));
    assert_eq!(host_pid(&r), Some(old), "the host that stops is left to stop");
    kill(old);
    let said = ended(&mut w, "failed")["said"].as_str().unwrap_or("").to_string();
    assert!(said.contains(&format!("Genie runs on {OLD} again.")), "that it runs again: {said}");
    assert!(host_build(&r).as_deref() == Some(OLD) && host_pid(&r).map_or(false, |p| p != old));
    assert_eq!(boots(&r), 2, "one host was started, once: {:?}", journal(&r));
}

#[test]
fn neither_host_starts_and_the_person_reads_what_to_do_and_where_the_log_is() {
    let _one = one_at_a_time();
    for (name, new_mode) in [("u-none-gone", None), ("u-none-both", Some("exit-at-boot"))] {
        let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready(name, &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], new_mode);
        taken(&mut w, &r, old);
        if new_mode.is_none() {
            std::fs::remove_dir_all(r.build_dir(Track::Host, NEW).unwrap()).unwrap();
        }
        std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "exit-at-boot").unwrap();
        kill(old);
        let said = ended(&mut w, "failed")["said"].as_str().unwrap_or("").to_string();
        // Genie's notice cuts it there (launcher-failed-file.ts).
        let (reason, log) = said.split_once(" The host's log: ").expect("the log is named");
        assert!(reason.contains("Open Genie to try again") && !reason.contains("The new host exited"), "{name}: {said}");
        assert!(Path::new(log.trim()).is_file(), "{name}: the log is a file: {log}");
        // And opened again, it comes.
        std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "").unwrap();
        ok(&w.call("launcher.ensureHost", json!([])));
        assert_eq!(host_build(&r).as_deref(), Some(OLD), "{name}");
    }
}

#[test]
fn a_launcher_ended_after_its_yes_is_followed_by_one_that_does_the_swap_by_itself() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, old) = host_update_ready("u-taken-launcher", &[], None);
    taken(&mut w, &r, old);
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    // Nobody asks it: what the first one said yes to is on the disk. A newer version that is ready by then is not the one asked for.
    write_package(&feed.dir, &key, &fake_host_package(NEWER));
    feed.publish("host", NEWER, false);
    write_package(&feed.dir, &key, &fake_client_package(NEWER));
    feed.publish("client", NEWER, false);
    ok(&w2.call("launcher.check", json!([{"tools": false}])));
    std::thread::sleep(Duration::from_secs(2));
    assert!(pid_alive(old) && boots(&r) == 1, "the host that stops is waited for by this one too");
    kill(old);
    assert_eq!(ended(&mut w2, "done")["to"], NEW);
    assert_eq!(host_build(&r).as_deref(), Some(NEW));
    assert_eq!(boots(&r), 2, "{:?}", journal(&r));
}

#[test]
fn a_launcher_started_once_the_host_has_gone_does_the_swap_and_opens_genie_that_was_open() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, old) = host_update_ready("u-taken-both", &[], None);
    client_mode(&r, "stay");
    ok(&w.call("launcher.openWindow", json!([])));
    wait_for("the window is open", 20, || !attached(&mut w).is_empty());
    let windows = || std::fs::read_to_string(r.data.join("client-args.txt")).unwrap_or_default().lines().filter(|a| a.contains("--open-window")).count();
    let before = windows();
    let window = attached(&mut w)[0];
    taken(&mut w, &r, old);
    let _ = l.child.kill();
    let _ = l.child.wait();
    kill(old);
    kill(window);
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    ended(&mut w2, "done");
    assert_eq!(host_build(&r).as_deref(), Some(NEW));
    wait_for("Genie is open again", 30, || windows() == before + 1);
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!((windows(), boots(&r)), (before + 1, 2), "one window and one host");
}

#[test]
fn a_new_host_on_trial_when_the_launcher_ended_still_has_its_way_back() {
    // Pointed at and never up: every opening of Genie started it again, and nothing said that an update had failed.
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, _old) = host_update_ready("u-trial", &[], Some("hang"));
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the new host hangs", 30, || verbs(&r).iter().any(|v| v == "hang"));
    let _ = l.child.kill();
    let _ = l.child.wait();
    let hung = journal(&r).into_iter().find(|(v, _, _)| v == "hang").unwrap().1;
    assert_eq!(current(&r, "host"), NEW, "CONTROL: it is the one that is installed");
    kill(hung);
    std::fs::write(r.data.join(format!("fake-host-mode-{NEW}.txt")), "exit-at-boot").unwrap();
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    let h = ended(&mut w2, "rolled-back");
    assert_eq!((host_build(&r).as_deref(), current(&r, "host"), current(&r, "client")), (Some(OLD), json!(OLD), json!(OLD)));
    assert_eq!(h["steps"], json!(["draining", "stopping", "swapping", "starting", "rolling-back", "rolled-back"]), "what was passed through is known after the restart: {h}");
    assert!(h["said"].as_str().unwrap_or("").contains(&format!("so Genie went back to {OLD}.")), "{h}");
    wait_for("the agents were restored", 20, || verbs(&r).iter().any(|v| v == "restore"));
}

#[test]
fn a_new_host_that_is_still_starting_when_the_launcher_ended_gets_no_second_one_beside_it() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, _old) = host_update_ready("u-trial-slow", &[], Some("slow-start"));
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the new host starts", 30, || boots(&r) == 2);
    std::thread::sleep(Duration::from_secs(1));
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    assert!(host_build(&r).is_none(), "CONTROL: it has not served yet");
    ended(&mut w2, "done");
    assert_eq!((host_build(&r).as_deref(), boots(&r)), (Some(NEW), 2), "{:?}", journal(&r));
}

#[test]
fn a_program_that_has_the_hosts_number_by_now_is_not_waited_for_and_not_ended() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, old) = host_update_ready("u-other-pid", &[], None);
    taken(&mut w, &r, old);
    let _ = l.child.kill();
    let _ = l.child.wait();
    kill(old);
    let file = r.runtime_dir().join("host-update.json");
    let mut v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    assert!(v["hostUpdate"]["swap"]["process"].is_string(), "CONTROL: which process it was is kept: {v}");
    // This test's own.
    v["hostUpdate"]["swap"]["pid"] = json!(std::process::id());
    std::fs::write(&file, v.to_string()).unwrap();
    let _ = std::fs::remove_file(r.runtime_dir().join("host.json"));
    let (_l2, _w2) = launcher_again(&mut l, &r, &key, &feed);
    wait_for("the new host runs", 20, || host_build(&r).as_deref() == Some(NEW));
}

#[test]
fn a_host_that_called_the_update_off_works_on_and_is_never_ended() {
    // The yes may not have reached it. It says so itself, and the launcher asks before it ends anything.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-called-off", &[("GENIE_LAUNCHER_HOST_GONE_MS", "4000")], None);
    let mode = r.data.join(format!("fake-host-mode-{OLD}.txt"));
    std::fs::write(&mode, "calls-off").unwrap();
    // Left of an earlier stop of a process with its number.
    std::fs::write(r.runtime_dir().join("host-stopping.json"), json!({"pid": old, "step": "agents", "remaining": 1, "at": 0}).to_string()).unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the yes was said", 20, || verbs(&r).iter().any(|v| v == "apply-asked"));
    let h = ended(&mut w, "failed");
    std::thread::sleep(Duration::from_secs(5));
    assert!(pid_alive(old) && host_pid(&r) == Some(old) && boots(&r) == 1, "{:?}", journal(&r));
    let said = h["said"].as_str().unwrap_or("");
    assert!(said.contains("took too long") && said.contains(&format!("Genie still runs on {OLD}.")), "{said}");
    // Genie's notice says who came back where "stopping" was passed through (launcher-failed-file.ts): nobody had stopped.
    assert_eq!(h["steps"], json!(["draining", "failed"]), "{h}");
    // Asked again, it goes.
    std::fs::write(&mode, "").unwrap();
    wait_for("the launcher is free again", 30, || w.call("launcher.apply", json!([{"track": "host"}]))["ok"] == true);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
}

#[test]
fn a_host_from_before_that_had_stopped_everything_is_not_left_running_empty() {
    // It asks with all of it stopped and can start none of it again: what its updater says then saves nothing.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-called-off-old", &[("GENIE_LAUNCHER_HOST_GONE_MS", "4000")], None);
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "calls-off-stopped").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("it asked", 20, || verbs(&r).iter().any(|v| v == "apply-asked"));
    ended(&mut w, "done");
    assert!(!pid_alive(old));
    assert_eq!((host_build(&r).as_deref(), boots(&r)), (Some(NEW), 2), "{:?}", journal(&r));
}

#[test]
fn an_update_called_off_while_no_launcher_was_there_is_not_carried_out_later() {
    // The launcher said yes and ended before its answer was there. The person read "not installed", and closed Genie.
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, old) = host_update_ready("u-called-off-later", &[], None);
    let off = r.runtime_dir().join("host-update-called-off.json");
    std::fs::write(&off, json!({"pid": old}).to_string()).unwrap();
    taken(&mut w, &r, old);
    assert!(!off.exists(), "what was left of an earlier process with its number is gone at the yes");
    let _ = l.child.kill();
    let _ = l.child.wait();
    std::fs::write(&off, json!({"pid": old}).to_string()).unwrap();
    kill(old);
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    let h = ended(&mut w2, "failed");
    assert!(h["said"].as_str().unwrap_or("").contains("called off"), "{h}");
    assert_eq!(h["steps"], json!(["failed"]), "{h}");
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!((current(&r, "host"), current(&r, "client"), boots(&r)), (json!(OLD), json!(OLD), 1), "{:?}", journal(&r));
    // And it can be asked again.
    ok(&w2.call("launcher.ensureHost", json!([])));
    assert_eq!(host_build(&r).as_deref(), Some(OLD));
    ok(&w2.call("launcher.check", json!([{"tools": false}])));
    ok(&w2.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
}

#[test]
fn a_host_that_stops_is_waited_for_while_its_stop_moves_and_ended_once_it_stands_still() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, old) = host_update_ready("u-taken-slow", &[("GENIE_LAUNCHER_HOST_GONE_MS", "4000")], None);
    taken(&mut w, &r, old);
    let moves = |left: u32| std::fs::write(r.runtime_dir().join("host-stopping.json"), json!({"pid": old, "step": "processes", "remaining": left, "at": 0}).to_string()).unwrap();
    for left in (0..10).rev() {
        moves(left);
        std::thread::sleep(Duration::from_secs(1));
        assert!(pid_alive(old), "ended while it still moved, {left} left");
    }
    let _ = std::fs::remove_file(r.runtime_dir().join("clean-exit.json"));
    wait_for("the one that stands still is ended", 15, || !pid_alive(old));
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    // Ended by the launcher and no crash: with no clean end of it, the host after it starts in safe mode, and nobody comes back.
    let marker: Value = serde_json::from_str(&std::fs::read_to_string(r.runtime_dir().join("clean-exit.json")).expect("its clean end is written")).unwrap();
    assert!(marker["pid"] == old && marker["at"].as_u64().map_or(false, |at| at > 1_000_000) && marker["boot"].is_null(), "as genie-host reads it: {marker}");
}

#[test]
fn a_program_left_over_in_the_old_folder_keeps_its_files_and_neither_way_ends_in_half_a_version() {
    // A version is a folder of its own: the swap writes into none of them, so a file that is held there stops nothing.
    let _one = one_at_a_time();
    for (name, mode, build, phase) in [("u-held-on", None, NEW, "done"), ("u-held-back", Some("hang"), OLD, "rolled-back")] {
        let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready(name, &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], mode);
        let files = |dir: &Path| -> Vec<(PathBuf, u64)> {
            let (mut all, mut dirs) = (Vec::new(), vec![dir.to_path_buf()]);
            while let Some(d) = dirs.pop() {
                for e in std::fs::read_dir(d).unwrap().flatten() {
                    if e.path().is_dir() { dirs.push(e.path()) } else { all.push((e.path(), e.metadata().unwrap().len())) }
                }
            }
            all.sort();
            all
        };
        let dir = r.build_dir(Track::Host, OLD).unwrap();
        let before = files(&dir);
        let held: Vec<std::fs::File> = before.iter().map(|(p, _)| {
            let mut open = std::fs::OpenOptions::new();
            open.read(true);
            // As a program that runs from there holds it: others may read it, nobody may write or remove it.
            #[cfg(windows)]
            std::os::windows::fs::OpenOptionsExt::share_mode(&mut open, 1);
            open.open(p).unwrap()
        }).collect();
        assert_eq!(swapped(&mut w)["phase"], phase, "{name}");
        assert_eq!(host_build(&r).as_deref(), Some(build), "{name}");
        assert_eq!(files(&dir), before, "{name}: the old version is whole");
        assert_eq!(current(&r, "client"), build, "{name}: the client is of the same version");
        drop(held);
    }
}

#[test]
fn a_launcher_started_again_still_says_why_the_host_update_failed_until_it_is_asked_again() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, _old) = host_update_ready("u-failure-kept", &[], None);
    let mode = r.data.join(format!("fake-host-mode-{OLD}.txt"));
    std::fs::write(&mode, "refuse-after-drain").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the failure is said", 20, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "failed");
    let (mut l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    let v = ok(&w2.call("launcher.updates", json!([]))).clone();
    let why = row(&v, "host")["applyFailed"]["why"].as_str().unwrap_or("");
    assert!(why.contains("no longer ready") && why.contains(OLD), "the same words after a restart: {v}");
    // Asked again, and this time it goes: the old failure is gone, and stays gone over another restart.
    std::fs::write(&mode, "").unwrap();
    ok(&w2.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("the swap is done", 20, || ok(&w2.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "done");
    let (_l3, mut w3) = launcher_again(&mut l2, &r, &key, &feed);
    let v = ok(&w3.call("launcher.updates", json!([]))).clone();
    assert!(row(&v, "host")["applyFailed"].is_null() && v["hostUpdate"]["phase"] != "failed", "{v}");
}

#[test]
fn a_launcher_started_again_still_says_the_host_went_back() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, _old) = host_update_ready("u-back-kept", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("hang"));
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the host went back", 90, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "rolled-back");
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    let v = ok(&w2.call("launcher.updates", json!([]))).clone();
    let why = row(&v, "host")["applyFailed"]["why"].as_str().unwrap_or("");
    assert!(why.contains(&format!("went back to {OLD}")), "{v}");
}

#[test]
fn a_failure_kept_over_two_restarts_ends_once_the_host_is_on_that_build() {
    // The host may reach the build another way (the installer run again). A launcher that took the failure up and forgot
    // WHICH build it was for would say it for ever.
    let (_base, r, _key) = setup("u-failure-build");
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    std::fs::create_dir_all(r.state_file().parent().unwrap()).unwrap();
    let file = r.runtime_dir().join("host-update.json");
    let host_on = |build: &str| {
        let mut st = genie_launcher::state::State::default();
        st.point("host", build, "stable");
        genie_launcher::state::change(&r, "test", |now| Ok(*now = st)).unwrap();
    };
    let start = || {
        let shared = genie_launcher::updates::Shared::default();
        shared.keep_in(&r);
        genie_launcher::updates::restore(&shared, &r);
    };
    host_on(OLD);
    std::fs::write(&file, json!({"hostUpdate": {"phase": "failed", "from": OLD, "to": NEW, "said": "why"}, "failed": "why"}).to_string()).unwrap();
    start();
    let kept: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!((kept["failed"].as_str(), kept["hostUpdate"]["to"].as_str()), (Some("why"), Some(NEW)), "still which build it was for: {kept}");
    host_on(NEW);
    start();
    assert!(!file.exists(), "the host is on that build: no failure is left to say");
}

#[test]
fn a_launcher_that_stopped_in_the_middle_of_a_host_update_says_so_when_it_starts_again() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, mut w, old) = host_update_ready("u-died-mid", &[], None);
    std::fs::write(r.data.join(format!("fake-host-mode-{OLD}.txt")), "slow-drain").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the host drains", 15, || verbs(&r).iter().any(|v| v == "drain"));
    // The launcher and the host both go, with the swap never asked.
    let _ = l.child.kill();
    let _ = l.child.wait();
    kill(old);
    let (_l2, mut w2) = launcher_again(&mut l, &r, &key, &feed);
    ok(&w2.call("launcher.ensureHost", json!([])));
    let v = ok(&w2.call("launcher.updates", json!([]))).clone();
    let why = row(&v, "host")["applyFailed"]["why"].as_str().unwrap_or("");
    assert!(why.contains("stopped in the middle") && why.contains(NEW), "{v}");
}

#[test]
fn a_window_whose_link_was_lost_with_an_older_launcher_is_still_opened_again() {
    // The windows of a Genie before this one never attach to a launcher that replaced theirs: the launcher counted none,
    // swapped the host and opened nothing. The window's own pid file (src/core/genie-running.ts) says it is there.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-window-unattached", &[], None);
    let mut window = Command::new(env!("CARGO_BIN_EXE_genie-fake-host")).arg("--handover").arg("1").env("GENIE_HOME", &r.data).spawn().unwrap();
    std::fs::write(r.runtime_dir().join("genie.pid"), json!({"pid": window.id(), "agents": []}).to_string()).unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    let _ = window.kill();
    let _ = window.wait();
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    wait_for("Genie was opened again", 30, || std::fs::read_to_string(r.data.join("client-args.txt")).map_or(false, |t| t.contains("--open-window")));
}

#[test]
fn a_window_that_takes_a_moment_to_leave_is_waited_for_and_then_opened_again() {
    // The window leaves as the launcher takes the swap, not minutes before: it may still be closing when the new host is up.
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-window-slow", &[], None);
    std::fs::write(r.data.join("fake-client-mode.txt"), "stay").unwrap();
    let window = ok(&w.call("launcher.openWindow", json!([])))["pid"].as_u64().unwrap() as u32;
    wait_for("the window attached", 15, || ok(&w.call("launcher.status", json!([])))["clients"].as_array().map_or(false, |c| c.iter().any(|p| p == window)));
    std::fs::write(r.data.join("fake-client-mode.txt"), "").unwrap();
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("the swap is done", 60, || ok(&w.call("launcher.updates", json!([])))["hostUpdate"]["phase"] == "done");
    std::thread::sleep(Duration::from_secs(1));
    kill(window);
    wait_for("Genie was opened again", 30, || std::fs::read_to_string(r.data.join("client-env.txt")).map(|t| t.lines().count() >= 2).unwrap_or(false));
}

// --- Tynn #1232: a newer update is offered, not the last failed one's screen -----------------------------------------------

const NEWER: &str = "2026.11.27-1";

#[test]
fn after_a_rollback_a_newer_host_build_is_offered_and_the_old_failure_is_a_line_on_the_hosts_row() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, _l, mut w, _old) = host_update_ready("u-back-newer", &[("GENIE_LAUNCHER_HOST_READY_MS", "4000")], Some("hang"));
    assert_eq!(swapped(&mut w)["phase"], "rolled-back");
    let v = ok(&w.call("launcher.updates", json!([]))).clone();
    assert_eq!(v["hostUpdate"]["newer"], false, "nothing newer than the one that failed: {v}");
    assert_eq!(row(&v, "host")["applyFailed"]["build"], NEW, "the row says it, with Retry: {v}");
    for p in [fake_host_package(NEWER), fake_client_package(NEWER)] {
        write_package(&feed.dir, &key, &p);
    }
    feed.publish("host", NEWER, false);
    feed.publish("client", NEWER, false);
    ok(&w.call("launcher.check", json!([])));
    let v = ok(&w.call("launcher.updates", json!([]))).clone();
    let host = row(&v, "host");
    assert_eq!((host["state"].as_str(), host["offer"]["build"].as_str()), (Some("ready"), Some(NEWER)), "{v}");
    assert_eq!(v["hostUpdate"]["newer"], true, "{v}");
    assert_eq!(host["earlier"]["build"], NEW, "the old failure is about the old update: {v}");
    assert!(host["applyFailed"].is_null(), "and no reason to say Retry of the new one: {v}");
    assert_eq!(host_build(&r).as_deref(), Some(OLD));
}

#[test]
fn the_went_back_screen_is_dismissed_once_for_every_launcher_after() {
    let (_base, r, _key) = setup("u-back-dismissed");
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    std::fs::create_dir_all(r.state_file().parent().unwrap()).unwrap();
    let mut st = genie_launcher::state::State::default();
    st.point("host", OLD, "stable");
    genie_launcher::state::change(&r, "test", |now| Ok(*now = st)).unwrap();
    let file = r.runtime_dir().join("host-update.json");
    let back = |failed: Value| std::fs::write(&file, json!({"hostUpdate": {"phase": "rolled-back", "from": OLD, "to": NEW, "said": "went back", "at": 7}, "failed": failed}).to_string()).unwrap();
    let start = || {
        let shared = genie_launcher::updates::Shared::default();
        shared.keep_in(&r);
        genie_launcher::updates::restore(&shared, &r);
        shared
    };
    // Not seen yet: the next launcher shows it, and the one after, until a person has dismissed it.
    back(json!("went back"));
    for _ in 0..2 {
        let v = genie_launcher::updates::view_tracks(&start(), &r);
        assert_eq!((v["hostUpdate"]["phase"].as_str(), v["hostUpdate"]["dismissed"].as_bool()), (Some("rolled-back"), None), "{v}");
    }
    start().dismiss_back();
    for _ in 0..2 {
        let v = genie_launcher::updates::view_tracks(&start(), &r);
        assert_eq!((v["hostUpdate"]["phase"].as_str(), v["hostUpdate"]["dismissed"].as_bool()), (Some("rolled-back"), Some(true)), "{v}");
    }
    // Written by a launcher from before, which kept no `failed` of it and showed it at every opening: it was seen.
    back(Value::Null);
    let v = genie_launcher::updates::view_tracks(&start(), &r);
    assert_eq!(v["hostUpdate"]["dismissed"], true, "{v}");
}

// --- Tynn #1234: the launcher always updates first, and the new one does the rest of the one click ---------------------------

/// A new launcher answers, and at that moment the host is still the old one: the launcher was first. (The old host drains for
/// 4 s; in the old order the launcher's update waited for the whole of the host's.)
fn the_launcher_went_first(r: &Roots, l: &mut Launcher, old_launcher: u32) -> u32 {
    wait_for("a new launcher answers", 40, || launcher_pid(r).map_or(false, |p| p != old_launcher && pid_alive(p)));
    assert_eq!(current(r, "host"), OLD, "the host's update had not been done by the old launcher: {:?}", journal(r));
    wait_for("the old launcher exited", 30, || matches!(l.child.try_wait(), Ok(Some(_))));
    launcher_pid(r).expect("the new launcher")
}

fn asked_file(r: &Roots) -> PathBuf {
    r.runtime_dir().join("update-asked.json")
}

#[test]
fn update_all_asked_once_updates_the_launcher_first_and_the_new_one_does_the_rest() {
    let _one = one_at_a_time();
    let (_base, r, _feed, mut l, mut w, old_launcher, old_host) = host_and_launcher_ready("u-all-first", "slow-drain");
    let asked = w.call("launcher.apply", json!([{"all": true}]));
    ok(&asked);
    let new = the_launcher_went_first(&r, &mut l, old_launcher);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    for track in ["launcher", "client", "host"] {
        assert_eq!(current(&r, track), NEW, "{track} ended on the new build after one ask");
    }
    let j = journal(&r);
    assert_eq!(j.iter().filter(|(v, _, _)| v == "drain").count(), 1, "the host was asked once: {j:?}");
    assert!(j.iter().any(|(v, pid, rest)| v == "apply-asked" && *pid == old_host && rest.ends_with("ok")), "and swapped by the launcher that was there: {j:?}");
    assert_eq!(launcher_pid(&r), Some(new), "the launcher that took over did the rest");
    assert!(!asked_file(&r).exists(), "nothing is left asked");
    assert_eq!(asked["value"]["launcherFirst"], NEW, "{asked}");
}

#[test]
fn an_update_of_the_host_alone_is_the_launchers_first_too() {
    let _one = one_at_a_time();
    let (_base, r, _feed, mut l, mut w, old_launcher, _old_host) = host_and_launcher_ready("u-host-first", "slow-drain");
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    the_launcher_went_first(&r, &mut l, old_launcher);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
    assert_eq!((current(&r, "launcher"), current(&r, "client")), (json!(NEW), json!(NEW)));
}

#[test]
fn update_host_in_the_tray_is_the_launchers_first_too() {
    let _one = one_at_a_time();
    let me = std::fs::read(env!("CARGO_BIN_EXE_genie")).unwrap();
    let (_base, r, _feed, mut l, mut w, old_launcher, _old_host) = everything_ready("u-tray-first", "slow-drain", me, &[("GENIE_LAUNCHER_TRAY_PROBE", "1")]);
    ok(&w.call("launcher.trayAct", json!([{"action": "installHostUpdate"}])));
    the_launcher_went_first(&r, &mut l, old_launcher);
    wait_for("the new host runs", 60, || host_build(&r).as_deref() == Some(NEW));
}

#[test]
fn a_launcher_update_that_fails_is_said_on_its_row_and_the_rest_still_updates() {
    // The new launcher never takes the pipe (the fake's --handover): it is ended, and the old one does the rest itself.
    let _one = one_at_a_time();
    let (_base, r, _feed, mut l, mut w, old_launcher, _old_host) = everything_ready("u-first-fails", "", fake_bytes(), &[("GENIE_LAUNCHER_HANDOVER_MS", "3000")]);
    ok(&w.call("launcher.apply", json!([{"all": true}])));
    wait_for("the new launcher was tried", 20, || r.data.join("handover-pid.txt").is_file());
    assert_eq!(current(&r, "host"), OLD, "it was tried before the host");
    wait_for("the new host runs", 90, || host_build(&r).as_deref() == Some(NEW));
    assert!(matches!(l.child.try_wait(), Ok(None)), "the old launcher is still the one");
    assert_eq!(launcher_pid(&r), Some(old_launcher));
    assert_eq!(current(&r, "client"), NEW);
    let v = ok(&Wire::hello(&r).call("launcher.updates", json!([]))).clone();
    let own = row(&v, "launcher");
    assert_eq!((own["state"].as_str(), own["applyFailed"]["build"].as_str()), (Some("ready"), Some(NEW)), "its row offers it again, with why: {v}");
    assert!(own["applyFailed"]["why"].as_str().unwrap_or("").contains("did not take over"), "{v}");
    assert!(!asked_file(&r).exists(), "nothing is left half asked");
    let new: u32 = std::fs::read_to_string(r.data.join("handover-pid.txt")).unwrap().trim().parse().unwrap();
    assert!(!pid_alive(new), "the launcher that did not take over is ended");
}

#[test]
fn a_launcher_started_without_a_hand_over_does_nothing_of_what_was_left_asked() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, mut l, _w, old_host) = host_update_ready("u-asked-left", &[], None);
    genie_launcher::asked::write(&r, l.child.id(), &genie_launcher::asked::Asked { tracks: vec![genie_launcher::layout::Track::Host], window: false }).unwrap();
    assert!(asked_file(&r).is_file());
    let (_again, mut w) = launcher_again(&mut l, &r, &key, &feed);
    assert!(!asked_file(&r).exists(), "it is removed before the launcher answers");
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!((host_pid(&r), current(&r, "host")), (Some(old_host), json!(OLD)), "no host is stopped without a click: {:?}", journal(&r));
    assert_eq!(row(ok(&w.call("launcher.updates", json!([]))), "host")["state"], "ready", "it is still on offer");
}

#[test]
fn what_was_asked_is_only_names_for_the_launcher_that_took_over_and_only_once() {
    use genie_launcher::asked::{read, take, write, Asked, MAX_AGE};
    use genie_launcher::layout::Track;
    let (_base, r, _key) = setup("u-asked-file");
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    let host_and_client = Asked { tracks: vec![Track::Host, Track::Client], window: true };
    write(&r, 7, &host_and_client).unwrap();
    // The client first, then the host, whatever the order asked; removed as it is taken.
    assert_eq!(take(&r, 7), Some(Asked { tracks: vec![Track::Client, Track::Host], window: true }));
    assert!(!asked_file(&r).exists());
    assert_eq!(take(&r, 7), None, "once");
    // Another launcher's: not done, and removed all the same.
    write(&r, 7, &host_and_client).unwrap();
    assert_eq!(take(&r, 8), None);
    assert!(!asked_file(&r).exists());
    // Its age, and a clock that went back.
    let text = |at: u64, tracks: Value| json!({"id": "x", "from": 7, "at": at, "tracks": tracks, "window": false}).to_string();
    let old = MAX_AGE.as_secs();
    assert!(read(&text(1000, json!(["host"])), 7, 1000 + old).is_some());
    assert_eq!(read(&text(1000, json!(["host"])), 7, 1001 + old), None, "too old");
    assert_eq!(read(&text(1001, json!(["host"])), 7, 1000), None, "from the future");
    // Names of tracks and nothing else: no launcher again, no build, no path, no unknown name.
    let got = read(&text(1000, json!(["launcher", "host", "../host", {"track": "client", "build": "2026.01.01-1", "path": "/tmp/x"}, 3])), 7, 1000);
    assert_eq!(got, Some(Asked { tracks: vec![Track::Host], window: false }));
    assert_eq!(read("not json", 7, 1000), None);
}

#[test]
fn an_ask_that_comes_during_the_hand_over_is_kept_with_the_rest() {
    use genie_launcher::asked::take;
    use genie_launcher::layout::Track;
    let (_base, r, _key) = setup("u-asked-joins");
    std::fs::create_dir_all(r.runtime_dir()).unwrap();
    let shared = genie_launcher::updates::Shared::default();
    assert!(shared.ask(&r, &[Track::Client], false), "nobody is at it");
    shared.keep_asked(&r, false).unwrap();
    assert!(!shared.ask(&r, &[Track::Host], false), "the first is still at it");
    assert_eq!(take(&r, std::process::id()).map(|a| a.tracks), Some(vec![Track::Client, Track::Host]));
    // Kept after all: both are this launcher's to do, each once, and the next ask starts afresh.
    shared.unkeep_asked(&r);
    assert_eq!([shared.next_asked(), shared.next_asked(), shared.next_asked()], [Some(Track::Client), Some(Track::Host), None]);
    assert!(shared.ask(&r, &[Track::Host], false));
    assert!(!asked_file(&r).exists(), "with no hand-over nothing is written");
}

#[test]
fn the_launchers_own_check_updates_the_launcher_before_the_rest() {
    let src = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/control.rs")).unwrap().replace("\r\n", "\n");
    let at = src.find("fn auto_check(").expect("auto_check");
    let body = &src[at..at + src[at..].find("\n}\n").unwrap()];
    let (own, rest) = (body.find("self_update(").expect("the launcher's own"), body.find("apply_window(").expect("the client and the browser"));
    assert!(own < rest, "the launcher first");
}

// --- WHAT ONE WRITES, ANOTHER DOES NOT UNDO (Tynn #1445): state.json is read, changed and written by the launcher's
// threads and by other `genie` processes. Each test holds one of them in the code between its read and its write
// (`state::held`), so which goes first is said and never left to a clock. ---

/// Newer than OLD, older than NEW.
const BETWEEN: &str = "2026.11.25-2";

fn hold(r: &Roots, place: &str) {
    std::fs::write(r.data.join(format!("hold-{place}.txt")), b"").unwrap();
}

fn stands_still(r: &Roots, place: &str) {
    wait_for(&format!("CONTROL: held at {place}"), 30, || r.data.join(format!("held-{place}.txt")).exists());
}

/// Let go, and back once it is through (what it writes is written).
fn let_go(r: &Roots, place: &str) {
    std::fs::remove_file(r.data.join(format!("held-{place}.txt"))).unwrap();
    wait_for(&format!("CONTROL: {place} went on"), 30, || r.data.join(format!("went-on-{place}.txt")).exists());
}

/// How many have found the state's lock taken and wait for it.
fn waiting(r: &Roots) -> usize {
    std::fs::read_to_string(r.data.join("state-waits.txt")).unwrap_or_default().lines().count()
}

/// The end of a window of the client on trial being judged, held between the read and the write.
fn judged_and_held(r: &Roots, w: &mut Wire) {
    client_mode(r, "fail");
    hold(r, "watch");
    ok(&w.call("launcher.openWindow", json!([])));
    stands_still(r, "watch");
    assert_eq!(quick(r), (true, 0), "CONTROL: nothing is written yet");
}

/// `genie install` in a process of its own: a client and a browser of `build`.
fn installing(base: &Path, r: &Roots, key: &ed25519_dalek::SigningKey, build: &str) -> std::process::Child {
    let from = base.join(format!("from-{build}"));
    write_package(&from, key, &fake_client_package(build));
    write_package(&from, key, &browser_package(build));
    let piped = std::process::Stdio::piped;
    genie_in(r, key).args(["install", "--profile", "client", "--yes", "--from"]).arg(&from).stdin(std::process::Stdio::null()).stdout(piped()).stderr(piped()).spawn().expect("genie install starts")
}

fn installed(child: std::process::Child) {
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success(), "CONTROL: genie install: {}", text(&out));
}

#[test]
fn two_windows_of_a_client_on_trial_that_end_at_the_same_moment_are_two_tries() {
    let _one = one_at_a_time();
    let (_base, r, _key, _feed, _l, mut w) = client_applied("u-two-ends");
    judged_and_held(&r, &mut w);
    ok(&w.call("launcher.openWindow", json!([])));
    wait_for("CONTROL: the second end is written, or waits for the first", 30, || quick(&r) == (true, 1) || waiting(&r) == 1);
    let_go(&r, "watch");
    wait_for("both ends are counted", 15, || quick(&r) == (true, 2));
    assert_eq!(current(&r, "client"), NEW);
}

/// `track`'s update to `build` applied while a window's end is judged; back when both are through.
fn applied_while_judged(r: &Roots, w: &mut Wire, track: &'static str, build: &str) {
    judged_and_held(r, w);
    let applying = {
        let r = r.clone();
        std::thread::spawn(move || Wire::hello(&r).call("launcher.apply", json!([{"track": track}])))
    };
    wait_for("CONTROL: the update is applied, or waits for the judging", 30, || current(r, track) == build || waiting(r) == 1);
    let_go(r, "watch");
    let answer = applying.join().unwrap();
    assert_eq!(ok(&answer)["build"], build, "CONTROL: it was said to be applied");
}

#[test]
fn a_newer_client_applied_while_a_windows_end_is_judged_stays_applied() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, _l, mut w) = client_applied("u-apply-client");
    write_package(&feed.dir, &key, &fake_client_package(NEWER));
    feed.publish("client", NEWER, false);
    ok(&w.call("launcher.check", json!([])));
    applied_while_judged(&r, &mut w, "client", NEWER);
    assert_eq!(current(&r, "client"), NEWER, "{}", state(&r));
    assert_eq!(quick(&r), (true, 0), "its own trial has just begun");
}

#[test]
fn a_browser_update_applied_while_a_windows_end_is_judged_stays_applied() {
    let _one = one_at_a_time();
    let (_base, r, key, feed, _l, mut w) = client_applied("u-apply-browser");
    write_package(&feed.dir, &key, &browser_package(NEW));
    feed.publish("browser", NEW, false);
    ok(&w.call("launcher.check", json!([])));
    applied_while_judged(&r, &mut w, "browser", NEW);
    assert_eq!(current(&r, "browser"), NEW, "{}", state(&r));
    assert_eq!(quick(&r), (true, 1), "and the end is counted");
}

#[test]
fn what_another_genie_installs_while_a_windows_end_is_judged_stays_installed() {
    let _one = one_at_a_time();
    let (base, r, key, _feed, _l, mut w) = client_applied("u-install-judged");
    judged_and_held(&r, &mut w);
    let child = installing(&base, &r, &key, NEWER);
    wait_for("CONTROL: it is installed, or waits for the judging", 60, || current(&r, "client") == NEWER || waiting(&r) == 1);
    let_go(&r, "watch");
    installed(child);
    assert_eq!((current(&r, "client"), current(&r, "browser")), (json!(NEWER), json!(NEWER)), "{}", state(&r));
}

/// A host update (with its client, NEW) applied while another `genie` installs the client and the browser of `build`: it has
/// checked them and not unpacked them yet. Applying does not wait for the unpacking.
fn host_update_applied_while_installing(name: &str, build: &str) -> (Roots, ed25519_dalek::SigningKey, Feed, Launcher, Wire) {
    let (base, r, key, feed, l, mut w, _old) = host_update_ready(name, &[], None);
    ok(&w.call("launcher.stopHost", json!([])));
    hold(&r, "install");
    let child = installing(&base, &r, &key, build);
    stands_still(&r, "install");
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    assert_eq!((current(&r, "host"), current(&r, "client")), (json!(NEW), json!(NEW)), "CONTROL: applied while the other one still unpacks");
    let_go(&r, "install");
    installed(child);
    (r, key, feed, l, w)
}

#[test]
fn a_host_update_applied_while_another_genie_installs_stays_applied() {
    let _one = one_at_a_time();
    let (r, _key, _feed, _l, _w) = host_update_applied_while_installing("u-install-host", NEWER);
    assert_eq!(current(&r, "host"), NEW, "{}", state(&r));
    assert_eq!((current(&r, "client"), current(&r, "browser")), (json!(NEWER), json!(NEWER)), "and what it installed is in: {}", state(&r));
}

#[test]
fn an_install_never_takes_back_a_newer_build_applied_while_it_unpacked() {
    let _one = one_at_a_time();
    let (r, key, feed, _l, mut w) = host_update_applied_while_installing("u-install-older", BETWEEN);
    assert_eq!(current(&r, "client"), NEW, "{}", state(&r));
    assert_eq!(current(&r, "browser"), BETWEEN, "what was not updated meanwhile is installed: {}", state(&r));
    // That browser runs on the client it came with, which is neither the client's current nor its previous build: the next
    // clean-up of the clients leaves it, and the browser still opens on it.
    let client = |build: &str| r.code.join("client").join(build);
    let stray = client("2026.11.24-1");
    std::fs::create_dir_all(&stray).unwrap();
    write_package(&feed.dir, &key, &fake_client_package(NEWER));
    feed.publish("client", NEWER, false);
    ok(&w.call("launcher.check", json!([])));
    ok(&w.call("launcher.apply", json!([{"track": "client"}])));
    assert_eq!((current(&r, "client"), state(&r)["tracks"]["client"]["previous"].clone()), (json!(NEWER), json!(NEW)), "CONTROL: {}", state(&r));
    assert!(!stray.exists(), "CONTROL: the clients were cleaned up");
    assert!(client(BETWEEN).is_dir(), "the client the browser runs on is kept");
    ok(&w.call("launcher.startBrowser", json!([])));
    let runs = || std::fs::read_to_string(r.data.join("client-env.txt")).unwrap_or_default().lines().any(|l| l.starts_with("--genie-browser |") && l.contains(BETWEEN));
    wait_for("the browser opens on it", 30, runs);
}

#[test]
fn a_host_installed_beside_a_client_updated_meanwhile_runs_with_it() {
    // The pair another `genie` installs is BETWEEN; the client went to NEW while it unpacked. The client stays, the host is
    // pointed at: a client newer than its host, as after any update of the window alone. Never the other way round: a newer
    // host comes with its own client, and a client is not taken back.
    let _one = one_at_a_time();
    let (base, r, key) = setup("u-install-pair");
    install_fakes(&r, &key, &base);
    let feed = Feed::start(&base.join("feed"));
    write_package(&feed.dir, &key, &fake_client_package(NEW));
    feed.publish("client", NEW, false);
    let _l = start_with(&r, &key, launcher_reading(&r, &key, &feed, None, &[]));
    let mut w = Wire::hello(&r);
    ok(&w.call("launcher.check", json!([])));
    hold(&r, "install");
    let from = base.join("pair");
    write_package(&from, &key, &fake_host_package(BETWEEN));
    write_package(&from, &key, &fake_client_package(BETWEEN));
    write_package(&from, &key, &browser_package(BETWEEN));
    let child = genie_in(&r, &key).args(["install", "--profile", "both", "--yes", "--from"]).arg(&from).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).spawn().expect("genie install starts");
    stands_still(&r, "install");
    ok(&w.call("launcher.apply", json!([{"track": "client"}])));
    let_go(&r, "install");
    installed(child);
    assert_eq!((current(&r, "host"), current(&r, "client"), current(&r, "browser")), (json!(BETWEEN), json!(NEW), json!(BETWEEN)), "{}", state(&r));
    let (_host, client) = host_and_staying_client(&r, &mut w);
    assert_eq!(host_build(&r).as_deref(), Some(BETWEEN), "the host runs");
    assert!(attached(&mut w).contains(&client), "and the window beside it");
    let exe = std::fs::read_to_string(r.data.join("client-env.txt")).unwrap();
    assert!(exe.contains(NEW) && exe.contains(&format!("hostBuild={BETWEEN}")), "of its own build, told of that host: {exe}");
    ok(&w.call("launcher.stopHost", json!([])));
}

#[test]
fn an_update_another_genie_has_just_installed_is_not_applied_a_second_time() {
    // Applying has found it ready before the other one has written it down; what is installed is looked at again under the lock.
    let _one = one_at_a_time();
    let (base, r, key, _feed, _l, _w) = client_applied("u-applied-twice");
    hold(&r, "installed");
    let child = installing(&base, &r, &key, NEWER);
    stands_still(&r, "installed");
    let applying = {
        let r = r.clone();
        std::thread::spawn(move || Wire::hello(&r).call("launcher.apply", json!([{"track": "client"}])))
    };
    wait_for("CONTROL: applying waits for the install", 30, || waiting(&r) == 1);
    let_go(&r, "installed");
    installed(child);
    let answer = applying.join().unwrap();
    assert_eq!(answer["ok"], false, "{answer}");
    assert!(answer.to_string().contains("no client update ready"), "{answer}");
    assert_eq!((current(&r, "client"), quick(&r)), (json!(NEWER), (false, 0)), "installed, and not on trial: {}", state(&r));
}

#[test]
fn open_genie_from_the_tray_does_not_wait_for_a_host_that_is_being_swapped() {
    let _one = one_at_a_time();
    let extra = [TRAY[0], ("GENIE_LAUNCHER_HOST_READY_MS", "20000")];
    let (_base, r, _key, _feed, _l, mut w, _old) = host_update_ready("u-tray-swap", &extra, Some("hang"));
    ok(&w.call("launcher.apply", json!([{"track": "host"}])));
    wait_for("CONTROL: the new host stands still as it starts", 60, || verbs(&r).contains(&"hang".to_string()));
    tray_opens(&r, &mut w, "openGenie");
    let v = ok(&w.call("launcher.updates", json!([{"tools": false}]))).clone();
    assert_eq!(v["hostUpdate"]["phase"], "starting", "Genie was opened while the host was still being swapped: {v}");
    wait_for("the old host is back", 60, || host_build(&r).as_deref() == Some(OLD));
}
