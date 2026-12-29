//! WHAT STILL NAMES ONE BUILD OF GENIE'S CLIENT (Tynn #1456): the genie:// entry, the Start menu's Genie, a pin, a shortcut on
//! the desktop. The launcher makes them name the program above the builds as it starts, before it opens anything; what is
//! not ours, and everything else an entry says, stays.
mod common;

use common::*;
use genie_launcher::entries;
use genie_launcher::forward;
use genie_launcher::layout::{client_executable_name, Roots};
use std::path::PathBuf;

const BUILD: &str = "2026.12.23-5";

fn in_build(r: &Roots, build: &str) -> PathBuf {
    r.code.join("client").join(build).join(client_executable_name())
}

#[test]
fn only_the_clients_program_in_a_build_of_our_own_counts() {
    let base = temp_dir("entries-names");
    let r = roots(&base);
    assert!(entries::names_a_build(&r, &in_build(&r, BUILD)), "whether that build is still there does not matter");
    let shouted = PathBuf::from(in_build(&r, BUILD).display().to_string().to_uppercase());
    assert!(entries::names_a_build(&r, &shouted), "{}", shouted.display());
    for other in [
        forward::path(&r),
        r.code.join("client").join(BUILD).join("Genie.exe"),
        r.code.join("client").join(BUILD).join("resources").join(client_executable_name()),
        in_build(&r, "mine"),
        in_build(&r, "2026.12.23-5+x"),
        r.code.join("host").join(BUILD).join(client_executable_name()),
        base.join("elsewhere").join("client").join(BUILD).join(client_executable_name()),
        PathBuf::from(client_executable_name()),
        PathBuf::new(),
    ] {
        assert!(!entries::names_a_build(&r, &other), "{}", other.display());
    }
}

#[test]
fn a_command_keeps_everything_but_its_program() {
    let r = roots(&temp_dir("entries command"));
    let (old, new) = (in_build(&r, BUILD).display().to_string(), forward::path(&r).display().to_string());
    let turned = |c: String| entries::turned(&r, &c);
    assert_eq!(turned(format!("\"{old}\" \"%1\"")), Some(format!("\"{new}\" \"%1\"")));
    assert_eq!(turned(format!("\"{old}\" --a \"%1\" b")), Some(format!("\"{new}\" --a \"%1\" b")));
    assert_eq!(turned(format!("\"{old}\"")), Some(format!("\"{new}\"")));
    // Without quotes, spaces in its folders and all.
    assert_eq!(turned(old.clone()), Some(format!("\"{new}\"")));
    assert_eq!(turned(format!("{old} \"%1\"")), Some(format!("\"{new}\" \"%1\"")));
    for left in [
        format!("\"{new}\" \"%1\""),
        format!("\"{old}.bak\" \"%1\""),
        format!("{old}.bak \"%1\""),
        format!("\"{old}"),
        format!("\"{old}\"x"),
        format!("\"/Other/{}\" \"%1\"", client_executable_name()),
        String::new(),
    ] {
        assert_eq!(turned(left.clone()), None, "{left}");
    }
}

/// The genie:// entry alone also gets the `--` its address stands behind, once, however it is written.
#[test]
fn the_links_entry_has_one_separator_before_its_address() {
    let r = roots(&temp_dir("entries separator"));
    let (old, new) = (in_build(&r, BUILD).display().to_string(), forward::path(&r).display().to_string());
    let link = |c: String| entries::link_turned(&r, &c);
    assert_eq!(link(format!("\"{old}\" \"%1\"")), Some(format!("\"{new}\" -- \"%1\"")));
    assert_eq!(link(format!("{old} \"%1\"")), Some(format!("\"{new}\" -- \"%1\"")));
    // Bare, as Genie writes it on Windows (the `links` row reads the entry back), and quoted.
    for has in ["-- \"%1\"", "\"--\" \"%1\""] {
        assert_eq!(link(format!("\"{old}\" {has}")), Some(format!("\"{new}\" {has}")));
    }
    // Behind the address it separates nothing.
    assert_eq!(link(format!("\"{old}\" \"%1\" --")), Some(format!("\"{new}\" -- \"%1\" --")));
    assert_eq!(link(format!("\"{old}\"")), Some(format!("\"{new}\"")));
    assert_eq!(link(format!("\"{new}\" -- \"%1\"")), None);
}

#[cfg(windows)]
mod on_windows {
    use super::common::live::*;
    use super::common::shortcuts::{allow, key_says, places, plain, read, remove_key, write, write_key, Key, LinkEntry, Mine, Said};
    use super::*;
    use std::path::Path;
    use std::process::Stdio;

    /// A shortcut as Electron, or a person, may have made it: everything it can say is said.
    fn full(r: &Roots) -> Said {
        Said {
            program: in_build(r, BUILD).display().to_string(),
            arguments: "--open-window \"a b\"".into(),
            description: "Genie, as it was".into(),
            folder: r.code.join("client").join(BUILD).display().to_string(),
            picture: (in_build(r, BUILD).display().to_string(), 0),
            hotkey: 0x0647,
            app: "ai.genie.test".into(),
        }
    }

    #[test]
    fn a_shortcut_keeps_everything_but_the_build_it_names() {
        let base = temp_dir("entries-link");
        let r = roots(&base);
        let link = base.join("Genie.lnk");
        write(&link, &full(&r));
        assert_eq!(read(&link), full(&r), "the test's own shortcut says what it was given");
        assert_eq!(entries::shortcut(&r, &link), Ok(true));
        let above = forward::path(&r).display().to_string();
        let folder = r.code.join("client").display().to_string();
        assert_eq!(read(&link), Said { program: above.clone(), folder, picture: (above, 0), ..full(&r) });
        assert_eq!(entries::shortcut(&r, &link), Ok(false), "the second time there is nothing to do");
    }

    #[test]
    fn a_picture_and_a_start_folder_of_the_persons_own_stay() {
        let base = temp_dir("entries-own");
        let r = roots(&base);
        let link = base.join("Mine.lnk");
        let own = Said { folder: base.display().to_string(), picture: (base.join("mine.ico").display().to_string(), 3), ..full(&r) };
        write(&link, &own);
        assert_eq!(entries::shortcut(&r, &link), Ok(true));
        assert_eq!(read(&link), Said { program: forward::path(&r).display().to_string(), ..own });
    }

    #[test]
    fn a_shortcut_to_something_else_is_not_written() {
        let base = temp_dir("entries-other");
        let r = roots(&base);
        let elsewhere = Roots { code: base.join("other"), data: r.data.clone() };
        for (name, program) in [
            ("above", forward::path(&r)),
            ("other-genie", in_build(&elsewhere, BUILD)),
            ("not-ours", PathBuf::from(r"C:\Windows\System32\notepad.exe")),
        ] {
            let link = base.join(format!("{name}.lnk"));
            // The build's path among its arguments makes it no shortcut to that build.
            write(&link, &Said { arguments: in_build(&r, BUILD).display().to_string(), ..plain(&program) });
            let was = std::fs::read(&link).unwrap();
            assert_eq!(entries::shortcut(&r, &link), Ok(false), "{name}");
            assert_eq!(std::fs::read(&link).unwrap(), was, "{name}");
        }
        let nothing = base.join("words.lnk");
        std::fs::write(&nothing, "no shortcut at all").unwrap();
        assert_eq!(entries::shortcut(&r, &nothing), Ok(false));
    }

    #[test]
    fn a_shortcut_that_cannot_be_written_stays_as_it_was_and_says_why() {
        let base = temp_dir("entries-locked");
        let r = roots(&base);
        let link = base.join("Genie.lnk");
        write(&link, &full(&r));
        let was = std::fs::read(&link).unwrap();
        let locked = |on: bool| {
            let mut p = std::fs::metadata(&link).unwrap().permissions();
            p.set_readonly(on);
            std::fs::set_permissions(&link, p).unwrap();
        };
        locked(true);
        let said = entries::shortcut(&r, &link);
        locked(false);
        assert!(said.is_err(), "{said:?}");
        assert_eq!(std::fs::read(&link).unwrap(), was);
    }

    #[test]
    fn the_links_entry_names_the_program_above_the_builds() {
        let base = temp_dir("entries-key");
        let r = roots(&base);
        let key = format!(r"{}\command", test_run_key(&r));
        assert_eq!(entries::link(&r, &key), Ok(false), "no entry, nothing made");
        assert_eq!(key_says(&key), None);
        write_key(&key, &format!("\"{}\" \"%1\"", in_build(&r, BUILD).display()));
        assert_eq!(entries::link(&r, &key), Ok(true));
        assert_eq!(key_says(&key), Some(format!("\"{}\" -- \"%1\"", forward::path(&r).display())));
        assert_eq!(entries::link(&r, &key), Ok(false));
        remove_key(&test_run_key(&r));
    }

    #[test]
    fn nothing_is_pointed_at_a_program_that_is_not_there() {
        let _one = one_at_a_time();
        let base = temp_dir("entries-no-forwarder");
        let r = roots(&base);
        let now = format!("\"{}\" \"%1\"", in_build(&r, BUILD).display());
        let _entry = LinkEntry::set(&now);
        let link = places()[1].join(format!("{}.lnk", base.file_name().unwrap().to_string_lossy()));
        let _mine = Mine(vec![link.clone()]);
        write(&link, &full(&r));
        entries::registered(&r);
        entries::correct(&r);
        assert_eq!(key_says(entries::LINK_KEY), Some(now));
        assert_eq!(read(&link), full(&r));
        std::fs::create_dir_all(r.code.join("client")).unwrap();
        std::fs::write(forward::path(&r), "the program above the builds").unwrap();
        entries::correct(&r);
        assert_eq!(key_says(entries::LINK_KEY), Some(format!("\"{}\" -- \"%1\"", forward::path(&r).display())));
        assert_eq!(read(&link).program, forward::path(&r).display().to_string());
    }

    /// Windows starts what this entry names when a notice is pressed and Genie is not running. It stands under a number of
    /// its own, written without quotes, and only Genie's own is touched.
    #[test]
    fn what_windows_starts_for_a_pressed_notice_names_it_too() {
        let base = temp_dir("entries-notice");
        let r = roots(&base);
        let all = format!(r"{}\CLSID", test_run_key(&r));
        let of = |id: &str| format!(r"{all}\{id}\LocalServer32");
        assert_eq!(entries::notices(&r, &all), Ok(0), "no such entries at all");
        write_key(&of("0a"), r"C:\Windows\System32\notepad.exe");
        write_key(&of("0b"), &in_build(&r, BUILD).display().to_string());
        write_key(&format!(r"{all}\0c"), "a number with no program");
        write_key(&of("0d"), &format!("\"{}\" --a \"b c\"", in_build(&r, BUILD).display()));
        assert_eq!(entries::notices(&r, &all), Ok(2));
        assert_eq!(key_says(&of("0d")), Some(format!("\"{}\" --a \"b c\"", forward::path(&r).display())), "what stands behind the program stays");
        assert_eq!(key_says(&of("0b")), Some(format!("\"{}\"", forward::path(&r).display())));
        assert_eq!(key_says(&of("0a")).as_deref(), Some(r"C:\Windows\System32\notepad.exe"));
        assert_eq!(key_says(&of("0c")), None, "nothing is made");
        assert_eq!(entries::notices(&r, &all), Ok(0));
        remove_key(&test_run_key(&r));
    }

    #[test]
    fn an_entry_that_cannot_be_written_keeps_none_after_it_from_being_corrected() {
        let base = temp_dir("entries-refused");
        let r = roots(&base);
        let all = format!(r"{}\CLSID", test_run_key(&r));
        let of = |id: &str| format!(r"{all}\{id}\LocalServer32");
        let old = in_build(&r, BUILD).display().to_string();
        for id in ["0a", "0b", "0c"] {
            write_key(&of(id), &old);
        }
        allow(&of("0a"), "KR");
        allow(&of("0b"), "KR");
        let said = entries::notices(&r, &all);
        allow(&of("0a"), "KA");
        allow(&of("0b"), "KA");
        let new = format!("\"{}\"", forward::path(&r).display());
        assert_eq!([key_says(&of("0a")), key_says(&of("0b")), key_says(&of("0c"))], [Some(old.clone()), Some(old), Some(new)]);
        let why = said.expect_err("the failure is reported");
        assert!(why.contains(&of("0a")) && why.contains(&of("0b")), "each that was refused is named: {why}");
        remove_key(&test_run_key(&r));
    }

    /// A client from before Tynn #1456 names its own build again each time it starts, also under a launcher that corrected it
    /// at its own start. Once that window is attached, both entries name the program above the builds again.
    #[test]
    fn a_window_that_attached_leaves_no_entry_naming_its_build() {
        let _one = one_at_a_time();
        let (base, r, key) = setup("entries-attach");
        install_fakes(&r, &key, &base);
        let _l = start(&r, &key);
        let mut w = Wire::hello(&r);
        // Only now, as that window would: what the launcher corrected at its start is over.
        let old = in_build(&r, BUILD).display().to_string();
        let notice = format!(r"{}\{}", entries::NOTICES_KEY, base.file_name().unwrap().to_string_lossy());
        let _notice = Key(notice.clone());
        write_key(&format!(r"{notice}\LocalServer32"), &old);
        let _entry = LinkEntry::set(&format!("\"{old}\" \"%1\""));
        host_and_staying_client(&r, &mut w);
        let above = format!("\"{}\"", forward::path(&r).display());
        wait_for("the links name no build", 15, || key_says(entries::LINK_KEY) == Some(format!("{above} -- \"%1\"")));
        wait_for("a pressed notice starts no build", 15, || key_says(&format!(r"{notice}\LocalServer32")).as_deref() == Some(above.as_str()));
    }

    /// A window as the launcher knows one: a process that attached. It lives until the test ends it.
    struct Window {
        child: std::process::Child,
        _wire: Wire,
    }
    impl Window {
        fn attach(r: &Roots) -> Window {
            let mut wire = Wire::hello(r);
            let child = std::process::Command::new("ping").args(["-n", "600", "127.0.0.1"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().expect("a process of the test's own");
            let said = wire.call("launcher.attach", serde_json::json!([{ "pid": child.id() }]));
            let window = Window { child, _wire: wire };
            assert_eq!(said["ok"], true, "{said}");
            window
        }
        fn end(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
    impl Drop for Window {
        fn drop(&mut self) {
            self.end();
        }
    }

    /// A window names its own build's program for a pressed notice at its first one, long after it attached. Windows starts
    /// what stands there once that window's process has ended: by then it names the program above the builds, whichever
    /// window it was. While the window is open nothing is written.
    #[test]
    fn a_window_that_ended_leaves_no_entry_naming_its_build() {
        let _one = one_at_a_time();
        let (base, r, key) = setup("entries-ended");
        install_fakes(&r, &key, &base);
        let _l = start(&r, &key);
        let id = base.file_name().unwrap().to_string_lossy().to_string();
        let keys = [Key(format!(r"{}\{id}", entries::NOTICES_KEY)), Key(format!(r"{}\{id}-other", entries::NOTICES_KEY))];
        let [notice, other] = [format!(r"{}\LocalServer32", keys[0].0), format!(r"{}\LocalServer32", keys[1].0)];
        let old = in_build(&r, BUILD).display().to_string();
        let above = format!("\"{}\"", forward::path(&r).display());
        write_key(&other, r"C:\Windows\System32\notepad.exe");
        let _entry = LinkEntry::set(&format!("\"{old}\" \"%1\""));
        let names = ["the first", "the second"];
        let mut windows = Vec::new();
        for n in names {
            write_key(&notice, &old);
            windows.push(Window::attach(&r));
            wait_for(&format!("{n} window attached"), 15, || key_says(&notice).as_deref() == Some(above.as_str()));
        }
        for (n, window) in names.into_iter().zip(&mut windows) {
            // Its first notice, now.
            write_key(&notice, &old);
            std::thread::sleep(std::time::Duration::from_secs(2));
            assert_eq!(key_says(&notice).as_deref(), Some(old.as_str()), "{n} window is open: nothing is written");
            window.end();
            wait_for(&format!("a pressed notice starts no build once {n} window has ended"), 15, || key_says(&notice).as_deref() == Some(above.as_str()));
        }
        assert_eq!(key_says(entries::LINK_KEY), Some(format!("{above} -- \"%1\"")));
        assert_eq!(key_says(&other).as_deref(), Some(r"C:\Windows\System32\notepad.exe"), "what is not Genie's stays");
    }

    /// Each window that comes and goes tries again; the log says it the first time.
    #[test]
    fn an_entry_that_cannot_be_written_is_in_the_log_once() {
        let _one = one_at_a_time();
        let (base, r, key) = setup("entries-once");
        install_fakes(&r, &key, &base);
        let _l = start(&r, &key);
        let of_test = Key(format!(r"{}\{}", entries::NOTICES_KEY, base.file_name().unwrap().to_string_lossy()));
        let notice = format!(r"{}\LocalServer32", of_test.0);
        let old = in_build(&r, BUILD).display().to_string();
        let above = format!("\"{}\" -- \"%1\"", forward::path(&r).display());
        let link = format!("\"{old}\" \"%1\"");
        // The links' entry can be written, and is, each time before the notice's: it tells that one was tried.
        let _entry = LinkEntry::set(&link);
        let tried = |what: String| {
            wait_for(&what, 15, || key_says(entries::LINK_KEY).as_deref() == Some(above.as_str()));
            std::thread::sleep(std::time::Duration::from_secs(1));
            write_key(entries::LINK_KEY, &link);
        };
        write_key(&notice, &old);
        allow(&notice, "KR");
        let went = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            for n in ["the first", "the second"] {
                let mut window = Window::attach(&r);
                tried(format!("{n} window attached"));
                window.end();
                tried(format!("{n} window ended"));
            }
        }));
        allow(&notice, "KA");
        if let Err(why) = went {
            std::panic::resume_unwind(why);
        }
        assert_eq!(key_says(&notice), Some(old), "it could not be written");
        let logs = std::fs::read_dir(&r.data).unwrap().flatten().filter(|f| f.file_name().to_string_lossy().starts_with("launcher-stderr-"));
        let log: String = logs.map(|f| std::fs::read_to_string(f.path()).unwrap()).collect();
        assert_eq!(log.matches("a pressed notice was left as it was").count(), 1, "{log}");
    }

    /// The case after an update from a Genie that wrote its own program everywhere: nothing opened yet, and each of the
    /// old entries is there. By the time the first window starts, none of them names a build.
    #[test]
    fn a_starting_launcher_corrects_them_before_it_opens_a_window() {
        let _one = one_at_a_time();
        let (base, r, key) = setup("entries-start");
        install_fakes(&r, &key, &base);
        let id = base.file_name().unwrap().to_string_lossy().to_string();
        let [programs, desktop, pins] = places();
        let links = vec![
            programs.join(format!("{id}.lnk")),
            programs.join(&id).join("below.lnk"),
            desktop.join(format!("{id}.lnk")),
            pins.join(format!("{id}.lnk")),
        ];
        let other = desktop.join(format!("{id}-other.lnk"));
        let _mine = Mine(links.iter().cloned().chain([other.clone(), programs.join(&id)]).collect());
        for l in &links {
            write(l, &full(&r));
        }
        write(&other, &plain(Path::new(r"C:\Windows\System32\notepad.exe")));
        let was = std::fs::read(&other).unwrap();
        let _entry = LinkEntry::set(&format!("\"{}\" \"%1\"", in_build(&r, BUILD).display()));

        let notice = format!(r"{}\{id}", entries::NOTICES_KEY);
        let _notice = Key(notice.clone());
        write_key(&format!(r"{notice}\LocalServer32"), &in_build(&r, BUILD).display().to_string());

        let err = std::fs::File::create(r.data.join("open-stderr.log")).unwrap();
        let child = genie_in(&r, &key).arg("open").stdin(Stdio::null()).stdout(Stdio::null()).stderr(err).spawn().expect("the launcher starts");
        let _l = Launcher { child, roots: r.clone() };
        let opened = r.data.join("client-args.txt");
        wait_for("the first window", 30, || opened.exists());
        let at = std::fs::metadata(&opened).unwrap().created().unwrap();
        let log = || std::fs::read_to_string(r.data.join("open-stderr.log")).unwrap_or_default();
        for l in &links {
            assert_eq!(read(l).program, forward::path(&r).display().to_string(), "{}: {}", l.display(), log());
            assert!(std::fs::metadata(l).unwrap().modified().unwrap() <= at, "{} was corrected after the window opened", l.display());
        }
        assert_eq!(key_says(entries::LINK_KEY), Some(format!("\"{}\" -- \"%1\"", forward::path(&r).display())), "{}", log());
        assert_eq!(key_says(&format!(r"{notice}\LocalServer32")), Some(format!("\"{}\"", forward::path(&r).display())), "{}", log());
        assert_eq!(std::fs::read(&other).unwrap(), was, "a shortcut to something else is not written");
    }
}
