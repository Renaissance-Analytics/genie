import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * EVERY ROW'S TEST KEYRING IS ITS OWN, AND ENDS WITH IT (beta.68 release gate 1217-061100-948601; repro 1217-073445-b6d42e).
 * scripts/with-test-keyring.sh started gnome-keyring-daemon under the VM user's real control socket ($XDG_RUNTIME_DIR/keyring)
 * and real keyrings (~/.local/share/keyrings), then exec'd the row, so the daemon was never ended. A daemon an earlier row
 * left (connect-roles, Tynn #893) was found again through that socket by the next row, on a session bus that no longer
 * existed: the next row's host said "keychain: ready", and every write failed ("Secret Service: no result found"). The
 * token a PIN pairing minted was not kept, the host never listed the machine as paired, and host-update-offer's window
 * could not come back after its host restarted (checks 5, 5b, 5c), in shard order only.
 *
 * So the wrapper gives its daemon a control directory and keyrings made for this run, does not exec (it must outlive the
 * row to end the daemon), and ends the daemon when the row ends.
 */
const script = readFileSync(join(__dirname, '..', 'scripts', 'with-test-keyring.sh'), 'utf8');
const code = script.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

describe('with-test-keyring.sh: a keyring of this run only', () => {
    it('starts the daemon with a control directory of its own, made for this run', () => {
        expect(code).toMatch(/mktemp -d/);
        expect(code).toMatch(/gnome-keyring-daemon[^\n]*--control-directory[= ]"?\$/);
    });
    it('keeps its keyrings in this run\'s directory, never the user\'s ~/.local/share/keyrings', () => {
        expect(code).toMatch(/XDG_DATA_HOME="?\$[^\n]*gnome-keyring-daemon/);
    });
    it('does not exec the row: it outlives it, to end the daemon', () => {
        expect(code).not.toMatch(/^\s*exec\s/m);
    });
    it('ends the daemon and removes its directory when the row ends, however it ends', () => {
        expect(code).toMatch(/trap\s+[^\n]*EXIT/);
        expect(code).toMatch(/kill\b/);
        expect(code).toMatch(/rm -rf/);
    });
    it('still hands the row an unlocked keyring on its session bus (GNOME_KEYRING_CONTROL exported)', () => {
        expect(code).toMatch(/--unlock/);
        expect(code).toMatch(/export GNOME_KEYRING_CONTROL/);
    });
});
