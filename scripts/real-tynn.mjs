/**
 * A REAL TYNN ON THE SAME TEST MACHINE, for the rows whose Tynn is a stand-in otherwise (Tynn #1292, #1293). Not a row itself.
 * GENIE_REAL_TYNN names a JSON file: `url`, `token` (this machine's pairing token there), and for a row that needs something only a
 * person does on Tynn, `tynn` (its folder) and `act` (a PHP script that does it, by name).
 */
import { spawnSync } from 'node:child_process';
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
