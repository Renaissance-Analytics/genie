import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';

/*
 * THE LAUNCHER'S WINDOWS BY KEYBOARD (Tynn #1777). Half of their actions were links with no address, rows of the tray panel
 * and letters in the title bar: Tab passed them all by, and Enter and Space did nothing. Every action is a button now: the
 * browser gives a button its place in the Tab order, and Enter and Space press it; the theme shows which one has the focus.
 *
 * Each page's own script runs here against a real DOM (happy-dom), as the launcher hands it what it shows.
 */
const source = (page: string) => readFileSync(`native/launcher/ui/${page}`, 'utf8').replace(/\r\n/g, '\n');

function load(page: string, model: unknown = null) {
    const html = source(`${page}.html`).replace('/*GENIE_PROMPT*/null', JSON.stringify({ title: 'Stop the host?', lead: 'These stop.', stops: ['one', 'two', 'three', 'four', 'five'], confirm: 'Stop' }));
    const window = new Window({ url: 'https://launcher.invalid/' });
    const document = window.document;
    document.body.innerHTML = html.slice(html.indexOf('>', html.indexOf('<body')) + 1, html.lastIndexOf('<script>'));
    const said: Record<string, unknown>[] = [];
    const own: Record<string, unknown> = { ipc: { postMessage: (m: string) => said.push(JSON.parse(m)) } };
    runInNewContext(html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>')), { window: own, document, setTimeout: () => 0, JSON, Array, Date, Object, String, Math });
    if (model) (own.render as (m: unknown) => void)(model);
    const focusin = () => new window.Event('focusin', { bubbles: true }) as unknown as Event;
    return { document: document as unknown as Document, own, said, focusin };
}

const track = (name: string, state = 'ready', over = {}) => ({ track: name, current: '2026.12.1-1', channel: 'stable', state, offer: state === 'ready' ? { build: '2026.12.2-1', notes: '' } : null, ...over });
const LONG = 'The launcher could not reach the host while it asked for the update, and the host did not answer again within two minutes. '.repeat(2);
const UPDATES = {
    tracks: [track('host'), track('client'), track('browser', 'failed', { why: LONG }), track('launcher', 'up-to-date')],
    tools: { host: true, rows: [{ tool: 'php', label: 'PHP', installed: '8.4.14', to: '8.4.15', tone: 'security-update', warning: 'In use.', affected: ['a', 'b', 'c'] }], checkedAt: 1, checking: false },
    hostUpdate: {}, checking: false, checkedAt: 1, said: null, ready: 2,
};
const PANEL = {
    head: { title: 'Genie', line: 'This computer’s host · running', state: 'running' },
    items: [
        { kind: 'item', id: 'openGenie', label: 'Open Genie', icon: 'i-window', enabled: true, strong: true },
        { kind: 'sep' }, { kind: 'label', label: 'Hosts' },
        { kind: 'host', id: 'host:local', label: 'This computer', dot: 'ok', right: '0 agents', enabled: true },
        { kind: 'toggle', id: 'logon', label: 'Start when I sign in', on: true, enabled: true },
        { kind: 'item', id: 'closeUi', label: 'Close Genie', icon: null, enabled: false },
    ],
};
const PAD = { sub: 'Everything is running.', host: { title: 'This computer’s host', pill: 'Running', ok: true, detail: '', button: { id: 'stopHost', label: 'Stop' } }, browser: { enabled: true }, updates: { count: 2, label: 'Updates ready' } };
/** Each page, what it is shown, and how many actions it has then. */
const PAGES: [string, unknown, number][] = [['setup', null, 12], ['over', null, 6], ['prompt', null, 3], ['pad', PAD, 7], ['panel', PANEL, 5], ['updates', UPDATES, 13]];

describe('every action of the launcher\'s windows is a button (#1777)', () => {
    it.each(PAGES)('%s', (page, model, count) => {
        const { document } = load(page, model);
        const named = [...document.querySelectorAll('[data-id],[data-act],[data-say],[data-act-affected],.link,.btn')];
        const pressed = [...document.querySelectorAll('*')].filter((e) => typeof (e as HTMLElement).onclick === 'function');
        const actions = [...new Set([...named, ...pressed])];
        expect(actions.length).toBe(count);
        expect(actions.filter((e) => e.tagName !== 'BUTTON').map((e) => e.outerHTML.slice(0, 90))).toEqual([]);
        expect(document.querySelectorAll('a').length).toBe(0);
        for (const e of actions) {
            // None is taken out of the Tab order, and the title bar's signs have a name to be read by.
            expect(e.getAttribute('tabindex')).toBeNull();
            if (e.closest('.tb')) expect(e.getAttribute('aria-label')).toMatch(/^(Minimize|Close)$/);
        }
    });

    it('a row of the tray panel that cannot be chosen is a button that is off; the switch says whether it is on', () => {
        const { document, said } = load('panel', PANEL);
        const at = (id: string) => document.querySelector(`[data-id="${id}"]`) as HTMLButtonElement;
        expect([at('openGenie').disabled, at('closeUi').disabled]).toEqual([false, true]);
        expect([at('logon').getAttribute('role'), at('logon').getAttribute('aria-checked')]).toEqual(['switch', 'true']);
        at('openGenie').click();
        at('closeUi').click();
        expect(said.filter((m) => m.kind === 'pick')).toEqual([{ kind: 'pick', id: 'openGenie' }]);
    });

    it('a row that is off comes on, and goes off again, in place', () => {
        const { document, own } = load('panel', PANEL);
        const row = document.querySelector('[data-id="closeUi"]') as HTMLButtonElement;
        const now = (enabled: boolean) => (own.render as (m: unknown) => void)({ ...PANEL, items: PANEL.items.map((i) => (i.id === 'closeUi' ? { ...i, enabled } : i)) });
        expect(row.disabled).toBe(true);
        now(true);
        expect(document.querySelector('[data-id="closeUi"]')).toBe(row);
        expect(row.disabled).toBe(false);
        now(false);
        expect(row.disabled).toBe(true);
    });
});

describe('the focus is seen, and what scrolls can be read by keyboard (#1777)', () => {
    it('the theme draws it around every button, and nothing takes it away', () => {
        expect(source('base.css')).toMatch(/button:focus-visible[^{]*\{outline:2px solid var\(--accent\)/);
        for (const f of ['base.css', 'theme-c.css', ...PAGES.map(([p]) => `${p}.html`)]) expect(source(f)).not.toMatch(/outline:\s*(none|0)/);
    });

    it('a long reason has a button, and the opened names take the focus, so the arrow keys scroll them; a short line has neither', () => {
        const { document } = load('updates', UPDATES);
        // A long reason is opened by a button (Tynn #1833), so nothing of it is behind a scroll bar.
        expect(document.querySelector('[data-track="browser"] [data-act-reason]')!.tagName).toBe('BUTTON');
        (document.querySelector('[data-act-affected]') as HTMLElement).click();
        expect(document.querySelector('[data-affected]')!.getAttribute('tabindex')).toBe('0');
        const short = load('updates', { ...UPDATES, tracks: [track('browser', 'failed', { why: 'No room on the disk.' })] });
        expect(short.document.querySelector('[data-track="browser"] .why')).not.toBeNull();
        expect(short.document.querySelector('[data-track="browser"] [data-act-reason]')).toBeNull();
    });

    it('the page says which action has the focus', () => {
        for (const [page, model, id] of [['pad', PAD, 'updates'], ['panel', PANEL, 'host:local'], ['updates', UPDATES, 'check'], ['setup', null, 'show-details']] as const) {
            const { document, said, focusin } = load(page, model);
            const e = document.querySelector(`[data-id="${id}"]`) ?? document.getElementById(id);
            e!.dispatchEvent(focusin());
            expect(said.filter((m) => m.kind === 'focus').map((m) => m.id), page).toEqual([id]);
        }
    });
});

describe('the Updates window says what a host update does to the agents, the same in every line (#1777)', () => {
    const tool = (name: string, more = {}) => ({ tool: name, label: name, installed: '1', to: '2', tone: 'update-available', ...more });
    it('they pause briefly for the host, and for their own program; no line says they keep working through it', () => {
        const rows = [tool('claude-code'), tool('codex', { tone: 'security-update', advisory: 'A security fix' }), tool('composer')];
        const { document } = load('updates', { ...UPDATES, tools: { host: true, rows } });
        const list = document.getElementById('s-list')!, notes = (name: string) => [...document.querySelectorAll(`[data-tool="${name}"] .note, [data-tool="${name}"] .why`)].map((e) => e.textContent);
        expect(document.querySelector('[data-track="host"] .host-note')!.textContent).toBe('Includes a client update · agents pause briefly');
        expect(document.getElementById('list-lead')!.textContent).toBe('Each one updates on its own. Agents pause briefly for the host, Claude Code and Codex.');
        expect(notes('claude-code')).toEqual(['Installed by your host · its agents pause briefly']);
        expect(notes('codex')).toEqual(['A security fix', 'Installed by your host · its agents pause briefly']);
        expect(notes('composer')).toEqual(['Installed by your host · no restart']);
        expect(list.textContent).not.toMatch(/keep working|Only the host/);
    });

    it('a computer without a host: nothing here pauses an agent, and nothing is said of it', () => {
        const { document } = load('updates', { ...UPDATES, tracks: [track('client'), track('browser')], tools: { host: false, rows: [] } });
        expect(document.getElementById('list-lead')!.textContent).toBe('Each one updates on its own.');
    });
});

describe('the failure screen of the setup window keeps its heading clear (#1777)', () => {
    it('the lamp is smaller after a failure, and small while the details are open; a new try has it back', () => {
        const { document, own } = load('setup');
        const page = own.genieSetup as Record<string, (r?: unknown) => void>, size = (): string[] => [...document.getElementById('install-hero')!.classList].filter((c) => c.startsWith('hero-sm'));
        page.progress!({ percent: 20, steps: [{ label: 'one', state: 'now' }] });
        expect(size()).toEqual([]);
        page.failed!({ title: 'This installer is damaged', words: 'Download the installer again.', detail: 'why', retry: false, get: true });
        expect(size()).toEqual(['hero-sm-c']);
        document.getElementById('show-details')!.click();
        expect(size()).toEqual(['hero-sm']);
        document.getElementById('show-details')!.click();
        expect(size()).toEqual(['hero-sm-c']);
        page.reset!();
        expect(size()).toEqual([]);
    });
});

describe('a computer without a host is told what it can do, and nothing that is not there yet (#1801)', () => {
    it('before the install and after it', () => {
        const { document, own } = load('setup');
        const page = own.genieSetup as Record<string, (r: unknown) => void>;
        page.opens!({ profile: 'client' });
        expect(document.getElementById('first-sub')!.textContent).toBe('This computer has no host. Genie is installed here without one.');
        page.ready!({ profile: 'client' });
        expect(document.getElementById('ready-sub')!.textContent).toBe('This computer has no host, so no agents run on it.');
    });
});

describe('the installer names a kind of install only when it was given one (#1777, #1801)', () => {
    it('nothing given: no --profile, so the launcher keeps what this computer has', () => {
        const nsh = readFileSync('build/launcher-installer.nsh', 'utf8').replace(/\r\n/g, '\n');
        expect(nsh).toContain('StrCpy $GenieProfile ""');
        expect(nsh).toContain('Genie.exe" install$GenieProfile --from "$INSTDIR');
        expect(nsh.match(/--profile \w+/g)).toEqual(['--profile client', '--profile both']);
        for (const kind of ['client', 'both']) expect(nsh).toMatch(new RegExp(`[$]R1 == "${kind}"\\n\\s+StrCpy [$]GenieProfile " --profile ${kind}"`));
    });
});
