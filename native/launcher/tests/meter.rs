//! THE METER (Tynn #1439, src/meter.rs) with real programs, on Windows: it counts the ones that are gone before anybody could look, says
//! whose child each is under a spawn host, and changes nothing for the programs it counts, also when it is ended itself.
#![cfg(windows)]
mod common;

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::time::{Duration, Instant};

const CMD: &str = r"C:\Windows\System32\cmd.exe";

struct Meter {
    child: Child,
    input: Option<ChildStdin>,
    lines: Receiver<Value>,
}
impl Meter {
    fn start() -> Meter {
        let mut child = common::genie().arg("meter").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let (to, lines) = channel();
        let out = child.stdout.take().unwrap();
        std::thread::spawn(move || {
            for l in BufReader::new(out).lines().map_while(Result::ok) {
                let _ = to.send(serde_json::from_str(&l).unwrap());
            }
        });
        Meter { input: child.stdin.take(), child, lines }
    }
    fn say(&mut self, v: Value) {
        writeln!(self.input.as_mut().unwrap(), "{v}").unwrap();
    }
    fn put(&mut self, pid: u32, key: &str, split: bool) -> Value {
        self.say(json!({"put": pid, "key": key, "split": split}));
        self.next(|v| v["put"] == key)
    }
    fn next(&self, want: impl Fn(&Value) -> bool) -> Value {
        let end = Instant::now() + Duration::from_secs(20);
        loop {
            let v = self.lines.recv_timeout(end.saturating_duration_since(Instant::now())).expect("the meter says it within 20 s");
            if want(&v) {
                return v;
            }
        }
    }
    /// The next reading in which this group is as wanted.
    fn group(&mut self, key: &str, want: impl Fn(&Value) -> bool) -> Value {
        self.say(json!({"read": 1}));
        let of = |v: &Value| v["groups"].as_array().and_then(|g| g.iter().find(|g| g["key"] == key).cloned());
        of(&self.next(|v| of(v).is_some_and(|g| want(&g)))).unwrap()
    }
}
impl Drop for Meter {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
/// A shell that does what it is told, line by line.
fn shell() -> (Child, ChildStdin) {
    let mut c = Command::new(CMD).args(["/d", "/q", "/k"]).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    let input = c.stdin.take().unwrap();
    (c, input)
}
/// Ends a shell and all it started, also when the test fails: what is left would hold the output of the test run open.
struct Tree(u32);
impl Drop for Tree {
    fn drop(&mut self) {
        let _ = Command::new(r"C:\Windows\System32\taskkill.exe").args(["/f", "/t", "/pid", &self.0.to_string()]).output();
    }
}
fn ended(g: &Value, name: &str) -> u64 {
    g["ended"].as_array().unwrap().iter().find(|e| e[0].as_str().unwrap().eq_ignore_ascii_case(name)).map_or(0, |e| e[1].as_u64().unwrap())
}

#[test]
fn programs_that_are_gone_at_once_are_counted_by_name() {
    let mut m = Meter::start();
    let (mut sh, mut to) = shell();
    let said = m.put(sh.id(), "a", false);
    assert_eq!((&said["ok"], &said["had"]), (&json!(true), &json!([])));
    writeln!(to, "for /l %i in (1,1,30) do @{CMD} /d /c exit").unwrap();
    let g = m.group("a", |g| g["ended"].as_array().is_some_and(|e| !e.is_empty()) && ended(g, "cmd.exe") + g["missed"].as_u64().unwrap() >= 30);
    // The shell itself, and the thirty.
    assert_eq!(g["started"], 31);
    assert_eq!(g["live"], json!([sh.id()]));
    assert!(g["cpu"].as_f64().unwrap() > 0.0);
    drop(to);
    sh.wait().unwrap();
}

#[test]
fn what_a_program_had_started_before_is_named_and_left_alone() {
    let mut m = Meter::start();
    let (mut sh, mut to) = shell();
    writeln!(to, "{CMD} /d /q /k").unwrap();
    std::thread::sleep(Duration::from_secs(1));
    let said = m.put(sh.id(), "a", false);
    assert_eq!(said["ok"], true);
    assert_eq!(said["had"].as_array().unwrap().len(), 1, "{said}");
    assert_eq!(m.group("a", |_| true)["live"], json!([sh.id()]));
    drop(to);
    sh.wait().unwrap();
}

#[test]
fn a_spawn_hosts_children_are_told_apart_and_the_unclaimed_are_its_own() {
    let mut m = Meter::start();
    // It starts two that stay, each of which starts one that stays, as a spawn host starts terminals.
    let (mut host, mut to) = shell();
    let end = Tree(host.id());
    assert_eq!(m.put(host.id(), "s", true)["ok"], true);
    for _ in 0..2 {
        writeln!(to, "start /b {CMD} /d /c \"{CMD} /d /c ping -n 40 127.0.0.1\"").unwrap();
    }
    m.say(json!({"read": 1}));
    let all = m.next(|v| v["groups"].as_array().is_some_and(|g| g.iter().filter(|g| g["claimed"] == false && g["live"].as_array().unwrap().len() == 3).count() == 2));
    let parts: Vec<&str> = all["groups"].as_array().unwrap().iter().filter(|g| g["claimed"] == false).map(|g| g["key"].as_str().unwrap()).collect();
    let (one, two) = (parts[0].to_string(), parts[1].to_string());
    m.say(json!({"own": "s", "pid": one.rsplit('/').next().unwrap().parse::<u32>().unwrap()}));
    assert_eq!(m.group(&one, |g| g["claimed"] == true)["started"], 3);
    // Nobody asked for the other: with the host itself, after a few seconds.
    let rest = m.group("s/rest", |g| g["live"].as_array().unwrap().len() == 4);
    assert_eq!(rest["started"], 4);
    m.say(json!({"read": 1}));
    let v = m.next(|v| v["groups"].is_array());
    assert!(!v["groups"].as_array().unwrap().iter().any(|g| g["key"] == two.as_str()));
    drop(end);
    drop(to);
    host.wait().unwrap();
}

/// Its key alone, without a child's number: the whole of it goes, and nothing of it is said any more.
#[test]
fn a_spawn_host_that_is_let_go_is_gone() {
    let mut m = Meter::start();
    let (mut host, to) = shell();
    assert_eq!(m.put(host.id(), "s", true)["ok"], true);
    m.group("s/rest", |g| g["live"] == json!([host.id()]));
    m.say(json!({"drop": "s"}));
    m.say(json!({"read": 1}));
    m.next(|v| v["groups"] == json!([]));
    // It runs on, and its key may be used again.
    assert_eq!(host.try_wait().unwrap(), None);
    assert_eq!(m.put(host.id(), "s", true)["ok"], true);
    drop(to);
    host.wait().unwrap();
}

/// Nobody claimed it in time, so it went to the spawn host's own; then somebody did. It has its programs from then on, what it used until
/// then stays where it was said to be, and the answer says so.
#[test]
fn a_child_that_is_claimed_too_late_is_told_apart_from_then_on() {
    let mut m = Meter::start();
    let (mut host, mut to) = shell();
    let end = Tree(host.id());
    assert_eq!(m.put(host.id(), "s", true)["ok"], true);
    // One that is busy for as long as it runs.
    writeln!(to, "start /b {CMD} /d /c \"for /l %i in (1,1,100000000) do @rem\"").unwrap();
    m.say(json!({"read": 1}));
    let v = m.next(|v| v["groups"].as_array().is_some_and(|g| g.iter().any(|g| g["claimed"] == false)));
    let key = v["groups"].as_array().unwrap().iter().find(|g| g["claimed"] == false).unwrap()["key"].as_str().unwrap().to_string();
    let pid: u32 = key.rsplit('/').next().unwrap().parse().unwrap();
    let rest = m.group("s/rest", |g| g["live"].as_array().unwrap().contains(&json!(pid)) && g["cpu"].as_f64().unwrap() > 1000.0);
    m.say(json!({"own": "s", "pid": pid}));
    assert_eq!(m.next(|v| v["own"] == "s")["late"], true);
    let part = m.group(&key, |g| g["live"].as_array().unwrap().contains(&json!(pid)) && g["cpu"].as_f64().unwrap() > 0.0);
    assert!(part["cpu"].as_f64().unwrap() < rest["cpu"].as_f64().unwrap(), "what it used before is not told twice: {part}");
    let after = m.group("s/rest", |g| g["live"] == json!([host.id()]));
    assert!(after["cpu"].as_f64().unwrap() >= rest["cpu"].as_f64().unwrap(), "nor taken back: {after} after {rest}");
    // One that is claimed in time says that too.
    writeln!(to, "start /b ping -n 60 127.0.0.1").unwrap();
    m.say(json!({"read": 1}));
    let v = m.next(|v| v["groups"].as_array().is_some_and(|g| g.iter().any(|g| g["claimed"] == false)));
    let ping = v["groups"].as_array().unwrap().iter().find(|g| g["claimed"] == false).unwrap()["key"].as_str().unwrap().rsplit('/').next().unwrap().parse::<u32>().unwrap();
    m.say(json!({"own": "s", "pid": ping}));
    assert_eq!(m.next(|v| v["own"] == "s" && v["pid"] == ping)["late"], false);
    drop(end);
    drop(to);
    host.wait().unwrap();
}

/// On a busy computer a look takes long and costs no more. Here it is held up for seconds by a reader that does not read.
#[test]
fn a_look_that_was_held_up_is_not_followed_by_a_longer_pause() {
    let mut child = common::genie().arg("meter").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut line = String::new();
    out.read_line(&mut line).unwrap();
    // More than the pipe holds, so that whatever it says next waits; and a question whose answer comes after all of them.
    for _ in 0..100 {
        writeln!(input, "{}", json!({"read": 1})).unwrap();
    }
    writeln!(input, "{}", json!({"put": 0, "key": "mark", "split": false})).unwrap();
    std::thread::sleep(Duration::from_secs(10));
    let (to, lines) = channel();
    std::thread::spawn(move || {
        for l in out.lines().map_while(Result::ok) {
            let _ = to.send(l.starts_with('{') && l.contains("\"mark\"") && l.contains("\"put\""));
        }
    });
    let mut asked = 0;
    while !lines.recv_timeout(Duration::from_secs(20)).expect("it answers once it is read again") {
        asked += 1;
    }
    assert!(asked >= 100, "{asked}");
    // The one that was held up may come after the mark; the next ones come only if it is not followed by minutes of nothing.
    let end = Instant::now() + Duration::from_secs(15);
    let got = (0..3).filter(|_| lines.recv_timeout(end.saturating_duration_since(Instant::now())).is_ok()).count();
    let _ = child.kill();
    let _ = child.wait();
    assert_eq!(got, 3, "readings within 15 s after it was held up");
}

/// THE RULE OF THIS PROGRAM: measuring never ends a program, and none lives longer for it.
#[test]
fn measuring_never_ends_a_program_and_none_lives_longer_for_it() {
    let alive = |pid: u32| String::from_utf8_lossy(&Command::new(r"C:\Windows\System32\tasklist.exe").args(["/fi", &format!("PID eq {pid}"), "/fo", "csv", "/nh"]).output().unwrap().stdout).contains(&format!("\"{pid}\""));
    for how in ["killed", "its input ends"] {
        let mut m = Meter::start();
        let (mut sh, mut to) = shell();
        assert_eq!(m.put(sh.id(), "a", false)["ok"], true);
        writeln!(to, "start /b ping -n 60 127.0.0.1").unwrap();
        let live: Vec<u32> = m.group("a", |g| g["live"].as_array().unwrap().len() == 2)["live"].as_array().unwrap().iter().map(|p| p.as_u64().unwrap() as u32).collect();
        if how == "killed" {
            m.child.kill().unwrap();
        } else {
            m.input = None;
        }
        m.child.wait().unwrap();
        std::thread::sleep(Duration::from_secs(1));
        assert!(live.iter().all(|p| alive(*p)), "{how}: they run on");
        // And it still starts programs.
        let mark = common::temp_dir("meter-after").join("mark.txt");
        writeln!(to, "{CMD} /d /c echo on> \"{}\"", mark.display()).unwrap();
        let end = Instant::now() + Duration::from_secs(10);
        while !mark.exists() && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(mark.exists(), "{how}: it starts programs after it");
        let child = *live.iter().find(|p| **p != sh.id()).unwrap();
        drop(to);
        sh.wait().unwrap();
        assert!(alive(child), "{how}: what it left behind is left as without the meter");
        let _ = Command::new(r"C:\Windows\System32\taskkill.exe").args(["/f", "/pid", &child.to_string()]).output();
    }
    // Ended while it is measured, a program is gone, and the meter holds nothing of it back.
    let mut m = Meter::start();
    let (mut sh, _to) = shell();
    m.put(sh.id(), "a", false);
    sh.kill().unwrap();
    sh.wait().unwrap();
    m.group("a", |g| g["live"] == json!([]));
    assert!(!alive(sh.id()));
}
