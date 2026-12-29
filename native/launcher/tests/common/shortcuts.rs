//! Windows' shortcuts and the genie:// entry, written and read as a program of Windows' would (Tynn #1456).
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use windows::core::{Interface, GUID, HSTRING};
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, IPersistFile, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ};
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
use windows_sys::Win32::System::Registry::{RegDeleteTreeW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_SZ};

/// What Windows groups a program's windows by.
const APP_ID: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0x9f4c2855_9f79_4b39_a8d0_e1d42de1d5f3), pid: 5 };

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Said {
    pub program: String,
    pub arguments: String,
    pub description: String,
    pub folder: String,
    pub picture: (String, i32),
    pub hotkey: u16,
    pub app: String,
}

fn text(read: &[u16]) -> String {
    let end = read.iter().position(|&c| c == 0).unwrap_or(read.len());
    OsString::from_wide(&read[..end]).to_string_lossy().into_owned()
}

fn made() -> (IShellLinkW, IPersistFile) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
        let file = shell.cast::<IPersistFile>().unwrap();
        (shell, file)
    }
}

pub fn write(link: &Path, s: &Said) {
    std::fs::create_dir_all(link.parent().unwrap()).unwrap();
    let (shell, file) = made();
    unsafe {
        shell.SetPath(&HSTRING::from(s.program.as_str())).unwrap();
        shell.SetArguments(&HSTRING::from(s.arguments.as_str())).unwrap();
        shell.SetDescription(&HSTRING::from(s.description.as_str())).unwrap();
        shell.SetWorkingDirectory(&HSTRING::from(s.folder.as_str())).unwrap();
        shell.SetIconLocation(&HSTRING::from(s.picture.0.as_str()), s.picture.1).unwrap();
        shell.SetHotkey(s.hotkey).unwrap();
        let store: IPropertyStore = shell.cast().unwrap();
        store.SetValue(&APP_ID, &PROPVARIANT::from(s.app.as_str())).unwrap();
        store.Commit().unwrap();
        file.Save(&HSTRING::from(link), true).unwrap();
    }
}

pub fn read(link: &Path) -> Said {
    let (shell, file) = made();
    unsafe {
        file.Load(&HSTRING::from(link), STGM_READ).unwrap();
        let mut s = Said::default();
        let mut at = [0u16; 1024];
        shell.GetPath(&mut at, std::ptr::null_mut(), 0).unwrap();
        s.program = text(&at);
        at = [0; 1024];
        shell.GetArguments(&mut at).unwrap();
        s.arguments = text(&at);
        at = [0; 1024];
        shell.GetDescription(&mut at).unwrap();
        s.description = text(&at);
        at = [0; 1024];
        shell.GetWorkingDirectory(&mut at).unwrap();
        s.folder = text(&at);
        at = [0; 1024];
        let mut n = 0i32;
        shell.GetIconLocation(&mut at, &mut n).unwrap();
        s.picture = (text(&at), n);
        s.hotkey = shell.GetHotkey().unwrap();
        let store: IPropertyStore = shell.cast().unwrap();
        s.app = store.GetValue(&APP_ID).unwrap().to_string();
        s
    }
}

/// A shortcut that starts `program` and says nothing else.
pub fn plain(program: &Path) -> Said {
    Said { program: program.display().to_string(), ..Said::default() }
}

fn from_env(var: &str) -> PathBuf {
    PathBuf::from(std::env::var_os(var).unwrap())
}

/// The three places this person's shortcuts are in: the Start menu, the desktop, the taskbar's pins.
pub fn places() -> [PathBuf; 3] {
    let roaming = from_env("APPDATA");
    [
        roaming.join(r"Microsoft\Windows\Start Menu\Programs"),
        from_env("USERPROFILE").join("Desktop"),
        roaming.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
    ]
}

/// Files of a test's own in those places: gone with it.
pub struct Mine(pub Vec<PathBuf>);
impl Drop for Mine {
    fn drop(&mut self) {
        for f in &self.0 {
            // (A folder among them, last, once it is empty.)
            let _ = std::fs::remove_file(f).or_else(|_| std::fs::remove_dir(f));
        }
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

pub fn key_says(key: &str) -> Option<String> {
    let mut buf = [0u16; 2048];
    let mut size = std::mem::size_of_val(&buf) as u32;
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, wide(key).as_ptr(), wide("").as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) };
    if r == 0 { Some(text(&buf)) } else { None }
}

pub fn write_key(key: &str, says: &str) {
    let d = wide(says);
    assert_eq!(unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, wide(key).as_ptr(), wide("").as_ptr(), REG_SZ, d.as_ptr().cast(), (d.len() * 2) as u32) }, 0);
}

pub fn remove_key(key: &str) {
    unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, wide(key).as_ptr()) };
}

/// What everybody may do with `key`: "KR" reads it and no more, "KA" everything (the owner may always change this).
pub fn allow(key: &str, rights: &str) {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW;
    use windows_sys::Win32::Security::{DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR};
    use windows_sys::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, RegSetKeySecurity, HKEY};
    const WRITE_DAC: u32 = 0x0004_0000;
    let mut said: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let mut open: HKEY = std::ptr::null_mut();
    unsafe {
        assert_ne!(ConvertStringSecurityDescriptorToSecurityDescriptorW(wide(&format!("D:P(A;;{rights};;;WD)")).as_ptr(), 1, &mut said, std::ptr::null_mut()), 0);
        assert_eq!(RegOpenKeyExW(HKEY_CURRENT_USER, wide(key).as_ptr(), 0, WRITE_DAC, &mut open), 0);
        assert_eq!(RegSetKeySecurity(open, DACL_SECURITY_INFORMATION, said), 0);
        RegCloseKey(open);
        LocalFree(said);
    }
}

/// A key of a test's own: gone with it.
pub struct Key(pub String);
impl Drop for Key {
    fn drop(&mut self) {
        remove_key(&self.0);
    }
}

/// This user's real genie:// entry, put back as it was when the test ends.
pub struct LinkEntry(Option<String>);
impl LinkEntry {
    pub fn set(says: &str) -> LinkEntry {
        let was = key_says(genie_launcher::entries::LINK_KEY);
        write_key(genie_launcher::entries::LINK_KEY, says);
        LinkEntry(was)
    }
}
impl Drop for LinkEntry {
    fn drop(&mut self) {
        match &self.0 {
            Some(was) => write_key(genie_launcher::entries::LINK_KEY, was),
            None => remove_key(genie_launcher::entries::LINK_KEY),
        }
    }
}
