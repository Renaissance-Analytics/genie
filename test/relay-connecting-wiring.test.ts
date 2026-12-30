import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { afterAccessChange, DEVICE_REMOVED, dialsOnSignIn, NOT_ALLOWED, notLetIn, overForGood, relayConnectView } from '../src/core/relay-connect.js';
import { remoteWindowSearch } from '../src/core/remote-window.js';
import { principalOf, type HostGrant } from '../src/main/relay-grant.js';
import { openRelayMember, PopKeypair } from '../src/main/relay-member.js';
import { fakeRelay } from './relay-fake.js';

/**
 * THE CONNECTING WINDOW SAYS THE MACHINE'S NAME AND WHAT IS HAPPENING (the owner, 2026-10-28, on beta.50: "So is the
 * actually connecting UX [ugly]"). beta.50's window was titled "Connecting to relay:01kxhty2z6…", put the raw
 * `relay:<id>` in an editable Host field under an open tailnet Host/PIN/"This screen's name" form, and said a bare red
 * "workstation not connected" when the machine was offline.
 *
 * Genie 1 (v0.7.0-beta.342, main/workstation-open.ts:31-87) carried the machine's NAME to the window ("The display name
 * drives the host window title"), and the tailnet form never appeared on the Tynn path.
 */

const strip = (text: string): string => text.split(/\r?\n/).map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1')).join('\n');
const main = strip(readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8'));
const app = strip(readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8'));
const preload = strip(readFileSync(new URL('../src/main/preload.ts', import.meta.url), 'utf8'));

describe('the window is given the machine’s name', () => {
    it('the window address carries the name beside relay:<id>', () => {
        const search = remoteWindowSearch('relay:ws_aion', 'Aionima');
        const params = new URLSearchParams(search.slice(1));
        expect(params.get('remote')).toBe('relay:ws_aion');
        expect(params.get('name')).toBe('Aionima');
    });

    it('Open passes the row’s name from the popover and from ⌘K', () => {
        const opens = app.match(/onOpenWorkstation[^\n]*openRemoteHost\(`relay:\$\{w\.id\}`[^\n]*/g) ?? [];
        expect(opens.length).toBeGreaterThanOrEqual(2);
        for (const line of opens) expect(line).toContain('w.name');
    });

    it('preload and main carry the name to the window', () => {
        expect(preload).toMatch(/open: \(url, name\) => ipcRenderer\.invoke\('genie:remote-open-window', url, name\)/);
        expect(main).toMatch(/ipcMain\.handle\('genie:remote-open-window', \(_event, url: unknown, name: unknown\)/);
    });
});

describe('offline is known as offline', () => {
    it('the relay’s no-host answer comes back marked offline, not only as its words', async () => {
        const relay = fakeRelay(() => null);
        const opened = await openRelayMember({ socket: relay.socket, relayUrl: 'wss://relay.example.com', workstationId: 'ws_off', grant: 'g', hostPublicKey: (generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64'), pop: PopKeypair.generate() });
        expect(opened).toMatchObject({ ok: false, offline: true });
    });

    it('genie-host says which step failed, and tells the window when Tynn gave the way in (Tynn #941, 2f-2)', () => {
        // The window's open is genie-host's device protocol over the window's own connection; the step is its `local-device`
        // event (device-link-service.ts sends it, test/relay-member-link.test.ts). main says neither.
        const protocol = readFileSync(new URL('../src/main/device-link-protocol.ts', import.meta.url), 'utf8');
        expect(protocol).toMatch(/stage: 'tynn'/);
        expect(protocol).not.toMatch(/mintConnectGrant\(/);
        expect(main).not.toContain("'genie:relay-open-step'");
    });
});

describe('a relay window shows its own connecting screen, never the tailnet form', () => {
    const block = /if \(remote\.bound && !remote\.state\?\.connected\) \{([^]*?)\n {4}\}/.exec(app)?.[1] ?? '';

    it('relay: RelayConnecting with the name; the raw bound address is never the title', () => {
        expect(block).toContain('<RelayConnecting');
        expect(block).toMatch(/relayWorkstationOf\(remote\.bound\)/);
        expect(block).not.toMatch(/Connecting to \{remote\.bound/);
    });
});

describe('cut off by a machine that lets fewer people in now (Tynn #1293)', () => {
    /** What the machine itself says, so its words and this window's reading of them never part. */
    const said = (over: Partial<HostGrant>): string => {
        const who = principalOf({ sub: 'user_1', name: null, source: 'share', shareOrigin: 'member', audRole: 'drone', sourceWorkstationId: null, scopes: ['host:all'], capability: 'control', ...over } as HostGrant, 'user_1');
        if (who.ok) throw new Error('let in');
        return who.reason;
    };
    const problem = (reason: string) => relayConnectView('Aionima', { kind: 'failed', step: 'host', reason }).problem;
    it.each([['member'], ['invite'], [null]] as const)('somebody without a share link (%s) reads why, and what to ask for', (shareOrigin) => {
        expect(problem(said({ shareOrigin }))).toBe('This machine does not let you in any more. Ask its owner for a share link.');
    });
    it('its owner on a phone or a browser reads why', () => {
        expect(problem(said({ source: 'owner' }))).toBe('This machine lets you in only from your own machines in Tynn, and this is not one of them.');
    });
    it('anything else is said as it was', () => {
        for (const reason of ['The connection dropped.', 'grant revoked', 'the host ended the session']) expect([notLetIn(reason), problem(reason)]).toEqual([null, reason]);
    });
    it('it is said at once, not dialled again as if the machine were restarting', () => {
        expect(app).toMatch(/wayInOver\.current = opened\.over === true;\s*if \(overForGood\(reason\)\) wayInOver\.current = true;/);
        expect(app).toMatch(/const reason = transport\.closedBecause\(\) \?\? r\.reason;\s*tynnSilent\.current = noAnswer\(\{ reason \}\);\s*if \(overForGood\(reason\)\) wayInOver\.current = true;/);
    });
});

describe('a connection that ended because the device was removed (Tynn #1587)', () => {
    const TYNN_SAYS = 'This device was removed from your Tynn account. Sign in to Tynn on it again to connect.';
    it('is over for good, as the machine says it and as Tynn does, and so is any other clear no of Tynn; a drop comes back by itself', () => {
        for (const reason of [DEVICE_REMOVED, TYNN_SAYS, NOT_ALLOWED]) expect([overForGood(reason), relayConnectView('Aionima', { kind: 'failed', step: 'host', reason }).problem]).toEqual([true, reason]);
        expect(overForGood('this workstation admits a guest only through a share link')).toBe(true);
        for (const reason of ['The connection dropped.', 'grant expired', 'Tynn did not answer']) expect(overForGood(reason), reason).toBe(false);
    });
    it('signing in again on that device connects the window that says it, without a restart', () => {
        const held = { failed: true, connected: false, dialling: false, left: false, takeOver: false };
        expect(dialsOnSignIn(held)).toBe(true);
        // Already up or on its way, closed by its person, or a Take Over window, whose ticket was used.
        for (const not of [{ failed: false }, { connected: true }, { dialling: true }, { left: true }, { takeOver: true }]) expect(dialsOnSignIn({ ...held, ...not }), JSON.stringify(not)).toBe(false);
        expect(app).toMatch(/watchTynnSignIn\(features, \(signedIn\) => \{ read\(\); if \(signedIn\) onSignedIn\.current\(\); \}\)/);
        expect(app).toMatch(/onSignedIn\.current = \(\) => \{\s*if \(bound === null \|\| relayWorkstationOf\(bound\) === null\) return;\s*if \(dialsOnSignIn\(\{ failed: relayConnect\.kind === 'failed', connected: state\?\.connected === true, dialling: hostHoldNow\.current !== null, left: leaving\.current, takeOver: companionTicket\.current !== null \}\)\) hostRedial\.retryNow\(\);\s*\};/);
    });
    it('what Tynn answers the one question after a clear no, as the window says it', () => {
        const no = 'Tynn did not give this machine a way in: sign in to Tynn, and check the workstation is shared with you';
        expect(afterAccessChange({ reason: no, refused: true })).toBe(NOT_ALLOWED);
        // Where Tynn says more than no, that stays.
        for (const reason of [TYNN_SAYS, DEVICE_REMOVED]) expect(afterAccessChange({ reason, refused: true })).toBe(reason);
        const link = 'The owner of this machine cancelled the share link that opened it. Ask them for a new one.';
        expect(afterAccessChange({ reason: link, over: true })).toBe(link);
        // No answer is not a no.
        expect(afterAccessChange({ reason: 'Tynn could not be reached (offline)' })).toBe('Tynn could not be reached (offline)');
        expect(afterAccessChange({ reason: 'Server Error', unanswered: true })).toBe('Tynn could not be reached (Server Error)');
        expect(app).toMatch(/const reason = hostHoldNow\.current === 'changed' \|\| hostHoldNow\.current === 'ended' \? afterAccessChange\(opened\) : opened\.reason;/);
    });
    it('the window says that it asks again, and is kept meanwhile', () => {
        expect(app).toMatch(/hostHold === 'changed' && asked\.kind === 'working' && asked\.asking !== true \? \{ kind: 'reconnecting', because: 'access', step: asked\.step \}/);
        expect(app).toMatch(/const over = state\?\.connected === true \? false : hostHold === 'changed' \|\| hostHold === 'ended' \|\| \(relayConnect\.kind === 'failed' && overForGood\(relayConnect\.reason\)\) \? true : null;/);
    });
    it('the window that was open says it, not that the machine is restarting', () => {
        // Heard before the client hears the close, so the drop is judged with it.
        const dial = app.slice(app.indexOf('const transport = channelTransport(net, opened.channel);'));
        expect(dial).toMatch(/^[^\n]*\n\s*transport\.onClose\(\(\) => \{ endedBecause\.current = transport\.closedBecause\(\); \}\);\s*const next = connectRemote\(/);
        expect(app).toMatch(/const why = endedBecause\.current \?\? state\?\.lastRefusal \?\? 'The connection dropped\.';\s*setRelayConnect\(\{ kind: 'failed', step: 'host', reason: why \}\);\s*if \(leaving\.current \|\| companionTicket\.current !== null\) return;\s*if \(why === NOT_ALLOWED\) \{ hostRedial\.accessChanged\(\); return; \}\s*if \(overForGood\(why\)\) return;\s*if \(saysRestart\(why\)\) \{ hostRedial\.dropped\(\); return; \}/);
    });
});

describe('a way in that is gone for good leads back to the machines (Tynn #1293)', () => {
    it('Tynn\'s "over" reaches the page, whose button opens the list in this window', () => {
        expect(app).toMatch(/opened\.over === true \? \{ over: true \} : \{\}/);
        const block = /if \(remote\.bound && !remote\.state\?\.connected\) \{([^]*?)\n {4}\}/.exec(app)?.[1] ?? '';
        expect(block).toMatch(/onMachines=\{\(\) => setConnectDialog\('workstations'\)\}/);
        expect(block).toMatch(/\{connectingTo\}/);
        // Another machine opened: this window has nothing left to show. The same one again keeps it.
        expect(app).toMatch(/\.then\(\(\) => leaveDeadWay\(w\.id\)\)/);
        expect(app).toMatch(/wayInGone && opened !== relayWorkstationOf/);
    });
});
