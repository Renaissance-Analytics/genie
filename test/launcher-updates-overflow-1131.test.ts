import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import type { ToolStatus } from '../src/core/toolchain.js';
import { launcherRows } from '../src/main/launcher-toolchain.js';
import type { ToolchainSection } from '../src/renderer/features.js';

/*
 * THE UPDATES WINDOW NEVER GROWS PAST THE SCREEN (Tynn #1131; the owner on beta.68, Windows: "the launcher has UI issues when
 * content grows"). The PHP row's warning named every worker and site still running on the old PHP, inline, in red: dozens of
 * lines, so the row swallowed the panel and the list ran out of the window, its Update all with it.
 *
 * Now the row says HOW MANY ("Used by 38 processes") with a Show all that opens the names in a list of its own that scrolls,
 * open across the once-a-second redraws (the rows are morphed in place since #1129) until it is closed; and the window's
 * list scrolls between its head and its foot, so the foot is always on screen. Every warning and refusal line is bounded.
 *
 * The page's own script runs here against happy-dom (a real DOM), as the launcher hands it its view (src/ui.rs).
 */

const PAGE = readFileSync('native/launcher/ui/updates.html', 'utf8').replace(/\r\n/g, '\n');
const NAMES = Array.from({ length: 38 }, (_, i) => (i % 2 === 0 ? `orbit-api queue worker ${i + 1}` : `orbit-api.gen php-cgi ${i + 1}`));
const REASON = `${NAMES.slice(0, -1).join(', ')} and ${NAMES[NAMES.length - 1]} are running on PHP right now, and they keep running the old PHP until they are restarted. Restart them after the update.`;

function load() {
    const window = new Window({ url: 'https://updates.invalid/' });
    const document = window.document;
    const body = PAGE.slice(PAGE.indexOf('>', PAGE.indexOf('<body')) + 1, PAGE.lastIndexOf('<script>'));
    document.body.innerHTML = body;
    const said: Record<string, unknown>[] = [];
    const page: Record<string, unknown> = { ipc: { postMessage: (m: string) => said.push(JSON.parse(m)) } };
    runInNewContext(PAGE.slice(PAGE.lastIndexOf('<script>') + 8, PAGE.lastIndexOf('</script>')), { window: page, document, setTimeout: () => 0, JSON, Array, Date, Object, String });
    const render = page.render as (v: unknown) => void;
    const row = (tool: string) => document.querySelector(`#ulist [data-tool="${tool}"]`) as unknown as HTMLElement | null;
    return { document, render, row, said };
}
/** A person's click on it: its click handler (the page sets `onclick`, and morphs it onto the drawn node). */
const press = (e: Element | null) => { const h = (e as unknown as { onclick: ((ev: unknown) => void) | null }).onclick; expect(typeof h).toBe('function'); h!({ stopPropagation() {}, target: e }); };

const view = (php: Record<string, unknown>) => ({
    tracks: [
        { track: 'host', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
        { track: 'client', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
        { track: 'browser', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
        { track: 'launcher', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
    ],
    tools: { host: true, rows: [{ tool: 'php', label: 'PHP', installed: '8.4.14', to: '8.4.15', tone: 'security-update', advisory: 'A security fix', ...php }], checkedAt: 1, checking: false },
    hostUpdate: {}, checking: false, checkedAt: 1, said: null, ready: 0,
});
const MANY = view({ warning: REASON, affected: NAMES });

describe('a tool used by many processes (#1131)', () => {
    it('its row says how many, and names none of them until asked', () => {
        const p = load();
        p.render(MANY);
        const r = p.row('php')!;
        expect(r).not.toBeNull();
        expect(r.textContent).toContain('Used by 38 processes');
        for (const name of NAMES) expect(r.textContent).not.toContain(name);
        // Its Update anyway is still there: the warning is what the person confirms.
        expect([...r.querySelectorAll('button.btn')].map((b) => b.textContent)).toEqual(['Update anyway']);
    });

    it('Show all opens every name in a list of its own, which scrolls, and it stays open across the redraws', () => {
        const p = load();
        p.render(MANY);
        const more = p.row('php')!.querySelector('[data-act-affected]') as HTMLElement;
        expect(more?.textContent).toBe('Show all 38');
        press(more);
        const list = p.row('php')!.querySelector('[data-affected]') as HTMLElement;
        expect(list).not.toBeNull();
        expect([...list.children].map((c) => c.textContent)).toEqual(NAMES);
        expect(list.classList.contains('affected')).toBe(true);
        // The view comes again once a second: still open, the same list node (morphed in place, #1129).
        p.render(JSON.parse(JSON.stringify(MANY)));
        expect(p.row('php')!.querySelector('[data-affected]')).toBe(list);
        expect((p.row('php')!.querySelector('[data-act-affected]') as HTMLElement).textContent).toBe('Hide');
        // Hide closes it.
        press(p.row('php')!.querySelector('[data-act-affected]'));
        expect(p.row('php')!.querySelector('[data-affected]')).toBeNull();
        p.render(JSON.parse(JSON.stringify(MANY)));
        expect(p.row('php')!.querySelector('[data-affected]')).toBeNull();
    });

    it('Show all is the page\'s own: nothing is said to the launcher, and Update anyway still answers', () => {
        const p = load();
        p.render(MANY);
        press(p.row('php')!.querySelector('[data-act-affected]'));
        expect(p.said.filter((m) => m.kind !== 'shown')).toEqual([]);
        press(p.row('php')!.querySelector('button.btn'));
        expect(p.said.filter((m) => m.kind === 'applyTool')).toEqual([{ kind: 'applyTool', tool: 'php', version: '8.4.15', confirmed: true }]);
    });

    it('A SECURITY NOTICE WITH NO VERSION TO GO TO: its words stay, with no “newer” and no button (Tynn #1241)', () => {
        const p = load();
        const words = 'PHP 8.1 is no longer supported and gets no security fixes; move to 8.4.27';
        const notice = { tool: 'php', label: 'PHP', installed: '8.1.33', to: null, tone: 'security-update', advisory: words };
        const said = () => { const r = p.row('php')!; return [r.querySelector('.ver')!.textContent, r.querySelector('.why')!.textContent, r.querySelector('button')]; };
        for (const over of [{}, { refused: 'php has no newer version to install.' }]) {
            const v = view({});
            v.tools.rows = [{ ...notice, ...over } as never];
            p.render(v);
            expect(said()).toEqual(['8.1.33', words, null]);
        }
        // CONTROL: with a version it is offered, and named.
        const v = view({});
        v.tools.rows = [{ ...notice, to: '8.1.34' } as never];
        p.render(v);
        expect(p.row('php')!.querySelector('.ver')!.textContent).toBe('8.1.33 → 8.1.34');
        expect(p.row('php')!.querySelector('button')!.textContent).toBe('Update');
    });

    it('one process reads "Used by 1 process"; Docker counts the services it stops', () => {
        const p = load();
        p.render(view({ warning: 'orbit-api queue worker is running on PHP right now.', affected: ['orbit-api queue worker'] }));
        expect(p.row('php')!.textContent).toContain('Used by 1 process');
        expect(p.row('php')!.textContent).not.toContain('Used by 1 processes');
        const d = view({});
        d.tools.rows = [{ tool: 'docker', label: 'Docker', installed: '4.40.0', to: '4.41.0', tone: 'update-available', warning: 'Updating Docker restarts its engine, which stops a and b.', affected: ['a', 'b'] } as never];
        p.render(d);
        expect(p.row('docker')!.textContent).toContain('Stops 2 services');
    });

    it('CONTROL: a warning without its names (an older host) is still said, in a line that cannot grow past its bound', () => {
        const p = load();
        p.render(view({ warning: REASON }));
        const why = p.row('php')!.querySelector('.why') as HTMLElement;
        expect(why.textContent).toBe(REASON);
        expect(why.classList.contains('bounded')).toBe(true);
    });

    it('a reason that is whole in its three lines gets no button, however many letters it has; once it is not, it has one (#1833)', () => {
        const p = load(), button = () => p.row('php')!.querySelector('[data-act-reason]');
        let high = 51;
        // No layout here: what the page reads of it is given.
        const proto = Object.getPrototypeOf(Object.getPrototypeOf(p.document.createElement('div')));
        for (const [name, of] of [['clientHeight', () => 51], ['scrollHeight', () => high]] as const) Object.defineProperty(proto, name, { configurable: true, get: of });
        p.render(view({ warning: REASON }));
        expect(button()).toBeNull();
        expect(p.row('php')!.textContent).toContain(REASON);
        // The page's own letters came after the first drawing, and are wider.
        high = 85;
        p.render(view({ warning: REASON }));
        expect(button()!.textContent).toBe('Show the whole reason');
    });
    it('a long reason is opened in full by its own button, stays open across the redraws, and closes; a short one has none (#1833)', () => {
        const p = load();
        const now = () => p.row('php')!.querySelector('.why') as HTMLElement, button = () => p.row('php')!.querySelector('[data-act-reason]') as HTMLElement | null;
        p.render(view({ warning: REASON }));
        expect(button()!.textContent).toBe('Show the whole reason');
        press(button());
        p.render(JSON.parse(JSON.stringify(view({ warning: REASON }))));
        expect(now().classList.contains('bounded')).toBe(false);
        expect(now().textContent).toBe(REASON);
        expect(button()!.textContent).toBe('Hide');
        press(button());
        expect(now().classList.contains('bounded')).toBe(true);
        p.render(view({ warning: 'Restart them after the update.' }));
        expect(button()).toBeNull();
    });
});

describe('the window\'s list scrolls between its head and its foot (#1131)', () => {
    const style = PAGE.slice(PAGE.indexOf('<style>'), PAGE.indexOf('</style>'));
    const rule = (selector: string) => {
        const at = style.indexOf(`\n${selector}{`);
        return at < 0 ? '' : style.slice(at + selector.length + 2, style.indexOf('}', at));
    };
    it('the page fills the window and no more: the board and the window are the viewport\'s height', () => {
        expect(rule('.board')).toContain('height:100%');
        expect(rule('.win')).toContain('height:100%');
    });
    it('the list is the part that scrolls; the head and the foot keep their place', () => {
        const list = rule('#s-list .ulist');
        for (const c of ['overflow-y:auto', 'min-height:0', 'flex:1 1 auto']) expect(list).toContain(c);
        expect(rule('.foot')).toContain('flex:none');
    });
    it('a long list of agents in a host update scrolls too', () => {
        expect(rule('.body>.agents')).toContain('overflow-y:auto');
    });
    it('the names list and every warning line are bounded until opened', () => {
        expect(rule('.urow .affected')).toMatch(/max-height:\d+px/);
        expect(rule('.urow .affected')).toContain('overflow-y:auto');
        // Three lines, and no scroll bar of its own: its button shows the rest (#1833).
        expect(rule('.urow .why.bounded')).toContain('-webkit-line-clamp:3');
        expect(rule('.urow .why.bounded')).toContain('overflow:hidden');
    });
});

describe('the host gives the launcher the names a warning is about (#1131)', () => {
    const tools: ToolStatus[] = [{ tool: 'php', installed: '8.4.14', latest: '8.4.15', tone: 'security-update', source: 'genie', advisory: 'A security fix' } as ToolStatus];
    it('a warned row carries its affected names beside the reason', () => {
        const section = { tools, checkedAt: 1, warning: { tool: 'php', reason: REASON, affected: NAMES } } as unknown as ToolchainSection;
        const row = launcherRows(section).rows[0]!;
        expect(row.warning).toBe(REASON);
        expect(row.affected).toEqual(NAMES);
    });
    it('CONTROL: a row with no warning carries no names', () => {
        const row = launcherRows({ tools, checkedAt: 1 } as unknown as ToolchainSection).rows[0]!;
        expect(row).not.toHaveProperty('affected');
    });
});
