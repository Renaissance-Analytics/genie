/**
 * ACCEPTANCE: THE AWS AND GOOGLE PROGRAMS, INSTALLED FOR REAL (Tynn #752). On a test machine, with the product's own class and real effects:
 * the vendors' own addresses, Amazon's real signature (its archive's on Linux, its installer's on Windows), Google's real sums, the real unpack.
 *
 *   1. a file changed on its way is refused, and nothing of it is left;
 *   2. installed: it runs, says the version that was asked for, and is the one a sign-in starts;
 *   3. the installed program understands the question Genie asks it, and nobody is signed in;
 *   4. its row says it is current, and Update changes nothing.
 *
 * Usage (on the test machine, from the repo): GENIE_TEST_MACHINE=1 npx tsx scripts/acceptance-cloud-programs.ts
 * What the AWS CLI does with a profile: scripts/acceptance-aws-profile.ts (Tynn #1462).
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CloudPlace, CloudTool } from '../src/core/cloud-accounts.js';
import { CloudPrograms, type CloudProgramPorts } from '../src/main/cloud-programs.js';
import { cloudProgramStarter, cloudSignedIn } from '../src/main/cloud-sign-in.js';
import { httpFetchOver, nodePhpVersionsFs } from '../src/main/php-versions.js';
import { readAuthenticode } from '../src/main/tailscale-cli.js';
import { execFileRunner } from '../src/main/toolchain-runner.js';
import { unzip } from '../src/main/unzip.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') { console.error('refusing: this installs programs; test machines only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
const results: boolean[] = [];
const check = (ok: boolean, label: string, detail = ''): void => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  :: ${detail.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`); };
const PLACES: Readonly<Record<CloudTool, CloudPlace>> = {
    'aws-cli': { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' }, gcloud: { kind: 'vertex', project: 'example-project', region: 'us-east5' },
};

async function main(): Promise<void> {
    const base = mkdtempSync(join(tmpdir(), 'genie-cloud-')), root = join(base, 'cloud'), fs = nodePhpVersionsFs(), live = httpFetchOver(fetch);
    mkdirSync(root, { recursive: true });
    const real: CloudProgramPorts = {
        platform: process.platform, arch: process.arch, root, systemRoot: process.env['SystemRoot'] ?? 'C:/Windows', localAppData: process.env['LOCALAPPDATA'], fs,
        run: (binary, args, options) => execFileRunner(binary, args, { timeoutMs: options?.timeoutMs ?? 30 * 60_000, ...(options?.env ? { env: options.env } : {}) }),
        fetchBytes: live.bytes, fetchText: live.text, unzip,
        signature: async (file) => { const said = await readAuthenticode(file); console.log(`    Windows says of ${file.split(/[^\w.-]/).at(-1)}: ${said.status}, ${said.subject}`); return said; },
        progress: (step) => { if (step) console.log(`    … ${step}`); },
    };
    // One byte in the middle of what is unpacked or run; Amazon's signature file stays as it is.
    const changed = new CloudPrograms({ ...real, fetchBytes: async (url) => {
        const got = await live.bytes(url);
        if (!got.ok || url.endsWith('.sig')) return got;
        const body = Uint8Array.from(got.body), at = body.length >> 1;
        body[at] = body[at]! ^ 1;
        return { ok: true, body };
    } });
    const programs = new CloudPrograms(real);
    // Neither may find a sign-in of this machine's.
    const parent = { ...process.env, AWS_CONFIG_FILE: undefined, HOME: base, USERPROFILE: base, CLOUDSDK_CONFIG: join(base, 'google') };
    for (const tool of ['aws-cli', 'gcloud'] as const) {
        console.log(`${tool}: a file changed on its way`);
        const refused = await changed.install(tool, true);
        check(refused.kind === 'not-installed', 'refused', refused.kind === 'not-installed' ? refused.reason : refused.kind);
        check(fs.list(root).length === 0 && programs.own(tool === 'aws-cli' ? 'aws' : 'gcloud') === null, 'nothing of it is left, and nothing would be started', fs.list(root).join(', '));

        console.log(`${tool}: installed`);
        const from = Date.now(), done = await programs.install(tool, true);
        check(done.kind === 'installed' && done.version !== null, 'installed, and it says the version that was asked for', done.kind === 'installed' ? `${done.version} in ${Math.round((Date.now() - from) / 1000)} s` : 'reason' in done ? done.reason : done.kind);
        const own = programs.own(tool === 'aws-cli' ? 'aws' : 'gcloud');
        check(own !== null, 'a sign-in starts this one', own?.join(' ') ?? 'none');
        const state = await cloudSignedIn(PLACES[tool], 'Example', cloudProgramStarter((binary) => programs.own(binary)), parent, 120_000);
        check(state.state === 'signed-out' && (tool === 'gcloud' || /no AWS profile named example-work/.test(state.reason)), 'asked as Genie asks it, it says nobody is signed in', state.state === 'ready' ? 'ready' : `${state.state}: ${state.reason}`);
        const row = await programs.status(tool);
        check(row !== null && row.installed !== null && row.installed === row.latest, 'its row says it is current', JSON.stringify(row));
        const again = await programs.update(tool);
        check(again.kind === 'unchanged' && programs.own(tool === 'aws-cli' ? 'aws' : 'gcloud') !== null, 'Update changes nothing and it is still there', JSON.stringify(again));
        for (const step of fs.list(root)) if (step.startsWith('.new-')) check(false, 'nothing half-done is left', step);
        rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); mkdirSync(root, { recursive: true });
    }
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    console.log(`${results.filter(Boolean).length} of ${results.length} passed`);
    process.exit(results.length === 14 && results.every(Boolean) ? 0 : 1);
}
main().catch((error: unknown) => { console.error('FAIL  it broke:', error); process.exit(1); });
