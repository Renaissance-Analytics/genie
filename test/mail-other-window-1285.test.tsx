// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AtWork } from '../src/core/at-work.js';
import { listedFeature, pressOfFeature } from '../src/core/feature-press.js';
import type { GenieMailItem, GenieMailList } from '../src/core/genie-mail-inbox.js';
import { MAIL_KEPT_KEY, type MailShow } from '../src/core/genie-mail-keep.js';
import { hostSays } from '../src/renderer/components/HostButton.js';
import { GenieMailPage, type GenieMailPageProps, type MailCame } from '../src/renderer/components/PersonInbox.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * GENIE MAIL IS THE SAME IN EVERY WINDOW (Tynn #1285): what one window deletes or marks as read is under way at the same button of
 * another one, also on another machine that shows this one. Another mail's button is not held up by it.
 */
let host: HTMLDivElement, root: Root, asked: string[], change: () => Promise<MailCame>;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; asked = []; change = async () => ({ done: { did: 'delete', asked: 1, left: 0 }, list: LIST }); host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); host.remove(); document.body.innerHTML = ''; });

const itemOf = (id: string): GenieMailItem => ({ id, from: 'a@example.test', fromName: null, to: ['b@example.test'], subject: `subject ${id}`, snippet: '', at: 0, unread: true, attachments: 0, inboxes: [], workspaces: [] }) as unknown as GenieMailItem;
const LIST: GenieMailList = { items: ['m1', 'm2', 'm3'].map(itemOf), total: 3, unread: 3, show: null, askKeep: { days: 30, older: 0 }, groups: [{ id: 'ws-s', name: 'storefront', count: 2, unread: 2 }, { id: 'ws-b', name: 'billing', count: 1, unread: 1 }] } as unknown as GenieMailList;
const draw = (over: Partial<GenieMailPageProps> = {}) => act(async () => {
    root.render(<GenieMailPage changed={1} openId={null} now={0} onOpen={() => {}} list={async (show: MailShow) => ({ ...LIST, show })} whose={async () => ({ all: ['m1', 'm2', 'm3'], none: [], workspaces: [] })}
        remove={async (ids) => { asked.push(`delete ${ids.join(',')}`); return change(); }} readAll={async (show) => { asked.push(`read ${show ?? 'all'}`); return change(); }} keep={async (value) => { asked.push(`keep ${value}`); }}
        read={async (id) => ({ ...itemOf(id), cc: [], text: 'words', htmlOnly: false, attachmentFiles: [] }) as never} {...over} />);
    await settle();
});
const at = (name: string) => { const b = document.querySelector<HTMLButtonElement>(`[data-action="${name}"]`); if (!b) throw new Error(`no ${name}`); return b; };
const press = (name: string) => act(async () => { at(name).click(); await settle(); });
const tick = (id: string) => act(async () => { document.querySelector<HTMLElement>(`[data-mail-item="${id}"]`)!.click(); });
/** What the host lists for every window while somebody's action runs. */
const under = (action: FeatureAction, more: Partial<AtWork> = {}) => act(async () => { hostSays({ featuresAtWork: [{ ...pressOfFeature(action), ...more }] }); });
const over = () => act(async () => { hostSays({ featuresAtWork: [] }); });
const works = (name: string) => at(name).disabled;

describe('what another window does with the mail', () => {
    it('the open mail is being deleted there: its Delete works here too, and asks nothing', async () => {
        await draw({ openId: 'm2' });
        expect(works('mail-delete-open')).toBe(false);
        await under({ kind: 'mail.delete', ids: ['m2'] });
        expect(works('mail-delete-open')).toBe(true);
        await press('mail-delete-open');
        expect(asked).toEqual([]);
        await over();
        expect(works('mail-delete-open')).toBe(false);
    });
    it('another mail is being deleted: this one can be too', async () => {
        await draw({ openId: 'm2' });
        await under({ kind: 'mail.delete', ids: ['m1'] });
        expect(works('mail-delete-open')).toBe(false);
        await press('mail-delete-open');
        expect(asked).toEqual(['delete m2']);
    });
    it('the picked ones, in whatever order they were ticked', async () => {
        await draw();
        await press('mail-pick'); await tick('m3'); await tick('m1');
        expect(works('mail-delete-picked')).toBe(false);
        await under({ kind: 'mail.delete', ids: ['m1', 'm3'] });
        expect(works('mail-delete-picked')).toBe(true);
        await under({ kind: 'mail.delete', ids: ['m1'] });
        expect(works('mail-delete-picked')).toBe(false);
    });
    it('all of it, asked in both windows', async () => {
        await draw();
        await press('mail-empty');
        expect(works('mail-empty-confirm')).toBe(false);
        await under({ kind: 'mail.delete', ids: ['m3', 'm2', 'm1'] });
        expect(works('mail-empty-confirm')).toBe(true);
    });
    it('Mark all read, for the ones that are shown', async () => {
        await draw();
        await under({ kind: 'mail.readAll', show: 'ws-b' });
        expect(works('mail-read-all')).toBe(false);
        await under({ kind: 'mail.readAll', show: null });
        expect(works('mail-read-all')).toBe(true);
    });
    it('how long mail is kept: either answer, and Settings, are the same setting', async () => {
        await draw();
        await under({ kind: 'settings.set', key: MAIL_KEPT_KEY, value: '30' } as FeatureAction);
        expect([works('mail-keep-days'), works('mail-keep-all')]).toEqual([true, true]);
    });
    it('one that waits for another says so at its button, and why not is still said there', async () => {
        let no!: (e: Error) => void;
        change = () => new Promise((_yes, refuse) => { no = refuse; });
        await draw({ openId: 'm2' });
        await press('mail-delete-open');
        await under({ kind: 'mail.delete', ids: ['m2'] }, { waits: 'mail being deleted', back: true });
        expect(document.querySelector('[data-work-held="waits"]')?.textContent).toContain('Waits for mail being deleted');
        await over(); await act(async () => { no(new Error('Genie Mail is not running here.')); await settle(); });
        expect(document.querySelector('[data-action-refused]')?.textContent).toContain('Genie Mail is not running here.');
    });
});

describe('what the host says of it', () => {
    it('says which mail by a mark: no id of a mail or a workspace is in the list', () => {
        const all = [{ kind: 'mail.delete', ids: ['letter-one', 'letter-two'] }, { kind: 'mail.readAll', show: 'workspace-b' }] as const satisfies readonly FeatureAction[];
        const said = JSON.stringify(all.map((a) => listedFeature(a)!.work));
        for (const id of ['letter-one', 'letter-two', 'workspace-b']) expect(said).not.toContain(id);
        expect(new Set([pressOfFeature(all[0]).of, pressOfFeature({ kind: 'mail.delete', ids: ['letter-one'] }).of, pressOfFeature({ kind: 'mail.delete', ids: ['letter-two', 'letter-one'] }).of]).size).toBe(2);
    });
});
