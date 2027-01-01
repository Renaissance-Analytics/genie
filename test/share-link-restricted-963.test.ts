import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { decideConnectLink } from '../src/core/connect-link.js';
import { CONNECT_WORKSTATIONS_ACTION, OPEN_SHARE_LINK_ACTION, connectPaletteActions } from '../src/core/connect-machine.js';
import { DeviceLinkService, type RelayMemberPorts } from '../src/main/device-link-service.js';
import { PopKeypair, type RelayMemberTransport } from '../src/main/relay-member.js';
import { shareLinksOver } from '../src/main/tynn-share-links.js';

/*
 * SHARE LINKS ON A DRONE INSTALL (Tynn #963; the owner, beta.65: "shared links aren't working at all. Clients that are
 * logged into tynn are showing that tynn is not logged in on the share link screen. It's on a drone install").
 *
 * Every step reads genie-host's own Tynn account (a window's account is its replica). Two things failed on a drone:
 *  1. Genie refused the drone locally before Tynn was asked: the pasted link (decideConnectLink), the Command Window's
 *     "Open a share link…", and the relay dial a share link opens (DeviceLinkService.openRelay). A share link is the
 *     one way a drone opens another host; the owner: remote access is never refused any feature. Tynn decides the grant.
 *  2. The share screen's list / make / revoke: Tynn answers a drone's call with the 404 it gives every refusal, and Genie
 *     said "sign in to Tynn" to a person who IS signed in. The role is read again and the words say what is true.
 * Hosts and ids are fixtures.
 */

const root = fileURLToPath(new URL('../', import.meta.url));
const code = (path: string) => readFileSync(resolve(root, path), 'utf8').split(/\r?\n/).filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).join('\n');
const TYNN = 'https://tynn.example';

describe('a drone opens a share link (Tynn decides, not a local gate)', () => {
    it('a pasted invite or workstation link is decided alike on every machine', () => {
        expect(decideConnectLink(`${TYNN}/invites/accept/tok_1`, TYNN)).toEqual({ ok: true, link: { kind: 'invite', url: `${TYNN}/invites/accept/tok_1` } });
        expect(decideConnectLink('genie://workstation/open?id=ws_1', TYNN)).toEqual({ ok: true, link: { kind: 'workstation', workstationId: 'ws_1' } });
        // Control: signed out is still told to sign in (the host check stays).
        expect(decideConnectLink(`${TYNN}/invites/accept/tok_1`, null)).toMatchObject({ ok: false, note: expect.stringMatching(/Sign in to Tynn/) });
    });

    it('the Command Window offers "Open a share link…", and the person’s own workstations too since Tynn #423', () => {
        expect(connectPaletteActions()).toEqual([OPEN_SHARE_LINK_ACTION, CONNECT_WORKSTATIONS_ACTION]);
    });

    it('the relay dial a share link opens asks Tynn for the grant, whatever role genie-host read', async () => {
        const minted: string[] = [];
        const transport = { send: () => {}, onMessage: () => () => {}, onClose: () => () => {}, close: () => {}, closedBecause: () => null } as unknown as RelayMemberTransport;
        const relay = {
            signedIn: () => true,
            // What genie-host used to hand in on a drone: a local refusal before Tynn was asked.
            refusal: () => 'This workstation is a drone: it cannot browse or open other workstations.',
            keypair: () => PopKeypair.generate(),
            mint: async (workstationId: string) => { minted.push(workstationId); return { ok: true as const, token: 'GRANT', relayEndpoint: 'wss://relay.tynn.example', hostPublicKey: 'HOST-KEY' }; },
            open: async () => ({ ok: true as const, transport }),
        } as unknown as RelayMemberPorts;
        const service = new DeviceLinkService({ tokens: {} as never, socket: () => { throw new Error('no sockets'); }, send: () => {}, log: () => {}, relay });
        expect(await service.openRelay('window-1', 'ws_shared')).toMatchObject({ ok: true });
        expect(minted).toEqual(['ws_shared']);
        // genie-host no longer hands the relay a role refusal at all.
        expect(code('src/main/genie-host.ts')).not.toMatch(/connectOutRefusal\(/);
    });
});

describe('the share screen says what is true, not "sign in", to a person who is signed in', () => {
    const tynn404 = async () => ({ ok: false, status: 404, json: async () => ({}) });

    it('Tynn’s 404 while the sign-in stands: signing in again is not suggested', async () => {
        const stillSignedIn = vi.fn(async () => true);
        const shares = shareLinksOver({ request: tynn404, workstation: () => 'ws_old', stillSignedIn });
        for (const out of [await shares.list(null), await shares.mint({ workspaceId: null, capability: 'control', expiresInDays: 7 }), await shares.revoke('l1')]) {
            expect(out).toEqual({ ok: false, reason: 'Tynn does not show this workstation’s share links to this Genie, and refused them. You are signed in, so signing in again will not change this' });
        }
        expect(stillSignedIn).toHaveBeenCalledTimes(3);
    });

    it('control: a 404 while Tynn does not answer for this sign-in still says to sign in; a 500 asks nothing', async () => {
        for (const stillSignedIn of [async () => false, async () => { throw new Error('no network'); }]) {
            expect(await shareLinksOver({ request: tynn404, workstation: () => 'ws_old', stillSignedIn }).list(null)).toEqual({ ok: false, reason: 'Tynn did not let this Genie list share links: sign in to Tynn' });
        }
        const asked = vi.fn(async () => true);
        const failing = shareLinksOver({ request: async () => ({ ok: false, status: 500, json: async () => ({ message: 'boom' }) }), workstation: () => 'ws_x', stillSignedIn: asked });
        expect(await failing.list(null)).toEqual({ ok: false, reason: 'boom' });
        expect(asked).not.toHaveBeenCalled();
    });

    it('genie-host asks Tynn about its sign-in for its share links', () => {
        expect(code('src/main/genie-host.ts')).toMatch(/shareLinksOver\(\{[\s\S]{0,600}stillSignedIn:/);
    });
});
