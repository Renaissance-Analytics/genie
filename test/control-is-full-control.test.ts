import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasFullControl } from '../src/core/full-control.js';
import { partsRef } from '../src/core/answer-parts.js';
import { remoteOffer } from '../src/core/protocol-version.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { REMOTE_FRAME_MAX_BYTES } from '../src/core/remote-frame.js';
import { REMOTE_METHODS, capabilityOf, inMemoryPair, parseMessage, type ClientTransport, type PreAuth, type WireMessage } from '../src/core/remote-protocol.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { A, B, ROWS, STAGED } from './support/relay-bridge-rows.js';

/**
 * CONNECTED TO A WORKSTATION WITH CONTROL = FULL CONTROL OF IT (the owner, 2026-12-23, said twice). On a link to a whole
 * workstation with Control, pressing Answer on an agent's question was refused with "features.act changes … itself; only its
 * owner can". Full control is the host's owner, or a grant of the whole workstation that is neither read-only nor on View.
 *
 * WHO MAY DO WHAT, every method another machine can name, one letter a caller, `-` = refused before the host is asked:
 *   O the host's owner on another machine      C the whole workstation, Control      V the same, put on View at the host
 *   R the whole workstation, read-only         W one workspace, Control (with arguments that stay inside it)
 * A method in no row, or in two, fails the first test.
 */
const PLACED: Readonly<Record<string, readonly string[]>> = {
    'OCVRW': [
        'snapshot', 'agentDetail', 'agents.previewDelete', 'agents.models', 'agents.diagnose', 'agents.toolOutput', 'agents.attachment', 'agents.gone', 'agents.appMcp',
        'agents.olderMessages', 'activity', 'workspaces.listRepos', 'workspaces.commitsSince', 'workspaces.settings', 'terminals.list',
        'terminals.attach', 'files.children', 'files.open', 'files.readMedia', 'questions.files', 'questions.file', 'questions.visuals',
        'questions.visualPart', 'host.listDir', 'host.home', 'activityLog.list', 'activityLog.see', 'activityLog.clear', 'compliance.scope', 'compliance.record',
        'compliance.reviews', 'compliance.report', 'compliance.guides', 'deploy.page', 'deploy.place',
    ],
    'OCVR-': [
        'features.snapshot', 'councils.overview', 'councils.proposal', 'pins.list', 'deploy.costs', 'deploy.logs', 'deploy.record',
    ],
    'OC--W': [
        'openAgent', 'stopAgent', 'cancelTurn', 'stopToolCall', 'resumeLimit', 'prompt', 'resolvePrompt', 'addAgent', 'answerApproval',
        'agents.restart', 'agents.delete', 'agents.switchDriver', 'agents.setBudget', 'agents.setMode', 'agents.setAccessScope',
        'agents.setAccessAgents', 'agents.setAutoApprove', 'agents.setManageTabs', 'agents.setDrivePages', 'agents.setMcpServer', 'agents.setAppMcp', 'agents.setSkill',
        'agents.setIssueWatch', 'agents.setPermissions', 'agents.setModel', 'agents.typing', 'workspaces.addRepo', 'workspaces.removeRepo',
        'workspaces.removeRepoLock', 'workspaces.locateRepo', 'workspaces.setSetting', 'workspaces.resetSetting', 'workspaces.setDefaultAgent',
        'workspaces.setColor', 'workspaces.setMcpServer', 'terminals.open', 'terminals.scratch', 'terminals.write', 'terminals.resize',
        'terminals.close', 'files.upload', 'compliance.answer', 'compliance.run', 'compliance.stop', 'inbox.sendFile',
    ],
    'OC---': [
        'providerLogin', 'agents.setAppWakeCap', 'agents.repairClaudeConfig', 'agents.switchOffCodexEntry', 'agents.putBackCodexEntry', 'takeOver', 'workspaces.previewAdd', 'workspaces.confirmAdd', 'workspaces.create',
        'workspaces.previewAddFromGit', 'workspaces.confirmAddFromGit', 'workspaces.readSource', 'workspaces.stageFromGit',
        'workspaces.registerExisting', 'workspaces.buildEnvelope', 'workspaces.discardStaged', 'workspaces.githubRepos',
        'workspaces.importedAgents', 'workspaces.adoptAgent',
        'workspaces.hibernate', 'workspaces.wake', 'workspaces.remove',
        'workspaces.setGoverns', 'workspaces.savePreview', 'workspaces.save', 'workspaces.cloneOffers', 'workspaces.applyOffer',
        'workspaces.relocate', 'workspaces.movePreview', 'workspaces.move', 'workspaces.moveStatus', 'workspaces.moveCancel',
        'accounts.list', 'accounts.act', 'accounts.dismissOffer', 'logins.design', 'accounts.switch', 'logins.provider', 'crashReport.draft',
        'crashReport.send', 'providers.chooseProgram', 'files.openExternal', 'files.reveal', 'host.mkdir', 'features.act', 'elevation.answer',
        'updates.state', 'updates.check', 'updates.download', 'updates.install', 'updates.forceDrain', 'councils.act', 'pins.act',
        'modelServers.list',
    ],
    'O----': [
        'tynnNetwork.shares.list', 'tynnNetwork.shares.mint', 'tynnNetwork.shares.revoke',
        // It says who pays for the agents here (Tynn #1452).
        'accounts.keepKey',
        // What agents on such a server read and write goes to its address (Tynn #1610).
        'modelServers.save', 'modelServers.try', 'modelServers.act',
        // It is built with the owner's accounts, and paid by them (Tynn #883).
        'deploy.ask', 'deploy.act',
        // Tynn on this computer is signed in as its owner (Tynn #1832; core/owners-tynn.ts).
        'workspaces.tynnBoard', 'workspaces.tynnBoardAction', 'workspaces.tynnBoardChanges', 'workspaces.tynnPage', 'workspaces.tynnPageAction', 'workspaces.tynnIssues', 'workspaces.tynnIssueAction',
        'workspaces.tynnIssueChanges', 'workspaces.tynnProjects', 'workspaces.tynnOwnerOptions', 'workspaces.createTynnProject', 'workspaces.previewAddFromTynn', 'workspaces.confirmAddFromTynn',
        'agents.renewTynnKey', 'agents.settleTynnSync', 'workspaces.restoreAgent', 'workspaces.settleLeaving',
    ],
    '-----': [
        'features.setBrowserBounds',
    ],
};

const agents = [{ id: A, name: 'atlas', workspaceId: 'tynn' }, { id: B, name: 'bolt', workspaceId: 'fancy' }];
const form = (questions: number) => ({ kind: 'form', fields: questions, questions: Array.from({ length: questions }, (_, i) => ({ question: `Q${i + 1}`, options: ['Yes', 'No'] })) });
const question = (id: string, agentId: string, workspaceId: string) => ({ id, source: 'agent-question', agentId, workspaceId, title: 'Which one?', answer: form(2) });
const deckItems = [
    question('q_ours', A, 'tynn'), question('q_ours_2', A, 'tynn'), question('q_theirs', B, 'fancy'),
    // Its workspace says ours and its agent is another workspace's: the agent decides.
    question('q_mislabelled', B, 'tynn'),
    { id: 'tynnreq_1', source: 'agent-question', agentId: A, workspaceId: 'tynn', title: 'Create a release', answer: { kind: 'options', options: [] } },
    { id: 'genie:hosts', source: 'genie', agentId: null, workspaceId: null, title: 'Hosts file', answer: { kind: 'options', options: [] } },
];
const features = {
    settings: { values: { theme: 'dark' } }, processes: [{ workspaceId: 'fancy', name: 'queue' }],
    remote: { url: 'wss://alphar', pin: { code: '771122', expiresAt: 9 }, devices: [{ id: 'd1', label: 'a phone' }], connections: [{ id: 'c9' }], pairRequests: [{ id: 'p1' }], tynnWorkstation: { registered: true, host: 'https://tynn.ai', workstationId: 'ws_alphar', notLetIn: 3 } },
};

function fakeApi() {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const outputs = new Map<string, unknown>();
    const listeners = new Set<(channel: string, payload: unknown) => void>();
    const api: HostApi = {
        invoke: async (method, args) => {
            calls.push({ method, args });
            if (method === 'snapshot') return { agents, workspaces: [{ id: 'tynn' }, { id: 'fancy' }], deckItems };
            if (method === 'features.snapshot' || method === 'features.act') return features;
            if (method === 'host.home') return '/home/someone';
            if (method === 'agents.toolOutput' && outputs.has(String(args[0]))) return outputs.get(String(args[0]));
            if (method === 'takeOver') return { ok: true, terminalId: 'term_tui', started: true };
            return { ok: true };
        },
        onEvent: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
        workspaceOfAgent: (id) => agents.find((a) => a.id === id)?.workspaceId ?? null,
        workspaceOfTerminal: (id) => ({ term_t: 'tynn', term_f: 'fancy' } as Record<string, string>)[id] ?? null,
        workspacePaths: () => ({ tynn: '/w/tynn', fancy: '/w/fancy' }),
    };
    return { api, calls, outputs, emit: (channel: string, payload: unknown) => { for (const l of listeners) l(channel, payload); } };
}

type Reply = Extract<WireMessage, { kind: 'result' }>;
function client(t: ClientTransport) {
    const events: Array<{ channel: string; payload: unknown }> = [];
    const inbox: WireMessage[] = [];
    const waiters: Array<(m: WireMessage) => void> = [];
    t.onMessage((text) => {
        const r = parseMessage(text);
        if (!r.ok) throw new Error(r.reason);
        if (r.message.kind === 'event') { events.push({ channel: r.message.channel, payload: r.message.payload }); return; }
        const w = waiters.shift();
        if (w) w(r.message); else inbox.push(r.message);
    });
    const next = () => (inbox.length > 0 ? Promise.resolve(inbox.shift()!) : new Promise<WireMessage>((r) => waiters.push(r)));
    let id = 0;
    const call = async (method: string, ...args: unknown[]) => { t.send(JSON.stringify({ kind: 'call', id: ++id, method, args })); return next() as Promise<Reply>; };
    return { call, next, events, send: (frame: unknown) => t.send(JSON.stringify(frame)) };
}

let dir: string;
let devices: DeviceStore;
let fake: ReturnType<typeof fakeApi>;
let host: RemoteHost;
let asks: number;
let connectRelay: (who: PreAuth) => ReturnType<typeof client>;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-full-control-'));
    fake = fakeApi();
    asks = 0;
    devices = await DeviceStore.open(dir, { now: () => 1_000_000, random: () => 'tok' });
    const connections: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void> = [];
    const confirm = Object.assign(Object.create(allowEveryPairing) as typeof allowEveryPairing, { ask: (input: Parameters<typeof allowEveryPairing.ask>[0]) => { asks += 1; return allowEveryPairing.ask(input); } });
    host = new RemoteHost({
        now: () => 1_000_000, confirm, api: fake.api, hostName: 'alphar', baton: new Baton(),
        pins: new PairingPins({ now: () => 1_000_000 }), devices,
        transport: { onConnection: (cb) => { connections.push(cb); return () => {}; } },
    });
    connectRelay = (who) => { const pair = inMemoryPair(); for (const cb of connections) cb({ ...pair.server, remoteAddress: 'relay:x', preAuth: who }); return client(pair.client); };
});
afterEach(async () => { await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

const WHO = {
    O: { label: 'the owner', isOwner: true, workspaceId: null, readonly: false, station: 'ws_laptop' },
    C: { label: 'wren', isOwner: false, workspaceId: null, readonly: false },
    V: { label: 'vera', isOwner: false, workspaceId: null, readonly: false },
    R: { label: 'rory', isOwner: false, workspaceId: null, readonly: true },
    W: { label: 'wim', isOwner: false, workspaceId: 'tynn', readonly: false },
} as const satisfies Record<string, PreAuth>;
type Who = keyof typeof WHO;
const LETTERS = Object.keys(WHO) as Who[];

async function admitted(letter: Who, options: { drive?: boolean; companion?: string; thisRelease?: boolean; profile?: 'mobile' } = {}) {
    const who = WHO[letter];
    if (letter === 'V') host.setMode(who.label, 'view');
    const c = connectRelay(who);
    c.send({ kind: 'hello', auth: { kind: 'relay' }, label: who.label, ...(options.companion ? { companion: options.companion } : {}), ...(options.profile ? { profile: options.profile } : {}), ...(options.thisRelease ? remoteOffer('client') : {}) });
    let welcome = await c.next();
    while (welcome.kind === 'pairing') welcome = await c.next();
    expect(welcome).toMatchObject({ kind: 'welcome', isOwner: who.isOwner, workspaceId: who.workspaceId });
    if (options.drive !== false && letter !== 'V' && letter !== 'R') expect(await c.call('baton.take')).toMatchObject({ ok: true });
    return c;
}

/** Bytes staged on this connection, as a window sends a file or an image. */
async function staged(c: ReturnType<typeof client>, bytes: Uint8Array): Promise<{ staged: string }> {
    const begun = await c.call('upload.begin', { name: 'a.png', size: bytes.byteLength });
    const id = (begun as { value?: { id: string } }).value?.id ?? 'none';
    await c.call('upload.chunk', id, 0, Buffer.from(bytes).toString('base64'));
    return { staged: id };
}
const asked = (method: string) => fake.calls.filter((x) => x.method === method).length;
/** Both change the machine (Tynn #1396). */
const ALIAS = { kind: 'toolchain.composerAlias', file: '/h/.bashrc', text: 'alias composer=composer.bat', consent: true };
const INSTALL = { kind: 'toolchain.install', tool: 'composer', consent: true };
const act = (c: ReturnType<typeof client>, action: unknown) => c.call('features.act', action);
/** What was pushed to it on `channel`, once a push has come: one is sent a moment after what it tells of. */
const pushed = async (c: ReturnType<typeof client>, channel: string): Promise<unknown> => {
    await vi.waitFor(() => expect(c.events.map((e) => e.channel)).toContain(channel));
    return c.events.find((e) => e.channel === channel)!.payload;
};
/** Everything pushed to it so far has arrived: an answer comes after what was sent before it. */
const caughtUp = async (c: ReturnType<typeof client>) => { await c.call('snapshot'); };
/** No refusal a person reads names a method. */
const plain = (r: Reply) => {
    const reason = (r as { reason?: string }).reason ?? '';
    expect(reason.length).toBeGreaterThan(0);
    for (const m of [...REMOTE_METHODS.filter((x) => x.includes('.') || /[A-Z]/.test(x)), 'baton.take', 'host.update']) expect(reason, `it names ${m}`).not.toContain(m);
};

describe('every method, for every kind of caller', () => {
    const all = Object.values(PLACED).flat();

    it('each method another machine can name is placed, once', () => {
        expect(new Set(all).size).toBe(all.length);
        expect(REMOTE_METHODS.filter((m) => capabilityOf(m) !== 'local' && !all.includes(m))).toEqual([]);
        expect(ROWS.map((r) => r.method).filter((m) => !all.includes(m))).toEqual([]);
    });

    for (const [letters, methods] of Object.entries(PLACED)) for (const method of methods) {
        it(`${method}: ${letters}`, async () => {
            const args = ROWS.find((r) => r.method === method)!.in;
            for (const [i, letter] of LETTERS.entries()) {
                const c = await admitted(letter);
                const before = asked(method);
                const real = [];
                for (const a of args) real.push(a === STAGED ? await staged(c, new Uint8Array([1])) : a);
                const reply = await c.call(method, ...real);
                if (letters[i] === '-') {
                    expect(reply, `${letter} is refused`).toMatchObject({ ok: false });
                    plain(reply);
                    expect(asked(method), `${letter}: refused before the host is asked`).toBe(before);
                } else {
                    expect(reply, `${letter} is answered`).toMatchObject({ ok: true });
                    // A caller that was given folders, not the disk, is answered from what it was given.
                    if (method === 'host.home' && !['O', 'C'].includes(letter)) expect(asked(method)).toBe(before);
                    else expect(asked(method), `${letter} reaches the host`).toBe(before + 1);
                }
                if (letters[i] !== '-' || letter === 'O' || letter === 'C' || letter === 'W') await c.call('baton.release');
            }
        });
    }

    it('what stays in this machine’s own window is refused to all of them, in words', async () => {
        for (const letter of LETTERS) {
            const c = await admitted(letter, { drive: false });
            for (const m of REMOTE_METHODS.filter((x) => capabilityOf(x) === 'local')) { const r = await c.call(m); expect(r, m).toMatchObject({ ok: false }); plain(r); }
        }
    });
});

describe('what a person with Control of the workstation does', () => {
    const answer = { kind: 'deck.answer', item: { id: 'q_theirs', revision: 0 }, optionId: 'yes', note: 'go on' };

    it('answers a question of any agent, with a note', async () => {
        const c = await admitted('C');
        expect(await act(c, answer)).toMatchObject({ ok: true });
        expect(fake.calls.filter((x) => x.method === 'features.act')).toEqual([{ method: 'features.act', args: [answer] }]);
    });

    it('answers a form with a note under each question and an image, whose bytes arrive', async () => {
        const c = await admitted('C');
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
        const image = await staged(c, png);
        expect(await act(c, { kind: 'deck.answerForm', item: { id: 'q_theirs', revision: 0 }, selections: [['Yes'], ['No']], notes: ['first', ''], note: 'all of it', images: [{ question: 0, ...image }] })).toMatchObject({ ok: true });
        const sent = fake.calls.find((x) => x.method === 'features.act')!.args[0] as { images: Array<{ question: number; bytes: Uint8Array }>; notes: string[] };
        expect(sent.notes).toEqual(['first', '']);
        expect(sent.images[0]!.question).toBe(0);
        expect([...sent.images[0]!.bytes]).toEqual([...png]);
    });

    it.each([
        ['a setting', { kind: 'settings.set', key: 'theme', value: 'light' }],
        ['a site started', { kind: 'hosting.startSite', siteId: 's1' }],
        ['a workspace trusted', { kind: 'workspace.trust', workspaceId: 'fancy', workspacePath: '/w/fancy' }],
        ['a question dismissed', { kind: 'deck.dismiss', item: deckItems[2], notes: ['later'] }],
    ])('%s', async (_what, action) => {
        expect(await act(await admitted('C'), action)).toMatchObject({ ok: true });
        expect(asked('features.act')).toBe(1);
    });

    it('the answer and every push carry no PIN, no device, no connection and no pair request; the owner’s own do (CONTROL)', async () => {
        const c = await admitted('C');
        const reply = await act(c, { kind: 'settings.set', key: 'theme', value: 'light' });
        const bare = { settings: { values: { theme: 'dark' } }, remote: { url: 'wss://alphar', pin: null, devices: [], connections: [], pairRequests: [] } };
        expect((reply as { value: unknown }).value).toMatchObject(bare);
        expect(((await c.call('features.snapshot')) as { value: unknown }).value).toMatchObject(bare);
        await c.call('baton.release');
        const o = await admitted('O');
        fake.emit('features', features);
        const heard = await pushed(c, 'features');
        expect(heard).toMatchObject(bare);
        for (const sent of [reply, heard]) expect(JSON.stringify(sent)).not.toMatch(/771122|a phone|"d1"|"c9"|"p1"|notLetIn/);
        const own = await pushed(o, 'features');
        expect(own).toMatchObject({ remote: { pin: { code: '771122' }, devices: [{ id: 'd1' }], connections: [{ id: 'c9' }], tynnWorkstation: { notLetIn: 3 } } });
        expect(JSON.stringify(own), 'Allow is pressed on this screen only, for the owner’s devices too').not.toContain('"p1"');
    });

    describe('what the Toolchain offers to change (Tynn #1522)', () => {
        const toolchain = { tools: [{ tool: 'git', installed: null }], checkedAt: 7, installs: { git: { label: 'brew install git' } }, machinePath: { applied: false, where: ['/h/.profile'], entries: ['/h/tc/bin'], targets: ['/h/.profile'] } };
        const offers = (value: unknown) => Object.keys((value as { toolchain: object }).toolchain).filter((k) => k === 'installs' || k === 'machinePath');
        beforeEach(() => {
            const plainInvoke = fake.api.invoke;
            Object.assign(fake.api, { ownsFeatures: true, invoke: (async (...args: Parameters<typeof plainInvoke>) => (args[0] === 'features.snapshot' ? { ...features, toolchain } : plainInvoke(...args))) as typeof plainInvoke });
        });
        const read = async (c: ReturnType<typeof client>) => ((await c.call('features.snapshot')) as { value: unknown }).value;
        /** The newest features sent to it, once there are more than `before`. */
        const newest = async (c: ReturnType<typeof client>, before: number) => {
            const sent = () => c.events.filter((e) => e.channel === 'features');
            await vi.waitFor(() => expect(sent().length).toBeGreaterThan(before));
            return sent().at(-1)!.payload;
        };

        it.each(['V', 'R'] as const)('%s may only look: the tools are sent, and neither how one is installed nor what stands in the person’s own files', async (letter) => {
            const c = await admitted(letter);
            fake.emit('features', { ...features, toolchain });
            for (const got of [await read(c), await newest(c, 0)]) {
                expect(got).toMatchObject({ toolchain: { tools: toolchain.tools, checkedAt: 7 } });
                expect(offers(got)).toEqual([]);
                expect(JSON.stringify(got)).not.toMatch(/profile|brew install/);
            }
        });

        it.each(['O', 'C'] as const)('CONTROL: %s may change this machine and is sent both', async (letter) => {
            const c = await admitted(letter);
            fake.emit('features', { ...features, toolchain });
            for (const got of [await read(c), await newest(c, 0)]) expect(offers(got)).toEqual(['installs', 'machinePath']);
        });

        it('a phone is sent no features at all', async () => {
            const c = await admitted('C', { profile: 'mobile' });
            fake.emit('features', { ...features, toolchain });
            await caughtUp(c);
            expect(c.events.filter((e) => e.channel === 'features')).toEqual([]);
        });

        it('the owner’s own device on View, or while changes are blocked, is sent neither, and both again afterwards, with no other word from the host', async () => {
            const c = await admitted('O');
            for (const [stop, go] of [[() => host.setMode(WHO.O.label, 'view'), () => host.setMode(WHO.O.label, 'control')], [() => host.lock(), () => host.unlock()]] as const) {
                const count = () => c.events.filter((e) => e.channel === 'features').length;
                let before = count();
                stop();
                expect(offers(await newest(c, before))).toEqual([]);
                expect(offers(await read(c))).toEqual([]);
                before = count();
                go();
                expect(offers(await newest(c, before))).toEqual(['installs', 'machinePath']);
            }
        });
    });

    it('browses the whole disk, as the owner does; on View or read-only, only the workspaces', async () => {
        const c = await admitted('C');
        expect(await c.call('host.listDir', '/etc')).toMatchObject({ ok: true });
        expect(await c.call('host.home')).toMatchObject({ ok: true, value: '/home/someone' });
        for (const letter of ['V', 'R'] as const) {
            const g = await admitted(letter);
            expect(await g.call('host.listDir', '/etc')).toMatchObject({ ok: false });
            expect(await g.call('host.home')).toMatchObject({ ok: true, value: '/w/tynn' });
        }
    });

    it('makes no new Tynn key for an agent: the owner does, and everybody else is refused by the host itself, whatever its window shows (Tynn #1289, #1832)', async () => {
        const o = await admitted('O');
        expect(await o.call('agents.renewTynnKey', A)).toMatchObject({ ok: true });
        expect(asked('agents.renewTynnKey')).toBe(1);
        await o.call('baton.release');
        for (const letter of ['C', 'V', 'R'] as const) {
            const reply = await (await admitted(letter)).call('agents.renewTynnKey', A);
            expect(reply, letter).toMatchObject({ ok: false });
            plain(reply);
        }
        expect(asked('agents.renewTynnKey'), 'the host is not asked for them').toBe(1);
    });

    it('opens Genie’s own terminal, which one workspace’s link cannot', async () => {
        const c = await admitted('C');
        expect(await c.call('terminals.scratch', null)).toMatchObject({ ok: true });
        await c.call('baton.release');
        const w = await admitted('W');
        expect(await w.call('terminals.scratch', null)).toMatchObject({ ok: false });
    });

    it('takes over an agent: the ticket opens its window without a second Allow at the host', async () => {
        const c = await admitted('C');
        const taken = await c.call('takeOver', A);
        expect(taken).toMatchObject({ ok: true, value: { terminalId: 'term_tui', ticket: expect.any(String) } });
        expect(asks).toBe(1);
        const tui = await admitted('C', { drive: false, companion: (taken as { value: { ticket: string } }).value.ticket });
        expect(asks).toBe(1);
        expect(await tui.call('terminals.write', 'term_tui', 'ls')).toMatchObject({ ok: true });
        expect(await tui.call('terminals.write', 'term_t', 'ls')).toMatchObject({ ok: false });
    });

    it('a ticket that is not its own lets nobody past the Allow', async () => {
        const c = connectRelay(WHO.C);
        c.send({ kind: 'hello', auth: { kind: 'relay' }, label: 'wren', companion: 'made-up' });
        expect(await c.next()).toMatchObject({ kind: 'pairing' });
        expect(await c.next()).toMatchObject({ kind: 'refused' });
        expect(asks).toBe(1);
    });

    it('updates the host, and is told how its update goes; on View neither', async () => {
        const c = await admitted('C'), v = await admitted('V'), w = await admitted('W', { drive: false });
        fake.emit('updates', { phase: 'downloading' });
        expect(await pushed(c, 'updates')).toEqual({ phase: 'downloading' });
        await caughtUp(v); await caughtUp(w);
        for (const g of [v, w]) expect(g.events.filter((e) => e.channel === 'updates')).toEqual([]);
        // This host has no launcher to ask: what it says is about the update, not about who asked.
        const said = await c.call('host.update');
        const refused = [await v.call('host.update'), await w.call('host.update')];
        for (const r of refused) { expect(r).toMatchObject({ ok: false }); plain(r); }
        expect((said as { reason?: string }).reason ?? '').not.toBe((refused[0] as { reason: string }).reason);
    });

    it('takes control from the owner, as the owner does; one workspace’s link takes it from neither', async () => {
        const o = await admitted('O'), c = await admitted('C', { drive: false }), w = await admitted('W', { drive: false });
        const from = await w.call('baton.take', { force: true });
        expect(from).toMatchObject({ ok: false }); plain(from);
        expect(await c.call('baton.take', { force: true })).toMatchObject({ ok: true });
        expect(await w.call('baton.take', { force: true })).toMatchObject({ ok: false });
        expect(await o.call('baton.take', { force: true })).toMatchObject({ ok: true });
    });

    it('put on View while connected: refused from then on; back on Control: allowed again', async () => {
        const c = await admitted('C');
        host.setMode('wren', 'view');
        for (const [method, args] of [['features.act', [answer]], ['features.act', [ALIAS]], ['features.act', [INSTALL]], ['host.update', []], ['accounts.list', []], ['updates.install', []]] as const) {
            const r = await c.call(method, ...args);
            expect(r, method).toMatchObject({ ok: false }); plain(r);
        }
        fake.emit('updates', { phase: 'x' });
        await caughtUp(c);
        expect(c.events.filter((e) => e.channel === 'updates')).toEqual([]);
        host.setMode('wren', 'control');
        await c.call('baton.take');
        expect(await act(c, answer)).toMatchObject({ ok: true });
    });
});

describe('the one rule', () => {
    it.each([
        ['the owner', { isOwner: true, workspaceId: null }, true], ['the whole workstation with Control', { isOwner: false, workspaceId: null, readonly: false }, true],
        ['one workspace', { isOwner: false, workspaceId: 'w', readonly: false }, false], ['no workspace at all', { isOwner: false, workspaceId: '', readonly: false }, false],
        ['read-only', { isOwner: false, workspaceId: null, readonly: true }, false], ['View', { isOwner: false, workspaceId: null, viewOnly: true }, false],
        ['the owner, read-only', { isOwner: true, workspaceId: null, readonly: true, station: 'ws_laptop' }, false], ['the owner on View', { isOwner: true, workspaceId: null, viewOnly: true }, false],
    ])('%s', (_who, who, full) => { expect(hasFullControl(who)).toBe(full); });

    it('the owner’s own device on a read-only link still reads what is the host’s, and changes none of it', async () => {
        const o = connectRelay({ label: 'finch', isOwner: true, workspaceId: null, readonly: true, station: 'ws_laptop' });
        o.send({ kind: 'hello', auth: { kind: 'relay' }, label: 'finch' });
        await o.next();
        for (const [method, args] of [['accounts.list', []], ['updates.state', []], ['workspaces.tynnProjects', []], ['host.listDir', ['/etc']]] as const) expect(await o.call(method, ...args), method).toMatchObject({ ok: true });
        for (const [method, args] of [['features.act', [{ kind: 'settings.set', key: 'theme', value: 'light' }]], ['host.update', []], ['updates.install', []]] as const) { const r = await o.call(method, ...args); expect(r, method).toMatchObject({ ok: false }); plain(r); }
    });

    it('a locked host stops a guest with full control as it stops any guest; the owner unlocks it', async () => {
        const c = await admitted('C'), o = await admitted('O', { drive: false });
        expect(await o.call('host.lock')).toMatchObject({ ok: true });
        for (const [method, args] of [['features.act', [{ kind: 'settings.set', key: 'theme', value: 'light' }]], ['host.update', []], ['updates.install', []], ['takeOver', [A]], ['host.unlock', []]] as const) expect(await c.call(method, ...args), method).toMatchObject({ ok: false });
        expect(asked('features.act') + asked('updates.install') + asked('takeOver')).toBe(0);
        // This host has no launcher to ask: that it is locked is said before that.
        expect(await c.call('host.update')).toMatchObject({ ok: false, reason: 'Changes from other machines are blocked on this Genie' });
        expect(await o.call('host.unlock')).toMatchObject({ ok: true });
        expect(await act(c, { kind: 'settings.set', key: 'theme', value: 'light' })).toMatchObject({ ok: true });
    });
});

describe('what stays the owner’s, or this machine’s own screen’s', () => {
    it.each([
        ['letting a device in', { kind: 'remote.answerPair', id: 'p1', allow: true }, 'OC'],
        ['who may change things', { kind: 'remote.setMode', label: 'vera', mode: 'control' }, 'OC'],
        // Tynn #1268: whom the person here takes agent mail from, the guest themself included.
        ['whose agents may write here', { kind: 'remote.setAgentMail', id: 'c1', on: true }, 'OC'],
        // Tynn #1355: whether this machine is still locked is asked of Tynn for the person sitting at it.
        ['asking whether it is still locked', { kind: 'remote.askLock' }, 'OC'],
        ['locking the host', { kind: 'remote.lock' }, 'C'],
        ['unlocking it', { kind: 'remote.unlock' }, 'C'],
    ])('%s', async (_what, action, refused) => {
        for (const letter of ['O', 'C'] as const) {
            const c = await admitted(letter);
            const before = asked('features.act');
            const r = await act(c, action);
            if (refused.includes(letter)) { expect(r).toMatchObject({ ok: false }); plain(r); expect(asked('features.act')).toBe(before); }
            else expect(r).toMatchObject({ ok: true });
            await c.call('baton.release');
        }
    });

    it('the lock itself', async () => {
        const c = await admitted('C');
        for (const m of ['host.lock', 'host.unlock']) { const r = await c.call(m); expect(r).toMatchObject({ ok: false }); expect((r as { reason: string }).reason).not.toContain(m); }
        expect(await act(c, { kind: 'settings.set', key: 'theme', value: 'light' })).toMatchObject({ ok: true });
    });
});

describe('a link to one workspace, with Control', () => {
    const only = { id: 'q_ours', revision: 0 };

    it('answers a question of that workspace’s agent, with a note and an image; none of the workstation comes back', async () => {
        const w = await admitted('W');
        const image = await staged(w, new Uint8Array([0x89, 0x50]));
        const r = await act(w, { kind: 'deck.answerForm', item: only, selections: [['Yes'], ['No']], notes: ['a', 'b'], note: '', images: [{ question: 1, ...image }] });
        expect(r).toMatchObject({ ok: true });
        expect(JSON.stringify(r)).not.toMatch(/queue|theme|771122|a phone/);
        expect(((fake.calls.find((x) => x.method === 'features.act')!.args[0]) as { images: unknown[] }).images).toHaveLength(1);
    });

    it.each([
        ['answers it with an option', { kind: 'deck.answer', item: only, optionId: 'yes' }],
        ['dismisses it', { kind: 'deck.dismiss', item: { ...deckItems[0] }, notes: ['not now'] }],
        ['dismisses its stale ones', { kind: 'deck.dismissStale', ids: ['q_ours', 'q_ours_2'] }],
    ])('%s', async (_what, action) => {
        expect(await act(await admitted('W'), action)).toMatchObject({ ok: true });
        expect(asked('features.act')).toBe(1);
    });

    it.each([
        ['another workspace’s question', { kind: 'deck.answer', item: { id: 'q_theirs', revision: 0 }, optionId: 'yes' }],
        ['another workspace’s question that the window calls its own', { kind: 'deck.answer', item: { ...deckItems[2], agentId: A, workspaceId: 'tynn' }, optionId: 'yes' }],
        ['a question whose agent is in another workspace', { kind: 'deck.answerForm', item: { id: 'q_mislabelled' }, selections: [['Yes']], notes: [], note: '' }],
        ['a question this host does not have', { kind: 'deck.answer', item: { id: 'q_gone' }, optionId: 'yes' }],
        ['no question at all', { kind: 'deck.answer', optionId: 'yes' }],
        ['what an agent asked Tynn for', { kind: 'deck.answer', item: { id: 'tynnreq_1' }, optionId: 'approve' }],
        ['Genie’s own notice', { kind: 'deck.answer', item: { id: 'genie:hosts' }, optionId: 'sync' }],
        ['dismissing another workspace’s', { kind: 'deck.dismiss', item: { ...deckItems[2], workspaceId: 'tynn' }, notes: [] }],
        ['a stale list with one of another workspace in it', { kind: 'deck.dismissStale', ids: ['q_ours', 'q_theirs'] }],
        ['an empty stale list', { kind: 'deck.dismissStale', ids: [] }],
        ['every old question of the workstation', { kind: 'deck.dismissOlder', olderThanMs: 1 }],
        ['a setting', { kind: 'settings.set', key: 'theme', value: 'light' }],
        ['mail', { kind: 'inbox.send', to: A, text: 'hi' }],
        ['a line taken out of a startup file', ALIAS],
        ['Composer installed', INSTALL],
        ['something that is no action', null],
    ])('is refused %s', async (_what, action) => {
        const r = await act(await admitted('W'), action);
        expect(r).toMatchObject({ ok: false }); plain(r);
        expect(asked('features.act')).toBe(0);
    });

    // TWO GUARDS keep it from a setting. One sent as `features.act` is stopped where its answers are let through (above: "is
    // refused a setting"), whatever the rule says. One with a method of its own has only THE RULE before it: hasFullControl.
    it.each([
        ['the program a provider runs', 'providers.chooseProgram', () => ROWS.find((r) => r.method === 'providers.chooseProgram')!.in],
        ['how often an app may wake its own agent', 'agents.setAppWakeCap', () => ROWS.find((r) => r.method === 'agents.setAppWakeCap')!.in],
    ])('a setting only the rule guards is refused: %s', async (_what, method, args) => {
        const w = await admitted('W');
        expect(await w.call(method, ...args())).toMatchObject({ ok: false, reason: 'Only the owner of alphar, or someone with full control of the whole workstation, can do that' });
        expect(asked(method)).toBe(0);
        // The same call from somebody with Control of the whole workstation is taken: it is the link that is refused, not the call.
        await w.call('baton.release');
        expect(await (await admitted('C')).call(method, ...args())).toMatchObject({ ok: true });
        expect(asked(method)).toBe(1);
    });

    // Since Tynn #1260 a window of this release reads a long answer in parts, and follows an agent by `agent.watch`.
    it('cannot read another connection’s answer by asking for its parts', async () => {
        const long = (of: string) => `${of} `.repeat(REMOTE_FRAME_MAX_BYTES / 4);
        fake.outputs.set(A, long('ours')); fake.outputs.set(B, long('theirs'));
        const c = await admitted('C', { drive: false, thisRelease: true }), w = await admitted('W', { thisRelease: true });
        const theirs = partsRef(((await c.call('agents.toolOutput', B, 't1')) as { value?: unknown }).value);
        expect(theirs?.count).toBeGreaterThan(1);
        expect(await w.call('answer.part', theirs!.id, 0)).toMatchObject({ ok: false, reason: 'that part of the answer is not here any more; ask again' });
        // Its own long answer has a name of its own making; under it, it reads its own, and the other's stays with who asked.
        const ours = partsRef(((await w.call('agents.toolOutput', A, 't1')) as { value?: unknown }).value);
        const read = async (from: ReturnType<typeof client>, id: string) => Buffer.from(String(((await from.call('answer.part', id, 0)) as { value?: unknown }).value), 'base64').toString('utf8');
        const mine = await read(w, ours!.id);
        expect(mine).toContain('ours'); expect(mine).not.toContain('theirs');
        expect(await read(c, theirs!.id)).toContain('theirs');
    });

    it('cannot follow another workspace’s agent, nor read back in its chat; Control of the whole workstation can', async () => {
        const w = await admitted('W', { thisRelease: true });
        for (const options of [undefined, { older: true }, { tail: 5 }]) {
            expect(await w.call('agent.watch', B, options)).toMatchObject({ ok: false, reason: `${B} is not in the workspace this link shares` });
        }
        expect(asked('agentDetail')).toBe(0);
        expect(await w.call('agent.watch', A)).toMatchObject({ ok: true });
        const said = (id: string, text: string) => ({ agent: agents.find((a) => a.id === id), rows: [{ id: `${id}:1`, at: 1, event: { kind: 'message', speaker: 'agent', peerName: null, text } }] });
        fake.emit(`agent:${B}`, said(B, 'of the other workspace'));
        fake.emit(`agent:${A}`, said(A, 'of ours'));
        await vi.waitFor(() => expect(JSON.stringify(w.events)).toContain('of ours'));
        expect(JSON.stringify(w.events)).not.toContain('of the other workspace');
        expect(await (await admitted('C', { drive: false, thisRelease: true })).call('agent.watch', B)).toMatchObject({ ok: true });
    });

    it('sees that workspace’s questions, and no other’s', async () => {
        const r = (await (await admitted('W')).call('snapshot')) as unknown as { value: { deckItems: Array<{ id: string }> } };
        expect(r.value.deckItems.map((d) => d.id)).toContain('q_ours');
        expect(r.value.deckItems.map((d) => d.id)).not.toContain('q_theirs');
    });

    it('put on View, it answers nothing', async () => {
        const w = await admitted('W');
        host.setMode('wim', 'view');
        expect(await act(w, { kind: 'deck.answer', item: only, optionId: 'yes' })).toMatchObject({ ok: false });
        expect(asked('features.act')).toBe(0);
    });
});
