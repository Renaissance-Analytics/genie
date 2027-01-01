; THE LAUNCHER'S INSTALLER (Tynn #1058 L3; the envelope's .ai/plans/genie-2-host-split-2026-10-31.md, "Launcher build
; spec"). electron-builder builds it from a folder that holds Genie.exe (the launcher, native/launcher) and packages\ (the
; client, browser and host packages of this release, each with its signed manifest): scripts/build-track-packages.mjs
; `installer`. It is today's installer shape: the same appId and folder (%LOCALAPPDATA%\Programs\Genie), one click, per
; user, never elevated, so every shortcut, pinned taskbar item and Run value that names Genie.exe now names the launcher.
;
; THE BARE INSTALL, AND THE LAUNCHER'S WINDOW. The install screens (choose, installing, ready) are the owner's direction C,
; "Wish Orb", rendered in WebView2. NSIS cannot host a webview for its install step cleanly, so this installer only puts
; the launcher and its packages in place and opens Genie: the launcher, finding nothing installed and packages\ beside it,
; shows those screens itself (native/launcher/src/ui.rs), installs from packages\ and removes it, so the NSIS folder holds
; the launcher alone. A fresh computer gets the client, the browser and the host (Tynn #1801).
;
; AUTOMATED (and electron-updater's silent run): Genie-setup.exe /S [/PROFILE=both|client] shows nothing; the launcher
; installs the packages here (`Genie.exe install --from`), checking each signature and every file exactly as a download
; is, and a launcher that refuses fails the install with its words. /PROFILE is for the tests: no window offers it. Without it
; none is named to the launcher, which keeps what this computer has (Tynn #1777).
;
; THE UNINSTALL: only a real one (an update also runs the old uninstaller over the folder) asks the launcher to stop the
; host gracefully and remove the code root. The data root (~\.genie) is kept, as it always was.

; OVER A GENIE THAT IS THERE (Tynn #1532). Double-clicked, or run with /S, on a computer where the launcher has installed
; Genie, this installer does not install: it brings an update to that Genie, and the launcher it carries does it
; (native/launcher/src/over.rs): the question first, in Genie's own window, then the update as from inside Genie, by the
; launcher that runs. electron-builder's steps for a program that runs, and for the old version, never come: they emptied
; the folder of a Genie that ran on, its uninstaller with it, and replaced Genie.exe alone. What is left to this script is
; what only an installer has: its packages, unpacked once they are wanted, and the uninstaller, the licences and Windows'
; app entry, written when the update has happened (or first, where an earlier installer took them away).
; The first install, the move from the single app and electron-updater's run (--updated) go as they always did.

!include LogicLib.nsh
!include FileFunc.nsh

; electron-builder takes these two in only where nobody defines customCheckAppRunning, and its own check needs them.
!include "getProcessInfo.nsh"
Var pid

!ifndef BUILD_UNINSTALLER
  ; What the launcher needs before the packages are unpacked, and the files beside Genie.exe: scripts/build-track-packages.mjs.
  !define GENIE_OVER "${PROJECT_DIR}\release\tracks\over"
  ; "" (none was given), or the launcher's own words for it.
  Var GenieProfile
  ; "" (no Genie of the launcher's is there), "asks" or "silent".
  Var GenieOver
  Var GenieOverDir
  Var GenieOverProcess
  Var GenieOverAnswer

  !macro customInit
    StrCpy $GenieProfile ""
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/PROFILE=" $R1
    ${ifNot} ${Errors}
      ${if} $R1 == "client"
        StrCpy $GenieProfile " --profile client"
      ${elseif} $R1 == "both"
        StrCpy $GenieProfile " --profile both"
      ${else}
        MessageBox MB_ICONSTOP "This installer does not know the option /PROFILE=$R1." /SD IDOK
        SetErrorLevel 2
        Quit
      ${endif}
    ${endif}
    !insertmacro genieOverLook
  !macroend

  ; Whether this is an update of a Genie that is there. Only here can the installer's own window still be kept away.
  !macro genieOverLook
    StrCpy $GenieOver ""
    ${ifNot} ${isUpdated}
    ${andIf} ${FileExists} "$LOCALAPPDATA\Genie\state.json"
      InitPluginsDir
      StrCpy $GenieOverDir "$PLUGINSDIR\over"
      SetOutPath "$GenieOverDir\manifests"
      File "${GENIE_OVER}\manifests\*.*"
      SetOutPath "$GenieOverDir"
      File "${GENIE_OVER}\Genie.exe"
      nsExec::Exec '"$GenieOverDir\Genie.exe" over look --from "$GenieOverDir\manifests"'
      Pop $GenieOverAnswer
      SetOutPath "$TEMP"
      ${if} $GenieOverAnswer != 10
        StrCpy $GenieOver "asks"
        ${if} ${Silent}
          StrCpy $GenieOver "silent"
        ${endif}
        SetSilent silent
      ${endif}
    ${endif}
  !macroend

  ; The packages, unpacked where the launcher that asks for them reads them.
  !macro genieOverPackages
    ClearErrors
    ; The very file and setting electron-builder's own step has, so that it is in the installer once.
    !ifdef COMPRESS
      SetCompress off
    !endif
    File "/oname=$PLUGINSDIR\over-app.${COMPRESSION_METHOD}" "${APP_64}"
    !ifdef COMPRESS
      SetCompress "${COMPRESS}"
    !endif
    SetOutPath "$GenieOverDir\files"
    Nsis7z::Extract "$PLUGINSDIR\over-app.${COMPRESSION_METHOD}"
    SetOutPath "$TEMP"
    Delete "$PLUGINSDIR\over-app.${COMPRESSION_METHOD}"
    ${if} ${FileExists} "$GenieOverDir\files\packages\*.*"
      FileOpen $0 "$GenieOverDir\have-packages" w
    ${else}
      FileOpen $0 "$GenieOverDir\no-packages" w
    ${endif}
    FileClose $0
  !macroend

  ; This installer's own files in Genie's folder. The uninstaller is written beside the old one and moved over it, so there
  ; is one at every moment. Genie.exe is the launcher's to replace, never this script's.
  !macro genieOverFolder
    ClearErrors
    SetOutPath "$INSTDIR"
    File "${GENIE_OVER}\LICENSE"
    File "${GENIE_OVER}\NOTICE"
    File "${GENIE_OVER}\THIRD-PARTY-NOTICES"
    !ifdef UNINSTALLER_ICON
      File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
    !endif
    File "/oname=uninstaller.new" "${UNINSTALLER_OUT_FILE}"
    SetOutPath "$TEMP"
    ; MOVEFILE_REPLACE_EXISTING and MOVEFILE_WRITE_THROUGH
    System::Call 'kernel32::MoveFileExW(w "$INSTDIR\uninstaller.new", w "$INSTDIR\${UNINSTALL_FILENAME}", i 9) i.r0'
    ${if} $0 == 0
    ${orIf} ${Errors}
      Delete "$INSTDIR\uninstaller.new"
      FileOpen $0 "$GenieOverDir\no-folder" w
    ${else}
      !insertmacro genieDoctor
      !insertmacro registryAddInstallInfo
      ; What an earlier installer left beside a Genie that ran.
      RMDir /r "$INSTDIR\packages"
      FileOpen $0 "$GenieOverDir\have-folder" w
    ${endif}
    FileClose $0
  !macroend

  ; The launcher this installer carries does the update; this script answers it until it ends, and ends with its answer.
  !macro genieOverRun
    StrCpy $R9 ""
    ${ifNot} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
    ${orIfNot} ${FileExists} "$INSTDIR\LICENSE"
    ${orIfNot} ${FileExists} "$INSTDIR\NOTICE"
    ${orIfNot} ${FileExists} "$INSTDIR\THIRD-PARTY-NOTICES"
      StrCpy $R9 " --damaged"
    ${endif}
    ${if} $GenieOver == "silent"
      StrCpy $R9 "$R9 --silent"
    ${endif}
    System::Call 'kernel32::GetCurrentProcessId() i.r0'
    ${StdUtils.ExecShellWaitEx} $1 $GenieOverProcess "$GenieOverDir\Genie.exe" "open" 'over --from "$GenieOverDir\manifests" --folder "$INSTDIR" --hand "$GenieOverDir" --installer $0$R9'
    ${if} $1 != "ok"
      ${if} $GenieOver == "asks"
        System::Call 'user32::MessageBoxW(p 0, w "Genie was not updated: the installer could not start its launcher. Nothing was changed.", w "Genie", i 0x10010)'
      ${endif}
      SetErrorLevel 3
      Quit
    ${endif}
    ; StdUtils writes the handle as "hProc:" and eight hex digits; its own wait has no end, and this one answers in between.
    StrCpy $GenieOverProcess $GenieOverProcess "" 6
    StrCpy $GenieOverProcess "0x$GenieOverProcess"
    ${do}
      System::Call 'kernel32::WaitForSingleObject(p $GenieOverProcess, i 150) i.s'
      Pop $GenieOverAnswer
      ${if} $GenieOverAnswer != 258
        ${exitDo}
      ${endif}
      ${if} ${FileExists} "$GenieOverDir\want-packages"
        Delete "$GenieOverDir\want-packages"
        !insertmacro genieOverPackages
      ${endif}
      ${if} ${FileExists} "$GenieOverDir\want-folder"
        Delete "$GenieOverDir\want-folder"
        !insertmacro genieOverFolder
      ${endif}
    ${loop}
    ${if} $GenieOverAnswer == 0
      System::Call 'kernel32::GetExitCodeProcess(p $GenieOverProcess, *i .s)'
      Pop $GenieOverAnswer
    ${else}
      ; It could not be waited for: how it ended is not known, and that is never "done".
      StrCpy $GenieOverAnswer 3
    ${endif}
    System::Call 'kernel32::CloseHandle(p $GenieOverProcess)'
    ${if} $GenieOver == "silent"
      ; Said where the installer was started, when that has an output to say it on.
      ClearErrors
      FileOpen $0 "$GenieOverDir\said" r
      ${ifNot} ${Errors}
        FileRead $0 $R8
        FileClose $0
        System::Call 'kernel32::GetStdHandle(i -11) p.s'
        Pop $0
        ${if} $0 == 0
          System::Call 'kernel32::AttachConsole(i -1)'
          System::Call 'kernel32::GetStdHandle(i -11) p.s'
          Pop $0
        ${endif}
        ${if} $0 != 0
          FileWrite $0 "$R8$\r$\n"
        ${endif}
      ${endif}
    ${endif}
    SetErrorLevel $GenieOverAnswer
    Quit
  !macroend
!endif

; electron-builder's check for a Genie that runs, at the start of the install and of the uninstall.
!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    ${if} $GenieOver != ""
      !insertmacro genieOverRun
    ${endif}
  !endif
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro genieDoctor
  ; Genie and Genie (doctor mode) in the Start menu (the owner, 2026-10-13: "two shortcuts, normal and doctor");
  ; electron-builder makes the first. The doctor's starts a program of its own, a copy of the launcher (Tynn #1440,
  ; native/launcher/src/doctor.rs): Windows may name a running program after a shortcut that starts it. Without the copy
  ; there is no such shortcut, never one to Genie.exe.
  CopyFiles /SILENT "$INSTDIR\Genie.exe" "$INSTDIR\Genie Doctor.exe"
  ${if} ${FileExists} "$INSTDIR\Genie Doctor.exe"
    CreateShortCut "$SMPROGRAMS\${SHORTCUT_NAME} (doctor mode).lnk" "$INSTDIR\Genie Doctor.exe" "--doctor" "$INSTDIR\Genie Doctor.exe" 0 "" "" "Open Genie in doctor mode: only genie runs, to diagnose and repair this install"
  ${endif}
  ClearErrors
!macroend

!macro customInstall
  !insertmacro genieDoctor
  ClearErrors
  ${if} ${Silent}
    DetailPrint "Installing Genie's programs..."
    ; THE BRIDGE (Tynn #1058 L9): electron-updater runs this silently over the single app, whose window has just closed.
    ; The launcher's card says what is happening until its client window is up, never a blank desktop.
    ${if} ${isUpdated}
      Exec '"$INSTDIR\Genie.exe" moving-card'
    ${endif}
    nsExec::ExecToLog '"$INSTDIR\Genie.exe" install$GenieProfile --from "$INSTDIR\packages" --yes'
    Pop $0
    RMDir /r "$INSTDIR\packages"
    ${if} $0 != 0
      SetErrorLevel 3
      Abort "Genie's programs could not be installed (the launcher answered $0)."
    ${endif}
  ${endif}
  ; Otherwise packages\ stays for the launcher's first run, which the installer starts now (its run-after-finish).
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::ExecToLog '"$INSTDIR\Genie.exe" uninstall --yes'
    Pop $0
  ${endif}
  Delete "$SMPROGRAMS\${SHORTCUT_NAME} (doctor mode).lnk"
  Delete "$INSTDIR\Genie Doctor.exe"
!macroend
