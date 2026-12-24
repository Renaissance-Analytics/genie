// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mobileHtml } from '../src/core/mobile-pwa.js';
import { staticServer } from '../src/main/static-page.js';

/**
 * THE PHONE'S PAGE IS NEVER LEFT BLANK. The page is one script; when a phone changes networks while it loads, the browser
 * drops that script and the page stays empty for good. The page carries a few lines of its own, inside its HTML, that hear
 * the script fail: they load the page once more, and when that fails too they say so, with Try again.
 */

const BUILT = `<!doctype html><html class="dark"><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'" />
<title>Genie</title>
<script type="module" crossorigin src="./assets/index-abc.js"></script>
</head><body><div id="root"></div></body></html>`;

/** The page's own inline script; '' when it carries none. */
const inline = (html: string): string => /<script>([\s\S]*?)<\/script>/i.exec(html)?.[1] ?? '';

/** A phone's browser that came to the page by `type`, its body there or still being read. */
function phone(type: string | undefined, { body = true } = {}) {
    const doc = document.implementation.createHTMLDocument('');
    doc.body.innerHTML = '<div id="root"></div>';
    const entry = doc.createElement('script');
    entry.type = 'module';
    let ready = body;
    const heard = new Map<string, (e: unknown) => void>();
    const page = {
        readyState: 'loading',
        get body() { return ready ? doc.body : null; },
        createElement: (tag: string) => doc.createElement(tag),
        getElementById: (id: string) => (ready ? doc.getElementById(id) : null),
        addEventListener: (name: string, fn: (e: unknown) => void) => { heard.set(name, fn); },
    };
    const reload = vi.fn();
    const timer = vi.fn();
    const blocked = { get: () => { throw new Error('storage is blocked'); } };
    const win = Object.defineProperties({ addEventListener: (name: string, fn: (e: unknown) => void, capture: unknown) => { if (capture) heard.set(name, fn); } }, { localStorage: blocked, sessionStorage: blocked });
    const run = new Function('window', 'document', 'location', 'performance', 'setTimeout', 'setInterval', 'localStorage', 'sessionStorage', inline(mobileHtml(BUILT, 'alphar')));
    run(win, page, { hostname: 'alphar.ts.net', reload }, { getEntriesByType: () => (type === undefined ? [] : [{ type }]) }, timer, timer, undefined, undefined);
    return {
        reload, timer,
        fails: (target: unknown = entry) => heard.get('error')?.({ target }),
        bodyArrives: () => { ready = true; heard.get('DOMContentLoaded')?.({}); },
        said: () => doc.querySelector<HTMLElement>('[data-mobile-start="failed"]'),
    };
}

describe('the phone’s page when the app’s script does not arrive', () => {
    it('loads itself once more, and says nothing yet', () => {
        const p = phone('navigate');
        p.fails();
        expect(p.reload).toHaveBeenCalledTimes(1);
        expect(p.said()).toBeNull();
    });

    it.each(['reload', 'back_forward', undefined])('never a second time by itself (it came by %s; storage is blocked): it says why, and Try again loads it', (type) => {
        const p = phone(type);
        p.fails();
        expect(p.reload).not.toHaveBeenCalled();
        const said = p.said()!;
        expect(said.getAttribute('role')).toBe('alert');
        expect(said.textContent).toContain('A part of this page did not arrive from alphar.ts.net.');
        const again = said.querySelector('button')!;
        expect(again.textContent).toBe('Try again');
        again.click();
        expect(p.reload).toHaveBeenCalledTimes(1);
    });

    it('says it once the body is there, when the script failed before it', () => {
        const p = phone('reload', { body: false });
        p.fails();
        expect(p.said()).toBeNull();
        p.bodyArrives();
        expect(p.said()).not.toBeNull();
    });

    it('CONTROL: a slow load is left alone, and so is an error of the app itself or a picture that did not come', () => {
        const p = phone('navigate');
        expect(p.timer).not.toHaveBeenCalled();
        p.fails({});
        p.fails(document.createElement('img'));
        expect(p.reload).not.toHaveBeenCalled();
        expect(p.said()).toBeNull();
        // It does hear its script.
        p.fails();
        expect(p.reload).toHaveBeenCalledTimes(1);
    });
});

describe('the page that carries it', () => {
    it('has it before the app’s script however the page writes its tags', () => {
        const html = mobileHtml(BUILT.replace('<script ', '<SCRIPT ').replace('</script>', '</SCRIPT>'), 'alphar');
        expect(html.indexOf('<script>')).toBeGreaterThan(-1);
        expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('<SCRIPT '));
    });

    it('has it before the app’s script, and its policy lets exactly it run', () => {
        const html = mobileHtml(BUILT, 'alphar');
        const own = inline(html);
        expect(own).not.toBe('');
        expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('type="module"'));
        const policy = /content="(default-src[^"]*)"/.exec(html)![1]!;
        expect(policy).toContain(`script-src 'self' 'sha256-${createHash('sha256').update(own).digest('base64')}';`);
        expect(/script-src[^;]*/.exec(policy)![0]).not.toContain('unsafe');
    });
});

describe('a file of the page that cannot be read', () => {
    let dir = '';
    afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

    it('is still a 404, and the host’s log says which file and why', async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie2-page-start-'));
        // A folder where the file should be: it is there and cannot be read.
        await mkdir(join(dir, 'assets', 'index-abc.js'), { recursive: true });
        const lines: string[] = [];
        const serve = staticServer(dir, { log: (line) => lines.push(line) });
        expect(await serve('/assets/index-abc.js')).toBeNull();
        expect(lines).toEqual([expect.stringMatching(/^phone page: assets\/index-abc\.js could not be read \(E[A-Z]+\)$/)]);
        // A path the port does not serve is no failed read.
        expect(await serve('/favicon.ico')).toBeNull();
        expect(lines).toHaveLength(1);
    });
});
