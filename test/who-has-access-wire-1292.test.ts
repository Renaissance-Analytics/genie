import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Baton, PairingPins } from '../src/core/remote.js';
import { capabilityOf, inMemoryPair, parseMessage, REMOTE_METHODS, RESTRICTED_CALL_CONTEXT, type CallContext, type PreAuth, type RemoteMethod, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { answerProjectJsonWrite } from '../src/main/project-json-write.js';
import { contactsOwnAnswers } from '../src/main/contacts-page.js';
import { accessOwnAnswers } from '../src/main/who-has-access.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * WHO MAY ASK WHO HAS ACCESS TO THIS MACHINE (Tynn #1292): its own window and nobody else, reading included. Held here against the
 * real RemoteHost, for each kind of connection there is. RemoteHost lets a `local` call through for every window of this computer,
 * one that shows another machine too, so the answer itself asks again where the call came from: both checks are held.
 */
/** Its contacts too (Tynn #1555): who may invite, accept and cut is held by the same two checks. */
const ACCESS = REMOTE_METHODS.filter((m) => m.startsWith('access.') || m.startsWith('contacts.'));
const ARGS: Readonly<Record<string, unknown>> = { 'access.newLink': { workspaceId: 'shop', capability: 'readonly', expiresInDays: 7 }, 'access.endLink': 'ln_1', 'access.takeAway': { id: 'sh_1', by: 'share' },
    'contacts.read': true, 'contacts.invite': { role: 'client' }, 'contacts.withdraw': 'rel_9', 'contacts.open': 'a link', 'contacts.accept': { link: 'a link', on: 'yours', whole: true }, 'contacts.decline': 'a link',
    'contacts.change': 'rel_1', 'contacts.show': 'rel_1', 'contacts.cut': 'rel_1' };
/** What follows the first argument, for the calls that take a second one. */
const MORE: Readonly<Record<string, readonly unknown[]>> = { 'contacts.change': [{ askEachVisit: true }], 'contacts.show': [['agent_1'], ['agent_2']] };
const argsOf = (m: string): unknown[] => [ARGS[m], ...(MORE[m] ?? [])];
const asked = { read: vi.fn(async () => ({ state: 'signed-out' as const })), newLink: vi.fn(async () => ({ ok: false as const, reason: 'x' })), endLink: vi.fn(async () => ({ ok: true as const })), takeAway: vi.fn(async () => ({ ok: true as const })),
    lock: vi.fn(async () => ({ ok: true as const })), remove: vi.fn(async () => ({ ok: true as const })), addAgain: vi.fn(async () => ({ ok: true as const })), openSignIn: vi.fn(async () => ({ ok: true as const })), cancelAddAgain: vi.fn(async () => ({ ok: true as const })) };
const done = () => vi.fn(async () => ({ ok: true as const }));
const contacts = { read: vi.fn(async () => ({ machine: 'here', contacts: [], unsaved: [], invitations: [], agents: [], trouble: null })), invite: vi.fn(async () => ({ ok: true as const, url: 'a link' })), withdraw: done(), open: vi.fn(async () => ({ ok: false as const, reason: 'x' })),
    accept: done(), decline: done(), change: done(), show: done(), cut: vi.fn(async () => ({ ok: true as const, told: true })) };
/** What a window's passes have written into a project.json (Tynn #1370): counted with the rest. */
const written = { color: vi.fn(async () => ({ ok: true as const, color: '#2563eb' })), agentSettings: vi.fn(async () => ({ ok: true as const, moved: [] })) };
const WRITES = [['color', 'shop', '#2563eb'], ['agentSettings', 'shop']];
const answers = { ...accessOwnAnswers(() => asked), ...contactsOwnAnswers(() => contacts), 'projectJson.write': (args: unknown[], context?: CallContext) => answerProjectJsonWrite(written, args, context) } as Readonly<Record<string, (args: unknown[], context?: CallContext) => Promise<unknown>>>;
const times = () => [...Object.values(asked), ...Object.values(contacts), ...Object.values(written)].reduce((n, f) => n + f.mock.calls.length, 0);

let dir: string, devices: DeviceStore, host: RemoteHost, accept: (c: ServerConnection) => void;
beforeEach(async () => {
    vi.clearAllMocks();
    dir = await mkdtemp(join(tmpdir(), 'genie-access-1292-'));
    let n = 0;
    devices = await DeviceStore.open(dir, { now: Date.now, random: () => `access-${++n}` });
    const api: HostApi = { invoke: async (method, args, context) => (answers[method] ? answers[method](args, context) : { ok: true }), onEvent: () => () => {}, workspaceOfAgent: () => 'shop' };
    host = new RemoteHost({ api, hostName: 'studio', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now, random: () => 0.482913 }), confirm: allowEveryPairing,
        transport: { onConnection: (l) => { accept = l; return () => {}; } } });
});
afterEach(async () => { await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

async function connect(preAuth: PreAuth | undefined, hello: object) {
    const pair = inMemoryPair(), inbox: WireMessage[] = [];
    pair.client.onMessage((t) => { const r = parseMessage(t); if (r.ok) inbox.push(r.message); });
    accept(preAuth ? { ...pair.server, preAuth } : pair.server);
    pair.client.send(JSON.stringify({ kind: 'hello', ...hello }));
    await vi.waitFor(() => expect(inbox.some((m) => m.kind === 'welcome' || m.kind === 'refused')).toBe(true));
    let id = 0;
    const call = async (method: string, args: unknown[]) => {
        const n = ++id;
        pair.client.send(JSON.stringify({ kind: 'call', id: n, method, args }));
        await vi.waitFor(() => expect(inbox.some((m) => m.kind === 'result' && m.id === n)).toBe(true));
        return inbox.find((m) => m.kind === 'result' && m.id === n) as { ok: boolean; reason?: string; value?: unknown };
    };
    return { call, welcomed: inbox.some((m) => m.kind === 'welcome') };
}
const pin = (over: object = {}) => { host.issuePin(); return connect(undefined, { auth: { kind: 'pin', code: '482913', label: 'other' }, ...over }); };
const relay = (over: Partial<PreAuth>) => () => connect({ label: 'other', isOwner: true, workspaceId: null, readonly: false, ...over }, { auth: { kind: 'relay' } });
const window = (over: Partial<PreAuth>) => () => connect({ kind: 'local', label: 'a window', isOwner: true, workspaceId: null, readonly: false, ...over }, { auth: { kind: 'local' } });

describe('who may ask', () => {
    it.each<[string, () => ReturnType<typeof connect>, RegExp]>([
        ['another machine that was paired', () => pin(), /own Genie window/],
        ['a phone', () => pin({ profile: 'mobile' }), /own Genie window/],
        ['a phone or a browser page of the owner, through Tynn', relay({}), /./],
        ['another workstation of the owner', relay({ station: 'ws_other' }), /own Genie window/],
        ['the same, only looking', relay({ station: 'ws_other', readonly: true }), /own Genie window/],
        ['a share link with full control of the whole machine', relay({ isOwner: false, guest: 'guest-1' }), /./],
        ['a share link to one workspace', relay({ isOwner: false, workspaceId: 'shop', guest: 'guest-1' }), /./],
        ['a window of this computer that shows another machine', window({ window: 'remote' }), /its own window/],
        ['a window that does not say which it is', window({}), /its own window/],
    ])('%s is refused every one, and Tynn is not asked', async (_name, from, why) => {
        const c = await from();
        expect(c.welcomed).toBe(true);
        await c.call('baton.take', [{}]);
        expect(ACCESS.length).toBeGreaterThanOrEqual(16);
        for (const m of ACCESS) expect(await c.call(m, argsOf(m)), m).toMatchObject({ ok: false, reason: expect.stringMatching(why) });
        // Writing into a project.json (Tynn #1370) is refused to each of them too.
        for (const args of WRITES) expect(await c.call('projectJson.write', args), args[0]).toMatchObject({ ok: false, reason: expect.stringMatching(why) });
        expect(times()).toBe(0);
    });
    it('writing into a project.json is refused to the own window of this machine as well: only the process of Genie asks it (Tynn #1370)', async () => {
        const c = await window({ window: 'main' })();
        for (const args of WRITES) expect(await c.call('projectJson.write', args), args[0]).toMatchObject({ ok: false, reason: expect.stringMatching(/asked by Genie itself/) });
        expect(times()).toBe(0);
    });
    it('nor one that says it is the window without the door saying so', async () => {
        for (const pre of [undefined, { label: 'other', isOwner: true, workspaceId: null, readonly: false }]) expect((await connect(pre, { auth: { kind: 'local' } })).welcomed).toBe(false);
    });
    it('CONTROL: this machine\'s own window is answered', async () => {
        const c = await window({ window: 'main' })();
        for (const m of ACCESS) expect(await c.call(m, argsOf(m)), m).toMatchObject({ ok: true });
        expect(times()).toBe(ACCESS.length);
    });
});

describe('what comes later', () => {
    const me: CallContext = { connectionId: 'c1', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'here' };
    /** What had no second check when it began to be asked for (Tynn #1292). Nothing is added here: a new `local` call asks itself where it came from. */
    const BEFORE: ReadonlySet<string> = new Set([
        'accountRetry', 'activityLog.probe', 'appInbox.createKey', 'appInbox.revokeKey', 'appInbox.source', 'appInbox.state', 'approvals.gate', 'artboard.read',
        'artboard.review', 'chatDrafts.load', 'chatDrafts.putFile', 'chatDrafts.readFile', 'chatDrafts.release', 'chatDrafts.save', 'deviceLink.adopt',
        'deviceLink.agentMail', 'deviceLink.browserSites', 'deviceLink.close', 'deviceLink.forget', 'deviceLink.hosts', 'deviceLink.leave', 'deviceLink.open',
        'deviceLink.openBrowser', 'deviceLink.openRelay', 'deviceLink.send', 'features.picked', 'features.soundData', 'files.create', 'files.duplicate',
        'files.gitStatus', 'files.lastCommitted', 'files.localChildren', 'files.localOpen', 'files.localReadMedia', 'files.readBytes', 'files.rename',
        'files.state', 'files.trash', 'files.tree', 'files.write', 'files.writeBytes', 'gapps.allowPreviewNetwork', 'gapps.install', 'gapps.list',
        'gapps.open', 'gapps.preview', 'gapps.review', 'gapps.setOn', 'gapps.uninstall', 'headroom', 'keychain.adoptLegacy', 'marketplace.discard', 'marketplace.install',
        'marketplace.prepare', 'marketplace.search', 'registry.write', 'repo.call', 'terminals.localAck', 'terminals.localAttach', 'terminals.localBegin',
        'terminals.localChunk', 'terminals.localClose', 'terminals.localFinish', 'terminals.localList', 'terminals.localOpen', 'terminals.localReady',
        'terminals.localResize', 'terminals.localUnwatch', 'terminals.localWatch', 'terminals.localWrite', 'tynn.recheck', 'tynnNetwork.classifyLink',
        'tynnNetwork.workstations', 'updates.notes', 'updates.openLauncher', 'window.view', 'workspaces.tynnBoardChanges', 'workspaces.tynnIssueChanges',
    ]);
    it('a `local` call added later asks itself where it came from, as RemoteHost lets every window of this computer through', async () => {
        const later = REMOTE_METHODS.filter((m) => capabilityOf(m) === 'local' && !BEFORE.has(m));
        expect(later.filter((m) => m.startsWith('access.') || m.startsWith('contacts.'))).toEqual(ACCESS);
        for (const m of later) {
            const answer = answers[m];
            expect(answer, `${m} is a new local call: answer it through accessOwnAnswers or contactsOwnAnswers, or give this test the answers that refuse a window showing another machine`).toBeDefined();
            for (const context of [undefined, RESTRICTED_CALL_CONTEXT, { ...me, origin: 'remote-window' as const }, { ...me, origin: 'relay' as const }, { ...me, origin: 'device' as const }])
                await expect(answer!(argsOf(m), context), `${m} from ${context?.origin ?? 'nowhere said'}`).rejects.toThrow(/its own window/);
        }
        expect(times()).toBe(0);
        expect([...BEFORE].filter((m) => capabilityOf(m as RemoteMethod) !== 'local'), 'no longer local: take it off the list').toEqual([]);
    });
    it('an agent\'s tool or a plugin has no way to them: no other file of genie-host names them', async () => {
        const src = join(__dirname, '..', 'src'), files = (await readdir(src, { recursive: true })).filter((f) => /[.]tsx?$/.test(f));
        const naming = async (what: RegExp) => { const out: string[] = []; for (const f of files) if (what.test(await readFile(join(src, f), 'utf8'))) out.push(basename(f)); return out.sort(); };
        expect(files.some((f) => basename(f) === 'mcp-host-tools.ts') && files.some((f) => basename(f) === 'plugin-host.ts')).toBe(true);
        expect(await naming(/['"`]access[.](read|newLink|endLink|takeAway|lock|remove|addAgain)['"`]/)).toEqual(['host-actions.ts', 'remote-bridge.ts', 'remote-protocol.ts', 'WhoHasAccess.tsx', 'who-has-access.ts'].sort());
        expect(await naming(/accessOwnAnswers|whoHasAccess[(]/)).toEqual(['genie-host.ts', 'host-api.ts', 'who-has-access.ts']);
        expect(await naming(/['"`]contacts[.](read|invite|withdraw|open|accept|decline|change|show|cut)['"`]/)).toEqual(['Contacts.tsx', 'contacts-page.ts', 'host-actions.ts', 'press-over.ts', 'remote-bridge.ts', 'remote-protocol.ts']);
        expect(await naming(/contactsOwnAnswers|contactsPage[(]/)).toEqual(['contacts-page.ts', 'genie-host.ts', 'host-api.ts']);
        expect(await naming(/[/]api[/]v1[/]this-workstation/)).toEqual(['contacts-page.ts', 'who-has-access.ts']);
        expect(await naming(/['"`]projectJson[.]write['"`]/)).toEqual(['host-alone-api.ts', 'host-api.ts', 'main.ts', 'remote-protocol.ts']);
        expect(await naming(/answerProjectJsonWrite/)).toEqual(['host-api.ts', 'project-json-write.ts']);
    });
});
