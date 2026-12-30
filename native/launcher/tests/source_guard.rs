//! SOURCE GUARDS (the spec's Security section). The launcher starts programs only by absolute path inside its code root:
//! `Command::new` appears in src/spawn.rs alone and takes a `layout::Program`, which only src/layout.rs makes; a raw
//! CreateProcessW is only in spawn.rs and win.rs (genie-launch.exe's modes, whose program is the caller's absolute path);
//! no shell, no git, no PATH search. And the release build never turns on the test keys.

use std::path::{Path, PathBuf};

fn sources() -> Vec<(String, String)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut out = Vec::new();
    for e in std::fs::read_dir(&dir).unwrap() {
        let p = e.unwrap().path();
        if p.extension().and_then(|x| x.to_str()) == Some("rs") {
            out.push((p.file_name().unwrap().to_str().unwrap().to_string(), strip_comments(&std::fs::read_to_string(&p).unwrap())));
        }
    }
    assert!(out.len() >= 10, "the sources were found");
    out
}

/// Code without its `//` comments (a comment may name what the code must not do).
fn strip_comments(text: &str) -> String {
    text.lines().map(|l| match l.find("//") { Some(i) if !l[..i].contains('"') => &l[..i], _ => l }).collect::<Vec<_>>().join("\n")
}

fn files_with(needle: &str) -> Vec<String> {
    sources().into_iter().filter(|(_, code)| code.contains(needle)).map(|(n, _)| n).collect()
}

#[test]
fn command_new_is_only_in_spawn_and_takes_a_program_path() {
    assert_eq!(files_with("Command::new"), vec!["spawn.rs".to_string()]);
    let (_, spawn) = sources().into_iter().find(|(n, _)| n == "spawn.rs").unwrap();
    for line in spawn.lines().filter(|l| l.contains("Command::new")) {
        assert!(line.contains("Command::new(program.path())"), "spawn.rs starts only a Program's path: {line}");
    }
}

#[test]
fn create_process_is_only_in_spawn_and_win() {
    let mut got = files_with("CreateProcessW(");
    got.sort();
    assert!(got.iter().all(|f| f == "spawn.rs" || f == "win.rs"), "{got:?}");
}

#[test]
fn a_program_is_made_only_by_the_layout() {
    let got = files_with("Program {");
    assert_eq!(got, vec!["layout.rs".to_string()], "only layout.rs builds a Program");
}

/// ONE WAY TO CHANGE state.json (Tynn #1445): `state::change`, which holds the lock from the read to the write. A place
/// that wrote what it had read earlier could undo what another thread or another `genie` had written since.
#[test]
fn state_json_is_changed_only_through_the_one_function_that_holds_its_lock() {
    let mut changes = 0;
    for (name, code) in sources() {
        if name == "state.rs" {
            assert!(!code.contains("pub fn write"), "state.rs lets nobody write without the lock");
            continue;
        }
        assert!(!code.contains("write_atomic"), "{name} writes state.json itself");
        for line in code.lines().filter(|l| l.contains("state_file()") || l.contains(r#""state.json""#)) {
            let fine = line.contains("state::read(") || (name == "layout.rs" && line.contains(r#"self.code.join("state.json")"#)) || (name == "uninstall.rs" && line.contains("remove_file(&roots.state_file()"));
            assert!(fine, "{name} uses state.json without state::read or state::change: {}", line.trim());
        }
        // Under the lock only the change itself: nothing that waits, and not the updates' lock (`busy`), which may be held
        // when this one is taken and so is never taken inside it.
        for (at, _) in code.match_indices("state::change(") {
            changes += 1;
            let call = call_text(&code[at..]);
            let what = call.split_once('|').expect("a change is a closure").1;
            for bad in ["busy", "ctx", "sleep", "host::", "spawn::", "verify_build", "ready_build", "state::read", "retain("] {
                assert!(!what.contains(bad), "{name}: `{bad}` inside a change of state.json: {call}");
            }
        }
    }
    assert_eq!(changes, 10, "the places that change state.json, found by this scan");
}

/// The text of a call, from its name to its closing bracket.
fn call_text(from: &str) -> &str {
    let mut depth = 0;
    for (i, c) in from.char_indices() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return &from[..=i];
                }
            }
            _ => {}
        }
    }
    from
}

#[test]
fn no_shell_no_git_no_path_search() {
    for (name, code) in sources() {
        for bad in ["\"sh\"", "\"/bin/sh\"", "\"cmd.exe\"", "\"cmd\"", "\"powershell", "\"git\"", "\"bash\"", "SearchPathW", "which::"] {
            assert!(!code.contains(bad), "{name} names {bad}");
        }
    }
}

#[test]
fn every_start_sets_its_working_folder_from_the_program() {
    let (_, spawn) = sources().into_iter().find(|(n, _)| n == "spawn.rs").unwrap();
    assert!(spawn.contains(".current_dir(program.folder())"), "the child's working folder is its own build folder");
}

#[test]
fn the_release_build_never_has_the_test_keys() {
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/build-win-launcher.mjs");
    // The script's code, not its comments: its header says where the test keys live (run 1125-105637-d9df78 read that
    // sentence as a feature flag). A comment line starts with `*`, `/*` or `//`; a trailing `//` comment is cut.
    let text: String = std::fs::read_to_string(&script)
        .unwrap()
        .lines()
        .map(str::trim_start)
        .filter(|l| !(l.starts_with('*') || l.starts_with("/*") || l.starts_with("//")))
        .map(|l| match l.find(" // ") { Some(i) => &l[..i], None => l })
        .collect::<Vec<_>>()
        .join("\n");
    assert!(text.contains("execFileSync(cargo"), "the Windows build is cargo's");
    assert!(!text.contains("--features") && !text.contains("test-keys") && !text.contains("features"), "no features in the release build");
    let (_, keys) = sources().into_iter().find(|(n, _)| n == "keys.rs").unwrap();
    assert!(keys.contains("#[cfg(feature = \"test-keys\")]"), "the test key is read only under the feature");
}

/// No unmaintained crate is built into the launcher (Dependabot alert 93: `atty`, "potential unaligned read", unmaintained;
/// `std::io::IsTerminal` replaces it). It came in through the Linux tray: ksni 0.2 -> dbus-codegen 0.9 -> clap 2 -> atty.
#[test]
fn no_unmaintained_crate_is_in_the_lockfile() {
    let lock = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.lock")).unwrap();
    let names: Vec<&str> = lock.lines().filter_map(|l| l.strip_prefix("name = \"")?.strip_suffix('"')).collect();
    // CONTROL: the lockfile was read and its packages found (a crate the launcher names itself is among them).
    assert!(names.contains(&"serde") && names.contains(&"genie-launcher"), "the lockfile's packages were read: {} found", names.len());
    let unmaintained: Vec<&str> = names.iter().copied().filter(|n| ["atty"].contains(n)).collect();
    assert!(unmaintained.is_empty(), "unmaintained crates in Cargo.lock: {unmaintained:?}");
}
