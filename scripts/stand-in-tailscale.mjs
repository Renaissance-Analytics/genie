/**
 * A MACHINE THAT LISTENS FOR AN ADDRESS, with no tailnet (Tynn #1078, #1351). Not a row itself, and for test machines only: Genie
 * takes a direct connection, a device's by PIN, on its tailnet address or the loopback, as the `tailscale` program says. This one
 * says the loopback. Asked for before the Genies start, since they inherit it.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

export const ADDRESS = 'ws://127.0.0.1:7421/genie';
/** What a phone opens there. */
export const PHONE_PAGE = 'http://127.0.0.1:7421/mobile';
const TAILNET = JSON.stringify({ BackendState: 'Running', Self: { TailscaleIPs: ['127.0.0.1'] }, Peer: {} });

/** `out`: where the Windows program is made. Give back `remove()`, for the end of the run. */
export function standInTailscale(out) {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') throw new Error('refused: test machines only');
    if (process.platform !== 'win32') {
        const folder = mkdtempSync(join(tmpdir(), 'tailscale-stand-in-')), file = join(folder, 'tailscale');
        writeFileSync(file, `#!/bin/sh\n[ "$1" = status ] || exit 1\necho '${TAILNET}'\n`);
        chmodSync(file, 0o755);
        process.env.PATH = `${folder}${delimiter}${process.env.PATH ?? ''}`;
        return { remove: () => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }) };
    }
    if (existsSync('C:/Program Files/Tailscale')) throw new Error('refused: this machine has a Tailscale of its own');
    // Genie looks for the program in Program Files alone, where the person this runs as may not write: both Genies are given this one there (two-genies-relay.mjs).
    const exe = join(out, 'tailscale.exe'), source = join(out, 'tailscale.cs');
    writeFileSync(source, `class T { static int Main(string[] a) { if (a.Length == 0 || a[0] != "status") return 1; System.Console.WriteLine(${JSON.stringify(TAILNET)}); return 0; } }`);
    const made = spawnSync('C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe', ['/nologo', `/out:${exe}`, source], { encoding: 'utf8' });
    if (made.status !== 0) throw new Error(`the stand-in was not made: ${made.stdout} ${made.stderr}`);
    process.env.STAND_IN_TAILSCALE = exe;
    return { remove: () => {} };
}
