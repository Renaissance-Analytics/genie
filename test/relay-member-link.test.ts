import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DeviceLinkService, type DeviceLinkEvent, type RelayMemberPorts } from '../src/main/device-link-service.js';
import { genieCatalog, RELAY_MEMBER_ELEMENT } from '../src/main/genie-catalog.js';
import type { RelayMemberTransport } from '../src/main/relay-member.js';
import { PopKeypair } from '../src/main/relay-member.js';
import { RemoteBrowsers } from '../src/main/remote-browsers.js';

/*
 * A PILOT'S CONNECTION TO ANOTHER WORKSTATION IS GENIE-HOST'S (Tynn #552, host split P5d.4; audit M-e: "the host dials, the
 * window gets a channel handle, never the token"). genie-host mints the Tynn grant with its own account, holds the proof
 * key, opens the relay member and renews its grant; the window speaks the remote protocol on a CHANNEL, and gets that
 * workstation's `.gen` sites through a door genie-host opens. No grant, no key, ever crosses to the window.
 */

const GRANT = 'GRANT-SECRET-eyJhbGciOi';

function fakeTransport() {
    const messages = new Set<(t: string) => void>();
    const closes = new Set<() => void>();
    const sent: string[] = [];
    let because: string | null = null;
    const t = {
        send: (text: string) => { sent.push(text); },
        onMessage: (l: (t: string) => void) => { messages.add(l); return () => messages.delete(l); },
        onClose: (l: () => void) => { closes.add(l); return () => closes.delete(l); },
        close: () => { for (const l of [...closes]) l(); },
        closedBecause: () => because,
        openSite: async (host: string) => ({ ok: true as const, stream: null as never, ca: `CA-for-${host}` }),
    };
    return { transport: t as unknown as RelayMemberTransport, sent, hear: (text: string) => { for (const l of [...messages]) l(text); }, drop: (reason: string) => { because = reason; for (const l of [...closes]) l(); } };
}

function rig(over: Partial<RelayMemberPorts> = {}, browsers = new RemoteBrowsers(async () => ({ port: 47001, close: () => {} }))) {
    const events: Array<{ owner: string; event: DeviceLinkEvent }> = [];
    const minted: Array<{ workstationId: string; jwk: unknown }> = [];
    const opened: Array<{ relayUrl: string; workstationId: string; grant: string; hostPublicKey?: string | null; name?: string | null; renew?: () => Promise<unknown> }> = [];
    const t = fakeTransport();
    const relay: RelayMemberPorts = {
        signedIn: () => true,
        keypair: () => PopKeypair.generate(),
        mint: async (workstationId, jwk) => { minted.push({ workstationId, jwk }); return { ok: true, token: GRANT, relayEndpoint: 'wss://relay.tynn.test', hostPublicKey: 'HOST-KEY-FROM-TYNN' }; },
        open: async (input) => { opened.push(input); return { ok: true, transport: t.transport }; },
        ...over,
    };
    const service = new DeviceLinkService({ tokens: { hosts: async () => [], forget: async () => ({ ok: true }), remember: async () => ({ ok: true }), lookup: async () => null } as never, socket: () => { throw new Error('no device sockets here'); }, send: (owner, event) => events.push({ owner, event }), log: () => {}, relay, browsers });
    return { service, events, minted, opened, t };
}

describe('the relay member, in genie-host', () => {
    // Audit M-a (P9.2): the member checks the host against the key TYNN named with this grant, so it must be given it.
    it('hands the member the host key Tynn named with the grant', async () => {
        const r = rig();
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        expect(r.opened).toHaveLength(1);
        expect(r.opened[0]!.hostPublicKey).toBe('HOST-KEY-FROM-TYNN');
    });

    it('Tynn naming no host key is handed on as none (the member refuses before it dials); the machine’s name goes with it, for the words', async () => {
        const r = rig({
            mint: async () => ({ ok: true, token: GRANT, relayEndpoint: 'wss://relay.tynn.test', hostPublicKey: null }),
            name: async (workstationId) => (workstationId === 'ws_alpha' ? 'alphar' : null),
        });
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        expect(r.opened).toHaveLength(1);
        expect(r.opened[0]!.hostPublicKey).toBeNull();
        expect(r.opened[0]!.name).toBe('alphar');
    });

    it('a name that cannot be read does not stop the connection: it opens with no name', async () => {
        const r = rig({ name: async () => { throw new Error('Tynn could not be reached'); } });
        expect(await r.service.call('window-1', 'openRelay', ['ws_alpha'])).toMatchObject({ ok: true });
        expect(r.opened[0]!.name ?? null).toBeNull();
        expect(r.opened[0]!.hostPublicKey).toBe('HOST-KEY-FROM-TYNN');
    });

    it('a renewal’s answer never changes the host key the session was opened with', async () => {
        let n = 0;
        const r = rig({ mint: async () => ({ ok: true, token: GRANT, relayEndpoint: 'wss://relay.tynn.test', hostPublicKey: `KEY-${++n}` }) });
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        const renewed = await r.opened[0]!.renew!();
        expect(renewed).toMatchObject({ ok: true });
        expect(r.opened).toHaveLength(1);
        expect(r.opened[0]!.hostPublicKey).toBe('KEY-1');
    });

    it('mints the grant for its own key, opens the member, says the step, and hands the window a channel', async () => {
        const r = rig();
        const result = await r.service.call('window-1', 'openRelay', ['ws_alpha']) as { ok: boolean; channel?: string };
        expect(result).toMatchObject({ ok: true, channel: expect.stringMatching(/^relay_/) });
        expect(r.minted.map((m) => m.workstationId)).toEqual(['ws_alpha']);
        expect(r.opened).toMatchObject([{ relayUrl: 'wss://relay.tynn.test', workstationId: 'ws_alpha', grant: GRANT }]);
        expect(r.events.filter((e) => e.event.type === 'step')).toEqual([{ owner: 'window-1', event: { type: 'step', workstationId: 'ws_alpha', step: 'relay' } }]);
        // Frames both ways, on the channel; the window that opened it alone may use it.
        r.t.hear('{"kind":"welcome"}');
        expect(r.events.at(-1)).toEqual({ owner: 'window-1', event: { type: 'frame', channel: result.channel, text: '{"kind":"welcome"}' } });
        await r.service.call('window-2', 'send', [result.channel, 'not yours']);
        await r.service.call('window-1', 'send', [result.channel, '{"kind":"call"}']);
        expect(r.t.sent).toEqual(['{"kind":"call"}']);
        r.t.drop('the relay closed the session');
        expect(r.events.at(-1)).toEqual({ owner: 'window-1', event: { type: 'closed', channel: result.channel, reason: 'the relay closed the session' } });
    });

    it('the grant and the key never reach the window: not in an answer, not in an event (control: the relay got the grant)', async () => {
        const r = rig();
        const result = await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        r.t.hear('{"kind":"welcome"}');
        const via = await r.service.call('window-1', 'browserVia', [(result as { channel: string }).channel]);
        const toWindow = JSON.stringify([result, via, r.events.map((e) => e.event)]);
        expect(r.opened[0]?.grant).toBe(GRANT);
        expect(toWindow).not.toContain(GRANT);
        expect(toWindow).not.toMatch(/"d"\s*:/); // no private JWK member
        expect(toWindow).not.toContain('relayEndpoint');
    });

    it('a new connection asks for a grant for a new key: nothing of the one before is used again (Tynn #1587)', async () => {
        const r = rig();
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        r.t.drop('Tynn no longer allows this connection.');
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        expect(r.minted).toHaveLength(2);
        expect(r.minted[1]!.jwk).not.toEqual(r.minted[0]!.jwk);
    });

    it('a renewal mints for the SAME key; the key generated once', async () => {
        let keys = 0;
        const r = rig({ keypair: () => { keys += 1; return PopKeypair.generate(); } });
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        await r.opened[0]!.renew!();
        expect(keys).toBe(1);
        expect(r.minted).toHaveLength(2);
        expect(r.minted[1]!.jwk).toEqual(r.minted[0]!.jwk);
    });

    it('says where it failed: signed out, Tynn\'s refusal (for the window to word), the relay', async () => {
        expect(await rig({ signedIn: () => false }).service.call('w', 'openRelay', ['ws_alpha'])).toEqual({ ok: false, reason: 'sign in to Tynn to connect to a Tynn workstation', signIn: true });
        const refused = { ok: false as const, reason: 'not your workstation', refusedByTynn: true as const };
        const noWayIn = rig({ mint: async () => refused });
        expect(await noWayIn.service.call('w', 'openRelay', ['ws_alpha'])).toEqual({ ok: false, stage: 'tynn', refusal: refused });
        // The step is said only once Tynn gave the way in, and the relay is not dialled without it.
        expect(noWayIn.events.filter((e) => e.event.type === 'step')).toEqual([]);
        expect(noWayIn.opened).toEqual([]);
        expect(await rig({ open: async () => ({ ok: false, reason: 'the relay did not answer' }) }).service.call('w', 'openRelay', ['ws_alpha'])).toEqual({ ok: false, stage: 'relay', reason: 'the relay did not answer' });
        expect(await rig().service.call('w', 'openRelay', [''])).toMatchObject({ ok: false });
    });

    it('no local role gate on a relay dial: Tynn decides the grant (Tynn #963; a share link is how a drone opens a host)', async () => {
        const asDrone = rig({ refusal: () => 'this workstation is a drone: it does not connect out' } as unknown as Partial<RelayMemberPorts>);
        expect(await asDrone.service.call('w', 'openRelay', ['ws_alpha'])).toMatchObject({ ok: true });
        expect(asDrone.minted.map((m) => m.workstationId)).toEqual(['ws_alpha']);
    });

    it('the browser\'s door to that workstation\'s sites is genie-host\'s: its port, and its CA once a site answered, said to the window', async () => {
        const r = rig();
        const { channel } = await r.service.call('window-1', 'openRelay', ['ws_alpha']) as { channel: string };
        expect(await r.service.call('window-1', 'browserVia', [channel])).toEqual({ ok: true, key: 'relay:ws_alpha', port: 47001, ca: null });
        expect(await r.service.call('window-2', 'browserVia', [channel])).toMatchObject({ ok: false });
    });

    // Two windows on one workstation share its one browser window (Tynn #1261): the older channel's word came last, with
    // a closed door and no CA, and the site did not open: ERR_FAILED, then ERR_PROXY_CONNECTION_FAILED.
    it('two connections to one workstation: every word about the browser names the open door and the CA', async () => {
        const doors: Array<{ port: number; closed: boolean; open: (host: string) => Promise<unknown> }> = [];
        const browsers = new RemoteBrowsers(async (input) => { const d = { port: 47001 + doors.length, closed: false, open: input.open }; doors.push(d); return { port: d.port, close: () => { d.closed = true; } }; });
        const r = rig({ open: async () => ({ ok: true, transport: fakeTransport().transport }) }, browsers);
        const [one, two] = [await r.service.call('window-1', 'openRelay', ['ws_alpha']), await r.service.call('window-2', 'openRelay', ['ws_alpha'])] as Array<{ channel: string }>;
        await r.service.call('window-2', 'browserVia', [two!.channel]);
        const via = await r.service.call('window-1', 'browserVia', [one!.channel]) as { port: number };
        await doors.find((d) => d.port === via.port)!.open('app.gen');
        const said = r.events.map((e) => e.event).filter((e) => e.type === 'via');
        expect(said).toHaveLength(2);
        for (const e of said) expect(e).toMatchObject({ port: via.port, ca: 'CA-for-app.gen' });
        expect(doors.filter((d) => !d.closed).map((d) => d.port)).toEqual([via.port]);
    });

    // A page left open when the connection went is loaded again by a reload, with nothing opened from Genie (Tynn #1261).
    it('after a reconnect the browser is told the new door at once; a workstation nobody browsed gets none', async () => {
        const doors: Array<{ port: number; closed: boolean; open: (host: string) => Promise<unknown> }> = [];
        const browsers = new RemoteBrowsers(async (input) => { const d = { port: 47001 + doors.length, closed: false, open: input.open }; doors.push(d); return { port: d.port, close: () => { d.closed = true; } }; });
        const dialled: Array<ReturnType<typeof fakeTransport>> = [];
        const r = rig({ open: async () => { const t = fakeTransport(); dialled.push(t); return { ok: true, transport: t.transport }; } }, browsers);
        const vias = () => r.events.map((e) => e.event).filter((e) => e.type === 'via');
        const first = await r.service.call('window-1', 'openRelay', ['ws_alpha']) as { channel: string };
        await r.service.call('window-1', 'browserVia', [first.channel]);
        dialled[0]!.drop('the link is revoked');
        expect(doors.map((d) => d.closed)).toEqual([true]);
        const again = await r.service.call('window-2', 'openRelay', ['ws_alpha']) as { channel: string };
        await new Promise((done) => setTimeout(done, 0));
        expect(vias()).toEqual([{ type: 'via', channel: again.channel, key: 'relay:ws_alpha', port: 47002, ca: null }]);
        await doors[1]!.open('app.gen');
        expect(vias().at(-1)).toMatchObject({ port: 47002, ca: 'CA-for-app.gen' });
        // CONTROL: no browser was ever opened on this one, so no door is made for it.
        await r.service.call('window-1', 'openRelay', ['ws_beta']);
        await new Promise((done) => setTimeout(done, 0));
        expect(doors).toHaveLength(2);
    });

    // Two connections to one workstation, only one of them let in by its person (Tynn #1261): the browser stood on the other,
    // and somebody who WAS let in read "has not let this connection in".
    describe('of two connections the host has let in one', () => {
        const two = async () => {
            const asked: string[] = [];
            const dialled: Array<ReturnType<typeof fakeTransport>> = [];
            let ask: (host: string) => Promise<unknown> = async () => { throw new Error('no door'); };
            const browsers = new RemoteBrowsers(async (input) => { ask = input.open; return { port: 47001, close: () => {} }; });
            const r = rig({ open: async () => {
                const t = fakeTransport(), name = `connection ${dialled.length + 1}`;
                (t.transport as { openSite: unknown }).openSite = async () => { asked.push(name); return { ok: true, stream: null }; };
                dialled.push(t);
                return { ok: true, transport: t.transport };
            } }, browsers);
            const dial = async (owner: string) => (await r.service.call(owner, 'openRelay', ['ws_alpha']) as { channel: string }).channel;
            const letIn = (n: number) => { dialled[n - 1]!.hear(JSON.stringify({ kind: 'welcome', connectionId: `c${n}`, host: 'studio', isOwner: false, workspaceId: 'sample' })); };
            return { r, dial, letIn, dialled, asked, ask: async () => { await ask('app.gen'); return asked.at(-1); } };
        };

        it('the one not let in browsed last: the site is asked for on the other', async () => {
            const t = await two();
            const mine = await t.dial('window-1'), other = await t.dial('window-2');
            await t.r.service.call('window-1', 'browserVia', [mine]);
            await t.r.service.call('window-2', 'browserVia', [other]);
            // CONTROL: while the host has let in neither, the last to browse is asked, and the host's own words are shown.
            expect(await t.ask()).toBe('connection 2');
            t.letIn(1);
            expect(await t.ask()).toBe('connection 1');
            // Once both are in, the last to browse again.
            t.letIn(2);
            expect(await t.ask()).toBe('connection 2');
        });

        it('two windows come back after a drop, and only the second is let in: a reload is asked on the second', async () => {
            const t = await two();
            await t.r.service.call('window-1', 'browserVia', [await t.dial('window-1')]);
            t.letIn(1);
            t.dialled[0]!.drop('gone');
            await t.dial('window-1');
            await t.dial('window-2');
            await new Promise((done) => setTimeout(done, 0));
            t.letIn(3);
            expect(await t.ask()).toBe('connection 3');
        });

        it('both let in: Open in either window asks on that window’s own connection, so by its own link’s rights', async () => {
            const t = await two();
            const one = await t.dial('window-1'), whole = await t.dial('window-2');
            t.letIn(1);
            t.letIn(2);
            await t.r.service.call('window-1', 'browserVia', [one]);
            expect(await t.ask()).toBe('connection 1');
            await t.r.service.call('window-2', 'browserVia', [whole]);
            expect(await t.ask()).toBe('connection 2');
            await t.r.service.call('window-1', 'browserVia', [one]);
            expect(await t.ask()).toBe('connection 1');
        });

        it('the let-in one ends: another let in takes over, before one that waits; with the last gone, nothing is asked', async () => {
            const t = await two();
            const [a, b] = [await t.dial('window-1'), await t.dial('window-2')];
            const waiting = await t.dial('window-3');
            t.letIn(1);
            t.letIn(2);
            await t.r.service.call('window-2', 'browserVia', [b]);
            await t.r.service.call('window-1', 'browserVia', [a]);
            await t.r.service.call('window-3', 'browserVia', [waiting]);
            expect(await t.ask()).toBe('connection 1');
            t.dialled[0]!.drop('revoked');
            expect(await t.ask()).toBe('connection 2');
            t.dialled[1]!.drop('lost');
            expect(await t.ask()).toBe('connection 3');
            t.dialled[2]!.drop('lost');
            const before = t.asked.length;
            await t.ask();
            expect(t.asked).toHaveLength(before);
        });

        it('what a window sends counts for nothing: only the host’s own welcome lets it in', async () => {
            const t = await two();
            const mine = await t.dial('window-1'), other = await t.dial('window-2');
            await t.r.service.call('window-2', 'browserVia', [other]);
            await t.r.service.call('window-1', 'browserVia', [mine]);
            t.letIn(1);
            await t.r.service.call('window-2', 'browserVia', [other]);
            await t.r.service.call('window-2', 'send', [other, JSON.stringify({ kind: 'welcome' })]);
            t.dialled[1]!.hear(JSON.stringify({ kind: 'event', channel: 'welcome', payload: { kind: 'welcome' } }));
            expect(await t.ask()).toBe('connection 1');
        });
    });

    it('a connection that never browsed keeps the site open when the one that did goes', async () => {
        const doors: Array<{ closed: boolean; open: (host: string) => Promise<unknown> }> = [];
        const browsers = new RemoteBrowsers(async (input) => { const d = { closed: false, open: input.open }; doors.push(d); return { port: 47001, close: () => { d.closed = true; } }; });
        const dialled: Array<ReturnType<typeof fakeTransport>> = [];
        const r = rig({ open: async () => { const t = fakeTransport(); dialled.push(t); return { ok: true, transport: t.transport }; } }, browsers);
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        const two = await r.service.call('window-2', 'openRelay', ['ws_alpha']) as { channel: string };
        await r.service.call('window-2', 'browserVia', [two.channel]);
        dialled[1]!.drop('that window closed');
        expect(doors.map((d) => d.closed)).toEqual([false]);
        expect(await doors[0]!.open('app.gen')).toMatchObject({ ok: true });
        dialled[0]!.drop('and that one');
        expect(doors.map((d) => d.closed)).toEqual([true]);
    });

    it('the window that opened it leaving ends its relay connections, and only its own', async () => {
        const r = rig();
        const { channel } = await r.service.call('window-1', 'openRelay', ['ws_alpha']) as { channel: string };
        r.service.dropOwner('window-2');
        await r.service.call('window-1', 'send', [channel, 'still here']);
        expect(r.t.sent).toEqual(['still here']);
        r.service.dropOwner('window-1');
        expect(r.events.at(-1)).toMatchObject({ owner: 'window-1', event: { type: 'closed', channel } });
    });
});

describe('genie.relay-member in the catalog', () => {
    it('is a host-service on both sides, linked by the protocol\'s device-link methods and event (Tynn #941, 2f-2)', () => {
        expect(genieCatalog().list('host-service').find((d) => d.id === 'genie.relay-member')).toMatchObject({
            reach: { side: 'both', requiresWindow: false, remote: 'local', link: { calls: ['deviceLink.open', 'deviceLink.openRelay', 'deviceLink.send', 'deviceLink.close', 'deviceLink.leave', 'deviceLink.openBrowser', 'deviceLink.browserSites', 'deviceLink.agentMail'], events: ['local-device'] } },
            payload: { start: 'deviceLink.openRelay', stop: 'deviceLink.close', health: 'deviceLink.relayHealth', settingsSection: 'workstation' },
        });
        expect(RELAY_MEMBER_ELEMENT.id).toBe('genie.relay-member');
    });

    it('its health handler is answered by the host side: the relay channels open, and whether Tynn is signed in', async () => {
        const r = rig();
        expect(await r.service.call('window-1', 'relayHealth', [])).toEqual({ signedIn: true, open: 0 });
        await r.service.call('window-1', 'openRelay', ['ws_alpha']);
        expect(await r.service.call('window-1', 'relayHealth', [])).toEqual({ signedIn: true, open: 1 });
    });
});

describe('with genie-host linked, the window mints no grant and opens no relay member (source guard)', () => {
    const main = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
    it('the window asks genie-host over its own connection; main opens no relay and asks for no door (Tynn #941, 2f-2)', () => {
        expect(main).not.toMatch(/openRelay\(|browserVia\(/);
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toMatch(/const deviceProtocol = deviceLinkProtocol\(\{\s*link: deviceLinkService,/);
    });
});
