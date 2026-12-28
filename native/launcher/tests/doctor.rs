//! THE DOCTOR'S OWN PROGRAM (Tynn #1440). Windows named the running Genie after the shortcut "Genie (doctor mode)", since both
//! shortcuts started Genie.exe. The doctor's starts `Genie Doctor.exe` beside it: a byte copy of the launcher, made by the
//! installer and by each start of the launcher, so nothing that says doctor points at Genie.exe.
mod common;

use common::live::*;
use common::*;
use genie_launcher::doctor;
use genie_launcher::layout::{launcher_executable_name, Roots};
use std::path::{Path, PathBuf};

/// Genie's launcher and its doctor's program in a folder of their own, as an installation has them.
fn installed(base: &Path) -> (PathBuf, PathBuf) {
    let folder = base.join("Programs of mine").join("Genie");
    std::fs::create_dir_all(&folder).unwrap();
    let launcher = folder.join(launcher_executable_name());
    std::fs::copy(env!("CARGO_BIN_EXE_genie"), &launcher).unwrap();
    assert_eq!(doctor::place(&launcher), Ok(true));
    let copy = folder.join("Genie Doctor.exe");
    assert!(copy.is_file(), "nothing at {}", copy.display());
    (launcher, copy)
}

fn said(r: &Roots, file: &str) -> String {
    std::fs::read_to_string(r.data.join(file)).unwrap_or_default()
}

#[test]
fn it_is_a_copy_of_the_launcher_made_again_when_it_differs() {
    let base = temp_dir("doctor-place");
    let launcher = base.join(launcher_executable_name());
    let copy = base.join("Genie Doctor.exe");
    std::fs::write(&launcher, b"one").unwrap();
    assert_eq!(doctor::place(&launcher), Ok(true));
    assert_eq!(std::fs::read(&copy).unwrap(), b"one");
    assert_eq!(doctor::place(&launcher), Ok(false), "the same program is not written again");
    std::fs::write(&launcher, b"two").unwrap();
    assert_eq!(doctor::place(&launcher), Ok(true));
    assert_eq!(std::fs::read(&copy).unwrap(), b"two");
    assert_eq!(std::fs::read_dir(&base).unwrap().count(), 2, "nothing else is left beside them");
}

#[test]
fn it_opens_the_doctor_and_names_genies_launcher_to_it() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("doctor-opens");
    install_fakes(&r, &key, &base);
    let (launcher, copy) = installed(&base);
    // As its shortcut starts it, and as somebody who opens the program itself does.
    for (n, given) in [(1, vec!["--doctor"]), (2, vec![])] {
        let out = run(genie_at(&copy, &r, &key).args(&given));
        assert!(out.status.success(), "{given:?}: {}", text(&out));
        wait_for("the doctor opens", 20, || said(&r, "client-env.txt").lines().count() == n);
        assert_eq!(said(&r, "client-args.txt").lines().last(), Some("--doctor"), "{given:?}");
    }
    let env = said(&r, "client-env.txt");
    assert!(env.lines().all(|l| l.contains(&format!("launcher={} ", launcher.display()))), "{env}");
    assert_eq!(launcher_pid(&r), None, "it never becomes the launcher");
}

#[test]
fn it_opens_also_when_genies_own_program_is_gone() {
    let _one = one_at_a_time();
    let (base, r, key) = setup("doctor-alone");
    install_fakes(&r, &key, &base);
    let (launcher, copy) = installed(&base);
    std::fs::remove_file(&launcher).unwrap();
    let out = run(genie_at(&copy, &r, &key).arg("--doctor"));
    assert!(out.status.success(), "{}", text(&out));
    wait_for("the doctor opens", 20, || said(&r, "client-env.txt").ends_with('\n'));
    let env = said(&r, "client-env.txt");
    assert!(env.contains(&format!("launcher={} ", copy.display())), "the program that is there: {env}");
}

#[cfg(windows)]
mod on_windows {
    use super::common::shortcuts::{places, plain, read, write, Mine, Said};
    use super::*;

    #[test]
    fn genies_program_and_its_doctors_are_both_called_genie() {
        assert_eq!(description(Path::new(env!("CARGO_BIN_EXE_genie"))).as_deref(), Some("Genie"));
        let base = temp_dir("doctor-name");
        let (launcher, copy) = installed(&base);
        assert_eq!(description(&launcher).as_deref(), Some("Genie"));
        assert_eq!(description(&copy).as_deref(), Some("Genie"));
    }

    /// The name Windows shows for a program that runs: its file's own description.
    fn description(program: &Path) -> Option<String> {
        use windows_sys::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
        let file = wide(&program.display().to_string());
        let what = wide(r"\StringFileInfo\040904B0\FileDescription");
        unsafe {
            let size = GetFileVersionInfoSizeW(file.as_ptr(), std::ptr::null_mut());
            if size == 0 {
                return None;
            }
            let mut block = vec![0u32; size as usize / 4 + 1];
            if GetFileVersionInfoW(file.as_ptr(), 0, size, block.as_mut_ptr().cast()) == 0 {
                return None;
            }
            let mut at: *mut core::ffi::c_void = std::ptr::null_mut();
            let mut length = 0u32;
            if VerQueryValueW(block.as_ptr().cast(), what.as_ptr(), &mut at, &mut length) == 0 || length == 0 {
                return None;
            }
            let read = std::slice::from_raw_parts(at.cast::<u16>(), length as usize);
            Some(String::from_utf16_lossy(read).trim_end_matches('\0').to_string())
        }
    }

    #[test]
    fn a_starting_launcher_points_the_doctors_shortcuts_at_it_and_no_others() {
        let _one = one_at_a_time();
        let (base, r, key) = setup("doctor-links");
        install_fakes(&r, &key, &base);
        let (launcher, copy) = installed(&base);
        // As 69.1 left it: no program of the doctor's.
        std::fs::remove_file(&copy).unwrap();
        let elsewhere = base.join("another").join("Genie.exe");
        let id = base.file_name().unwrap().to_string_lossy().to_string();
        let [programs, desktop, pins] = places();
        let all = |arguments: &str, program: &Path| Said {
            arguments: arguments.into(),
            description: "Open Genie in doctor mode".into(),
            folder: launcher.parent().unwrap().display().to_string(),
            picture: (launcher.display().to_string(), 0),
            app: "ai.genie.test".into(),
            ..plain(program)
        };
        let doctors = [programs.join(format!("{id} (doctor mode).lnk")), desktop.join(format!("{id} my doctor.lnk")), pins.join(format!("{id} doctor.lnk"))];
        let others = [
            (desktop.join(format!("{id} genie.lnk")), all("", &launcher)),
            (desktop.join(format!("{id} other word.lnk")), all("--doctor-not", &launcher)),
            (desktop.join(format!("{id} other genie.lnk")), all("--doctor", &elsewhere)),
        ];
        let _mine = Mine(doctors.iter().cloned().chain(others.iter().map(|(l, _)| l.clone())).collect());
        for l in &doctors {
            write(l, &all("--doctor", &launcher));
        }
        for (l, s) in &others {
            write(l, s);
        }
        let _l = start_with(&r, &key, genie_at(&launcher, &r, &key));
        for l in &doctors {
            wait_for("a doctor's shortcut starts the doctor's program", 20, || read(l).program == copy.display().to_string());
            assert_eq!(read(l), all("--doctor", &copy), "only its program");
        }
        assert_eq!(std::fs::read(&copy).unwrap(), std::fs::read(&launcher).unwrap());
        std::thread::sleep(std::time::Duration::from_secs(1));
        for (l, s) in &others {
            assert_eq!(&read(l), s, "{}", l.display());
        }
    }

    /// One that ran during an update is still the build before it. Told to serve, it leaves its bytes nowhere.
    #[test]
    fn a_doctors_program_of_an_older_build_does_not_change_the_one_above_the_builds() {
        use genie_launcher::forward;
        let _one = one_at_a_time();
        for genie_is_there in [true, false] {
            let (base, r, key) = setup("doctor-older");
            install_fakes(&r, &key, &base);
            let (launcher, copy) = installed(&base);
            let now = std::fs::read(&launcher).unwrap();
            std::fs::write(&copy, [now.clone(), b"an older build".to_vec()].concat()).unwrap();
            assert_eq!(forward::place(&r, &launcher), Ok(true));
            if !genie_is_there {
                std::fs::remove_file(&launcher).unwrap();
            }
            let _l = start_with(&r, &key, genie_at(&copy, &r, &key));
            // It answers only once that part of its start is over.
            drop(Wire::hello(&r));
            assert!(std::fs::read(forward::path(&r)).unwrap() == now, "Genie.exe there: {genie_is_there}");
        }
    }

    #[test]
    fn a_copy_that_cannot_be_made_leaves_the_shortcut_as_it_was() {
        let _one = one_at_a_time();
        let (base, r, key) = setup("doctor-no-copy");
        install_fakes(&r, &key, &base);
        let (launcher, copy) = installed(&base);
        // A folder in its place: no program can be put there.
        std::fs::remove_file(&copy).unwrap();
        std::fs::create_dir(&copy).unwrap();
        let link = places()[1].join(format!("{} doctor.lnk", base.file_name().unwrap().to_string_lossy()));
        let _mine = Mine(vec![link.clone()]);
        let was = Said { arguments: "--doctor".into(), ..plain(&launcher) };
        write(&link, &was);
        let _l = start_with(&r, &key, genie_at(&launcher, &r, &key));
        std::thread::sleep(std::time::Duration::from_secs(6));
        assert_eq!(read(&link), was);
        assert_eq!(std::fs::read_dir(copy.parent().unwrap()).unwrap().count(), 2, "no half of a copy is left");
    }
}
