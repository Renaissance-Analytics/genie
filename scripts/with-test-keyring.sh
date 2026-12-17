#!/usr/bin/env bash
# CI: an unlocked Secret Service on this session bus, then the command. A test word for a throwaway keyring.
#
# A KEYRING OF THIS RUN ONLY (beta.68 release gate 1217-061100-948601; test/with-test-keyring-own.test.ts). The daemon used
# to start under the user's own control socket ($XDG_RUNTIME_DIR/keyring) and keyrings (~/.local/share/keyrings), and this
# script exec'd the row, so the daemon was never ended. The next row's `--unlock` found the one an earlier row left, on a
# session bus that had gone: its host said "keychain: ready" and every write failed ("Secret Service: no result found").
# Now the daemon has a control directory and keyrings made for this run, and it ends when the row does.
set -eu
dir="$(mktemp -d /tmp/genie-test-keyring-XXXXXX)"
mkdir -p "$dir/control" "$dir/data"
end_keyring() {
    pkill -f -- "--control-directory=$dir/control" 2>/dev/null || true
    rm -rf "$dir"
}
trap end_keyring EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP
eval "$(printf 'ci-keyring' | XDG_DATA_HOME="$dir/data" gnome-keyring-daemon --unlock --components=secrets --control-directory="$dir/control")"
export GNOME_KEYRING_CONTROL
set +e
"$@"
code=$?
exit "$code"
