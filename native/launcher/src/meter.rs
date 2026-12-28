//! `genie-launch.exe meter` (Tynn #1439): what every program Genie started costs, the ones of a few milliseconds too.
//!
//! Windows gives no list of the programs that ended. A job counts them: whatever runs in it, and whatever those start, adds to
//! one number that stays when they end, and each start and end is told to its completion port. So each agent and each spawn host
//! of Genie is put into a job here. The job has NO limit but the permission to leave it, and nothing ends or changes when this
//! process ends: the last handle closes, and the programs run on.
//!
//! JSON lines. In: `{"put":pid,"key":"k","split":false}`, `{"own":"k","pid":p}` (a split job's child is somebody's), `{"drop":"k"}`,
//! `{"read":1}`. Out: `{"put":"k","ok":true,"error":null,"had":[..]}`, `{"own":"k","pid":p,"late":false}` and a reading every two seconds. It ends with its input.

use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::io::{BufRead, Write};
use std::mem::{size_of, zeroed};
use std::ptr::{null, null_mut};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, FILETIME, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::JobObjects::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::System::IO::{CreateIoCompletionPort, GetQueuedCompletionStatus, OVERLAPPED};

#[repr(C)]
struct Memory {
    length: u32,
    load: u32,
    total: u64,
    free: u64,
    rest: [u64; 5],
}
#[link(name = "ntdll")]
extern "system" {
    fn NtQuerySystemInformation(class: i32, buf: *mut c_void, len: u32, got: *mut u32) -> i32;
    fn NtQueryInformationProcess(p: HANDLE, class: i32, buf: *mut c_void, len: u32, got: *mut u32) -> i32;
}
#[link(name = "kernel32")]
extern "system" {
    fn GetSystemTimes(idle: *mut FILETIME, kernel: *mut FILETIME, user: *mut FILETIME) -> i32;
    fn GlobalMemoryStatusEx(to: *mut Memory) -> i32;
}

const NEW_PROCESS: u32 = 6;
const EXIT_PROCESS: u32 = 7;
const ABNORMAL_EXIT: u32 = 8;
const EVERY: Duration = Duration::from_secs(2);
/// A child of a split job that nobody asked for by then is Genie's own: a command of its own, not somebody's terminal.
const UNCLAIMED: Duration = Duration::from_secs(4);
/// Far more than is shown (400), so that hiding what is secret in it never meets a secret cut in two.
const SHOWN: usize = 4000;

fn ft(f: &FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}
fn ms(t: u64) -> f64 {
    (t / 1000) as f64 / 10.0
}
fn epoch_ms(t: u64) -> i64 {
    (t / 10_000) as i64 - 11_644_473_600_000
}
fn cpu_of(h: usize) -> Option<u64> {
    unsafe {
        let (mut c, mut e, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = zeroed();
        (GetProcessTimes(h as HANDLE, &mut c, &mut e, &mut k, &mut u) != 0).then(|| ft(&k) + ft(&u))
    }
}
/// All processors together, in 100 ns.
fn busy() -> u64 {
    unsafe {
        let (mut i, mut k, mut u): (FILETIME, FILETIME, FILETIME) = zeroed();
        GetSystemTimes(&mut i, &mut k, &mut u);
        (ft(&k) + ft(&u)).saturating_sub(ft(&i))
    }
}
fn memory() -> (u64, u64) {
    unsafe {
        let mut m: Memory = zeroed();
        m.length = size_of::<Memory>() as u32;
        GlobalMemoryStatusEx(&mut m);
        (m.total, m.total.saturating_sub(m.free))
    }
}
/// Text the system wrote into a buffer: its length in bytes, then where it is.
unsafe fn text_at(base: *const u8) -> Option<String> {
    let len = *(base as *const u16) as usize / 2;
    let ptr = *(base.add(8) as *const *const u16);
    (!ptr.is_null()).then(|| String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len)))
}
fn command_line(h: usize) -> Option<String> {
    // The longest there can be, 32,767 characters, and what stands before it.
    let mut buf = vec![0u64; 8300];
    let mut got = 0u32;
    unsafe {
        if NtQueryInformationProcess(h as HANDLE, 60, buf.as_mut_ptr() as *mut c_void, (buf.len() * 8) as u32, &mut got) < 0 {
            return None;
        }
        text_at(buf.as_ptr() as *const u8).map(|s| s.chars().take(SHOWN).collect())
    }
}
fn parent_of(h: usize) -> u32 {
    let mut b = [0usize; 6];
    let mut got = 0u32;
    unsafe { NtQueryInformationProcess(h as HANDLE, 0, b.as_mut_ptr() as *mut c_void, size_of::<[usize; 6]>() as u32, &mut got) };
    b[5] as u32
}
fn image_of(h: usize) -> String {
    let mut buf = vec![0u16; 32_768];
    let mut n = buf.len() as u32;
    if unsafe { QueryFullProcessImageNameW(h as HANDLE, 0, buf.as_mut_ptr(), &mut n) } == 0 {
        return String::from("?");
    }
    String::from_utf16_lossy(&buf[..n as usize]).rsplit(['\u{5c}', '/']).next().unwrap_or("?").to_string()
}
fn open(pid: u32) -> usize {
    unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid) as usize }
}
fn close(h: usize) {
    unsafe { CloseHandle(h as HANDLE) };
}

pub struct Seen {
    pub pid: u32,
    pub parent: u32,
    pub created: u64,
    pub cpu: u64,
    pub memory: u64,
    pub name: String,
}
/// Every process of the machine, in one call.
fn snapshot(buf: &mut Vec<u64>) -> Vec<Seen> {
    loop {
        let mut got = 0u32;
        if unsafe { NtQuerySystemInformation(5, buf.as_mut_ptr() as *mut c_void, (buf.len() * 8) as u32, &mut got) } >= 0 {
            break;
        }
        if buf.len() > 32 << 20 {
            return Vec::new();
        }
        buf.resize((got as usize / 8 + 32_768).max(buf.len() * 2), 0);
    }
    let mut out = Vec::new();
    let mut p = buf.as_ptr() as *const u8;
    unsafe {
        loop {
            let next = *(p as *const u32);
            let own = *(p.add(8) as *const u64);
            let pid = *(p.add(80) as *const usize) as u32;
            if pid != 0 {
                out.push(Seen {
                    pid,
                    parent: *(p.add(88) as *const usize) as u32,
                    created: *(p.add(32) as *const u64),
                    cpu: *(p.add(40) as *const u64) + *(p.add(48) as *const u64),
                    memory: if own > 0 { own } else { *(p.add(144) as *const usize) as u64 },
                    name: text_at(p.add(56)).unwrap_or_default(),
                });
            }
            if next == 0 {
                break;
            }
            p = p.add(next as usize);
        }
    }
    out
}
/// Everything below `pid`; a child that is older than its parent only carries a number that was given again.
pub fn below(all: &[Seen], pid: u32) -> Vec<u32> {
    let created: HashMap<u32, u64> = all.iter().map(|p| (p.pid, p.created)).collect();
    let mut tree = HashSet::from([pid]);
    loop {
        let n = tree.len();
        for p in all {
            if tree.contains(&p.parent) && created.get(&p.parent).is_some_and(|c| *c <= p.created) {
                tree.insert(p.pid);
            }
        }
        if tree.len() == n {
            tree.remove(&pid);
            return tree.into_iter().collect();
        }
    }
}

struct Live {
    handle: usize,
    name: String,
    command: Option<String>,
    /// The child of the spawn host it comes from; whose number that adds to says `Job::to`.
    part: u32,
    /// Its CPU until it was claimed too late: that stays in the rest.
    before: u64,
}
impl Live {
    fn cpu(&self) -> u64 {
        cpu_of(self.handle).unwrap_or(0).saturating_sub(self.before)
    }
}
/// What ended, by name: how many, their CPU, and one of the command lines.
#[derive(Clone, Default)]
struct Ended {
    count: u64,
    cpu: u64,
    example: Option<String>,
}
#[derive(Default)]
struct Part {
    since: Option<Instant>,
    claimed: bool,
    started: u64,
    missed: u64,
    ended: HashMap<String, Ended>,
}
struct Job {
    key: String,
    handle: usize,
    root: u32,
    split: bool,
    live: HashMap<u32, Live>,
    /// 0: the job itself, or what is nobody's in a split one.
    parts: HashMap<u32, Part>,
    /// Whose child a program is whose parent ended a moment ago.
    was: HashMap<u32, (u32, Instant)>,
    /// Parts nobody claimed in time: what they use is in the rest, until somebody does.
    folded: HashSet<u32>,
    /// The CPU of parts that were let go: in the job's number for ever, and nobody's any more.
    let_go: u64,
}
struct State {
    port: usize,
    next: usize,
    jobs: HashMap<usize, Job>,
    said: HashSet<(u32, u64)>,
    buf: Vec<u64>,
}

impl Job {
    fn part(&mut self, part: u32) -> &mut Part {
        self.parts.entry(part).or_insert_with(|| Part { since: Some(Instant::now()), ..Part::default() })
    }
    fn to(&self, part: u32) -> u32 {
        if self.folded.contains(&part) { 0 } else { part }
    }
    /// Somebody's from now on. `true`: too late, it was in the rest already, and what it used until now stays there.
    fn claim(&mut self, part: u32) -> bool {
        let late = self.folded.remove(&part);
        if late {
            for l in self.live.values_mut().filter(|l| l.part == part) {
                l.before = cpu_of(l.handle).unwrap_or(0);
            }
        }
        self.part(part).claimed = true;
        late
    }
    fn began(&mut self, pid: u32, live: Live) {
        self.ended(pid);
        // A number that was given again: this one is not the one nobody claimed.
        if live.part == pid {
            self.folded.remove(&pid);
        }
        let to = self.to(live.part);
        let p = self.part(to);
        p.started += 1;
        self.live.insert(pid, live);
    }
    fn ended(&mut self, pid: u32) -> bool {
        let Some(l) = self.live.remove(&pid) else { return false };
        let cpu = l.cpu();
        close(l.handle);
        self.was.insert(pid, (l.part, Instant::now()));
        let to = self.to(l.part);
        let e = self.part(to).ended.entry(l.name).or_default();
        e.count += 1;
        e.cpu += cpu;
        e.example = l.command.or(e.example.take());
        true
    }
    /// The part a program of a split job belongs to: its own number when the spawn host started it, else its parent's.
    fn part_for(&self, pid: u32, parent: u32) -> u32 {
        if !self.split || pid == self.root {
            return 0;
        }
        if parent == self.root {
            return pid;
        }
        self.live.get(&parent).map(|l| l.part).or_else(|| self.was.get(&parent).map(|w| w.0)).unwrap_or(0)
    }
    /// What nobody claimed is Genie's own: into the rest, so that a thousand short commands are not a thousand parts.
    fn fold(&mut self) {
        let old: Vec<u32> = self.parts.iter().filter(|(k, p)| **k != 0 && !p.claimed && p.since.is_some_and(|s| s.elapsed() > UNCLAIMED)).map(|(k, _)| *k).collect();
        for k in old {
            self.merge(k);
        }
        self.was.retain(|_, w| w.1.elapsed() < Duration::from_secs(10));
        let used: HashSet<u32> = self.live.values().map(|l| l.part).chain(self.was.values().map(|w| w.0)).collect();
        self.folded.retain(|k| used.contains(k));
    }
    /// Its owner is gone, and so are its programs: what it used does not become somebody else's.
    fn release(&mut self, part: u32) {
        if part == 0 || self.live.values().any(|l| l.part == part) {
            return;
        }
        if let Some(p) = self.parts.remove(&part) {
            self.let_go += p.ended.values().map(|e| e.cpu).sum::<u64>();
        }
    }
    fn merge(&mut self, part: u32) {
        let Some(p) = self.parts.remove(&part) else { return };
        self.folded.insert(part);
        let rest = self.part(0);
        rest.started += p.started;
        rest.missed += p.missed;
        for (name, e) in p.ended {
            let to = rest.ended.entry(name).or_default();
            to.count += e.count;
            to.cpu += e.cpu;
            to.example = to.example.take().or(e.example);
        }
    }
    fn total(&self) -> u64 {
        unsafe {
            let mut a: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = zeroed();
            QueryInformationJobObject(self.handle as HANDLE, JobObjectBasicAccountingInformation, &mut a as *mut _ as *mut c_void, size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32, null_mut());
            (a.TotalUserTime + a.TotalKernelTime) as u64
        }
    }
    fn groups(&mut self) -> Vec<Value> {
        self.fold();
        let total = self.total();
        let mut cpu: HashMap<u32, u64> = self.parts.iter().map(|(k, p)| (*k, p.ended.values().map(|e| e.cpu).sum())).collect();
        for l in self.live.values() {
            *cpu.entry(self.to(l.part)).or_insert(0) += l.cpu();
        }
        // The job's own number has what came and went unseen; that is nobody's in a split one.
        let named: u64 = cpu.iter().filter(|(k, _)| **k != 0).map(|(_, c)| *c).sum();
        cpu.insert(0, total.saturating_sub(named + self.let_go));
        self.parts
            .iter()
            .map(|(k, p)| {
                let mut ended: Vec<_> = p.ended.iter().collect();
                ended.sort_by_key(|e| std::cmp::Reverse(e.1.cpu));
                let key = match (self.split, *k) {
                    (false, _) => self.key.clone(),
                    (true, 0) => format!("{}/rest", self.key),
                    (true, n) => format!("{}/{n}", self.key),
                };
                json!({"key": key, "claimed": !self.split || *k == 0 || p.claimed, "cpu": ms(cpu.get(k).copied().unwrap_or(0)), "started": p.started, "missed": p.missed,
                    "live": self.live.iter().filter(|(_, l)| self.to(l.part) == *k).map(|(pid, _)| *pid).collect::<Vec<_>>(),
                    "ended": ended.iter().take(200).map(|(n, e)| json!([n, e.count, ms(e.cpu), e.example])).collect::<Vec<_>>()})
            })
            .collect()
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        for l in self.live.values() {
            close(l.handle);
        }
        close(self.handle);
    }
}

fn read(s: &mut State) -> Value {
    let mut buf = std::mem::take(&mut s.buf);
    let all = snapshot(&mut buf);
    s.buf = buf;
    // Windows does not promise to tell each end: whoever has ended untold is read here.
    for j in s.jobs.values_mut() {
        let gone: Vec<u32> = j.live.iter().filter(|(_, l)| unsafe { WaitForSingleObject(l.handle as HANDLE, 0) } == 0).map(|(k, _)| *k).collect();
        for g in gone {
            j.ended(g);
        }
    }
    // Each command line once, when the program is first seen. Another person's and the system's are not readable.
    let mut commands = Vec::new();
    let mut now = HashSet::with_capacity(all.len());
    for p in &all {
        let id = (p.pid, p.created);
        now.insert(id);
        if s.said.contains(&id) {
            continue;
        }
        let h = open(p.pid);
        let line = if h == 0 { None } else { command_line(h) };
        if h != 0 {
            close(h);
        }
        commands.push(json!([p.pid, epoch_ms(p.created), line]));
    }
    s.said = now;
    let (total, used) = memory();
    let own = cpu_of(unsafe { GetCurrentProcess() } as usize).unwrap_or(0);
    json!({"at": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0),
        "cores": std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1), "busy": ms(busy()), "memory": total, "used": used, "own": ms(own),
        "processes": all.iter().map(|p| json!([p.pid, p.parent, epoch_ms(p.created), ms(p.cpu), p.memory, p.name])).collect::<Vec<_>>(),
        "commands": commands, "groups": s.jobs.values_mut().flat_map(|j| j.groups()).collect::<Vec<_>>()})
}

fn assign(job: usize, pid: u32) -> Result<(), u32> {
    unsafe {
        let h = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
        if h.is_null() {
            return Err(GetLastError());
        }
        let r = if AssignProcessToJobObject(job as HANDLE, h) == 0 { Err(GetLastError()) } else { Ok(()) };
        CloseHandle(h);
        r
    }
}
/// A job without a limit, whose programs may leave it when they ask to, as they could without it.
fn job(port: usize, id: usize) -> Result<usize, u32> {
    unsafe {
        let h = CreateJobObjectW(null(), null());
        if h.is_null() {
            return Err(GetLastError());
        }
        let mut l: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        l.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        let a = JOBOBJECT_ASSOCIATE_COMPLETION_PORT { CompletionKey: id as *mut c_void, CompletionPort: port as HANDLE };
        if SetInformationJobObject(h, JobObjectExtendedLimitInformation, &l as *const _ as *const c_void, size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32) == 0
            || SetInformationJobObject(h, JobObjectAssociateCompletionPortInformation, &a as *const _ as *const c_void, size_of::<JOBOBJECT_ASSOCIATE_COMPLETION_PORT>() as u32) == 0
        {
            let e = GetLastError();
            CloseHandle(h);
            return Err(e);
        }
        Ok(h as usize)
    }
}
/// The program alone. What it had started before stays outside, and is named: it is looked at, never moved.
fn put(state: &Mutex<State>, key: &str, pid: u32, split: bool) -> Value {
    let mut s = state.lock().unwrap();
    if s.jobs.values().any(|j| j.key == key) {
        return json!({"put": key, "ok": false, "error": "that key is taken", "had": []});
    }
    s.next += 1;
    let id = s.next;
    let handle = match job(s.port, id) {
        Ok(h) => h,
        Err(e) => return json!({"put": key, "ok": false, "error": format!("the job could not be made ({e})"), "had": []}),
    };
    let parts = HashMap::from([(0, Part { since: Some(Instant::now()), claimed: true, ..Part::default() })]);
    s.jobs.insert(id, Job { key: key.into(), handle, root: pid, split, live: HashMap::new(), parts, was: HashMap::new(), folded: HashSet::new(), let_go: 0 });
    if let Err(e) = assign(handle, pid) {
        s.jobs.remove(&id);
        return json!({"put": key, "ok": false, "error": format!("the program could not be put in it ({e})"), "had": []});
    }
    let mut buf = std::mem::take(&mut s.buf);
    let all = snapshot(&mut buf);
    s.buf = buf;
    let had: Vec<u32> = below(&all, pid)
        .into_iter()
        .filter(|p| {
            let h = open(*p);
            let mut inside = 0;
            if h != 0 {
                unsafe { IsProcessInJob(h as HANDLE, handle as HANDLE, &mut inside) };
                close(h);
            }
            h != 0 && inside == 0
        })
        .collect();
    json!({"put": key, "ok": true, "error": null, "had": had})
}

fn listen(state: Arc<Mutex<State>>, port: usize) {
    std::thread::spawn(move || loop {
        let (mut code, mut key, mut over) = (0u32, 0usize, null_mut::<OVERLAPPED>());
        if unsafe { GetQueuedCompletionStatus(port as HANDLE, &mut code, &mut key, &mut over, INFINITE) } == 0 {
            continue;
        }
        let pid = over as usize as u32;
        match code {
            NEW_PROCESS => {
                // Opened before the lock: a program of a few milliseconds is gone soon.
                let h = open(pid);
                let seen = (h != 0).then(|| (parent_of(h), image_of(h), command_line(h)));
                let mut s = state.lock().unwrap();
                let Some(j) = s.jobs.get_mut(&key) else {
                    if h != 0 {
                        close(h);
                    }
                    continue;
                };
                match seen {
                    Some((parent, name, command)) => {
                        let part = j.part_for(pid, parent);
                        j.began(pid, Live { handle: h, name, command, part, before: 0 });
                    }
                    None => {
                        let rest = j.part(0);
                        rest.started += 1;
                        rest.missed += 1;
                    }
                }
            }
            EXIT_PROCESS | ABNORMAL_EXIT => {
                if let Some(j) = state.lock().unwrap().jobs.get_mut(&key) {
                    j.ended(pid);
                }
            }
            _ => {}
        }
    });
}

/// The CPU of the thread that asks, in 100 ns: not the listener's, and no waiting.
fn thread_cpu() -> u64 {
    unsafe {
        let (mut c, mut e, mut k, mut u): (FILETIME, FILETIME, FILETIME, FILETIME) = zeroed();
        GetThreadTimes(GetCurrentThread(), &mut c, &mut e, &mut k, &mut u);
        ft(&k) + ft(&u)
    }
}
/// How long to wait after a look: under one percent of one processor, on a machine with thousands of programs too. By what looks cost, not by
/// how long they take: a busy computer would be looked at less, and that is when somebody asks.
#[derive(Default)]
struct Pace {
    looks: u64,
    cost: f64,
}
impl Pace {
    fn after(&mut self, cpu: u64) -> Duration {
        self.looks += 1;
        match self.looks {
            // The first one reads every command line, once: that is no measure.
            1 => return EVERY,
            2 => self.cost = cpu as f64,
            // Windows counts in steps of 16 ms, more than most looks cost: so the average of the last ones.
            _ => self.cost += (cpu as f64 - self.cost) / 5.0,
        }
        EVERY.max(Duration::from_secs_f64(self.cost * 150.0 / 1e7))
    }
}

fn say(v: &Value) -> bool {
    let mut out = std::io::stdout().lock();
    writeln!(out, "{v}").and_then(|_| out.flush()).is_ok()
}

pub fn main() -> i32 {
    let port = unsafe { CreateIoCompletionPort(INVALID_HANDLE_VALUE, null_mut(), 0, 1) } as usize;
    if port == 0 {
        eprintln!("genie meter: no completion port ({})", unsafe { GetLastError() });
        return crate::LAUNCH_FAILED;
    }
    let state = Arc::new(Mutex::new(State { port, next: 0, jobs: HashMap::new(), said: HashSet::new(), buf: vec![0u64; 65_536] }));
    listen(state.clone(), port);
    let timed = state.clone();
    std::thread::spawn(move || {
        let mut pace = Pace::default();
        loop {
            let from = thread_cpu();
            let v = read(&mut timed.lock().unwrap());
            // Nobody reads any more: whoever asked for this has ended.
            if !say(&v) {
                std::process::exit(0);
            }
            std::thread::sleep(pace.after(thread_cpu() - from));
        }
    });
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        if let (Some(pid), Some(key)) = (v["put"].as_u64(), v["key"].as_str()) {
            say(&put(&state, key, pid as u32, v["split"].as_bool().unwrap_or(false)));
        } else if let (Some(key), Some(pid)) = (v["own"].as_str(), v["pid"].as_u64()) {
            let late = state.lock().unwrap().jobs.values_mut().find(|j| j.key == key && j.split).is_some_and(|j| j.claim(pid as u32));
            say(&json!({"own": key, "pid": pid, "late": late}));
        } else if let Some(key) = v["drop"].as_str() {
            let mut s = state.lock().unwrap();
            let id = s.jobs.iter().find(|(_, j)| j.key == key).map(|(id, _)| *id);
            if let Some(id) = id {
                s.jobs.remove(&id);
            } else if let Some((at, part)) = key.rsplit_once('/').and_then(|(a, p)| p.parse::<u32>().ok().map(|p| (a.to_string(), p))) {
                if let Some(j) = s.jobs.values_mut().find(|j| j.key == at && j.split) {
                    j.release(part);
                }
            }
        } else if !v["read"].is_null() {
            let r = read(&mut state.lock().unwrap());
            say(&r);
        }
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(pid: u32, parent: u32, created: u64) -> Seen {
        Seen { pid, parent, created, cpu: 0, memory: 0, name: String::new() }
    }

    #[test]
    fn a_child_older_than_its_parent_is_not_its_child() {
        let all = [seen(1, 0, 10), seen(2, 1, 20), seen(3, 2, 30), seen(4, 1, 5), seen(5, 4, 40)];
        let mut b = below(&all, 1);
        b.sort_unstable();
        assert_eq!(b, [2, 3]);
    }

    #[test]
    fn the_pause_goes_by_what_looks_cost_and_not_by_the_first() {
        let mut p = Pace::default();
        assert_eq!(p.after(10_000_000), EVERY);
        assert_eq!(p.after(400_000), Duration::from_secs(6));
        for _ in 0..40 {
            p.after(0);
        }
        assert_eq!(p.after(0), EVERY);
        // Waiting costs nothing, nor does what another thread does.
        let from = thread_cpu();
        let other = std::thread::spawn(|| {
            let t = Instant::now();
            while t.elapsed() < Duration::from_millis(400) {}
        });
        other.join().unwrap();
        assert!(thread_cpu() - from < 1_000_000);
    }
}
