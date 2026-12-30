// @vitest-environment happy-dom
import { act, cloneElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenieMailItem, GenieMailList } from '../src/core/genie-mail-inbox.js';
import { HostingSurface, KnowledgeSurface, RemoteAccess } from '../src/renderer/components/FeatureSurfaces.js';
import { GenieMailPage, type MailCame } from '../src/renderer/components/PersonInbox.js';
import { EMPTY_FEATURES, newestSnapshot, type FeatureAction, type FeatureData, type RemoteSection } from '../src/renderer/features.js';
import { whenDeleted } from '../src/renderer/kept-forms.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * A PRESS THAT IS ABOUT SOMETHING ELSE IS NO REPEAT (Tynn #1285): it is sent while the first one is under way. And the same form sent
 * by a double click is sent once.
 */
let host: HTMLElement, root: Root, asked: FeatureAction[], open: Array<() => void>, refuses: string | null;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.append(host); root = createRoot(host); asked = []; open = []; refuses = null; });
afterEach(async () => { await act(async () => { for (const end of open) end(); await settle(); }); act(() => { root.unmount(); }); host.remove(); });

/** The host takes it, and answers when the test is over. */
const onAction = ((action: FeatureAction) => { asked.push(action); if (refuses !== null) return Promise.resolve({ ok: false as const, reason: refuses }); return new Promise<{ ok: true }>((done) => { open.push(() => { done({ ok: true }); }); }); });
const show = (node: ReactNode) => act(async () => { root.render(node); await settle(); });
const press = (sel: string) => act(async () => { const el = host.querySelector<HTMLElement>(sel); if (!el) throw new Error(`no ${sel}`); el.click(); await settle(); });

describe('while a PIN is asked for one device', () => {
    const NOW = Date.parse('2026-12-29T10:00:00Z'), DAY = 86_400_000, when = (days: number) => new Date(NOW + days * DAY).toISOString();
    const device = (id: string) => ({ id, label: id, pairedAt: when(-80), lastSeenAt: when(-1), expiresAt: when(5) });
    const remote = { host: 'station', url: 'wss://station:7421/genie', unavailable: null, locked: false, pin: null, devices: [device('phone'), device('tablet')], connections: [], enabled: true, firewall: false, pairRequests: [] } as unknown as RemoteSection;
    const again = (id: string) => `[data-device="${id}"] [data-action="repair-device"]`;

    // A PIN on screen counts down by the clock itself.
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterEach(() => { vi.useRealTimers(); });

    it('Re-pair of another device is asked too, so the PIN is for the one pressed last', async () => {
        await show(<RemoteAccess remote={remote} workspaces={[]} onAction={onAction} now={NOW} />);
        await press(again('phone')); await press(again('tablet'));
        expect(asked).toEqual([{ kind: 'remote.issuePin', replaces: 'phone' }, { kind: 'remote.issuePin', replaces: 'tablet' }]);
    });
    it.each([['in their order', false], ['the other way round', true]])('two answers come back %s: the PIN on screen is the last one asked for, with its own device beside it', async (_how, turned) => {
        const answer = (seq: number, code: string, replaces: string) => ({ ...EMPTY_FEATURES, seq, remote: { ...remote, pin: { code, expiresAt: NOW + 60_000, replaces } } }) as unknown as FeatureData;
        const first = answer(1, '111111', 'phone'), second = answer(2, '222222', 'tablet');
        let now: FeatureData = { ...EMPTY_FEATURES, seq: 0, remote } as unknown as FeatureData;
        const seen: string[] = [];
        for (const next of turned ? [second, first] : [first, second]) {
            now = newestSnapshot(now, next);
            await show(<RemoteAccess remote={now.remote!} workspaces={[]} onAction={onAction} now={NOW} />);
            seen.push(`${host.querySelector('[data-pin]')?.getAttribute('data-pin')} ${host.querySelector('[data-pin-for]')?.textContent}`);
        }
        expect(seen).toEqual(turned ? ['222222 For tablet', '222222 For tablet'] : ['111111 For phone', '222222 For tablet']);
    });
    it('CONTROL: a PIN for a new device, or from an older Genie, names none', async () => {
        await show(<RemoteAccess remote={{ ...remote, pin: { code: '333333', expiresAt: NOW + 60_000 } }} workspaces={[]} onAction={onAction} now={NOW} />);
        expect(host.querySelector('[data-pin="333333"]')).not.toBeNull();
        expect(host.querySelector('[data-pin-for]')).toBeNull();
    });
    it('CONTROL: of the same device it is asked once', async () => {
        await show(<RemoteAccess remote={remote} workspaces={[]} onAction={onAction} now={NOW} />);
        await press(again('phone')); await press(again('phone'));
        expect(asked).toHaveLength(1);
    });
});

describe('while picked mails are being deleted', () => {
    const item = (id: string): GenieMailItem => ({ id, from: 'a@example.test', fromName: null, to: ['b@example.test'], subject: id, snippet: '', at: 0, unread: false, attachments: 0, inboxes: [], workspaces: [] });
    /** `problem`: why the first deletion is refused, with nothing gone. */
    const page = async (problem?: string) => {
        let here = ['m1', 'm2', 'm3'];
        const removed: string[][] = [], answers: Array<() => void> = [];
        const list = (): GenieMailList => ({ items: here.map(item), total: here.length, unread: 0, show: null, groups: [{ id: '', name: 'No workspace', count: here.length, unread: 0 }] });
        const remove = (ids: readonly string[]) => { removed.push([...ids]); return new Promise<MailCame>((done) => { const no = removed.length === 1 ? problem : undefined, end = () => { if (no === undefined) here = here.filter((id) => !ids.includes(id)); done({ done: { did: 'delete', asked: ids.length, left: no === undefined ? 0 : ids.length, ...(no === undefined ? {} : { problem: no }) }, list: list() }); }; answers.push(end); open.push(end); }); };
        await show(<GenieMailPage changed={1} openId={null} now={0} onOpen={() => {}} list={async () => list()} whose={async () => ({ all: here, none: here, workspaces: [] })} remove={remove}
            readAll={async () => ({ done: { did: 'read', asked: 0, left: 0 }, list: list() })} read={async (id) => ({ ...item(id), cc: [], text: '', htmlOnly: false, attachmentFiles: [] })} />);
        await press('[data-action="mail-pick"]');
        return { removed, answer: (last = false) => act(async () => { (last ? answers.pop() : answers.shift())!(); await settle(); }) };
    };
    const tick = (id: string) => press(`[data-mail-item="${id}"]`);
    const remove = '[data-action="mail-delete-picked"]';

    it('another selection is deleted too', async () => {
        const { removed } = await page();
        await tick('m1'); await press(remove); await tick('m1'); await tick('m2'); await press(remove);
        expect(removed).toEqual([['m1'], ['m2']]);
    });
    it('what was ticked meanwhile stays ticked', async () => {
        const { removed, answer } = await page();
        await tick('m1'); await press(remove); await tick('m2'); await answer();
        expect(host.querySelector('[data-mail-item="m2"]')?.getAttribute('aria-checked')).toBe('true');
        await press(remove);
        expect(removed).toEqual([['m1'], ['m2']]);
    });
    const refusal = () => document.querySelector('[data-action-refused="mail.delete"]')?.textContent ?? null;
    it('one is refused: it says why, whatever is ticked after it, until it is put away', async () => {
        const { answer } = await page('fetch failed');
        await tick('m1'); await press(remove); await answer();
        expect(refusal()).toContain('fetch failed');
        await tick('m2'); expect(refusal()).toContain('fetch failed');
        await tick('m1'); expect(refusal()).toContain('fetch failed');
        await act(async () => { document.querySelector<HTMLElement>('[data-action-refused="mail.delete"] [data-action="refusal-dismiss"]')!.click(); await settle(); });
        expect(refusal()).toBeNull();
    });
    it('one is refused while the next is under way: it says why, and the next press begins without it', async () => {
        const { removed, answer } = await page('fetch failed');
        await tick('m1'); await press(remove); await tick('m1'); await tick('m2'); await press(remove);
        await answer(); expect(refusal()).toContain('fetch failed');
        await answer(); expect(refusal()).toContain('fetch failed');
        await tick('m3'); await press(remove);
        expect(removed).toEqual([['m1'], ['m2'], ['m3']]); expect(refusal()).toBeNull();
    });
    it('one is refused after the next is done, and nothing is picked any more: it says why all the same', async () => {
        const { answer } = await page('fetch failed');
        await tick('m1'); await press(remove); await tick('m1'); await tick('m2'); await press(remove);
        await answer(true); expect(host.querySelector(remove)).toBeNull();
        await answer(); expect(refusal()).toContain('fetch failed');
    });
    it('CONTROL: with nothing refused, picking ends with the last one deleted', async () => {
        const { answer } = await page();
        await tick('m1'); await press(remove); await answer(); expect(host.querySelector(remove)).toBeNull();
    });
    it('CONTROL: the same selection is asked once', async () => {
        const { removed } = await page();
        await tick('m1'); await press(remove); await press(remove);
        expect(removed).toEqual([['m1']]);
    });
});

describe('a form', () => {
    const none = { sites: [], processes: [], adding: null, frontDoor: { running: false, reason: 'off' } }, workspaces = [{ id: 'w', path: '/w', name: 'work' }];
    const data = (more: object) => ({ ...EMPTY_FEATURES, ...more }) as unknown as FeatureData;
    const FORMS: Record<string, [form: string, opened: ReactNode, closed: ReactNode, kind: FeatureAction['kind']]> = {
        'a memory': ['add-memory', <KnowledgeSurface workspaces={workspaces} onAction={onAction} onNavigate={() => {}} data={data({ knowledge: { ...EMPTY_FEATURES.knowledge, adding: { defaults: { title: 'one', body: 'words', class: 'knowledge', scope: { kind: 'system' } }, problems: [] } } })} />,
            <KnowledgeSurface workspaces={workspaces} onAction={onAction} onNavigate={() => {}} data={data({})} />, 'knowledge.create'],
        'a site': ['add-site', <HostingSurface tab="sites" workspaces={workspaces} onAction={onAction} onNavigate={() => {}} data={data({ hosting: none })}
            adding={{ kind: 'site', workspaceId: 'w', repoPath: '/w', problems: [], defaults: { name: 'docs', mode: 'static', devServer: null, hostPort: null, hint: '' } } as never} />,
            <HostingSurface tab="sites" workspaces={workspaces} onAction={onAction} onNavigate={() => {}} data={data({ hosting: none })} />, 'hosting.createSite'],
        'an engine': ['add-service', <HostingSurface tab="services" workspaces={workspaces} onAction={onAction} onNavigate={() => {}} data={data({ hosting: none, services: { instances: [], updating: null, docker: null, adding: null } })}
            adding={{ kind: 'service', workspaceId: 'w', problems: [], consent: null, defaults: { workspaceId: 'w', engine: 'postgres', major: '17', scope: 'dedicated' } } as never} />,
            <HostingSurface tab="services" workspaces={workspaces} onAction={onAction} onNavigate={() => {}} data={data({ hosting: none, services: { instances: [], updating: null, docker: null, adding: null } })} />, 'services.create'],
    };
    /** The one a person sees: another workspace's may be put aside. */
    const seen = (form: string) => [...host.querySelectorAll<HTMLFormElement>(`form[data-form="${form}"]`)].find((el) => el.closest('[hidden]') === null) ?? null;
    const send = (form: string) => act(async () => { const el = seen(form); if (!el) throw new Error(`no form ${form}`); el.requestSubmit(); await settle(); });
    const sent = (kind: string) => asked.filter((action) => action.kind === kind).length;

    it.each(Object.keys(FORMS))('for %s, sent by a double click, is sent once', async (name) => {
        const [form, opened, , kind] = FORMS[name]!;
        await show(opened); await send(form); await send(form);
        expect(sent(kind)).toBe(1);
    });
    it.each(Object.keys(FORMS))('for %s: its button is busy from the press, and can be pressed again after the answer', async (name) => {
        const [form, opened, , kind] = FORMS[name]!, busy = () => host.querySelector(`form[data-form="${form}"] button[type="submit"][aria-busy="true"]`) !== null;
        await show(opened); expect(busy()).toBe(false);
        await send(form); expect(busy()).toBe(true);
        await act(async () => { open.shift()!(); await settle(); });
        expect(busy()).toBe(false);
        await send(form); expect(sent(kind)).toBe(2);
    });
    it.each(Object.keys(FORMS))('for %s: the host says no, and the form says why until it is sent again', async (name) => {
        const [form, opened] = FORMS[name]!, why = () => host.querySelector(`form[data-form="${form}"] [data-form-refused]`)?.textContent ?? null;
        refuses = 'docs.gen is taken';
        await show(opened); await send(form);
        expect(why()).toBe('docs.gen is taken');
        refuses = null; await send(form);
        expect(why()).toBeNull();
    });
    const TYPED: Record<string, string> = { 'a site': 'name', 'an engine': 'major' };
    type Opened = ReactElement<{ adding: { workspaceId?: string; repoPath?: string; defaults: object } }>;
    const opens = (name: string, workspaceId: string) => { const one = FORMS[name]![1] as Opened; return cloneElement(one, { adding: { ...one.props.adding, workspaceId, repoPath: `/${workspaceId}`, defaults: { ...one.props.adding.defaults, workspaceId } } }); };
    const field = (name: string) => seen(FORMS[name]![0])?.elements.namedItem(TYPED[name]!) as HTMLInputElement;
    const type = (name: string, text: string) => act(async () => { const el = field(name); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true })); await settle(); });
    const cancel = (name: string) => act(async () => { [...seen(FORMS[name]![0])!.querySelectorAll('button')].find((el) => el.textContent === 'Cancel')!.click(); await settle(); });
    // What is typed is kept by the window, beyond the form: each test begins without it.
    beforeEach(() => { for (const workspace of ['w', 'v']) whenDeleted({ workspace })(); });
    const no = (name: string) => seen(FORMS[name]![0])?.querySelector('[data-form-refused]')?.textContent ?? null;
    it.each(Object.keys(TYPED))('for %s: refused in one workspace and then opened for another, it says nothing of the first', async (name) => {
        const [form, , , kind] = FORMS[name]!;
        refuses = 'docs.gen is taken';
        await show(opens(name, 'w')); await send(form); expect(no(name)).toBe('docs.gen is taken');
        await show(opens(name, 'v')); expect(no(name)).toBeNull();
        await send(form); expect(sent(kind)).toBe(2);
    });
    it.each(Object.keys(TYPED))('for %s: what was typed for one workspace is not in the form of another, and is there again on the way back', async (name) => {
        const [form, , closed] = FORMS[name]!, offered = (await show(opens(name, 'w')), field(name).value);
        await type(name, 'mine'); refuses = 'not now'; await send(form);
        await show(opens(name, 'v')); expect(field(name).value).toBe(offered);
        await type(name, 'other');
        await show(opens(name, 'w')); expect([field(name).value, no(name)]).toEqual(['mine', 'not now']);
        await show(opens(name, 'v')); expect(field(name).value).toBe('other');
        // Not there any more, as when the page is left: nothing is lost (Tynn #1360).
        await show(closed); expect(seen(form)).toBeNull();
        await show(opens(name, 'v')); expect(field(name).value).toBe('other');
        // Cancelled: that one begins anew, and the one put aside is not touched by it.
        await cancel(name); await show(closed); expect(seen(form)).toBeNull();
        await show(opens(name, 'v')); expect(field(name).value).toBe(offered);
        await show(opens(name, 'w')); expect(field(name).value).toBe('mine');
    });
    it('an engine half filled in is there again when a site was added in between', async () => {
        await show(opens('an engine', 'w')); await type('an engine', '16');
        await show(opens('a site', 'w')); expect([seen('add-service'), seen('add-site') === null]).toEqual([null, false]);
        const offered = field('a site').value; await type('a site', 'made');
        await show(opens('an engine', 'w')); expect(field('an engine').value).toBe('16');
        // And so is the site's own (Tynn #1360), until it is cancelled.
        await show(opens('a site', 'w')); expect(field('a site').value).toBe('made');
        await cancel('a site'); await show(FORMS['a site']![2]); await show(opens('a site', 'w')); expect(field('a site').value).toBe(offered);
    });
    it('CONTROL: the no of a site is not said at an engine', async () => {
        refuses = 'docs.gen is taken';
        await show(FORMS['a site']![1]); await send('add-site'); expect(no('a site')).toBe('docs.gen is taken'); await show(FORMS['an engine']![1]);
        expect(seen('add-service')).not.toBeNull(); expect(no('an engine')).toBeNull();
    });
    it.each(Object.keys(FORMS))('CONTROL: for %s, closed and opened anew while the first is under way, is another one', async (name) => {
        const [form, opened, closed, kind] = FORMS[name]!;
        await show(opened); await send(form); await show(closed); await show(opened); await send(form);
        expect(sent(kind)).toBe(2);
    });
});
