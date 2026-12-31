// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceLinkProtocol } from '../src/main/device-link-protocol.js';
import { connectableWorkstations, mintConnectGrant } from '../src/main/tynn-network.js';
import { listShareLinks, type ShareLink } from '../src/main/tynn-share-links.js';
import { ConnectMenu } from '../src/renderer/components/ConnectMenu.js';
import { ShareWorkspaceForm, ShareWorkspaceModal } from '../src/renderer/components/ShareWorkspaceModal.js';
import type { TynnWorkstationRow } from '../src/renderer/relay-transport.js';

/**
 * A SHARE LINK WORKS UNTIL IT EXPIRES OR IS CANCELLED (the owner, 2026-12-25; Tynn #1319 there, Tynn #1320 here). Tynn says so by
 * `state` on a link of one's own and `access_until` on a machine opened by one; a Tynn that says neither is one where a link is
 * good for one visit, and then the words of before stay true and stay.
 */
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const END = new Date(new Date().getFullYear(), 11, 31, 12).toISOString();

let box: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const words = (s: string) => (document.querySelector(s)?.textContent ?? '').replace(/\s+/g, ' ');

describe('the person who opened a link', () => {
    const row = { id: 'ws_link', name: 'Studio desk', status: 'active', is_local: true, connectable: true, source: 'share', share_origin: 'link', session_only: false, registered_by_you: false, online: true };
    const listed = async (over: object) => { const r = await connectableWorkstations(async () => json(200, { workstations: [{ ...row, ...over }] }), new Set()); return r.ok ? r.workstations[0] : null; };
    it('until when it opens the machine comes with it; a Tynn that does not say leaves it out', async () => {
        expect([(await listed({ access_until: END }))?.accessUntil, (await listed({ access_until: null }))?.accessUntil]).toEqual([END, null]);
        expect(await listed({})).not.toHaveProperty('accessUntil');
        // A share that is no link has no end date to show, whatever the row carries. `session_only` does not tell the two apart: it is false for a link too (Tynn #1382).
        expect(await listed({ share_origin: 'member', access_until: END })).not.toHaveProperty('accessUntil');
    });
    const draw = (over: Partial<TynnWorkstationRow>, open = vi.fn()) => act(async () => { root.render(<ConnectMenu workstations={{ ok: true, workstations: [{ id: 'ws_link', name: 'Studio desk', active: true, connectable: true, local: true, source: 'share', mine: false, online: true, sessionOnly: true, ...over }] }} onOpenSurface={() => {}} onOpenWorkstation={open} />); });
    it('it stands under Shared with you with its end date, and one click opens it again', async () => {
        const open = vi.fn();
        await draw({ accessUntil: END }, open);
        expect(words('[data-tynn-workstations="shared"] [data-tynn-workstation-row="ws_link"]')).toMatch(/Studio desk.*until Dec 31(?!,)/);
        await act(async () => { document.querySelector<HTMLElement>('[data-tynn-workstation-row="ws_link"] [data-action="open-workstation"]')!.click(); });
        expect(open).toHaveBeenCalledOnce();
        await draw({ accessUntil: null });
        expect(words('[data-access-until]')).toBe('until its owner ends it');
        await draw({});
        expect(document.querySelector('[data-access-until]')).toBeNull();
    });
    const grant = (status: number, body: object) => mintConnectGrant(async () => json(status, body), 'ws_link', { kty: 'OKP', crv: 'Ed25519', x: 'x' } as never);
    it.each([
        ['link_expired', /has expired\. Ask its owner for a new one/],
        ['link_cancelled', /cancelled the share link/],
        ['link_ended', /has ended\. Ask its owner for a new one/],
    ])('one that is over (%s) says what became of it, and is over here too', async (error, said) => {
        expect(await grant(410, { error, message: 'Gone.' })).toEqual({ ok: false, reason: expect.stringMatching(said), accessEnded: true });
    });
    it('another refusal is still what Tynn said, and ends nothing', async () => {
        expect(await grant(410, { error: 'something_else', message: 'Gone for now.' })).toEqual({ ok: false, reason: 'Gone for now.' });
        expect(await grant(500, { error: 'link_expired', message: 'Not now.' })).toEqual({ ok: false, reason: 'Not now.', unanswered: true });
    });
    it('the window is told that it is over, and only then', async () => {
        const opened = (refusal: object) => deviceLinkProtocol({ link: { openRelay: async () => ({ ok: false, stage: 'tynn', refusal: { ok: false, reason: 'Said.', ...refusal } }) } } as unknown as Parameters<typeof deviceLinkProtocol>[0]).call('w', 'openRelay', ['ws_1']);
        expect([await opened({ accessEnded: true }), await opened({}), await opened({ refusedByTynn: true }), await opened({ unanswered: true })]).toEqual([
            { ok: false, reason: 'Said.', stage: 'tynn', over: true }, { ok: false, reason: 'Said.', stage: 'tynn' }, { ok: false, reason: 'Said.', stage: 'tynn', refused: true }, { ok: false, reason: 'Said.', stage: 'tynn', unanswered: true }]);
    });
});

describe('the person who gave it', () => {
    const mine = (id: string, over: object = {}) => ({ id, capability: 'readonly', all_workspaces: false, workspace_ids: ['shop'], expires_at: END, claimed: false, ...over });
    const rosa = { id: 'u', name: 'Rosa Quill', email: 'rosa@example.com' };
    const list = async (...links: object[]) => { const r = await listShareLinks(async () => json(200, { links }), 'ws_own', 'shop'); return r.ok ? r.links : []; };
    it('the links that can still be used, with who has each', async () => {
        const links = await list(mine('a', { state: 'unclaimed', claimed_by: null }), mine('b', { state: 'claimed', claimed_by: rosa }), mine('c', { state: 'connected', claimed_by: rosa }), mine('d', { state: 'expired' }), mine('e', { state: 'cancelled' }), mine('f', { state: 'ended' }), mine('g', { claimed: true }));
        expect(links.map((l) => [l.id, l.claimed, l.lasts])).toEqual([
            ['a', false, { holder: null, inUse: false }],
            ['b', true, { holder: 'Rosa Quill', inUse: false }],
            ['c', true, { holder: 'Rosa Quill', inUse: true }],
            ['g', true, undefined],
        ]);
    });
    type Answer = { ok: true } | { ok: false; reason: string };
    const form = (links: readonly ShareLink[], onRevoke: () => Promise<Answer> = async () => ({ ok: true })) => act(async () => { root.render(<ShareWorkspaceForm workspaceName="Shop front" links={links} minted={null} problem={null} busy={false} onMint={() => {}} onRevoke={onRevoke} onClose={() => {}} />); });
    const rowOf = (id: string) => `[data-share-link-row="${id}"]`;
    it('says who has it and until when, and Cancel shows that it works and what it did', async () => {
        let answer!: (r: Answer) => void;
        await form(await list(mine('b', { state: 'claimed', claimed_by: rosa }), mine('c', { state: 'connected', claimed_by: rosa })), () => new Promise<Answer>((r) => { answer = r; }));
        expect([words(rowOf('b')), words(rowOf('c'))]).toEqual([expect.stringMatching(/until.*Opened by Rosa Quill.*Cancel$/), expect.stringMatching(/until.*In use by Rosa Quill.*Cancel$/)]);
        await act(async () => { document.querySelector<HTMLElement>(`${rowOf('c')} [data-action="revoke-share-link"]`)!.click(); });
        expect(words(`${rowOf('c')} [data-share-revoke-step]`)).toBe('Cancelling…');
        await act(async () => { answer({ ok: true }); });
        expect(words('[data-share-revoked]')).toBe('Cancelled: the link no longer opens, and whoever used it is cut off.');
    });
    it('a Tynn where a link is good for one visit keeps the words that are true there', async () => {
        await form(await list(mine('g', { claimed: true })));
        expect(words(rowOf('g'))).toMatch(/Claimed.*Revoke$/);
        expect(words(rowOf('g'))).not.toMatch(/Cancel|Opened by/);
    });
    it('the link just made is shown by itself, with what it gives in one sentence', async () => {
        const [made] = await list(mine('a'));
        const minted = { ...made!, url: 'https://tynn.example/invites/accept/tok' };
        await act(async () => { root.render(<ShareWorkspaceModal workspaceName="Shop front" links={[]} minted={minted} problem={null} busy={false} onMint={() => {}} onRevoke={async () => ({ ok: true })} onClose={() => {}} />); });
        expect(document.body.textContent).toContain('Your share link');
        expect(words('[data-share-minted]')).toMatch(/invites\/accept\/tok.*Opens Shop front on this machine, only to look\. It ends on Dec 31\..*shown this once/);
        expect(document.querySelector('[data-action="mint-share-link"]')).toBeNull();
    });
});
