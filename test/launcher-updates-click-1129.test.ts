import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { markupRoot } from './helpers/markup-text.js';

/*
 * THE UPDATES WINDOW KEEPS ITS BUTTONS (Tynn #1129). The launcher sends the Updates window its view once a second (src/ui.rs,
 * the thread beside ShowUpdates) and again after every button's work. renderList() emptied the list and built every row and
 * button again on each one, so a click whose press and release fell either side of a redraw pressed one button and released
 * over another: the browser sends that click to what the two have in common (the list), and the host's Update said nothing
 * to the launcher. On the owner's machine the launcher's logs had `applyTool` and `check` and never `apply host`.
 *
 * Here the page's own script runs against a small DOM of its own markup, a press and a release are modelled the way the
 * browser does it (the click goes to the pressed element only if the element under the pointer at the release is that same
 * element), and every change the page makes is counted:
 *   - a click whose press and release straddle a redraw reaches the launcher, with the same view and with a changed one;
 *   - the same view again changes nothing; a changed view never empties the list, and the rows that stayed are the same nodes;
 *   - a clicked Update stays "Updating…" until the view says otherwise: the build applied, or the launcher says why it was
 *     not (then it reads "Retry" and answers a click again);
 *   - the host's notes line is its first line of words, not the notes' Markdown heading.
 */

// ---------------------------------------------------------------- a small DOM: enough of one for this page
type Mutation = { op: string; node: Nd; detail?: string };
let log: Mutation[] = [];
abstract class Nd {
    parentNode: El | null = null;
    abstract nodeType: number;
    abstract nodeName: string;
    abstract get textContent(): string;
}
class Tx extends Nd {
    nodeType = 3;
    nodeName = '#text';
    #v: string;
    constructor(v: string) { super(); this.#v = v; }
    get nodeValue() { return this.#v; }
    set nodeValue(v: string) { log.push({ op: 'text', node: this, detail: v }); this.#v = v; }
    get textContent() { return this.#v; }
}
class El extends Nd {
    nodeType = 1;
    nodeName: string;
    childNodes: Nd[] = [];
    attrs = new Map<string, string>();
    onclick: ((e?: unknown) => void) | null = null;
    listeners: Record<string, ((e: unknown) => void)[]> = {};
    style: Record<string, unknown> = { setProperty: () => {} };
    #disabled = false;
    constructor(tag: string) { super(); this.nodeName = tag.toUpperCase(); }
    get tagName() { return this.nodeName; }
    get children() { return this.childNodes.filter((c): c is El => c instanceof El); }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
    get firstChild() { return this.childNodes[0] ?? null; }
    get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
    #detach(c: Nd) { if (c.parentNode) { const p = c.parentNode; p.childNodes = p.childNodes.filter((x) => x !== c); } c.parentNode = this; }
    appendChild<T extends Nd>(c: T): T { this.#detach(c); this.childNodes.push(c); log.push({ op: 'append', node: this }); return c; }
    insertBefore<T extends Nd>(c: T, ref: Nd | null): T {
        if (!ref) return this.appendChild(c);
        this.#detach(c);
        this.childNodes.splice(this.childNodes.indexOf(ref), 0, c);
        log.push({ op: 'insert', node: this });
        return c;
    }
    replaceChild<T extends Nd>(n: T, o: Nd): T { this.#detach(n); this.childNodes.splice(this.childNodes.indexOf(o), 1, n); o.parentNode = null; log.push({ op: 'replace', node: this }); return n; }
    removeChild<T extends Nd>(c: T): T { this.childNodes = this.childNodes.filter((x) => x !== c); c.parentNode = null; log.push({ op: 'remove', node: this }); return c; }
    get textContent(): string { return this.childNodes.map((c) => c.textContent).join(''); }
    set textContent(v: string) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; log.push({ op: 'clear', node: this, detail: v }); if (v) { const t = new Tx(v); t.parentNode = this; this.childNodes.push(t); } }
    setAttribute(k: string, v: string) { log.push({ op: 'attr', node: this, detail: k }); this.attrs.set(k, String(v)); }
    getAttribute(k: string) { return this.attrs.has(k) ? (this.attrs.get(k) as string) : null; }
    hasAttribute(k: string) { return this.attrs.has(k); }
    removeAttribute(k: string) { if (this.attrs.has(k)) { log.push({ op: 'attr', node: this, detail: `-${k}` }); this.attrs.delete(k); } }
    get className() { return this.getAttribute('class') ?? ''; }
    set className(v: string) { this.setAttribute('class', v); }
    get id() { return this.getAttribute('id') ?? ''; }
    get hidden() { return this.hasAttribute('hidden'); }
    set hidden(v: boolean) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
    get disabled() { return this.#disabled; }
    set disabled(v: boolean) { if (this.#disabled !== Boolean(v)) log.push({ op: 'prop', node: this, detail: 'disabled' }); this.#disabled = Boolean(v); }
    classList = { contains: (c: string) => this.className.split(/\s+/).includes(c) };
    addEventListener(t: string, f: (e: unknown) => void) { (this.listeners[t] ??= []).push(f); }
    /** What the browser does for a click on this element: its handler runs only if it is enabled. */
    click() { if (this.#disabled) return; const e = { stopPropagation() {}, target: this, button: 0 }; this.onclick?.(e); for (const f of this.listeners.click ?? []) f(e); }
    closest() { return null; }
    get all(): El[] { return this.children.flatMap((c) => [c, ...c.all]); }
    querySelectorAll(sel: string): El[] {
        const parts = sel.split(',').map((s) => s.trim().split(/\s+/).pop() as string);
        const hit = (e: El) => parts.some((p) => (p.startsWith('[') ? e.hasAttribute(p.slice(1, -1)) : p.startsWith('.') ? e.classList.contains(p.slice(1)) : p.startsWith('#') ? e.id === p.slice(1) : e.nodeName === p.toUpperCase()));
        return this.all.filter(hit);
    }
    querySelector(sel: string) { return this.querySelectorAll(sel)[0] ?? null; }
}
/**
 * The page's <body> markup, up to its script, as this file's nodes: read with a real HTML parser (test/helpers/markup-text,
 * happy-dom), never with a regex over tags; comments are left out by their node type.
 */
function parse(html: string, into: El) {
    const body = html.slice(html.indexOf('>', html.indexOf('<body')) + 1, html.lastIndexOf('<script>'));
    const copy = (from: Node, to: El) => {
        for (const n of Array.from(from.childNodes)) {
            if (n.nodeType === 3) {
                if ((n.nodeValue ?? '').trim()) to.childNodes.push(Object.assign(new Tx(n.nodeValue ?? ''), { parentNode: to }));
            } else if (n.nodeType === 1) {
                const src = n as Element;
                const e = new El(src.tagName);
                for (const a of Array.from(src.attributes)) e.attrs.set(a.name, a.value);
                e.parentNode = to;
                to.childNodes.push(e);
                copy(src, e);
            }
        }
    };
    copy(markupRoot(body), into);
}
function load() {
    const html = readFileSync('native/launcher/ui/updates.html', 'utf8').replace(/\r\n/g, '\n');
    const root = new El('body');
    parse(html, root);
    const said: Record<string, unknown>[] = [];
    const document = {
        createElement: (t: string) => new El(t),
        createElementNS: (_ns: string, t: string) => new El(t),
        createTextNode: (t: string) => new Tx(t),
        getElementById: (id: string) => root.all.find((e) => e.id === id) ?? null,
        querySelectorAll: (s: string) => root.querySelectorAll(s),
        querySelector: (s: string) => root.querySelector(s),
        addEventListener: () => {},
    };
    const window: Record<string, unknown> = { ipc: { postMessage: (m: string) => said.push(JSON.parse(m)) } };
    runInNewContext(html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>')), { window, document, setTimeout: () => 0, JSON, Array, Date, Object, String });
    const byId = (id: string) => document.getElementById(id) as El;
    const connected = (n: Nd) => { let x: Nd | null = n; while (x && x !== root) x = x.parentNode; return x === root; };
    return { root, byId, said, connected, render: window.render as (m: unknown) => void };
}
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const onPage = (root: El) => log.filter((m) => { let n: Nd | null = m.node; while (n && n !== root) n = n.parentNode; return n === root; });

/** A track's row, found by the name its title starts with (what a person reads); its Update button, if it has one. */
const NAMES: Record<string, string> = { host: 'Host ', client: 'Genie client ', browser: 'Genie Browser ', launcher: 'Launcher ' };
const rowOf = (p: ReturnType<typeof load>, track: string) => p.byId('ulist').children.find((r) => (r.querySelector('.row-title')?.textContent ?? '').startsWith(NAMES[track] as string)) as El | undefined;
/** A long reason has a button of its own (Tynn #1833); this is the one that updates. */
const buttonOf = (p: ReturnType<typeof load>, track: string) => rowOf(p, track)?.querySelector('.btn') ?? null;

/**
 * A person's click, as the browser has it: pressed on `pressed`, then `between` (a redraw) while the button is down, then
 * released over whatever is at the same place now (`at()`). The click reaches the pressed element only if that is the same
 * element and still on the page; otherwise it goes to what the two have in common, which here has no handler.
 */
function clickAcross(p: ReturnType<typeof load>, pressed: El, between: () => void, at: () => El | null) {
    between();
    const released = at();
    if (released === pressed && p.connected(pressed)) pressed.click();
}

const notes = '# Genie host 2026.12.18-1\n\nAgents keep their place across a host restart.\n\n## Fixed\n- a slow start\n';
const TOOLS = Array.from({ length: 40 }, (_, i) => ({ tool: `php-worker-${i + 1}`, label: `PHP worker ${i + 1}`, installed: '8.4.1', to: '8.4.2', tone: 'update-available' }));
/** A track's row as `launcher.updates` has it (src/updates.rs view_tracks). */
type TrackRow = { track: string; current: string; channel: string; state: string; offer: { build: string; notes: string | null; prerelease: boolean | null } | null; restartsHost?: boolean; applyFailed?: { why: string; at: number } };
const VIEW = {
    tracks: [
        { track: 'host', current: '2026.11.28-1', channel: 'stable', state: 'ready', offer: { build: '2026.12.18-1', notes, prerelease: false }, restartsHost: true },
        { track: 'client', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
        { track: 'browser', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
        { track: 'launcher', current: '2026.12.18-1', channel: 'stable', state: 'up-to-date', offer: null },
    ] as TrackRow[],
    tools: { host: true, rows: TOOLS, checkedAt: 1, checking: false },
    hostUpdate: {},
    checking: false,
    checkedAt: 1,
    said: null,
    ready: 1,
};
type View = typeof VIEW;
const changed = (f: (v: View) => void) => { const v = copy(VIEW); f(v); return v; };
const applies = (p: ReturnType<typeof load>, track: string) => p.said.filter((m) => m.kind === 'apply' && m.track === track);

describe('a click on Update survives a redraw (#1129)', () => {
    it('the host\'s Update, pressed before a redraw and released after it, reaches the launcher', () => {
        const p = load();
        p.render(VIEW);
        const b = buttonOf(p, 'host') as El;
        expect(b.textContent).toBe('Update');
        clickAcross(p, b, () => p.render(copy(VIEW)), () => buttonOf(p, 'host'));
        expect(applies(p, 'host')).toEqual([{ kind: 'apply', track: 'host' }]);
    });
    it('and across a redraw that changed the rest of the list: a tool updating, a check running, a tool gone', () => {
        const p = load();
        p.render(VIEW);
        const b = buttonOf(p, 'host') as El;
        const next = changed((v) => {
            v.checking = true;
            v.tools.rows = v.tools.rows.slice(1).map((t, i) => (i === 3 ? { ...t, updating: 'Downloading' } : t));
        });
        clickAcross(p, b, () => p.render(next), () => buttonOf(p, 'host'));
        expect(applies(p, 'host')).toEqual([{ kind: 'apply', track: 'host' }]);
    });
    it('a tool\'s Update across a redraw reaches the launcher too', () => {
        const p = load();
        p.render(VIEW);
        const toolButton = () => p.byId('ulist').children.find((r) => r.getAttribute('data-tool') === 'php-worker-7')?.querySelector('BUTTON') ?? null;
        const b = toolButton() as El;
        clickAcross(p, b, () => p.render(changed((v) => { v.tools.rows[0] = { ...v.tools.rows[0]!, updating: 'Installing' } as typeof v.tools.rows[0]; })), toolButton);
        expect(p.said.filter((m) => m.kind === 'applyTool')).toEqual([{ kind: 'applyTool', tool: 'php-worker-7', version: '8.4.2' }]);
    });
});

describe('the Updates list updates in place (#1129)', () => {
    it('the same view again changes nothing on the page', () => {
        const p = load();
        p.render(VIEW);
        log = [];
        p.render(copy(VIEW));
        expect(onPage(p.root)).toEqual([]);
    });
    it('a changed view never empties the list; every row that stayed is the same node', () => {
        const p = load();
        p.render(VIEW);
        const list = p.byId('ulist');
        const before = [...list.children];
        log = [];
        p.render(changed((v) => { v.tools.rows[5] = { ...v.tools.rows[5]!, updating: 'Downloading' } as typeof v.tools.rows[5]; v.checking = true; }));
        expect(log.filter((m) => m.node === list && m.op === 'clear')).toEqual([]);
        expect(list.children).toHaveLength(before.length);
        before.forEach((r, i) => expect(list.children[i]).toBe(r));
        expect(p.byId('check').textContent).toBe('Checking…');
    });
});

describe('a clicked Update says so until the view says otherwise (#1129)', () => {
    it('stays "Updating…" and disabled across redraws while the same build is still on offer', () => {
        const p = load();
        p.render(VIEW);
        const b = buttonOf(p, 'host') as El;
        b.click();
        expect(b.textContent).toBe('Updating…');
        for (let i = 0; i < 3; i++) p.render(copy(VIEW));
        expect(buttonOf(p, 'host')).toBe(b);
        expect(b.textContent).toBe('Updating…');
        expect(b.disabled).toBe(true);
        b.click();
        expect(applies(p, 'host')).toHaveLength(1);
    });
    it('once the build is applied the row is up to date and has no button', () => {
        const p = load();
        p.render(VIEW);
        (buttonOf(p, 'host') as El).click();
        p.render(changed((v) => { v.tracks[0] = { ...v.tracks[0]!, current: '2026.12.18-1', state: 'up-to-date', offer: null }; }));
        expect(buttonOf(p, 'host')).toBeNull();
        expect(rowOf(p, 'host')?.textContent).toContain('up to date');
    });
    it('when the launcher says why it did not apply, the row says it and the button reads Retry and answers again', () => {
        const p = load();
        p.render(VIEW);
        (buttonOf(p, 'host') as El).click();
        const why = 'The host did not answer: Genie’s agent host is not connected. Nothing was changed; the host is still 2026.11.28-1.';
        const failed = (at: number) => changed((v) => { v.tracks[0]!.applyFailed = { why, at }; });
        p.render(failed(1));
        const b = buttonOf(p, 'host') as El;
        expect(rowOf(p, 'host')?.textContent).toContain(why);
        expect(b.textContent).toBe('Retry');
        expect(b.disabled).toBe(false);
        b.click();
        expect(applies(p, 'host')).toHaveLength(2);
        expect(b.textContent).toBe('Updating…');
        // The same failure, still in the view, is the one already answered: the retry is still running.
        p.render(failed(1));
        expect(b.textContent).toBe('Updating…');
        expect(rowOf(p, 'host')?.textContent).not.toContain(why);
        // The retry failed too (the launcher stamps each failure): Retry again, the same button.
        p.render(failed(2));
        expect(buttonOf(p, 'host')).toBe(b);
        expect(b.textContent).toBe('Retry');
        expect(rowOf(p, 'host')?.textContent).toContain(why);
    });
    it('a tool the launcher could not ask the host to update says why, and reads Retry', () => {
        const p = load();
        p.render(VIEW);
        const toolRow = () => p.byId('ulist').children.find((r) => r.getAttribute('data-tool') === 'php-worker-2') as El;
        (toolRow().querySelector('BUTTON') as El).click();
        expect(toolRow().querySelector('BUTTON')?.textContent).toBe('Updating…');
        p.render(copy(VIEW));
        expect(toolRow().querySelector('BUTTON')?.textContent).toBe('Updating…');
        p.render(changed((v) => { (v.tools.rows[1] as Record<string, unknown>).applyFailed = { why: 'Start the host to check its tools.', at: 3 }; }));
        expect(toolRow().textContent).toContain('Start the host to check its tools.');
        expect(toolRow().querySelector('BUTTON')?.textContent).toBe('Retry');
    });
});

describe('the host row\'s notes line (#1129)', () => {
    it('is the notes\' first line of words, never a Markdown heading', () => {
        const p = load();
        p.render(VIEW);
        const text = rowOf(p, 'host')?.textContent ?? '';
        expect(text).toContain('Agents keep their place across a host restart.');
        expect(text).not.toContain('#');
        expect(text).not.toContain('Genie host 2026.12.18-1');
    });
    it('a heading with nothing under it shows no notes line; list markers and emphasis are left out', () => {
        const p = load();
        p.render(changed((v) => { v.tracks[0]!.offer!.notes = '## What changed\n\n- **Faster** host starts\n'; }));
        expect(rowOf(p, 'host')?.textContent).toContain('Faster host starts');
        p.render(changed((v) => { v.tracks[0]!.offer!.notes = '# Genie host 2026.12.18-1\n'; }));
        expect(rowOf(p, 'host')?.textContent).not.toContain('Genie host 2026.12.18-1');
    });
});
