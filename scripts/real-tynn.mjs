/**
 * A REAL TYNN ON THE SAME TEST MACHINE, for the rows whose Tynn is a stand-in otherwise (Tynn #1292, #1293). Not a row itself.
 * GENIE_REAL_TYNN names a JSON file: `url`, `token` (this machine's pairing token there), and for a row that needs something only a
 * person does on Tynn, `tynn` (its folder) and `act` (a PHP script that does it, by name).
 */
import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';

export const REAL = process.env.GENIE_REAL_TYNN ? JSON.parse(readFileSync(process.env.GENIE_REAL_TYNN, 'utf8')) : null;

/** Asked under the name this Genie knows it by, and with the version this Genie itself said: a Genie that says none is refused. */
export async function askReal(method, path, body, version) {
    const sent = body ? JSON.stringify(body) : null;
    return new Promise((done, fail) => {
        const req = request(`${REAL.url}${path}`, { method, headers: { Host: 'tynn.ai', Authorization: `Bearer ${REAL.token}`, Accept: 'application/json', 'X-Forwarded-Proto': 'https', ...(version ? { 'Tynn-Version': version } : {}), ...(sent ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(sent) } : {}) } }, (res) => {
            let all = '';
            res.setEncoding('utf8').on('data', (d) => { all += d; }).on('end', () => { let json = null; try { json = JSON.parse(all); } catch { /* no JSON: said as nothing */ } done([res.statusCode, json]); });
        });
        req.on('error', fail).end(sent ?? undefined);
    });
}

/** What a person does on Tynn itself, done there. */
export function onTynn(what, ...args) {
    const r = spawnSync('php', [REAL.act, what, ...args], { cwd: REAL.tynn, encoding: 'utf8', timeout: 60_000 });
    if (r.status !== 0) throw new Error(`on Tynn: ${what} failed: ${(r.stderr || r.stdout || String(r.error)).trim().slice(-300)}`);
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
/** An authenticator app: a secret of its own, and the code of this moment (RFC 6238, 6 digits, 30 s). */
export function authenticator() {
    const secret = [...randomBytes(32)].map((b) => LETTERS[b % 32]).join('');
    const bits = [...secret].map((c) => LETTERS.indexOf(c).toString(2).padStart(5, '0')).join('');
    const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
    return {
        secret,
        code() {
            const step = Buffer.alloc(8);
            step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
            const h = createHmac('sha1', key).update(step).digest(), at = h[19] & 15;
            return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
        },
    };
}
