import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/*
 * THE LAUNCHER'S WINDOWS UPDATE IN PLACE (Tynn #788). The launcher sends the tray panel and the launch pad their model every
 * 2 s (src/ui.rs keep_current). The panel's render() emptied its items and built them again on every tick, and on the
 * Linux VM WebKitGTK then drew the panel cut, from ~4 s after it opened (items 1215-081740-cd05e9, 1215-091513-ec4dba).
 * Here both pages' own scripts run against a small DOM of their own markup, and every change they make to it is counted:
 *   - the same model again changes nothing;
 *   - a changed model changes only what it changed: the row whose words changed, in place; a row added or taken away,
 *     alone; the items' container is never emptied and the rows that stayed are the same nodes;
 *   - a row that became disabled no longer answers a click.
 */

// ---------------------------------------------------------------- a small DOM: enough of one for these two pages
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
    style = { setProperty: () => {} } as Record<string, unknown>;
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
    replaceChild<T extends Nd>(n: T, o: Nd): T { const i = this.childNodes.indexOf(o); this.#detach(n); this.childNodes.splice(this.childNodes.indexOf(o), 1, n); o.parentNode = null; log.push({ op: 'replace', node: this }); void i; return n; }
    removeChild<T extends Nd>(c: T): T { this.childNodes = this.childNodes.filter((x) => x !== c); c.parentNode = null; log.push({ op: 'remove', node: this }); return c; }
    get textContent(): string { return this.childNodes.map((c) => c.textContent).join(''); }
    set textContent(v: string) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; log.push({ op: 'clear', node: this, detail: v }); if (v) { const t = new Tx(v); t.parentNode = this; this.childNodes.push(t); } }
    get innerText() { return this.textContent; }
    setAttribute(k: string, v: string) { log.push({ op: 'attr', node: this, detail: k }); this.attrs.set(k, String(v)); }
    getAttribute(k: string) { return this.attrs.has(k) ? (this.attrs.get(k) as string) : null; }
    hasAttribute(k: string) { return this.attrs.has(k); }
    removeAttribute(k: string) { if (this.attrs.has(k)) { log.push({ op: 'attr', node: this, detail: `-${k}` }); this.attrs.delete(k); } }
    get className() { return this.getAttribute('class') ?? ''; }
    set className(v: string) { this.setAttribute('class', v); }
    get title() { return this.getAttribute('title') ?? ''; }
    set title(v: string) { this.setAttribute('title', v); }
    get id() { return this.getAttribute('id') ?? ''; }
    get hidden() { return this.hasAttribute('hidden'); }
    set hidden(v: boolean) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
    get disabled() { return this.#disabled; }
    set disabled(v: boolean) { log.push({ op: 'prop', node: this, detail: 'disabled' }); this.#disabled = Boolean(v); }
    classList = { contains: (c: string) => this.className.split(/\s+/).includes(c) };
    addEventListener(t: string, f: (e: unknown) => void) { (this.listeners[t] ??= []).push(f); }
    click() { const e = { stopPropagation() {}, target: this, button: 0 }; this.onclick?.(e); for (const f of this.listeners.click ?? []) f(e); }
    closest() { return null; }
    getBoundingClientRect() { return { width: 300, height: 406 }; }
    offsetParent = null;
    scrollWidth = 0;
    clientWidth = 0;
    get all(): El[] { return this.children.flatMap((c) => [c, ...c.all]); }
    querySelectorAll(sel: string): El[] {
        const parts = sel.split(',').map((s) => s.trim().split(/\s+/).pop() as string);
        const hit = (e: El) => parts.some((p) => (p.startsWith('[') ? e.hasAttribute(p.slice(1, -1)) : p.startsWith('.') ? e.classList.contains(p.slice(1)) : p.startsWith('#') ? e.id === p.slice(1) : e.nodeName === p.toUpperCase()));
        return this.all.filter(hit);
    }
    querySelector(sel: string) { return this.querySelectorAll(sel)[0] ?? null; }
}
/** The page's <body> markup, up to its script, as nodes (these pages' markup: quoted attributes, no comments in the body). */
function parse(html: string, into: El) {
    const body = html.slice(html.indexOf('>', html.indexOf('<body')) + 1, html.lastIndexOf('<script>'));
    const stack: El[] = [into];
    for (const m of body.matchAll(/<(\/?)([a-zA-Z0-9]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g)) {
        const top = stack[stack.length - 1] as El;
        if (m[5] !== undefined) { if (m[5].trim()) top.childNodes.push(Object.assign(new Tx(m[5]), { parentNode: top })); continue; }
        if (m[1]) { stack.pop(); continue; }
        const e = new El(m[2] as string);
        for (const a of (m[3] ?? '').matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) e.attrs.set(a[1] as string, a[2] ?? '');
        e.parentNode = top;
        top.childNodes.push(e);
        if (!m[4]) stack.push(e);
    }
}
function load(page: 'panel' | 'pad') {
    const html = readFileSync(`native/launcher/ui/${page}.html`, 'utf8').replace(/\r\n/g, '\n');
    const root = new El('body');
    parse(html, root);
    const said: { kind: string; id?: string }[] = [];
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
    runInNewContext(html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>')), { window, document, setTimeout: () => 0, JSON, Array, Date });
    const byId = (id: string) => document.getElementById(id) as El;
    return { root, byId, said, render: window.render as (m: unknown) => void };
}
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
/** What changed on the page itself: the changes to nodes in the page's tree (a fresh row built off the page, to compare
 * with the drawn one, is not the page until it is put in). */
const onPage = (root: El) => log.filter((m) => { let n: Nd | null = m.node; while (n && n !== root) n = n.parentNode; return n === root; });
const rowsOf = (box: El) => box.children.map((r) => r.getAttribute('data-id') ?? r.className);

// ---------------------------------------------------------------- the tray panel
const PANEL = {
    head: { title: 'Genie', line: 'This computer’s host · running · 0 agents', state: 'running' },
    items: [
        { kind: 'item', id: 'openGenie', label: 'Open Genie', icon: 'i-window', enabled: true, strong: true },
        { kind: 'item', id: 'openBrowser', label: 'Open Genie Browser', icon: 'i-globe', enabled: true },
        { kind: 'sep' },
        { kind: 'label', label: 'Hosts' },
        { kind: 'host', id: 'host:local', label: 'This computer', dot: 'ok', right: '0 agents', enabled: true },
        { kind: 'sep' },
        { kind: 'item', id: 'stopHost', label: 'Stop this computer’s host', icon: 'i-host', enabled: true },
        { kind: 'toggle', id: 'logon', label: 'Start when I sign in', on: false, enabled: true },
        { kind: 'sep' },
        { kind: 'item', id: 'closeUi', label: 'Close Genie', icon: null, enabled: true, right: 'agents keep running' },
    ],
};
type Item = { [k: string]: unknown; kind: string; id?: string };
const withItems = (f: (items: Item[]) => Item[]) => ({ ...copy(PANEL), items: f(copy(PANEL.items) as unknown as Item[]) });

describe('the tray panel updates in place (#788)', () => {
    it('draws the model: its rows in order, and its head', () => {
        const p = load('panel');
        p.render(PANEL);
        expect(rowsOf(p.byId('items'))).toEqual(['openGenie', 'openBrowser', 'm-sep', 'm-label', 'host:local', 'm-sep', 'stopHost', 'logon', 'm-sep', 'closeUi']);
        expect(p.byId('items').textContent).toContain('0 agents');
        expect(p.byId('head-line').textContent).toBe('This computer’s host · running · 0 agents');
    });
    it('the same model again changes nothing at all', () => {
        const p = load('panel');
        p.render(PANEL);
        log = [];
        p.render(copy(PANEL));
        expect(onPage(p.root)).toEqual([]);
    });
    it('a row whose words changed is changed in place: the same nodes, its text alone, the container never emptied', () => {
        const p = load('panel');
        p.render(PANEL);
        const box = p.byId('items');
        const before = [...box.children];
        log = [];
        p.render(withItems((items) => items.map((i) => (i.id === 'host:local' ? { ...i, right: '3 agents' } : i))));
        expect(box.children).toEqual(before);
        before.forEach((r, i) => expect(box.children[i]).toBe(r));
        expect(log.filter((m) => m.node === box)).toEqual([]);
        expect(onPage(p.root).map((m) => m.op)).toEqual(['text']);
        expect(box.textContent).toContain('3 agents');
        expect(box.textContent).not.toContain('0 agents');
    });
    it('the head\'s line changed: only its text', () => {
        const p = load('panel');
        p.render(PANEL);
        log = [];
        p.render({ ...copy(PANEL), head: { ...PANEL.head, line: 'This computer’s host · running · 2 agents' } });
        expect(onPage(p.root).map((m) => [m.op, m.node])).toEqual([['clear', p.byId('head-line')]]);
        expect(p.byId('head-line').textContent).toBe('This computer’s host · running · 2 agents');
    });
    it('a row added in the middle is added alone, the others the same nodes, in the model\'s order', () => {
        const p = load('panel');
        p.render(PANEL);
        const box = p.byId('items');
        const before = new Map(box.children.map((r) => [r.getAttribute('data-id') ?? '', r]));
        log = [];
        p.render(withItems((items) => { items.splice(5, 0, { kind: 'host', id: 'host:build-box', label: 'build-box', dot: 'off', right: 'paired', enabled: true }); return items; }));
        expect(rowsOf(box)).toEqual(['openGenie', 'openBrowser', 'm-sep', 'm-label', 'host:local', 'host:build-box', 'm-sep', 'stopHost', 'logon', 'm-sep', 'closeUi']);
        for (const id of ['openGenie', 'openBrowser', 'host:local', 'stopHost', 'logon', 'closeUi']) expect(box.children.find((r) => r.getAttribute('data-id') === id)).toBe(before.get(id));
        expect(log.filter((m) => m.node === box).map((m) => m.op)).toEqual(['insert']);
    });
    it('a row taken away is removed alone; the rest stay the same nodes', () => {
        const p = load('panel');
        p.render(PANEL);
        const box = p.byId('items');
        const stop = box.children.find((r) => r.getAttribute('data-id') === 'stopHost');
        const logon = box.children.find((r) => r.getAttribute('data-id') === 'logon');
        log = [];
        p.render(withItems((items) => items.filter((i) => i.id !== 'openBrowser')));
        expect(rowsOf(box)).toEqual(['openGenie', 'm-sep', 'm-label', 'host:local', 'm-sep', 'stopHost', 'logon', 'm-sep', 'closeUi']);
        expect(box.children.find((r) => r.getAttribute('data-id') === 'stopHost')).toBe(stop);
        expect(box.children.find((r) => r.getAttribute('data-id') === 'logon')).toBe(logon);
        expect(log.filter((m) => m.node === box).map((m) => m.op)).toEqual(['remove']);
    });
    it('a toggle turned over shows its tick; a row disabled no longer answers a click, and answers again once enabled', () => {
        const p = load('panel');
        p.render(PANEL);
        const box = p.byId('items');
        const logon = box.children.find((r) => r.getAttribute('data-id') === 'logon') as El;
        p.render(withItems((items) => items.map((i) => (i.id === 'logon' ? { ...i, on: true } : i.id === 'closeUi' ? { ...i, enabled: false } : i))));
        expect(box.children.find((r) => r.getAttribute('data-id') === 'logon')).toBe(logon);
        expect(logon.getAttribute('aria-checked')).toBe('true');
        expect((logon.children[0] as El).children).toHaveLength(1);
        const close = box.children.find((r) => r.getAttribute('data-id') === 'closeUi') as El;
        expect(close.classList.contains('off')).toBe(true);
        close.click();
        expect(p.said.filter((m) => m.kind === 'pick')).toEqual([]);
        p.render(PANEL);
        close.click();
        expect(p.said.filter((m) => m.kind === 'pick')).toEqual([{ kind: 'pick', id: 'closeUi' }]);
        expect(logon.getAttribute('aria-checked')).toBe('false');
        expect((logon.children[0] as El).children).toHaveLength(0);
    });
});

// ---------------------------------------------------------------- the launch pad
const PAD = {
    sub: 'Everything is running.',
    host: { title: 'This computer’s host', pill: 'Running', ok: true, detail: 'No agents working · up less than a minute', button: { id: 'stopHost', label: 'Stop' } },
    genie: { id: 'openGenie', enabled: true },
    browser: { id: 'openBrowser', enabled: true },
    updates: { id: 'updates', count: 0, label: 'Updates' },
    settings: { id: 'openSettings' },
};
describe('the launch pad updates in place (#788)', () => {
    it('draws the model', () => {
        const p = load('pad');
        p.render(PAD);
        expect(p.byId('host-detail').textContent).toBe('No agents working · up less than a minute');
        expect(p.byId('host-btn').textContent).toBe('Stop');
        expect(p.byId('browser-btn').textContent).toBe('Open');
        expect(p.byId('updates-count').hidden).toBe(true);
    });
    it('the same model again changes nothing at all', () => {
        const p = load('pad');
        p.render(PAD);
        log = [];
        p.render(copy(PAD));
        expect(onPage(p.root)).toEqual([]);
    });
    it('a changed detail changes that text alone', () => {
        const p = load('pad');
        p.render(PAD);
        log = [];
        p.render({ ...copy(PAD), host: { ...PAD.host, detail: '3 agents working · up 2 min' } });
        expect(log.map((m) => [m.op, m.node])).toEqual([['clear', p.byId('host-detail')]]);
        expect(p.byId('host-detail').textContent).toBe('3 agents working · up 2 min');
    });
    it('a stopped host and an update waiting, and back again: no change made twice', () => {
        const p = load('pad');
        p.render(PAD);
        p.render({ ...copy(PAD), sub: 'Your host is stopped.', host: { title: 'This computer’s host', pill: 'Stopped', ok: false, detail: 'Your agents wait until it starts', button: { id: 'startHost', label: 'Start' } }, updates: { id: 'updates', count: 1, label: 'Update ready' } });
        expect(p.byId('host-btn').getAttribute('data-id')).toBe('startHost');
        expect(p.byId('host-pill').className).toBe('pill off');
        expect(p.byId('updates-count').hidden).toBe(false);
        expect(p.byId('updates-count').textContent).toBe('1');
        p.byId('host-btn').click();
        expect(p.said.filter((m) => m.kind === 'pick')).toEqual([{ kind: 'pick', id: 'startHost' }]);
        log = [];
        p.render(copy(PAD));
        const each = log.map((m) => `${m.op} ${(m.node as El).id || m.node.nodeName} ${m.detail ?? ''}`);
        expect(new Set(each).size).toBe(each.length);
        expect(p.byId('host-btn').getAttribute('data-id')).toBe('stopHost');
    });
});
