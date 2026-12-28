//! GENIE ASKS WINDOWS WHO IS THERE (Tynn #1193; Windows), for src/main/owner-check.ts and held by tests/owner_check.rs:
//!
//!   genie owner-check available         prints whether Windows Hello is set up, in Windows' own word. It asks nobody.
//!   genie owner-check verify <window>   Windows Hello asks the person, over that window (its handle, as a number), with what
//!                                       is on stdin as its text. Prints Windows' own word for the answer.
//!
//! Exit 0 = Windows answered, and its word is on stdout; only `Verified` says it was the person. Exit 1 = Windows was not
//! asked or gave no answer (why on stderr). Exit 125 (LAUNCH_FAILED) = called in another way, or by an older launcher.
//!
//! THE WINDOW IS NAMED because a desktop program has to (IUserConsentVerifierInterop, from Windows 11), so that the question
//! stands over Genie.

use std::ffi::OsString;

#[derive(Debug, PartialEq, Eq)]
pub enum Asked {
    Available,
    Verify(u32),
}

/// What follows `owner-check`, or nothing for anything else. A window's handle fits 32 bits on every Windows.
pub fn asked(args: &[OsString]) -> Option<Asked> {
    let words: Vec<&str> = args.iter().map(|a| a.to_str()).collect::<Option<_>>()?;
    match words.as_slice() {
        ["available"] => Some(Asked::Available),
        ["verify", window] if window.bytes().all(|b| b.is_ascii_digit()) => window.parse::<u32>().ok().filter(|n| *n != 0).map(Asked::Verify),
        _ => None,
    }
}

/// Windows' names for UserConsentVerifierAvailability and, from Verified, UserConsentVerificationResult.
pub fn available_word(code: i32) -> Option<&'static str> {
    ["Available", "DeviceNotPresent", "NotConfiguredForUser", "DisabledByPolicy", "DeviceBusy"].get(usize::try_from(code).ok()?).copied()
}
pub fn verified_word(code: i32) -> Option<&'static str> {
    ["Verified", "DeviceNotPresent", "NotConfiguredForUser", "DisabledByPolicy", "DeviceBusy", "RetriesExhausted", "Canceled"].get(usize::try_from(code).ok()?).copied()
}

#[cfg(windows)]
pub fn owner_check_main(args: &[OsString]) -> i32 {
    let answer = match asked(args.get(2..).unwrap_or_default()) {
        Some(Asked::Available) => ask::available(),
        Some(Asked::Verify(window)) => ask::verify(window),
        None => {
            eprintln!("genie-launch: owner-check available | verify <window>");
            return crate::LAUNCH_FAILED;
        }
    };
    match answer {
        Ok(word) => {
            println!("{word}");
            0
        }
        Err(why) => {
            eprintln!("genie-launch: owner-check: {why}");
            1
        }
    }
}

#[cfg(windows)]
mod ask {
    use std::io::Read;
    use std::time::Duration;
    use windows::core::{Interface, Result, HSTRING};
    use windows::Security::Credentials::UI::UserConsentVerifier;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::{IUserConsentVerifierInterop, RoGetActivationFactory, RoInitialize, RO_INIT_MULTITHREADED};
    use windows_sys::Win32::UI::WindowsAndMessaging::IsWindow;

    /// Shorter than the host waits for this program (owner-check.ts HELLO_MS), so that a question nobody answers is taken
    /// back from the screen and not left there.
    const LIMIT: Duration = Duration::from_secs(4 * 60 + 30);
    /// Far more than Windows shows.
    const MOST: u64 = 4096;

    /// The class as Windows has it registered. Asked for first: the crate would otherwise look for one Windows does not know
    /// in a DLL beside this program. It is not there before Windows 11.
    fn by_window() -> std::result::Result<IUserConsentVerifierInterop, String> {
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED).map_err(|e| format!("Windows Runtime did not start: {e}"))?;
            RoGetActivationFactory(&HSTRING::from("Windows.Security.Credentials.UI.UserConsentVerifier")).map_err(|e| format!("this Windows cannot ask over a window: {e}"))
        }
    }

    pub fn available() -> std::result::Result<&'static str, String> {
        by_window()?;
        let code = UserConsentVerifier::CheckAvailabilityAsync().and_then(|asked| asked.join()).map_err(|e| format!("Windows did not say: {e}"))?;
        super::available_word(code.0).ok_or_else(|| format!("Windows said {}, which is no answer Genie knows", code.0))
    }

    pub fn verify(window: u32) -> std::result::Result<&'static str, String> {
        let handle = window as usize as *mut core::ffi::c_void;
        if unsafe { IsWindow(handle) } == 0 {
            return Err("there is no such window".to_string());
        }
        let mut text = Vec::new();
        std::io::stdin().take(MOST).read_to_end(&mut text).map_err(|e| format!("what is confirmed could not be read: {e}"))?;
        let text = String::from_utf8_lossy(&text);
        if text.trim().is_empty() {
            return Err("there is nothing to confirm".to_string());
        }
        let asked = over(&by_window()?, HWND(handle), &HSTRING::from(text.trim()), UserConsentVerifier::RequestVerificationAsync).map_err(|e| format!("Windows could not ask: {e}"))?;
        let late = asked.clone();
        std::thread::spawn(move || {
            std::thread::sleep(LIMIT);
            let _ = late.Cancel();
        });
        let code = asked.join().map_err(|e| format!("Windows gave no answer: {e}"))?;
        super::verified_word(code.0).ok_or_else(|| format!("Windows said {}, which is no answer Genie knows", code.0))
    }

    /// Asks over `window`. `like` is never called: it is the same question without a window, whose answer is of the same type.
    fn over<T: Interface>(asker: &IUserConsentVerifierInterop, window: HWND, text: &HSTRING, _like: fn(&HSTRING) -> Result<T>) -> Result<T> {
        unsafe { asker.RequestVerificationForWindowAsync(window, text) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(words: &[&str]) -> Option<Asked> {
        asked(&words.iter().map(OsString::from).collect::<Vec<_>>())
    }

    #[test]
    fn only_the_two_questions_are_known() {
        assert_eq!(of(&["available"]), Some(Asked::Available));
        assert_eq!(of(&["verify", "66324"]), Some(Asked::Verify(66324)));
        for no in [&[] as &[&str], &["verify"], &["verify", ""], &["verify", "0"], &["verify", "+5"], &["verify", "-5"], &["verify", " 5"], &["verify", "4294967296"], &["verify", "5", "6"], &["available", "x"], &["Verify", "5"]] {
            assert_eq!(of(no), None, "{no:?}");
        }
    }

    #[test]
    fn windows_words_are_by_its_numbers_and_only_zero_is_verified() {
        assert_eq!([available_word(0), available_word(4), available_word(5), available_word(-1)], [Some("Available"), Some("DeviceBusy"), None, None]);
        assert_eq!([verified_word(0), verified_word(1), verified_word(6), verified_word(7), verified_word(-1)], [Some("Verified"), Some("DeviceNotPresent"), Some("Canceled"), None, None]);
        assert!((-2..20).filter(|n| verified_word(*n) == Some("Verified")).eq([0]));
    }
}
