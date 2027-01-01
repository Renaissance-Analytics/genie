// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TynnVersionMismatch } from '../src/core/tynn-api-version.js';
import { updateGenieButton, type TynnUpdateControls, type TynnUpdateSignal } from '../src/core/tynn-update-notice.js';
import { readTynnPage } from '../src/main/tynn-page-client.js';
import { readTynnIssues } from '../src/main/tynn-issues-client.js';
import { readTynnBoard } from '../src/main/tynn-board-client.js';
import { TynnTab } from '../src/renderer/components/TynnTab.js';

/**
 * PM GC-1 (Tynn #1099), the coordinator's review of 6-mismatch.png (2026-12-13): A GENIE AND TYNN THAT DO NOT MATCH ARE
 * A NOTICE, NOT A GREY LINE. The Tynn tab says who must update; when it is Genie, an icon, a title ("Update Genie to use
 * this Tynn"), Tynn's reason, and ONE button that runs Genie's own update (check, download, restart to install), so the
 * person downloads nothing by hand. The button shows each step as it goes, and says so when there is no update yet.
 * When the Tynn is the older one, Genie's update cannot help: the notice says Tynn needs updating and offers no button.
 */

const signal = (over: Partial<TynnUpdateSignal> = {}): TynnUpdateSignal => ({ phase: 'idle', version: null, percent: null, error: null, ...over });

describe('the update button, from Genie\'s own update state', () => {
    it('before any check: check for an update', () => {
        expect(updateGenieButton(null)).toMatchObject({ action: 'check', busy: false, label: 'Check for a Genie update' });
        expect(updateGenieButton(signal())).toMatchObject({ action: 'check', busy: false });
    });
    it('checking: busy, no action', () => {
        expect(updateGenieButton(signal({ phase: 'checking' }))).toMatchObject({ action: null, busy: true, label: 'Checking for a Genie update…' });
    });
    it('no update yet: says so, and can check again', () => {
        const b = updateGenieButton(signal({ phase: 'none' }));
        expect(b).toMatchObject({ action: 'check', busy: false, label: 'Check again' });
        expect(b.note).toMatch(/No Genie update yet/);
    });
    it('an update: download it; then its progress; then restart to install', () => {
        expect(updateGenieButton(signal({ phase: 'available', version: '2.0.0-beta.68' }))).toMatchObject({ action: 'download', busy: false, label: 'Download Genie 2.0.0-beta.68' });
        expect(updateGenieButton(signal({ phase: 'downloading', version: '2.0.0-beta.68', percent: 42 }))).toMatchObject({ action: null, busy: true, label: 'Downloading Genie 2.0.0-beta.68… 42%', percent: 42 });
        expect(updateGenieButton(signal({ phase: 'downloaded', version: '2.0.0-beta.68' }))).toMatchObject({ action: 'install', busy: false, label: 'Restart to install Genie 2.0.0-beta.68' });
        expect(updateGenieButton(signal({ phase: 'installing', version: '2.0.0-beta.68' }))).toMatchObject({ action: null, busy: true });
    });
    it('under the launcher, an update opens the launcher\'s Updates (the launcher downloads it)', () => {
        expect(updateGenieButton(signal({ phase: 'available', version: '2.0.0-beta.68', launcher: { ready: 1 } }))).toMatchObject({ action: 'launcher', busy: false, label: 'Open Genie updates (1 ready)' });
    });
    it('a failed check: its reason, and try again', () => {
        const b = updateGenieButton(signal({ phase: 'error', error: 'Offline.' }));
        expect(b).toMatchObject({ action: 'check', busy: false, label: 'Try the update again' });
        expect(b.note).toMatch(/Offline\./);
    });
});

describe('the page door reads a mismatch as its own state, never a bare error', () => {
    const ports = (request: () => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>) => ({
        projectFor: () => 'p1', signedIn: () => true, request,
    }) as unknown as Parameters<typeof readTynnPage>[0];

    it('the account\'s typed mismatch (no call made) is state mismatch, with who must update', async () => {
        const r = await readTynnPage(ports(() => Promise.reject(new TynnVersionMismatch('update-genie', 'This Genie needs a matching Tynn. Update Genie.'))), 'w1', 'home', {});
        expect(r).toEqual({ ok: false, state: 'mismatch', kind: 'update-genie', reason: 'This Genie needs a matching Tynn. Update Genie.' });
    });
    it('Tynn\'s 426 update_genie is the same notice', async () => {
        const body = { code: 'update_genie', message: 'This Genie is older than Tynn.', min_genie: '2.0.0-beta.66' };
        const r = await readTynnPage(ports(() => Promise.resolve({ ok: false, status: 426, json: async () => body })), 'w1', 'releases', {});
        expect(r).toMatchObject({ ok: false, state: 'mismatch', kind: 'update-genie' });
    });
    it('the Issues and board doors read it the same way (thrown, and as a 426)', async () => {
        const thrown = () => Promise.reject(new TynnVersionMismatch('update-genie', 'Update Genie.'));
        const body = { code: 'update_genie', message: 'This Genie is older than Tynn.' };
        const said426 = () => Promise.resolve({ ok: false, status: 426, json: async () => body });
        expect(await readTynnIssues(ports(thrown), 'w1', {})).toEqual({ ok: false, state: 'mismatch', kind: 'update-genie', reason: 'Update Genie.' });
        expect(await readTynnIssues(ports(said426), 'w1', {})).toMatchObject({ ok: false, state: 'mismatch', kind: 'update-genie' });
        expect(await readTynnBoard(ports(thrown), 'w1', {} as never)).toEqual({ ok: false, state: 'mismatch', kind: 'update-genie', reason: 'Update Genie.' });
        expect(await readTynnBoard(ports(said426), 'w1', {} as never)).toMatchObject({ ok: false, state: 'mismatch', kind: 'update-genie' });
    });
    it('any other failure is still an error', async () => {
        const r = await readTynnPage(ports(() => Promise.reject(new Error('offline'))), 'w1', 'home', {});
        expect(r).toMatchObject({ ok: false, state: 'error', reason: 'offline' });
    });
});

describe('the Tynn tab draws the notice', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });

    const REASON = 'This Genie needs a matching Tynn. This Tynn is newer than this Genie: it serves Tynn\'s API of 2027-03-01, and this Genie speaks 2026-12-31. Update Genie to use this Tynn.';
    const tab = (kind: 'update-genie' | 'update-tynn', updates?: TynnUpdateControls) => {
        const no = async () => ({ ok: false as const, state: 'mismatch' as const, kind, reason: REASON }), tynn = { page: vi.fn(no), act: vi.fn(no) };
        return <TynnTab workspaceId="w1" host={tynn as never} {...(updates ? { updates } : {})} />;
    };
    const controls = (state: TynnUpdateSignal | null): TynnUpdateControls & { calls: string[] } => {
        const calls: string[] = [];
        return { calls, state, check: () => { calls.push('check'); }, download: () => { calls.push('download'); }, install: () => { calls.push('install'); }, openLauncher: () => { calls.push('launcher'); } };
    };
    const render = async (el: ReactElement) => { await act(async () => { root.render(el); }); await act(async () => { await Promise.resolve(); }); };

    it('Genie to update: icon, title, Tynn\'s reason, and a button that checks for the update', async () => {
        const c = controls(null);
        await render(tab('update-genie', c));
        const notice = host.querySelector('[data-tynn-mismatch="update-genie"]');
        expect(notice).not.toBeNull();
        expect(notice!.querySelector('[data-tynn-mismatch-icon] svg, svg')).not.toBeNull();
        expect(notice!.querySelector('h2, h3')?.textContent).toBe('Update Genie to use this Tynn');
        expect(notice!.textContent).toContain('2027-03-01');
        const button = notice!.querySelector('button[data-tynn-update]') as HTMLButtonElement;
        expect(button.textContent).toContain('Check for a Genie update');
        expect(button.disabled).toBe(false);
        await act(async () => { button.click(); });
        expect(c.calls).toEqual(['check']);
    });

    it('no update yet: the button says so', async () => {
        await render(tab('update-genie', controls(signal({ phase: 'none' }))));
        const notice = host.querySelector('[data-tynn-mismatch="update-genie"]')!;
        expect(notice.textContent).toContain('No Genie update yet');
        expect(notice.querySelector('button[data-tynn-update]')?.getAttribute('data-update-phase')).toBe('none');
    });

    it('checking and downloading: the button is busy and shows progress', async () => {
        await render(tab('update-genie', controls(signal({ phase: 'downloading', version: '2.0.0-beta.68', percent: 42 }))));
        const button = host.querySelector('button[data-tynn-update]') as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(button.textContent).toContain('42%');
        expect(host.querySelector('[data-tynn-update-progress]')).not.toBeNull();
    });

    it('an update downloaded: restart to install', async () => {
        const c = controls(signal({ phase: 'downloaded', version: '2.0.0-beta.68' }));
        await render(tab('update-genie', c));
        const button = host.querySelector('button[data-tynn-update]') as HTMLButtonElement;
        expect(button.textContent).toContain('Restart to install Genie 2.0.0-beta.68');
        await act(async () => { button.click(); });
        expect(c.calls).toEqual(['install']);
    });

    it('an older Tynn: the notice says Tynn needs updating, with no Genie update button', async () => {
        await render(tab('update-tynn', controls(null)));
        const notice = host.querySelector('[data-tynn-mismatch="update-tynn"]');
        expect(notice).not.toBeNull();
        expect(notice!.querySelector('h2, h3')?.textContent).toBe('This Tynn needs an update');
        expect(notice!.querySelector('button[data-tynn-update]')).toBeNull();
    });
});
