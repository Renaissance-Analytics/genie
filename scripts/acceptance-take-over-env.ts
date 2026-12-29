/**
 * ACCEPTANCE: A TAKE OVER ON SOMEBODY'S CLOUD CARRIES NOBODY ELSE'S BILL (Tynn #752). On a test machine, with the REAL terminal engine in the
 * REAL spawn host (the built dist/main/spawn-host.js, forked by the host's own relay, over its own link). Genie's environment says Google Vertex
 * in a region of somebody else's; the Take Over's shell writes down the variables it has.
 *
 *   1. CONTROL: a plain terminal there has them, so they can be seen;
 *   2. the Take Over on a Bedrock account has none of them, has the account's own, and still has everything else (PATH);
 *   3. the same after the spawn host died and was started again;
 *   4. with a spawn host that does not say that it leaves variables out (an older Genie's) nothing is opened, and the words say what to do.
 *
 * Usage (on the test machine, from the repo, after the build): GENIE_TEST_MACHINE=1 npx tsx scripts/acceptance-take-over-env.ts
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ProviderAccountHome } from '../src/core/accounts.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { SpawnHostClient } from '../src/main/spawn-host-client.js';
import type { SpawnFrame } from '../src/main/spawn-host-protocol.js';
import { startSpawnRelay, type SpawnRelay } from '../src/main/spawn-relay.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import { TerminalHost } from '../src/main/terminal-host.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') { console.error('refusing: this opens terminals; test machines only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
const results: boolean[] = [];
const check = (ok: boolean, label: string, detail = ''): void => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  :: ${detail.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`); };
const WIN = process.platform === 'win32', ENTRY = resolve('dist/main/spawn-host.js'), FOREIGN = 'somewhere-else-9';
const until = async <T>(read: () => T | null, ms: number): Promise<T | null> => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) { const got = read(); if (got !== null) return got; }
    return null;
};

/** The terminals' side of genie-host: its relay, the client on its link, its terminals and its Take Overs. `older`: the spawn host's word is held back. */
async function world(older: boolean, account: ProviderAccountHome) {
    let relay: SpawnRelay | null = null, up = 0, pid = 0;
    const client: SpawnHostClient = new SpawnHostClient({ entry: '', link: { send: (frame) => relay?.send('terminals', frame) } });
    const pass = (frame: SpawnFrame): SpawnFrame => {
        if (!older || frame.kind !== 'event' || frame.channel !== 'host.ready') return frame;
        const { without: _without, ...payload } = frame.payload as Record<string, unknown>;
        return { ...frame, payload };
    };
    relay = startSpawnRelay({
        entry: ENTRY,
        send: (profile, frame) => {
            if (profile !== 'terminals') return;
            client.linkFrame(pass(frame));
            if (frame.kind === 'event' && frame.channel === 'host.ready') { pid = (frame.payload as { pid: number }).pid; void client.linkUp().then(() => { up += 1; }); }
        },
        onChildExit: (profile) => { if (profile === 'terminals') client.linkDown('it exited'); },
        log: (line) => console.log(`    ${line}`),
    });
    const terminals = new TerminalHost(client.ptyPort());
    let printed = '';
    terminals.onData((_id, data) => { printed += data; });
    const takeOver = new TakeOverHost({ accountFor: () => account, terminals, openWindow: () => {} });
    const ready = (times: number) => until(() => (up >= times ? true : null), 60_000);
    if (!(await ready(1))) throw new Error('the spawn host did not come up');
    return { relay, terminals, takeOver, ready, pid: () => pid, printed: () => printed };
}

async function main(): Promise<void> {
    if (!existsSync(ENTRY)) throw new Error(`${ENTRY} is not there: build first`);
    const base = mkdtempSync(join(tmpdir(), 'genie-env-')), script = join(base, WIN ? 'say.cmd' : 'say.sh');
    // A shell that writes down every variable it has, and ends. Its name says which one it is.
    writeFileSync(script, WIN ? '@set > "%~dp0%1.part"\r\n@move /y "%~dp0%1.part" "%~dp0%1.txt" > nul\r\n' : `env > '${base}'/"$1.part"\nmv '${base}'/"$1.part" '${base}'/"$1.txt"\n`);
    const says = (name: string) => (WIN ? `cmd.exe /d /c ${script} ${name}` : `/bin/sh ${script} ${name}`);
    /** Its variables, by the name in capitals (Windows knows no other difference), each with every value it was given. */
    const has = async (name: string): Promise<Map<string, string[]> | null> => {
        const file = join(base, `${name}.txt`), text = await until(() => (existsSync(file) ? readFileSync(file, 'utf8') : null), 30_000);
        if (text === null) return null;
        const found = new Map<string, string[]>();
        for (const line of text.split(/\r?\n/)) { const at = line.indexOf('='); if (at > 0) { const key = line.slice(0, at).toUpperCase(); found.set(key, [...(found.get(key) ?? []), line.slice(at + 1)]); } }
        return found;
    };
    const said = (env: Map<string, string[]> | null, names: readonly string[]) => (env === null ? 'nothing was written' : names.map((n) => `${n}=${env.get(n)?.join('|') ?? '(not there)'}`).join(' '));

    // Genie's own environment, as somebody's profile would set it. One name in small letters: Windows takes it for the account's own.
    const foreign: Record<string, string> = { CLAUDE_CODE_USE_VERTEX: '1', CLOUD_ML_REGION: FOREIGN, ANTHROPIC_VERTEX_PROJECT_ID: FOREIGN, AWS_ACCESS_KEY_ID: FOREIGN, [WIN ? 'aws_region' : 'AWS_REGION']: FOREIGN };
    Object.assign(process.env, foreign);
    const NAMES = Object.keys(foreign).map((name) => name.toUpperCase()), GONE = NAMES.filter((name) => name !== 'AWS_REGION');
    const account: ProviderAccountHome = { provider: 'claude', home: join(base, 'home'), legacy: false, configDir: join(base, 'account'), cloud: { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' } };
    const agent = () => agentRecord({ id: mintAgentId(), workspaceId: 'fixture', provider: 'claude', name: 'fixture' });
    const clean = (env: Map<string, string[]> | null) => env !== null && GONE.every((name) => !env.has(name)) && ![...env.values()].flat().includes(FOREIGN);
    const its = (env: Map<string, string[]> | null) => env?.get('CLAUDE_CODE_USE_BEDROCK')?.join('|') === '1' && env.get('AWS_PROFILE')?.join('|') === 'example-work' && env.get('AWS_REGION')?.join('|') === 'us-west-2' && (env.get('PATH')?.join('') ?? '') !== '';
    const SHOWN = [...NAMES, 'CLAUDE_CODE_USE_BEDROCK', 'AWS_PROFILE'];

    console.log('the spawn host of this Genie');
    const now = await world(false, account);
    try {
        now.terminals.open({ workspaceId: 'fixture', cwd: base, command: says('control'), personal: true });
        const control = await has('control');
        check(control !== null && NAMES.every((name) => control.get(name)?.includes(foreign[name] ?? FOREIGN) === true), 'CONTROL: a plain terminal has every one of them', control === null ? now.printed() : said(control, SHOWN));

        const first = now.takeOver.start(agent(), base, says('taken'), { window: false }), taken = first.ok ? await has('taken') : null;
        check(first.ok, 'the Take Over opens', first.ok ? '' : first.reason);
        check(clean(taken), 'none of them is in its shell', taken === null ? now.printed() : said(taken, SHOWN));
        check(its(taken), 'the account’s own are, once each, and so is PATH', said(taken, ['CLAUDE_CODE_USE_BEDROCK', 'AWS_PROFILE', 'AWS_REGION']));

        const before = now.pid();
        process.kill(before, 'SIGKILL');
        check(await now.ready(2) === true && now.pid() !== before, 'the spawn host died and was started again', `${before} then ${now.pid()}`);
        const second = now.takeOver.start(agent(), base, says('again'), { window: false }), again = second.ok ? await has('again') : null;
        check(second.ok && clean(again) && its(again), 'the same there', second.ok ? said(again, SHOWN) : second.reason);
    } finally { now.terminals.closeAll(); await now.relay.stop(); }

    console.log('a spawn host that does not say it leaves variables out');
    const old = await world(true, account);
    try {
        const refused = old.takeOver.start(agent(), base, says('old'), { window: false });
        check(!refused.ok && /^Take Over did not open: /.test(refused.reason) && /Quit Genie/.test(refused.reason), 'the Take Over is refused, in words', refused.ok ? 'it opened' : refused.reason);
        await new Promise((r) => setTimeout(r, 3_000));
        check(!existsSync(join(base, 'old.txt')) && old.relay.live() === 0 && old.terminals.list().length === 0, 'and nothing was started', `${old.relay.live()} running`);
        old.terminals.open({ workspaceId: 'fixture', cwd: base, command: says('plain'), personal: true });
        check((await has('plain')) !== null, 'CONTROL: a plain terminal opens there', old.printed());
    } finally { old.terminals.closeAll(); await old.relay.stop(); }
    rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}

main().catch((error: unknown) => { check(false, 'it ran to its end', error instanceof Error ? error.stack ?? error.message : String(error)); }).finally(() => {
    const passed = results.filter(Boolean).length;
    console.log(`${passed} of ${results.length} checks passed`);
    process.exit(passed === results.length && results.length === 9 ? 0 : 1);
});
