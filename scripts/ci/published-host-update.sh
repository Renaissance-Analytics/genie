#!/usr/bin/env bash
# THE PUBLISHED PROGRAMS' OWN HOST UPDATE, on the Linux test VM: published-host-update.ps1's twin (it says what the cases
# and their arguments are). Not a row of the gate. A job file writes the cases, one per line, and runs it in the session:
#
#   echo '--launcher published --cli due --phases incident,upgrade --candidate candidate' > ci-published.txt
#   bash scripts/ci/published-host-update.sh
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
if [ "$(id -un)" != genie ] && [ "${GENIE_TEST_MACHINE:-}" != 1 ]; then echo 'not a test machine'; exit 2; fi
export GENIE_TEST_MACHINE=1
# The desktop is Hyprland; without this word Electron looks for an X server (linux.sh's take_session_display).
export XDG_SESSION_TYPE="${XDG_SESSION_TYPE:-wayland}"
[ "$XDG_SESSION_TYPE" = tty ] && export XDG_SESSION_TYPE=wayland
mkdir -p ci-out/setup
if grep -qE 'release/tracks/packages|standin' ci-published.txt; then
    bash scripts/ci/linux.sh --only package-tracks
    [ -f release/tracks/build.txt ] || { echo 'PUBLISHED: no candidate was built'; exit 1; }
else
    bash scripts/ci/linux.sh --only deps
fi
if grep -q -- '--launcher standin' ci-published.txt; then
    # The commit the tag launcher-v2026.12.18-2 names. Built as release.yml builds it, but for the key.
    commit=e0e5300fb8bc90f66c80977aaf2a94cf0ba59cec
    mkdir -p release/standin
    curl -fsSL "https://github.com/Renaissance-Analytics/genie/archive/$commit.tar.gz" | tar -xz -C release/standin || exit 1
    export PATH="$HOME/.cargo/bin:$PATH"
    ( cd "release/standin/genie-$commit/native/launcher" \
        && GENIE_TRACK_BUILD=2026.12.18-2 GENIE_MANIFEST_PUBLIC_KEYS="$(cat "$OLDPWD/ci-out/setup/THROWAWAY-manifest-public-key.txt")" \
            cargo build --locked --release --bin genie ) > ci-out/setup/standin-build.log 2>&1
    built=$?
    echo "PUBLISHED: the STAND-IN launcher, source $commit, built with a throwaway key: exit $built"
    [ "$built" = 0 ] || { tail -30 ci-out/setup/standin-build.log; exit 1; }
    cp "release/standin/genie-$commit/native/launcher/target/release/genie" release/standin/genie
fi
docker info >/dev/null 2>&1 || sudo -n systemctl start docker || echo 'no Docker engine could be started here'
failed=0; n=0
while IFS= read -r case <&3; do
    [ -n "$case" ] || continue
    n=$((n + 1)); t=$SECONDS
    # shellcheck disable=SC2086 # the case is the row's arguments
    node scripts/published-host-update-row.mjs ${case/--launcher standin/--launcher release/standin/genie} > "ci-out/published-$n.log" 2>&1 </dev/null
    code=$?
    cat "ci-out/published-$n.log"
    [ "$code" = 0 ] || failed=$((failed + 1))
    echo "PUBLISHED CASE $n exit $code in $((SECONDS - t)) s: $case"
done 3< ci-published.txt
echo "PUBLISHED: $((n - failed)) of $n cases passed"
[ "$failed" = 0 ]
