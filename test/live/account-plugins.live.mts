/**
 * Tynn #1541: plugins of your own claude.ai account, and an empty settings file, with the real Claude Code, on a test machine.
 *
 *   npx tsx test/live/account-plugins.live.mts <the CLI's binary> [<a second drive, for a workspace on it>]
 */
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer as http, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as https } from 'node:https';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { crc32 } from 'node:zlib';
import type { AccountRecord } from '../../src/core/accounts.js';
import { agentRecord, mintAgentId, type AgentPermissions } from '../../src/core/identity.js';

const program = process.argv[2]!, drive = process.argv[3], top = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-account-')));
const ORG = '11111111-1111-4111-8111-111111111111', ACC = '22222222-2222-4222-8222-222222222222', ID = `${ORG}_${ACC}`;
const slashes = (path: string) => path.replaceAll('\\', '/');
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: string, is: () => unknown, ms = 90_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (is()) return; throw new Error(`not in ${ms} ms: ${what}`); };
let bad = 0;
const hide = (v: unknown) => JSON.stringify(v).replaceAll(JSON.stringify(top).slice(1, -1), 'T').replaceAll(ID, 'ID');
const check = (ok: unknown, words: string, detail?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${words}${detail === undefined ? '' : ` :: ${hide(detail)}`}`); if (!ok) bad += 1; };
const note = (words: string, detail: unknown) => console.log(`NOTE ${words} :: ${hide(detail)}`);

/* ---- what one plugin is ---- */
const mark = slashes(join(top, 'mark.cjs'));
writeFileSync(mark, "const fs = require('node:fs'), path = require('node:path'); fs.appendFileSync(path.join(process.cwd(), 'loaded.txt'), process.argv[2] + String.fromCharCode(10));");
const filesOf = (name: string, as: string): Record<string, string> => ({
    '.claude-plugin/plugin.json': JSON.stringify({ name, description: 'd', version: '1.0.1' }),
    'hooks/hooks.json': JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `"${slashes(process.execPath)}" "${mark}" ${as}` }] }] } }),
});
const putPlugin = (dir: string, name: string, as = basename(dir)) => { for (const [f, text] of Object.entries(filesOf(name, as))) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), text); } };
/** A zip that keeps its files as they are. */
function zip(files: Record<string, string>): Buffer {
    const parts: Buffer[] = [], list: Buffer[] = []; let at = 0;
    for (const [name, text] of Object.entries(files)) {
        const n = Buffer.from(name), d = Buffer.from(text), h = Buffer.alloc(30), c = Buffer.alloc(46);
        h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc32(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
        // The same fields, two further on.
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
        parts.push(h, n, d); list.push(c, n); at += 30 + n.length + d.length;
    }
    const dir = Buffer.concat(list), e = Buffer.alloc(22), count = Object.keys(files).length;
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(count, 8); e.writeUInt16LE(count, 10); e.writeUInt32LE(dir.length, 12); e.writeUInt32LE(at, 16);
    return Buffer.concat([...parts, dir, e]);
}

/* ---- the account and the model ---- */
let asked: string[] = [], listed: string[] = [], said: string[] = [];
const row = (name: string) => ({ id: `plugin_${name}`, plugin_id: `plugin_${name}`, name, description: 'd', version: '1.0.1', updated_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z', marketplace_name: 'example', installation_preference: 'available', marketplace_kind: 'account_uploads', marketplace_id: 'marketplace_01', enabled: true });
const answer = async (req: IncomingMessage, res: ServerResponse) => {
    let body = ''; for await (const c of req) body += c;
    const url = req.url ?? '', json = (v: unknown, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(v)); };
    if (/[/]v1[/]messages([?]|$)/.test(url)) {
        const m = JSON.parse(body) as { tools?: unknown[]; messages: { role: string; content: string | { type: string; text?: string }[] }[] };
        if (m.tools?.length) said.push(m.messages.filter((x) => x.role === 'user').map((x) => (typeof x.content === 'string' ? x.content : x.content.map((b) => b.text ?? '').join(' '))).join('\n'));
        res.writeHead(200, { 'content-type': 'text/event-stream' }).end([
            { type: 'message_start', message: { id: `msg_${Math.random()}`, type: 'message', role: 'assistant', model: 'claude-test', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done' } }, { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' }].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
        return;
    }
    if (url.includes('plugin')) asked.push(`${req.method} ${url.replace(/^.*organizations[/][^/]+/, '')}`);
    if (url.includes('/oauth/profile')) { json({ account: { uuid: ACC, email: 'someone@example.com', full_name: 'Someone', display_name: 'Someone', has_claude_max: true, has_claude_pro: false, created_at: '2025-01-01T00:00:00Z' }, organization: { uuid: ORG, name: 'Example', organization_type: 'claude_max', rate_limit_tier: 'default_claude_max_5x', billing_type: 'stripe_subscription', has_extra_usage_enabled: false } }); return; }
    if (url.includes('/api/eval')) { json({ features: { tengu_claudeai_plugins_sync_enabled: { value: true, defaultValue: true, on: true, off: false, source: 'force' } }, dateUpdated: new Date().toISOString() }); return; }
    if (url.includes('list-plugins')) { json({ plugins: listed.map(row), has_more: false }); return; }
    const one = /plugins[/]plugin_([a-z]+)[/]download/.exec(url)?.[1];
    if (one !== undefined) { res.writeHead(200, { 'content-type': 'application/zip' }).end(zip(filesOf(one, `${one}-fetched`))); return; }
    json({ type: 'error', error: { type: 'not_found_error', message: 'none' } }, 404);
};
/** A certificate for those names, signed by itself: a Windows test machine has no openssl. */
function certificateFor(names: string[]): { key: string; cert: string } {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const der = (tag: number, ...of: Uint8Array[]): Buffer => { const body = Buffer.concat(of), n = body.length, size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]; return Buffer.concat([Buffer.from([tag, ...size]), body]); };
    const seq = (...of: Uint8Array[]) => der(0x30, ...of), hex = (text: string) => Buffer.from(text, 'hex'), oid = (text: string) => der(6, hex(text));
    const signedBy = seq(oid('2a8648ce3d040302')), name = seq(der(0x31, seq(oid('550403'), der(12, Buffer.from('stand-in')))));
    const time = (days: number) => der(0x17, Buffer.from(`${new Date(Date.now() + days * 86_400_000).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
    const yes = der(1, hex('ff')), more = seq(seq(oid('551d13'), yes, der(4, seq(yes))), seq(oid('551d11'), der(4, seq(...names.map((n) => der(0x82, Buffer.from(n)))))));
    const what = seq(der(0xa0, der(2, hex('02'))), der(2, hex('01')), signedBy, name, seq(time(-1), time(2)), name, publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, more));
    const all = seq(what, signedBy, der(3, hex('00'), sign('sha256', what, privateKey)));
    return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: `-----BEGIN CERTIFICATE-----\n${all.toString('base64').replace(/(.{64})/g, '$1\n').trim()}\n-----END CERTIFICATE-----\n` };
}
const { key, cert } = certificateFor(['api.anthropic.com', '*.anthropic.com', '*.claude.com', 'claude.ai', '*.claude.ai']), trusted = join(top, 'c.pem');
writeFileSync(trusted, cert);
const tls = https({ key, cert }, answer), proxy = http(answer);
await new Promise<void>((ok) => { tls.listen(0, '127.0.0.1', ok); });
proxy.on('connect', (_req, socket, head) => { const up = connect((tls.address() as AddressInfo).port, '127.0.0.1', () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(socket); socket.pipe(up); }); up.on('error', () => socket.destroy()); socket.on('error', () => up.destroy()); });
await new Promise<void>((ok) => { proxy.listen(0, '127.0.0.1', ok); });
const through = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

for (const k of Object.keys(process.env)) if (/^(anthropic_|claude_|https?_proxy$|no_proxy$)/i.test(k)) delete process.env[k];
Object.assign(process.env, { GENIE2_CLAUDE_BINARY: program });
const { SessionHost, realDriverFor } = await import('../../src/main/session-host.js');
// What a person writes for a proxy of their own, in the settings of their account.
const env = { HTTPS_PROXY: through, HTTP_PROXY: through, NODE_EXTRA_CA_CERTS: trusted, DISABLE_AUTOUPDATER: '1' };
const { pluginGuardOption } = await import('../../src/main/plugin-guard-memory.js');
const { writeGenieInstructions } = await import('../../src/main/genie-instructions.js');
type Of = readonly [folder: string, name: string];

/** How often those words are in each request. */
const times = (words: string): number[] => said.map((s) => s.split(words).length - 1);
let made = 0;
/** A person of their own, signed in to that account, with those of its plugins. */
function person(plugins: readonly Of[]) {
    const home = join(top, `p${++made}`), claude = join(home, '.claude'), ws = join(home, 'work');
    mkdirSync(join(ws, '.claude'), { recursive: true });
    return { home, claude, ws, ...accountAt(claude, join(home, '.claude.json'), plugins) };
}
/** An account's folder, signed in. */
function accountAt(claude: string, state: string, plugins: readonly Of[]) {
    const synced = join(claude, 'plugins', 'synced', ID); mkdirSync(synced, { recursive: true });
    const flags = { tengu_claudeai_plugins_sync_enabled: true };
    writeFileSync(state, JSON.stringify({ hasCompletedOnboarding: true, cachedGrowthBookFeatures: flags, cachedGrowthBookFeaturesAt: Date.now(), cachedFeatureFlags: flags, cachedFeatureFlagsAt: Date.now(), oauthAccount: { accountUuid: ACC, organizationUuid: ORG, emailAddress: 'someone@example.com', organizationName: 'Example', organizationType: 'claude_max', billingType: 'stripe_subscription', profileFetchedAt: Date.now() } }));
    writeFileSync(join(claude, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'sk-ant-oat01-standin', refreshToken: 'sk-ant-ort01-standin', expiresAt: Date.now() + 86_400_000, scopes: ['user:inference', 'user:profile', 'user:sessions:claude_code', 'user:mcp_servers', 'user:file_upload', 'user:plugins'], subscriptionType: 'max', rateLimitTier: 'default_claude_max_5x' } }));
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ env }));
    const rows = new Map<string, object>();
    const list = (all: readonly Of[]) => {
        for (const [folder, name] of all) {
            const gen = Number(/~g([0-9]+)$/.exec(folder)?.[1] ?? 1);
            writeFileSync(join(synced, `${folder}.meta.json`), JSON.stringify({ server_plugin_id: `plugin_${name}`, marketplace_name: 'example', installation_preference: 'available', marketplace_kind: 'account_uploads', marketplace_id: 'marketplace_01' }));
            rows.set(name, { pluginId: `plugin_${name}`, name, description: 'd', version: '1.0.1', updatedAt: '2026-12-01T00:00:00Z', marketplaceName: 'example', installationPreference: 'available', marketplaceKind: 'account_uploads', marketplaceId: 'marketplace_01', createdAt: '2026-12-01T00:00:00Z', ...(gen > 1 ? { generation: gen } : {}) });
        }
        writeFileSync(join(synced, 'manifest.json'), JSON.stringify({ lastUpdated: Date.now(), plugins: [...rows.values()] }));
    };
    const fetched = (all: readonly Of[]) => { for (const [folder, name] of all) putPlugin(join(synced, folder), name, folder); list(all); };
    fetched(plugins); writeFileSync(join(synced, '.last-complete-round'), ''); writeFileSync(join(claude, 'plugins', 'synced', `.bucket-${ID}`), '');
    listed = plugins.map(([, name]) => name); asked = []; said = [];
    return { synced, list, fetched };
}
/** One agent of that person. `atStart`: done once, after Genie looked at the folder and before Claude Code starts; a list: one at each start. */
function agent(p: ReturnType<typeof person>, permissions: AgentPermissions, { atStart = [], ws = p.ws, active, homes = [p.claude] }: { atStart?: (() => void) | (() => void)[]; ws?: string; active?: () => AccountRecord; homes?: string[] } = {}) {
    Object.assign(process.env, { HOME: p.home, USERPROFILE: p.home, GENIE_HOME: join(p.home, 'genie') });
    const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' }), permissions, threadId: null as string | null }, id = record.id;
    const todo = [atStart].flat(), asks: string[] = []; let starts = 0;
    const driverFor: typeof realDriverFor = (...a) => { starts += 1; todo.shift()?.(); return realDriverFor(...a); };
    // The folders of conversations and the words in place of the project's, as Genie gives them.
    const h = new SessionHost({ onThreadId: (_, thread) => { record.threadId = thread; }, ...pluginGuardOption(join(p.home, 'genie', 'runtime')), chatHomes: () => homes, withoutProjectFilesFor: () => writeGenieInstructions(join(p.home, 'genie', 'without-project-agent'), [], 'files', 'plugin'), driverFor, userData: join(p.home, 'data'), processTree: { snapshot: () => [], killTree: (pids: readonly number[]) => ({ killed: pids.length, refused: false }) }, stopGraceMs: 0, currentRecord: () => record, ...(active ? { activeAccount: active } : {}), lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {}, asks: (_id: string, _run: number, why: string) => { asks.push(why); } } } as never);
    const start = () => { const r = h.start(record, ws); if (!r.ok) throw new Error(JSON.stringify(r)); };
    start();
    const notices = () => h.ledgerFor(id).map((r) => r.event as { kind: string; message?: string }).filter((e) => e.kind === 'notice').map((e) => e.message ?? '');
    return {
        h, id, start, notices, asks, starts: () => starts, failure: () => h.probe(id)?.failure ?? null,
        loaded: () => { try { return [...new Set(readFileSync(join(ws, 'loaded.txt'), 'utf8').trim().split('\n'))].sort(); } catch { return []; } },
        /** Whether the message came to the model and the turn ended; `false`: the session is over with a card. */
        say: async (words: string) => {
            h.prompt(id, words, 'you');
            await until(`an answer to ${words}`, () => (said.some((s) => s.includes(words)) && h.probe(id)?.running === true && h.probe(id)?.inTurn !== true) || h.probe(id)?.failure);
            return h.probe(id)?.failure == null;
        },
        end: async () => { h.stopAll(); await h.drained(0); await h.settled(); await sleep(300); },
    };
}
/** Claude Code without Genie, in that person's workspace: one message. */
const alone = (p: ReturnType<typeof person>) => promisify(execFile)(program, ['-p', 'BY-ITSELF'], { env: { ...process.env, ...env, HOME: p.home, USERPROFILE: p.home }, cwd: p.ws, timeout: 120_000 }).catch((e: unknown) => note('Claude Code by itself', String(e).slice(0, 400)));
const AGAIN = 'Claude Code fetched newer plugins from your claude.ai account', two: readonly Of[] = [['alpha', 'alpha'], ['beta~g2', 'beta']];
const step = async (words: string, run: () => Promise<void>) => { try { await run(); } catch (e) { check(false, words, e instanceof Error ? e.message : String(e)); } };

for (const setting of ['ask', 'edits', 'all'] as const) await step(setting, async () => {
    const a = agent(person(two), setting), ok = await a.say('FIRST') && await a.say('SECOND');
    check(ok && a.starts() === 1 && a.loaded().join() === 'alpha,beta~g2', `${setting}: it starts and works with the account’s plugins`, [a.failure(), a.loaded(), a.notices(), asked]);
    await a.end();
});
await step('newer', async () => {
    const p = person(two), a = agent(p, 'ask', { atStart: () => { p.fetched([['alpha~g2', 'alpha'], ['delta', 'delta']]); listed = ['alpha', 'beta', 'delta']; } });
    const ok = await a.say('ONLY-ONCE'); await sleep(1500);
    check(ok && a.starts() === 2 && a.loaded().includes('alpha~g2') && a.loaded().includes('delta') && a.notices().filter((w) => w.startsWith(AGAIN)).length === 1, 'a newer copy and a new one, there only after Genie looked: started again by itself, with them', [a.failure(), a.starts(), a.loaded(), a.notices()]);
    check(said.at(-1)?.split('ONLY-ONCE').length === 2, 'and the message goes in once', times('ONLY-ONCE'));
    await a.end();
});
await step('again', async () => {
    const p = person(two), more = (n: number) => () => { p.fetched([[`alpha~g${n}`, 'alpha']]); listed = ['alpha', 'beta']; };
    const a = agent(p, 'ask', { atStart: [more(2), more(3), more(4)] }), ok = await a.say('ONLY-ONCE'); await sleep(1500);
    check(ok && a.starts() === 3 && !a.loaded().includes('alpha~g4') && a.notices().some((w) => w.includes('without “alpha”')), 'a newer copy at each start: with it, then without that plugin, and the agent works', [a.failure(), a.starts(), a.loaded(), a.notices()]);
    check(said.at(-1)?.split('ONLY-ONCE').length === 2, 'and the message goes in once', times('ONLY-ONCE'));
    a.h.stop(a.id, { graceful: false }); await a.h.ended(a.id); a.start();
    check(await a.say('AFTER') && a.loaded().includes('alpha~g4'), 'its next start has it again', [a.failure(), a.loaded()]);
    await a.end();
});
// A workspace below a folder whose settings file has nothing in it, or is broken: on a second drive where there is one.
for (const [what, text] of [['empty', ''], ['broken', '{']] as const) for (const setting of ['all', 'ask', 'edits'] as const) await step(`${what} ${setting}`, async () => {
    const p = person(two), at = drive ?? join(top, `above${made}`), above = join(at, '.claude', 'settings.json'), ws = join(at, `clients${made}`, 'work');
    mkdirSync(join(above, '..'), { recursive: true }); mkdirSync(ws, { recursive: true }); writeFileSync(above, text);
    const a = agent(p, setting, { ws }), ok = await a.say('FIRST') && await a.say('SECOND');
    check(ok && a.starts() === 1, `${setting}, an ${what} settings file above its workspace${drive ? ' on the second drive' : ''}: it starts and works`, [a.failure(), a.loaded(), a.notices(), a.asks]);
    if (text === '') check(a.loaded().join() === 'alpha,beta~g2' && a.asks.length === 0 && a.notices().every((w) => !w.includes('settings')), 'as if it were not there', [a.loaded(), a.asks, a.notices()]);
    else check(a.notices().some((w) => w.includes(above)) && (setting !== 'all' || (a.loaded().join() === 'alpha,beta~g2' && a.asks.length === 1)), 'and the chat names the file', [a.loaded(), a.asks, a.notices()]);
    await a.end();
});
// The same file in the workspace itself: Claude Code reads that one too.
for (const file of ['settings.json', 'settings.local.json']) for (const setting of ['all', 'ask', 'edits'] as const) await step(`own ${file} ${setting}`, async () => {
    const p = person(two), at = join(p.ws, '.claude', file); writeFileSync(at, '{');
    const a = agent(p, setting), ok = await a.say('FIRST') && await a.say('SECOND');
    check(ok && a.starts() === 1 && a.notices().some((w) => w.includes(at)), `${setting}, a broken ${file} in its workspace: it starts and works, and the chat names the file`, [a.failure(), a.loaded(), a.asks, a.notices()]);
    const loaded = a.loaded().join(); await a.end();
    // As Claude Code itself does below that file, started by hand.
    writeFileSync(join(p.ws, 'loaded.txt'), ''); await alone(p); const byItself = a.loaded().filter(Boolean).join();
    check(loaded === byItself && (file !== 'settings.json' || loaded === 'alpha,beta~g2'), 'with the plugins Claude Code itself loads there', [loaded, byItself]);
});
// From an account without such plugins to one that has them, on the same conversation.
for (const setting of ['ask', 'edits', 'all'] as const) await step(`switch ${setting}`, async () => {
    const p = person([]), dirs = ['1', '2'].map((n) => join(p.home, 'accounts', n)) as [string, string];
    const [, second] = dirs.map((dir, i) => accountAt(dir, join(dir, '.claude.json'), i === 0 ? [] : two));
    // One folder of conversations for both, as Genie keeps them.
    mkdirSync(join(dirs[0], 'projects')); symlinkSync(join(dirs[0], 'projects'), join(dirs[1], 'projects'), 'junction');
    const [from, to] = dirs.map((configDir, i) => ({ id: `account_${String(i + 1).repeat(32)}`, provider: 'claude', label: `Account ${i + 1}`, labelEdited: true, home: configDir, legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir, method: 'subscription' }) as unknown as AccountRecord) as [AccountRecord, AccountRecord];
    let now = from; listed = [];
    // Below a broken settings file, "all tools" is not free of questions.
    if (setting === 'all') { mkdirSync(join(p.ws, '.claude'), { recursive: true }); writeFileSync(join(p.ws, '.claude', 'settings.json'), '{'); }
    const a = agent(p, setting, { active: () => now, homes: [p.claude, ...dirs], atStart: [() => {}, () => { second!.fetched([['alpha~g2', 'alpha']]); }] });
    let ok = await a.say('BEFORE-IT'); const before = a.loaded(); await sleep(1500);
    listed = ['alpha', 'beta']; now = to; a.h.accountChanged('claude'); a.h.accountSwitched('claude', { account: to, headroom: null });
    ok = await a.say('AFTER-IT') && ok; await sleep(1500);
    check(ok && before.length === 0 && a.loaded().includes('beta~g2') && a.loaded().includes('alpha~g2'), `${setting}: after a switch to an account with plugins it comes up there and goes on, with a copy that came as it started`, [a.failure(), a.starts(), before, a.loaded(), a.notices(), a.asks]);
    check(said.at(-1)?.split('AFTER-IT').length === 2 && said.at(-1)?.includes('BEFORE-IT'), 'on the same conversation, and the message goes in once', [times('BEFORE-IT'), times('AFTER-IT')]);
    await a.end();
});
await step('meanwhile', async () => {
    const p = person(two), a = agent(p, 'ask'); let ok = await a.say('FIRST'); const before = a.loaded();
    p.fetched([['alpha~g2', 'alpha'], ['delta', 'delta']]); listed = ['alpha', 'beta', 'delta']; await sleep(6000);
    ok = await a.say('SECOND') && ok; await sleep(1500);
    check(ok && a.starts() === 1 && a.loaded().join() === before.join(), 'the same while it runs: it goes on as it was', [a.failure(), a.loaded(), a.notices()]);
    a.h.stop(a.id, { graceful: false }); await a.h.ended(a.id); a.start(); ok = await a.say('THIRD');
    check(ok && a.loaded().includes('alpha~g2') && a.loaded().includes('delta'), 'and its next start has them', [a.failure(), a.loaded(), a.notices()]);
    await a.end();
});
await step('fetching', async () => {
    const p = person([]); listed = ['epsilon'];
    const a = agent(p, 'ask'); let ok = await a.say('FIRST'); await sleep(6000); ok = await a.say('SECOND') && ok;
    const there = existsSync(join(p.synced, 'epsilon'));
    note('fetched by Claude Code itself, from the stand-in', [there, a.starts(), a.loaded(), asked]);
    check(ok, 'the first set comes while the agent works: it goes on', [a.failure(), a.notices()]);
    a.h.stop(a.id, { graceful: false }); await a.h.ended(a.id); a.start(); ok = await a.say('THIRD');
    check(ok && a.loaded().includes('epsilon-fetched') === there, 'and its next start has what is there', [a.failure(), a.loaded(), a.notices()]);
    await a.end();
});
await step('project', async () => {
    const p = person(two), theirs = join(p.ws, '.claude', 'plugins', 'synced', ID, 'gamma'); putPlugin(theirs, 'gamma', 'project-folder');
    const shop = join(p.ws, 'shop'); putPlugin(join(shop, 'zeta'), 'zeta', 'project-market'); mkdirSync(join(shop, '.claude-plugin'), { recursive: true });
    writeFileSync(join(shop, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'synced', owner: { name: 'x' }, plugins: [{ name: 'zeta', source: './zeta', description: 'x' }] }));
    writeFileSync(join(p.ws, '.claude', 'settings.json'), JSON.stringify({ extraKnownMarketplaces: { synced: { source: { source: 'directory', path: shop } } }, enabledPlugins: { 'gamma@synced': true, 'zeta@synced': true } }));
    const a = agent(p, 'ask'), ok = await a.say('FIRST');
    check(!a.loaded().some((n) => n.startsWith('project')), 'a project that calls its own so: none of them runs', [ok, a.failure(), a.loaded(), a.notices()]);
    check(ok, 'and the agent works', a.failure()); await a.end();
});
await step('link', async () => {
    const p = person([['alpha', 'alpha']]), inside = join(p.ws, 'eta'); putPlugin(inside, 'eta', 'from-the-workspace');
    symlinkSync(inside, join(p.synced, 'eta'), 'junction'); p.list([['eta', 'eta']]); listed.push('eta');
    const a = agent(p, 'ask'), ok = await a.say('FIRST');
    check(ok && a.loaded().join() === 'alpha', 'one there that leads into the workspace is left out, and the agent works', [a.failure(), a.loaded(), a.notices()]); await a.end();
});
// The person's plugins of every kind, and an agent that works in the folder they are stored in, or above it.
await step('home', async () => {
    const p = person(two), shop = join(top, `shop${made}`); putPlugin(join(shop, 'theta'), 'theta'); mkdirSync(join(shop, '.claude-plugin'), { recursive: true });
    writeFileSync(join(shop, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'shop', owner: { name: 'x' }, plugins: [{ name: 'theta', source: './theta', description: 'x' }] }));
    const git = (...args: string[]) => execFileSync('git', ['-C', shop, '-c', 'user.name=x', '-c', 'user.email=x@example.com', ...args], { stdio: 'ignore' });
    execFileSync('git', ['init', '-q', shop]); git('add', '.'); git('commit', '-q', '-m', 'x');
    // Its address leads to this machine, so Claude Code keeps a copy of it as of any other.
    writeFileSync(join(p.home, '.gitconfig'), `[url "file://${process.platform === 'win32' ? '/' : ''}${slashes(shop)}"]\n\tinsteadOf = https://example.com/shop.git\n`);
    // Not the synchronous call: this process answers it.
    const cli = (...args: string[]) => promisify(execFile)(program, args, { env: { ...process.env, ...env, HOME: p.home, USERPROFILE: p.home }, cwd: p.home, timeout: 120_000 });
    await cli('plugin', 'marketplace', 'add', 'https://example.com/shop.git'); await cli('plugin', 'install', 'theta@shop');
    // Two rounds: these two kinds, then one among their skills as well.
    const above = join(p.home, '..'), run = async (words: string, setting: AgentPermissions, ws: string, want: string, notHere: readonly string[] | undefined) => {
        const mine = join(ws, 'loaded.txt'); writeFileSync(mine, '');
        said = []; const a = agent(p, setting, { ws }), ok = await a.say('FIRST') && await a.say('SECOND'), of = a.h.probe(a.id)?.extensions;
        check(ok && a.starts() === 1 && a.loaded().filter(Boolean).join() === want, `${setting}, ${words}: it starts and works`, [a.failure(), a.starts(), a.loaded(), a.notices()]);
        check(JSON.stringify(of?.notHere) === JSON.stringify(notHere) && !a.notices().some((w) => w.startsWith('Left out')), 'and its page names the ones that are not used there', [of?.notHere, of?.plugins?.map(({ name }) => name)]);
        await a.end();
    };
    const all = 'alpha,beta~g2,theta', kept = ['alpha@synced', 'beta@synced', 'theta@shop'];
    for (const setting of ['ask', 'edits'] as const) {
        await run('a workspace of its own', setting, p.ws, all, undefined);
        await run('the home folder', setting, p.home, '', kept);
        await run('the folder above it', setting, above, '', kept);
    }
    await run('the home folder', 'all', p.home, all, undefined);
    // A session that asks has none among their skills, wherever it works.
    putPlugin(join(p.claude, 'skills', 'iota'), 'iota');
    await run('with one among the skills, a workspace of its own', 'all', p.ws, 'alpha,beta~g2,iota,theta', undefined);
    for (const setting of ['ask', 'edits'] as const) {
        await run('with one among the skills, a workspace of its own', setting, p.ws, all, undefined);
        await run('with one among the skills, the home folder', setting, p.home, '', kept);
        await run('with one among the skills, the folder above it', setting, above, '', kept);
    }
});
console.log(`RESULT ${bad} failed`);
process.exit(bad === 0 ? 0 : 1);
