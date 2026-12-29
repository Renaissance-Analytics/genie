// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenieMailItem, GenieMailList, GenieMailSection } from '../src/core/genie-mail-inbox.js';
import { isMailRead } from '../src/core/mail-reads.js';
import { GenieMailPage, type GenieMailPageProps, type MailCame } from '../src/renderer/components/PersonInbox.js';
import { EMPTY_FEATURES, withAnswer, type FeatureData } from '../src/renderer/features.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * THE INBOX NEVER WAITS WITHOUT END (Tynn #1447). A list that came was thrown away when mail had arrived meanwhile, so a page read
 * again and again and showed none; and nothing said that it took long, or offered anything.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; vi.useRealTimers(); });

const item = (id: string): GenieMailItem => ({ id, from: 'app@example.test', fromName: null, to: ['b@example.test'], subject: `subject ${id}`, snippet: '', at: 0, unread: true, attachments: 0, inboxes: [], workspaces: ['storefront'] });
const listOf = (...ids: string[]): GenieMailList => ({ items: ids.map(item), total: ids.length, unread: ids.length, show: null, groups: [{ id: 'ws-s', name: 'storefront', count: ids.length, unread: ids.length }, { id: 'ws-b', name: 'billing', count: 1, unread: 0 }] });
/** The host's answers, each given when the test says so. */
let asks: Array<{ show: unknown; yes: (l: GenieMailList) => void; no: (e: Error) => void }>;
beforeEach(() => { asks = []; });
const list: GenieMailPageProps['list'] = (show) => new Promise((yes, no) => { asks.push({ show, yes, no }); });
const draw = (changed: number, over: Partial<GenieMailPageProps> = {}) => act(async () => {
    root.render(<GenieMailPage changed={changed} openId={null} now={0} onOpen={() => {}} list={list} read={() => new Promise(() => {})} {...over} />);
    await settle();
});
const answer = (n: number, l: GenieMailList) => act(async () => { asks[n]!.yes(l); await settle(); });
const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); await settle(); });
const press = (sel: string) => act(async () => { document.querySelector<HTMLElement>(sel)!.click(); await settle(); });
const rows = () => [...document.querySelectorAll('[data-mail-item]')].map((r) => r.getAttribute('data-mail-item'));
const there = (sel: string) => document.querySelector(sel) !== null;
const words = (sel: string) => document.querySelector(sel)?.textContent ?? '';

describe('mail that arrives while the list is read', () => {
    it('the list that comes is shown, then read again once, however much arrived', async () => {
        await draw(1);
        for (const changed of [2, 3, 4, 5]) await draw(changed);
        expect(asks).toHaveLength(1);
        await answer(0, listOf('m1'));
        expect(rows()).toEqual(['m1']);
        expect(asks).toHaveLength(2);
        await answer(1, listOf('m5', 'm1'));
        expect(rows()).toEqual(['m5', 'm1']);
        expect(asks).toHaveLength(2);
    });

    it('mail that never stops arriving: there is a list after the first answer, and it goes on being read', async () => {
        await draw(1);
        for (let n = 0; n < 5; n++) {
            await draw(n + 2);
            await answer(n, listOf(`m${n}`));
            expect(rows()).toEqual([`m${n}`]);
        }
        expect(asks).toHaveLength(6);
    });

    it('CONTROL: nothing arrived, so it is read once', async () => {
        await draw(1);
        await answer(0, listOf('m1'));
        await pass(120_000);
        expect(asks).toHaveLength(1);
        expect(there('[data-mail-late]')).toBe(false);
    });
});

describe('an answer that comes late', () => {
    it('never over a newer one: not one asked before, and not what was read before a mail was deleted', async () => {
        await draw(1);
        await pass(20_000);
        await press('[data-action="mail-again"]');
        await answer(1, listOf('m2'));
        await answer(0, listOf('m1'));
        expect(rows()).toEqual(['m2']);
        const remove = async (): Promise<MailCame> => ({ done: { did: 'delete', asked: 1, left: 0 }, list: listOf('m3') });
        const tools = { whose: async () => ({ all: [], none: [], workspaces: [] }), remove, readAll: remove };
        await draw(2, tools);
        await press('[data-action="mail-pick"]');
        await press('[data-mail-item="m2"]');
        await press('[data-action="mail-delete-picked"]');
        expect(rows()).toEqual(['m3']);
        await answer(2, listOf('m2', 'm3'));
        expect(rows()).toEqual(['m3']);
    });

    it('another workspace chosen meanwhile is read at once, not after the one before', async () => {
        const tools = { whose: async () => ({ all: [], none: [], workspaces: [] }), remove: async (): Promise<MailCame> => { throw new Error('no'); }, readAll: async (): Promise<MailCame> => { throw new Error('no'); } };
        await draw(1, tools);
        await answer(0, listOf('m1'));
        await draw(2, tools);
        await press('[data-mail-show="ws-s"]');
        expect(asks.map((a) => a.show)).toEqual([null, null, 'ws-s']);
    });
});

describe('a list that does not come', () => {
    it('says that it reads, with how long already; after 20 seconds says why there is none, with Try again', async () => {
        await draw(1);
        expect(words('[data-mail-loading]')).toContain('Reading Genie Mail');
        expect(document.querySelector('[data-mail-loading] [role="progressbar"]')).not.toBeNull();
        await pass(7_000);
        expect(words('[data-mail-elapsed]')).toBe('0:07');
        await pass(12_000);
        expect(there('[data-mail-late]')).toBe(false);
        await pass(1_000);
        expect(words('[data-mail-late]')).toContain('Genie Mail did not answer within 20 seconds.');
        expect(there('[data-mail-loading]')).toBe(false);
        await press('[data-action="mail-again"]');
        expect(asks).toHaveLength(2);
        expect(document.querySelector<HTMLButtonElement>('[data-action="mail-again"]')!.disabled).toBe(true);
        await pass(20_000);
        expect(document.querySelector<HTMLButtonElement>('[data-action="mail-again"]')!.disabled).toBe(false);
        await press('[data-action="mail-again"]');
        await answer(2, listOf('m1'));
        expect(rows()).toEqual(['m1']);
        expect(there('[data-mail-late]')).toBe(false);
    });

    it('one that comes after all is shown, with nothing pressed', async () => {
        await draw(1);
        await pass(45_000);
        expect(there('[data-mail-late]')).toBe(true);
        await answer(0, listOf('m1'));
        expect(rows()).toEqual(['m1']);
        expect(there('[data-mail-late]')).toBe(false);
    });

    it('mail that arrives while one hangs is read without waiting for it longer than that', async () => {
        await draw(1);
        await draw(2);
        expect(asks).toHaveLength(1);
        await pass(20_000);
        expect(asks).toHaveLength(2);
        await answer(1, listOf('m2'));
        expect(rows()).toEqual(['m2']);
    });

    it('a list on screen stays while a newer one hangs', async () => {
        await draw(1);
        await answer(0, listOf('m1'));
        await draw(2);
        await pass(60_000);
        expect(rows()).toEqual(['m1']);
        expect(there('[data-mail-late]')).toBe(false);
    });

    it('another workspace’s that hangs: said where its mail would be', async () => {
        const no = async (): Promise<MailCame> => { throw new Error('no'); };
        await draw(1, { whose: async () => ({ all: [], none: [], workspaces: [] }), remove: no, readAll: no });
        await answer(0, listOf('m1'));
        await press('[data-mail-show="ws-s"]');
        expect(there('[data-mail-loading]')).toBe(true);
        await pass(20_000);
        expect(there('[data-mail-late]')).toBe(true);
        expect(there('[data-mail-shows]')).toBe(true);
        await press('[data-action="mail-again"]');
        await answer(2, { ...listOf('m1'), show: 'ws-s' });
        expect(rows()).toEqual(['m1']);
    });
});

describe('what the window keeps of an answer', () => {
    const section = (over: Partial<GenieMailSection>): GenieMailSection => ({ unread: 0, available: true, changed: 1, ...over });
    const now: FeatureData = { ...EMPTY_FEATURES, seq: 7, settings: { values: { track_cwd: true } }, mail: section({ unread: 9, changed: 4 }) };
    const alone = (seq: number, mail: GenieMailSection) => ({ seq, mail }) as FeatureData;

    it('the mail alone: its count is taken, everything else stays, and what was asked for is not kept', () => {
        const next = withAnswer(now, alone(8, section({ unread: 3, changed: 5, list: listOf('m1') })));
        expect(next).toEqual({ ...now, mail: section({ unread: 3, changed: 5 }) });
        // Its number is not the window's: a push that was started before it still brings what is not mail.
        expect(next.seq).toBe(7);
    });

    it('an answer from before what the window has takes nothing back', () => {
        expect(withAnswer(now, alone(6, section({ unread: 1, changed: 2 })))).toBe(now);
    });

    it('everything, from a host of an older Genie or to another action: taken when it is the newer one (Tynn #1458)', () => {
        const whole: FeatureData = { ...EMPTY_FEATURES, seq: 9, mail: section({ list: listOf('m1') }) };
        expect(withAnswer(now, whole)).toBe(whole);
        expect(withAnswer(now, { ...whole, seq: 3 })).toBe(now);
    });

    it('which actions only read mail', () => {
        for (const kind of ['mail.list', 'mail.read', 'mail.pictures', 'mail.whose']) expect(isMailRead({ kind } as never), kind).toBe(true);
        for (const kind of ['mail.delete', 'mail.readAll', 'mail.setUp', 'settings.set', 'inbox.thread']) expect(isMailRead({ kind } as never), kind).toBe(false);
    });
});
