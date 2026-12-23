/**
 * A SMALL FAKE GITHUB FOR THE COMPLIANCE ROWS (Tynn #511, #521), over real TLS: it says which repo is public, on a test
 * sign-in, and knows nothing else. The host reaches it as it would the real one, through HTTPS_PROXY (a local CONNECT proxy
 * that lets api.github.com through and nothing more), and trusts its CA through SSL_CERT_FILE.
 *
 * LINUX ONLY: on Windows a host trusts what is in the machine's certificate store, which a test user cannot add to.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
/** What a proxy variable of the test machine could be called: none of them may win over the fake's. */
const PROXY_NAMES = ['https_proxy', 'NO_PROXY', 'no_proxy', 'HTTP_PROXY', 'http_proxy'];

/** Genie's own record of a GitHub sign-in, with its token in this session's keyring. */
export async function signInToGithub(genieHome, token) {
    mkdirSync(genieHome, { recursive: true });
    writeFileSync(join(genieHome, 'github.json'), JSON.stringify({ version: 1, state: 'signed-in', login: 'example', name: null, source: 'sign-in' }), { mode: 0o600 });
    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'github/access', { linux: { store: 'secret-service' } }).setPassword(token);
}

/**
 * `publicRepos`: owner/name of each public one; of any other it says what GitHub says of a repo the sign-in does not see.
 * `slow()`: how long an answer about a public repo takes, so that what Genie shows meanwhile can be looked at.
 */
export async function startFakeGithub({ dir, token, publicRepos, slow = () => 0 }) {
    if (process.platform !== 'linux') throw new Error('the fake GitHub is for Linux test machines');
    const isPublic = new Set(publicRepos.map((name) => `/repos/${name}`));
    const asked = [];
    const answers = (req, res) => {
        const path = (req.url ?? '/').split('?')[0];
        const reply = (status, answer) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(answer)); };
        if (req.headers.authorization !== `Bearer ${token}`) return reply(401, { message: 'Bad credentials' });
        if (path === '/user') return reply(200, { login: 'example', name: null });
        if (path === '/user/installations') return reply(200, { total_count: 0, installations: [] });
        if (path.startsWith('/repos/')) asked.push(path);
        if (isPublic.has(path)) { setTimeout(() => reply(200, { private: false }), slow()); return; }
        return reply(404, { message: 'Not Found' });
    };

    // A CA and a leaf for GitHub's API, by Genie's own builder.
    const built = join(dir, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: built, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(built).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Compliance Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['api.github.com'], notBefore, notAfter);
    const caFile = join(dir, 'ca.crt');
    writeFileSync(caFile, ca.certPem);

    const github = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, answers);
    await new Promise((r) => github.listen(0, '127.0.0.1', r));
    const proxy = createHttpServer();
    proxy.on('connect', (req, client, head) => {
        // First: also one that is refused can be reset, when a Genie stops, and that must not end the row's script.
        client.on('error', () => client.destroy());
        if (req.url !== 'api.github.com:443') { client.end('HTTP/1.1 502 Only GitHub Here\r\n\r\n'); return; }
        const up = netConnect(github.address().port, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));

    return {
        asked,
        /** The environment of a Genie that is to reach it. */
        environment(env) {
            const own = { ...env, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, SSL_CERT_FILE: caFile };
            for (const name of PROXY_NAMES) delete own[name];
            return own;
        },
        close() { for (const s of [github, proxy]) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } } },
    };
}
