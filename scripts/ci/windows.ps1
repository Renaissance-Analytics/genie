<#
GENIE'S WINDOWS CI, ON OUR OWN MACHINE (Tynn issue #692; the owner, 2026-11-11: "ALL CI IS LOCAL OR IN AZURE").

    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ci\windows.ps1                 every row, in ci.yml's order
    ... -File scripts\ci\windows.ps1 -Only unit,smoke                                           only these rows
    ... -File scripts\ci\windows.ps1 -From local-door                                           this row and every row after it
    ... -File scripts\ci\windows.ps1 -List                                                      the row names, in order

ON AN AZURE WINDOWS VM (the envelope's scripts/azure/run-job.sh), as the standard user `genie`, never an Administrator.
The window rows need the person's desktop (Electron windows, Credential Manager), so the whole script runs in genie's
logged-on session. A job file of one line does it:

    In-Session scripts/ci/windows.ps1 150

In-Session passes no arguments, so a run that wants fewer rows writes them first, in the same job file:

    Set-Content ci-rows.txt '-Only unit,smoke'; In-Session scripts/ci/windows.ps1 60

NEVER on a person's desktop: the rows open real windows, start real hosts, write to ~\.genie and end processes.

Each row is a step of ci.yml's Windows jobs (`unit (windows)`, `a real window (windows)`, the Windows leg of `it
packages`), with the same command, and it passes or fails on the same thing. One line per row, `ROW <name> PASS|FAIL
<seconds>`, then `CI WINDOWS PASS|FAIL`; the exit code is 1 when any row failed. A row's whole output is in
ci-out\<name>.log, and its end is printed when it fails. A failed row does not stop the run.

WHERE IT DIFFERS FROM ci.yml, and why:
  - GitHub's runner set CI=true, and the row scripts took it as "this is a test machine". Here the machine says so
    itself (Declare-TestMachine): its user is `genie`, the test VMs' user, or GENIE_TEST_MACHINE=1 was given. CI is
    not set.
  - GitHub's Windows runner runs as Administrator; this runs as a standard user, as a person does.
  - flows and zip64 have no Windows job in ci.yml, so they are not here either.

Windows PowerShell 5.1 runs it (In-Session starts .ps1 files with powershell.exe): nothing here needs PowerShell 7.
#>
param(
    [string]$Only = '',
    [string]$From = '',
    [switch]$List
)
$ErrorActionPreference = 'Continue'
# UTF-8 OUT, ALWAYS (the second Azure run: "ROW trust-step PASS 85" arrived as "trust-step PASS 85"). In-Session sends
# this script's output to a file and relays it as UTF-8; Windows PowerShell 5.1 writes a redirected stream in the
# console's code page, so a printed em dash became bytes that are not UTF-8 and the relay's count of what it had read
# drifted past the next line's first four bytes. Set for this process and for the native commands it starts.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..\..'))
$Repo = (Get-Location).Path
$Out = Join-Path $Repo 'ci-out'
# WHAT THE SETUP WRITES goes under ci-out\setup, never beside the rows' own logs: a row's log is open for the whole row,
# and the build row's helper once wrote ci-out\build.log too ("being used by another process", the build row failed in
# 0 s; reproduced with both PowerShell engines, and gone with the helper's file under setup\).
$Setup = Join-Path $Out 'setup'

$Rows = @(
    'deps', 'electron-binary', 'file-questions',
    'unit-build', 'unit',
    'build', 'seed', 'no-pty', 'smoke', 'layout', 'app-stopped',
    'local-door-break', 'local-door', 'host-late-ready', 'files-watch', 'chat-drafts', 'gapp-open', 'artboard', 'ui-lag', 'plan-popover', 'dashboard-table', 'dashboard-still', 'pinned', 'deck-card', 'toolchain-remove', 'toolchain-cli-found', 'toolchain-offers', 'dashboard-notices', 'compliance-journey', 'compliance-page', 'deployment-tab', 'chat-long-lines', 'chat-end', 'chat-mail', 'tynn-board', 'tynn-slice-page', 'chat-activity', 'ftq-survives-restart',
    'trust-step', 'site-open-in-your-browser', 'accounts-popover', 'claude-accounts', 'codex-accounts', 'signed-out-says-so', 'account-cards-stay', 'usage-on-switch', 'limit-hold', 'account-switch-truth', 'title-bar-calm', 'panel-notices', 'sound-picker', 'sound-cues', 'esc-unsend', 'question-maximize', 'question-window-fills', 'file-at-line', 'kept-files', 'repo-files-foot', 'app-mcp', 'lived-in-pages', 'calm-bar', 'question-note-images', 'question-draft-kept', 'spawn-host', 'safe-mode', 'hang', 'renderer-crash', 'rebuilt-machine', 'cli-drain', 'move-workspace', 'move-cut',
    'finished-call', 'agent-narrow', 'narrow-window', 'narrow-words', 'notices-narrow', 'notices-letters', 'approval-buttons', 'approval-request', 'dashboard-badge', 'own-errors', 'claude-tools', 'council-change', 'take-over-tynn', 'computer-load', 'tynn-tab',
    'package', 'sign-plan', 'packed-tree', 'update-metadata', 'package-fuse', 'packaged-launcher',
    'package-tracks', 'sign-plan-client', 'sign-plan-browser', 'sign-plan-host', 'sign-plan-launcher',
    'packed-tree-client', 'packed-tree-browser', 'packed-tree-host', 'track-manifest', 'launcher-install', 'client-no-host', 'quit-keeps-host', 'stop-remembers',
    'links',
    'installer-over',
    'installer-over-faults',
    'full-disk-start',
    'logon',
    'launcher-unit',
    'full-control', 'shared-listed', 'link-end-date', 'who-has-access', 'who-gets-in', 'add-again', 'contacts', 'only-look', 'title-bar-menus', 'remote-buttons-still', 'guest-sites', 'guest-mail', 'browser-workstation', 'browser-windows', 'remote-long-chat', 'message-stays', 'after-stop', 'terminal-waits', 'alerts-once', 'inbox-answers', 'account-key',
    'actions-show', 'actions-everywhere', 'feature-actions', 'long-install', 'machine-pages', 'tynn-elsewhere', 'dashboard-buttons', 'workspace-buttons', 'add-workspace', 'inbox-buttons', 'git-address', 'inbox-narrow', 'browser-buttons', 'site-inside', 'files-buttons', 'agent-key-renew-guest', 'agent-keys-again', 'alerts-awake', 'mail-closed', 'machine-lock', 'lock-this-machine', 'cloud-never-locks',
    'client-only-update',
    'host-update',
    'host-update-rollback',
    'host-update-slow-tools',
    'host-update-rollback-hung',
    'host-update-launcher-ends',
    'host-update-fails',
    'launcher-self-update',
    'migrate-single-install',
    'version-skew'
)

# ROWS ONLY ASKED FOR BY NAME (-Only), never in a full run: they read the real internet and install from it, so a full
# gate would be as green as php.net is reachable. php-live-shots (Tynn #1066): PHP 8.4.27 on disk, Genie's own pass
# installs php.net's newest 8.4 security patch by itself, the Toolchain's PHP panel photographed before and after.
# php-card-shots: a fresh machine installs PHP from the card, then every other supported line from the panel.
# toolchain-patch (Tynn #1237): a new PHP patch takes the older one's place while its sites are asked ten times a second.
# mail-html (Tynn #1247): Mailpit's own Windows build is downloaded, and a picture comes from the public internet.
# composer-page (Tynn #1396): Composer installed, updated and brought back from the real getcomposer.org, on php.net's newest 8.4.
# node-missing (Tynn #1767): Node.js is installed from its vendor, from the line that says it is missing.
$OptInRows = @('php-live-shots', 'php-card-shots', 'toolchain-patch', 'composer-page', 'mail-html', 'node-missing')

if ($List) { $Rows | ForEach-Object { Write-Output $_ }; exit 0 }

# The arguments In-Session could not pass, from the file the job wrote.
$argsFile = Join-Path $Repo 'ci-rows.txt'
if (-not $Only -and -not $From -and (Test-Path $argsFile)) {
    $line = (Get-Content $argsFile -Raw).Trim()
    if ($line -match '^-Only\s+(\S+)$') { $Only = $Matches[1] }
    elseif ($line -match '^-From\s+(\S+)$') { $From = $Matches[1] }
    else { Write-Output "ci-rows.txt says '$line': it must be '-Only <row,row>' or '-From <row>'"; exit 64 }
    Write-Output "--- rows from ci-rows.txt: $line"
}

$selected = @()
if ($Only) {
    $asked = $Only -split ','
    foreach ($r in $asked) { if ($Rows -notcontains $r -and $OptInRows -notcontains $r) { Write-Output "no such row: $r (see -List)"; exit 64 } }
    $selected = @(($Rows + $OptInRows) | Where-Object { $asked -contains $_ })
} elseif ($From) {
    if ($Rows -notcontains $From) { Write-Output "no such row: $From (see -List)"; exit 64 }
    $selected = @($Rows[([array]::IndexOf($Rows, $From))..($Rows.Count - 1)])
} else {
    $selected = $Rows
}
# THE SETUP A SHORT RUN STANDS ON, RUN FIRST AND SAID (the targeted Azure run of 2026-11-11: three rows failed in 60 s
# each with "exit -4058", ENOENT, because nothing had fetched Electron's binary: Electron 44 fetches it on first use, and
# in a full run the rows before had done that). Every -Only or -From run starts with deps and electron-binary, and with
# build when a chosen row needs the built app; each prints its own ROW line.
if ($Only -or $From) {
    # $prereq, not $setup: PowerShell's names ignore case, and $setup IS $Setup, the ci-out\setup folder (the Azure run of
    # -Only unit on 101287c4: the folder became this list, ci-out was never made, every row read as timed out).
    $prereq = @('deps', 'electron-binary')
    if (@($selected | Where-Object { @('deps', 'electron-binary', 'unit-build', 'unit', 'launcher-unit') -notcontains $_ }).Count -gt 0) { $prereq += 'build' }
    $selected = @($prereq | Where-Object { $selected -notcontains $_ }) + $selected
}

foreach ($dir in @($Out, $Setup)) { New-Item -ItemType Directory -Force -Path $dir -ErrorAction Stop | Out-Null }
$script:Failed = @()
$script:Notes = @()
$script:Blocked = ''

# A need that failed says why once; each row that needed it says `not run: <why>` on its ROW line.
function Block([string]$why) { $script:Blocked = $why; Write-Output "--- $why"; throw "NOT RUN: $why" }

# A native command's exit code as a row's result: a non-zero exit ends the row, with the command named.
function Run([string]$what, [scriptblock]$cmd) {
    & $cmd
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" }
}

# THIS IS A TEST MACHINE, SAID ONCE AND ONLY WHEN IT IS TRUE. Each window row script refuses to run anywhere else, each
# with its own variable; GitHub's CI=true used to satisfy them all. They are set here from one statement: the user is
# `genie` (the Azure test VMs' standard user), or GENIE_TEST_MACHINE=1 was given by whoever started the run.
# GENIE INSTALLS PLAYWRIGHT'S BROWSERS BY ITSELF at launch (Tynn #846): a few hundred MB from Playwright's CDN, on every
# test VM, under rows that measure time and count processes. The rows test Genie, not that download: off for every row.
$env:GENIE_PLAYWRIGHT_AUTO_INSTALL = '0'

function Declare-TestMachine {
    if ($env:GENIE_TEST_MACHINE -ne '1') {
        if ($env:USERNAME -ne 'genie') { Block "not a test machine (user $env:USERNAME): the window rows run only on one; GENIE_TEST_MACHINE=1 says this machine is" }
        $env:GENIE_TEST_MACHINE = '1'
        Write-Output '--- a test machine: its user is genie'
    }
    foreach ($v in 'LOCAL_DOOR_CDP_ALLOW', 'GENIE_FILES_MEASURE_ALLOW', 'GENIE_DRAFTS_MEASURE_ALLOW', 'GENIE_ARTBOARD_MEASURE_ALLOW', 'GENIE_UI_LAG_ALLOW', 'CRASH_CDP_ALLOW', 'QUIT_CDP_ALLOW', 'SITE_PANEL_CDP_ALLOW', 'BROWSER_PROCESS_CDP_ALLOW') {
        Set-Item -Path "env:$v" -Value '1'
    }
    $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    Write-Output "--- running as $env:USERDOMAIN\$env:USERNAME, elevated: $admin"
    if ($admin) { $script:Notes += 'this run was ELEVATED (an Administrator token): a person is not; the rows measured an administrator' }
}

$script:Installed = ''
function Need-Install {
    if ($script:Installed -eq 'ok') { return }
    if ($script:Installed) { Block $script:Installed }
    $script:Installed = 'npm ci failed'
    Write-Output "--- node $(node --version), npm $(npm --version), $((Get-CimInstance Win32_OperatingSystem).Caption) $((Get-CimInstance Win32_OperatingSystem).BuildNumber)"
    npm ci --no-audit --no-fund *> (Join-Path $Setup 'npm-ci.log')
    if ($LASTEXITCODE -ne 0) { Get-Content (Join-Path $Setup 'npm-ci.log') -Tail 40; Block $script:Installed }
    $script:Installed = 'ok'
}

# ELECTRON'S BINARY. Electron 44 has no install script: `require('electron')` fetches the binary the first time something
# asks for its path. Row scripts that start node_modules\electron\dist\electron.exe by its path never ask, so it is
# fetched here (install.js, the package's own fetch, checksum-checked), and its absence is said by name.
$script:ElectronExe = Join-Path $Repo 'node_modules\electron\dist\electron.exe'
$script:Electron = ''
function Need-Electron {
    if ($script:Electron -eq 'ok') { return }
    if ($script:Electron) { Block $script:Electron }
    Need-Install
    if (-not (Test-Path $script:ElectronExe)) {
        node node_modules/electron/install.js *> (Join-Path $Setup 'electron-install.log')
        Get-Content (Join-Path $Setup 'electron-install.log') -Tail 5
    }
    if (-not (Test-Path $script:ElectronExe)) { $script:Electron = "$($script:ElectronExe) missing (node_modules/electron/install.js did not fetch it: see ci-out\electron-install.log)"; Block $script:Electron }
    Write-Output "--- Electron: $($script:ElectronExe) ($([int]((Get-Item $script:ElectronExe).Length / 1MB)) MB)"
    $script:Electron = 'ok'
}

# RUST, FOR THE LAUNCHER (Tynn #1058 L2): `npm run build:main` builds genie-launch.exe from native/launcher with cargo.
# rustup's own per-user install (no administrator), minimal profile, stable, on the MSVC Build Tools the image has; the
# installer is checked against the sha256 rustup publishes beside it. Only when cargo is missing.
$script:Rust = ''
function Need-Rust {
    if ($script:Rust -eq 'ok') { return }
    if ($script:Rust) { Block $script:Rust }
    $script:Rust = 'rustup could not install Rust (see ci-out\setup\rustup.log)'
    $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
    if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
        if (-not (Test-Path (Join-Path $cargoBin 'cargo.exe'))) {
            $ProgressPreference = 'SilentlyContinue'
            $rustupUrl = 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe'
            $rustupInit = Join-Path $Setup 'rustup-init.exe'
            Invoke-WebRequest -UseBasicParsing -Uri $rustupUrl -OutFile $rustupInit
            # To a file, read as text: .Content of a .sha256 is bytes (an octet-stream), not the hex.
            $rustupSumFile = Join-Path $Setup 'rustup-init.exe.sha256'
            Invoke-WebRequest -UseBasicParsing -Uri "$rustupUrl.sha256" -OutFile $rustupSumFile
            $rustupSum = ((Get-Content -Raw $rustupSumFile).Trim() -split '\s+')[0].ToLowerInvariant()
            $rustupHash = (Get-FileHash -Algorithm SHA256 $rustupInit).Hash.ToLowerInvariant()
            if ($rustupSum -ne $rustupHash) { $script:Rust = "rustup-init.exe is not the one rustup published (sha256 $rustupHash, published $rustupSum)"; Block $script:Rust }
            & $rustupInit -y --profile minimal --default-toolchain stable --no-modify-path *> (Join-Path $Setup 'rustup.log')
            if ($LASTEXITCODE -ne 0) { Get-Content (Join-Path $Setup 'rustup.log') -Tail 30; Block $script:Rust }
        }
        $env:Path = "$cargoBin;$env:Path"
    }
    Write-Output "--- $(cargo --version), $(rustc --version)"
    $script:Rust = 'ok'
}

$script:Built = ''
function Need-Build {
    if ($script:Built -eq 'ok') { return }
    if ($script:Built) { Block $script:Built }
    Need-Install
    Need-Electron
    Need-Rust
    $script:Built = 'the build failed'
    npm run build *> (Join-Path $Setup 'build.log')
    if ($LASTEXITCODE -ne 0) { Get-Content (Join-Path $Setup 'build.log') -Tail 40; Block $script:Built }
    $script:Built = 'ok'
}

# HOW THIS MACHINE DRAWS, SAID ONCE (as scripts/ci/linux.sh does). ui-lag and artboard have absolute time bounds set
# on a machine that keeps up at idle; a VM with no GPU does not (the first Azure run: artboard failed its 250 ms clock).
# GENIE_CI_RENDERING=software makes both judge their absolute bounds against the same run's idle pass; their ratios,
# counts and byte budgets are judged as everywhere. Software: a virtual machine whose only display adapters are a
# virtual or basic one (Microsoft Hyper-V Video, Microsoft Basic Display Adapter, Basic Render). Given wins.
function Declare-Rendering {
    if ($env:GENIE_CI_RENDERING) { Write-Output "--- rendering: $env:GENIE_CI_RENDERING (given)"; return }
    $model = "$((Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue).Model)"
    $adapters = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name)" })
    $real = @($adapters | Where-Object { $_ -notmatch 'Hyper-V Video|Basic Display|Basic Render|Remote Display' })
    $vm = $model -match 'Virtual Machine|VirtualBox|VMware|KVM'
    if ($vm -and $real.Count -eq 0) {
        $env:GENIE_CI_RENDERING = 'software'
        $script:Notes += "MEASURED ON A SOFTWARE-RENDERED MACHINE ($model; display: $($adapters -join ', ')): ui-lag and artboard judged their absolute time bounds against this run's idle pass, not the absolute budgets"
    } else {
        $env:GENIE_CI_RENDERING = 'hardware'
    }
    Write-Output "--- rendering: $env:GENIE_CI_RENDERING (model: $model; display: $($adapters -join ', '))"
}

$script:Machine = ''
function Need-TestMachine {
    if ($script:Machine -eq 'ok') { return }
    if ($script:Machine) { Block $script:Machine }
    $script:Machine = 'not a test machine'
    Declare-TestMachine
    Declare-Rendering
    $script:Machine = 'ok'
}

# THE APP, OPENED ONCE for the rows from no-pty to layout, as ci.yml's "open the app and drive it" step, and stopped by
# app-stopped (which fails when any of its electron processes outlives the stop, as that step did).
$script:App = $null
$script:AppHome = ''
$script:AppState = ''
# WHAT THAT APP AND THE ROWS THAT DRIVE IT ARE TOLD, for one command and taken back after it, as linux.sh tells it. Left set, it
# reached every later row: feature-actions looks for Codex on PATH, and was red after smoke with nothing of it in its log.
$script:AppTold = @{}
function With-AppTold([scriptblock]$cmd) {
    $was = @{}
    foreach ($k in $script:AppTold.Keys) { $was[$k] = [Environment]::GetEnvironmentVariable($k) }
    try {
        foreach ($k in $script:AppTold.Keys) { Set-Item -Path "env:$k" -Value $script:AppTold[$k] }
        & $cmd
    } finally {
        foreach ($k in $was.Keys) {
            if ($null -eq $was[$k]) { Remove-Item "env:$k" -ErrorAction SilentlyContinue } else { Set-Item -Path "env:$k" -Value $was[$k] }
        }
    }
}
function Need-App {
    if ($script:AppState -eq 'ok') { return }
    if ($script:AppState) { Block $script:AppState }
    Need-Build; Need-Electron; Need-TestMachine
    # A HOME OF ITS OWN for this run (Tynn #692, as linux.sh: a loop of runs in one session found the last run's app,
    # host and state). The seed and the app get it through USERPROFILE, HOME, APPDATA and LOCALAPPDATA; this process's
    # own are put back once the app has started with them.
    $script:AppState = 'something already answers on the debugger port 9222 (an app this run did not start)'
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:9222/json/version' | Out-Null; Block $script:AppState } catch { if ($script:Blocked) { throw } }
    $script:AppHome = Join-Path ([System.IO.Path]::GetTempPath()) ("genie-ci-app-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    # The person's own programs, empty: the smoke puts one there while the app runs (its check 40).
    $programs = "$($script:AppHome)\programs"
    $script:AppTold = @{ GENIE2_CODEX_BINARY = "$Repo\scripts\stub-codex.mjs"; GENIE_PAGE_PROBE = '1'; SMOKE_PROGRAMS = $programs }
    foreach ($d in @("$($script:AppHome)\AppData\Roaming", "$($script:AppHome)\AppData\Local", $programs)) { New-Item -ItemType Directory -Force $d | Out-Null }
    Write-Output "--- the app's own home: $($script:AppHome)"
    $saved = @{ PATH = $env:PATH; USERPROFILE = $env:USERPROFILE; HOME = $env:HOME; APPDATA = $env:APPDATA; LOCALAPPDATA = $env:LOCALAPPDATA }
    try {
        $env:USERPROFILE = $script:AppHome; $env:HOME = $script:AppHome
        $env:APPDATA = "$($script:AppHome)\AppData\Roaming"; $env:LOCALAPPDATA = "$($script:AppHome)\AppData\Local"
        $script:AppState = 'the seed could not be written'
        node scripts/smoke-seed.mjs *> (Join-Path $Setup 'seed.out')
        if ($LASTEXITCODE -ne 0) { Get-Content (Join-Path $Setup 'seed.out') -Tail 20; Block $script:AppState }
        $env:PATH = "$programs;$($env:PATH)"
        # Electron by its own path, not through npx: npm would look for its cache and config under the moved APPDATA.
        # node itself is C:\tools\node on the machine PATH and reads nothing from APPDATA to run the seed.
        With-AppTold {
            $script:App = Start-Process -FilePath $script:ElectronExe -ArgumentList '.', '--remote-debugging-port=9222' -PassThru -WindowStyle Hidden `
                -RedirectStandardOutput (Join-Path $Out 'electron-out.log') -RedirectStandardError (Join-Path $Out 'electron-err.log')
        }
    } finally {
        foreach ($k in $saved.Keys) { Set-Item -Path "env:$k" -Value $saved[$k] }
    }
    Write-Output "--- the app is starting (pid $($script:App.Id))"
    $waited = 0
    while ($true) {
        try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:9222/json/version' | Out-Null; break } catch { }
        if ($script:App.HasExited) { $script:AppState = "the app ended before it opened a window (exit $($script:App.ExitCode)): see ci-out\electron-err.log"; Block $script:AppState }
        if ($waited -ge 90) { $script:AppState = 'the app did not answer on its debugger port (9222) within 90 s'; Block $script:AppState }
        Start-Sleep -Seconds 1; $waited++
    }
    Write-Output "--- the app answers on 9222 after $waited s"
    $script:AppState = 'ok'
}

# The count of electron processes from this checkout left after the stop, in $script:AppLeft; what it saw on the way
# is PRINTED with Write-Host. Not returned: a PowerShell function returns everything it writes to the pipeline, so a
# `return $n` after Write-Output lines hands back an array, and `-gt 0` on an array filters it instead of comparing (the
# first Azure run read "14 ... 9 ... 0 left" as a failure: the 0 was the count). The failure the gauge must be able to
# find (processes left over) is a count of ONE or more: `@(...)`, then `.Count`, never `(pipeline).Count`.
$script:AppLeft = 0
function Stop-App {
    $script:AppLeft = 0
    if (-not $script:App) { return }
    $before = @(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Repo*" })
    Write-Host "electron processes from this checkout before stopping the app: $($before.Count)"
    if (-not $script:App.HasExited) { taskkill /PID $script:App.Id /T /F *> $null }
    $ours = @(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Repo*" })
    Write-Host "electron processes from this checkout still running after the tree kill: $($ours.Count)"
    if ($ours.Count -gt 0) {
        # Which ones outlived the tree kill, and whose children they were: said, so a product finding has its evidence.
        $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
        foreach ($p in $ours) {
            $c = $all | Where-Object { $_.ProcessId -eq $p.Id } | Select-Object -First 1
            $parent = $all | Where-Object { $_.ProcessId -eq $c.ParentProcessId } | Select-Object -First 1
            $cmd = "$($c.CommandLine)"; if ($cmd.Length -gt 220) { $cmd = $cmd.Substring(0, 220) }
            Write-Host "  outlived: pid $($p.Id) parent $($c.ParentProcessId) ($(if ($parent) { $parent.Name } else { 'gone' })): $cmd"
        }
    }
    $ours | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    $script:App = $null
    $script:AppState = 'the app was stopped (app-stopped); the rows that drive it run before that row'
    # Its genie-host: started detached, from its copy under the app's home, so neither the tree kill nor the checkout's
    # path finds it. By the pid its host.json names, and anything else running from that home.
    if ($script:AppHome) {
        $hostJson = Join-Path $script:AppHome '.genie\runtime\host.json'
        if (Test-Path $hostJson) { $hp = (Get-Content $hostJson -Raw | ConvertFrom-Json).pid; if ($hp) { Stop-Process -Id $hp -Force -ErrorAction SilentlyContinue } }
        @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($script:AppHome, [System.StringComparison]::OrdinalIgnoreCase) }) | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
    $left = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and ($_.Path -like "$Repo*" -or ($script:AppHome -and $_.Path.StartsWith($script:AppHome, [System.StringComparison]::OrdinalIgnoreCase))) })
    $script:AppLeft = $left.Count
    Write-Host "electron processes from this checkout left after the stop: $($script:AppLeft)"
}

# --- the rows: each throws on failure ---------------------------------------------------------------------------------

function Row-deps { Need-Install }
function Row-electron-binary { Need-Electron }
function Row-unit-build { Need-Install; Need-Electron; Need-Rust; Run 'npm run build:main' { npm run build:main } }

# THE LAUNCHER (Tynn #1058 L2, native/launcher): its cargo test (the test-only throwaway keys and stand-in host), then its
# release build, whose size is said. Cargo.lock is copied to ci-out so a run can be read against the crates it built.
function Row-launcher-unit {
    Need-Rust
    # Only on ours: one test asks this machine's own Windows Hello (native/launcher/tests/owner_check.rs, Tynn #1193).
    if ($env:USERNAME -eq 'genie') { $env:GENIE_TEST_MACHINE = '1' }
    Push-Location (Join-Path $Repo 'native\launcher')
    try {
        $lockedArgs = @()
        if (Test-Path 'Cargo.lock') { $lockedArgs = @('--locked') }
        Run 'cargo test' { cargo test @lockedArgs --no-fail-fast --features test-keys }
        Run 'cargo build --release' { cargo build @lockedArgs --release --bin genie }
        Copy-Item 'Cargo.lock' (Join-Path $Out 'launcher-Cargo.lock') -ErrorAction SilentlyContinue
        Write-Output "LAUNCHER SIZE win32 $((Get-Item 'target\release\genie.exe').Length) bytes"
    } finally {
        Pop-Location
    }
    # composer.exe (Tynn #1396, native/composer): with a stand-in PHP.
    Push-Location (Join-Path $Repo 'native\composer')
    try {
        Run 'cargo test (composer.exe)' { cargo test --locked --no-fail-fast --features test-php }
        Run 'cargo build --release (composer.exe)' { cargo build --locked --release --bin composer }
        Write-Output "COMPOSER SIZE win32 $((Get-Item 'target\release\composer.exe').Length) bytes"
    } finally {
        Pop-Location
    }
}

# The Windows suite, with its sampler beside it and the 30 s per-test budget ci.yml gives it (the Windows runner is
# slower to start processes); the slow-test table after it, observe only. The hooks get the same 30 s (Tynn #660): in the
# Windows VMs' disk bursts one durable write took 0.7-3 s, and a beforeEach of a dozen of them ran past vitest's 10 s hook
# default while its test body had 30 s (test/ci-windows-test-budget.test.ts).
function Row-unit {
    Need-Install; Need-Electron
    $samples = Join-Path $Out 'proc-samples.log'
    $results = Join-Path $Out 'vitest-results.json'
    $shell = if (Get-Command pwsh -ErrorAction SilentlyContinue) { 'pwsh' } else { 'powershell' }
    $sampler = Start-Process $shell -ArgumentList '-NoProfile', '-File', 'scripts/ci/proc-sampler.ps1', '-Out', $samples -PassThru -WindowStyle Hidden
    try {
        npm test -- --testTimeout=30000 --hookTimeout=30000 --reporter=default --reporter=json "--outputFile.json=$results"
        $code = $LASTEXITCODE
    } finally {
        Stop-Process -Id $sampler.Id -Force -ErrorAction SilentlyContinue
    }
    if ($code -ne 0) { node scripts/ci/proc-sampler-summary.mjs $samples $results }
    node scripts/ci/slow-tests.mjs $results (Join-Path $Out 'slow-tests.tsv')
    # A file that could not start is in no count (Tynn #1840): named here, last, and the row fails.
    node scripts/ci/unrun-tests.mjs $results
    $unrun = $LASTEXITCODE
    if ($code -ne 0) { throw "npm test failed (exit $code)" }
    if ($unrun -ne 0) { throw 'not every test file ran, or that is not known: see the lines that begin with UNRUN' }
}

function Row-build { Need-Build }
function Row-seed { Need-App }
function Row-no-pty { Need-App; With-AppTold { Run 'agents-hold-no-pty-cdp' { node scripts/agents-hold-no-pty-cdp.mjs } } }
function Row-smoke { Need-App; With-AppTold { Run 'smoke-cdp' { node scripts/smoke-cdp.mjs } } }
function Row-layout { Need-App; With-AppTold { Run 'layout-sweep' { node scripts/layout-sweep.mjs } } }
function Row-app-stopped {
    if (-not $script:App) { Block 'the app was not opened in this run (no row before this one opened it)' }
    Stop-App
    if ($script:AppLeft -gt 0) { throw "the app is still running after the row stopped it ($($script:AppLeft) electron processes)" }
}

# THE ADMISSION BREAK CONTROL: the door's own check broken on purpose must fail row 1 with the refusal's words.
function Row-local-door-break {
    Need-Build; Need-TestMachine
    $log = Join-Path $Out 'local-door-break.out'
    # Ports of its own: local-door runs the same script on its defaults (test/ci-debug-ports-unique.test.ts). Put back after.
    $own = @{ CDP_PORT = '9405'; LOCAL_DOOR_CDP_INSPECT = '9406' }
    $before = @{}
    foreach ($k in $own.Keys) { $before[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $own[$k], 'Process') }
    try { node scripts/local-door-cdp.mjs --break-admission *> $log; $probe = $LASTEXITCODE } finally { foreach ($k in $own.Keys) { [Environment]::SetEnvironmentVariable($k, $before[$k], 'Process') } }
    Get-Content $log
    if ($probe -ne 1 -or -not (Select-String -Path $log -Pattern 'FAIL 1:' -Quiet) -or -not (Select-String -Path $log -Pattern 'actual refusal:.*not an admitted' -Quiet)) { throw "the admission break control did not fail as it must (exit $probe)" }
}
# Exit 2 is "some rows could not be measured here": recorded as INCOMPLETE, as ci.yml did, and not a failure.
function Row-local-door {
    Need-Build; Need-TestMachine
    node scripts/local-door-cdp.mjs
    $code = $LASTEXITCODE
    if ($code -eq 2) { $script:Notes += 'local-door is INCOMPLETE (exit 2): see the UNMEASURED rows in ci-out\local-door.log'; return }
    if ($code -ne 0) { throw "local-door-cdp failed (exit $code)" }
}
# A host that comes up late is waited for (Tynn #700): the window must not give up on a genie-host that is still starting.
function Row-host-late-ready { Need-Build; Need-TestMachine; Run 'host-late-ready-cdp' { node scripts/host-late-ready-cdp.mjs } }
function Row-files-watch { Need-Build; Need-TestMachine; Run 'files-watch-cdp' { node scripts/files-watch-cdp.mjs } }
function Row-chat-drafts { Need-Build; Need-TestMachine; Run 'chat-drafts-cdp' { node scripts/chat-drafts-cdp.mjs } }
function Row-gapp-open { Need-Build; Need-TestMachine; Run 'gapp-open-cdp' { node scripts/gapp-open-cdp.mjs } }
function Row-artboard { Need-Build; Need-TestMachine; Run 'artboard-cdp' { node scripts/artboard-cdp.mjs --trace-main } }
function Row-ui-lag { Need-Build; Need-TestMachine; Run 'ui-lag-cdp' { node scripts/ui-lag-cdp.mjs --budget } }
function Row-plan-popover { Need-Build; Need-TestMachine; Run 'plan-popover-cdp' { node scripts/plan-popover-cdp.mjs } }
function Row-dashboard-table { Need-Build; Need-TestMachine; Run 'dashboard-table-cdp' { node scripts/dashboard-table-cdp.mjs } }
function Row-dashboard-still { Need-Build; Need-TestMachine; Run 'dashboard-still-cdp' { node scripts/dashboard-still-cdp.mjs } }
function Row-pinned { Need-Build; Need-TestMachine; Run 'pinned-cdp' { node scripts/pinned-cdp.mjs } }
function Row-deck-card { Need-Build; Need-TestMachine; Run 'deck-card-cdp' { node scripts/deck-card-cdp.mjs } }
# Tynn #1240, #1238: a version removed with the mouse; the host answers while 40,000 files go; one in use says why it stayed.
function Row-toolchain-remove { Need-Build; Need-TestMachine; Run 'toolchain-remove-cdp' { node scripts/toolchain-remove-cdp.mjs } }
# Tynn #1239, #1241: nothing older than the version in use is offered, and Update only with a newer version.
function Row-toolchain-cli-found { Need-Build; Need-TestMachine; Run 'toolchain-cli-found-cdp' { node scripts/toolchain-cli-found-cdp.mjs } }
function Row-toolchain-offers { Need-Build; Need-TestMachine; Run 'toolchain-offers-cdp' { node scripts/toolchain-offers-cdp.mjs }; Run 'toolchain-offers-cdp --still' { node scripts/toolchain-offers-cdp.mjs --still } }
# Tynn issue #770: the Genie row above the table, open; a notice leaves at its window's reset; Dismiss clears it.
# Its Reach ACTION toast needs Genie's front door: the pinned Caddy fetched first (build\runtime), placed by the script (Tynn #1068).
function Row-dashboard-notices { Need-Build; Need-TestMachine; Run 'fetch-caddy' { npx tsx scripts/fetch-caddy.ts }; Run 'dashboard-notices-cdp' { node scripts/dashboard-notices-cdp.mjs } }
# Tynn #521: a person runs all four Compliance Flows, an agent starts one over MCP, and the warning holds the report of a
# repo nobody can say is private until the person answers; a stand-in provider; screenshots.
function Row-compliance-journey { Need-Build; Need-TestMachine; Run 'compliance-journey-cdp' { node scripts/compliance-journey-cdp.mjs } }
# Tynn #883: a workspace's Deployment tab, its rules and the ways in; it fails when any part of the window failed to draw; screenshots.
function Row-deployment-tab { Need-Build; Need-TestMachine; Run 'deployment-tab-cdp' { node scripts/deployment-tab-cdp.mjs } }
# Tynn #1200: a workspace's Compliance tab, opened and answered as a person does.
function Row-compliance-page { Need-Build; Need-TestMachine; Run 'compliance-page-cdp' { node scripts/compliance-page-cdp.mjs (Join-Path $Out 'compliance-page') } }
# Tynn issue #784: a long message (a person's and an agent's) is never drawn outside the chat pane; code scrolls inside.
function Row-chat-long-lines { Need-Build; Need-TestMachine; Run 'chat-long-lines-cdp' { node scripts/chat-long-lines-cdp.mjs } }
function Row-chat-end { Need-Build; Need-TestMachine; Run 'chat-end-cdp' { node scripts/chat-end-cdp.mjs } }
function Row-tynn-board { Need-Build; Need-TestMachine; Run 'tynn-board' { node scripts/ci/counted-row.mjs tynn-board node scripts/tynn-board-cdp.mjs (Join-Path $Out 'tynn-board') } }
function Row-tynn-slice-page { Need-Build; Need-TestMachine; Run 'tynn-slice-page' { node scripts/ci/counted-row.mjs tynn-slice-page node scripts/tynn-slice-page-cdp.mjs (Join-Path $Out 'tynn-slice-page') } }
function Row-chat-mail { Need-Build; Need-TestMachine; Run 'chat-mail-cdp' { node scripts/chat-mail-cdp.mjs } }
function Row-chat-activity { Need-Build; Need-TestMachine; Run 'chat-activity-cdp' { node scripts/chat-activity-cdp.mjs } }
function Row-php-live-shots { Need-Build; Need-TestMachine; Run 'php-live-shots-cdp' { node scripts/php-live-shots-cdp.mjs } }
function Row-toolchain-patch { Need-Build; Need-TestMachine; Run 'fetch-caddy' { npx tsx scripts/fetch-caddy.ts }; Run 'toolchain-patch-cdp' { node scripts/toolchain-patch-cdp.mjs } }
# Windows alone: elsewhere a Codex that is a script starts itself (Tynn #1767).
function Row-node-missing { Need-Build; Need-TestMachine; Run 'node-missing-cdp' { node scripts/node-missing-cdp.mjs (Join-Path $Out 'node-missing') } }
# Composer in the Toolchain (Tynn #1396), against the real getcomposer.org, on a PHP Genie's own installer brings (see scripts/ci/test-php.ts).
function Row-composer-page {
    Need-Build; Need-TestMachine
    $was = $env:CI; $env:CI = 'true'
    try { Run 'build composer.exe' { node scripts/build-win-composer.mjs } } finally { $env:CI = $was }
    $dir = Join-Path $env:TEMP "genie-ci-php-$PID"
    $php = npx tsx scripts/ci/test-php.ts $dir
    if ($LASTEXITCODE -ne 0) { throw 'no PHP to test Composer with (see test-php above)' }
    $path = $env:PATH; $env:PATH = "$php;$path"
    try { Run 'composer-page' { node scripts/ci/counted-row.mjs 'composer-page' node scripts/composer-page-cdp.mjs (Join-Path $Out 'composer-page') } } finally { $env:PATH = $path }
}
function Row-php-card-shots { Need-Build; Need-TestMachine; Run 'php-card-shots-cdp' { node scripts/php-live-shots-cdp.mjs --card } }
function Row-ftq-survives-restart { Need-Build; Need-TestMachine; Run 'ftq-survives-restart-cdp' { node scripts/ftq-survives-restart-cdp.mjs } }
function Row-trust-step { Need-Build; Need-TestMachine; Run 'trust-step-cdp' { node scripts/trust-step-cdp.mjs } }
# OPEN IN YOUR BROWSER (Tynn #1103): a real front door (the pinned Caddy beside this tree's Electron), the site row, the
# panel bar and the Genie browser's toolbar, at the owner's window size. The standard user cannot do what the prompt's
# administrator does, so the script's second launch says it is skipped here (see the script).
function Row-site-open-in-your-browser {
    Need-Build; Need-TestMachine
    Run 'fetch-caddy' { npx tsx scripts/fetch-caddy.ts }
    $own = @{ OPEN_YOURS_CADDY = (Join-Path $Repo 'build\runtime\caddy.exe'); OPEN_YOURS_OUT = (Join-Path $Out 'site-open-in-your-browser') }
    $before = @{}
    foreach ($k in $own.Keys) { $before[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $own[$k], 'Process') }
    try { Run 'site-open-in-your-browser-cdp' { node scripts/site-open-in-your-browser-cdp.mjs } } finally { foreach ($k in $own.Keys) { [Environment]::SetEnvironmentVariable($k, $before[$k], 'Process') } }
}
# A MAIL WITH HTML OPENS AS IT LOOKS (Tynn #1247). No Docker on this machine: Mailpit's own Windows build of the version Genie
# runs (test/mailpit-measure/mailpit-image.ts), held to the sha256 GitHub gives for it; the script says what that leaves unproven.
function Row-mail-html {
    Need-Build; Need-TestMachine
    $dir = Join-Path $Setup 'mailpit'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $zip = Join-Path $dir 'mailpit.zip'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/axllent/mailpit/releases/download/v1.30.7/mailpit-windows-amd64.zip' -OutFile $zip -ErrorAction Stop
    $hash = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLowerInvariant()
    if ($hash -ne 'e4815d2c961a4ad024f4d942d0d286fd7b7da49c49fc7f01c565ff296bd3fdce') { throw "mailpit-windows-amd64.zip is not the one that was pinned (sha256 $hash)" }
    Expand-Archive -Path $zip -DestinationPath $dir -Force -ErrorAction Stop
    $env:MAIL_HTML_MAILPIT = Join-Path $dir 'mailpit.exe'
    try { Run 'mail-html-cdp' { node scripts/mail-html-cdp.mjs } } finally { Remove-Item Env:MAIL_HTML_MAILPIT }
}
function Row-accounts-popover { Need-Build; Need-TestMachine; Run 'accounts-popover-cdp' { node scripts/accounts-popover-cdp.mjs } }
function Row-claude-accounts { Need-Build; Need-TestMachine; Run 'claude-accounts-cdp' { node scripts/claude-accounts-cdp.mjs } }
# Tynn #1190: more than one Codex account: add, switch there and back with an agent's conversation, Take Over, remove.
function Row-codex-accounts { Need-Build; Need-TestMachine; Run 'codex-accounts-cdp' { node scripts/codex-accounts-cdp.mjs } }
function Row-signed-out-says-so { Need-Build; Need-TestMachine; Run 'signed-out-says-so-cdp' { node scripts/signed-out-says-so-cdp.mjs } }
# Nothing on the Accounts page moves when something is said of an account (Tynn #1591).
function Row-account-cards-stay { Need-Build; Need-TestMachine; Run 'account-cards-stay-cdp' { node scripts/account-cards-stay-cdp.mjs } }
function Row-sound-picker { Need-Build; Need-TestMachine; Run 'sound-picker-cdp' { node scripts/sound-picker-cdp.mjs } }
# EVERY SOUND HAS A SIGHT (Tynn #1057): the sidebar's rows, the Dashboard's activity and a workspace dashboard's, photographed.
function Row-sound-cues { Need-Build; Need-TestMachine; Run 'sound-cues-cdp' { node scripts/sound-cues-cdp.mjs } }
# The whole question window maximized and restored, screenshots of both (Tynn #1019): the window's maximize is Windows' own here.
function Row-question-maximize { Need-Build; Need-TestMachine; Run 'question-maximize-cdp' { node scripts/question-maximize-cdp.mjs } }
# Tynn #1104: the question window's content fills the window at small, default, large and maximized sizes.
function Row-question-window-fills { Need-Build; Need-TestMachine; Run 'question-window-fills-cdp' { node scripts/question-window-fills-cdp.mjs } }
function Row-file-at-line { Need-Build; Need-TestMachine; Run 'file-at-line-cdp' { node scripts/file-at-line-cdp.mjs } }
function Row-kept-files { Need-Build; Need-TestMachine; Run 'kept-files-cdp' { node scripts/kept-files-cdp.mjs } }
# The MCP servers of a workspace's apps, given to one agent and seen from its side (Tynn #1033).
function Row-app-mcp { Need-Build; Need-TestMachine; Run 'app-mcp-cdp' { node scripts/app-mcp-cdp.mjs (Join-Path $Out 'app-mcp') } }
function Row-repo-files-foot { Need-Build; Need-TestMachine; Run 'repo-files-foot-cdp' { node scripts/repo-files-foot-cdp.mjs } }
function Row-lived-in-pages { Need-Build; Need-TestMachine; Run 'lived-in-pages' { node scripts/ci/counted-row.mjs lived-in-pages node scripts/lived-in-pages-cdp.mjs (Join-Path $Out 'lived-in-pages') } }
# An agent's page has a calm bar, and what needs the person stands in the row under it (Tynn #1664).
function Row-calm-bar { Need-Build; Need-TestMachine; Run 'calm-bar' { node scripts/ci/counted-row.mjs calm-bar node scripts/calm-bar-cdp.mjs (Join-Path $Out 'calm-bar') } }
# Tynn #1105: an image pasted or dropped into a question's note reaches the asking agent's mail as an attachment.
function Row-question-note-images { Need-Build; Need-TestMachine; Run 'question-note-images-cdp' { node scripts/question-note-images-cdp.mjs } }
# Tynn #1250: an agent updates or withdraws its question while the person types in it, in its window and on the Dashboard.
function Row-question-draft-kept { Need-Build; Need-TestMachine; Run 'question-draft-kept-cdp' { node scripts/question-draft-kept-cdp.mjs } }
# Esc unsends a message still in the send buffer, files and all, in the real chat with a real key press (Tynn #1029).
function Row-esc-unsend { Need-Build; Need-TestMachine; Run 'esc-unsend-cdp' { node scripts/esc-unsend-cdp.mjs } }
function Row-usage-on-switch { Need-Build; Need-TestMachine; Run 'usage-on-switch-cdp' { node scripts/usage-on-switch-cdp.mjs } }
function Row-limit-hold { Need-Build; Need-TestMachine; Run 'limit-hold-cdp' { node scripts/limit-hold-cdp.mjs } }
function Row-account-switch-truth { Need-Build; Need-TestMachine; Run 'account-switch-truth-cdp' { node scripts/account-switch-truth-cdp.mjs } }
# Tynn #1643: what only informs of an account is not in the title bar; the Accounts panel says it, with its button.
function Row-title-bar-calm { Need-Build; Need-TestMachine; Run 'title-bar-calm-cdp' { node scripts/title-bar-calm-cdp.mjs } }
# A notice in the accounts panel gets longer by itself, in a wide and a narrow window (Tynn #1591, #1643)
function Row-panel-notices { Need-Build; Need-TestMachine; Run 'panel-notices-cdp 1440' { node scripts/panel-notices-cdp.mjs 1440 }; Run 'panel-notices-cdp 480' { node scripts/panel-notices-cdp.mjs 480 } }
# The app opened for no-pty..layout wrote this log: the spawn host started, and never fell back.
function Row-spawn-host {
    if (-not $script:AppHome) { Block 'the app was not opened in this run (the seed row opens it)' }
    $log = Join-Path $script:AppHome '.genie\runtime\lifecycle.log'
    if (-not (Test-Path $log)) { Block 'no lifecycle.log: the app was not opened in this run (the seed row opens it)' }
    Select-String -Path $log -Pattern 'spawn host' | Select-Object -Last 5 | ForEach-Object { $_.Line }
    if (-not (Select-String -Path $log -Pattern 'spawn host ready pid=' -Quiet)) { throw 'no "spawn host ready" in lifecycle.log' }
    if (Select-String -Path $log -Pattern 'spawn host could not start' -Quiet) { throw '"spawn host could not start" in lifecycle.log' }
}
function Row-safe-mode { Need-Build; Need-TestMachine; Run 'safe-mode-cdp' { node scripts/safe-mode-cdp.mjs } }
function Row-hang { Need-Build; Need-TestMachine; Run 'hang-cdp' { node scripts/hang-cdp.mjs } }
function Row-renderer-crash { Need-Build; Need-TestMachine; Run 'renderer-crash-cdp' { node scripts/renderer-crash-cdp.mjs } }
# CLI UPDATES IN THE REAL APP (Tynn #1067): at start an older Claude Code is updated beside the host's start, its agents held; then a manual
# Update with an agent running drains it around the update and starts it again (scripts/cli-drain-real-cdp.mjs).
function Row-cli-drain { Need-Build; Need-TestMachine; $env:CLI_DRAIN_CDP_PORT = '9471'; $env:CLI_DRAIN_INSPECT = '9472'; Run 'cli-drain-real-cdp' { node scripts/cli-drain-real-cdp.mjs } }
# Move workspace with an agent running: it resumes its conversation in the new folder; a junction's target outside is untouched (Tynn #1133).
# THE APP CHECKS THAT RAN ONLY ONCE (Tynn #1530, #1523), as scripts/ci/linux.sh says: each counted, red when no check ran.
# Linux only, with their reasons there: agent-key-renew, agent-sync, helpers.
function Row-finished-call { Need-Build; Need-TestMachine; Run 'finished-call' { node scripts/ci/counted-row.mjs 'finished-call' node scripts/finished-call-cdp.mjs (Join-Path $Out 'finished-call') } }
function Row-agent-narrow { Need-Build; Need-TestMachine; Run 'agent-narrow' { node scripts/ci/counted-row.mjs 'agent-narrow' node scripts/agent-narrow-cdp.mjs (Join-Path $Out 'agent-narrow') } }
function Row-narrow-window { Need-Build; Need-TestMachine; Run 'narrow-window' { node scripts/ci/counted-row.mjs 'narrow-window' node scripts/narrow-window-cdp.mjs (Join-Path $Out 'narrow-window') } }
function Row-narrow-words { Need-Build; Need-TestMachine; Run 'narrow-words' { node scripts/ci/counted-row.mjs 'narrow-words' node scripts/ci/each-way.mjs 'queued,first-run,tabs,notice' scripts/narrow-words-cdp.mjs '{}' (Join-Path $Out 'narrow-words/{}') } }
function Row-notices-narrow { Need-Build; Need-TestMachine; Run 'notices-narrow' { node scripts/ci/counted-row.mjs 'notices-narrow' node scripts/ci/each-way.mjs 'notices,form' scripts/notices-narrow-cdp.mjs '--{}' (Join-Path $Out 'notices-narrow/{}') } }
function Row-notices-letters { Need-Build; Need-TestMachine; Run 'notices-letters' { node scripts/ci/counted-row.mjs 'notices-letters' node scripts/notices-letters-cdp.mjs (Join-Path $Out 'notices-letters') } }
function Row-approval-buttons { Need-Build; Need-TestMachine; Run 'approval-buttons' { node scripts/ci/counted-row.mjs 'approval-buttons' node scripts/approval-buttons-cdp.mjs (Join-Path $Out 'approval-buttons') } }
function Row-approval-request { Need-Build; Need-TestMachine; Run 'approval-request' { node scripts/ci/counted-row.mjs 'approval-request' node scripts/approval-request-cdp.mjs (Join-Path $Out 'approval-request') } }
function Row-dashboard-badge { Need-Build; Need-TestMachine; Run 'dashboard-badge' { node scripts/ci/counted-row.mjs 'dashboard-badge' node scripts/ci/each-way.mjs 'one,long,many' scripts/dashboard-badge-cdp.mjs (Join-Path $Out 'dashboard-badge/{}') '{}' } }
function Row-own-errors { Need-Build; Need-TestMachine; Run 'own-errors' { node scripts/ci/counted-row.mjs 'own-errors' node scripts/own-errors-cdp.mjs (Join-Path $Out 'own-errors') } }
function Row-claude-tools { Need-Build; Need-TestMachine; Run 'claude-tools' { node scripts/ci/counted-row.mjs 'claude-tools' node scripts/claude-tools-newest.mjs } }
function Row-council-change { Need-Build; Need-TestMachine; Run 'council-change' { node scripts/ci/counted-row.mjs 'council-change' node scripts/council-change-cdp.mjs (Join-Path $Out 'council-change') } }
function Row-take-over-tynn { Need-Build; Need-TestMachine; Run 'take-over-tynn' { node scripts/ci/counted-row.mjs 'take-over-tynn' node scripts/take-over-tynn-cdp.mjs (Join-Path $Out 'take-over-tynn') } }
function Row-computer-load { Need-Build; Need-TestMachine; Run 'computer-load' { node scripts/ci/counted-row.mjs 'computer-load' node scripts/computer-load-cdp.mjs (Join-Path $Out 'computer-load') } }
# The Tynn tab, and its rules button (Tynn #1366, #1416, #1816).
function Row-tynn-tab { Need-Build; Need-TestMachine; Run 'tynn-tab' { node scripts/ci/counted-row.mjs 'tynn-tab' node scripts/tynn-tab-cdp.mjs (Join-Path $Out 'tynn-tab') } }
# TWO REAL GENIES JOINED OVER THE RELAY (Tynn #1283), as scripts/ci/linux.sh says: each counted, red when no check ran. AFTER THE ROWS
# THAT PACK THIS FOLDER: one Windows user has one Credential Manager, so two-genies-relay.mjs marks the keyring package in this
# folder's node_modules, for a machine that is thrown away.
function Two-Genies([string]$name, [string]$file) { Need-Build; Need-TestMachine; Run $name { node scripts/ci/counted-row.mjs $name node $file (Join-Path $Out $name) } }
function Row-full-control { Two-Genies 'full-control' 'scripts/full-control-cdp.mjs' }
function Row-shared-listed { Two-Genies 'shared-listed' 'scripts/shared-listed-cdp.mjs' }
function Row-link-end-date { Two-Genies 'link-end-date' 'scripts/link-end-date-cdp.mjs' }
function Row-who-has-access { Two-Genies 'who-has-access' 'scripts/who-has-access-cdp.mjs' }
function Row-add-again { Two-Genies 'add-again' 'scripts/add-again-cdp.mjs' }
function Row-who-gets-in { Two-Genies 'who-gets-in' 'scripts/who-gets-in-cdp.mjs' }
function Row-contacts { Two-Genies 'contacts' 'scripts/contacts-cdp.mjs' }
function Row-only-look { Two-Genies 'only-look' 'scripts/only-look-cdp.mjs' }
function Row-title-bar-menus { Two-Genies 'title-bar-menus' 'scripts/title-bar-menus-cdp.mjs' }
function Row-remote-buttons-still { Two-Genies 'remote-buttons-still' 'scripts/remote-buttons-still-cdp.mjs' }
function Row-guest-sites { Two-Genies 'guest-sites' 'scripts/guest-sites-cdp.mjs' }
function Row-guest-mail { Two-Genies 'guest-mail' 'scripts/guest-mail-cdp.mjs' }
function Row-browser-workstation { Two-Genies 'browser-workstation' 'scripts/browser-workstation-cdp.mjs' }
function Row-browser-windows { Two-Genies 'browser-windows' 'scripts/browser-windows-cdp.mjs' }
function Row-remote-long-chat { Two-Genies 'remote-long-chat' 'scripts/remote-long-chat-cdp.mjs' }
function Row-message-stays { Two-Genies 'message-stays' 'scripts/message-stays-cdp.mjs' }
function Row-after-stop { Two-Genies 'after-stop' 'scripts/after-stop-cdp.mjs' }
function Row-inbox-answers { Two-Genies 'inbox-answers' 'scripts/inbox-answers-cdp.mjs' }
function Row-account-key { Two-Genies 'account-key' 'scripts/account-key-cdp.mjs' }
function Row-actions-show { Two-Genies 'actions-show' 'scripts/actions-show-cdp.mjs' }
function Row-actions-everywhere { Two-Genies 'actions-everywhere' 'scripts/actions-everywhere-cdp.mjs' }
function Row-feature-actions { Two-Genies 'feature-actions' 'scripts/feature-actions-cdp.mjs' }
function Row-long-install { Two-Genies 'long-install' 'scripts/long-install-cdp.mjs' }
function Row-machine-pages { Two-Genies 'machine-pages' 'scripts/machine-pages-cdp.mjs' }
function Row-tynn-elsewhere { Two-Genies 'tynn-elsewhere' 'scripts/tynn-elsewhere-cdp.mjs' }
function Row-dashboard-buttons { Two-Genies 'dashboard-buttons' 'scripts/dashboard-buttons-cdp.mjs' }
function Row-workspace-buttons { Two-Genies 'workspace-buttons' 'scripts/workspace-buttons-cdp.mjs' }
function Row-add-workspace { Two-Genies 'add-workspace' 'scripts/add-workspace-cdp.mjs' }
function Row-inbox-buttons { Two-Genies 'inbox-buttons' 'scripts/inbox-buttons-cdp.mjs' }
function Row-alerts-once { Two-Genies 'alerts-once' 'scripts/alerts-once-cdp.mjs' }
function Row-inbox-narrow { Two-Genies 'inbox-narrow' 'scripts/inbox-narrow-cdp.mjs' }
function Row-terminal-waits { Two-Genies 'terminal-waits' 'scripts/terminal-waits-cdp.mjs' }
function Row-git-address { Two-Genies 'git-address' 'scripts/git-address-cdp.mjs' }
function Row-browser-buttons { Two-Genies 'browser-buttons' 'scripts/browser-buttons-cdp.mjs' }
function Row-files-buttons { Two-Genies 'files-buttons' 'scripts/files-buttons-cdp.mjs' }
function Row-site-inside { Two-Genies 'site-inside' 'scripts/site-inside-cdp.mjs' }
function Row-agent-key-renew-guest { Two-Genies 'agent-key-renew-guest' 'scripts/agent-key-renew-guest-cdp.mjs' }
function Row-agent-keys-again { Two-Genies 'agent-keys-again' 'scripts/agent-keys-again-cdp.mjs' }
function Row-alerts-awake { Two-Genies 'alerts-awake' 'scripts/alerts-awake-cdp.mjs' }
function Row-mail-closed { Two-Genies 'mail-closed' 'scripts/mail-closed-cdp.mjs' }
function Row-machine-lock { Two-Genies 'machine-lock' 'scripts/machine-lock-cdp.mjs' }
function Row-lock-this-machine { Two-Genies 'lock-this-machine' 'scripts/lock-this-machine-cdp.mjs' }
function Row-cloud-never-locks { Two-Genies 'cloud-never-locks' 'scripts/cloud-never-locks-cdp.mjs' }
function Row-move-workspace { Need-Build; Need-TestMachine; $env:MOVE_WS_CDP_PORT = '9475'; $env:MOVE_WS_INSPECT = '9476'; Run 'move-workspace-cdp' { node scripts/move-workspace-cdp.mjs } }
# A move that is cut off: the host ended for real at seven moments, and what is there after the next start (Tynn #1778).
function Row-move-cut { Need-Build; Need-TestMachine; $env:MOVE_CUT_CDP_PORT = '9640'; Run 'move-cut-cdp' { node scripts/move-cut-cdp.mjs } }
# QUIT KEEPS THE HOST (Tynn #1036, the host split's promise): three agents stream, the REAL window is closed ("Just close the
# UI") and built again from the tray, then by a second launch, and every agent keeps streaming through it: the same
# genie-host pid, the same provider pid per agent, every tick streamed while no window was open in its ledger, in order;
# "Shut down everything" ends window, host and providers. A home, a lock and ports of its own (QUIT_CDP_OWN_HOME), its logs
# under ci-out\quit-keeps-host, and its run ended through scripts/end-own-tree.mjs (Tynn #1031). Its watchdog is longer
# than on Linux: every process-table read here is a PowerShell call (over 30 s measured on a loaded VM). What it sets is
# put back whatever the row's result.
# Since Tynn #1058 L5 through the launcher (the package-tracks row's signed packages): after package-tracks in $Rows.
function Row-quit-keeps-host {
    Need-Build; Need-Tracks; Need-TestMachine
    $own = @{ QUIT_CDP_OWN_HOME = '1'; QUIT_CDP_OUT = (Join-Path $Out 'quit-keeps-host'); CDP_PORT = '9414'; QUIT_CDP_INSPECT = '9415'; QUIT_CDP_DEADLINE_MS = '540000' }
    $before = @{}
    foreach ($k in $own.Keys) { $before[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $own[$k], 'Process') }
    try {
        Run 'quit-keeps-host-cdp' { node scripts/quit-keeps-host-cdp.mjs }
    } finally {
        foreach ($k in $own.Keys) { [Environment]::SetEnvironmentVariable($k, $before[$k], 'Process') }
    }
}
# AFTER EVERY WAY OF STOPPING GENIE THE AGENTS THAT RAN COME BACK (Tynn #1602): Quit, the tray, `genie shut-down`, the host alone.
function Row-stop-remembers { Need-Build; Need-Tracks; Need-TestMachine; Run 'stop-remembers-cdp' { node scripts/stop-remembers-cdp.mjs (Join-Path $Out 'stop-remembers') } }
# A data root attached to a rebuilt machine (host split P7.3, Tynn #419): a real genie-host on Credential Manager, no window.
function Row-rebuilt-machine { Need-Install; Need-TestMachine; Run 'rebuilt-machine' { node scripts/rebuilt-machine.mjs } }

# IT PACKAGES, the Windows leg: the installers built unsigned, then what ci.yml checked in what was packaged.
function Row-package {
    Need-Build
    Run 'fetch-caddy' { npx tsx scripts/fetch-caddy.ts }
    Run 'electron-builder' { npx electron-builder --publish never --config.win.signExecutable=false }
}
function Need-Packaged { if (-not (Test-Path 'release\win-unpacked')) { Block 'nothing was packaged (no release\win-unpacked): see the package row' } }
function Row-sign-plan { Need-Packaged; Run 'win-sign-plan --check' { node scripts/win-sign-plan.mjs release/win-unpacked electron-builder.yml --check } }
function Row-packed-tree { Need-Packaged; Run 'packed-tree-check' { node scripts/packed-tree-check.mjs release/win-unpacked } }
function Row-update-metadata { Need-Packaged; Run 'verify-windows-update' { node scripts/verify-windows-update.cjs release test/fixtures/windows-update-beta59.json } }
function Row-package-fuse {
    Need-Packaged
    $exe = @(Get-ChildItem release\win-unpacked\*.exe)[0].FullName
    npx --yes @electron/fuses read --app "$exe" | Tee-Object -FilePath (Join-Path $Out 'fuses.txt')
    if (-not (Select-String -Path (Join-Path $Out 'fuses.txt') -Pattern 'EnableCookieEncryption is Enabled' -Quiet)) { throw 'the cookie fuse is not on in what was packaged' }
}
# The packaged app starts genie-host through genie-launch.exe, from its copy, with its supervisor ready. ci.yml's step,
# command for command, on a home of its own under ci-out.
# UPDATES FROM THE LAUNCHER (Tynn #1058 L6): scripts/launcher-updates-row.mjs, one script for the four rows, a home of its own
# each. The package-tracks row's packages are installed by its launcher, NEW ones are repacked from its trees at the next
# build of the day and signed with the run's throwaway key, and the launcher (a copy at the home's
# LOCALAPPDATA\Programs\Genie\Genie.exe, where the installer puts it) reads them from a local feed; three ticker agents stream
# through this tree's Electron while it updates. Screenshots and logs under ci-out\<row>; everything it starts is ended
# through scripts/end-own-tree.mjs (Tynn #1031).
#   client-only-update    the client and the browser updated: the same host and provider pids, every tick; the next window
#                         runs the new client (updates-windows.png, tray-offer-windows.png, next-window-windows.png)
#   host-update           the tray's "Update the host to ...": the host's own drain, the launcher's swap, every agent
#                         restored once (host-update-progress-windows.png)
#   host-update-rollback  the new host exits at boot: Genie goes back to the old build, every agent restored once
#                         (host-update-rollback-windows.png)
#   launcher-self-update  a second launcher built at the next build: the endpoint handed over, Genie.exe replaced and
#                         Genie.exe.old cleared, the host and the providers untouched (tray-after-handover-windows.png)
# The two first names are the electron-updater rows' they replace (the spec's "What the CI rows become"). Those rows'
# scripts (vm-client-only-update.ps1, vm-windows-update.ps1) stay on disk for the bridge release (L9), which is still
# installed by electron-updater; no row runs them now. What a row sets is put back whatever its result, as quit-keeps-host.
function Invoke-LauncherUpdatesRow([string]$row, [hashtable]$own) {
    $before = @{}
    foreach ($k in $own.Keys) { $before[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, $own[$k], 'Process') }
    try {
        Run "launcher-updates-row $row" { node scripts/launcher-updates-row.mjs --row $row }
    } finally {
        foreach ($k in $own.Keys) { [Environment]::SetEnvironmentVariable($k, $before[$k], 'Process') }
    }
}
function Row-client-only-update {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'client-only-update' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'client-only-update'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9401'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
# LOGON START, READ AT THE OS (Tynn #1036 P6-3): the packaged app (release\win-unpacked, packaged with --dir when this
# shard did not package) in a home of its own; the HKCU Run value read back with reg query, the setting switched live with
# no restart, and the four logon cases. HKCU is the machine's: the row takes its value away again.
# Since Tynn #1058 L5 the LAUNCHER writes the Run value and decides at logon (scripts/vm-logon-launcher-windows.ps1 table).
function Row-logon { Need-Tracks; Need-TestMachine; Run 'vm-logon-launcher' { powershell -NoProfile -ExecutionPolicy Bypass -File scripts/vm-logon-launcher-windows.ps1 -Mode table } }
# A START ON A FULL DISK (Tynn #1852; linux.sh has the words). By name only: Windows makes a disk for an administrator alone, so the
# machine has to come with one, S: (the test kit's `smalldisk=1`).
function Row-full-disk-start {
    Need-Build; Need-Tracks; Need-TestMachine
    if (-not (Test-Path -LiteralPath 'S:/')) { Block 'there is no small disk S: on this machine' }
    $env:SMALL_DISK = 'S:/'; $env:LAUNCHER_ROW_OUT = (Join-Path $Out 'full-disk-start'); $env:CDP_PORT = '9450'
    try { Run 'full-disk-start' { node scripts/full-disk-start-row.mjs } }
    finally { foreach ($k in 'SMALL_DISK', 'LAUNCHER_ROW_OUT', 'CDP_PORT') { [Environment]::SetEnvironmentVariable($k, $null, 'Process') } }
}
# A host update drains and swaps (Tynn #1036 P6-2), from the launcher since L6; and its rollback (see client-only-update).
function Row-host-update {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'host-update' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'host-update'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9416'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
function Row-host-update-rollback {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'host-update-rollback' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'host-update-rollback'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9417'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
# Tynn #1153: a new host with a 90 s tool update due under a launcher that waits a minute in all; and one that never serves.
function Row-host-update-slow-tools {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'host-update-slow-tools' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'host-update-slow-tools'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9436'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
function Row-host-update-rollback-hung {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'host-update-rollback-hung' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'host-update-rollback-hung'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9437'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
# The launcher ended as the host stops its agents for the update (Tynn #1146): one host in the end, everything back once.
function Row-host-update-launcher-ends {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'host-update-launcher-ends' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'host-update-launcher-ends'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9443'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
# A launcher that refuses, then an update that fails with the launcher started again in between (Tynn #1146).
function Row-host-update-fails {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'host-update-fails' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'host-update-fails'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9444'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
# VERSION SKEW (Tynn #1058 L8): the INSTALLED client NEW against the host OLD, then the client OLD against the host NEW,
# each a real program from its own build folder, a turn streamed both ways in each (scripts/launcher-updates-row.mjs).
# THE MIGRATION FROM THE SINGLE APP (Tynn #1058 L9, the bridge): v2.0.0-beta.66.1 as GitHub serves it, installed into
# this user's Programs\Genie, its own updater installing the bridge built here (scripts/migrate-single-install-row.mjs).
# `unchanged`: the host adopted, every pid kept; `changed`: the bridge's host, every agent restored once. Both cases run.
function Row-migrate-single-install {
    Need-Build; Need-Tracks; Need-TestMachine
    $migrateFailed = @()
    foreach ($case in @('unchanged', 'changed')) {
        $env:MIGRATE_ROW_OUT = Join-Path $Out "migrate-single-install-$case"; $env:CDP_PORT = '9422'; $env:MIGRATE_CLIENT_PORT = '9423'; $env:MIGRATE_ROW_DEADLINE_MS = '1500000'
        try { node scripts/migrate-single-install-row.mjs --case $case; if ($LASTEXITCODE -ne 0) { $migrateFailed += $case } }
        finally { foreach ($k in 'MIGRATE_ROW_OUT', 'CDP_PORT', 'MIGRATE_CLIENT_PORT', 'MIGRATE_ROW_DEADLINE_MS') { Remove-Item "Env:$k" -ErrorAction SilentlyContinue } }
    }
    if ($migrateFailed.Count) { throw "migrate-single-install failed: $($migrateFailed -join ', ')" }
}
# GENIE'S OWN ADDRESSES (genie://) through Start-Process, answered by the installed client, with and without a window open.
function Row-links {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'links' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'links'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9439'; LAUNCHER_ROW_DEADLINE_MS = '1620000' }
}
# THE DOWNLOADED INSTALLER OVER A GENIE THAT IS THERE (Tynn #1532; scripts/installer-over-running-row.mjs says what each
# case proves): the published version before, installed by its own installer, and this tree's installer over it. Two rows,
# as one machine has no time for all: what a person does, and what may go wrong.
function Invoke-OverRow([string]$row, [string]$cases, [string]$port) {
    Need-Build; Need-Tracks; Need-Rust; Need-TestMachine
    Run 'the stand-in launcher' { node scripts/ci/standin-launcher.mjs --commit ba98721912a1eae46e3db146af2e5a12b2a39a40 --build 2026.12.29-1 --key (Join-Path $Setup 'THROWAWAY-manifest-public-key.txt') --out release/standin/Genie.exe }
    $env:OVER_ROW_OUT = Join-Path $Out $row; $env:LAUNCHER_ROW_KEY_DIR = $Setup; $env:CDP_PORT = $port; $env:OVER_ROW_DEADLINE_MS = '2700000'
    try { Run "installer-over-running-row $row" { node scripts/installer-over-running-row.mjs --cases $cases } }
    finally { foreach ($k in 'OVER_ROW_OUT', 'LAUNCHER_ROW_KEY_DIR', 'CDP_PORT', 'OVER_ROW_DEADLINE_MS') { Remove-Item "Env:$k" -ErrorAction SilentlyContinue } }
}
function Row-installer-over { Invoke-OverRow 'installer-over' 'person,one-drive,silent,cancel,same,closed' '9470' }
function Row-installer-over-faults { Invoke-OverRow 'installer-over-faults' 'older,foreign,swapped,killed,damaged,damaged-same,started,started-late' '9470' }
function Row-version-skew {
    Need-Build; Need-Tracks; Need-TestMachine
    Invoke-LauncherUpdatesRow 'version-skew' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'version-skew'); LAUNCHER_ROW_KEY_DIR = $Setup; CDP_PORT = '9419'; LAUNCHER_ROW_DEADLINE_MS = '1800000' }
}
# THE LAUNCHER UPDATES ITSELF (see client-only-update): a second launcher, built here as package-tracks builds the first but
# at the next build (GENIE_TRACK_BUILD) and trusting the same throwaway key, into target-l6 so the first is kept.
function Row-launcher-self-update {
    Need-Build; Need-Tracks; Need-Rust; Need-TestMachine
    $old = (Get-Content -Raw -LiteralPath (Join-Path $Repo 'release\tracks\build.txt')).Trim()
    if ($old -notmatch '^(\d{4}\.\d{2}\.\d{2})-(\d+)$') { Block "release\tracks\build.txt holds '$old', not a track build" }
    $next = "$($Matches[1])-$([int]$Matches[2] + 1)"
    $pubFile = Join-Path $Setup 'THROWAWAY-manifest-public-key.txt'
    if (-not (Test-Path -LiteralPath $pubFile)) { Block "no throwaway public key in $Setup (see the package-tracks row)" }
    $pub = (Get-Content -Raw -LiteralPath $pubFile).Trim()
    Write-Output "--- the second launcher: build $next (this run's packages are $old), trusting the run's throwaway key $pub"
    $env:GENIE_TRACK_BUILD = $next; $env:GENIE_MANIFEST_PUBLIC_KEYS = $pub
    Push-Location (Join-Path $Repo 'native\launcher')
    try {
        $lockedArgs = @(); if (Test-Path 'Cargo.lock') { $lockedArgs = @('--locked') }
        Run 'cargo build (the second launcher)' { cargo build @lockedArgs --release --bin genie --target-dir target-l6 }
    } finally {
        Pop-Location
        Remove-Item Env:GENIE_TRACK_BUILD, Env:GENIE_MANIFEST_PUBLIC_KEYS -ErrorAction SilentlyContinue
    }
    Invoke-LauncherUpdatesRow 'launcher-self-update' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'launcher-self-update'); LAUNCHER_ROW_KEY_DIR = $Setup; LAUNCHER_ROW_NEW_LAUNCHER = (Join-Path $Repo 'native\launcher\target-l6\release\genie.exe'); CDP_PORT = '9418'; LAUNCHER_ROW_DEADLINE_MS = '1500000' }
    # Update all, one click, with 14 agents: the launcher first, and the new one does the rest (Tynn #1234).
    Invoke-LauncherUpdatesRow 'launcher-first' @{ LAUNCHER_ROW_OUT = (Join-Path $Out 'launcher-first'); LAUNCHER_ROW_KEY_DIR = $Setup; LAUNCHER_ROW_NEW_LAUNCHER = (Join-Path $Repo 'native\launcher\target-l6\release\genie.exe'); CDP_PORT = '9418'; LAUNCHER_ROW_DEADLINE_MS = '1500000' }
}
# THE PACKAGES PER TRACK (Tynn #1058 L3): the client (electron-builder's unpacked app named genie-client, no host bundle),
# the browser (browser.json, its own track, run on that client build: no second copy of the app), the host (P6-1's copy laid out at build time) and the launcher,
# each packed with its manifest (scripts/build-track-packages.mjs), signed with a THROWAWAY key made here and deleted with
# the VM (scripts/ci/throwaway-manifest-key.mjs), the launcher built trusting that key, then the launcher's installer
# (NSIS, electron-builder --prepackaged: Genie.exe and packages\). Unsigned (Authenticode) as the package row is. Never the release key.
function Row-package-tracks {
    Need-Build; Need-Rust
    Run 'fetch-caddy' { npx tsx scripts/fetch-caddy.ts }
    # A number no published build of the same day reaches (see row_package-tracks in linux.sh).
    $build = (Get-Date).ToUniversalTime().ToString('yyyy.MM.dd') + '-900'
    $pub = (node scripts/ci/throwaway-manifest-key.mjs $Setup | Select-Object -Last 1).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $pub) { throw 'the throwaway key could not be made' }
    Write-Output "--- track build $build; the launcher trusts the run's throwaway key $pub"
    $env:GENIE_TRACK_BUILD = $build; $env:GENIE_MANIFEST_PUBLIC_KEYS = $pub
    Push-Location (Join-Path $Repo 'native\launcher')
    try {
        $lockedArgs = @(); if (Test-Path 'Cargo.lock') { $lockedArgs = @('--locked') }
        Run 'cargo build (the launcher of this build)' { cargo build @lockedArgs --release --bin genie --target-dir target-l3 }
    } finally {
        Pop-Location
        Remove-Item Env:GENIE_TRACK_BUILD, Env:GENIE_MANIFEST_PUBLIC_KEYS -ErrorAction SilentlyContinue
    }
    $launcher = Join-Path $Repo 'native\launcher\target-l3\release\genie.exe'
    Run 'build-track-packages packages' { node scripts/build-track-packages.mjs packages --build $build --channel stable --launcher $launcher }
    $manifests = @(Get-ChildItem release\tracks\packages\*.manifest.json | ForEach-Object { $_.FullName })
    $env:GENIE_MANIFEST_SIGNING_KEY = Get-Content -Raw (Join-Path $Setup 'THROWAWAY-manifest-signing-key.pem'); $env:GENIE_MANIFEST_PUBLIC_KEY = $pub
    try { Run 'sign-manifest (throwaway key)' { node scripts/sign-manifest.mjs @manifests } }
    finally { Remove-Item Env:GENIE_MANIFEST_SIGNING_KEY, Env:GENIE_MANIFEST_PUBLIC_KEY -ErrorAction SilentlyContinue }
    Run 'build-track-packages installer' { node scripts/build-track-packages.mjs installer --build $build --launcher $launcher }
    Set-Content -NoNewline -LiteralPath (Join-Path $Repo 'release\tracks\build.txt') -Value $build
    Write-Output "--- this run's track build, for the rows after: $build ($(Join-Path $Repo 'release\tracks\build.txt'))"
    Get-ChildItem release\tracks\packages, release\tracks\installer -File | ForEach-Object { Write-Output ("{0,12} {1}" -f $_.Length, $_.Name) }
}
function Need-Tracks {
    $at = Join-Path $Repo 'release\tracks\build.txt'
    if (Test-Path -LiteralPath $at) { return }
    Write-Output "--- looked for $at from $((Get-Location).Path); release\tracks holds: $(@(Get-ChildItem (Join-Path $Repo 'release\tracks') -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) -join ', ')"
    Block 'nothing was packaged per track (no release\tracks\build.txt): see the package-tracks row'
}
# WHAT THE RELEASE SIGNS IN EACH PACKAGE: the client's and the browser's by electron-builder's rule (they are its output),
# the host's and the launcher's by the same signExts (--package: the release's own sign step). None signed by another
# publisher is signed again, and none that ships unsigned is left out.
function Row-sign-plan-client { Need-Tracks; Run 'win-sign-plan client' { node scripts/win-sign-plan.mjs release/tracks/trees/client electron-builder.yml --check } }
function Row-sign-plan-browser { Need-Tracks; Run 'win-sign-plan browser' { node scripts/win-sign-plan.mjs release/tracks/trees/browser electron-builder.yml --check } }
function Row-sign-plan-host { Need-Tracks; Run 'win-sign-plan host' { node scripts/win-sign-plan.mjs release/tracks/trees/host electron-builder.yml --package --check } }
function Row-sign-plan-launcher { Need-Tracks; Run 'win-sign-plan launcher' { node scripts/win-sign-plan.mjs release/tracks/trees/launcher electron-builder.yml --package --check } }
# WHAT EACH PACKAGE HOLDS (scripts/track-tree-check.mjs): no host.js in the client's or the browser's app.asar, no launcher
# or Caddy there; no app.asar and none of Tynn #437's leftovers in the host, and everything it runs with.
function Row-packed-tree-client { Need-Tracks; Run 'track-tree-check client' { node scripts/track-tree-check.mjs release/tracks/trees client --asar-files release/tracks/packages/asar-files.json }; Run 'check-fuses' { node scripts/ci/check-fuses.mjs release/tracks/trees/client/genie-client.exe } }
function Row-packed-tree-browser { Need-Tracks; Run 'track-tree-check browser' { node scripts/track-tree-check.mjs release/tracks/trees browser --asar-files release/tracks/packages/asar-files.json } }
function Row-packed-tree-host { Need-Tracks; Run 'track-tree-check host' { node scripts/track-tree-check.mjs release/tracks/trees host } }
# EVERY PACKAGE'S MANIFEST VERIFIES, EVERY FILE'S HASH MATCHES, A FLIPPED BYTE REFUSES (the spec's track-manifest).
function Row-track-manifest { Need-Tracks; Need-Install; Run 'track-manifest-check' { npx tsx scripts/track-manifest-check.mts release/tracks/packages (Join-Path $Setup 'THROWAWAY-manifest-public-key.txt') } }
# THE LAUNCHER INSTALLS GENIE (Tynn #1058 L3; was packaged-launcher): the installer as a person runs it, its choice page
# and Genie running after it in screenshots (scripts/vm-launcher-install.ps1).
function Row-launcher-install { Need-Tracks; Need-TestMachine; Run 'vm-launcher-install' { powershell -NoProfile -ExecutionPolicy Bypass -File scripts/vm-launcher-install.ps1 } }
# A CLIENT WITH NO HOST (Tynn #1058 L4): a client-only install and a both install on one machine; the host directory
# photographed at 1280x800 (scripts/vm-client-no-host.ps1).
function Row-client-no-host { Need-Tracks; Need-TestMachine; Run 'vm-client-no-host' { powershell -NoProfile -ExecutionPolicy Bypass -File scripts/vm-client-no-host.ps1 } }
function Row-packaged-launcher {
    Need-Packaged
    $saved = @{ USERPROFILE = $env:USERPROFILE; HOME = $env:HOME; APPDATA = $env:APPDATA; LOCALAPPDATA = $env:LOCALAPPDATA }
    try {
        $launcher = "release\win-unpacked\resources\bin\genie-launch.exe"
        if (-not (Test-Path $launcher)) { throw "genie-launch.exe is not in the packaged app ($launcher)" }
        Write-Output "packaged: $launcher ($((Get-Item $launcher).Length) bytes)"
        $h = Join-Path $Out "packaged-home"
        foreach ($d in @("$h\AppData\Roaming", "$h\AppData\Local")) { New-Item -ItemType Directory -Force $d | Out-Null }
        $env:USERPROFILE = $h; $env:HOME = $h; $env:APPDATA = "$h\AppData\Roaming"; $env:LOCALAPPDATA = "$h\AppData\Local"
        # AS AN INSTALLED GENIE IS (beta.61, measured on an install): the app's archive lists prism-acp's supervisor for both
        # architectures, and the install holds only this machine's, in an otherwise empty folder for the other. win-unpacked
        # holds both, so the other is removed here, or this check cannot see what an installed Genie does.
        $otherArch = "release\win-unpacked\resources\app.asar.unpacked\node_modules\@particle-academy\prism-acp\native\win32-arm64\prism-acp-supervisor.exe"
        if (-not (Test-Path $otherArch)) { throw "the other architecture's supervisor is not in win-unpacked ($otherArch): this check no longer matches an install" }
        Remove-Item -Force $otherArch
        # When the row's own Genie began: nothing older is ever taken for one of its processes (scripts/end-own-tree.mjs).
        $began = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $packaged = Start-Process -FilePath (Resolve-Path "release\win-unpacked\Genie.exe") -PassThru
        $log = "$h\.genie\runtime\lifecycle.log"
        $line = $null
        for ($i = 0; $i -lt 90 -and -not $line; $i++) { Start-Sleep -Seconds 1; if (Test-Path $log) { $line = Select-String -Path $log -Pattern "host spawn via=" | Select-Object -Last 1 } }
        # A SPAWN IS NOT A HOST (Tynn #597): the window's own link to it says the host loaded and answered. Read before anything is killed.
        $up = $null
        for ($i = 0; $i -lt 90 -and $line -and -not $up; $i++) { Start-Sleep -Seconds 1; $up = Select-String -Path $log -Pattern "agent host (started|replaced|adopted) pid=" | Select-Object -Last 1 }
        $hostLog = "$h\.genie\logs\genie-host.log"
        if (-not $up) { Write-Output "--- lifecycle.log"; if (Test-Path $log) { Get-Content $log -Tail 30 }; Write-Output "--- genie-host.log"; if (Test-Path $hostLog) { Get-Content $hostLog -Tail 40 } }
        $hostJson = "$h\.genie\runtime\host.json"
        # THE HOST RUNS FROM ITS COPY, WITH ITS SUPERVISOR (beta.61's blocker): the copy was made, the host's process is in
        # it, and the host said its supervisor is ready, naming a file in the copy. Read before anything is killed.
        $copyFailed = if (Test-Path $log) { Select-String -Path $log -SimpleMatch "the copy could not be made" | Select-Object -Last 1 } else { $null }
        $hostPath = $null
        if (Test-Path $hostJson) { $hp = (Get-Content $hostJson | ConvertFrom-Json).pid; if ($hp) { $hostPath = (Get-Process -Id $hp -ErrorAction SilentlyContinue).Path } }
        $ready = $null
        for ($i = 0; $i -lt 60 -and $up -and -not $ready; $i++) { $ready = Select-String -Path $log -SimpleMatch "containment ready supervisor=" | Select-Object -Last 1; if (-not $ready) { Start-Sleep -Seconds 1 } }
        $unready = if (Test-Path $log) { Select-String -Path $log -SimpleMatch "containment unready" | Select-Object -Last 1 } else { $null }
        # THE WHOLE RUN, ENDED AND WAITED FOR (Tynn #1031): the app's tree, the host in the run's own record and what they
        # started, by the helper every row script uses. It reads the process table before it ends anything, keeps what the
        # tree kill answered, waits until nothing of this run is in the table, and exits 1 naming what is left.
        $hp = $null
        if (Test-Path $hostJson) { $hp = (Get-Content $hostJson | ConvertFrom-Json).pid }
        $endArgs = @('--since', "$began", '--tree', "$($packaged.Id)")
        if ($hp) { $endArgs += @('--root', "$hp") }
        node scripts/end-own-tree.mjs @endArgs
        $leftByCleanup = ($LASTEXITCODE -ne 0)
        if (-not $line) { throw "the packaged app logged no host spawn within 90 s" }
        Write-Output "the packaged app: $($line.Line)"
        if ($line.Line -notmatch "via=genie-launch") { throw "the packaged app started genie-host WITHOUT genie-launch.exe" }
        if (-not $up) { throw "the packaged app's genie-host did not come up within 90 s of its spawn (see genie-host.log above)" }
        Write-Output "the packaged app: $($up.Line)"
        if ($copyFailed) { throw "the packaged app could not make genie-host's copy: $($copyFailed.Line)" }
        Write-Output "genie-host runs from: $hostPath"
        if (-not $hostPath -or -not $hostPath.StartsWith("$h\.genie\host\", [System.StringComparison]::OrdinalIgnoreCase)) { throw "genie-host is not running from its copy under $h\.genie\host\ (it runs from '$hostPath')" }
        # As genie-host.exe in runtime-<electron>-host (Tynn #1036 P6-1): never under the install's name, which an installer ends.
        if (-not ($hostPath -like "$h\.genie\host\runtime-*-host\genie-host.exe")) { throw "genie-host's copy is not runtime-*-host\genie-host.exe (it runs from '$hostPath')" }
        if ($unready) { throw "genie-host's supervisor is not ready: $($unready.Line)" }
        if (-not $ready) { throw "genie-host did not say its supervisor is ready within 60 s" }
        Write-Output "the packaged app: $($ready.Line)"
        if ($ready.Line -notmatch [regex]::Escape("$h\.genie\host\")) { throw "genie-host's supervisor is not in its copy: $($ready.Line)" }
        if ($leftByCleanup) { throw "the packaged app or its genie-host was left running by the row's own cleanup (the shutdown lines above name it)" }
        # Every failure above has thrown, so reaching here is a pass: the row's result is never an exit code left behind
        # by a command above (a tree kill's, once: 3 of ~20 runs failed after both checks printed).
    } finally {
        foreach ($k in $saved.Keys) { Set-Item -Path "env:$k" -Value $saved[$k] }
    }
}

# EVERY ROW HAS A CEILING (Tynn #692: trust-step printed its title and then nothing until the Azure job's 90 minutes ran
# out; no row after it ran). In seconds: the row script's own timeout (as linux.sh gives it, ci.yml's Windows job had
# none) plus 60 s, or the job's limit, or a stated one. On expiry a watchdog process marks the row and ends every
# process this script started except the shared app and the machine sampler (each with its tree, taskkill /T), so the
# row's command returns, the row prints `(timed out after N s)`, and the run goes on.
function Ceiling([string]$name) {
    switch ($name) {
        { $_ -in 'deps', 'packaged-launcher' } { return 900 }
        { $_ -in 'electron-binary', 'package-fuse', 'sign-plan', 'packed-tree', 'update-metadata', 'host-late-ready', 'seed' } { return 300 }
        { $_ -in 'unit-build', 'build' } { return 900 }
        'launcher-unit' { return 1500 }
        'unit' { return 1800 }
        { $_ -in 'spawn-host', 'app-stopped' } { return 120 }
        { $_ -in 'no-pty', 'smoke', 'layout', 'local-door-break', 'local-door', 'gapp-open', 'trust-step' } { return 360 }
        'accounts-popover' { return 540 }
        { $_ -in 'plan-popover', 'ftq-survives-restart', 'question-window-fills', 'file-at-line', 'question-note-images', 'question-draft-kept', 'site-open-in-your-browser' } { return 480 }
        'kept-files' { return 600 }
        'lived-in-pages' { return 1680 }
        'calm-bar' { return 2040 }
        'repo-files-foot' { return 660 }
        'app-mcp' { return 780 }
        'dashboard-table' { return 720 }
        'dashboard-still' { return 720 }
        'pinned' { return 840 }
        { $_ -in 'finished-call', 'agent-narrow', 'approval-buttons', 'approval-request', 'own-errors', 'claude-tools' } { return 600 }
        { $_ -in 'narrow-window', 'notices-narrow', 'notices-letters', 'dashboard-badge', 'computer-load' } { return 900 }
        { $_ -in 'narrow-words', 'council-change', 'take-over-tynn', 'tynn-tab' } { return 1200 }
        'deck-card' { return 480 }
        'toolchain-remove' { return 1500 }
        'toolchain-cli-found' { return 1200 }
        'toolchain-offers' { return 1560 }
        { $_ -in 'dashboard-notices', 'mail-html' } { return 600 }
        'node-missing' { return 1080 }
        'chat-long-lines' { return 480 }
        'chat-end' { return 480 }
        'chat-mail' { return 540 }
        'tynn-board' { return 840 }
        'tynn-slice-page' { return 720 }
        'chat-activity' { return 900 }
        'compliance-journey' { return 540 }
        'deployment-tab' { return 540 }
        'compliance-page' { return 540 }
        'php-live-shots' { return 1200 }
        { $_ -in 'toolchain-patch', 'composer-page' } { return 1800 }
        'php-card-shots' { return 3000 }
        'claude-accounts' { return 300 }
        'codex-accounts' { return 540 }
        'signed-out-says-so' { return 900 }
        'account-cards-stay' { return 900 }
        'sound-picker' { return 300 }
        'sound-cues' { return 480 }
        'question-maximize' { return 300 }
        'esc-unsend' { return 300 }
        'usage-on-switch' { return 540 }
        'limit-hold' { return 540 }
        'account-switch-truth' { return 540 }
        'title-bar-calm' { return 660 }
        'panel-notices' { return 660 }
        'files-watch' { return 240 }
        { $_ -in 'chat-drafts', 'artboard' } { return 420 }
        { $_ -in 'ui-lag', 'renderer-crash' } { return 480 }
        { $_ -in 'safe-mode', 'hang' } { return 600 }
        'quit-keeps-host' { return 780 }
        'stop-remembers' { return 1380 }
        'cli-drain' { return 1560 }
        'move-workspace' { return 1260 }
        'move-cut' { return 2460 }
        'package' { return 1500 }
        'package-tracks' { return 2400 }
        { $_ -in 'sign-plan-client', 'sign-plan-browser', 'sign-plan-host', 'sign-plan-launcher', 'packed-tree-client', 'packed-tree-browser', 'packed-tree-host', 'track-manifest' } { return 300 }
        'launcher-install' { return 900 }
        'client-no-host' { return 900 }
        'logon' { return 900 }
        { $_ -in 'client-only-update', 'host-update', 'host-update-rollback', 'host-update-slow-tools', 'host-update-rollback-hung', 'host-update-launcher-ends', 'host-update-fails' } { return 1800 }
        'full-disk-start' { return 1200 }
        'launcher-self-update' { return 2400 }
        'migrate-single-install' { return 3300 }
        'version-skew' { return 2100 }
        { $_ -in 'link-end-date', 'title-bar-menus' } { return 720 }
        { $_ -in 'shared-listed', 'actions-show', 'agent-keys-again' } { return 840 }
        { $_ -in 'who-has-access', 'add-again', 'contacts', 'browser-workstation', 'browser-windows', 'mail-closed', 'feature-actions', 'machine-pages', 'tynn-elsewhere', 'dashboard-buttons', 'alerts-awake', 'agent-key-renew-guest' } { return 960 }
        { $_ -in 'remote-long-chat', 'message-stays', 'after-stop', 'terminal-waits', 'alerts-once', 'inbox-answers', 'actions-everywhere', 'inbox-buttons', 'git-address', 'inbox-narrow', 'files-buttons' } { return 1020 }
        { $_ -in 'guest-sites', 'guest-mail', 'lock-this-machine', 'cloud-never-locks', 'account-key', 'workspace-buttons' } { return 1080 }
        { $_ -in 'full-control', 'only-look', 'long-install', 'add-workspace', 'browser-buttons', 'site-inside' } { return 1200 }
        { $_ -in 'machine-lock', 'who-gets-in', 'remote-buttons-still' } { return 1320 }
        'links' { return 1800 }
        'installer-over' { return 3300 }
        'installer-over-faults' { return 3300 }
        default { return 600 }
    }
}
function Start-Watchdog([int]$limit, [string]$mark, [string]$token) {
    if ($limit -lt 1) { throw "a row's ceiling must be at least 1 s, not '$limit'" }
    $keep = if ($script:App) { $script:App.Id } else { 0 }
    $samplerPid = if ($script:MachineSampler) { $script:MachineSampler.Id } else { 0 }
    $cmd = "Start-Sleep -Seconds $limit; Set-Content -LiteralPath '$mark' -Value '$token'; " +
        "Get-CimInstance Win32_Process -Filter 'ParentProcessId=$PID' | Where-Object { `$_.ProcessId -ne `$PID -and `$_.ProcessId -ne $keep -and `$_.ProcessId -ne $samplerPid } | " +
        "ForEach-Object { taskkill /PID `$_.ProcessId /T /F *> `$null }"
    # Encoded, so no quoting between here and the child can change a character of it.
    $encoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($cmd))
    Start-Process powershell -ArgumentList '-NoProfile', '-NonInteractive', '-EncodedCommand', $encoded -WindowStyle Hidden -PassThru
}

# NOTHING OF GENIE OUTLIVES ITS ROW (Tynn #916). ui-lag's teardown left a Genie window running on every Windows gate: its
# app.quit() opened the quit prompt, which blocks main, and genie-host's hang watchdog then started a NEW window that no
# row owned. It ran beside every later row, and a row that leaves Genie running is not a clean start for the next. So after
# each row (the shared app's rows excepted, and the unit row, whose processes are its tests'), what is still running of
# Genie is named, the row fails on it, and it is ended. On a test VM every such process is the run's own.
function Find-GenieLeftovers {
    @(Get-Process -Name 'electron', 'Genie', 'genie-host', 'genie-launch' -ErrorAction SilentlyContinue)
}
function Stop-GenieLeftovers($procs) {
    foreach ($p in @($procs)) { taskkill /PID $p.Id /T /F *> $null }
    Start-Sleep -Seconds 1
}

# A FILE HANDED TO WINDOWS IS A FAULT OF THE ROW THAT DID IT (Tynn #1730). Asked to start a script by its name, Windows asks "Select an
# app to open this file", over every window, until somebody answers; a .js it gives to its own script host instead, which waits behind a
# box of its own. Genie starts programs, never files, and no row does. One such question came over a later row's Save window, and
# that row was red for it. So after every row it is looked for, a picture is taken (Windows does not say which file it asks about),
# the row fails, and it is closed.
function Find-FileQuestions {
    @(Get-CimInstance Win32_Process -Filter "Name='OpenWith.exe' OR Name='wscript.exe' OR Name='cscript.exe'" -ErrorAction SilentlyContinue)
}
function Stop-FileQuestions($asked) {
    foreach ($p in @($asked)) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
}
function Save-Screen([string]$file) {
    try {
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
        $bmp.Save($file)
        $g.Dispose(); $bmp.Dispose()
    } catch { Write-Output "no picture of the screen: $($_.Exception.Message)" }
}
# THE CONTROL: that search finds a question when there is one, of both kinds, and nothing once it is closed. Without this row "no
# question was left" could mean that nobody can see one.
function Row-file-questions {
    $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("genie-file-question-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Force $dir | Out-Null
    try {
        if (@(Find-FileQuestions).Count -ne 0) { throw 'something was open before the control' }
        foreach ($kind in 'mjs', 'js') {
            $file = Join-Path $dir "stand-in.$kind"
            Set-Content -LiteralPath $file -Value 'process.exit(0);'
            $cmd = Start-Process cmd.exe -ArgumentList "/d /s /c `"`"$file`" login`"" -PassThru -WindowStyle Hidden
            $seen = @()
            for ($i = 0; $i -lt 60 -and $seen.Count -eq 0; $i += 1) { Start-Sleep -Milliseconds 500; $seen = @(Find-FileQuestions) }
            "a .$kind given to cmd: $($seen.Count) seen ($((@($seen | ForEach-Object { $_.Name })) -join ', '))"
            Save-Screen (Join-Path $Out "file-questions-$kind.png")
            Stop-FileQuestions $seen
            if (-not $cmd.HasExited) { taskkill /PID $cmd.Id /T /F *> $null }
            $after = @(Find-FileQuestions).Count
            "after it was closed: $after"
            if ($seen.Count -eq 0) { throw "a .$kind given to cmd left no question that this script can see" }
            if ($after -ne 0) { throw "a question about a .$kind stayed open" }
        }
    } finally { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }
}

# --- run them ---------------------------------------------------------------------------------------------------------

# THE MACHINE BESIDE EVERY ROW (Tynn #660): scripts/ci/machine-sampler.ps1 writes one MACHINE line every ~2 s for the
# whole run into ci-out\machine-samples.log, and ends with this script. The watchdog spares it ($script:MachineSampler).
$MachineSamples = Join-Path $Out 'machine-samples.log'
$script:MachineSampler = Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/ci/machine-sampler.ps1', '-Out', $MachineSamples, '-ParentId', $PID -PassThru -WindowStyle Hidden
Write-Output "CI WINDOWS rows: $($selected -join ' ')"

# THE FIRST GIT ON A FRESH VM IS SLOW, AND IS PAID HERE (Tynn #732). Measured in the files-watch row on Azure (queue items
# 1119-173835-3a5952, 1119-180221-2b163b): a VM's first git calls took up to 15.4 s (init), 2.3 s (add) and 7.6 s (commit,
# whose auto-maintenance child is a separate executable that had never run), with the CPU and disk idle; every later call
# took 60-130 ms. Four gates failed files-watch on its fixture's 15 s bound. Nothing earlier in the run had left anything
# running, and Defender is kept out of git and the tree. So that cost is the VM's, not a row's: one throwaway repo with a
# commit (its maintenance child included) before any row, each step's time said so the cost stays visible.
function Warm-Git {
    $d = Join-Path ([System.IO.Path]::GetTempPath()) ("genie-git-warm-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    try {
        New-Item -ItemType Directory -Force $d | Out-Null
        Set-Content -LiteralPath (Join-Path $d 'warm.txt') -Value 'warm'
        $git = @('-c', 'user.name=warm', '-c', 'user.email=warm@example.test', '-C', $d)
        $t = [System.Diagnostics.Stopwatch]::StartNew(); git @git init -q *> $null; $init = "init $($t.ElapsedMilliseconds) ms (exit $LASTEXITCODE)"
        $t = [System.Diagnostics.Stopwatch]::StartNew(); git @git add . *> $null; $add = "add $($t.ElapsedMilliseconds) ms (exit $LASTEXITCODE)"
        $t = [System.Diagnostics.Stopwatch]::StartNew(); git @git commit -q -m warm *> $null; $commit = "commit $($t.ElapsedMilliseconds) ms (exit $LASTEXITCODE)"
        Write-Output "--- git warmed: $init, $add, $commit"
    } catch {
        Write-Output "--- git could not be warmed: $($_.Exception.Message)"
    } finally {
        Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue
    }
}
Warm-Git

# >>> THE ROW LOOP (test/ci-infra-rerun-windows.test.ts runs this block, as it is, with stub rows)
#
# STALL-AWARE ROWS (Tynn #660; the owner: "we are wasting so much time on failing test infrastructure"). A row that
# FAILS while the machine sampler recorded a stall during it (scripts/ci/stall.mjs: the disk queue up with the CPU
# idle, as on the 62c gates' D8ads_v5, or the VM paused) is INFRA: said, and run ONCE more on this machine; its ROW line
# is the rerun's, marked INFRA, and the summary names it. A row that fails with no stall is never run again: its failure
# is the code's. A row an earlier row's need stopped (`not run`) is not its own failure and is not run again either.
# What stall.mjs found, or that it found nothing in N samples, is printed under the failure.
$script:RowResults = [ordered]@{}
$script:Infra = @()
$script:NeedStates = @('Installed', 'Electron', 'Rust', 'Built', 'Machine', 'AppState')
function Now-Ms { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
function Get-Needs { $h = @{}; foreach ($n in $script:NeedStates) { $h[$n] = [string](Get-Variable -Scope Script -Name $n -ValueOnly -ErrorAction SilentlyContinue) }; return $h }
# A need that FAILED during a row is asked again by its rerun, never read from that failure (a half-started app is ended).
function Reset-NeedsFailedHere($before) {
    $now = Get-Needs
    foreach ($n in $script:NeedStates) {
        if ($now[$n] -ne $before[$n] -and $now[$n] -ne 'ok') {
            if ($n -eq 'AppState' -and $script:App) { Stop-App }
            Set-Variable -Scope Script -Name $n -Value $before[$n]
        }
    }
}

# ONE RUN OF ONE ROW, its output appended to ci-out\<name>.log and the end of it printed when it fails. Sets
# $script:RowVerdict (PASS or FAIL), $script:RowLine (its ROW line, printed by Invoke-Rows) and $script:RowOwn ($false when
# an earlier row's need stopped it).
function Invoke-Row([string]$name) {
    $started = Get-Date
    $script:Blocked = ''
    $script:RowOwn = $true
    $log = Join-Path $Out "$name.log"
    $ok = $true
    $limit = [int](Ceiling $name)
    $mark = Join-Path $Setup "timed-out-$name"
    # This row's own token: a mark left by anything else, or by an earlier row of the same name, is not this row's.
    $token = [guid]::NewGuid().ToString('N')
    Remove-Item -LiteralPath $mark -Force -ErrorAction SilentlyContinue
    $before = Get-Needs
    $watch = Start-Watchdog $limit $mark $token
    try {
        & "Row-$name" *>&1 | ForEach-Object { "$_" } | Out-File -FilePath $log -Encoding utf8 -Append
    } catch {
        $ok = $false
        Add-Content -Path $log -Value "THREW: $($_.Exception.Message)"
    } finally {
        # The watchdog and its tree; not what it already ended.
        if (-not $watch.HasExited) { taskkill /PID $watch.Id /T /F *> $null }
    }
    $leftover = ''
    if (-not $script:App -and $name -ne 'unit') {
        $left = @(Find-GenieLeftovers)
        if ($left.Count -gt 0) {
            $leftover = (@($left | ForEach-Object { "$($_.Name) $($_.Id)" })) -join ', '
            Add-Content -Path $log -Value "LEFT RUNNING after the row: $leftover"
            # WHAT each leftover was (Tynn #1011, the 4ac1f9c2 gate's packaged-launcher): its parent and its command line, read
            # before it is stopped, so a leftover names its cause instead of only its pid.
            foreach ($p in $left) {
                $ci = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.Id)" -ErrorAction SilentlyContinue
                if ($ci) { Add-Content -Path $log -Value "LEFT RUNNING $($p.Id): parent $($ci.ParentProcessId), $($ci.CommandLine)" }
            }
            Stop-GenieLeftovers $left
            $ok = $false
        }
    }
    # Every row, one of the shared app and the unit row too: such a question is nobody's to leave.
    $asking = ''
    $asked = @(Find-FileQuestions)
    if ($asked.Count -gt 0) {
        $asking = (@($asked | ForEach-Object { "$($_.Name) $($_.ProcessId)" })) -join ', '
        foreach ($p in $asked) { Add-Content -Path $log -Value "A FILE WAS HANDED TO WINDOWS: $($p.Name) $($p.ProcessId): $($p.CommandLine)" }
        Save-Screen (Join-Path $Out "$name-file-question.png")
        Stop-FileQuestions $asked
        $ok = $false
    }
    # A ROW THAT ENDS BEFORE ITS CEILING CANNOT READ AS TIMED OUT: the mark must exist as a file, hold this row's token,
    # and the ceiling's time must have passed. A scalar test each, never Test-Path of a list (an array of results reads
    # as true however they came out).
    $elapsed = ((Get-Date) - $started).TotalSeconds
    $timedOut = (Test-Path -LiteralPath $mark -PathType Leaf) -and ((Get-Content -LiteralPath $mark -Raw).Trim() -eq $token) -and ($elapsed -ge $limit - 5)
    if ($timedOut) { $ok = $false }
    $secs = [int]$elapsed
    # HOW MANY CHECKS THE ROW MADE (scripts/ci/counted-row.mjs): its own line, and on the ROW line for the gate's summary.
    $counted = @(Select-String -LiteralPath $log -Pattern '^CHECKS \S+ (\d+) ran' -ErrorAction SilentlyContinue)
    if ($counted.Count -gt 0) { Write-Output $counted[-1].Line }
    if ($ok) { $script:RowVerdict = 'PASS'; $script:RowLine = "ROW $name PASS $secs$(if ($counted.Count -gt 0) { " ($($counted[-1].Matches[0].Groups[1].Value) checks)" })"; return }
    $script:RowVerdict = 'FAIL'
    if ($timedOut) {
        Write-Output "--- the end of ci-out\$name.log"
        Get-Content $log -Tail 40
        $script:RowLine = "ROW $name FAIL $secs (timed out after $limit s)"
    } elseif ($script:Blocked) {
        # Its own when one of its needs failed in it; an earlier row's when it only read that failure.
        $now = Get-Needs
        $script:RowOwn = @($script:NeedStates | Where-Object { $now[$_] -ne $before[$_] -and $now[$_] -ne 'ok' }).Count -gt 0
        $script:RowLine = "ROW $name FAIL $secs (not run: $($script:Blocked))"
    } else {
        Write-Output "--- the end of ci-out\$name.log"
        Get-Content $log -Tail 60
        # What the row's own app wrote, under smoke-out, during this row: the cause of a window that never came is there.
        Get-ChildItem (Join-Path $Repo 'smoke-out') -File -Filter '*.log' -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -ge $started } | ForEach-Object {
            Write-Output "--- the end of smoke-out\$($_.Name)"
            Get-Content $_.FullName -Tail 40
        }
        $script:RowLine = if ($leftover) { "ROW $name FAIL $secs (left Genie running: $leftover)" } elseif ($asking) { "ROW $name FAIL $secs (handed a file to Windows, which asks or runs it: $asking)" } else { "ROW $name FAIL $secs" }
    }
}

function Invoke-Rows {
    $stood = @(Find-FileQuestions)
    if ($stood.Count -gt 0) {
        Write-Output "--- before any row a file had been handed to Windows: $((@($stood | ForEach-Object { "$($_.Name) $($_.ProcessId)" })) -join ', ')"
        Stop-FileQuestions $stood
    }
    foreach ($name in $selected) {
        Write-Output "=== $name"
        $rowFrom = Now-Ms
        $before = Get-Needs
        Remove-Item -LiteralPath (Join-Path $Out "$name.log") -Force -ErrorAction SilentlyContinue
        Invoke-Row $name
        if ($script:RowVerdict -eq 'FAIL' -and $script:RowOwn) {
            $stall = @(node scripts/ci/stall.mjs $MachineSamples $rowFrom (Now-Ms))
            $stalled = ($LASTEXITCODE -eq 0)
            $stall | ForEach-Object { Write-Output $_ }
            if ($stalled) {
                $secs = ($script:RowLine -split ' ')[3]
                Write-Output "INFRA $name FAIL ${secs}: the machine stalled during the row ($($stall[0])); running it once more on this machine"
                Add-Content -Path (Join-Path $Out "$name.log") -Value "`r`n=== INFRA: the machine stalled during the run above; the rerun follows"
                Reset-NeedsFailedHere $before
                Invoke-Row $name
                if ($script:RowVerdict -ne 'FAIL') {
                    Write-Output "$($script:RowLine) (INFRA: the first run failed during a machine stall; the rerun passed)"
                    $script:Infra += "$name (rerun PASS)"
                } else {
                    Write-Output "$($script:RowLine) (INFRA: the first run failed during a machine stall; the rerun failed too)"
                    $script:Infra += "$name (rerun FAIL)"
                    $script:Failed += $name
                }
                $script:RowResults[$name] = $script:RowVerdict
                continue
            }
        }
        Write-Output $script:RowLine
        $script:RowResults[$name] = $script:RowVerdict
        if ($script:RowVerdict -eq 'FAIL') { $script:Failed += $name }
    }
}

function Write-InfraSummary {
    if ($script:Infra.Count) { Write-Output "INFRA ROWS: $($script:Infra -join ' ')" } else { Write-Output 'INFRA ROWS: none' }
}
# <<< THE ROW LOOP

Invoke-Rows
if ($script:App) { Stop-App }
if ($script:MachineSampler -and -not $script:MachineSampler.HasExited) { Stop-Process -Id $script:MachineSampler.Id -Force -ErrorAction SilentlyContinue }

foreach ($n in $script:Notes) { Write-Output "NOTE $n" }
Write-InfraSummary
# Every selected row has exactly one result; a row with none is a failure of this script, and fails the run.
$missing = @($selected | Where-Object { -not $script:RowResults.Contains($_) })
foreach ($m in $missing) { $script:Failed += $m }
Write-Output "ROWS $($script:RowResults.Count) of $($selected.Count) reported: $(($script:RowResults.Keys | ForEach-Object { "$_=$($script:RowResults[$_])" }) -join ' ')$(if ($missing.Count) { "; NO RESULT: $($missing -join ' ')" })"
if ($script:Failed.Count -gt 0) {
    Write-Output "FAILED ROWS: $($script:Failed -join ' ')"
    Write-Output 'CI WINDOWS FAIL'
    exit 1
}
Write-Output 'CI WINDOWS PASS'
exit 0
