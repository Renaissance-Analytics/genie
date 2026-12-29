//! GENIE ASKS WINDOWS WHO IS THERE (Tynn #1193), by the program itself: `owner-check available` and `owner-check verify <window>`.
//! No test here can ask anybody anything: `available` asks nobody, a window that is not there is refused before Windows is
//! asked, and the one that does ask runs on a test machine alone (GENIE_TEST_MACHINE=1), where no Hello is set up.

use std::io::Write;
use std::process::{Command, Output, Stdio};

fn owner_check(args: &[&str], input: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_genie"))
        .arg("owner-check")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // It may have refused and ended before it read this.
    let _ = child.stdin.take().unwrap().write_all(input.as_bytes());
    child.wait_with_output().unwrap()
}
fn said(out: &Output) -> (Option<i32>, String, String) {
    (out.status.code(), String::from_utf8_lossy(&out.stdout).trim().to_string(), String::from_utf8_lossy(&out.stderr).trim().to_string())
}

#[cfg(not(windows))]
#[test]
fn elsewhere_it_says_that_it_is_windows_own() {
    let (code, out, why) = said(&owner_check(&["available"], ""));
    assert_eq!((code, out.as_str()), (Some(125), ""));
    assert!(why.contains("owner-check is a Windows mode"), "{why}");
}

#[cfg(windows)]
mod windows {
    use super::*;

    #[test]
    fn whether_hello_is_set_up_is_one_of_windows_own_words() {
        let (code, out, why) = said(&owner_check(&["available"], ""));
        assert_eq!(code, Some(0), "{why}");
        assert!(["Available", "DeviceNotPresent", "NotConfiguredForUser", "DisabledByPolicy", "DeviceBusy"].contains(&out.as_str()), "{out}");
    }

    #[test]
    fn asked_wrongly_it_asks_nobody() {
        for args in [&[] as &[&str], &["verify"], &["verify", ""], &["verify", "0"], &["verify", "-1"], &["verify", "x"], &["verify", "0x10"], &["verify", "+5"], &["verify", "5", "6"], &["available", "x"], &["sign"]] {
            let (code, out, why) = said(&owner_check(args, "Approve ui-kit-0001"));
            assert_eq!((code, out.as_str()), (Some(125), ""), "{args:?}: {why}");
        }
    }

    #[test]
    fn a_window_that_is_not_there_is_refused_before_windows_is_asked() {
        let (code, out, why) = said(&owner_check(&["verify", "4294967294"], "Approve ui-kit-0001"));
        assert_eq!((code, out.as_str()), (Some(1), ""), "{why}");
        assert!(why.contains("no such window"), "{why}");
    }

    #[test]
    fn with_nothing_to_confirm_nobody_is_asked() {
        let desktop = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetDesktopWindow() } as usize;
        let (code, out, why) = said(&owner_check(&["verify", &desktop.to_string()], " "));
        assert_eq!((code, out.as_str()), (Some(1), ""), "{why}");
        assert!(why.contains("nothing to confirm"), "{why}");
    }

    /// On somebody's own computer this would ask them.
    #[test]
    fn on_a_test_machine_where_none_is_set_up_the_real_question_is_answered_so() {
        if std::env::var("GENIE_TEST_MACHINE").as_deref() != Ok("1") {
            eprintln!("not a test machine: Windows is not asked");
            return;
        }
        let desktop = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetDesktopWindow() } as usize;
        let (code, out, why) = said(&owner_check(&["verify", &desktop.to_string()], "Approve ui-kit-0001"));
        println!("OWNER CHECK real answer: {out}");
        assert_eq!(code, Some(0), "{why}");
        assert!(["DeviceNotPresent", "NotConfiguredForUser"].contains(&out.as_str()), "{out}");
    }
}
