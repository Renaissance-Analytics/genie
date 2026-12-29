// Read the Electron fuses back from a PACKAGED Genie binary and assert the two that matter:
//   - EnableNodeCliInspectArguments is DISABLED (a shipped client does not take the Node inspector command-line
//     arguments), and
//   - RunAsNode stays ENABLED (the host and the spawn/session/plugin runners run Electron as Node; it must not be off).
// A green electron-builder packaging run with `electronFuses` set does not, by itself, prove the bytes landed in the
// binary a person installs — this reads them out of that binary, the way @electron/fuses writes them.
//
// Usage: node scripts/ci/check-fuses.mjs <path-to-packaged-electron-binary>
// The fuse wire: a sentinel string, then a version byte, a length byte, then one byte per fuse — '0' disabled, '1'
// enabled, 'r' removed. Fuse order is FuseV1Options: RunAsNode=0, EnableCookieEncryption=1,
// EnableNodeOptionsEnvironmentVariable=2, EnableNodeCliInspectArguments=3, …
import { readFileSync } from 'node:fs';

const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const RUN_AS_NODE = 0;
const ENABLE_NODE_CLI_INSPECT_ARGUMENTS = 3;

const binary = process.argv[2];
if (!binary) {
    console.error('usage: node scripts/ci/check-fuses.mjs <packaged electron binary>');
    process.exit(2);
}

const bytes = readFileSync(binary);
const at = bytes.indexOf(Buffer.from(SENTINEL, 'latin1'));
if (at < 0) {
    console.error(`FAIL no fuse sentinel in ${binary} — not a fused Electron binary`);
    process.exit(1);
}
const wireStart = at + SENTINEL.length;
const version = bytes[wireStart];
const length = bytes[wireStart + 1];
const fuses = bytes.subarray(wireStart + 2, wireStart + 2 + length);
const state = (i) => String.fromCharCode(fuses[i]);

const inspect = state(ENABLE_NODE_CLI_INSPECT_ARGUMENTS);
const runAsNode = state(RUN_AS_NODE);
console.log(`fuse wire v${version}, ${length} fuses: RunAsNode=${runAsNode} EnableNodeCliInspectArguments=${inspect}`);

const problems = [];
if (inspect !== '0') problems.push(`EnableNodeCliInspectArguments is '${inspect}', expected '0' (disabled)`);
if (runAsNode === '0') problems.push(`RunAsNode is disabled — the host runs Electron as Node and needs it ENABLED`);

if (problems.length > 0) {
    console.error(`FAIL ${problems.join('; ')}`);
    process.exit(1);
}
console.log('OK the packaged client does not take the Node inspector command-line arguments, and still runs as Node for the host');
