#!/usr/bin/env bash
#
# GENIE'S LINUX CI, ON OUR OWN MACHINE (Tynn issue #692; the owner, 2026-11-11: "ALL CI IS LOCAL OR IN AZURE").
#
#   bash scripts/ci/linux.sh                      every row, in ci.yml's order
#   bash scripts/ci/linux.sh --only unit,smoke    only these rows (what they need is prepared first)
#   bash scripts/ci/linux.sh --from local-door    this row and every row after it
#   bash scripts/ci/linux.sh --list               the row names, in order
#
# Run it on an Omarchy machine from a clean checkout, inside its Hyprland session (WAYLAND_DISPLAY set): the envelope's
# `scripts/omarchy-run.sh <repo-dir> 'bash scripts/ci/linux.sh'` does exactly that on the omarchy-test VM. NEVER on a
# person's desktop: the rows open real windows, start real hosts and write to ~/.genie.
#
# Each row is a step of a Linux job of the removed .github/workflows/ci.yml, run with the same command and time limit, and
# it passes or fails on the same thing. One line per row, `ROW <name> PASS|FAIL <seconds>`, then `CI LINUX PASS|FAIL`;
# the exit status is non-zero when any row failed. A row's whole output is in ci-out/<name>.log, and the end of it is
# printed when the row fails. A failed row does not stop the run: every later row still reports. A TRACKED RED row
# (TRACKED_RED below, Tynn #967) that is red only for its listed reasons reads `ROW <name> TRACKED <seconds> (known red:
# ...)` and is not a failure; `TRACKED ROWS: ...` names them at the end.
#
# WHERE IT DIFFERS FROM ci.yml, and why:
#   - The window opens on the Hyprland session, not on Xvfb: that is what the owner's machines run. CI_DISPLAY=xvfb puts
#     every window on a 1440x900 virtual X screen instead, as ci.yml did, to tell a row that fails on Hyprland's window
#     size from one that fails on the product.
#   - scripts/smoke-fonts.conf is not installed: it exists for a bare image whose `system-ui` resolves to a monospace
#     face. An Omarchy desktop has its own fonts, and they are what a person sees.
#   - Nothing is installed with apt. A command a row needs and the machine lacks is installed with pacman, that package
#     only (never -Syu: Omarchy refuses a direct system upgrade).
#   - flows and zip64 run only when the change touches them (the owner: Flows acceptance "only when we make changes to
#     flows"), read from ci-changed.txt: the changed paths, one per line, as `git diff --name-only <base>...HEAD` prints
#     them, written by the caller (the shipped tree has no .git). With no ci-changed.txt both run: the safe default.

set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
OUT="$PWD/ci-out"
# What the setup writes goes under ci-out/setup, never beside the rows' own logs (windows.ps1's build row failed on that).
SETUP="$OUT/setup"

# The rows, in ci.yml's order: `typecheck + unit`, then `a real window`, then the acceptance jobs.
ROWS=(
    deps electron-binary
    typecheck unit build bundles sounds
    seed no-pty smoke layout local-door-break local-door host-late-ready files-watch chat-drafts gapp-open artboard ui-lag plan-popover dashboard-table dashboard-still pinned deck-card toolchain-remove toolchain-cli-found toolchain-offers dashboard-notices connect-roles tynn-approvals compliance-write council-notices compliance-journey approval-cards councils-page compliance-page deployment-tab host-update-offer chat-long-lines chat-end chat-mail tynn-board tynn-slice-page chat-activity ftq-survives-restart
    trust-step accounts-popover claude-accounts codex-accounts signed-out-says-so account-cards-stay usage-on-switch limit-hold account-switch-truth title-bar-calm panel-notices sound-picker sound-cues esc-unsend question-maximize question-visuals question-window-fills file-at-line kept-files repo-files-foot app-mcp lived-in-pages calm-bar question-note-images question-draft-kept site-panel site-panel-locked browser-process site-open-in-your-browser spawn-host safe-mode hang renderer-crash rebuilt-machine cli-drain move-workspace move-cut
    finished-call agent-narrow narrow-window narrow-words notices-narrow notices-letters approval-buttons approval-request dashboard-badge own-errors claude-tools council-change take-over-tynn computer-load agent-key-renew agent-sync tynn-tab tynn-too-old helpers
    flows zip64 host-plain-node mailpit genie-mail mail-html launcher-unit
    package package-fuse
    package-tracks packed-tree-client packed-tree-browser packed-tree-host track-manifest launcher-install client-no-host quit-keeps-host stop-remembers
    links
    installer-over
    installer-over-faults
    logon
    full-control shared-listed link-end-date who-has-access who-gets-in add-again contacts only-look title-bar-menus remote-buttons-still guest-sites guest-mail browser-workstation browser-windows remote-long-chat message-stays after-stop terminal-waits alerts-once inbox-answers account-key
    actions-show actions-everywhere feature-actions long-install machine-pages tynn-elsewhere dashboard-buttons workspace-buttons add-workspace inbox-buttons git-address inbox-narrow browser-buttons site-inside files-buttons agent-key-renew-guest agent-keys-again alerts-awake mail-closed machine-lock lock-this-machine cloud-never-locks phone-pages phone-start phone-pinned phone-why
    toolchain
    full-disk-start
    client-only-update
    host-update
    host-update-rollback
    host-update-slow-tools
    host-update-rollback-hung
    host-update-launcher-ends
    host-update-fails
    launcher-self-update
    migrate-single-install
    version-skew
)

# ROWS ASKED FOR BY NAME ONLY (--only; as windows.ps1's $OptInRows): in the gate they would be as green as php.net and getcomposer.org are reachable.
OPT_IN_ROWS=(toolchain-patch composer-page)

# TRACKED RED ROWS (Tynn #967). An acceptance row that lands RED ahead of the stories that fix it, with the reasons it
# may be red for, each with its story. The row prints `TRACK <check> PASS|RED|BLOCKED|FAIL <reason> <what a person
# sees>` per check, and the loop's tracked_verdict reads those lines. The row reports `ROW <name> TRACKED` (not failed)
# only when every RED reason is listed here and every listed reason is still RED or BLOCKED. Anything else is a FAIL: a
# RED reason not listed, a FAIL check, no TRACK line, a timeout, a row that could not run, and (STRICT) a listed reason
# that no check is red or blocked for any more. The PR that turns a reason green deletes it here; the last one deletes
# the row's entry.
# Empty (Tynn #968, #970, #973): the toolchain row's pacman, docker and elevation are green, so it is an ordinary row.
declare -A TRACKED_RED=()
# ENVIRONMENT BLOCKERS (Tynn #968): what a tracked row's check may be BLOCKED by that is outside Genie (the Arch Linux
# Archive the toolchain row holds git back from). A check blocked by one keeps the row TRACKED and is named in its note;
# it is never required to stay red (STRICT applies to TRACKED_RED only). RED or FAIL for one is judged as any other.
# `control`: the harness could not set up its OWN control (the held-back git install, tried twice, pacman's words in the
# row's log and in the check). Only that step gives it; every check that measures Genie is judged as before.
TRACKED_ENV=" archive control "
# ROWS THAT CHANGE THE MACHINE, run once even when they fail during a machine stall (Tynn #967): toolchain removes git
# and docker and moves sudo, so its INFRA rerun met a machine it had already changed and measured nothing.
ONE_SHOT_ROWS=" toolchain "

only=''
from=''
while [ $# -gt 0 ]; do
    case "$1" in
        --only) only="${2:?--only <row,row>}"; shift 2 ;;
        --from) from="${2:?--from <row>}"; shift 2 ;;
        --list) printf '%s\n' "${ROWS[@]}"; exit 0 ;;
        *) echo "usage: linux.sh [--only <row,row>] [--from <row>] [--list]" >&2; exit 64 ;;
    esac
done

known() { local r; for r in "${ROWS[@]}" "${OPT_IN_ROWS[@]}"; do [ "$r" = "$1" ] && return 0; done; return 1; }
selected=()
if [ -n "$only" ]; then
    IFS=',' read -r -a asked <<<"$only"
    for r in "${asked[@]}"; do known "$r" || { echo "no such row: $r (see --list)" >&2; exit 64; }; done
    # In ci.yml's order, whatever order they were asked in.
    for r in "${ROWS[@]}" "${OPT_IN_ROWS[@]}"; do for a in "${asked[@]}"; do [ "$r" = "$a" ] && selected+=("$r"); done; done
elif [ -n "$from" ]; then
    known "$from" || { echo "no such row: $from (see --list)" >&2; exit 64; }
    seen=0
    for r in "${ROWS[@]}"; do [ "$r" = "$from" ] && seen=1; [ "$seen" = 1 ] && selected+=("$r"); done
else
    selected=("${ROWS[@]}")
fi
# THE SETUP A SHORT RUN STANDS ON, RUN FIRST AND SAID (as windows.ps1; the targeted Azure run failed three rows on a
# missing Electron binary that the skipped rows used to fetch): deps and electron-binary first, and build when a chosen
# row needs the built app, each with its own ROW line.
if [ -n "$only$from" ]; then
    setup=(deps electron-binary)
    for r in "${selected[@]}"; do
        case " deps electron-binary typecheck unit flows zip64 host-plain-node mailpit launcher-unit " in *" $r "*) ;; *) setup+=(build); break ;; esac
    done
    rest=()
    for r in "${selected[@]}"; do case " ${setup[*]} " in *" $r "*) ;; *) rest+=("$r") ;; esac; done
    selected=("${setup[@]}" "${rest[@]}")
fi

failed=()
tracked=()
tracked_note=''
notes=()

# --- what a row needs, prepared once, and only when a selected row needs it -------------------------------------------
#
# A need that failed says why ONCE, in `blocked`, and every row that needed it carries those words on its ROW line:
# `ROW layout FAIL 0 (not run: ...)`. A row that could not run is not a row that ran and failed.
blocked=''
blocked_here=''
block() { blocked="$1"; blocked_here=1; echo "--- $1"; return 1; }

# A command the rows shell out to, and the Arch package that has it. Installed only when the command is missing.
need_cmd() {
    local cmd="$1" pkg="$2"
    command -v "$cmd" >/dev/null 2>&1 && return 0
    echo "--- $cmd is missing: installing $pkg with pacman"
    sudo pacman -S --needed --noconfirm "$pkg" >"$SETUP/pacman-$pkg.log" 2>&1 && return 0
    tail -20 "$SETUP/pacman-$pkg.log"
    block "$cmd is missing and pacman could not install $pkg"
}

installed=''
installed_why=''
need_install() {
    if [ -n "$installed" ]; then [ "$installed" = ok ] && return 0; blocked="$installed_why"; return 1; fi
    installed=failed
    installed_why='npm ci failed'
    echo "--- node $(node --version 2>&1), npm $(npm --version 2>&1), $(grep -m1 PRETTY_NAME /etc/os-release 2>/dev/null)"
    need_cmd git git || { installed_why="$blocked"; return 1; }
    # `npm ci`, with scripts: Electron's binary is the point of the window rows.
    echo "--- npm ci"
    npm ci --no-audit --no-fund >"$SETUP/npm-ci.log" 2>&1 || { tail -40 "$SETUP/npm-ci.log"; block "$installed_why"; return 1; }
    installed=ok
}

# ELECTRON'S BINARY. Electron 44 has no install script: `require('electron')` fetches the binary the first time something
# asks for its path, and row scripts that start node_modules/electron/dist/electron by its path never ask. Fetched here
# with the package's own install.js (checksum-checked), and its absence said by name.
ELECTRON_BIN="$PWD/node_modules/electron/dist/electron"
electron_ok=''
electron_why=''
need_electron() {
    if [ -n "$electron_ok" ]; then [ "$electron_ok" = ok ] && return 0; blocked="$electron_why"; return 1; fi
    electron_ok=failed
    need_install || { electron_why="$blocked"; return 1; }
    [ -x "$ELECTRON_BIN" ] || node node_modules/electron/install.js >"$SETUP/electron-install.log" 2>&1 || tail -5 "$SETUP/electron-install.log"
    if [ ! -x "$ELECTRON_BIN" ]; then
        electron_why="$ELECTRON_BIN missing (node_modules/electron/install.js did not fetch it: see ci-out/setup/electron-install.log)"
        block "$electron_why"; return 1
    fi
    echo "--- Electron: $ELECTRON_BIN ($(du -m "$ELECTRON_BIN" | cut -f1) MB)"
    electron_ok=ok
}

built=''
built_why=''
need_build() {
    if [ -n "$built" ]; then [ "$built" = ok ] && return 0; blocked="$built_why"; return 1; fi
    built=failed
    built_why='the build failed'
    need_install || { built_why="$blocked"; return 1; }
    need_electron || { built_why="$blocked"; return 1; }
    echo "--- npm run build"
    npm run build >"$SETUP/build.log" 2>&1 || { tail -40 "$SETUP/build.log"; block "$built_why"; return 1; }
    built=ok
}

# A window, where this run puts windows: the Hyprland session, or a virtual X screen when asked.
on_display() {
    if [ "${CI_DISPLAY:-hyprland}" = xvfb ]; then
        xvfb-run --auto-servernum --server-args='-screen 0 1440x900x24' "$@"
    else
        "$@"
    fi
}

# THE SESSION'S OWN DISPLAY VARIABLES. Genie passes Electron no platform flag: Electron opens a Wayland window when the
# session says it is one (XDG_SESSION_TYPE=wayland), and an X11 one otherwise. A person's Hyprland session says so; a
# shell that came in over ssh says `tty`, and Electron then looks for an X server (omarchy-test, 2026-11-11: "Missing X
# server or $DISPLAY", with WAYLAND_DISPLAY set). So a shell that is not in the session takes these from the session
# itself, where uwsm put them for every app it starts: the user manager's environment. Only what picks and finds the
# display; not the session bus, so the app's keyring is what each row gives it, as before.
SESSION_VARS=(XDG_SESSION_TYPE XDG_CURRENT_DESKTOP XDG_SESSION_DESKTOP WAYLAND_DISPLAY DISPLAY HYPRLAND_INSTANCE_SIGNATURE)
take_session_display() {
    [ "${XDG_SESSION_TYPE:-}" = wayland ] && [ -n "${WAYLAND_DISPLAY:-}" ] && return 0
    local env line name
    env="$(systemctl --user show-environment 2>&1)" || { echo "--- the session's environment could not be read: $env"; return 0; }
    for name in "${SESSION_VARS[@]}"; do
        line="$(grep -m1 "^$name=" <<<"$env" || true)"
        [ -n "$line" ] || continue
        if [ "${!name:-}" != "${line#*=}" ]; then
            echo "--- from the session: $line (this shell had '${!name:-}')"
            export "$name=${line#*=}"
        fi
    done
}

# THIS IS A TEST MACHINE, SAID ONCE AND ONLY WHEN IT IS TRUE. The window rows open the real app, write to ~/.genie and
# end processes, so each row script refuses anywhere else. GENIE_TEST_MACHINE=1 is that statement, for every row: set
# here when the machine is one of ours by its own account (the test VMs' user is `genie`, which the row scripts already
# go by), or by the person who starts the run on another test machine. It is never assumed, and `CI=true` is not set:
# that was GitHub's word for itself.
# GENIE INSTALLS PLAYWRIGHT'S BROWSERS BY ITSELF at launch (Tynn #846): a few hundred MB from Playwright's CDN, on every
# test VM, under rows that measure time and count processes. The rows test Genie, not that download: off for every row.
export GENIE_PLAYWRIGHT_AUTO_INSTALL=0

declare_test_machine() {
    if [ "${GENIE_TEST_MACHINE:-}" = 1 ]; then echo "--- a test machine: GENIE_TEST_MACHINE=1 was given"; return 0; fi
    if [ "$(id -un)" = genie ]; then export GENIE_TEST_MACHINE=1; echo "--- a test machine: its user is genie"; return 0; fi
    return 1
}

# HOW THIS MACHINE DRAWS, SAID ONCE. ui-lag and artboard have absolute time bounds set on a machine that keeps up at
# idle. A virtual machine with no GPU does not: omarchy-test's idle pass alone sits at those bounds. There the two rows
# still run and print every number, and judge their ABSOLUTE bounds against the same run's idle pass (the coordinator's
# ruling, 2026-11-11); their within-run ratios and byte budgets are judged as everywhere. GENIE_CI_RENDERING=software
# is that statement: set here when the machine is a VM with no 3D render node, or given by whoever starts the run.
# A machine with a GPU gets the absolute budgets.
declare_rendering() {
    if [ -n "${GENIE_CI_RENDERING:-}" ]; then echo "--- rendering: $GENIE_CI_RENDERING (given)"; return 0; fi
    local virt nodes
    virt="$(systemd-detect-virt --vm 2>/dev/null || true)"
    nodes="$(ls /dev/dri/renderD* 2>/dev/null | tr '\n' ' ')"
    if [ -n "$virt" ] && [ "$virt" != none ] && [ -z "$nodes" ]; then
        export GENIE_CI_RENDERING=software
        notes+=("MEASURED ON A SOFTWARE-RENDERED MACHINE (a $virt VM with no render node): ui-lag and artboard judged their absolute time bounds against this run's idle pass, not the absolute budgets; their idle figures are in ci-out/ui-lag.log and ci-out/artboard.log")
    else
        export GENIE_CI_RENDERING=hardware
    fi
    echo "--- rendering: $GENIE_CI_RENDERING (virtualisation: ${virt:-none}; render nodes: ${nodes:-none})"
}

display_ready=''
display_why=''
need_display() {
    if [ -n "$display_ready" ]; then [ "$display_ready" = ok ] && return 0; blocked="$display_why"; return 1; fi
    display_ready=failed
    if ! declare_test_machine; then
        display_why="not a test machine (user $(id -un)): the window rows run only on one; GENIE_TEST_MACHINE=1 says this machine is"
        block "$display_why"; return 1
    fi
    need_cmd pgrep procps-ng && need_cmd ss iproute2 && need_cmd curl curl || { display_why="$blocked"; return 1; }
    if [ "${CI_DISPLAY:-hyprland}" = xvfb ]; then
        need_cmd xvfb-run xorg-server-xvfb && need_cmd xauth xorg-xauth || { display_why="$blocked"; return 1; }
        echo "--- windows open on Xvfb, 1440x900 (CI_DISPLAY=xvfb)"
    else
        take_session_display
        if [ -z "${WAYLAND_DISPLAY:-}" ] || [ ! -S "${XDG_RUNTIME_DIR:-/nonexistent}/$WAYLAND_DISPLAY" ]; then
            display_why="no Hyprland session: WAYLAND_DISPLAY='${WAYLAND_DISPLAY:-}', XDG_RUNTIME_DIR='${XDG_RUNTIME_DIR:-}'"
            block "$display_why"; return 1
        fi
        if [ "${XDG_SESSION_TYPE:-}" != wayland ]; then
            display_why="the session does not say it is Wayland (XDG_SESSION_TYPE='${XDG_SESSION_TYPE:-}'), so Electron would look for an X server"
            block "$display_why"; return 1
        fi
        echo "--- windows open on the Hyprland session: XDG_SESSION_TYPE=$XDG_SESSION_TYPE WAYLAND_DISPLAY=$WAYLAND_DISPLAY DISPLAY=${DISPLAY:-} XDG_CURRENT_DESKTOP=${XDG_CURRENT_DESKTOP:-}"
    fi
    declare_rendering
    display_ready=ok
}

keyring_ready=''
keyring_why=''
need_keyring() {
    if [ -n "$keyring_ready" ]; then [ "$keyring_ready" = ok ] && return 0; blocked="$keyring_why"; return 1; fi
    keyring_ready=failed
    need_cmd gnome-keyring-daemon gnome-keyring && need_cmd dbus-run-session dbus || { keyring_why="$blocked"; return 1; }
    keyring_ready=ok
}

# THE APP, OPENED ONCE, as ci.yml's "open the app and drive it" does: the rows from `no-pty` to `ui-lag` drive this one
# window over the Chrome DevTools Protocol on port 9222. It stays open until the run ends. The `seed` row is this: the
# seed written and the app answering on its debugger port. An app that ended, or never answered, is said here once, with
# its own last words, and the rows that drive it are not run.
#
# A HOME OF ITS OWN, AND NOTHING LEFT FROM BEFORE (Tynn #692; the coordinator's loop of `--only smoke`, 8 runs in one
# omarchy-test session: run 1 passed, runs 2-8 failed, starting with 14 electron processes and a genie-host still alive
# from the run before. This script's cleanup ended only `npx`, not the app under it nor the genie-host it starts, which
# outlives its window by design; and the app used the machine's own ~/.genie, so the next run opened on the last run's
# state, or found the old app still holding Genie's single-instance lock and debugger port). Now:
#   - the app gets a new home for every run (HOME and XDG_CONFIG_HOME, so ~/.genie and Electron's own profile), and the
#     seed is written there, every run;
#   - before it starts, and before every row that starts an app of its own, anything Genie's that an earlier run or row
#     left alive is ended, and checked gone; what was found is said, by pid and command;
#   - at the end the app, every process under it, and its genie-host (by the pid its host.json names) are ended and
#     checked gone.
APP_PID=''
SAMPLER_PID=''
APP_HOME=''
APP_PROGRAMS=''
app=''
app_why=''

# Every pid under these pids, them included.
tree_of() {
    ps -e -o pid=,ppid= | awk -v roots="$*" 'BEGIN { n = split(roots, r, " "); for (i = 1; i <= n; i++) keep[r[i]] = 1 }
        { parent[$1] = $2; pids[NR] = $1 }
        END { changed = 1; while (changed) { changed = 0; for (i in pids) { p = pids[i]; if (!(p in keep) && (parent[p] in keep)) { keep[p] = 1; changed = 1 } } }
              for (p in keep) print p }'
}
# The shared app's own processes: the app's tree, and its genie-host's (it is started detached, outside the app's tree).
app_tree() {
    local roots="" hostpid=""
    [ -n "$APP_PID" ] && roots="$APP_PID"
    if [ -n "$APP_HOME" ] && [ -f "$APP_HOME/.genie/runtime/host.json" ]; then
        hostpid="$(node -e 'try { const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (Number.isInteger(j.pid)) console.log(j.pid) } catch {}' "$APP_HOME/.genie/runtime/host.json")"
        [ -n "$hostpid" ] && roots="$roots $hostpid"
    fi
    [ -n "$roots" ] && tree_of $roots
}
# Genie's processes alive now: Electron from this checkout, a genie-host from any home's copy, the host bundle on Node.
genie_processes() {
    pgrep -f -- "$PWD/node_modules/electron/|/\.genie/host/|dist/main/host\.js|genie-host" 2>/dev/null | grep -vx "$$" || true
}
# End what an earlier run or row left, except the shared app while it is needed; say what it was; check it is gone.
reap_leftovers() {
    local why="$1" keep pids p
    keep=" $(app_tree | tr '\n' ' ') "
    pids=""
    for p in $(genie_processes); do case "$keep" in *" $p "*) ;; *) pids="$pids $p" ;; esac; done
    [ -n "$pids" ] || return 0
    echo "REAPED before $why: $(echo $pids | wc -w) process(es) an earlier run or row left alive:"
    for p in $pids; do echo "  $p $(tr '\0' ' ' < /proc/$p/cmdline 2>/dev/null | cut -c1-200)"; done
    notes+=("before $why, $(echo $pids | wc -w) Genie process(es) left alive by an earlier run or row were ended (see REAPED in ci-out/$why.log)")
    kill $pids 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        local alive=""
        for p in $pids; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done
        [ -z "$alive" ] && return 0
        sleep 1
    done
    kill -9 $pids 2>/dev/null || true
    sleep 1
    local left=""
    for p in $pids; do kill -0 "$p" 2>/dev/null && left="$left $p"; done
    [ -z "$left" ] || { block "Genie processes from before would not end:$left"; return 1; }
}

# A PATH without one program: a folder that holds it is replaced by a copy of links to everything else in it.
path_without() {
    local dir file links kept='' dirs
    IFS=: read -ra dirs <<<"$2"
    for dir in "${dirs[@]}"; do
        if [ -e "$dir/$1" ] || [ -L "$dir/$1" ]; then
            links="$(mktemp -d /tmp/genie-ci-path-XXXXXX)"
            for file in "$dir"/*; do [ "${file##*/}" = "$1" ] || ln -s "$file" "$links/"; done
            dir="$links"
        fi
        kept="$kept:$dir"
    done
    printf '%s' "${kept#:}"
}

need_app() {
    if [ -n "$app" ]; then [ "$app" = ok ] && return 0; blocked="$app_why"; return 1; fi
    app=failed
    need_build && need_display || { app_why="$blocked"; return 1; }
    reap_leftovers "the app" || { app_why="$blocked"; return 1; }
    if curl -fsS -m 2 http://127.0.0.1:9222/json/version >/dev/null 2>&1; then
        app_why='something already answers on the debugger port 9222 (an app this run did not start)'
        block "$app_why"; return 1
    fi
    # NODE, RESOLVED UNDER THE REAL HOME FIRST (the gate on candidate 10347329: with HOME moved, mise's shims refused,
    # "Config files ... are not trusted", because mise keeps its trust record under the real home). The real binary's
    # directory goes first on the app's PATH, so the seed, the stub codex's `#!/usr/bin/env node` and anything the app
    # starts find node without a shim; Electron is started by its own path, not through npx. Nothing is trusted anew.
    local node_bin
    node_bin="$( (command -v mise >/dev/null 2>&1 && mise which node 2>/dev/null) || readlink -f "$(command -v node)")"
    if [ ! -x "$node_bin" ]; then app_why="node could not be resolved to its own binary (got '$node_bin')"; block "$app_why"; return 1; fi
    # The person's own programs, empty: the smoke puts one there while the app runs (its check 40).
    # And no Claude Code: some of these machines carry one, and what Take over then does is another check.
    APP_PROGRAMS="$(mktemp -d /tmp/genie-ci-programs-XXXXXX)"
    local app_path
    app_path="$APP_PROGRAMS:$(path_without claude "$(dirname "$node_bin"):$PATH")"
    if PATH="$app_path" type -P claude >/dev/null; then app_why="claude is still on the app's PATH: $(PATH="$app_path" type -P claude)"; block "$app_why"; return 1; fi
    APP_HOME="$(mktemp -d /tmp/genie-ci-app-XXXXXX)"
    echo "--- the app's own home: $APP_HOME; node: $node_bin ($("$node_bin" --version))"
    HOME="$APP_HOME" XDG_CONFIG_HOME="$APP_HOME/.config" PATH="$app_path" "$node_bin" scripts/smoke-seed.mjs >"$SETUP/seed.out" 2>&1 || { tail -20 "$SETUP/seed.out"; app_why="the seed could not be written: $(tail -1 "$SETUP/seed.out" | cut -c1-160)"; block "$app_why"; return 1; }
    chmod +x scripts/stub-codex.mjs
    # Ordinary provider configuration, exactly as ci.yml sets it for this launch: codex is the stub, so a REAL parked
    # approval reaches the screen on a machine with no codex.
    HOME="$APP_HOME" XDG_CONFIG_HOME="$APP_HOME/.config" PATH="$app_path" GENIE2_CODEX_BINARY="$PWD/scripts/stub-codex.mjs" GENIE_PAGE_PROBE=1 \
        on_display "$ELECTRON_BIN" . --no-sandbox --remote-debugging-port=9222 >"$OUT/electron.log" 2>&1 &
    APP_PID=$!
    echo "--- the app is starting (pid $APP_PID); its output is in ci-out/electron.log"
    local waited=0
    until curl -fsS -m 2 http://127.0.0.1:9222/json/version >/dev/null 2>&1; do
        if ! kill -0 "$APP_PID" 2>/dev/null; then
            app_why="the app ended before it opened a window: $(grep -v '^$' "$OUT/electron.log" | tail -1 | cut -c1-200)"
            block "$app_why"; return 1
        fi
        if [ "$waited" -ge 90 ]; then
            app_why='the app did not answer on its debugger port (9222) within 90 s'
            block "$app_why"; return 1
        fi
        sleep 1
        waited=$((waited + 1))
    done
    echo "--- the app answers on 9222 after ${waited} s"
    app=ok
}

# The shared app, everything under it and its genie-host, ended and checked gone: the next run starts clean.
stop_app() {
    local pids p left
    pids="$(app_tree | tr '\n' ' ')"
    [ -n "${pids// /}" ] || return 0
    kill $pids 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        left=""
        for p in $pids; do kill -0 "$p" 2>/dev/null && left="$left $p"; done
        [ -z "$left" ] && break
        sleep 1
    done
    [ -n "$left" ] && { kill -9 $left 2>/dev/null || true; sleep 1; }
    left=""
    for p in $pids; do kill -0 "$p" 2>/dev/null && left="$left $p"; done
    wait "$APP_PID" 2>/dev/null || true
    if [ -n "$left" ]; then echo "APP LEFT ALIVE after the stop:$left"; else echo "--- the app and its genie-host are gone ($(echo $pids | wc -w) process(es) ended)"; fi
}
cleanup() { stop_app; }
trap cleanup EXIT

# --- the rows: each prints nothing itself and returns ci.yml's step status --------------------------------------------

row_deps() { need_install; }
row_electron-binary() { need_electron; }
row_typecheck() { need_install && npm run typecheck; }
# The suite, and every test's time beside it (ci.yml's Windows job does the same): ci-out/slow-tests.tsv is ms, status,
# file, test, slowest first. The table is observe only; the row's result is the suite's.
#
# HOW MANY FILES AT ONCE (Tynn #692). Vitest runs one worker per core less one. On omarchy-test that starved the suite:
# a different test fell over its 5 s limit in three of four runs (5.0 s, 5.8 s; its neighbours took 4 to 567 ms), with
# 18 to 36 s tests running beside it, and the row took 340 s one run and 556 s another. A worker here is more than one
# core's work: these tests start git by the hundred, real ptys, hosts on Electron's binary and 512 MB files of their own.
# THE RULE: three eighths of the machine's cores, and never fewer than two (3 on omarchy-test's 8: measured green at 3,
# 608 s, where 4 failed in three runs of five). CI_UNIT_WORKERS=<n> overrides it for a measurement.
# No test's time limit is touched. The row prints the machine, the count it used, and the load it saw (a 1-minute load
# above the core count is a machine with more to run than cores to run it on), so the rule is checked by every run.
# DOCKER, AS GitHub'S RUNNER HAD IT: its daemon running and this user allowed to talk to it. Some unit tests read a real
# `docker events` stream (test/host-owns-docker-events.test.ts), and the Mailpit measure runs a container. Said in the
# run's output either way; started with systemctl when it is installed and not running. Nothing is installed here.
docker_state=''
say_docker() {
    [ -n "$docker_state" ] && { echo "$docker_state"; return; }
    local answer
    if ! command -v docker >/dev/null 2>&1; then docker_state='DOCKER not installed on this machine'; echo "$docker_state"; return; fi
    if ! answer="$(docker info --format '{{.ServerVersion}}' 2>&1)"; then
        echo "--- docker does not answer ($(tail -1 <<<"$answer" | cut -c1-160)); starting its service"
        sudo systemctl start docker >/dev/null 2>&1 || true
        answer="$(docker info --format '{{.ServerVersion}}' 2>&1)" || { docker_state="DOCKER does not answer for user $(id -un) (service: $(systemctl is-active docker 2>&1)): $(tail -1 <<<"$answer" | cut -c1-160)"; echo "$docker_state"; return; }
        docker_state="DOCKER server $answer, started by this run (service was not running)"
    else
        docker_state="DOCKER server $answer, already running"
    fi
    echo "$docker_state"
}

unit_workers() {
    local cores="$1"
    if [ -n "${CI_UNIT_WORKERS:-}" ]; then echo "$CI_UNIT_WORKERS"; return; fi
    local n=$((cores * 3 / 8))
    [ "$n" -lt 2 ] && n=2
    echo "$n"
}
row_unit() {
    need_install && need_electron || return 1
    local code=0 cores workers sampler
    cores="$(nproc)"
    workers="$(unit_workers "$cores")"
    echo "UNIT machine: $cores cores, $(awk '/MemTotal/ { printf "%d MB", $2 / 1024 }' /proc/meminfo); vitest's own count would be $((cores > 1 ? cores - 1 : 1)) workers; running with $workers (${CI_UNIT_WORKERS:+CI_UNIT_WORKERS, }3/8 of the cores, at least 2)"
    say_docker
    : >"$OUT/unit-load.tsv"
    ( while :; do echo "$(date +%s) $(cut -d' ' -f1-4 /proc/loadavg)" >>"$OUT/unit-load.tsv"; sleep 5; done ) &
    sampler=$!
    npm test -- "--maxWorkers=$workers" --reporter=default --reporter=json "--outputFile.json=$OUT/vitest-results.json" || code=$?
    kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null
    awk -v cores="$cores" '{ n += 1; sum += $2; if ($2 > max) max = $2; if ($2 > cores) over += 1 } END { if (n) printf "UNIT load: 1-minute load average %.1f, highest %.1f, above the %d cores in %d of %d samples (5 s apart)\n", sum / n, max, cores, over, n; else print "UNIT load: not sampled" }' "$OUT/unit-load.tsv"
    node scripts/ci/slow-tests.mjs "$OUT/vitest-results.json" "$OUT/slow-tests.tsv" || true
    # A file that could not start is in no count (Tynn #1840): named here, last, and the row fails.
    node scripts/ci/unrun-tests.mjs "$OUT/vitest-results.json" || { [ "$code" != 0 ] || code=1; }
    return "$code"
}
row_build() { need_build; }

# ci.yml's "the bundles exist, and are the right shape", command for command.
row_bundles() {
    need_build || return 1
    (
        set -euo pipefail
        test -f dist/renderer/index.html
        test -f dist/main/entry.js
        test -f dist/main/main.js
        test -f dist/main/staging-acl-worker.js
        test -f dist/main/doctor.js
        test -f dist/main/preload.cjs
        test -f dist/main/doctor-preload.cjs
        test -f dist/renderer/doctor.html
        grep -q "require(" dist/main/preload.cjs
        ! grep -qE "^import .* from" dist/main/preload.cjs
        ! grep -qE '(src|href)="/' dist/renderer/index.html
        ! grep -qE '(src|href)="/' dist/renderer/doctor.html
        css="dist/renderer/$(grep -m1 -oE 'assets/[^"]+\.css' dist/renderer/index.html)"
        test -f "$css"
        grep -q "150px_minmax" "$css"
        grep -q "280px" "$css"
        grep -q "30px" "$css"
    )
}
row_sounds() { need_build && node scripts/sound-assets-check.mjs dist/renderer src/renderer/sounds; }

row_seed() { need_app; }
row_no-pty() { need_app && GENIE2_CODEX_BINARY="$PWD/scripts/stub-codex.mjs" GENIE_PAGE_PROBE=1 timeout 300 node scripts/agents-hold-no-pty-cdp.mjs; }
row_smoke() { need_app && GENIE2_CODEX_BINARY="$PWD/scripts/stub-codex.mjs" GENIE_PAGE_PROBE=1 SMOKE_PROGRAMS="$APP_PROGRAMS" SMOKE_SHOT_DIR="$OUT" timeout 300 node scripts/smoke-cdp.mjs; }
row_layout() { need_app && GENIE2_CODEX_BINARY="$PWD/scripts/stub-codex.mjs" GENIE_PAGE_PROBE=1 timeout 300 node scripts/layout-sweep.mjs; }

# THE ADMISSION BREAK CONTROL: the door's own check, broken on purpose, must FAIL row 1 with the refusal's words.
# A control that passes, or fails some other way, is this row's failure.
row_local-door-break() {
    need_app && need_keyring || return 1
    local code=0
    # Ports of its own: local-door runs the same script on its defaults (test/ci-debug-ports-unique.test.ts).
    CDP_PORT=9405 LOCAL_DOOR_CDP_INSPECT=9406 timeout 300 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/local-door-cdp.mjs --break-admission >"$OUT/local-door-break.out" 2>&1 || code=$?
    cat "$OUT/local-door-break.out"
    [ "$code" -eq 1 ] && grep -q 'FAIL 1:' "$OUT/local-door-break.out" && grep -q 'actual refusal:.*not an admitted' "$OUT/local-door-break.out"
}
# Exit 2 is "some rows could not be measured here": ci.yml records that as INCOMPLETE and does not fail the job on it.
row_local-door() {
    need_app && need_keyring || return 1
    local code=0
    timeout 300 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/local-door-cdp.mjs || code=$?
    if [ "$code" -eq 2 ]; then
        notes+=("local-door is INCOMPLETE (exit 2): see the UNMEASURED rows in ci-out/local-door.log")
        return 0
    fi
    return "$code"
}
# A HOST READY LATE (Tynn #700): the host is started 25 s late on purpose; the window must still reach its page.
row_host-late-ready() { need_app && timeout 180 node scripts/host-late-ready-cdp.mjs; }
row_files-watch() { need_app && timeout 180 node scripts/files-watch-cdp.mjs; }
row_chat-drafts() { need_app && timeout 360 node scripts/chat-drafts-cdp.mjs; }
row_gapp-open() { need_app && timeout 300 node scripts/gapp-open-cdp.mjs; }
row_artboard() { need_app && timeout 360 node scripts/artboard-cdp.mjs --trace-main; }
row_ui-lag() { need_app && timeout 420 node scripts/ui-lag-cdp.mjs --budget; }

# These start the app themselves, on a home and ports of their own.
# The Dashboard's plan popover, capped to the screen and scrolling, on a 77-step plan from a stub agent (Tynn #1021).
row_plan-popover() { need_build && need_display && on_display timeout 420 node scripts/plan-popover-cdp.mjs; }
# The Dashboard table at 1130 px: twenty stub agents, every name whole, no empty column, no zero count, tooltips where cut (Tynn #769).
row_dashboard-table() { need_build && need_display && on_display timeout 600 node scripts/dashboard-table-cdp.mjs; }
row_dashboard-still() { need_build && need_display && on_display timeout 600 node scripts/dashboard-still-cdp.mjs; }
# What agents and the person pin (Tynn #1611): the Pinned tab, the pin on a message, a restart, full lists.
row_pinned() { need_build && need_display && on_display timeout 720 node scripts/pinned-cdp.mjs; }
row_deck-card() { need_build && need_display && on_display timeout 420 node scripts/deck-card-cdp.mjs; }
# Tynn #1240, #1238: a version removed with the mouse; the host answers while 40,000 files go.
row_toolchain-remove() { need_build && need_display && on_display timeout 1080 node scripts/toolchain-remove-cdp.mjs; }
# Tynn #1237: a new PHP patch takes the older one's place while its sites are asked ten times a second; one that does not serve goes again.
row_toolchain-patch() { need_build && need_display && npx tsx scripts/fetch-caddy.ts && on_display timeout 2400 node scripts/toolchain-patch-cdp.mjs; }
# Tynn #1396, #1283: Composer in the Toolchain, against the real getcomposer.org, on a PHP Genie's own installer makes (php.net's source).
row_composer-page() {
    need_build && need_display || return 1
    local dir php code=0
    dir="$(mktemp -d /tmp/genie-ci-php-XXXXXX)"
    php="$(timeout 1500 npx tsx scripts/ci/test-php.ts "$dir")" || { echo "no PHP to test Composer with (see test-php above)"; rm -rf "$dir"; return 1; }
    PATH="$php:$PATH" on_display timeout 960 node scripts/ci/counted-row.mjs composer-page node scripts/composer-page-cdp.mjs "$OUT/composer-page" || code=$?
    rm -rf "$dir"
    return "$code"
}
# Tynn #1239, #1241: nothing older than the version in use is offered, and Update only with a newer version.
row_toolchain-cli-found() { need_build && need_display && on_display timeout 900 node scripts/toolchain-cli-found-cdp.mjs; }
# Then with --still: nothing on the page moves at 1440, 1050 and 480, a check for updates included (Tynn #1530).
row_toolchain-offers() { need_build && need_display && on_display timeout 480 node scripts/toolchain-offers-cdp.mjs && on_display timeout 900 node scripts/toolchain-offers-cdp.mjs --still; }
# Tynn issue #770: the Genie row above the table, open; a notice leaves at its window's reset; Dismiss clears it.
# Its Reach ACTION toast needs Genie's front door, so the pinned Caddy is fetched first (build/runtime/); the script puts it
# beside Electron and makes :443 bindable, and takes it out again (Tynn #1068).
row_dashboard-notices() { need_build && need_display && npx tsx scripts/fetch-caddy.ts && on_display timeout 540 node scripts/dashboard-notices-cdp.mjs; }
# Tynn #893: only host, client and launcher. The connect menu and Settings → Remote access, signed in to a fake Tynn that
# still sends Pilot/Drone: no role badge, no role change, no role word; screenshots of both. The keyring holds the sign-in.
row_connect-roles() { need_build && need_display && need_keyring && on_display timeout 480 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/connect-roles-cdp.mjs; }
# Tynn #1184: an agent's request for a new agent is approved and declined in Genie, with a fake Tynn; screenshots.
row_tynn-approvals() { need_build && need_display && need_keyring && on_display timeout 660 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/tynn-approvals-cdp.mjs; }
# Tynn #511: compliance files git would commit wait on the Deck for a person, with a fake GitHub saying what is public; screenshots.
row_compliance-write() { need_build && need_display && need_keyring && on_display timeout 480 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/compliance-write-cdp.mjs; }
# Tynn #1255: how much of the page the approval cards take, and that one is gone with its press, with 11 to tell and 20 MB of mail.
row_approval-cards() { need_build && need_display && need_keyring && COUNCIL_NOTICES_CDP_PORT=9485 on_display timeout 480 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/council-notices-cdp.mjs --cards; }
row_council-notices() { need_build && need_display && need_keyring && on_display timeout 480 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/council-notices-cdp.mjs; }
# Tynn #521: a person runs all four Compliance Flows, an agent starts one over MCP, and the warning holds a public repo's
# report until the person answers; a stand-in provider; screenshots.
row_compliance-journey() { need_build && need_display && need_keyring && on_display timeout 480 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/compliance-journey-cdp.mjs; }
# Tynn #1200, #1290: a workspace's Compliance tab opened, one question answered, its count beside the host's; screenshots.
row_compliance-page() { need_build && need_display && need_keyring && on_display timeout 540 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/compliance-page-cdp.mjs; }
# Tynn #883: a workspace's Deployment tab, its rules and the ways in; it fails when any part of the window failed to draw; screenshots.
row_deployment-tab() { need_build && need_display && need_keyring && on_display timeout 480 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/deployment-tab-cdp.mjs; }
# The Councils page (Tynn #867): a person makes a council, its agents vote, the person decides, on the desktop and a phone.
row_councils-page() { need_build && need_display && need_keyring && on_display timeout 1020 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/councils-page-cdp.mjs || return 1; on_display timeout 420 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/councils-page-cdp.mjs --weights; }
# Tynn #1108: a window on an older host offers its owner Update host, says its progress and the result; a guest, nothing.
row_host-update-offer() { need_build && need_display && need_keyring && on_display timeout 480 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/host-update-offer-cdp.mjs; }
# Tynn issue #784: a long message (a person's and an agent's) is never drawn outside the chat pane; code scrolls inside.
row_chat-long-lines() { need_build && need_display && on_display timeout 420 node scripts/chat-long-lines-cdp.mjs; }
row_chat-end() { need_build && need_display && on_display timeout 420 node scripts/chat-end-cdp.mjs; }
# The board of the Tynn tab in a full workspace: each column scrolls by itself, and a repository and a release are chosen (Tynn #1810, #1815).
row_tynn-board() { app_check_signed_in 780 tynn-board scripts/tynn-board-cdp.mjs "$OUT/tynn-board"; }
# A Slice's page, opened from every page of the Tynn tab, and the way back (Tynn #1828).
row_tynn-slice-page() { app_check_signed_in 660 tynn-slice-page scripts/tynn-slice-page-cdp.mjs "$OUT/tynn-slice-page"; }
row_chat-mail() { need_build && need_display && on_display timeout 480 node scripts/chat-mail-cdp.mjs; }
row_chat-activity() { need_build && need_display && on_display timeout 840 node scripts/chat-activity-cdp.mjs; }
# An open ForceTheQuestion window survives its agent's restart, and says its agent's removal (Tynn #1085); screenshots.
row_ftq-survives-restart() { need_build && need_display && on_display timeout 420 node scripts/ftq-survives-restart-cdp.mjs; }
row_trust-step() { need_build && need_display && on_display timeout 300 node scripts/trust-step-cdp.mjs; }
row_accounts-popover() { need_build && need_display && on_display timeout 480 node scripts/accounts-popover-cdp.mjs; }
# Claude accounts of their own (Tynn #1011): live state, one-click switch, add, sign in, in the real app (a stand-in CLI).
row_claude-accounts() { need_build && need_display && on_display timeout 240 node scripts/claude-accounts-cdp.mjs; }
# Tynn #1190: more than one Codex account: add, switch there and back with an agent's conversation, Take Over, remove.
row_codex-accounts() { need_build && need_display && on_display timeout 480 node scripts/codex-accounts-cdp.mjs; }
# An account whose sign-in is no longer accepted says so on its badge and its button, Claude and Codex (Tynn #1325).
row_signed-out-says-so() { need_build && need_display && on_display timeout 840 node scripts/signed-out-says-so-cdp.mjs; }
# Nothing on the Accounts page moves when something is said of an account (Tynn #1591).
row_account-cards-stay() { need_build && need_display && on_display timeout 840 node scripts/account-cards-stay-cdp.mjs; }
row_sound-picker() { need_build && need_display && on_display timeout 240 node scripts/sound-picker-cdp.mjs; }
# EVERY SOUND HAS A SIGHT (Tynn #1057): the sidebar's rows, the Dashboard's activity and a workspace dashboard's, photographed.
row_sound-cues() { need_build && need_display && on_display timeout 420 node scripts/sound-cues-cdp.mjs; }
# The whole question window maximized and restored, screenshots of both (Tynn #1019).
row_question-maximize() { need_build && need_display && on_display timeout 240 node scripts/question-maximize-cdp.mjs; }
# A question's visuals are DRAWN: screenshot PNGs over the door's frame, an HTML mockup, option visuals (Tynn #1071);
# full screen steps through them, Previous / Next and Left / Right, stopping at the ends (Tynn #1102).
row_question-visuals() { need_build && need_display && on_display timeout 420 node scripts/question-visuals-cdp.mjs; }
# Tynn #1104: the question window's text, options, visuals and notes fill the window at small, default, large and maximized sizes.
row_question-window-fills() { need_build && need_display && on_display timeout 420 node scripts/question-window-fills-cdp.mjs; }
row_file-at-line() { need_build && need_display && on_display timeout 420 node scripts/file-at-line-cdp.mjs; }
row_kept-files() { need_build && need_display && on_display timeout 540 node scripts/kept-files-cdp.mjs; }
# The MCP servers of a workspace's apps, given to one agent and seen from its side (Tynn #1033).
row_app-mcp() { need_build && need_display && on_display timeout 760 node scripts/app-mcp-cdp.mjs "$OUT/app-mcp"; }
row_repo-files-foot() { need_build && need_display && on_display timeout 640 node scripts/repo-files-foot-cdp.mjs; }
row_lived-in-pages() { need_build && need_display && on_display timeout 1620 node scripts/ci/counted-row.mjs lived-in-pages node scripts/lived-in-pages-cdp.mjs "$OUT/lived-in-pages"; }
# An agent's page has a calm bar, and what needs the person stands in the row under it (Tynn #1664).
row_calm-bar() { need_build && need_display && need_keyring && on_display timeout 1980 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/ci/counted-row.mjs calm-bar node scripts/calm-bar-cdp.mjs "$OUT/calm-bar"; }
# Tynn #1105: an image pasted or dropped into a question's note reaches the asking agent's mail as an attachment.
row_question-note-images() { need_build && need_display && on_display timeout 420 node scripts/question-note-images-cdp.mjs; }
# Tynn #1250: an agent updates or withdraws its question while the person types in it, in its window and on the Dashboard.
row_question-draft-kept() { need_build && need_display && on_display timeout 420 node scripts/question-draft-kept-cdp.mjs; }
# Esc unsends a message still in the send buffer, files and all, in the real chat with a real key press (Tynn #1029).
row_esc-unsend() { need_build && need_display && on_display timeout 240 node scripts/esc-unsend-cdp.mjs; }
# Tynn #1084: after a switch the new account's usage is read at once; agents say which account they are really on.
row_usage-on-switch() { need_build && need_display && on_display timeout 480 node scripts/usage-on-switch-cdp.mjs; }
row_limit-hold() { need_build && need_display && on_display timeout 480 node scripts/limit-hold-cdp.mjs; }
# Tynn #1160: offers name signed-in accounts, a refusal shows with Retry, an automatic switch is said only once it happened.
row_account-switch-truth() { need_build && need_display && on_display timeout 480 node scripts/account-switch-truth-cdp.mjs; }
# Tynn #1643: what only informs of an account is not in the title bar; the Accounts panel says it, with its button.
row_title-bar-calm() { need_build && need_display && on_display timeout 600 node scripts/title-bar-calm-cdp.mjs; }
# A notice in the accounts panel gets longer by itself, in a wide and a narrow window (Tynn #1591, #1643); pictures under ci-out/panel-notices-1643
row_panel-notices() { need_build && need_display && on_display timeout 300 node scripts/panel-notices-cdp.mjs 1440 && on_display timeout 300 node scripts/panel-notices-cdp.mjs 480; }
row_site-panel() { need_app && need_keyring && timeout 280 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/site-panel-cdp.mjs; }
row_site-panel-locked() { need_app && SITE_PANEL_LOCKED=1 CDP_PORT=9408 timeout 120 node scripts/site-panel-cdp.mjs; }
# "Open in your browser" on a site row, a panel bar and the Genie browser, and the row's reach word from the real trust store
# and hosts file (Tynn #1103); screenshots under ci-out/site-open-in-your-browser. With a Caddy beside Electron and :443 bindable
# it also shows the row after Genie's own certificate install and hosts write; it leaves both as it found them.
row_site-open-in-your-browser() { need_app && need_keyring && timeout 440 dbus-run-session -- env OPEN_YOURS_OUT="$OUT/site-open-in-your-browser" bash scripts/with-test-keyring.sh node scripts/site-open-in-your-browser-cdp.mjs; }
row_browser-process() { need_app && need_keyring && timeout 260 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/browser-process-cdp.mjs; }
# The app opened by need_app wrote this log: the spawn host started, and never fell back.
row_spawn-host() {
    need_app || return 1
    local log="$APP_HOME/.genie/runtime/lifecycle.log"
    grep -h "spawn host" "$log" | tail -5 || true
    grep -q "spawn host ready pid=" "$log" || return 1
    if grep -q "spawn host could not start" "$log"; then return 1; fi
}
row_safe-mode() { need_build && need_display && on_display timeout 540 node scripts/safe-mode-cdp.mjs; }
row_hang() { need_build && need_display && on_display timeout 540 node scripts/hang-cdp.mjs; }
row_renderer-crash() { need_build && need_display && on_display timeout 420 node scripts/renderer-crash-cdp.mjs; }
# CLI UPDATES IN THE REAL APP (Tynn #1067): at start, an older Claude Code (its own installer, the row's own home) is updated
# beside the host's start, its agents held meanwhile; then a manual Update with an agent running drains it around the update and starts it again.
row_cli-drain() { need_build && need_display && on_display timeout 1500 env CLI_DRAIN_CDP_PORT=9471 CLI_DRAIN_INSPECT=9472 node scripts/cli-drain-real-cdp.mjs; }
# Move workspace with an agent running: it resumes its conversation in the new folder; a link's target outside is untouched (Tynn #1133).
row_move-workspace() { need_build && need_display && on_display timeout 1200 env MOVE_WS_CDP_PORT=9475 MOVE_WS_INSPECT=9476 node scripts/move-workspace-cdp.mjs; }
# A move that is cut off: the host ended for real at seven moments, and what is there after the next start (Tynn #1778).
row_move-cut() { need_build && need_display && on_display timeout 2400 env MOVE_CUT_CDP_PORT=9640 node scripts/move-cut-cdp.mjs; }
# QUIT KEEPS THE HOST (Tynn #1036, the host split's promise): three agents stream, the REAL window is closed ("Just close the
# UI") and built again from the tray, then by a second launch, and every agent keeps streaming through it: the same
# genie-host pid, the same provider pid per agent, every tick streamed while no window was open in its ledger, in order;
# "Shut down everything" ends window, host and providers. Its Genie has a home, a lock and ports of its own beside the
# shared app (QUIT_CDP_OWN_HOME), its logs under ci-out/quit-keeps-host; its own watchdog (360 s) and cleanup end first.
# Since Tynn #1058 L5 through the launcher (the package-tracks row's signed packages): after package-tracks in ROWS.
row_quit-keeps-host() { need_build && need_tracks && need_display && on_display timeout 600 env QUIT_CDP_OWN_HOME=1 QUIT_CDP_OUT="$OUT/quit-keeps-host" CDP_PORT=9414 QUIT_CDP_INSPECT=9415 QUIT_CDP_DEADLINE_MS=540000 node scripts/quit-keeps-host-cdp.mjs; }
# AFTER EVERY WAY OF STOPPING GENIE THE AGENTS THAT RAN COME BACK (Tynn #1602): Quit, the tray, `genie shut-down`, the host alone.
row_stop-remembers() { need_build && need_tracks && need_display && on_display timeout 1260 node scripts/stop-remembers-cdp.mjs "$OUT/stop-remembers"; }
# A data root attached to a rebuilt machine (host split P7.3, Tynn #419): a real genie-host on a real Secret Service, no window.
row_rebuilt-machine() { need_install && need_keyring && timeout 420 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/rebuilt-machine.mjs; }

# WHETHER THE CHANGE TOUCHES A SUITE. scripts/flows-paths.mjs and scripts/zip64-paths.mjs decide, from the code (every
# file the suite's subject is made of, by import, plus the suite, its config and the deciding script itself): the same
# decision ci.yml made. The list holds names only, so a changed package.json or package-lock.json counts as touching
# both (ci.yml read the diff for the fancy-flow and yazl lines; a name cannot say which line changed). No list: run.
CHANGED="$PWD/ci-changed.txt"
skip_reason=''
touches() {
    local script="$1" what="$2" hits
    if [ ! -f "$CHANGED" ]; then echo "--- no ci-changed.txt: $what runs (the safe default)"; return 0; fi
    echo "--- ci-changed.txt lists $(grep -c . "$CHANGED") changed path(s)"
    if grep -qxE 'package(-lock)?\.json' "$CHANGED"; then echo "--- package.json or package-lock.json changed: $what runs"; return 0; fi
    hits="$(node "$script" --touched "$CHANGED")" || { echo "--- $script could not decide: $what runs"; return 0; }
    if [ -n "$hits" ]; then echo "--- touches $what:"; echo "$hits"; return 0; fi
    skip_reason="no $what changes"
    return 1
}
row_flows() {
    need_install || return 1
    touches scripts/flows-paths.mjs Flows || return 0
    npm run verify:flows
}
row_zip64() {
    need_install || return 1
    touches scripts/zip64-paths.mjs 'zip writer' || return 0
    npm run verify:zip64
}

# GENIE-HOST ON PLAIN NODE, as ci.yml's job runs it: Node 22.16.0 exactly (the oldest whose node:sqlite has FTS5) and NO
# Electron binary, so anything in the host that reaches for Electron fails here instead of finding one. Its own copy of
# the tree and its own `npm ci` with ELECTRON_SKIP_BINARY_DOWNLOAD: the run's node_modules has Electron in it. Node
# 22.16.0 from mise, which Omarchy ships; a machine without mise cannot run this row and says so.
row_host-plain-node() {
    local dir="$OUT/plain-node" node_dir
    if ! command -v mise >/dev/null 2>&1; then blocked='mise is not on this machine, so Node 22.16.0 cannot be had'; return 1; fi
    mise install node@22.16.0 >"$SETUP/plain-node-mise.log" 2>&1 || { tail -20 "$SETUP/plain-node-mise.log"; blocked='mise could not install Node 22.16.0'; return 1; }
    node_dir="$(mise where node@22.16.0)/bin"
    rm -rf "$dir"
    mkdir -p "$dir"
    tar -C . --exclude=./node_modules --exclude=./dist --exclude=./ci-out --exclude=./release --exclude=./.git -cf - . | tar -C "$dir" -xf -
    (
        cd "$dir" || exit 1
        export PATH="$node_dir:$PATH"
        echo "node $(node --version), from $node_dir"
        [ "$(node --version)" = v22.16.0 ] || { echo "not Node 22.16.0"; exit 1; }
        ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-audit --no-fund >npm-ci.log 2>&1 || { tail -40 npm-ci.log; exit 1; }
        npm run build:main || exit 1
        timeout 300 node scripts/host-plain-node-boot.mjs
    )
}

# THE MAILPIT MEASUREMENT: the Mailpit image Genie runs, from GHCR by digest, so Docker must answer for this user.
row_mailpit() {
    need_install || return 1
    say_docker
    case "$docker_state" in DOCKER\ server*) ;; *) blocked="$docker_state"; return 1 ;; esac
    npm run verify:mailpit
}
# Tynn #1242: on a machine with only Genie 1's Mailpit, opening the Inbox ends in a working one; Docker stopped has one button.
# It stops and starts this machine's Docker, and leaves it up; screenshots of each state.
row_genie-mail() {
    need_build && need_display && need_keyring || return 1
    say_docker
    case "$docker_state" in "DOCKER server"*) ;; *) blocked="$docker_state"; return 1 ;; esac
    on_display timeout 840 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/genie-mail-cdp.mjs
}
# Tynn #1247: a mail with HTML opens as it looks; nothing in it runs or is reached until asked; its link opens in the browser.
row_mail-html() {
    need_build && need_display && need_keyring || return 1
    say_docker
    case "$docker_state" in "DOCKER server"*) ;; *) blocked="$docker_state"; return 1 ;; esac
    on_display timeout 540 dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/mail-html-cdp.mjs
}

# IT PACKAGES: ci.yml's Linux leg of `it packages` (on a push there): the pinned Caddy fetched, the AppImage built with
# electron-builder, and the cookie fuse read from what was packaged. The Windows leg's checks run in windows.ps1.
row_package() {
    need_build || return 1
    npx tsx scripts/fetch-caddy.ts || return 1
    npx electron-builder --publish never
}
row_package-fuse() {
    local app
    app="$(ls -d release/linux-unpacked/[gG]enie* 2>/dev/null | head -1)"
    if [ -z "$app" ]; then blocked='nothing was packaged (release/linux-unpacked has no Genie binary): see the package row'; return 1; fi
    npx --yes @electron/fuses read --app "$app" | tee "$OUT/fuses.txt"
    grep -q "EnableCookieEncryption is Enabled" "$OUT/fuses.txt"
}

# THE APP CHECKS THAT RAN ONLY ONCE (Tynn #1530, #1523), each counted: a row in which no check ran is red. test/app-check-rows-1530.test.ts
# is red until a new check of the app is a row here and in windows.ps1, or says there why not.
# Each opens a Genie of its own, with a home in the temp folder: a folder for them, emptied before the next one, and no browsers downloaded into
# it. Without that they fill /tmp (error 122), and the next row is red for it.
app_check_room() { APP_CHECK_TMP=/tmp/gac; rm -rf "$APP_CHECK_TMP" && mkdir -m 700 "$APP_CHECK_TMP"; }
app_check_left() { echo "LEFT IN TEMP $(du -sm "$APP_CHECK_TMP" 2>/dev/null | cut -f1) MB; of /tmp $(df -m --output=used,avail /tmp | tail -1 | xargs | sed 's/ / MB used, /') MB free"; return "$1"; }
app_check() { need_build && need_display && app_check_room || return; local code=0; on_display env GENIE_PLAYWRIGHT_AUTO_INSTALL=0 TMPDIR="$APP_CHECK_TMP" timeout "$1" node scripts/ci/counted-row.mjs "$2" node "${@:3}" || code=$?; app_check_left $code; }
app_check_signed_in() { need_build && need_display && need_keyring && app_check_room || return; local code=0; on_display env GENIE_PLAYWRIGHT_AUTO_INSTALL=0 TMPDIR="$APP_CHECK_TMP" timeout "$1" dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/ci/counted-row.mjs "$2" node "${@:3}" || code=$?; app_check_left $code; }
# A finished call says so at once (#1296).
row_finished-call() { app_check 420 finished-call scripts/finished-call-cdp.mjs "$OUT/finished-call"; }
# The agent view with the chat and the plan open, from a small window to a wide one (#1297, #1306).
row_agent-narrow() { app_check 420 agent-narrow scripts/agent-narrow-cdp.mjs "$OUT/agent-narrow"; }
# A narrow window (#1306, #1356).
row_narrow-window() { app_check 600 narrow-window scripts/narrow-window-cdp.mjs "$OUT/narrow-window"; }
# Words and buttons in a narrow column, in its four places (#1306).
row_narrow-words() { app_check 840 narrow-words scripts/ci/each-way.mjs queued,first-run,tabs,notice scripts/narrow-words-cdp.mjs {} "$OUT/narrow-words/{}"; }
# Notices in a narrow window, and a form in one (#1306, #1435, #1744).
row_notices-narrow() { app_check 600 notices-narrow scripts/ci/each-way.mjs notices,form scripts/notices-narrow-cdp.mjs --{} "$OUT/notices-narrow/{}"; }
# A notice under Do Not Disturb, and the letters that answer a request (#1342).
row_notices-letters() { app_check 600 notices-letters scripts/notices-letters-cdp.mjs "$OUT/notices-letters"; }
# An approval's buttons stay under the mouse (#1332).
row_approval-buttons() { app_check 420 approval-buttons scripts/approval-buttons-cdp.mjs "$OUT/approval-buttons"; }
# An approval answers the request it was shown for (#1332).
row_approval-request() { app_check 420 approval-request scripts/approval-request-cdp.mjs "$OUT/approval-request"; }
# What waits has its own room on the Dashboard's row, with one, a long name and many (#1337).
row_dashboard-badge() { app_check 600 dashboard-badge scripts/ci/each-way.mjs one,long,many scripts/dashboard-badge-cdp.mjs "$OUT/dashboard-badge/{}" {}; }
# Genie's own errors in its window, with Try again (#1361, #1523).
row_own-errors() { app_check 420 own-errors scripts/own-errors-cdp.mjs "$OUT/own-errors"; }
# Genie knows every tool of the newest published Claude Code (#1192, #1523).
row_claude-tools() { app_check 420 claude-tools scripts/claude-tools-newest.mjs; }
# A member asks to change its council (#1288, #1394).
row_council-change() { app_check_signed_in 840 council-change scripts/council-change-cdp.mjs "$OUT/council-change"; }
# Take Over and the agent's own Tynn (#1230, #1356).
row_take-over-tynn() { app_check_signed_in 840 take-over-tynn scripts/take-over-tynn-cdp.mjs "$OUT/take-over-tynn"; }
# What uses the computer, and who started it (#1439).
row_computer-load() { app_check_signed_in 600 computer-load scripts/computer-load-cdp.mjs "$OUT/computer-load"; }
# An agent's Tynn key that no longer works (#1289). Linux only: it signs in with a keychain made for the run, which Windows does not have.
row_agent-key-renew() { app_check_signed_in 1140 agent-key-renew scripts/agent-key-renew-cdp.mjs "$OUT/agent-key-renew"; }
# How an agent's settings stand with Tynn (#1005, #1697). Linux only, for the same keychain.
row_agent-sync() { app_check_signed_in 900 agent-sync scripts/agent-sync-cdp.mjs "$OUT/agent-sync"; }
# The Tynn tab, and its rules button (#1366, #1416, #1816).
row_tynn-tab() { app_check_signed_in 1140 tynn-tab scripts/tynn-tab-cdp.mjs "$OUT/tynn-tab"; }
# This Genie is too old for Tynn: said in its three places, with one Update (#1106). Linux only, for the same keychain.
row_tynn-too-old() { app_check_signed_in 600 tynn-too-old scripts/tynn-too-old-cdp.mjs "$OUT/tynn-too-old"; }
# What an agent's helpers do, above the message box and on the phone page (#1426). Linux only: it ends what it started, and reads what runs, with programs of Linux.
row_helpers() { app_check_signed_in 840 helpers scripts/helpers-cdp.mjs "$OUT/helpers"; }

# TWO REAL GENIES JOINED OVER THE RELAY (Tynn #1283): the share link checks and the others that start a second Genie, each with its
# stand-in relay and Tynn (scripts/two-genies-relay.mjs), a home, a session bus and a keyring of its own. They ran by hand before a
# release; now each is a row, counted: a row in which no check ran is red. All of them open their windows on the same two debugger
# ports, one row after the other: each checks that everything it started has ended, and what is left is ended before the next.
# test/two-genies-rows-1283.test.ts is red until a new script of this kind is a row here and in windows.ps1.
two_genies() { need_build && need_display && need_keyring && on_display timeout "$1" node scripts/ci/counted-row.mjs "$2" node "$3" "$OUT/$2"; }
row_full-control() { two_genies 1140 full-control scripts/full-control-cdp.mjs; }
row_shared-listed() { two_genies 780 shared-listed scripts/shared-listed-cdp.mjs; }
row_link-end-date() { two_genies 660 link-end-date scripts/link-end-date-cdp.mjs; }
row_who-has-access() { two_genies 900 who-has-access scripts/who-has-access-cdp.mjs; }
row_add-again() { two_genies 840 add-again scripts/add-again-cdp.mjs; }
row_who-gets-in() { two_genies 1200 who-gets-in scripts/who-gets-in-cdp.mjs; }
row_contacts() { two_genies 900 contacts scripts/contacts-cdp.mjs; }
row_only-look() { two_genies 1140 only-look scripts/only-look-cdp.mjs; }
row_title-bar-menus() { two_genies 660 title-bar-menus scripts/title-bar-menus-cdp.mjs; }
row_remote-buttons-still() { two_genies 1140 remote-buttons-still scripts/remote-buttons-still-cdp.mjs; }
row_guest-sites() { two_genies 1020 guest-sites scripts/guest-sites-cdp.mjs; }
row_guest-mail() { two_genies 1020 guest-mail scripts/guest-mail-cdp.mjs; }
row_browser-workstation() { two_genies 900 browser-workstation scripts/browser-workstation-cdp.mjs; }
row_browser-windows() { two_genies 900 browser-windows scripts/browser-windows-cdp.mjs; }
row_remote-long-chat() { two_genies 960 remote-long-chat scripts/remote-long-chat-cdp.mjs; }
row_message-stays() { two_genies 960 message-stays scripts/message-stays-cdp.mjs; }
row_terminal-waits() { two_genies 960 terminal-waits scripts/terminal-waits-cdp.mjs; }
row_after-stop() { two_genies 780 after-stop scripts/after-stop-cdp.mjs; }
row_inbox-answers() { two_genies 960 inbox-answers scripts/inbox-answers-cdp.mjs; }
row_alerts-once() { two_genies 780 alerts-once scripts/alerts-once-cdp.mjs; }
row_account-key() { two_genies 1020 account-key scripts/account-key-cdp.mjs; }
row_actions-show() { two_genies 780 actions-show scripts/actions-show-cdp.mjs; }
row_actions-everywhere() { two_genies 960 actions-everywhere scripts/actions-everywhere-cdp.mjs; }
row_feature-actions() { two_genies 900 feature-actions scripts/feature-actions-cdp.mjs; }
row_long-install() { two_genies 1140 long-install scripts/long-install-cdp.mjs; }
row_machine-pages() { two_genies 900 machine-pages scripts/machine-pages-cdp.mjs; }
row_tynn-elsewhere() { two_genies 900 tynn-elsewhere scripts/tynn-elsewhere-cdp.mjs; }
row_dashboard-buttons() { two_genies 900 dashboard-buttons scripts/dashboard-buttons-cdp.mjs; }
row_workspace-buttons() { two_genies 1020 workspace-buttons scripts/workspace-buttons-cdp.mjs; }
row_add-workspace() { two_genies 1140 add-workspace scripts/add-workspace-cdp.mjs; }
row_inbox-buttons() { two_genies 960 inbox-buttons scripts/inbox-buttons-cdp.mjs; }
row_inbox-narrow() { two_genies 960 inbox-narrow scripts/inbox-narrow-cdp.mjs; }
row_git-address() { two_genies 960 git-address scripts/git-address-cdp.mjs; }
row_browser-buttons() { two_genies 1140 browser-buttons scripts/browser-buttons-cdp.mjs; }
row_files-buttons() { two_genies 960 files-buttons scripts/files-buttons-cdp.mjs; }
row_site-inside() { two_genies 960 site-inside scripts/site-inside-cdp.mjs; }
row_agent-key-renew-guest() { two_genies 900 agent-key-renew-guest scripts/agent-key-renew-guest-cdp.mjs; }
row_agent-keys-again() { two_genies 780 agent-keys-again scripts/agent-keys-again-cdp.mjs; }
row_alerts-awake() { two_genies 900 alerts-awake scripts/alerts-awake-cdp.mjs; }
row_mail-closed() { two_genies 900 mail-closed scripts/mail-closed-cdp.mjs; }
row_machine-lock() { two_genies 1260 machine-lock scripts/machine-lock-cdp.mjs; }
row_lock-this-machine() { two_genies 1020 lock-this-machine scripts/lock-this-machine-cdp.mjs; }
row_cloud-never-locks() { two_genies 1020 cloud-never-locks scripts/cloud-never-locks-cdp.mjs; }
# A PHONE ON THE MACHINE'S OWN PAGE, over a slow line (scripts/mobile-proof): in a home of its own, on the build that is there. Node is
# resolved under the real home first, as need_app does (mise refuses under another one).
phone_row() {
    need_build && need_display || return 1
    local home node_bin path code=0
    node_bin="$( (command -v mise >/dev/null 2>&1 && mise which node 2>/dev/null) || readlink -f "$(command -v node)")"
    [ -x "$node_bin" ] || { block "node could not be resolved to its own binary (got '$node_bin')"; return 1; }
    path="$(dirname "$node_bin"):$PATH"
    # Why one does not start: the row's own Claude Code is the only one there is. Genie puts the newest of several first on its PATH.
    [ "$1" != why ] || path="$(path_without claude "$path")"
    home="$(mktemp -d /tmp/genie-ci-phone-XXXXXX)"
    HOME="$home" XDG_CONFIG_HOME="$home/.config" PATH="$path" MOBILE_PROOF="$1" \
        MOBILE_PROOF_BUILT=1 timeout 900 node scripts/ci/counted-row.mjs "phone-$1" bash scripts/mobile-proof/run.sh || code=$?
    mkdir -p "$OUT/phone-$1" && cp -r mobile-evidence/. "$OUT/phone-$1/" && rm -rf mobile-evidence
    return "$code"
}
row_phone-pages() { phone_row pages; }
row_phone-start() { phone_row start; }
row_phone-pinned() { phone_row pinned; }
row_phone-why() { phone_row why; }

# THE TOOLCHAIN AS A PERSON GETS IT (Tynn #967): scripts/toolchain-real-cdp.mjs drives the real app and genie-host
# through Settings → Toolchain with real pacman installs and updates, Docker, and the in-client password prompt, under
# a real password with NOPASSWD moved aside. It is a TRACKED RED row (TRACKED_RED above) until #968 and #970 (#973, the in-client password prompt, is in)
# land. It must meet the machine before this harness changed it, so it refuses once any need_cmd has installed
# something with pacman, or say_docker has started Docker. The gate runs it alone, as its own shard on its own VM.
# It removes git and docker and leaves what it installed; a run that wants other rows after it uses a fresh machine.
# THE LAUNCHER (Tynn #1058 L2, native/launcher): its cargo test (with the test-only throwaway keys and stand-in host), then
# its release build, whose size is said.
# Cargo.lock is copied to ci-out so a run can be read against the exact crates it built.
# RUST: rustup's own per-user install (minimal profile, stable), its installer checked against the sha256 rustup publishes
# beside it. Not pacman: the test image carries no sync database (`pacman -S rust` answers "target not found"), and a
# `-Sy` for one package is the partial upgrade Omarchy refuses. Only when cargo is missing; the linker is the image's cc.
rust_ready=''
need_rust() {
    [ "$rust_ready" = ok ] && return 0
    [ -n "$rust_ready" ] && { blocked="$rust_ready"; return 1; }
    rust_ready='rustup could not install Rust (see ci-out/setup/rustup.log)'
    export PATH="$HOME/.cargo/bin:$PATH"
    if ! command -v cargo >/dev/null 2>&1; then
        local url='https://static.rust-lang.org/rustup/dist/x86_64-unknown-linux-gnu/rustup-init' init="$SETUP/rustup-init" sum got
        curl -fsSL --proto '=https' --tlsv1.2 -o "$init" "$url" || { block "$rust_ready"; return 1; }
        sum="$(curl -fsSL --proto '=https' --tlsv1.2 "$url.sha256" | cut -d' ' -f1)"
        got="$(sha256sum "$init" | cut -d' ' -f1)"
        if [ -z "$sum" ] || [ "$sum" != "$got" ]; then rust_ready="rustup-init is not the one rustup published (sha256 $got, published ${sum:-none})"; block "$rust_ready"; return 1; fi
        chmod +x "$init"
        "$init" -y --profile minimal --default-toolchain stable --no-modify-path >"$SETUP/rustup.log" 2>&1 || { tail -20 "$SETUP/rustup.log"; block "$rust_ready"; return 1; }
    fi
    command -v cc >/dev/null 2>&1 || { rust_ready='no C linker (cc) on this machine for cargo'; block "$rust_ready"; return 1; }
    rust_ready=ok
}
# THE LAUNCHER'S WINDOW (Tynn #1058 L3: the setup window, direction C) is WebKitGTK: wry links webkit2gtk-4.1 and GTK 3.
# Installed with pacman when its development files are not here (Arch ships headers in the package itself).
webkit_ready=''
need_webkit() {
    [ "$webkit_ready" = ok ] && return 0
    [ -n "$webkit_ready" ] && { blocked="$webkit_ready"; return 1; }
    webkit_ready='webkit2gtk-4.1 could not be installed (see ci-out/setup/pacman-webkit.log)'
    need_cmd pkg-config pkgconf || { webkit_ready="$blocked"; return 1; }
    if ! pkg-config --exists webkit2gtk-4.1 gtk+-3.0; then
        echo "--- webkit2gtk-4.1 is missing: installing it with pacman"
        sudo -n pacman -Sy --needed --noconfirm webkit2gtk-4.1 gtk3 >"$SETUP/pacman-webkit.log" 2>&1 || { tail -20 "$SETUP/pacman-webkit.log"; block "$webkit_ready"; return 1; }
        pkg-config --exists webkit2gtk-4.1 gtk+-3.0 || { block "$webkit_ready"; return 1; }
    fi
    echo "--- webkit2gtk-4.1 $(pkg-config --modversion webkit2gtk-4.1), gtk+-3.0 $(pkg-config --modversion gtk+-3.0)"
    webkit_ready=ok
}
row_launcher-unit() {
    need_rust && need_webkit || return 1
    echo "--- $(cargo --version), $(rustc --version), linker $(command -v cc)"
    local locked=''
    [ -f native/launcher/Cargo.lock ] && locked=--locked
    # Each test keeps a whole install in the temp folder. Where /tmp is memory with a quota, all of them together fill it, for the rows after this one
    # too. The folder's path is short, because a socket lies deep in it and its whole path may have at most 107 characters.
    local temp r; temp="$(mktemp -d /var/tmp/l.XXXX)" || return 1
    ( cd native/launcher && TMPDIR="$temp" cargo test $locked --no-fail-fast --features test-keys ); r=$?
    du -sh "$temp" | sed 's/^/the tests left /'; rm -rf -- "$temp"; [ $r = 0 ] || return 1
    ( cd native/launcher && cargo build $locked --release --bin genie ) || return 1
    ( cd native/composer && cargo test --locked --no-fail-fast --features test-php ) || return 1
    cp native/launcher/Cargo.lock "$OUT/launcher-Cargo.lock" 2>/dev/null || true
    echo "LAUNCHER SIZE linux $(stat -c %s native/launcher/target/release/genie) bytes"
}
# THE PACKAGES PER TRACK (Tynn #1058 L3): the client (electron-builder's unpacked app named genie-client, no host bundle),
# the browser (browser.json, its own track, run on that client build: no second copy of the app), the host (P6-1's copy laid out at build time) and the launcher,
# each packed with its manifest (scripts/build-track-packages.mjs), signed with a THROWAWAY key made here and deleted with
# the VM (scripts/ci/throwaway-manifest-key.mjs), and the launcher built trusting that key. Never the release key.
row_package-tracks() {
    need_build && need_rust && need_webkit || return 1
    npx tsx scripts/fetch-caddy.ts || return 1
    local build pub locked=''
    [ -f native/launcher/Cargo.lock ] && locked=--locked
    # A number no published build of the same day reaches: the launcher asks GitHub, and on the day of a release the published
    # -4 was newer than this run's -1, so it offered it and refused its signature (gate 1223-192319-242a11).
    build="$(date -u +%Y.%m.%d)-900"
    pub="$(node scripts/ci/throwaway-manifest-key.mjs "$SETUP")" || return 1
    echo "--- track build $build; the launcher trusts the run's throwaway key $pub"
    ( cd native/launcher && GENIE_TRACK_BUILD="$build" GENIE_MANIFEST_PUBLIC_KEYS="$pub" cargo build $locked --release --bin genie --target-dir target-l3 ) || return 1
    # Stable: what a person's install reads (the setup window refused a dev build: item 1126-102126-14ccd0).
    node scripts/build-track-packages.mjs packages --build "$build" --channel stable --launcher native/launcher/target-l3/release/genie || return 1
    GENIE_MANIFEST_SIGNING_KEY="$(cat "$SETUP/THROWAWAY-manifest-signing-key.pem")" GENIE_MANIFEST_PUBLIC_KEY="$pub" node scripts/sign-manifest.mjs release/tracks/packages/*.manifest.json || return 1
    echo "$build" >release/tracks/build.txt
    ls -l release/tracks/packages
}
need_tracks() { [ -f release/tracks/build.txt ] || block 'nothing was packaged per track (no release/tracks/build.txt): see the package-tracks row'; }
# WHAT EACH PACKAGE HOLDS (Tynn #1058 L3; scripts/track-tree-check.mjs): the client and the browser no host.js in their
# app.asar, no launcher and no Caddy; the host no app.asar and none of Tynn #437's leftovers, and all it runs with.
# The client people install has its fuses read back out of the program itself (check-fuses.mjs).
row_packed-tree-client() { need_tracks && node scripts/track-tree-check.mjs release/tracks/trees client --asar-files release/tracks/packages/asar-files.json && node scripts/ci/check-fuses.mjs release/tracks/trees/client/genie-client; }
row_packed-tree-browser() { need_tracks && node scripts/track-tree-check.mjs release/tracks/trees browser --asar-files release/tracks/packages/asar-files.json; }
row_packed-tree-host() { need_tracks && node scripts/track-tree-check.mjs release/tracks/trees host; }
# EVERY PACKAGE'S MANIFEST VERIFIES, EVERY FILE'S HASH MATCHES, A FLIPPED BYTE REFUSES (was update-metadata; the spec's track-manifest).
row_track-manifest() { need_tracks && need_install && npx tsx scripts/track-manifest-check.mts release/tracks/packages "$SETUP/THROWAWAY-manifest-public-key.txt"; }
# THE LAUNCHER INSTALLS GENIE (Tynn #1058 L3; was packaged-launcher): scripts/vm-launcher-install-linux.sh, a home of its own.
row_launcher-install() { need_tracks && need_display && timeout 840 bash scripts/vm-launcher-install-linux.sh; }
# A CLIENT WITH NO HOST (Tynn #1058 L4): a client-only home and a both home on one machine; the host directory photographed.
row_client-no-host() { need_tracks && need_display && timeout 840 bash scripts/vm-client-no-host-linux.sh; }
# UPDATES FROM THE LAUNCHER (Tynn #1058 L6): scripts/launcher-updates-row.mjs, one script for the four rows, a home of its own
# each. The package-tracks row's packages are installed by its launcher, NEW ones are repacked from its trees at the next
# build of the day and signed with the run's throwaway key, and the launcher reads them from a local feed; three ticker
# agents stream through this tree's Electron while it updates. Screenshots and logs under ci-out/<row>.
#   client-only-update    the client and the browser updated: the same host and provider pids, every tick; the next window
#                         runs the new client (updates-linux.png, tray-offer-linux.png, next-window-linux.png)
#   host-update           the tray's "Update the host to …": the host's own drain, the launcher's swap, every agent restored
#                         once (host-update-progress-linux.png)
#   host-update-rollback  the new host exits at boot: Genie goes back to the old build, every agent restored once
#                         (host-update-rollback-linux.png)
#   host-update-slow-tools     the new host has a 90 s tool update due and the launcher waits a minute in all (Tynn #1153)
#   host-update-rollback-hung  the new host never serves: the agents, a kept process and a site all run again, no safe mode
#   launcher-self-update  a second launcher built at the next build: the endpoint handed over, ~/.local/bin/genie repointed,
#                         the host and the providers untouched (tray-after-handover-linux.png)
# The two first names are the electron-updater rows' they replace (the spec's "What the CI rows become"). Those rows'
# scripts (vm-client-only-update-linux.sh, vm-host-update-linux.sh) stay on disk for the bridge release (L9), which is still
# installed by electron-updater; no row runs them now.
row_client-only-update() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/client-only-update" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9401 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row client-only-update; }
# LOGON START, READ AT THE OS (Tynn #1036 P6-3): the packaged AppImage (the package row's) in a home of its own; its
# autostart file read back (Exec, Hidden, and what systemd's xdg-autostart generator makes of it), the setting switched
# live with no restart, and the four logon cases.
row_logon() { need_tracks && need_display && timeout 840 bash scripts/vm-logon-launcher-linux.sh table; }
# A START ON A FULL DISK (Tynn #1852): the installed programs, with Genie's data on a disk of 600 MB of its own that is filled to the last
# byte. btrfs where this machine can make one, as Omarchy's own disk is.
row_full-disk-start() {
    need_build && need_tracks && need_display || return 1
    local img at=/mnt/genie-small-disk kind=ext4 code=0
    mkdir -p .row-homes && img="$PWD/.row-homes/small-disk.img"
    rm -f "$img" && truncate -s 600M "$img" || { block 'no room for a small disk'; return 1; }
    if command -v mkfs.btrfs >/dev/null 2>&1; then kind=btrfs; mkfs.btrfs -q "$img"; else mkfs.ext4 -qF "$img"; fi || { block "the small disk could not be made ($kind)"; return 1; }
    sudo mkdir -p "$at" && sudo mount -o loop "$img" "$at" && sudo chown "$(id -u):$(id -g)" "$at" || { block "the small disk could not be mounted ($kind)"; return 1; }
    echo "--- a small disk: $(df -h --output=source,fstype,size,target "$at" | tail -1)"
    on_display timeout 960 env SMALL_DISK="$at" LAUNCHER_ROW_OUT="$OUT/full-disk-start" CDP_PORT=9450 node scripts/full-disk-start-row.mjs || code=$?
    for _ in 1 2 3 4 5; do sudo umount "$at" && break; sleep 2; done
    rm -f "$img"
    return "$code"
}
# A host update drains and swaps (Tynn #1036 P6-2), from the launcher since L6; and its rollback (see client-only-update).
row_host-update() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/host-update" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9416 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row host-update; }
row_host-update-rollback() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/host-update-rollback" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9417 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row host-update-rollback; }
row_host-update-slow-tools() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/host-update-slow-tools" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9436 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row host-update-slow-tools; }
row_host-update-rollback-hung() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/host-update-rollback-hung" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9437 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row host-update-rollback-hung; }
# The launcher ended as the host stops its agents for the update (Tynn #1146): one host in the end, everything back once.
row_host-update-launcher-ends() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/host-update-launcher-ends" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9443 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row host-update-launcher-ends; }
# A launcher that refuses, then an update that fails with the launcher started again in between (Tynn #1146).
row_host-update-fails() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/host-update-fails" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9444 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row host-update-fails; }
# THE LAUNCHER UPDATES ITSELF (see client-only-update): a second launcher, built here as package-tracks builds the first but
# at the next build (GENIE_TRACK_BUILD) and trusting the same throwaway key, into target-l6 so the first is kept.
row_launcher-self-update() {
    need_build && need_tracks && need_rust && need_webkit && need_display || return 1
    local old next pub locked=''
    [ -f native/launcher/Cargo.lock ] && locked=--locked
    old="$(cat release/tracks/build.txt)"
    case "$old" in [0-9][0-9][0-9][0-9].[0-9][0-9].[0-9][0-9]-[0-9]*) ;; *) block "release/tracks/build.txt holds '$old', not a track build"; return 1 ;; esac
    next="${old%-*}-$(( ${old##*-} + 1 ))"
    pub="$(cat "$SETUP/THROWAWAY-manifest-public-key.txt")" || { block "no throwaway public key in $SETUP (see the package-tracks row)"; return 1; }
    echo "--- the second launcher: build $next (this run's packages are $old), trusting the run's throwaway key $pub"
    ( cd native/launcher && GENIE_TRACK_BUILD="$next" GENIE_MANIFEST_PUBLIC_KEYS="$pub" cargo build $locked --release --bin genie --target-dir target-l6 ) || return 1
    local a=0 b=0
    on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/launcher-self-update" LAUNCHER_ROW_KEY_DIR="$SETUP" LAUNCHER_ROW_NEW_LAUNCHER="$PWD/native/launcher/target-l6/release/genie" CDP_PORT=9418 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row launcher-self-update || a=1
    # Update all, one click, with 14 agents: the launcher first, and the new one does the rest (Tynn #1234).
    on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/launcher-first" LAUNCHER_ROW_KEY_DIR="$SETUP" LAUNCHER_ROW_NEW_LAUNCHER="$PWD/native/launcher/target-l6/release/genie" CDP_PORT=9418 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row launcher-first || b=1
    return $((a | b))
}
# VERSION SKEW (Tynn #1058 L8): the INSTALLED client NEW against the host OLD, then the client OLD against the host NEW,
# each a real program from its own build folder, a turn streamed both ways in each (scripts/launcher-updates-row.mjs).
# THE MIGRATION FROM THE SINGLE APP (Tynn #1058 L9, the bridge): v2.0.0-beta.66.1 as GitHub serves it, its own updater
# installing the bridge built here (scripts/migrate-single-install-row.mjs). `unchanged`: the host adopted, its pid and
# every provider's kept, the ticks streamed through; `changed`: the bridge's host, every agent restored once. Both: one
# logon entry, the launcher's, the settings carried over. Screenshots during and after under ci-out/migrate-single-install-*.
row_migrate-single-install() {
    need_build && need_tracks && need_display || return 1
    local a=0 b=0
    on_display timeout 1560 env MIGRATE_ROW_OUT="$OUT/migrate-single-install-unchanged" CDP_PORT=9422 MIGRATE_CLIENT_PORT=9423 MIGRATE_ROW_DEADLINE_MS=1500000 node scripts/migrate-single-install-row.mjs --case unchanged || a=1
    on_display timeout 1560 env MIGRATE_ROW_OUT="$OUT/migrate-single-install-changed" CDP_PORT=9422 MIGRATE_CLIENT_PORT=9423 MIGRATE_ROW_DEADLINE_MS=1500000 node scripts/migrate-single-install-row.mjs --case changed || b=1
    return $((a | b))
}
# GENIE'S OWN ADDRESSES (genie://) through xdg-open, answered by the installed client, with and without a window open.
row_links() { need_build && need_tracks && need_display && on_display timeout 1320 env LAUNCHER_ROW_OUT="$OUT/links" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9439 LAUNCHER_ROW_DEADLINE_MS=1200000 node scripts/launcher-updates-row.mjs --row links; }
# THE DOWNLOADED APPIMAGE OVER A GENIE THAT IS THERE (Tynn #1532; scripts/installer-over-running-row.mjs says what each case
# proves): the published version before, installed by its own AppImage, and this tree's over it.
over_row() {
    need_build && need_tracks && need_rust && need_webkit && need_display || return 1
    node scripts/ci/standin-launcher.mjs --commit ba98721912a1eae46e3db146af2e5a12b2a39a40 --build 2026.12.29-1 --key "$SETUP/THROWAWAY-manifest-public-key.txt" --out release/standin/genie || return 1
    on_display timeout 2820 env OVER_ROW_OUT="$OUT/$1" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9470 OVER_ROW_DEADLINE_MS=2700000 node scripts/installer-over-running-row.mjs --cases "$2"
}
row_installer-over() { over_row installer-over person,cancel,closed; }
row_installer-over-faults() { over_row installer-over-faults older,foreign,swapped,killed,started,started-late; }
row_version-skew() { need_build && need_tracks && need_display && on_display timeout 1500 env LAUNCHER_ROW_OUT="$OUT/version-skew" LAUNCHER_ROW_KEY_DIR="$SETUP" CDP_PORT=9419 LAUNCHER_ROW_DEADLINE_MS=1380000 node scripts/launcher-updates-row.mjs --row version-skew; }
row_toolchain() {
    need_build && need_display || return 1
    local ran
    ran="$(cd "$SETUP" && ls pacman-*.log 2>/dev/null | tr '\n' ' ')"
    if [ -n "$ran" ]; then block "this run already installed with pacman (${ran% }), so the machine is no longer as a person gets it: run linux.sh --only toolchain on a fresh machine"; return 1; fi
    if [ -n "$docker_state" ]; then block "an earlier row already asked Docker and may have started it ($docker_state): run linux.sh --only toolchain on a fresh machine"; return 1; fi
    CDP_PORT=9337 timeout 2640 node scripts/toolchain-real-cdp.mjs
}

# THE MACHINE BEFORE EACH ROW (Tynn #692, omarchy-test run 8): hang and renderer-crash failed where run 3 passed, with
# genie-host's own clock jumping 9 to 12 s while it used 3 to 38 ms of CPU, and chat-drafts' 100 MiB read took 20.6 s
# where it took 3.3 s. A process that is not scheduled for 10 s is starved by something: memory (swap), the disk, the
# CPU, or the VM's own host. One line per row says which, from the kernel's pressure figures (the share of the last 10 s
# some task was stalled on each), free memory and swap, and the Genie processes still alive from earlier rows.
machine_line() {
    local psi=''
    for r in cpu memory io; do
        [ -r "/proc/pressure/$r" ] && psi+=" ${r}=$(awk '/^some/ { split($2, a, "="); print a[2] "%" }' "/proc/pressure/$r")"
    done
    printf 'MACHINE before %s: load %s, available %s MB, swap used %s MB, stalled in the last 10 s:%s, still alive: %s electron, %s genie-host, %s node\n' \
        "$1" "$(cut -d' ' -f1 /proc/loadavg)" \
        "$(awk '/^MemAvailable/ { printf "%d", $2 / 1024 }' /proc/meminfo)" \
        "$(awk '/^SwapTotal/ { t = $2 } /^SwapFree/ { f = $2 } END { printf "%d", (t - f) / 1024 }' /proc/meminfo)" \
        "${psi:- (no pressure figures)}" \
        "$(pgrep -c -x electron 2>/dev/null || true)" "$(pgrep -c -f 'genie-host|dist/main/host.js' 2>/dev/null || true)" "$(pgrep -c -x node 2>/dev/null || true)"
}

# EVERY ROW HAS A CEILING (Tynn #692: on the Azure Windows VM trust-step printed its title and then nothing until the
# job's 90 minutes ran out, and no row after it ran). In seconds: the row script's own timeout from ci.yml plus 60 s for
# the row's own steps, or its ci.yml job's time limit, or a stated one. On expiry the row's processes are ended (every
# process under this script, except the shared app's), the row prints `(timed out after N s)`, and the run goes on.
ceiling() {
    case "$1" in
        deps|host-plain-node|mailpit) echo 900 ;;
        electron-binary|package-fuse) echo 300 ;;
        typecheck|build) echo 600 ;;
        unit) echo 1800 ;;
        bundles|sounds|spawn-host) echo 60 ;;
        seed) echo 300 ;;
        no-pty|smoke|layout|local-door-break|local-door|gapp-open|trust-step) echo 360 ;;
        accounts-popover) echo 540 ;;
        plan-popover|ftq-survives-restart) echo 480 ;;
        dashboard-table) echo 720 ;;
        dashboard-still) echo 720 ;;
        pinned) echo 840 ;;
        deck-card) echo 480 ;;
        finished-call|agent-narrow|approval-buttons|approval-request|own-errors|claude-tools) echo 480 ;;
        narrow-window|notices-narrow|notices-letters|dashboard-badge|computer-load|tynn-too-old) echo 660 ;;
        narrow-words|council-change|take-over-tynn|helpers) echo 900 ;;
        agent-key-renew|tynn-tab) echo 1200 ;;
        agent-sync) echo 960 ;;
        toolchain-remove) echo 1200 ;;
        toolchain-patch|composer-page) echo 2700 ;;
        toolchain-cli-found) echo 1020 ;;
        toolchain-offers) echo 1440 ;;
        dashboard-notices) echo 600 ;;
        connect-roles|compliance-write|council-notices|compliance-journey|approval-cards) echo 540 ;;
        tynn-approvals) echo 720 ;;
        councils-page) echo 1500 ;;
        genie-mail) echo 900 ;;
        mail-html) echo 600 ;;
        host-update-offer) echo 540 ;;
        chat-long-lines) echo 480 ;;
        chat-end) echo 480 ;;
        chat-mail) echo 540 ;;
        tynn-board) echo 840 ;;
        tynn-slice-page) echo 720 ;;
        chat-activity) echo 900 ;;
        compliance-page) echo 600 ;;
        deployment-tab) echo 540 ;;
        claude-accounts) echo 300 ;;
        codex-accounts) echo 540 ;;
        signed-out-says-so|account-cards-stay) echo 900 ;;
        sound-picker|question-maximize) echo 300 ;;
        sound-cues) echo 480 ;;
        question-visuals|question-window-fills|file-at-line|question-note-images|question-draft-kept) echo 480 ;;
        kept-files) echo 600 ;;
        lived-in-pages) echo 1680 ;;
        calm-bar) echo 2040 ;;
        repo-files-foot) echo 660 ;;
        app-mcp) echo 780 ;;
        esc-unsend) echo 300 ;;
        usage-on-switch) echo 540 ;;
        limit-hold) echo 540 ;;
        account-switch-truth) echo 540 ;;
        title-bar-calm|panel-notices) echo 660 ;;
        files-watch) echo 240 ;;
        chat-drafts|artboard) echo 420 ;;
        ui-lag|renderer-crash) echo 480 ;;
        site-panel) echo 340 ;;
        site-panel-locked) echo 180 ;;
        host-late-ready) echo 240 ;;
        browser-process) echo 320 ;;
        site-open-in-your-browser) echo 480 ;;
        safe-mode|hang) echo 600 ;;
        quit-keeps-host) echo 660 ;;
        stop-remembers) echo 1320 ;;
        cli-drain) echo 1560 ;;
        move-workspace) echo 1260 ;;
        move-cut) echo 2460 ;;
        flows|zip64) echo 1200 ;;
        package) echo 1500 ;;
        toolchain) echo 2700 ;;
        logon) echo 900 ;;
        launcher-unit) echo 1500 ;;
        package-tracks) echo 2400 ;;
        packed-tree-client|packed-tree-browser|packed-tree-host|track-manifest) echo 300 ;;
        launcher-install) echo 900 ;;
        client-no-host) echo 900 ;;
        client-only-update|host-update|host-update-rollback|host-update-slow-tools|host-update-rollback-hung|host-update-launcher-ends|host-update-fails) echo 1500 ;;
        full-disk-start) echo 1080 ;;
        launcher-self-update) echo 2400 ;;
        migrate-single-install) echo 3300 ;;
        version-skew) echo 1680 ;;
        link-end-date|title-bar-menus) echo 720 ;;
        shared-listed|actions-show|agent-keys-again) echo 840 ;;
        who-has-access|add-again|contacts|browser-workstation|browser-windows|mail-closed|feature-actions|machine-pages|tynn-elsewhere|dashboard-buttons|alerts-awake|agent-key-renew-guest) echo 960 ;;
        remote-long-chat|message-stays|after-stop|terminal-waits|alerts-once|inbox-answers|actions-everywhere|inbox-buttons|git-address|inbox-narrow|files-buttons) echo 1020 ;;
        guest-sites|guest-mail|lock-this-machine|cloud-never-locks|account-key|workspace-buttons) echo 1080 ;;
        full-control|only-look|long-install|add-workspace|browser-buttons|site-inside) echo 1200 ;;
        machine-lock|who-gets-in|remote-buttons-still) echo 1320 ;;
        phone-pages|phone-start|phone-pinned|phone-why) echo 960 ;;
        links) echo 1500 ;;
        installer-over|installer-over-faults) echo 3300 ;;
        *) echo 600 ;;
    esac
}
# The watchdog: after the ceiling, it marks the row timed out and ends every process under this script but itself, the
# machine sampler's tree (Tynn #660) and the shared app's tree. The row's command then returns, failing, and the loop reads the mark.
watchdog() {
    local name="$1" limit="$2" mark="$3" token="$4" s
    # Its sleep ends with it, and never holds the gate's output (Tynn issue #709): a sleep left behind by a killed
    # watchdog kept an SSH-run gate open until the longest ceiling had passed.
    sleep "$limit" >/dev/null 2>&1 </dev/null &
    s=$!
    trap 'kill "$s" 2>/dev/null; exit 0' TERM
    wait "$s" || return 0
    printf '%s\n' "$token" >"$mark"
    local keep p
    keep=" $BASHPID $(tree_of "$SAMPLER_PID" | tr '\n' ' ') $(app_tree | tr '\n' ' ') "
    for p in $(tree_of $$); do
        [ "$p" = "$$" ] && continue
        case "$keep" in *" $p "*) continue ;; esac
        kill -9 "$p" 2>/dev/null || true
    done
}

# --- run them ---------------------------------------------------------------------------------------------------------

mkdir -p "$OUT" "$SETUP"
# THE MACHINE BESIDE EVERY ROW (Tynn #660): scripts/ci/machine-sampler.sh writes one MACHINE line every ~2 s for the
# whole run into ci-out/machine-samples.log, and ends with this script. The watchdog spares it (SAMPLER_PID).
MACHINE_SAMPLES="$OUT/machine-samples.log"
infra=()
bash scripts/ci/machine-sampler.sh "$MACHINE_SAMPLES" "$$" >/dev/null 2>&1 </dev/null &
SAMPLER_PID=$!
# THE MACHINE'S TWO CLOCKS, read before and after: a test VM restored from a snapshot has its wall clock corrected while
# it runs, and a row that times something by the wall clock can then read a time that never passed. Said, not judged.
clock_wall() { date +%s.%N; }
clock_mono() { cut -d' ' -f1 /proc/uptime; }
wall0="$(clock_wall)"; mono0="$(clock_mono)"
echo "CI LINUX rows: ${selected[*]}"

# >>> THE ROW LOOP (test/ci-infra-rerun-linux.test.ts runs this block, as it is, with stub rows)
#
# STALL-AWARE ROWS (Tynn #660; the owner: "we are wasting so much time on failing test infrastructure"). A row that
# FAILS while the machine sampler recorded a stall during it (scripts/ci/stall.mjs: the disk waiting with the CPU idle,
# every task stalled on io, the hypervisor stealing the CPU, or the VM paused) is INFRA: said, and run ONCE more on this
# machine; its ROW line is the rerun's, marked INFRA, and the summary names it. A row that fails with no stall is never
# run again: its failure is the code's. A row an earlier row's need stopped (`not run`) is not its own failure, and is
# not run again either. What stall.mjs found, or that it found nothing in N samples, is printed under the failure.
now_ms() { date +%s%3N; }
machine_stall() { node scripts/ci/stall.mjs "$MACHINE_SAMPLES" "$1" "$2"; }

# The needs a row can set. One that FAILED during a row is asked again by its rerun, never read from that failure.
NEED_STATES=(installed electron_ok built display_ready keyring_ready app)
needs_before=()
needs_snapshot() { local v; needs_before=(); for v in "${NEED_STATES[@]}"; do needs_before+=("${!v}"); done; }
needs_reset_failed_here() {
    local i v
    for i in "${!NEED_STATES[@]}"; do
        v="${NEED_STATES[$i]}"
        if [ "${!v}" != "${needs_before[$i]}" ] && [ "${!v}" != ok ]; then
            [ "$v" = app ] && stop_app
            printf -v "$v" '%s' "${needs_before[$i]}"
        fi
    done
}

# HOW MANY CHECKS A ROW MADE, for its ROW line and so for the gate's summary: from its own CHECKS line (scripts/ci/counted-row.mjs).
checks_said() {
    local n
    n="$(sed -n 's/^CHECKS [^ ]* \([0-9][0-9]*\) ran.*/\1/p' "$OUT/$1.log" | tail -1)"
    [ -z "$n" ] || printf ' (%s checks)' "$n"
}

# ONE RUN OF ONE ROW, its output appended to ci-out/<name>.log and the end of it printed when it fails. Sets row_verdict
# (PASS, FAIL or SKIP), row_line (its ROW line, printed by run_rows) and row_own (0 when an earlier row's need stopped it).
run_row() {
    local name="$1" started=$SECONDS limit mark token watch_pid row_status timed_out
    blocked=''
    blocked_here=''
    skip_reason=''
    row_own=1
    limit="$(ceiling "$name")"
    mark="$SETUP/timed-out-$name"
    # This row's own token (windows.ps1 read a list as a timeout once): a mark that is not this row's is not a timeout.
    token="$name-$$-$RANDOM-$SECONDS"
    rm -f -- "$mark"
    watchdog "$name" "$limit" "$mark" "$token" &
    watch_pid=$!
    row_status=0
    "row_$name" >>"$OUT/$name.log" 2>&1 || row_status=$?
    # A ROW THAT ENDS BEFORE ITS CEILING CANNOT READ AS TIMED OUT: the mark holds this row's token, and the time passed.
    timed_out=''
    if [ -f "$mark" ] && [ "$(cat -- "$mark")" = "$token" ] && [ $((SECONDS - started)) -ge $((limit - 5)) ]; then timed_out=1; fi
    if [ "$row_status" = 0 ] && [ -z "$timed_out" ]; then
        kill "$watch_pid" 2>/dev/null; wait "$watch_pid" 2>/dev/null
        grep -E '^(UNIT|DOCKER|UI_LAG MEASURED|ARTBOARD MEASURED|CHECKS) ' "$OUT/$name.log" || true
        if [ -n "$skip_reason" ]; then
            # Not needed by this change: said as such, and neither a pass nor a fail.
            row_verdict=SKIP; row_line="ROW $name SKIP ($skip_reason)"
        else
            row_verdict=PASS; row_line="ROW $name PASS $((SECONDS - started))$(checks_said "$name")"
            is_tracked "$name" && tracked_verdict "$name" 0 "$((SECONDS - started))"
        fi
    elif [ -n "$timed_out" ]; then
        wait "$watch_pid" 2>/dev/null
        echo "--- the end of ci-out/$name.log"
        tail -40 "$OUT/$name.log"
        row_verdict=FAIL; row_line="ROW $name FAIL $((SECONDS - started)) (timed out after $limit s)"
    elif [ -n "$blocked" ]; then
        kill "$watch_pid" 2>/dev/null; wait "$watch_pid" 2>/dev/null
        # It could not run: what it needed failed, and the words are that need's, said once in the first row that met it.
        if [ -n "$blocked_here" ]; then
            echo "--- the end of ci-out/$name.log"
            tail -40 "$OUT/$name.log"
        else
            row_own=0
        fi
        row_verdict=FAIL; row_line="ROW $name FAIL $((SECONDS - started)) (not run: $blocked)"
    else
        kill "$watch_pid" 2>/dev/null; wait "$watch_pid" 2>/dev/null
        echo "--- the end of ci-out/$name.log"
        tail -60 "$OUT/$name.log"
        if [ "$app" = ok ] && [ -f "$OUT/electron.log" ]; then
            echo "--- the end of ci-out/electron.log"
            tail -30 "$OUT/electron.log"
        fi
        grep -E '^(UNIT|DOCKER|UI_LAG MEASURED|ARTBOARD MEASURED|CHECKS) ' "$OUT/$name.log" || true
        row_verdict=FAIL; row_line="ROW $name FAIL $((SECONDS - started))"
        is_tracked "$name" && tracked_verdict "$name" "$row_status" "$((SECONDS - started))"
    fi
}

# WHETHER A ROW IS A TRACKED RED ROW (Tynn #967): it has an entry in TRACKED_RED. Asked only when the table is declared.
is_tracked() {
    declare -p TRACKED_RED >/dev/null 2>&1 || return 1
    [ -n "${TRACKED_RED[$1]+x}" ]
}

# A TRACKED RED ROW'S VERDICT (Tynn #967), from its own TRACK lines, for a row that ran to its end (a timeout or a row
# an earlier need stopped never gets here: those stay FAIL). Sets row_verdict, row_line and tracked_note.
tracked_verdict() {
    local name="$1" status="$2" secs="$3" entry check verdict reason rest r
    local -A story=() red=() held=()
    local order=() unlisted=() failed_checks=() gone=() known=() environment=()
    local lines=0
    for entry in ${TRACKED_RED[$name]}; do story["${entry%%:*}"]="${entry#*:}"; order+=("${entry%%:*}"); done
    while read -r _ check verdict reason rest; do
        lines=$((lines + 1))
        case "$verdict" in
            RED) red["$reason"]=1 ;;
            BLOCKED) held["$reason"]=1 ;;
            FAIL) failed_checks+=("$check") ;;
        esac
        if [ "$verdict" = BLOCKED ] && [ -z "${story[$reason]+x}" ] && [[ "${TRACKED_ENV:-}" == *" $reason "* ]]; then
            case " ${environment[*]} " in *" $reason "*) ;; *) environment+=("$reason") ;; esac
        elif [ "$verdict" = RED ] || [ "$verdict" = BLOCKED ]; then
            if [ -z "${story[$reason]+x}" ]; then
                case " ${unlisted[*]} " in *" $reason "*) ;; *) unlisted+=("$reason") ;; esac
            fi
        fi
    done < <(grep -E '^TRACK [^ ]+ (PASS|RED|BLOCKED|FAIL)( |$)' "$OUT/$name.log")
    for r in "${order[@]}"; do
        if [ -n "${red[$r]+x}" ]; then known+=("$r ${story[$r]}")
        elif [ -n "${held[$r]+x}" ]; then known+=("$r ${story[$r]} (blocked)")
        else gone+=("$r ${story[$r]}")
        fi
    done
    tracked_note=''
    row_verdict=FAIL
    if [ "${#failed_checks[@]}" -gt 0 ]; then
        row_line="ROW $name FAIL $secs (tracked row has a failed check: ${failed_checks[*]})"
    elif [ "$lines" = 0 ] && [ "$status" != 0 ]; then
        row_line="ROW $name FAIL $secs (tracked row failed with no TRACK line)"
    elif [ "${#unlisted[@]}" -gt 0 ]; then
        row_line="ROW $name FAIL $secs (tracked row red for an unlisted reason: ${unlisted[*]})"
    elif [ "${#gone[@]}" -gt 0 ]; then
        local joined
        joined="$(printf '%s, ' "${gone[@]}")"
        row_line="ROW $name FAIL $secs (listed red reasons no longer red: ${joined%, }; delete them from TRACKED_RED[$name])"
    elif [ "$status" = 0 ]; then
        row_line="ROW $name FAIL $secs (tracked row exited 0 with RED checks)"
    else
        tracked_note="$(printf '%s, ' "${known[@]}")"
        tracked_note="${tracked_note%, }"
        [ "${#environment[@]}" -gt 0 ] && tracked_note="$tracked_note; blocked by the environment: ${environment[*]}"
        row_verdict=TRACKED
        row_line="ROW $name TRACKED $secs (known red: $tracked_note)"
    fi
}

run_rows() {
    local name from stall stalled
    for name in "${selected[@]}"; do
        echo "=== $name"
        machine_line "$name"
        case " calm-bar finished-call agent-narrow narrow-window narrow-words notices-narrow notices-letters approval-buttons approval-request dashboard-badge own-errors claude-tools council-change take-over-tynn computer-load agent-key-renew agent-sync tynn-tab tynn-too-old helpers local-door-break local-door files-watch chat-drafts gapp-open artboard ui-lag plan-popover dashboard-table dashboard-still pinned deck-card toolchain-remove toolchain-cli-found toolchain-offers toolchain-patch composer-page dashboard-notices alerts-awake connect-roles tynn-approvals compliance-write council-notices compliance-journey approval-cards councils-page compliance-page deployment-tab genie-mail mail-html host-update-offer chat-long-lines chat-end chat-mail tynn-board tynn-slice-page chat-activity ftq-survives-restart trust-step accounts-popover claude-accounts codex-accounts signed-out-says-so account-cards-stay usage-on-switch limit-hold account-switch-truth title-bar-calm panel-notices sound-picker sound-cues esc-unsend question-maximize question-visuals question-window-fills file-at-line kept-files repo-files-foot app-mcp question-note-images question-draft-kept site-panel site-panel-locked browser-process safe-mode hang renderer-crash quit-keeps-host stop-remembers cli-drain move-workspace move-cut host-late-ready package-fuse launcher-install client-no-host logon full-control shared-listed link-end-date who-has-access who-gets-in add-again contacts only-look title-bar-menus remote-buttons-still guest-sites guest-mail browser-workstation browser-windows remote-long-chat message-stays after-stop terminal-waits alerts-once inbox-answers account-key actions-show actions-everywhere feature-actions long-install agent-key-renew-guest agent-keys-again mail-closed machine-lock lock-this-machine cloud-never-locks phone-pages phone-start phone-pinned phone-why toolchain client-only-update host-update host-update-rollback host-update-slow-tools host-update-rollback-hung host-update-launcher-ends host-update-fails launcher-self-update migrate-single-install version-skew links machine-pages tynn-elsewhere dashboard-buttons workspace-buttons add-workspace inbox-buttons git-address inbox-narrow browser-buttons site-inside lived-in-pages files-buttons " in
            *" $name "*) reap_leftovers "$name" ;;
        esac
        from="$(now_ms)"
        needs_snapshot
        : >"$OUT/$name.log"
        run_row "$name"
        if [ "$row_verdict" = FAIL ] && [ "$row_own" = 1 ]; then
            stalled=0
            stall="$(machine_stall "$from" "$(now_ms)")" && stalled=1
            echo "$stall"
            if [ "$stalled" = 1 ] && [[ "${ONE_SHOT_ROWS:-}" == *" $name "* ]]; then
                # A ROW THAT CHANGES THE MACHINE RUNS ONCE (Tynn #967): its rerun would meet the machine it left, not the
                # one it measures. Said as INFRA, and its own verdict stands.
                local secs="${row_line#ROW "$name" FAIL }"
                echo "INFRA $name FAIL ${secs%% *}: the machine stalled during the row ($(head -1 <<<"$stall")); not run again: this row changes the machine, so a rerun would not meet the machine it measures"
                infra+=("$name (not rerun)")
            elif [ "$stalled" = 1 ]; then
                local secs="${row_line#ROW "$name" FAIL }"
                echo "INFRA $name FAIL ${secs%% *}: the machine stalled during the row ($(head -1 <<<"$stall")); running it once more on this machine"
                printf '\n=== INFRA: the machine stalled during the run above; the rerun follows\n' >>"$OUT/$name.log"
                needs_reset_failed_here
                run_row "$name"
                if [ "$row_verdict" != FAIL ]; then
                    echo "$row_line (INFRA: the first run failed during a machine stall; the rerun passed)"
                    infra+=("$name (rerun PASS)")
                    [ "$row_verdict" = TRACKED ] && tracked+=("$name ($tracked_note)")
                else
                    echo "$row_line (INFRA: the first run failed during a machine stall; the rerun failed too)"
                    infra+=("$name (rerun FAIL)")
                    failed+=("$name")
                fi
                continue
            fi
        fi
        echo "$row_line"
        [ "$row_verdict" = FAIL ] && failed+=("$name")
        [ "$row_verdict" = TRACKED ] && tracked+=("$name ($tracked_note)")
    done
    return 0
}

infra_summary() {
    if [ "${#infra[@]}" -gt 0 ]; then echo "INFRA ROWS: ${infra[*]}"; else echo "INFRA ROWS: none"; fi
}
# The tracked red rows (Tynn #967), each with its known reasons: red on purpose, and not failed.
tracked_summary() {
    if [ "${#tracked[@]}" -gt 0 ]; then echo "TRACKED ROWS: ${tracked[*]}"; else echo "TRACKED ROWS: none"; fi
}
# <<< THE ROW LOOP

run_rows

stop_app
kill "$SAMPLER_PID" 2>/dev/null
left_at_end="$(genie_processes | tr '\n' ' ')"
[ -n "${left_at_end// /}" ] && notes+=("Genie processes still alive at the end of the run: $left_at_end")
for n in "${notes[@]}"; do echo "NOTE $n"; done
infra_summary
tracked_summary
echo "CLOCK $(awk -v w0="$wall0" -v w1="$(clock_wall)" -v m0="$mono0" -v m1="$(clock_mono)" 'BEGIN { printf "the wall clock advanced %.1f s while %.1f s passed (a difference of %+.1f s)", w1 - w0, m1 - m0, (w1 - w0) - (m1 - m0) }')"
# TEST FILES THE UNIT SUITE DID NOT RUN HERE, each with its own reason: a file that runs on Windows only carries
# `// CI: WINDOWS ONLY (<reason>)` (test/ci-windows-only-files.test.ts holds that), and scripts/ci/windows.ps1 runs it.
while IFS= read -r line; do
    [ -n "$line" ] || continue
    file="${line%%:*}"
    reason="${line#*WINDOWS ONLY (}"
    reason="${reason%)*}"
    echo "NOT RUN ON LINUX ${file} (${reason})"
done < <(grep -rH '^// CI: WINDOWS ONLY (' test --include='*.test.ts' --include='*.test.tsx' | sort)
if [ "${#failed[@]}" -gt 0 ]; then
    echo "FAILED ROWS: ${failed[*]}"
    echo "CI LINUX FAIL"
    exit 1
fi
echo "CI LINUX PASS"
