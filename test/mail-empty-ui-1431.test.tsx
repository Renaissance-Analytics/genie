// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GenieMailItem, GenieMailList } from '../src/core/genie-mail-inbox.js';
import type { GenieMailDone, GenieMailWhose, MailShow } from '../src/core/genie-mail-keep.js';
import { GenieMailPage, type GenieMailPageProps, type MailCame } from '../src/renderer/components/PersonInbox.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * GENIE MAIL IS EMPTIED ON ITS PAGE (Tynn #1431), one workspace at a time: the person's pick of 2026-12-28 (option B). A button
 * for each workspace with its count, over the list; Pick gives the rows a box; Mark all read and Empty act on what is shown.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });

const NAMES: Record<string, string> = { 'ws-s': 'storefront', 'ws-b': 'billing-portal' };
const T = Date.parse('2026-12-28T10:00:00Z');
interface Mail { id: string; of: string | null; unread?: boolean }
const itemOf = (m: Mail): GenieMailItem => ({ id: m.id, from: 'a@example.test', fromName: null, to: ['b@example.test'], subject: `subject ${m.id}`, snippet: '', at: T, unread: m.unread === true, attachments: 0, inboxes: [], workspaces: m.of === null ? [] : [NAMES[m.of]!] });
const some = (n: number, of: string | null, name: string, unread = false): Mail[] => Array.from({ length: n }, (_, i) => ({ id: `${name}${i}`, of, unread }));

/** A host with these mails, newest first; it answers as main/feature-mail.ts does. */
function mailpit(start: Mail[]) {
    const pool = [...start], asked: string[] = [];
    const shown = (show: MailShow) => pool.filter((m) => show === null || (m.of ?? '') === show);
    const list = (show: MailShow = null): GenieMailList => {
        if (pool.length === 0) return { items: [], total: 0 };
        const ids = [...new Set(pool.map((m) => m.of ?? ''))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : NAMES[a]!.localeCompare(NAMES[b]!)));
        return { items: shown(show).slice(0, 100).map(itemOf), total: pool.length, unread: pool.filter((m) => m.unread).length, show,
            groups: ids.map((id) => ({ id, name: id === '' ? 'No workspace' : NAMES[id]!, count: shown(id).length, unread: shown(id).filter((m) => m.unread).length })) };
    };
    const whose = (): GenieMailWhose => ({ all: pool.map((m) => m.id), none: shown('').map((m) => m.id), workspaces: Object.keys(NAMES).map((id) => ({ workspaceId: id, name: NAMES[id]!, ids: shown(id).map((m) => m.id), shared: 0 })).filter((w) => w.ids.length > 0) });
    const remove = async (ids: readonly string[], show: MailShow): Promise<MailCame> => {
        asked.push(`remove ${ids.length}: ${ids.slice(0, 3).join(',')}`);
        for (const id of ids) { const at = pool.findIndex((m) => m.id === id); if (at >= 0) pool.splice(at, 1); }
        return { done: { did: 'delete', asked: ids.length, left: 0 }, list: list(show) };
    };
    const readAll = async (show: MailShow): Promise<MailCame> => {
        asked.push(`read ${show}`);
        const mine = shown(show).filter((m) => m.unread);
        for (const m of mine) m.unread = false;
        return { done: { did: 'read', asked: mine.length, left: 0 }, list: list(show) };
    };
    return { pool, asked, list, whose, remove, readAll };
}
type Port = Partial<GenieMailPageProps>;
const both = () => mailpit([...some(16, 'ws-s', 's', true), ...some(240, 'ws-b', 'b')]);
let opened: Array<string | null> = [];
const draw = async (m: ReturnType<typeof mailpit>, over: Port = {}) => {
    opened = [];
    await act(async () => {
        root.render(<GenieMailPage changed={1} openId={null} now={T} onOpen={(id) => { opened.push(id); }} list={async (show) => m.list(show)} whose={async () => m.whose()} remove={m.remove} readAll={m.readAll}
            read={async (id) => ({ ...itemOf({ id, of: 'ws-b' }), cc: [], text: 'words', htmlOnly: false, attachmentFiles: [] })} {...over} />);
        await settle();
    });
};
const at = <E extends HTMLElement = HTMLButtonElement>(sel: string): E => { const el = document.querySelector<E>(sel); if (!el) throw new Error(`no ${sel}: ${document.body.textContent}`); return el; };
const there = (sel: string) => document.querySelector(sel) !== null;
const press = (sel: string) => act(async () => { at(sel).click(); await settle(); });
const words = (sel: string) => at<HTMLElement>(sel).textContent!.replace(/\s+/g, ' ').trim();
const chips = () => [...document.querySelectorAll<HTMLElement>('[data-mail-show]')].map((c) => `${c.textContent!.replace(/\s+/g, ' ').trim()}${c.getAttribute('aria-pressed') === 'true' ? '*' : ''}`);
const rows = () => [...document.querySelectorAll('[data-mail-item]')].map((r) => r.getAttribute('data-mail-item'));
/** An answer that comes when it is told to. */
function held<A>() { const waiting: Array<{ yes: (a: A) => void; no: (e: Error) => void }> = []; return { ask: () => new Promise<A>((yes, no) => { waiting.push({ yes, no }); }), answer: (a: A) => act(async () => { waiting.shift()!.yes(a); await settle(); }), fail: (e: string) => act(async () => { waiting.shift()!.no(new Error(e)); await settle(); }), waiting }; }

describe('the workspaces over the list', () => {
    it('a button each, with how much it has, all of it first; one press shows that one’s mail and how much of it', async () => {
        await draw(both());
        expect(chips()).toEqual(['All 256*', 'billing-portal 240', 'storefront 16']);
        expect(words('[data-mail-total]')).toBe('Genie Mail · 256 mails');
        expect(words('[data-mail-newest]')).toBe('The newest 100 of 256');
        await press('[data-mail-show="ws-b"]');
        expect(chips()).toEqual(['All 256', 'billing-portal 240*', 'storefront 16']);
        expect(rows()).toHaveLength(100);
        expect(rows()[0]).toBe('b0');
        expect(words('[data-mail-newest]')).toBe('The newest 100 of 240');
        await press('[data-mail-show="ws-s"]');
        expect(rows()).toHaveLength(16);
        expect(there('[data-mail-newest]')).toBe(false);
    });

    it('from the press on, another’s mail is not shown under its name', async () => {
        const m = both(), slow = held<GenieMailList>();
        await draw(m, { list: (show) => (show === 'ws-s' ? slow.ask() : Promise.resolve(m.list(show))) });
        await press('[data-mail-show="ws-s"]');
        expect(chips()).toContain('storefront 16*');
        expect(rows()).toEqual([]);
        expect(there('[data-mail-loading]')).toBe(true);
        await slow.answer(m.list('ws-s'));
        expect(rows()).toHaveLength(16);
    });

    it('an answer for the one shown before does not come over the one shown now', async () => {
        const m = both(), slow = held<GenieMailList>();
        await draw(m, { list: (show) => (show === 'ws-s' ? slow.ask() : Promise.resolve(m.list(show))) });
        await press('[data-mail-show="ws-s"]');
        await press('[data-mail-show="ws-b"]');
        await slow.answer(m.list('ws-s'));
        expect(rows()[0]).toBe('b0');
    });

    it('mail of no workspace has a button of its own, and is emptied by it', async () => {
        const m = mailpit([...some(2, 'ws-s', 's'), ...some(3, null, 'x')]);
        await draw(m);
        expect(chips()).toEqual(['All 5*', 'storefront 2', 'No workspace 3']);
        await press('[data-mail-show=""]');
        expect(rows()).toEqual(['x0', 'x1', 'x2']);
        await press('[data-action="mail-empty"]');
        expect(words('[data-mail-question]')).toContain('Delete all 3 mails of no workspace?');
        await press('[data-action="mail-empty-confirm"]');
        expect(m.pool.map((x) => x.id)).toEqual(['s0', 's1']);
    });

    it('all the mail one workspace’s: no buttons that would show the same', async () => {
        await draw(mailpit(some(3, 'ws-s', 's')));
        expect(chips()).toEqual([]);
        expect(rows()).toHaveLength(3);
    });

    it('the one shown has no mail any more: all of it again', async () => {
        const m = mailpit([...some(2, 'ws-s', 's'), ...some(1, 'ws-b', 'b'), ...some(1, null, 'x')]);
        await draw(m);
        await press('[data-mail-show="ws-b"]');
        m.pool.splice(2, 1);
        await draw(m, { changed: 2 });
        expect(chips()).toEqual(['All 3*', 'storefront 2', 'No workspace 1']);
        expect(rows()).toHaveLength(3);
    });

    it('a long name is cut and still said whole; many stay in a row of their own that scrolls', async () => {
        await draw(both());
        const chip = at('[data-mail-show="ws-b"]');
        expect(chip.title).toBe('billing-portal');
        expect(chip.innerHTML).toContain('truncate');
        expect(at<HTMLElement>('[data-mail-shows]').className).toMatch(/flex-wrap.*max-h-.*overflow-y-auto/);
    });

    it('on a mail’s row a long name is cut too, so the list is never wider than its place; the whole name is on it', async () => {
        await draw(both());
        const tag = at('[data-mail-workspace]');
        expect(tag.title).toBe(tag.textContent);
        expect(tag.className.split(' ')).toEqual(expect.arrayContaining(['truncate', 'max-w-[60%]']));
    });

    it('CONTROL: a Genie from before this, which counts none: the list as it was, and nothing to press that it cannot do', async () => {
        const old = both().list(null);
        await draw(both(), { list: async () => ({ items: old.items, total: old.total }) });
        expect(rows()).toHaveLength(100);
        for (const sel of ['[data-mail-shows]', '[data-action="mail-pick"]', '[data-action="mail-read-all"]', '[data-action="mail-empty"]']) expect(there(sel), sel).toBe(false);
    });
});

describe('Empty', () => {
    it('asks first, with the number and the workspace; then those go, the number with them, and all of the rest is shown', async () => {
        const m = both();
        await draw(m);
        await press('[data-mail-show="ws-b"]');
        await press('[data-action="mail-empty"]');
        expect(m.asked).toEqual([]);
        expect(words('[data-mail-question]')).toContain('Delete all 240 mails of billing-portal?');
        expect(words('[data-mail-question]')).toContain('This cannot be undone.');
        expect(words('[data-action="mail-empty-confirm"]')).toBe('Delete 240 mails');
        await press('[data-action="mail-empty-confirm"]');
        expect(m.asked).toEqual(['remove 240: b0,b1,b2']);
        expect(there('[data-mail-question]')).toBe(false);
        expect(words('[data-mail-total]')).toBe('Genie Mail · 16 mails');
        expect(rows()).toHaveLength(16);
    });

    it('with All shown it is all of it, and then nothing is left', async () => {
        const m = both();
        await draw(m);
        await press('[data-action="mail-empty"]');
        expect(words('[data-mail-question]')).toContain('Delete all 256 mails?');
        await press('[data-action="mail-empty-confirm"]');
        expect(m.pool).toEqual([]);
        expect(words('[data-mail-empty]')).toContain('No mail. What your apps send through Genie Mail shows here.');
    });

    it('Cancel deletes nothing', async () => {
        const m = both();
        await draw(m);
        await press('[data-action="mail-empty"]');
        await press('[data-action="mail-empty-cancel"]');
        expect(there('[data-mail-question]')).toBe(false);
        expect([m.pool.length, m.asked]).toEqual([256, []]);
    });

    it('MAIL THAT COMES WHILE THE QUESTION IS OPEN STAYS: the number that was said is what goes', async () => {
        const m = both();
        await draw(m);
        await press('[data-mail-show="ws-b"]');
        await press('[data-action="mail-empty"]');
        m.pool.unshift({ id: 'late', of: 'ws-b', unread: true });
        await draw(m, { changed: 2 });
        expect(chips()).toContain('billing-portal 241*');
        expect(words('[data-action="mail-empty-confirm"]')).toBe('Delete 240 mails');
        await press('[data-action="mail-empty-confirm"]');
        expect(m.pool.filter((x) => x.of === 'ws-b').map((x) => x.id)).toEqual(['late']);
        expect(rows()).toEqual(['late']);
    });

    it('what is another workspace’s too is said, for it goes there as well', async () => {
        const m = both();
        await draw(m, { whose: async () => { const w = m.whose(); return { ...w, workspaces: w.workspaces.map((x) => ({ ...x, shared: 3 })) }; } });
        await press('[data-mail-show="ws-b"]');
        await press('[data-action="mail-empty"]');
        expect(words('[data-mail-question]')).toContain('3 of them are another workspace’s too.');
    });

    it('it works from the press: while it is counted, and while they go', async () => {
        const m = both(), count = held<GenieMailWhose>(), go = held<MailCame>();
        await draw(m, { whose: count.ask, remove: go.ask });
        await press('[data-action="mail-empty"]');
        expect(at('[data-action="mail-empty"]').querySelector('.animate-spin')).not.toBeNull();
        await count.answer(m.whose());
        await press('[data-action="mail-empty-confirm"]');
        expect(words('[data-action="mail-empty-confirm"]')).toBe('Deleting 256 mails');
        expect(at('[data-action="mail-empty-confirm"]').querySelector('.animate-spin')).not.toBeNull();
        expect(at('[data-action="mail-empty-cancel"]').disabled).toBe(true);
        await go.answer(await m.remove(m.whose().all, null));
        expect(there('[data-mail-question]')).toBe(false);
    });

    it('STOPPED HALF WAY: why, and how many are still there; the question stays, for the rest', async () => {
        const m = both();
        const half = async (ids: readonly string[], show: MailShow): Promise<MailCame> => { const came = await m.remove(ids.slice(0, 100), show); return { ...came, done: { did: 'delete', asked: ids.length, left: ids.length - 100, problem: 'fetch failed' } }; };
        await draw(m, { remove: half });
        await press('[data-mail-show="ws-b"]');
        await press('[data-action="mail-empty"]');
        await press('[data-action="mail-empty-confirm"]');
        expect(words('[data-action-refused="mail.delete"]')).toContain('fetch failed. 140 of the 240 are still here.');
        expect(words('[data-action="mail-empty-confirm"]')).toBe('Delete 140 mails');
        expect(chips()).toContain('billing-portal 140*');
    });

    describe('the question closed while they go', () => {
        const closings: ReadonlyArray<readonly [string, () => void]> = [
            ['Escape', () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }],
            ['the cross', () => at('[data-mail-question] [aria-label="Close"]').click()],
        ];
        const deleting = async (over: Port = {}) => {
            const m = both(), go = held<MailCame>();
            await draw(m, { remove: go.ask, ...over });
            await press('[data-mail-show="ws-b"]');
            await press('[data-action="mail-empty"]');
            await press('[data-action="mail-empty-confirm"]');
            return { m, go, ids: m.whose().workspaces.find((w) => w.workspaceId === 'ws-b')!.ids };
        };
        const close = (by: () => void) => act(async () => { by(); await settle(); });

        it.each(closings)('by %s: it goes on and the page says so; then the list and the counts are without them', async (_, by) => {
            const { m, go, ids } = await deleting();
            expect(there('[data-mail-emptying]')).toBe(false);
            await close(by);
            expect(there('[data-mail-question]')).toBe(false);
            expect(words('[data-mail-emptying]')).toBe('Deleting 240 mails of billing-portal');
            expect(at<HTMLElement>('[data-mail-emptying]').querySelector('.animate-spin')).not.toBeNull();
            await go.answer(await m.remove(ids, 'ws-b'));
            expect(there('[data-mail-emptying]')).toBe(false);
            expect(words('[data-mail-total]')).toBe('Genie Mail · 16 mails');
            expect(rows()).toHaveLength(16);
        });

        it('STOPPED THEN: why is on the page until it is put away, with the counts as they are', async () => {
            const { m, go, ids } = await deleting();
            await close(closings[0]![1]);
            const came = await m.remove(ids.slice(0, 100), 'ws-b');
            await go.answer({ ...came, done: { did: 'delete', asked: 240, left: 140, problem: 'fetch failed' } });
            expect(words('[data-mail-emptying]')).toBe('Deleting 240 mails of billing-portal stopped: fetch failed. 140 of the 240 are still here.');
            expect(at<HTMLElement>('[data-mail-emptying]').getAttribute('role')).toBe('alert');
            expect(chips()).toContain('billing-portal 140*');
            await press('[data-action="mail-emptying-dismiss"]');
            expect(there('[data-mail-emptying]')).toBe(false);
        });

        it('refused then, with the page left as well: it is there when the page is opened again', async () => {
            const { go } = await deleting();
            await close(closings[1]![1]);
            act(() => root.unmount());
            root = createRoot(host);
            await go.fail('the connection closed');
            await draw(both());
            expect(words('[data-mail-emptying]')).toContain('Deleting 240 mails of billing-portal stopped: the connection closed');
            await press('[data-action="mail-emptying-dismiss"]');
        });

        it('the next question does not say why another one stopped', async () => {
            const { go } = await deleting();
            await go.fail('fetch failed');
            expect(words('[data-action-refused="mail.delete"]')).toContain('fetch failed');
            await press('[data-action="mail-empty-cancel"]');
            await press('[data-mail-show="ws-s"]');
            await press('[data-action="mail-empty"]');
            expect(words('[data-mail-question]')).toContain('Delete all 16 mails of storefront?');
            expect(there('[data-action-refused="mail.delete"]')).toBe(false);
            expect(there('[data-mail-emptying]')).toBe(false);
        });
    });

    it('how many are left is not known: no number is made up', async () => {
        const done: GenieMailDone = { did: 'delete', asked: 256, left: null, problem: 'connect ECONNREFUSED' };
        await draw(both(), { remove: async () => ({ done, list: null }) });
        await press('[data-action="mail-empty"]');
        await press('[data-action="mail-empty-confirm"]');
        expect(words('[data-action-refused="mail.delete"]')).toMatch(/connect ECONNREFUSED[.] Genie Mail does not say how many are left[.]/);
        expect(words('[data-action="mail-empty-confirm"]')).toBe('Delete 256 mails');
    });

    it('refused: why, at the button, and nothing is asked', async () => {
        await draw(both(), { whose: async () => { throw new Error('only someone with full control of this machine deletes Genie Mail'); } });
        await press('[data-action="mail-empty"]');
        expect(words('[data-action-refused="mail.whose"]')).toContain('full control of this machine');
        expect(there('[data-mail-question]')).toBe(false);
    });
});

/** A window with no windows of its own to open (a browser, a phone) shows another computer in its place, and comes back to this one. */
describe('another computer shown in the same window', () => {
    const begun = async (here: ReturnType<typeof mailpit>, over: Port = {}) => {
        await draw(here, { at: '', ...over });
        await press('[data-mail-show="ws-b"]');
        await press('[data-action="mail-empty"]');
    };
    const escape = () => act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle(); });
    const other = () => mailpit(some(5, 'ws-s', 'other'));

    it('what is deleted on this one is not said on that one, and is said here again', async () => {
        const here = both(), go = held<MailCame>();
        await begun(here, { remove: go.ask });
        await press('[data-action="mail-empty-confirm"]');
        await escape();
        expect(there('[data-mail-emptying]')).toBe(true);
        await draw(other(), { at: 'other.example' });
        expect(there('[data-mail-emptying]')).toBe(false);
        expect(words('[data-mail-total]')).toBe('Genie Mail · 5 mails');
        await draw(here, { at: '' });
        expect(words('[data-mail-emptying]')).toBe('Deleting 240 mails of billing-portal');
        await go.answer(await here.remove(here.whose().workspaces.find((w) => w.workspaceId === 'ws-b')!.ids, null));
        expect(there('[data-mail-emptying]')).toBe(false);
    });

    it('why it stopped waits on the computer it stopped on', async () => {
        const here = both(), go = held<MailCame>();
        await begun(here, { remove: go.ask });
        await press('[data-action="mail-empty-confirm"]');
        await draw(other(), { at: 'other.example' });
        expect(there('[data-mail-question]')).toBe(false);
        await go.fail('fetch failed');
        expect(there('[data-mail-emptying]')).toBe(false);
        expect(rows()).toHaveLength(5);
        await draw(here, { at: '' });
        expect(words('[data-mail-emptying]')).toContain('Deleting 240 mails of billing-portal stopped: fetch failed');
        await press('[data-action="mail-emptying-dismiss"]');
    });

    it('a question about the one is not asked over the other, nor are its mails, its workspace or its ticks', async () => {
        const here = both(), there2 = other();
        await begun(here);
        await draw(there2, { at: 'other.example' });
        expect(there('[data-mail-question]')).toBe(false);
        expect(rows()).toEqual(['other0', 'other1', 'other2', 'other3', 'other4']);
        expect([here.asked, there2.asked]).toEqual([[], []]);
    });

    it('why the picked did not go is said on its own computer', async () => {
        await draw(both(), { at: '', remove: async () => { throw new Error('fetch failed'); } });
        await press('[data-action="mail-pick"]');
        await press('[data-mail-item="s0"]');
        await press('[data-action="mail-delete-picked"]');
        expect(there('[data-action-refused="mail.delete"]')).toBe(true);
        await draw(other(), { at: 'other.example' });
        await press('[data-action="mail-pick"]');
        expect(there('[data-action-refused="mail.delete"]')).toBe(false);
    });

    it('the window says which computer it shows, by its address: two can have one name (Tynn #1438)', () => {
        expect(readFileSync('src/renderer/App.tsx', 'utf8')).toContain('mailAt={shownAt}');
        expect(readFileSync('src/renderer/Shell.tsx', 'utf8')).toContain('at={mailAt}');
    });
});

describe('Pick', () => {
    it('gives the rows a box; those with a tick go in one press, and no other', async () => {
        const m = both();
        await draw(m);
        expect(there('[data-mail-picked]')).toBe(false);
        expect(rows()).toHaveLength(100);
        await press('[data-action="mail-pick"]');
        expect(at('[data-action="mail-delete-picked"]').disabled).toBe(true);
        for (const id of ['s0', 's1', 's5']) await press(`[data-mail-item="${id}"]`);
        expect(words('[data-mail-picked]')).toContain('3 picked');
        expect(at('[data-mail-item="s1"]').getAttribute('aria-checked')).toBe('true');
        await press('[data-mail-item="s1"]');
        expect(at('[data-mail-item="s1"]').getAttribute('aria-checked')).toBe('false');
        expect(words('[data-mail-picked]')).toContain('2 picked');
        expect(opened).toEqual([]);
        await press('[data-action="mail-delete-picked"]');
        expect(m.asked).toEqual(['remove 2: s0,s5']);
        expect(there('[data-mail-picked]')).toBe(false);
        expect(rows()).not.toContain('s0');
    });

    it('ANOTHER WORKSPACE SHOWN: the ticks are gone, so nothing out of sight is deleted', async () => {
        const m = both();
        await draw(m);
        await press('[data-action="mail-pick"]');
        await press('[data-mail-item="s0"]');
        await press('[data-mail-show="ws-b"]');
        expect(words('[data-mail-picked]')).toContain('0 picked');
        expect(at('[data-action="mail-delete-picked"]').disabled).toBe(true);
        await press('[data-mail-show="ws-s"]');
        expect(at('[data-mail-item="s0"]').getAttribute('aria-checked')).toBe('false');
        expect(m.asked).toEqual([]);
    });

    it('one with a tick that newer mail pushed off the page is counted no more and stays', async () => {
        const m = mailpit(some(100, 'ws-b', 'b'));
        await draw(m);
        await press('[data-action="mail-pick"]');
        await press('[data-mail-item="b0"]');
        await press('[data-mail-item="b99"]');
        m.pool.unshift({ id: 'late', of: 'ws-b' });
        await draw(m, { changed: 2 });
        expect(words('[data-mail-picked]')).toContain('1 picked');
        await press('[data-action="mail-delete-picked"]');
        expect(m.asked).toEqual(['remove 1: b0']);
        expect(m.pool.map((x) => x.id)).toContain('b99');
    });

    it('why the picked of one did not go is not said over another one’s', async () => {
        await draw(both(), { remove: async () => { throw new Error('fetch failed'); } });
        await press('[data-action="mail-pick"]');
        await press('[data-mail-item="s0"]');
        await press('[data-action="mail-delete-picked"]');
        expect(words('[data-action-refused="mail.delete"]')).toContain('fetch failed');
        await press('[data-mail-show="ws-b"]');
        expect(there('[data-action-refused="mail.delete"]')).toBe(false);
    });

    it('put away with its cross, the rows open mail again', async () => {
        await draw(both());
        await press('[data-action="mail-pick"]');
        await press('[data-mail-item="s0"]');
        await press('[data-action="mail-pick-end"]');
        expect(there('[data-mail-picked]')).toBe(false);
        await press('[data-mail-item="s0"]');
        expect(opened).toEqual(['s0']);
        await press('[data-action="mail-pick"]');
        expect(words('[data-mail-picked]')).toContain('0 picked');
    });

    it('stopped half way: why, and the rest keep their ticks', async () => {
        const m = both();
        await draw(m, { remove: async (ids, show) => ({ ...(await m.remove(ids.slice(0, 1), show)), done: { did: 'delete', asked: 2, left: 1, problem: 'fetch failed' } }) });
        await press('[data-action="mail-pick"]');
        await press('[data-mail-item="s0"]');
        await press('[data-mail-item="s1"]');
        await press('[data-action="mail-delete-picked"]');
        expect(words('[data-action-refused="mail.delete"]')).toContain('fetch failed. 1 of the 2 is still here.');
        expect(words('[data-mail-picked]')).toContain('1 picked');
    });
});

describe('the open mail', () => {
    it('is deleted from where it is read, and the list is shown', async () => {
        const m = both();
        await draw(m, { openId: 'b0' });
        await press('[data-action="mail-delete-open"]');
        expect(m.asked).toEqual(['remove 1: b0']);
        expect(opened).toEqual([null]);
    });

    it('goes from sight when it was among those emptied, and stays when it was not', async () => {
        for (const [openId, after] of [['b0', [null]], ['s0', []]] as const) {
            await draw(both(), { openId });
            await press('[data-mail-show="ws-b"]');
            await press('[data-action="mail-empty"]');
            await press('[data-action="mail-empty-confirm"]');
            expect(opened, openId).toEqual(after);
            act(() => root.unmount());
            root = createRoot(host);
        }
    });

    it('deleted while the person went to another page: they are not taken back', async () => {
        const m = both(), go = held<MailCame>();
        await draw(m, { openId: 'b0', remove: go.ask });
        await press('[data-action="mail-delete-open"]');
        act(() => root.unmount());
        root = createRoot(host);
        await go.answer(await m.remove(['b0'], null));
        expect(opened).toEqual([]);
    });

    it('over the list on a narrow page: what acts on the list is not there to press', async () => {
        await draw(both(), { openId: 'b0' });
        expect(at<HTMLElement>('[data-mail-acts]').className.split(' ')).toEqual(expect.arrayContaining(['hidden', '@[1020px]:flex']));
        await draw(both());
        expect(at<HTMLElement>('[data-mail-acts]').className.split(' ')).not.toContain('hidden');
    });
});

describe('Mark all read', () => {
    it('says and marks what is shown: all of it, or that workspace’s', async () => {
        const m = mailpit([...some(4, 'ws-s', 's', true), ...some(2, 'ws-b', 'b', true)]);
        await draw(m);
        expect(words('[data-action="mail-read-all"]')).toBe('Mark all read');
        await press('[data-mail-show="ws-b"]');
        expect(words('[data-action="mail-read-all"]')).toBe('Mark these read');
        expect(at('[data-action="mail-read-all"]').title).toBe('Mark the 2 unread of billing-portal read');
        await press('[data-action="mail-read-all"]');
        expect(m.asked).toEqual(['read ws-b']);
        expect([...document.querySelectorAll('[data-mail-item]')].map((r) => r.getAttribute('data-unread'))).toEqual(['false', 'false']);
        expect(at('[data-action="mail-read-all"]').disabled).toBe(true);
        await press('[data-mail-show="all"]');
        expect(at('[data-action="mail-read-all"]').disabled).toBe(false);
        await press('[data-action="mail-read-all"]');
        expect(m.asked).toEqual(['read ws-b', 'read null']);
        expect(m.pool).toHaveLength(6);
    });

    it('stopped or refused: why', async () => {
        await draw(both(), { readAll: async () => ({ done: { did: 'read', asked: 16, left: 6, problem: 'fetch failed' }, list: null }) });
        await press('[data-action="mail-read-all"]');
        expect(words('[data-action-refused="mail.read-all"]')).toContain('fetch failed. 6 of the 16 are still unread.');
    });
});

describe('how long mail is kept, asked once', () => {
    const asking = (m: ReturnType<typeof mailpit>, older: number) => async (show: MailShow) => ({ ...m.list(show), askKeep: { days: 30, older } });
    it('says how many are older; either answer is kept and the question goes', async () => {
        for (const [button, value] of [['mail-keep-days', '30'], ['mail-keep-all', 'none']] as const) {
            const kept: string[] = [], m = both();
            await draw(m, { list: asking(m, 41), keep: async (v) => { kept.push(v); } });
            expect(words('[data-mail-ask-keep]')).toContain('Genie can delete mail after 30 days. 41 of these are older.');
            expect([words('[data-action="mail-keep-days"]'), words('[data-action="mail-keep-all"]')]).toEqual(['Delete after 30 days', 'Keep them']);
            await press(`[data-action="${button}"]`);
            expect(kept).toEqual([value]);
            expect(there('[data-mail-ask-keep]')).toBe(false);
            act(() => root.unmount());
            root = createRoot(host);
        }
    });

    it('none that old: no number; one: said as one', async () => {
        const m = both();
        await draw(m, { list: asking(m, 0), keep: async () => {} });
        expect(words('[data-mail-ask-keep]')).toMatch(/^Genie can delete mail after 30 days[.]\s*Delete/);
        await draw(m, { list: asking(m, 1), keep: async () => {}, changed: 2 });
        expect(words('[data-mail-ask-keep]')).toContain('1 of these is older.');
    });

    it('not kept: why, and it is still asked', async () => {
        const m = both();
        await draw(m, { list: asking(m, 41), keep: async () => { throw new Error('The settings could not be written'); } });
        await press('[data-action="mail-keep-days"]');
        expect(words('[data-action-refused="mail.keep"]')).toContain('The settings could not be written');
        expect(there('[data-mail-ask-keep]')).toBe(true);
    });
});
