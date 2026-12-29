import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ProviderAccountHome } from '../src/core/accounts.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { SpawnHostClient } from '../src/main/spawn-host-client.js';
import type { SpawnFrame } from '../src/main/spawn-host-protocol.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import { TerminalHost, type TerminalOptions } from '../src/main/terminal-host.js';

/**
 * TAKE OVER IS THE ACTIVE ACCOUNT'S (Tynn #1183, issue #852). Its agents run in the account's own folder; the TUI ran in the default
 * one, so the person worked on another account. Folders are fixtures; nothing is spawned.
 */
const OWN = '/genie/accounts/claude/own', NEXT = '/genie/accounts/claude/next';
const account = (over: Partial<ProviderAccountHome> = {}): ProviderAccountHome => ({ provider: 'claude', home: '/home/fixture/.claude', legacy: false, ...over });

function world(first: ProviderAccountHome, mcp = true, prepareAccount?: (opened: number) => void) {
    const opened: TerminalOptions[] = [], closed: string[] = [];
    let active = first, exit: (id: string, code: number) => void = () => {};
    const host = new TakeOverHost({
        accountFor: () => active,
        terminals: {
            open: ((o: TerminalOptions) => { opened.push(o); return { id: `term_${opened.length}` }; }) as never,
            close: ((id: string) => { closed.push(id); return true; }) as never,
            onData: () => () => {},
            onExit: ((l: typeof exit) => { exit = l; return () => {}; }) as never,
        },
        openWindow: () => {},
        ...(prepareAccount ? { prepareAccount: () => prepareAccount(opened.length) } : {}),
        ...(mcp ? { mcp: () => ({ mcpUrl: 'http://127.0.0.1:4242/mcp', token: 'tok' }) } : {}),
    });
    const agent = (provider: 'claude' | 'codex' = 'claude') => agentRecord({ id: mintAgentId(), workspaceId: 'fixture', provider, name: 'fixture' });
    return { host, opened, closed, agent, use: (a: ProviderAccountHome) => { active = a; }, exit: (id: string) => exit(id, 0) };
}

describe('Take Over opens the TUI as the active account', () => {
    it('in its own folder, beside Genie\'s own variables', () => {
        const w = world(account({ configDir: OWN }));
        expect(w.host.start(w.agent(), '/work', 'claude')).toMatchObject({ ok: true });
        expect(w.opened[0]!.env).toMatchObject({ CLAUDE_CONFIG_DIR: OWN, GENIE_MCP_TOKEN: 'tok' });
    });
    it('with no Genie server too', () => {
        const w = world(account({ configDir: OWN }), false);
        w.host.start(w.agent(), '/work', 'claude');
        expect(w.opened[0]!.env).toEqual({ CLAUDE_CONFIG_DIR: OWN });
    });
    it('the account active at the click: after a switch, the new one', () => {
        const w = world(account({ configDir: OWN }));
        w.host.start(w.agent(), '/work', 'claude');
        w.use(account({ configDir: NEXT }));
        w.host.start(w.agent(), '/work', 'claude');
        expect(w.opened.map((o) => o.env!.CLAUDE_CONFIG_DIR)).toEqual([OWN, NEXT]);
    });
    it('its folder is made ready first, with the settings that follow a switch (Tynn #1182); the default account\'s is never touched', () => {
        const asked: number[] = [];
        const w = world(account({ configDir: OWN }), true, (opened) => asked.push(opened));
        w.host.start(w.agent(), '/work', 'claude');
        expect(asked).toEqual([0]);
        w.use(account());
        w.host.start(w.agent(), '/work', 'claude');
        expect(asked).toEqual([0]);
    });
    it('CONTROL: the default account, and another provider, name no folder', () => {
        const w = world(account());
        w.host.start(w.agent(), '/work', 'claude');
        w.use(account({ provider: 'codex', home: '/home/fixture/.codex' }));
        w.host.start(w.agent('codex'), '/work', 'codex');
        for (const o of w.opened) expect(Object.keys(o.env!).filter((k) => /CONFIG_DIR|CODEX_HOME/i.test(k))).toEqual([]);
        expect(w.opened).toHaveLength(2);
    });
});

describe('a Take Over on somebody’s cloud (Tynn #752)', () => {
    const cloud = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2', models: { opus: 'example.opus-1' } } as const;
    it('is that account’s, as its agents are, and nothing Genie itself was started with says who pays', () => {
        process.env['ANTHROPIC_API_KEY'] = 'made-up';
        process.env['AWS_SECRET_ACCESS_KEY'] = 'made-up';
        try {
            const w = world(account({ configDir: OWN, cloud }));
            w.host.start(w.agent(), '/work', 'claude');
            const { env, without } = w.opened[0]!;
            expect(env).toMatchObject({ CLAUDE_CONFIG_DIR: OWN, GENIE_MCP_TOKEN: 'tok', CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'example-work', AWS_REGION: 'us-west-2', ANTHROPIC_DEFAULT_OPUS_MODEL: 'example.opus-1' });
            expect(without).toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY']));
            for (const name of without!) expect(Object.keys(env!)).not.toContain(name);
        } finally { delete process.env['ANTHROPIC_API_KEY']; delete process.env['AWS_SECRET_ACCESS_KEY']; }
    });
    it('does not open where they cannot be taken away, and says so; a CONTROL account opens there', async () => {
        process.env['CLAUDE_CODE_USE_VERTEX'] = '1';
        try {
            const sent: SpawnFrame[] = [];
            const client = new SpawnHostClient({ entry: 'never-forked.js', link: { send: (f) => sent.push(f) } });
            // The terminals' process of an older Genie: it is ready, and does not say that it takes variables away.
            client.linkFrame({ kind: 'event', channel: 'host.ready', payload: { pid: 1, protocol: 2 } });
            const up = client.linkUp(), list = sent.find((f) => f.kind === 'call' && f.method === 'pty.list') as Extract<SpawnFrame, { kind: 'call' }>;
            client.linkFrame({ kind: 'result', id: list.id, ok: true, value: [] });
            await up;
            let active = account({ configDir: OWN, cloud });
            const host = new TakeOverHost({ accountFor: () => active, terminals: new TerminalHost(client.ptyPort()), openWindow: () => {} });
            const { agent } = world(active), opens = () => sent.filter((f) => f.kind === 'call' && f.method === 'pty.open').length;
            expect(host.start(agent(), '/work', 'claude')).toMatchObject({ ok: false, reason: expect.stringMatching(/^Take Over did not open: .*somebody else.*Quit Genie/) });
            expect([opens(), host.openIn(OWN)]).toEqual([0, 0]);
            active = account({ configDir: OWN });
            expect(host.start(agent(), '/work', 'claude')).toMatchObject({ ok: true });
            expect(opens()).toBe(1);
        } finally { delete process.env['CLAUDE_CODE_USE_VERTEX']; }
    });
    it('CONTROL: any other account keeps what Genie was started with', () => {
        const w = world(account({ configDir: OWN }));
        w.host.start(w.agent(), '/work', 'claude');
        expect(w.opened[0]!.without).toBeUndefined();
    });
});

describe('that folder is in use while the window is open', () => {
    it('counted per folder, until the TUI ends or its window closes', () => {
        const w = world(account({ configDir: OWN }));
        w.host.start(w.agent(), '/work', 'claude');
        w.host.start(w.agent(), '/work', 'claude');
        w.use(account());
        w.host.start(w.agent(), '/work', 'claude');
        expect([w.host.openIn(OWN), w.host.openIn(NEXT)]).toEqual([2, 0]);
        w.exit('term_1');
        expect(w.host.openIn(OWN)).toBe(1);
        w.host.windowClosed('term_2');
        expect(w.host.openIn(OWN)).toBe(0);
    });
    it('the host asks it: Sign out and remove counts it, and a Take Over waits for a sign-in in that folder', () => {
        const host = readFileSync(fileURLToPath(new URL('../src/main/genie-host.ts', import.meta.url)), 'utf8');
        expect(host).toContain('takeOversIn: (configDir) => takeOverHost.openIn(configDir),');
        expect(host).toMatch(/heldNow: \(record\) => providerHold\.words\(record\.provider\) \?\? takeOverSignInWords\(accounts\.activeFor\(record\.provider\), \(dir\) => claudeSignIns\.busy\(dir\) \|\| codexSignIns\.busy\(dir\)\)/);
    });
});
