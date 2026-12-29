//! WHAT ON THIS COMPUTER STILL NAMES ONE BUILD OF GENIE'S CLIENT (Tynn #1456). On Windows the client used to write its own
//! program into the Start menu's Genie, into the genie:// entry and into what a pressed notice starts, and a person's own
//! shortcut may name it too: a taskbar pin, one on the desktop. Opened so, Genie's window has no launcher behind it. The launcher corrects them as it starts,
//! before it opens a window or starts a host: they name the program above the builds instead (forward.rs).
//!
//! Only an entry that names `<code root>/client/<build>/genie-client.exe` is touched, and only its program: what it is
//! started with, its name and what Windows groups its windows by stay. One that cannot be corrected stays as it was, the
//! log says so, and the next start tries again.

use crate::forward;
use crate::layout::{client_executable_name, Roots, Track};
use std::path::Path;

/// The command Windows starts for a genie:// link, below HKEY_CURRENT_USER.
pub const LINK_KEY: &str = r"Software\Classes\genie\shell\open\command";

/// The programs Windows starts for others, each below a number of its own: the one for Genie's notices among them.
pub const NOTICES_KEY: &str = r"Software\Classes\CLSID";

/// Two paths that name the same place as Windows reads them: either separator, any case.
pub(crate) fn same(a: &Path, b: &Path) -> bool {
    let parts = |p: &Path| p.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect::<Vec<_>>();
    parts(a) == parts(b)
}

/// Whether `program` is the client's program in one of these roots' own builds.
pub fn names_a_build(roots: &Roots, program: &Path) -> bool {
    let named = |p: Option<&std::ffi::OsStr>| p.and_then(|n| n.to_str()).map(|n| n.to_string());
    let Some(folder) = program.parent() else { return false };
    if !named(program.file_name()).map_or(false, |n| n.eq_ignore_ascii_case(client_executable_name())) {
        return false;
    }
    named(folder.file_name()).and_then(|build| roots.build_dir(Track::Client, &build)).map_or(false, |own| same(&own, folder))
}

/// `command` with the program above the builds in the place of a build's; `None` when it names no build of these roots.
/// Everything behind the program stays as it is written.
pub fn turned(roots: &Roots, command: &str) -> Option<String> {
    let (program, rest) = match command.strip_prefix('"') {
        Some(quoted) => quoted.split_once('"')?,
        // Written without quotes it ends with the program's name, whatever spaces stand before it.
        None => {
            let name = client_executable_name();
            let end = command.to_ascii_lowercase().find(name)? + name.len();
            command.split_at(end)
        }
    };
    if !(rest.is_empty() || rest.starts_with(' ')) || !names_a_build(roots, Path::new(program)) {
        return None;
    }
    Some(format!("\"{}\"{rest}", forward::path(roots).display()))
}

/// The genie:// entry's command, `turned`, with a `--` before its address: what stands behind one is an address and nothing
/// else. An entry that has it, bare or quoted as Electron quotes each argument, keeps the one it has.
pub fn link_turned(roots: &Roots, command: &str) -> Option<String> {
    let turned = turned(roots, command)?;
    // The program is quoted by `turned`, and no path holds a quote.
    let end = turned[1..].find('"')? + 2;
    let (program, rest) = turned.split_at(end);
    let separated = rest.split("\"%1\"").next().unwrap_or("").split(' ').any(|word| word == "--" || word == "\"--\"");
    Some(if rest.is_empty() || separated { turned } else { format!("{program} --{rest}") })
}

/// The command in `key` corrected (its default value): `true` when it was, `false` when it needed nothing.
#[cfg(windows)]
fn command(roots: &Roots, key: &str, turned: fn(&Roots, &str) -> Option<String>) -> Result<bool, String> {
    match crate::logon::reg::read(key, "").and_then(|now| turned(roots, &now)) {
        Some(new) => crate::logon::reg::write(key, "", &new).map(|_| true),
        None => Ok(false),
    }
}

/// The genie:// entry in `key`, corrected.
#[cfg(windows)]
pub fn link(roots: &Roots, key: &str) -> Result<bool, String> {
    command(roots, key, link_turned)
}

/// What Windows starts for a pressed notice when Genie is not running, corrected below `all`: how many were. Electron
/// writes it at a client's first notice, with that build's own program, under a number it has made up. One that cannot be
/// written keeps none of the others from it, and is named in the failure.
#[cfg(windows)]
pub fn notices(roots: &Roots, all: &str) -> Result<usize, String> {
    let mut corrected = 0;
    let mut refused = Vec::new();
    for id in crate::logon::reg::below(all) {
        match command(roots, &format!(r"{all}\{id}\LocalServer32"), turned) {
            Ok(true) => corrected += 1,
            Ok(false) => {}
            Err(why) => refused.push(why),
        }
    }
    if refused.is_empty() { Ok(corrected) } else { Err(refused.join("; ")) }
}

/// How long a start of the launcher waits for this: Windows' own shortcut code reads folders that may be slow or away.
#[cfg(windows)]
const WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// One correction at a time, wherever it was asked for: a start, an update, a window that attached or ended.
#[cfg(windows)]
static WRITING: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(windows)]
fn writing() -> std::sync::MutexGuard<'static, ()> {
    WRITING.lock().unwrap_or_else(|p| p.into_inner())
}

/// The two entries of the registry, corrected: the ones a client writes by itself as it starts and at its first notice.
#[cfg(windows)]
pub fn registered(roots: &Roots) {
    let _one = writing();
    // Never to a program that is not there.
    if !forward::path(roots).is_file() {
        return;
    }
    said("the genie:// links", link(roots, LINK_KEY));
    said("a pressed notice", notices(roots, NOTICES_KEY).map(|n| n > 0));
}

/// The window `pid` has attached. The genie:// entry named its build before that. What a pressed notice starts names it from
/// its first notice on, and Windows starts that only when the window's process is no longer there: both are corrected now
/// and again once it has ended. Neither the window nor the launcher waits for it.
#[cfg(windows)]
pub fn attached(roots: &Roots, pid: u32) {
    // Taken here, while that window waits for its answer. One already gone is corrected below all the same.
    let window = crate::win::Held::open(pid);
    let roots = roots.clone();
    std::thread::spawn(move || {
        registered(&roots);
        if let Some(window) = window {
            window.ended();
            registered(&roots);
        }
    });
}

/// Every entry there is, corrected, and the doctor's shortcuts given its own program (doctor.rs). It comes back after `WAIT`
/// at the latest; what is left then goes on beside it.
#[cfg(windows)]
pub fn correct(roots: &Roots) {
    let (done, wait) = std::sync::mpsc::channel();
    let roots = roots.clone();
    std::thread::spawn(move || {
        registered(&roots);
        // Never to a program that is not there.
        let above = forward::path(&roots).is_file();
        let genie = crate::doctor::ready();
        for link in links::all() {
            let _one = writing();
            if above {
                said(&link.display().to_string(), shortcut(&roots, &link));
            }
            match genie.as_ref().map(|me| crate::doctor::shortcut(me, &link)) {
                Some(Ok(true)) => eprintln!("genie: {} starts the doctor's own program now", link.display()),
                Some(Err(why)) => left(&link.display().to_string(), &why),
                Some(Ok(false)) | None => {}
            }
        }
        let _ = done.send(());
    });
    if wait.recv_timeout(WAIT).is_err() {
        eprintln!("genie: the shortcuts to Genie are still being read; the launcher goes on");
    }
}

#[cfg(windows)]
fn said(what: &str, corrected: Result<bool, String>) {
    match corrected {
        Ok(true) => eprintln!("genie: {what} named one build of Genie's window and now opens Genie through the launcher"),
        Ok(false) => {}
        Err(why) => left(what, &why),
    }
}

/// What could not be corrected, in the log: once, however often it is tried again.
#[cfg(windows)]
fn left(what: &str, why: &str) {
    static SAID: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
    let line = format!("genie: {what} was left as it was: {why}");
    let mut before = SAID.lock().unwrap_or_else(|p| p.into_inner());
    if !before.contains(&line) {
        eprintln!("{line}");
        before.push(line);
    }
}

/// The shortcut `link` corrected: `true` when it was, `false` when it names something else.
#[cfg(windows)]
pub fn shortcut(roots: &Roots, link: &Path) -> Result<bool, String> {
    let Some(was) = links::may_name(link, client_executable_name()) else { return Ok(false) };
    let _com = links::Com::start();
    let is_build = |p: &Path| names_a_build(roots, p);
    let to = forward::path(roots);
    if !links::target(link)?.map_or(false, |p| is_build(&p)) {
        return Ok(false);
    }
    turn(link, &was, &to, &is_build)
}

/// `link`, whose bytes are `was`, made to start `to`, and read again to see that it does. One that could not be written whole
/// is put back as it was.
#[cfg(windows)]
pub(crate) fn turn(link: &Path, was: &[u8], to: &Path, is_build: &dyn Fn(&Path) -> bool) -> Result<bool, String> {
    let written = links::point(link, to, is_build).and_then(|_| match links::target(link)? {
        Some(now) if same(&now, to) => Ok(true),
        now => Err(format!("it was written and names {now:?}")),
    });
    written.map_err(|why| {
        if std::fs::read(link).map_or(false, |now| now == was) {
            return why;
        }
        match std::fs::write(link, was) {
            Ok(()) => why,
            Err(e) => format!("{why}; and it could not be put back: {e}"),
        }
    })
}

/// Windows' shortcuts, read and written by Windows' own code for them.
#[cfg(windows)]
pub(crate) mod links {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use std::path::{Path, PathBuf};
    use windows::core::{Interface, GUID, HSTRING};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM, STGM_READ, STGM_READWRITE,
    };
    use windows::Win32::UI::Shell::{
        FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_RoamingAppData, IShellLinkW, SHChangeNotify, SHGetKnownFolderPath, ShellLink, KF_FLAG_DEFAULT, SHCNE_UPDATEITEM, SHCNF_PATHW,
    };

    /// No shortcut is larger; a file that is one only by its name is not read whole.
    const LARGEST: u64 = 1024 * 1024;

    /// Windows' COM on this thread, for as long as it is kept.
    pub struct Com(bool);
    impl Com {
        pub fn start() -> Com {
            Com(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok())
        }
    }
    impl Drop for Com {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    fn known(id: &GUID) -> Option<PathBuf> {
        unsafe {
            let at = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
            let path = OsString::from_wide(at.as_wide());
            CoTaskMemFree(Some(at.as_ptr() as *const _));
            Some(PathBuf::from(path))
        }
    }

    /// The shortcuts in `folder`, and in the folders below it when `deep`. A link to another folder is not followed.
    fn below(folder: &Path, deep: bool, found: &mut Vec<PathBuf>) {
        let Ok(there) = std::fs::read_dir(folder) else { return };
        for e in there.flatten() {
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_dir() && deep {
                below(&e.path(), deep, found);
            } else if !kind.is_dir() && e.path().extension().map_or(false, |x| x.eq_ignore_ascii_case("lnk")) {
                found.push(e.path());
            }
        }
    }

    /// This person's shortcuts: the Start menu's programs, the desktop (wherever it is), and what is pinned to the taskbar
    /// or to Start.
    pub fn all() -> Vec<PathBuf> {
        let mut found = Vec::new();
        if let Some(programs) = known(&FOLDERID_Programs) {
            below(&programs, true, &mut found);
        }
        if let Some(desktop) = known(&FOLDERID_Desktop) {
            below(&desktop, false, &mut found);
        }
        if let Some(roaming) = known(&FOLDERID_RoamingAppData) {
            below(&roaming.join(r"Microsoft\Internet Explorer\Quick Launch"), true, &mut found);
        }
        found
    }

    /// The bytes of `link` when the word `name` stands in it, in either of the two ways a shortcut writes text. Every other
    /// shortcut of the person's is left at that, never opened by Windows' code.
    pub fn may_name(link: &Path, name: &str) -> Option<Vec<u8>> {
        if std::fs::metadata(link).ok()?.len() > LARGEST {
            return None;
        }
        let bytes = std::fs::read(link).ok()?;
        let wide: Vec<u8> = name.encode_utf16().flat_map(|c| c.to_le_bytes()).collect();
        let has = |word: &[u8]| bytes.windows(word.len()).any(|w| w.eq_ignore_ascii_case(word));
        if has(name.as_bytes()) || has(&wide) { Some(bytes) } else { None }
    }

    fn open(link: &Path, mode: STGM) -> Result<(IShellLinkW, IPersistFile), String> {
        let opened = || -> windows::core::Result<(IShellLinkW, IPersistFile)> {
            unsafe {
                let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                let file: IPersistFile = shell.cast()?;
                file.Load(&HSTRING::from(link), mode)?;
                Ok((shell, file))
            }
        };
        opened().map_err(|e| format!("it could not be read: {e}"))
    }

    fn path_of(read: &[u16]) -> Option<PathBuf> {
        let end = read.iter().position(|&c| c == 0).unwrap_or(read.len());
        if end == 0 { None } else { Some(PathBuf::from(OsString::from_wide(&read[..end]))) }
    }

    fn target_of(shell: &IShellLinkW) -> Option<PathBuf> {
        let mut at = [0u16; 1024];
        unsafe { shell.GetPath(&mut at, std::ptr::null_mut(), 0) }.ok()?;
        path_of(&at)
    }

    /// The program `link` starts; `None` when it starts none (a page, a folder of Windows').
    pub fn target(link: &Path) -> Result<Option<PathBuf>, String> {
        open(link, STGM_READ).map(|(shell, _)| target_of(&shell))
    }

    /// What `link` hands to the program it starts.
    pub fn arguments(link: &Path) -> Result<String, String> {
        let (shell, _file) = open(link, STGM_READ)?;
        // Windows allows a shortcut's arguments no more than this (INFOTIPSIZE).
        let mut text = [0u16; 1024];
        unsafe { shell.GetArguments(&mut text) }.map_err(|e| format!("its arguments could not be read: {e}"))?;
        Ok(path_of(&text).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default())
    }

    /// `link` made to start `to`. Its start folder and its picture follow only where they are that build's too.
    pub fn point(link: &Path, to: &Path, is_build: &dyn Fn(&Path) -> bool) -> Result<(), String> {
        let (shell, file) = open(link, STGM_READWRITE)?;
        let write = || -> windows::core::Result<()> {
            unsafe {
                let mut text = [0u16; 1024];
                let mut icon = 0i32;
                let folder = shell.GetWorkingDirectory(&mut text).ok().and_then(|_| path_of(&text));
                text = [0; 1024];
                let picture = shell.GetIconLocation(&mut text, &mut icon).ok().and_then(|_| path_of(&text));
                shell.SetPath(&HSTRING::from(to))?;
                let program = |f: PathBuf| f.join(crate::layout::client_executable_name());
                if let (true, Some(above)) = (folder.map_or(false, |f| is_build(&program(f))), to.parent()) {
                    shell.SetWorkingDirectory(&HSTRING::from(above))?;
                }
                if picture.map_or(false, |p| is_build(&p)) {
                    shell.SetIconLocation(&HSTRING::from(to), 0)?;
                }
                let at = HSTRING::from(link);
                file.Save(&at, true)?;
                SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW, Some(at.as_ptr() as *const _), None);
                Ok(())
            }
        };
        write().map_err(|e| format!("it could not be written: {e}"))
    }
}
