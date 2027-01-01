#!/usr/bin/env bash
# vm-launcher-install-linux.sh - THE LAUNCHER INSTALLS GENIE, ON LINUX (Tynn #1058 L3; the row launcher-install, linux.sh).
# In a test VM only. As a person on a fresh machine does it (the spec: "the person runs the launcher binary once"), in a
# home of its own under ci-out, inside the Hyprland session:
#
#   1. the downloaded launcher's setup window (direction C, WebKitGTK; `genie setup --from <packages>`): choose, installing
#      and ready, each photographed (grim), Install and Open Genie pressed with Return. The launcher, the client, the
#      browser and the host land in ~/.local/share/genie/<track>/<build>, each verified against its signed manifest, with
#      ~/.local/bin/genie and the desktop entry pointing at the launcher;
#   2. the installed launcher takes over and opens Genie: the host from its own folder, then the client window, which
#      ADOPTS that host (never starts or replaces one); the host's supervisor is ready in the host's folder; the desktop
#      entry run again asks the running launcher; a screenshot of Genie running (grim);
#   2b. all three from the launcher (scripts/launcher-launch-check.mjs): the host from its folder, a client window attached
#      to the launcher, and the Genie Browser opened from the tray's "Open Genie Browser", started by the launcher, its
#      window on screen; the host and the client unchanged after it. Screenshots launch-{2,3,4}-*-linux.png;
#   3. the client-only profile, in another home: the client and the browser, no host folder, no host;
#   4. a package with one flipped byte installs nothing (in a third home), with the launcher's words;
#   5. `genie uninstall` stops the host gracefully and removes the programs, the link and the desktop entry; the data root stays.
#
# Needs the package-tracks row's release/tracks/packages and its throwaway key. Prints `### launcher-install=PASS|FAIL <why>`.
set -uo pipefail
ROOT="$(pwd)"
OUT="$ROOT/ci-out/launcher-install"
# The person's homes (install trees, hundreds of MB, with links) live OUTSIDE ci-out, which is fetched: ci-out holds logs,
# screenshots and status JSON only (item 1126-110558-adb0a2 fetched 783 MB of a home and its tar failed on the links).
HOMES="$(cd "$ROOT/.." && pwd)/launcher-install-homes"
PKG="$ROOT/release/tracks/packages"
KEY="$ROOT/ci-out/setup/THROWAWAY-manifest-public-key.txt"
fail() { echo "### launcher-install=FAIL $*"; cleanup; exit 1; }

# >>> SAME HOST (Tynn #801)
# Is the process with this pid still the host this row started? A pid alone is not a process: the kernel hands a stopped
# host's pid to the next process. Its start time (field 22 of /proc/<pid>/stat, clock ticks since boot) tells them apart.
# Not the exe link: once the uninstall removes the programs it reads "... (deleted)" while the host may still run.
proc_start() { local s; s="$(cat "/proc/$1/stat" 2>/dev/null)" || return 1; s="${s##*) }"; set -- $s; echo "${20}"; }
same_host() { [ -n "$2" ] && [ "$(proc_start "$1")" = "$2" ]; }
# <<< SAME HOST
pids_started=()
cleanup() {
    local p
    [ -n "${HOMES:-}" ] && [ "$HOMES" != / ] || return 0
    for p in "${pids_started[@]}"; do kill -9 "$p" 2>/dev/null || true; done
    pkill -9 -f "$HOMES/" 2>/dev/null || true
    # What the person's homes said, kept in ci-out (logs only, never the install trees); then the homes go.
    local h
    for h in "$HOMES"/*/; do
        [ -d "$h" ] || continue
        mkdir -p "$OUT/logs/$(basename "$h")"
        cp "$h"/.genie/logs/*.log "$h"/.genie/runtime/lifecycle.log "$OUT/logs/$(basename "$h")/" 2>/dev/null || true
    done
    rm -rf "$HOMES"
}

take_session() {
    local env_now line name
    env_now="$(systemctl --user show-environment 2>/dev/null || true)"
    for name in XDG_SESSION_TYPE XDG_CURRENT_DESKTOP XDG_SESSION_DESKTOP WAYLAND_DISPLAY DISPLAY HYPRLAND_INSTANCE_SIGNATURE DBUS_SESSION_BUS_ADDRESS; do
        line="$(grep -m1 "^$name=" <<<"$env_now" || true)"
        [ -n "$line" ] && export "$name=${line#*=}"
    done
}
take_session
[ -n "${WAYLAND_DISPLAY:-}" ] && [ -S "${XDG_RUNTIME_DIR:-/nonexistent}/$WAYLAND_DISPLAY" ] || fail "no Hyprland session: WAYLAND_DISPLAY='${WAYLAND_DISPLAY:-}'"
ls "$PKG"/*.manifest.json.sig >/dev/null 2>&1 || fail "no signed packages in $PKG: see the package-tracks row"
[ -s "$KEY" ] || fail "no throwaway key at $KEY: see the package-tracks row"
BUILD="$(cat "$ROOT/release/tracks/build.txt")"
DOWNLOADED="$ROOT/release/tracks/trees/launcher/genie"
[ -x "$DOWNLOADED" ] || fail "no launcher at $DOWNLOADED"

rm -rf "$OUT" "$HOMES"; mkdir -p "$OUT" "$HOMES"
fresh_home() { local h="$HOMES/$1"; mkdir -p "$h/Downloads"; chmod 700 "$h"; cp "$DOWNLOADED" "$h/Downloads/genie"; chmod 755 "$h/Downloads/genie"; echo "$h"; }
as_person() { local h="$1"; shift; env -u XDG_DATA_HOME -u XDG_CONFIG_HOME -u GENIE_HOME -u GENIE_CODE_ROOT HOME="$h" "$@"; }

# --- 1. setup: the launcher's window (direction C), as a person on a fresh machine meets it ------------------------------
H="$(fresh_home both)"
CODE="$H/.local/share/genie"
SETUP_LOG="$OUT/setup.log"
echo "--- 1. the downloaded launcher's setup window installs Genie ($BUILD) into $H"
# GENIE_LAUNCHER_TRAY_PROBE=1: the installed launcher (which inherits it) answers launcher.trayAct, so step 2b chooses the
# tray's "Open Genie Browser" as a click does (tray::act). Only this home's launcher has it; a person's never does.
# GENIE_LAUNCHER_TICK_PROBE=1 (Tynn #788): the installed launcher's model changes on every 2 s tick (a host's agent count,
# the pad's detail), as a busy machine's does, so step 2b's 12 s watch of the tray panel and the launch pad sees them
# redrawn; a window that comes apart when it is redrawn is caught, not only one that came apart before its photograph.
as_person "$H" env GENIE_LAUNCHER_TRAY_PROBE=1 GENIE_LAUNCHER_TICK_PROBE=1 setsid "$H/Downloads/genie" setup --from "$PKG" >"$SETUP_LOG" 2>&1 </dev/null &
pids_started+=($!)
wait_for() { local what="$1" secs="$2" i; for i in $(seq 1 "$secs"); do grep -q "$what" "$SETUP_LOG" 2>/dev/null && return 0; sleep 1; done; return 1; }
# Keys as a person's keyboard sends them (wtype: the Wayland virtual-keyboard protocol) to the focused window, which is the
# setup window Hyprland focused when it opened. (`hyprctl dispatch` is evaluated as Lua on this Hyprland: item 1126-094349-6c2f68.)
if ! command -v wtype >/dev/null 2>&1; then
    sudo -n pacman -S --needed --noconfirm wtype >"$OUT/pacman-wtype.log" 2>&1 || sudo -n pacman -Sy --needed --noconfirm wtype >>"$OUT/pacman-wtype.log" 2>&1 || { tail -20 "$OUT/pacman-wtype.log"; fail 'wtype could not be installed: no way to press a key in the setup window'; }
fi
press_return() { wtype -k Return >>"$OUT/keys.log" 2>&1; }
command -v grim >/dev/null 2>&1 || fail 'grim is not on this machine: no visual proof'
# The setup window as Hyprland has it (Tynn #1532): at its own size, whole, and clear of the desktop's bars.
stands_clear() {
    local said
    said="$(node -e '
        const ask = (w) => JSON.parse(require("node:child_process").execFileSync("hyprctl", ["-i", "0", "-j", w], { encoding: "utf8" }));
        const c = ask("clients").find((x) => x.title === "Set up Genie");
        const m = ask("monitors").find((x) => x.id === c?.monitor);
        const [l, t, r, b] = m?.reserved ?? [0, 0, 0, 0];
        const ok = !!c && !!m && c.size[0] < 700 && c.at[0] >= m.x + l && c.at[1] >= m.y + t && c.at[0] + c.size[0] <= m.x + m.width / m.scale - r && c.at[1] + c.size[1] <= m.y + m.height / m.scale - b;
        console.log(JSON.stringify({ at: c?.at, size: c?.size, reserved: m?.reserved }));
        process.exit(ok ? 0 : 1);
    ')" || fail "the setup window does not stand clear of the desktop's bar at its own size: $said"
    echo "  PASS the setup window stands at its own size, clear of the desktop's bar: $said"
}
wait_for 'setup: choose' 60 || { cat "$SETUP_LOG"; fail 'the setup window did not open within 60 s'; }
sleep 3
stands_clear
grim "$OUT/launcher-setup-choose-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-choose-linux.png"
# Install (the button the page focuses): a fresh computer gets the client, the browser and the host.
press_return
wait_for 'setup: installing' 20 || { cat "$SETUP_LOG" "$OUT/keys.log"; hyprctl clients >"$OUT/clients.txt" 2>&1; grim "$OUT/launcher-setup-no-install-linux.png"; fail 'Install was not pressed (Return to the setup window)'; }
sleep 1.5
grim "$OUT/launcher-setup-installing-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-installing-linux.png"
wait_for 'setup: \(ready\|failed\)' 300 || { cat "$SETUP_LOG"; fail 'the install did not finish within 5 minutes'; }
grep -q 'setup: failed' "$SETUP_LOG" && { grim "$OUT/launcher-setup-failed-linux.png"; cat "$SETUP_LOG"; fail "the setup window says the install failed: $(grep -m1 'setup: failed' "$SETUP_LOG")"; }
sleep 2.5
grim "$OUT/launcher-setup-ready-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-ready-linux.png"
press_return
wait_for 'setup: open' 20 || { cat "$SETUP_LOG"; fail 'Open Genie was not pressed'; }
cat "$SETUP_LOG"

for t in launcher client browser host; do
    [ -f "$CODE/$t/$BUILD/.complete" ] && [ -f "$CODE/$t/$BUILD/manifest.json.sig" ] || fail "$t $BUILD is not complete in $CODE/$t"
done
# Installed, every part carries Genie's licence and the notices (Tynn #1202): the files of this tree, byte for byte.
for f in LICENSE NOTICE; do
    for at in "launcher/$BUILD/$f" "client/$BUILD/resources/$f" "browser/$BUILD/$f" "host/$BUILD/$f"; do
        cmp "$ROOT/$f" "$CODE/$at" || fail "the installed $at is not this Genie's $f"
        echo "INSTALLED $at"
    done
done
for at in "launcher/$BUILD:launcher/" "client/$BUILD/resources:" "host/$BUILD:"; do
    cmp "$ROOT/build/third-party/${at#*:}THIRD-PARTY-NOTICES" "$CODE/${at%%:*}/THIRD-PARTY-NOTICES" || fail "the installed ${at%%:*} has not this build's third-party notices"
    echo "INSTALLED ${at%%:*}/THIRD-PARTY-NOTICES"
done
for f in LICENSE.electron.txt LICENSES.chromium.html resources/runtime/LICENSE.caddy.txt; do
    [ -s "$CODE/host/$BUILD/$f" ] || fail "the installed host has no $f"
    echo "INSTALLED host/$BUILD/$f"
done
[ "$(readlink "$H/.local/bin/genie")" = "$CODE/launcher/$BUILD/genie" ] || fail "~/.local/bin/genie does not point at the installed launcher ($(readlink "$H/.local/bin/genie"))"
ENTRY="$H/.local/share/applications/genie.desktop"
[ -f "$ENTRY" ] || fail "no desktop entry"
sed 's/^/    /' "$ENTRY"
EXEC="$(grep -m1 '^Exec=' "$ENTRY" | sed 's/^Exec=//; s/ %u$//')"
[ "$EXEC" = "$H/.local/bin/genie" ] || fail "the desktop entry runs '$EXEC', not the launcher"
as_person "$H" "$EXEC" status --json >"$OUT/status-installed.json" || fail "genie status failed"
cat "$OUT/status-installed.json"; echo
grep -q '"profile":"both"' "$OUT/status-installed.json" || fail 'the profile is not both'
for t in client browser host; do
    node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(s.tracks[process.argv[2]]&&s.tracks[process.argv[2]].verified===true?0:1)' "$OUT/status-installed.json" "$t" || fail "$t does not verify after the install"
done

# --- 2. Genie open: the installed launcher took over from the downloaded one ----------------------------------------
echo "--- 2. Genie opened by the installed launcher"
LIFE="$H/.genie/runtime/lifecycle.log"
linked=''
for _ in $(seq 1 120); do
    linked="$(grep -m1 -E 'agent host (adopted|started|replaced) pid=' "$LIFE" 2>/dev/null || true)"
    [ -n "$linked" ] && break
    sleep 1
done
[ -n "$linked" ] || { tail -40 "$OUT/launcher.log"; tail -40 "$H/.genie/logs/genie-host.log" 2>/dev/null; tail -40 "$H/.genie/logs/genie-client.log" 2>/dev/null; tail -30 "$LIFE" 2>/dev/null; fail 'the client window never linked to a host within 120 s'; }
echo "the client: $linked"
[[ "$linked" == *"agent host adopted pid="* ]] || fail "the client did not ADOPT the launcher's host: $linked"
as_person "$H" "$EXEC" status --json >"$OUT/status-running.json"
cat "$OUT/status-running.json"; echo
HOST_PID="$(node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(s.host.running?s.host.pid:"")' "$OUT/status-running.json")"
[ -n "$HOST_PID" ] || fail 'the launcher says no host is running'
HOST_EXE="$(readlink "/proc/$HOST_PID/exe")"
HOST_START="$(proc_start "$HOST_PID")"
[ -n "$HOST_START" ] || fail "could not read the start time of genie-host (pid $HOST_PID)"
[ "$HOST_EXE" = "$CODE/host/$BUILD/genie-host" ] || fail "genie-host runs from '$HOST_EXE', not its own folder $CODE/host/$BUILD"
echo "genie-host pid $HOST_PID runs from $HOST_EXE"
CLIENT_EXE=''
for p in $(pgrep -f "$CODE/client/$BUILD/genie-client" || true); do CLIENT_EXE="$(readlink "/proc/$p/exe" 2>/dev/null)"; [ -n "$CLIENT_EXE" ] && break; done
[ "$CLIENT_EXE" = "$CODE/client/$BUILD/genie-client" ] || fail "no genie-client runs from $CODE/client/$BUILD (found '$CLIENT_EXE')"
echo "the client runs from $CLIENT_EXE"
# Ready, as a Linux host says it: it serves its socket and its three spawn hosts are up. (prism-acp's supervisor is a
# Windows Job Object: prepareGenieSupervisor() returns null elsewhere, so "containment ready" is Windows-only; the
# Windows row checks it.)
HLOG="$H/.genie/logs/genie-host.log"
ready=''
for _ in $(seq 1 60); do
    if grep -q "serving $H/.genie/runtime/host.sock" "$HLOG" 2>/dev/null && [ "$(grep -cE 'spawn host ready pid=[0-9]+ profile=(terminals|processes|supervised)' "$HLOG" 2>/dev/null)" -ge 3 ]; then ready=yes; break; fi
    sleep 1
done
[ -n "$ready" ] || { tail -40 "$HLOG"; fail "genie-host did not say it serves its socket with its three spawn hosts ready within 60 s"; }
grep -q 'containment unready' "$LIFE" && fail "genie-host says its containment is not ready: $(grep -m1 'containment unready' "$LIFE")"
ready="serves $H/.genie/runtime/host.sock; spawn hosts: $(grep -oE 'profile=[a-z]+' "$HLOG" | sort -u | tr '\n' ' ')"
echo "genie-host: $ready"
grep -q 'started by the launcher' "$LIFE" || fail 'the client did not say the launcher started it'
LAUNCHER_PID="$(node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(s.launcher.running?s.launcher.pid:"")' "$OUT/status-running.json")"
[ -n "$LAUNCHER_PID" ] && [ "$(readlink "/proc/$LAUNCHER_PID/exe")" = "$CODE/launcher/$BUILD/genie" ] || fail "the running launcher is not the installed one (pid '$LAUNCHER_PID', $(readlink "/proc/$LAUNCHER_PID/exe" 2>/dev/null))"
pids_started+=("$LAUNCHER_PID")
# The desktop entry again (a second click): it asks the running launcher for a window, and exits.
as_person "$H" timeout 30 "$EXEC" >"$OUT/second-open.log" 2>&1 || { cat "$OUT/second-open.log"; fail 'the desktop entry, run again, did not ask the running launcher'; }
# Nothing of the single-app install: no copy under ~/.genie/host (the launcher's host IS P6-1's copy, made at build time).
[ ! -d "$H/.genie/host" ] || fail "a host copy was made under ~/.genie/host: $(ls "$H/.genie/host")"
# THE VISUAL PROOF: Genie's window, as the person sees it, after a launcher install.
sleep 12
if command -v grim >/dev/null 2>&1; then
    grim "$OUT/genie-running-linux.png" && echo "SCREENSHOT $OUT/genie-running-linux.png" || fail 'grim could not take the screenshot'
else
    fail 'grim is not on this machine: no visual proof'
fi

# --- 2b. all three from the launcher: the host, a client window attached to it, and the Genie Browser from the tray ------
echo "--- 2b. the launcher's host, its client window and the Genie Browser from the tray, side by side"
# Tynn #788: the tray panel and the launch pad are each watched 12 s, every frame judged, while the launcher's model
# changes every tick (GENIE_LAUNCHER_TICK_PROBE, given to the launcher at step 1).
export GENIE_ROW_WATCH_MS="${GENIE_ROW_WATCH_MS:-12000}"
node "$ROOT/scripts/launcher-launch-check.mjs" --code "$CODE" --data "$H/.genie" --build "$BUILD" --launcher "$CODE/launcher/$BUILD/genie" --out "$OUT" 2>&1 | tee "$OUT/launch-check.log"
grep -q '^### launcher-launch=PASS' "$OUT/launch-check.log" || fail "the launcher did not launch all three: $(grep -m1 '^### launcher-launch=' "$OUT/launch-check.log" || echo 'the check said nothing')"

# --- 3. client only, in another home ---------------------------------------------------------------------------------
C="$(fresh_home client)"
echo "--- 3. the client-only profile ($C)"
as_person "$C" "$C/Downloads/genie" install --profile client --from "$PKG" --yes >"$OUT/install-client.log" 2>&1 || { cat "$OUT/install-client.log"; fail 'genie install --profile client refused'; }
cat "$OUT/install-client.log"
[ -f "$C/.local/share/genie/client/$BUILD/.complete" ] && [ -f "$C/.local/share/genie/browser/$BUILD/.complete" ] || fail 'the client-only install has no client or browser'
[ ! -e "$C/.local/share/genie/host" ] || fail 'the client-only install has a host folder'
as_person "$C" "$C/.local/bin/genie" status --json | tee "$OUT/status-client.json" | grep -q '"profile":"client"' || fail 'the profile is not client'
node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(s.tracks.host?1:0)' "$OUT/status-client.json" || fail 'the client-only state points at a host'
echo

# --- 3b. the setup window on a computer that has no host: it says so, installs, and brings none (Tynn #1801) ------------
K="$(fresh_home kept)"
echo "--- 3b. the setup window where this computer was installed without a host ($K)"
mkdir -p "$K/.local/share/genie"; chmod 700 "$K/.local/share/genie"
node -e 'const fs=require("fs");const s=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));s.tracks={};fs.writeFileSync(process.argv[2],JSON.stringify(s))' "$C/.local/share/genie/state.json" "$K/.local/share/genie/state.json"
SETUP_LOG="$OUT/setup-kept.log"
as_person "$K" setsid "$K/Downloads/genie" setup --from "$PKG" >"$SETUP_LOG" 2>&1 </dev/null &
KEPT_PID=$!
pids_started+=("$KEPT_PID")
wait_for 'setup: choose' 60 || { cat "$SETUP_LOG"; fail 'the setup window did not open where there is no host'; }
sleep 3
grim "$OUT/launcher-setup-no-host-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-no-host-linux.png"
press_return
wait_for 'setup: \(ready\|failed\)' 300 || { cat "$SETUP_LOG"; fail 'the install without a host did not finish within 5 minutes'; }
sleep 2.5
grim "$OUT/launcher-setup-no-host-ready-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-no-host-ready-linux.png"
cat "$SETUP_LOG"
kill "$KEPT_PID" 2>/dev/null || true
[ -f "$K/.local/share/genie/client/$BUILD/.complete" ] || fail 'the setup window installed no client'
[ ! -e "$K/.local/share/genie/host" ] || fail 'the setup window brought a host to a computer that has none'
grep -q '"profile": *"client"' "$K/.local/share/genie/state.json" || fail 'what this computer was installed as did not stay'
echo "  PASS the setup window keeps a computer without a host as it is"

# --- 4. a tampered package: the setup window says so in words, with a way forward, and installs nothing ----------------
T="$(fresh_home tampered)"
echo "--- 4. one changed byte in the browser's package, through the setup window"
node "$ROOT/scripts/ci/tamper-package.mjs" "$PKG" "$ROOT/release/tracks/trees" "$HOMES/tampered-packages" || fail 'the tampered package set could not be made'
SETUP_LOG="$OUT/setup-tampered.log"
as_person "$T" setsid "$T/Downloads/genie" setup --from "$HOMES/tampered-packages" >"$SETUP_LOG" 2>&1 </dev/null &
TAMPER_PID=$!
pids_started+=("$TAMPER_PID")
wait_for 'setup: choose' 60 || { cat "$SETUP_LOG"; fail 'the setup window did not open for the tampered packages'; }
sleep 2
press_return
wait_for 'setup: failed' 120 || { cat "$SETUP_LOG"; fail 'the tampered package did not fail'; }
sleep 2.5
stands_clear
grim "$OUT/launcher-setup-failed-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-failed-linux.png"
# By keyboard alone (Tynn #1777): Tab to Show details, the page saying where the focus is, and Return opens them.
for _ in 1 2 3 4 5 6; do
    wtype -k Tab >>"$OUT/keys.log" 2>&1; sleep 0.5
    [ "$(grep 'setup: the focus is on' "$SETUP_LOG" | tail -1)" = 'setup: the focus is on show-details' ] && break
done
[ "$(grep 'setup: the focus is on' "$SETUP_LOG" | tail -1)" = 'setup: the focus is on show-details' ] || { cat "$SETUP_LOG"; fail 'Tab does not reach Show details'; }
grim "$OUT/launcher-setup-keys-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-keys-linux.png"
press_return; sleep 1
grim "$OUT/launcher-setup-keys-details-linux.png" && echo "SCREENSHOT $OUT/launcher-setup-keys-details-linux.png"
cat "$SETUP_LOG"
grep -q 'do not match its signed manifest' "$SETUP_LOG" || fail 'the refusal does not say why in the launcher'"'"'s words'
kill "$TAMPER_PID" 2>/dev/null || true
left="$(find "$T/.local/share/genie" -mindepth 2 -maxdepth 2 -type d 2>/dev/null || true)"
[ -z "$left" ] || fail "a refused install left builds: $left"

# --- 5. uninstall ------------------------------------------------------------------------------------------------------
echo "--- 5. genie uninstall"
pkill -f "$CODE/client/" 2>/dev/null || true
as_person "$H" "$EXEC" uninstall >"$OUT/uninstall.log" 2>&1 || { cat "$OUT/uninstall.log"; fail 'genie uninstall failed'; }
cat "$OUT/uninstall.log"
for _ in $(seq 1 30); do same_host "$HOST_PID" "$HOST_START" || break; sleep 1; done
same_host "$HOST_PID" "$HOST_START" && fail "genie-host (pid $HOST_PID) still runs after the uninstall"
grep -q 'genie-host' "$H/.genie/logs/genie-host.log" 2>/dev/null || true
[ ! -e "$CODE" ] || fail 'the programs folder is still there'
[ ! -e "$H/.local/bin/genie" ] && [ ! -e "$ENTRY" ] || fail 'the link or the desktop entry is still there'
[ -d "$H/.genie" ] || fail 'the data root was removed'
cleanup
echo "### launcher-install=PASS the launcher installed the client, browser and host ($BUILD) verified, started the host from its own folder, the client window adopted it, the tray opened the Genie Browser through the launcher beside them, client-only and a tampered package behaved, and uninstall stopped the host and removed the programs"
