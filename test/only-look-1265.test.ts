import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { onlyLook, onlyLookWords } from '../src/core/only-look.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { BATON_EVENT, inMemoryPair, parseMessage, type ClientTransport, type PreAuth, type WireMessage } from '../src/core/remote-protocol.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { SHELL_WRITES } from '../src/renderer/Shell.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * WHO MAY ONLY LOOK (Tynn #1265): a read-only link, a window set to View at the host, and a machine where changes are blocked, for
 * everybody, the owner's own devices too (Tynn #1355). The host refuses each of their changes (proved here for every action a window can send), and the window knows
 * the same from what the host told it, so it offers none.
 */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');

describe('who may only look', () => {
    it('a read-only link, one on View, and a machine where changes are blocked', () => {
        expect(onlyLook({ readonly: true })).toBe('link');
        expect(onlyLook({ viewOnly: true })).toBe('view');
        expect(onlyLook({ locked: true })).toBe('locked');
    });

    it('the link is said first: it stays whatever is chosen at the host', () => {
        expect(onlyLook({ readonly: true, viewOnly: true, locked: true })).toBe('link');
        expect(onlyLook({ viewOnly: true, locked: true })).toBe('view');
    });

    it('CONTROL: this machine’s own window and Control may act', () => {
        expect(onlyLook(null)).toBeNull();
        expect(onlyLook(undefined)).toBeNull();
        expect(onlyLook({ connected: true, readonly: false, viewOnly: false, locked: false })).toBeNull();
    });

    it('nothing is said of a machine that is not connected', () => {
        expect(onlyLook({ connected: false, viewOnly: true, readonly: true, locked: true })).toBeNull();
    });

    it('each says why, and names the machine', () => {
        expect(onlyLookWords('link', 'studio')).toBe('This link only reads: you can look, not change anything.');
        expect(onlyLookWords('view', 'studio')).toBe('studio set you to View: you can look, not change anything.');
        expect(onlyLookWords('locked', 'studio')).toBe('Changes are blocked on studio: you can look, not change anything, until somebody there allows them again.');
        expect(onlyLookWords('view', null)).toBe('The other machine set you to View: you can look, not change anything.');
    });
});

/** Every action a window can send, from its type: one added later is asked about here with no change to this test. */
const kinds = [...new Set([...source('src/renderer/features.ts').split('export type FeatureAction =')[1]!.matchAll(/\bkind: '([\w.-]+)'/g)].map((m) => m[1]!))];

describe('the host refuses each action of one that may only look', () => {
    let dir: string, devices: DeviceStore, host: RemoteHost, acted: unknown[], doors: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void>, news: Array<(channel: string, payload: unknown) => void>, dial: (pre: PreAuth) => Promise<(method: string, ...args: unknown[]) => Promise<WireMessage>>;
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie2-only-look-'));
        let n = 0;
        acted = [];
        doors = [];
        news = [];
        devices = await DeviceStore.open(dir, { now: () => 1_000_000, random: () => `tok${n++}` });
        const api: HostApi = {
            invoke: async (method, args) => { if (method === 'features.act') acted.push(args[0]); return { ok: true }; },
            onEvent: (cb) => { news.push(cb); return () => {}; }, workspaceOfAgent: () => 'tynn', workspaceOfTerminal: () => 'tynn', workspacePaths: () => ({ tynn: '/w/tynn' }),
        };
        host = new RemoteHost({
            api, hostName: 'studio', baton: new Baton(), pins: new PairingPins({ now: () => 1_000_000 }), devices, confirm: allowEveryPairing,
            transport: { onConnection: (cb) => { doors.push(cb); return () => {}; } }, now: () => 1_000_000,
        });
        dial = async (pre) => {
            const pair = inMemoryPair();
            for (const cb of doors) cb({ ...pair.server, remoteAddress: `relay:${pre.label}`, preAuth: pre });
            return caller(pair.client, pre.label);
        };
    });
    afterEach(async () => { await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

    async function caller(t: ClientTransport, label: string) {
        const answers = new Map<number, (m: WireMessage) => void>();
        let welcomed: (m: WireMessage) => void = () => {};
        const welcome = new Promise<WireMessage>((r) => { welcomed = r; });
        t.onMessage((text) => {
            const r = parseMessage(text);
            if (!r.ok) throw new Error(r.reason);
            if (r.message.kind === 'welcome') welcomed(r.message);
            else if (r.message.kind === 'result') answers.get(r.message.id)?.(r.message);
        });
        t.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' }, label }));
        await welcome;
        let id = 0;
        return (method: string, ...args: unknown[]) => new Promise<WireMessage>((resolve) => { id += 1; answers.set(id, resolve); t.send(JSON.stringify({ kind: 'call', id, method, args })); });
    }
    const guest = (over: Partial<PreAuth> = {}): PreAuth => ({ label: 'wren', isOwner: false, workspaceId: null, readonly: false, ...over });

    it('the list is the whole list', () => {
        expect(kinds.length).toBeGreaterThan(120);
        expect(kinds).toEqual(expect.arrayContaining(['mail.list', 'settings.set', 'deck.answer', 'plugins.setNetworkAllowed']));
    });

    it.each([
        ['on View, the whole workstation', guest(), 'view'], ['on View, one workspace', guest({ workspaceId: 'tynn' }), 'view'],
        ['a read-only link to the workstation', guest({ readonly: true }), null], ['a read-only link to one workspace', guest({ readonly: true, workspaceId: 'tynn' }), null],
        ['a locked machine', guest(), 'lock'],
        ['a locked machine, on a device of its owner', guest({ isOwner: true }), 'lock'],
    ] as const)('%s: every kind, and nothing reaches Genie', async (_who, pre, how) => {
        const call = await dial(pre);
        if (how === 'view') host.setMode(pre.label, 'view');
        if (how === 'lock') host.lock();
        await settle();
        const taken: string[] = [];
        for (const kind of kinds) {
            const r = await call('features.act', { kind, workspaceId: 'tynn' });
            if ((r as { ok?: boolean }).ok !== false) taken.push(kind);
        }
        expect(taken).toEqual([]);
        expect(acted).toEqual([]);
    });

    describe('View is taken off at the host (its own word on who drives)', () => {
        const settled = async () => { for (let i = 0; i < 20; i += 1) await settle(); };
        /** A real window of `label`, and how often it asked to drive. */
        async function open(label: string) {
            const pair = inMemoryPair(), asked = { takes: 0 };
            for (const cb of doors) cb({ ...pair.server, remoteAddress: `relay:${label}`, preAuth: guest({ label }) });
            const client = { ...pair.client, send: (text: string) => { if ((JSON.parse(text) as { method?: string }).method === 'baton.take') asked.takes += 1; pair.client.send(text); } };
            const remote = connectRemote(client, { kind: 'relay' }, label, { drive: true });
            await settled();
            return { remote, asked, drives: () => remote.state().driving };
        }

        it('somebody else is driving: they keep it', async () => {
            const wren = await open('wren');
            host.setMode('wren', 'view');
            await settled();
            const finch = await open('finch');
            expect(finch.drives()).toBe(true);
            host.setMode('wren', 'control');
            await settled();
            expect([finch.drives(), wren.drives()]).toEqual([true, false]);
            wren.remote.close(); finch.remote.close();
        });

        it('control given up by the person is not taken back by other news; View taken off does it', async () => {
            const wren = await open('wren');
            expect(wren.drives()).toBe(true);
            await wren.remote.releaseBaton();
            const before = wren.asked.takes;
            // Who drives is told again, for reasons that are not this window's: another person's mode, a lock and its end.
            host.setMode('finch', 'view');
            host.setMode('finch', 'control');
            host.lock();
            host.unlock();
            for (const tell of news) tell('snapshot', { agents: [] });
            await settled();
            expect([wren.drives(), wren.asked.takes]).toEqual([false, before]);
            host.setMode('wren', 'view');
            await settled();
            expect(wren.asked.takes).toBe(before);
            host.setMode('wren', 'control');
            await settled();
            expect([wren.drives(), wren.asked.takes]).toEqual([true, before + 1]);
            wren.remote.close();
        });

        it('two windows of one person: one drives, and neither takes it from the other', async () => {
            const one = await open('wren'), two = await open('wren');
            host.setMode('wren', 'view');
            await settled();
            const before = [one.asked.takes, two.asked.takes];
            host.setMode('wren', 'control');
            await settled();
            expect([one.drives(), two.drives()], 'the first to ask').toEqual([true, false]);
            expect([one.asked.takes - before[0]!, two.asked.takes - before[1]!], 'each asks once at most').toEqual([1, 1]);
            expect([one.remote.state().lastRefusal, two.remote.state().lastRefusal], 'and nobody is shown a refusal').toEqual([null, null]);
            await settled();
            expect([one.drives(), two.drives()], 'and it stays so').toEqual([true, false]);
            one.remote.close(); two.remote.close();
        });
    });

    it('CONTROL: with Control of the workstation the same call goes through', async () => {
        const call = await dial(guest());
        await call('baton.take');
        expect(await call('features.act', { kind: 'settings.set', key: 'theme', value: 'light' })).toMatchObject({ ok: true });
        expect(acted).toHaveLength(1);
    });
});

describe('what a window sends by itself', () => {
    async function window(over: Record<string, unknown>) {
        const pair = inMemoryPair();
        const sent: string[] = [];
        pair.server.onMessage((text) => { sent.push((JSON.parse(text) as { method?: string }).method ?? ''); });
        const remote = connectRemote(pair.client, { kind: 'relay' }, 'wren', { drive: true });
        pair.server.send(JSON.stringify({ kind: 'welcome', connectionId: 'c1', host: 'studio', isOwner: false, workspaceId: null, ...over }));
        await settle();
        return { remote, sent, tell: async (payload: object) => { pair.server.send(JSON.stringify({ kind: 'event', channel: BATON_EVENT, payload })); await settle(); } };
    }

    it.each([['on View', { viewOnly: true }], ['read-only', { readonly: true }], ['locked', { locked: true }]] as const)('%s: showing an agent and typing ask nothing of the host', async (_who, over) => {
        const w = await window(over);
        if ('locked' in over) await w.tell({ driver: null, mine: false, locked: true, by: null });
        w.remote.bridge.openAgent('agent_a');
        void w.remote.bridge.agents.typing!('agent_a', 'hello', 'w1');
        await settle();
        expect(w.sent).not.toContain('openAgent');
        expect(w.sent).not.toContain('agents.typing');
        w.remote.close();
    });

    it('CONTROL: with Control both are sent, and again after View is taken off', async () => {
        const w = await window({ viewOnly: true });
        await w.tell({ driver: null, mine: true, locked: false, by: null });
        w.remote.bridge.openAgent('agent_a');
        void w.remote.bridge.agents.typing!('agent_a', 'hello', 'w1');
        await settle();
        expect(w.sent).toEqual(expect.arrayContaining(['openAgent', 'agents.typing']));
        w.remote.close();
    });

    describe('View is taken off at the host (the window)', () => {
        const takes = (sent: readonly string[]) => sent.filter((m) => m === 'baton.take').length;
        const nobody = { driver: null, mine: false, locked: false, by: null };

        it('it drives again by itself, once, so its controls are not refused', async () => {
            const w = await window({ viewOnly: true });
            await w.tell({ ...nobody, viewOnly: true });
            expect(takes(w.sent), 'on View it does not ask').toBe(0);
            await w.tell(nobody);
            expect(takes(w.sent)).toBe(1);
            await w.tell(nobody);
            expect(takes(w.sent), 'only as View is taken off').toBe(1);
            w.remote.close();
        });

        it('somebody else is driving: it asks for nothing', async () => {
            const w = await window({ viewOnly: true });
            await w.tell({ ...nobody, driver: 'finch' });
            expect(takes(w.sent)).toBe(0);
            w.remote.close();
        });

        it('the machine is locked: it asks for nothing', async () => {
            const w = await window({ viewOnly: true });
            await w.tell({ ...nobody, locked: true });
            expect(takes(w.sent)).toBe(0);
            w.remote.close();
        });
    });
});

/** Handlers of ShellProps that a window that may only look keeps: they read, or change this window alone. */
const LOCAL = [
    'onChatWindowLines', 'onChatRetryEarlier', 'onBrowserBounds', 'onNavigate', 'onDismissAlert', 'onFailureShown', 'onCloseChat', 'onDiscardDraft', 'onOpenAgent', 'onChatAgent', 'onOpenBrowser',
    'onOpenSiteInYourBrowser', 'onToggleFilesPin', 'onPopOutFiles', 'onBringBackFiles', 'onDismissDockNotice', 'onDismissTakeOver', 'onDismissWorkspaceGone', 'onFilesDirtyChange', 'onOpenPalette', 'onSelectRow', 'onOpenConnectOther',
    'onReloadGitRepos', 'onCancelTynnPick', 'onCancelAddGit', 'onCancelAdd', 'onLater',
    // It is in front: this window forgets that it was asked for (terminal-in-front-1821.test.tsx: nothing is sent, and its ask stays).
    'onTerminalShown',
];
/** Handlers that change something and stay, because what draws them turns its own control off (only-look-ui-1265.test.tsx). */
const OFF_IN_PLACE = ['onFeature', 'onSend', 'onAnswerApproval', 'onAnswerDeckItem', 'onPreviewFromGit', 'onConfirmAddGit', 'onGitGithub', 'onPickTynnProject', 'onRetryAdd', 'onConfirmAddTynn', 'onConfirmAdd'];

it('every handler the shell takes is on one of the three lists', () => {
    const shell = source('src/renderer/Shell.tsx');
    const props = shell.slice(shell.indexOf('export interface ShellProps {'), shell.indexOf('\n}\n', shell.indexOf('export interface ShellProps {')));
    const handlers = [...props.matchAll(/^ {4}(on[A-Z]\w*)\??:/gm)].map((m) => m[1]!);
    expect(handlers.length).toBeGreaterThan(60);
    const writes: readonly string[] = SHELL_WRITES ?? [];
    const known = [...writes, ...LOCAL, ...OFF_IN_PLACE];
    expect(handlers.filter((h) => !known.includes(h)), 'add it to SHELL_WRITES, or here if it only reads').toEqual([]);
    expect(new Set(known).size, 'on one list only').toBe(known.length);
});
