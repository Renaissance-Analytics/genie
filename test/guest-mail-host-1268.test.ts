import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { Participant } from '../src/core/inbox.js';
import { GUEST_MAIL_EVENT } from '../src/core/guest-mail.js';
import { CrossStationHost } from '../src/main/cross-station-host.js';
import { GuestMailHost } from '../src/main/guest-mail-host.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { runtimeDir } from '../src/main/paths.js';
import { verifyMemberGrant, type TynnJwk } from '../src/main/relay-grant.js';
import { relayHostLink } from '../src/main/relay-host.js';
import { openRelayMember, PopKeypair } from '../src/main/relay-member.js';
import { buildTicketHostHello } from '../src/main/relay-wire.js';
import { hostRemoteApi, RemoteAccessHost } from '../src/main/remote-access-host.js';
import { fakeRelay } from './relay-fake.js';
import { rmHome } from './helpers/mail.js';

/*
 * AGENT MAIL FROM A SHARE LINK'S GUEST, AS THE MACHINE THAT RECEIVES IT DECIDES IT (Tynn #1268): a real member over the
 * relay, the real relay host with its grant check, the real RemoteHost with its Allow, and a real inbox. Every refused case
 * is counted at the inbox too: refused means nothing stored.
 */

const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 300; i++) { if (ok()) return; await settle(10); }
    throw new Error(`never: ${what}`);
}
const WS_ID = 'ws_host_1';
const tynnKey = generateKeyPairSync('ed25519');
const tynnJwk = { ...(tynnKey.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 'tynn-1', alg: 'EdDSA' } as TynnJwk;
const hostKey = generateKeyPairSync('ed25519');
const HOST_PUBLIC_KEY = (hostKey.publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64');
const hostFingerprint = createHash('sha256').update(Buffer.from(HOST_PUBLIC_KEY, 'base64')).digest('hex');
const thumbprint = (jwk: { crv: string; kty: string; x: string }) => createHash('sha256').update(`{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}"}`, 'utf8').digest('base64url');
function mintGrant(claims: Record<string, unknown>): string {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 'tynn-1' });
    const body = b64({ aud: WS_ID, exp: Math.floor(Date.now() / 1000) + 300, jti: 'g1', sub: 'user_2', name: 'wren', ...claims });
    return `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), tynnKey.privateKey).toString('base64url')}`;
}
/** The owner, on a registered computer of their own. */
const OWNER = { sub: 'user_1', name: 'olive', src: 'owner', src_ws: 'ws_olive', cap: 'control', scope: ['host:all'] };
const ONE = { src: 'invite', cap: 'control', scope: ['workspace:shared'] };
const WHOLE = { src: 'grant', cap: 'control', scope: ['host:all'] };

let home = '';
let relay: ReturnType<typeof fakeRelay>;
let link: ReturnType<typeof relayHostLink>;
let host: RemoteAccessHost;
let inbox: InboxStore;
let mail: GuestMailHost;
let revoked = false;
let checks = 0;
let paused: Set<string>;
let asleep: Set<string>;
const closers: Array<() => void> = [];
const SLUGS = new Map([['shared', 'garden'], ['other', 'attic']]);
const agent = (name: string, workspaceId: string, accessScope: AgentRecord['accessScope']) => agentRecord({ id: mintAgentId(), workspaceId, provider: 'claude', name, accessScope });
let atlas: AgentRecord; let shut: AgentRecord; let chosen: AgentRecord; let open: AgentRecord; let away: AgentRecord;

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie2-guest-mail-'));
    inbox = await InboxStore.open(home);
    revoked = false;
    checks = 0;
    paused = new Set();
    asleep = new Set();
    atlas = agent('atlas', 'shared', 'self');
    shut = agent('shut', 'shared', 'none');
    chosen = agent('chosen', 'shared', 'specific');
    open = agent('open', 'shared', 'all');
    away = agent('away', 'other', 'all');
    await boot();
});

/** This machine's Genie starts: over what it kept in `home`, on a new connection to the relay. */
async function boot(): Promise<void> {
    relay = fakeRelay(() => WS_ID);
    link = relayHostLink({
        socket: relay.socket,
        relayUrl: 'wss://relay.example.com',
        workstationId: WS_ID,
        hello: async () => buildTicketHostHello({ ticket: 'ticket-1', workstationId: WS_ID, fingerprint: 'fp', sign: (d) => sign(null, d, hostKey.privateKey) }),
        fingerprint: hostFingerprint, sign: (d) => sign(null, d, hostKey.privateKey),
        signedInHere: () => 'user_1',
        validateGrant: async (token) => { checks += 1; return revoked ? { ok: false, reason: 'the link was revoked' } : verifyMemberGrant(token, { keys: [tynnJwk], workstationId: WS_ID }); },
        reconnect: { minMs: 0, maxMs: 0 },
        revalidateMs: 0,
        popTimeoutMs: 1_000,
    });
    mail = new GuestMailHost({
        inbox, hostName: 'studio', roster: () => [atlas, shut, chosen, open, away], slugs: () => SLUGS, asleep: () => asleep,
        cannotReceive: (id) => (paused.has(id) ? 'its provider has it paused' : null), answerMs: 400, log: () => {},
    });
    mail.start();
    const api = hostRemoteApi({
        hostName: 'studio',
        own: { snapshot: async () => ({ agents: [], workspaces: [{ id: 'shared', path: '/w/shared' }, { id: 'other', path: '/w/other' }], deckItems: [], signals: {} }) },
        workspaceOfAgent: () => null,
    } as unknown as Parameters<typeof hostRemoteApi>[0]);
    host = await RemoteAccessHost.open({ home, hostName: 'studio', api, transport: link, guestMail: mail });
    link.connect();
    await settle();
}
/** It closes and starts again: every connection is gone, what is on disk stays. */
async function restart(): Promise<void> {
    for (const c of closers.splice(0)) c();
    mail.stop();
    link.close();
    await host.close();
    await boot();
}
afterEach(async () => {
    for (const c of closers.splice(0)) c();
    mail.stop();
    link.close();
    await host.close();
    await rmHome(home, { recursive: true, force: true });
});

/** Each message's id its own, as a Genie's are: one of the same person's other window is not a repeat. */
let sentIds = 0;
interface Answer { ok: boolean; value?: unknown; reason?: string; code?: string }
interface Pushed { kind: string; id?: string; from?: { name: string; workspace: string }; to?: string; text?: string; reads?: Array<{ id: string; readAt: string }> }

/** A visitor's Genie. `answer`: what it says to a reply handed to it (null: nothing). */
async function visitor(claims: Record<string, unknown>, o: { allow?: boolean; answer?: boolean | null } = {}) {
    const pop = PopKeypair.generate();
    const opened = await openRelayMember({ socket: relay.socket, relayUrl: 'wss://relay.example.com', workstationId: WS_ID, grant: mintGrant({ cnf: { jkt: thumbprint(pop.publicJwk) }, ...claims }), hostPublicKey: HOST_PUBLIC_KEY, pop });
    if (!opened.ok) throw new Error(opened.reason);
    const t = opened.transport;
    const heard: Array<Record<string, unknown>> = [];
    let ended = false;
    let n = 0;
    t.onClose(() => { ended = true; });
    t.onMessage((text) => {
        const m = JSON.parse(text) as Record<string, unknown>;
        heard.push(m);
        const p = m.payload as Pushed | undefined;
        const taken = o.answer === undefined ? true : o.answer;
        if (m.kind === 'event' && m.channel === GUEST_MAIL_EVENT && p?.kind === 'mail' && taken !== null) t.send(JSON.stringify({ kind: 'call', id: -(++n), method: 'guestmail.took', args: [{ id: p.id, taken }] }));
    });
    t.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' }, label: 'viewer' }));
    if (claims.src !== 'owner') {
        await until(() => host.status().pairRequests.length > 0, 'the host asks to let the guest in');
        if (o.allow !== false) host.answerPair(host.status().pairRequests.at(-1)!.id, true);
    }
    if (o.allow !== false) await until(() => heard.some((m) => m.kind === 'welcome'), 'a welcome');
    closers.push(() => t.close());
    const call = async (method: string, arg: unknown = {}): Promise<Answer> => {
        // Negative, as the visitor's own Genie says them beside its window's calls.
        const id = -(++n);
        t.send(JSON.stringify({ kind: 'call', id, method, args: [arg] }));
        await until(() => ended || heard.some((m) => m.kind === 'result' && m.id === id), `${method} answered`);
        return (heard.find((m) => m.kind === 'result' && m.id === id) ?? { ok: false, reason: 'ended' }) as unknown as Answer;
    };
    return {
        t, call, ended: () => ended, answers: () => heard.filter((m) => m.kind === 'result'),
        pushed: () => heard.filter((m) => m.kind === 'event' && m.channel === GUEST_MAIL_EVENT).map((m) => m.payload as Pushed),
        write: (to: string, more: Record<string, unknown> = {}) => call('guestmail.deliver', { id: `msg_v${++sentIds}`, from: { name: 'scout', workspace: 'lab' }, to, text: 'hello', ...more }),
    };
}
const stored = () => inbox.all().filter((m) => m.origin !== undefined);
const words = (a: Answer) => ({ ok: a.ok, reason: a.reason });

describe('a control link to one workspace', () => {
    it('lists that workspace’s agents only, each open or closed with the reason', async () => {
        const v = await visitor(ONE);
        expect(await v.call('guestmail.roster')).toMatchObject({ ok: true, value: { agents: [
            { name: 'atlas', workspace: 'garden', closed: null },
            { name: 'shut', workspace: 'garden', closed: 'takes no mail' },
            { name: 'chosen', workspace: 'garden', closed: 'takes mail from chosen agents only' },
            { name: 'open', workspace: 'garden', closed: null },
        ] } });
    });

    it('its agent’s mail arrives, from the person the grant names and not from what the caller says of itself', async () => {
        const v = await visitor(ONE);
        const r = await v.write('atlas@garden', { station: 'ws_mine', guest: 'guest-0', sentAt: '2001-01-01T00:00:00.000Z' });
        expect(r.ok, r.reason).toBe(true);
        const [m] = stored();
        const guest = `guest-${createHash('sha256').update('user_2').digest('hex').slice(0, 32)}`;
        expect(m).toMatchObject({ to: atlas.id, from: `peer:${guest}:scout@lab`, text: 'hello', attachments: [], origin: { station: guest, stationName: 'wren', person: true } });
        // This machine's clock, not a stranger's.
        expect(Math.abs(Date.parse(m!.sentAt) - Date.now())).toBeLessThan(60_000);
        expect(JSON.stringify(m)).not.toContain('user_2');
    });

    it('the same message twice is stored once', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden', { id: 'msg_same' });
        expect((await v.write('atlas@garden', { id: 'msg_same' })).ok).toBe(true);
        expect(stored()).toHaveLength(1);
    });

    it('a closed agent is refused with its reason; one of another workspace, an id and a name nobody has, all in the same words', async () => {
        const v = await visitor(ONE);
        expect(await v.write('shut@garden')).toMatchObject({ ok: false, reason: 'shut@garden on studio takes no mail', code: 'scope' });
        expect(await v.write('chosen@garden')).toMatchObject({ ok: false, reason: 'chosen@garden on studio takes mail from chosen agents only', code: 'scope' });
        for (const to of ['away@attic', 'nobody@garden', atlas.id, 'human']) expect(await v.write(to), to).toMatchObject({ ok: false, reason: `nobody at ${to} on studio`, code: 'no-address' });
        expect(stored()).toEqual([]);
    });

    it('an agent whose workspace was hibernated since is not there', async () => {
        const v = await visitor(ONE);
        asleep.add('shared');
        expect(words(await v.write('atlas@garden'))).toEqual({ ok: false, reason: 'nobody at atlas@garden on studio' });
        expect(stored()).toEqual([]);
    });

    it('an agent its provider has paused takes none', async () => {
        const v = await visitor(ONE);
        paused.add(atlas.id);
        expect(words(await v.write('atlas@garden'))).toEqual({ ok: false, reason: 'atlas@garden on studio cannot take mail right now: its provider has it paused' });
        expect(stored()).toEqual([]);
    });

    it('what is not a message is refused: a sender that is no plain name, no text, too much text', async () => {
        const v = await visitor(ONE);
        for (const bad of [{ from: { name: 'a b', workspace: 'lab' } }, { from: { name: 'scout', workspace: 'lab:x' } }, { from: null }, { text: 7 }, { text: '' }, { text: 'x'.repeat(256 * 1024 + 1) }, { id: '' }, { to: 7 }]) {
            expect(words(await v.write('atlas@garden', bad)), Object.keys(bad)[0]).toEqual({ ok: false, reason: 'that is not a message studio takes' });
        }
        expect(stored()).toEqual([]);
    });

    it('takes no control: the person here keeps driving', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden');
        expect(host.remote.connections().map((c) => c.driving)).toEqual([false]);
    });

    it('so many a minute from one person, over all their connections', async () => {
        const [a, b] = [await visitor(ONE), await visitor(ONE)];
        for (let i = 0; i < 30; i++) expect((await (i % 2 ? a : b).write('atlas@garden')).ok, String(i)).toBe(true);
        expect(await a.write('atlas@garden')).toMatchObject({ ok: false, reason: expect.stringMatching(/^too much mail/) });
        expect(await b.write('atlas@garden')).toMatchObject({ ok: false });
        expect(stored()).toHaveLength(30);
    }, 30_000);
});

describe('a control link to the whole workstation', () => {
    it('lists every workspace’s agents, and is in none of them', async () => {
        const v = await visitor(WHOLE);
        expect(await v.call('guestmail.roster')).toMatchObject({ ok: true, value: { agents: expect.arrayContaining([
            { name: 'atlas', workspace: 'garden', closed: 'takes mail from its own workspace only' },
            { name: 'away', workspace: 'attic', closed: null },
        ]) } });
        expect(words(await v.write('atlas@garden'))).toEqual({ ok: false, reason: 'atlas@garden on studio takes mail from its own workspace only' });
        expect((await v.write('away@attic')).ok).toBe(true);
        expect(stored().map((m) => m.to)).toEqual([away.id]);
    });
});

describe('who sends none, and sees no agent', () => {
    const refusedBoth = async (v: Awaited<ReturnType<typeof visitor>>, reason: string) => {
        expect(words(await v.call('guestmail.roster'))).toEqual({ ok: false, reason });
        expect(words(await v.write('open@garden'))).toEqual({ ok: false, reason });
        expect(stored()).toEqual([]);
    };

    it('a read-only link', async () => {
        await refusedBoth(await visitor({ ...ONE, cap: 'readonly' }), 'this link gives read-only access to studio, so it carries no agent mail');
    });

    it('a person set to view only here', async () => {
        const v = await visitor(ONE);
        host.remote.setMode('wren', 'view');
        await refusedBoth(v, 'studio set this connection to view only, so it carries no agent mail');
        host.remote.setMode('wren', 'control');
        expect((await v.write('open@garden')).ok).toBe(true);
    });

    it('any guest while changes are blocked here', async () => {
        const v = await visitor(WHOLE);
        host.remote.lock();
        await refusedBoth(v, 'changes are blocked on studio, so it takes no agent mail');
    });

    it('a guest nobody has let in yet', async () => {
        const v = await visitor(ONE, { allow: false });
        // Not even answered: this machine reads nothing of theirs but their hello.
        v.t.send(JSON.stringify({ kind: 'call', id: -1, method: 'guestmail.deliver', args: [{ id: 'msg_early', from: { name: 'scout', workspace: 'lab' }, to: 'open@garden', text: 'hello' }] }));
        v.t.send(JSON.stringify({ kind: 'call', id: -2, method: 'guestmail.roster', args: [{}] }));
        await settle(300);
        expect(v.answers()).toEqual([]);
        expect(stored()).toEqual([]);
        // The same words once let in are taken: it was the Allow that was missing.
        host.answerPair(host.status().pairRequests.at(-1)!.id, true);
        await settle(100);
        expect((await v.write('open@garden')).ok).toBe(true);
    });

    it('the owner’s own window: this is for other people', async () => {
        await refusedBoth(await visitor(OWNER), 'this mail is for another person’s agents, over a share link');
    });

    it('a person whose agent mail was turned off here, on every connection of theirs; not another with the same name', async () => {
        const [v, second, namesake] = [await visitor(ONE), await visitor(ONE), await visitor({ ...ONE, sub: 'user_3' })];
        const rows = () => host.remote.connections().map((c) => c.agentMail);
        expect(rows()).toEqual([true, true, true]);
        await host.remote.setAgentMail(host.remote.connections()[0]!.id, false);
        expect(rows()).toEqual([false, false, true]);
        await refusedBoth(v, 'agent mail is turned off for you on studio');
        await refusedBoth(second, 'agent mail is turned off for you on studio');
        expect((await namesake.write('open@garden')).ok).toBe(true);
        const again = await visitor(ONE);
        expect((await again.write('open@garden')).ok, 'still off when they come back').toBe(false);
        await host.remote.setAgentMail(host.remote.connections()[0]!.id, true);
        expect((await v.write('open@garden')).ok).toBe(true);
    });

    it('turned off, it stays off when Genie starts again: for that person, whatever they are called now, and nobody else', async () => {
        await visitor(ONE);
        await host.remote.setAgentMail(host.remote.connections()[0]!.id, false);
        await restart();
        const [v, other] = [await visitor({ ...ONE, name: 'a new name' }), await visitor({ ...ONE, sub: 'user_3' })];
        expect(host.remote.connections().map((c) => c.agentMail)).toEqual([false, true]);
        await refusedBoth(v, 'agent mail is turned off for you on studio');
        expect((await other.write('open@garden')).ok).toBe(true);
        // Who they are is on disk as this host names them: neither their account nor their name.
        const dir = runtimeDir(home);
        const kept = (await Promise.all((await readdir(dir)).filter((f) => f.startsWith('guest-mail')).map((f) => readFile(join(dir, f), 'utf8')))).join('');
        expect(kept).toContain('guest-');
        expect(kept).not.toMatch(/user_2|wren|a new name/);

        await host.remote.setAgentMail(host.remote.connections()[0]!.id, true);
        await restart();
        expect((await (await visitor(ONE)).write('open@garden')).ok, 'turned on again, and that is kept too').toBe(true);
    }, 30_000);

    it('what was kept cannot be read: nobody’s agents write until the person here says so, and the file is left as it is', async () => {
        await visitor(ONE);
        await host.remote.setAgentMail(host.remote.connections()[0]!.id, false);
        const file = join(runtimeDir(home), 'guest-mail-off.json');
        await writeFile(file, '{ "off": [');
        await restart();
        const v = await visitor({ ...ONE, sub: 'user_3' });
        expect(host.remote.connections().map((c) => c.agentMail)).toEqual([false]);
        expect((await v.write('open@garden')).ok).toBe(false);
        await expect(host.remote.setAgentMail(host.remote.connections()[0]!.id, true)).rejects.toThrow(/until Genie closes/);
        expect((await v.write('open@garden')).ok).toBe(true);
        expect(await readFile(file, 'utf8')).toBe('{ "off": [');
    }, 30_000);

    it('the switch is shown for no connection that carries no agent mail', async () => {
        await visitor(OWNER);
        await visitor({ ...ONE, cap: 'readonly' });
        expect(host.remote.connections().map((c) => 'agentMail' in c)).toEqual([false, false]);
    });
});

describe('the grant is asked about again for every message', () => {
    it('a link revoked since: nothing is stored, and the connection ends', async () => {
        const v = await visitor(ONE);
        const before = checks;
        expect((await v.write('atlas@garden')).ok).toBe(true);
        expect(checks).toBe(before + 1);
        revoked = true;
        expect((await v.write('atlas@garden')).ok).toBe(false);
        await until(v.ended, 'the connection ended');
        expect(stored()).toHaveLength(1);
    });
});

describe('an agent here answers', () => {
    const from = () => stored().at(-1)!.from as string;

    it('the answer goes over the connection its mail came by, and is delivered once their Genie took it', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden');
        expect(await mail.send(atlas, from(), 'hello back')).toMatchObject({ ok: true, delivered: true, queued: false });
        expect(v.pushed()).toEqual([expect.objectContaining({ kind: 'mail', from: { name: 'atlas', workspace: 'garden' }, to: 'scout@lab', text: 'hello back' })]);
        expect(inbox.all().at(-1)).toMatchObject({ from: atlas.id, outbound: { state: 'delivered', stationName: 'wren', person: true } });
    });

    it('their Genie does not take it, or says nothing: refused, and nothing waits', async () => {
        for (const [answer, reason] of [[false, 'wren’s Genie did not take it. Nothing was sent.'], [null, 'wren’s Genie did not say it took it, so it may not have arrived.']] as const) {
            const v = await visitor(ONE, { answer });
            await v.write('atlas@garden');
            expect(await mail.send(atlas, from(), 'hello back')).toEqual({ ok: false, reason });
            expect(inbox.all().at(-1)!.outbound).toMatchObject({ state: 'refused' });
            v.t.close();
            await until(() => host.remote.connections().length === 0, 'gone');
        }
    });

    it('nobody else here may use that address, and nobody may write first', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden');
        const refused = { ok: false, reason: 'scout@lab is another person’s agent: you can answer it only while they are connected and after it wrote to you. Nothing was sent.' };
        expect(await mail.send(open, from(), 'hi')).toEqual(refused);
        expect(await mail.send(atlas, from().replace('scout', 'other'), 'hi')).toEqual({ ok: false, reason: refused.reason.replace('scout', 'other') });
        expect(v.pushed()).toEqual([]);
        expect(await mail.send(atlas, 'bolt@garden', 'hi'), 'an address here').toBeNull();
        expect(await mail.send(atlas, 'peer:01m88dzykbnbx4kwj2ptpje92z:bolt@garden', 'hi'), 'the owner’s own workstation').toBeNull();
    });

    it('not after they left, nor over a new connection until the agent wrote again', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden');
        const to = from();
        v.t.close();
        await until(() => host.remote.connections().length === 0, 'gone');
        const before = inbox.all().length;
        expect(await mail.send(atlas, to, 'late')).toEqual({ ok: false, reason: 'scout@lab is another person’s agent: you can answer it only while they are connected and after it wrote to you. Nothing was sent.' });
        const back = await visitor(ONE);
        expect(await mail.send(atlas, to, 'late')).toMatchObject({ ok: false });
        expect(inbox.all(), 'not kept either').toHaveLength(before);
        expect(back.pushed()).toEqual([]);
        await back.write('atlas@garden');
        expect(await mail.send(atlas, to, 'now')).toMatchObject({ ok: true });
    });

    it('not once they are on view only, turned off, locked out or revoked', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden');
        const to = from();
        const id = host.remote.connections()[0]!.id;
        host.remote.setMode('wren', 'view');
        expect(await mail.send(atlas, to, 'x')).toMatchObject({ ok: false });
        host.remote.setMode('wren', 'control');
        await host.remote.setAgentMail(id, false);
        expect(await mail.send(atlas, to, 'x')).toMatchObject({ ok: false });
        await host.remote.setAgentMail(id, true);
        host.remote.lock();
        expect(await mail.send(atlas, to, 'x')).toMatchObject({ ok: false });
        host.remote.unlock();
        expect(await mail.send(atlas, to, 'x'), 'CONTROL').toMatchObject({ ok: true });
        revoked = true;
        expect(await mail.send(atlas, to, 'x')).toMatchObject({ ok: false });
        expect(v.pushed().filter((p) => p.kind === 'mail')).toHaveLength(1);
    });

    it('turned off while the answer is being kept: it does not go', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden');
        const id = host.remote.connections()[0]!.id;
        const real = inbox.send.bind(inbox);
        inbox.send = async (input) => { const m = await real(input); await host.remote.setAgentMail(id, false); return m; };
        expect(await mail.send(atlas, from(), 'x')).toEqual({ ok: false, reason: 'agent mail is turned off for you on studio. Nothing was sent.' });
        expect(inbox.all().at(-1)!.outbound).toMatchObject({ state: 'refused' });
        expect(v.pushed()).toEqual([]);
    });

    it('their connection drops while it waits: refused at once', async () => {
        const v = await visitor(ONE, { answer: null });
        await v.write('atlas@garden');
        const sent = mail.send(atlas, from(), 'x');
        await until(() => v.pushed().length === 1, 'handed over');
        v.t.close();
        expect(await sent).toEqual({ ok: false, reason: 'wren left before their Genie said it took it, so it may not have arrived.' });
    });
});

describe('read receipts, both ways, over the same connection', () => {
    it('what was read here is told to them once, by their own id', async () => {
        const v = await visitor(ONE);
        const other = await visitor({ ...ONE, sub: 'user_3', name: 'finch' });
        await v.write('atlas@garden', { id: 'msg_theirs' });
        await inbox.receive({ participant: atlas.id as Participant });
        await until(() => v.pushed().some((p) => p.kind === 'read'), 'told');
        await inbox.receive({ participant: atlas.id as Participant });
        await settle();
        expect(v.pushed().filter((p) => p.kind === 'read')).toEqual([{ kind: 'read', reads: [{ id: 'msg_theirs', readAt: expect.any(String) }] }]);
        expect(other.pushed()).toEqual([]);
    });

    it('they say what they read of this host’s answers, and of nobody else’s mail', async () => {
        const v = await visitor(ONE);
        const other = await visitor({ ...ONE, sub: 'user_3', name: 'finch' });
        await v.write('atlas@garden');
        await mail.send(atlas, stored()[0]!.from as string, 'hello back');
        const sent = inbox.all().at(-1)!;
        const reads = { reads: [{ id: sent.id, readAt: new Date().toISOString() }] };
        expect(await other.call('guestmail.read', reads)).toMatchObject({ ok: true, value: { changed: 0 } });
        expect(await v.call('guestmail.read', reads)).toMatchObject({ ok: true, value: { changed: 1 } });
        expect(inbox.all().find((m) => m.id === sent.id)!.readAt).not.toBeNull();
    });
});

describe('the mail between the owner’s own workstations leaves it alone', () => {
    it('dials nobody for a guest’s mail, its receipts or an answer a restart left', async () => {
        const v = await visitor(ONE, { answer: null });
        await v.write('atlas@garden');
        const waiting = mail.send(atlas, stored()[0]!.from as string, 'x');
        await until(() => inbox.all().some((m) => m.outbound?.state === 'queued'), 'on its way');
        const dialled: string[] = [];
        const timers: Array<() => void> = [];
        const cross = new CrossStationHost({
            inbox, roster: () => [atlas], slugs: () => SLUGS, sharedIdOf: () => null, asleep: () => asleep, self: () => 'ws_self',
            stations: async () => { dialled.push('listed'); return []; }, link: async (s) => { dialled.push(s); throw new Error('no'); },
            mode: () => 'queue', personConnected: () => false, log: () => {}, schedule: (_ms, fn) => { timers.push(fn); return () => {}; },
        });
        cross.start();
        await inbox.receive({ participant: atlas.id as Participant });
        for (const t of timers.splice(0)) t();
        await cross.idle();
        cross.stop();
        expect(dialled).toEqual([]);
        await waiting;
    });

    it('nor for one read after they left', async () => {
        const v = await visitor(ONE);
        await v.write('atlas@garden');
        v.t.close();
        await until(() => host.remote.connections().length === 0, 'gone');
        await inbox.receive({ participant: atlas.id as Participant });
        expect(inbox.receiptsOwed(stored()[0]!.origin!.station), 'CONTROL: read, and not told').toHaveLength(1);
        expect(inbox.stationsOwedReceipts()).toEqual([]);
    });

    it('an answer a restart left on its way is said not delivered, once Genie starts again', async () => {
        const to = 'peer:guest-0a:scout@lab' as Participant;
        const left = await inbox.send({ from: atlas.id, to, text: 'x', outbound: { station: 'guest-0a', stationName: 'wren', person: true } });
        mail.start();
        await until(() => inbox.all().find((m) => m.id === left.id)!.outbound!.state === 'refused', 'settled');
    });
});
