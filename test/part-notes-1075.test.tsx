// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { whatsNewOfParts, whatsNewSection, type WhatsNew } from '../src/core/whats-new.js';
import { InstalledParts } from '../src/main/installed-parts.js';
import type { LauncherAnswer } from '../src/main/launcher-control.js';
import { PART_NOTES, RELEASE_NOTES } from '../src/main/release-notes.js';
import { WhatsNewWindow } from '../src/renderer/components/WhatsNewWindow.js';
import { PART_NOTES as WINDOW_NOTES } from '../src/renderer/part-notes.js';

/**
 * WHAT'S NEW, PART BY PART (Tynn #1075). Under the launcher Genie is a host, a client and a Browser, each with a build and release notes
 * of its own (docs/releases/<part>-v<build>.md). What's New shows each part with its build and its notes; a part without notes says so, and
 * never shows another build's.
 */
const NEW = '2026.12.29-1', OLD = '2026.12.18-1';
const text = (words: string) => `# Genie\n\n## What's new\n- ${words}\n\n## Known limitations\n- not for here\n`;
const BOOK: Record<string, string> = {
    [`host-v${NEW}`]: text('The host keeps its agents.'), [`host-v${OLD}`]: text('An older host.'),
    [`client-v${NEW}`]: text('The window is calmer.'), [`client-v${OLD}`]: text('An older window.'),
    [`browser-v${OLD}`]: text('The Browser opens from the tray.'),
};

describe('which words: whatsNewOfParts', () => {
    it('each part with its own build and its own notes, the host first', () => {
        const shown = whatsNewOfParts({ host: NEW, client: NEW, browser: OLD }, '', BOOK);
        expect(shown).toMatchObject({ version: NEW, parts: [
            { part: 'host', build: NEW, notes: '- The host keeps its agents.' },
            { part: 'client', build: NEW, notes: '- The window is calmer.' },
            { part: 'browser', build: OLD, notes: '- The Browser opens from the tray.' },
        ] });
        // A window from before this draws one text: every part is in it.
        for (const words of ['The host keeps', 'The window is calmer', 'opens from the tray', `Genie host ${NEW}`]) expect(shown!.notes).toContain(words);
        expect(shown!.notes).not.toContain('not for here');
    });
    it('a build without notes has none: never those of another build', () => {
        const shown = whatsNewOfParts({ host: '2026.12.29-1.1', client: NEW }, '', BOOK, true)!;
        expect(shown.parts).toEqual([{ part: 'host', build: '2026.12.29-1.1', notes: null }, { part: 'client', build: NEW, notes: '- The window is calmer.' }]);
        expect(shown.notes).not.toContain('An older host');
    });
    it('once per update, whichever part it was: the newest build is the one that is seen', () => {
        expect(whatsNewOfParts({ host: OLD, client: NEW }, OLD, BOOK)?.version, 'only the client was updated').toBe(NEW);
        expect(whatsNewOfParts({ host: OLD, client: NEW }, NEW, BOOK)).toBeNull();
        expect(whatsNewOfParts({ host: OLD, client: NEW }, NEW, BOOK, true), 'asked for').toMatchObject({ asked: true, version: NEW });
        expect(whatsNewOfParts({}, '', BOOK, true)).toBeNull();
    });
});

describe('which builds: what the launcher says is installed', () => {
    const answer = (tracks: unknown): (() => Promise<LauncherAnswer>) => async () => ({ ok: true, value: { tracks } });
    it('the running host, and the launcher\'s client and Browser', async () => {
        const asked: unknown[] = [];
        let told = 0;
        const parts = new InstalledParts(NEW, async (method, args) => { asked.push([method, args]); return { ok: true, value: { tracks: [
            { track: 'host', current: OLD }, { track: 'client', current: NEW }, { track: 'browser', current: OLD }, { track: 'launcher', current: NEW }] } }; }, () => { told += 1; });
        expect(parts.now()).toEqual({ builds: { host: NEW }, read: false });
        await parts.read();
        expect(parts.now()).toEqual({ builds: { host: NEW, client: NEW, browser: OLD }, read: true });
        // Its tracks only: with the tools it would ask this host while this host waits.
        expect(asked).toEqual([['launcher.updates', [{ tools: false }]]]);
        expect(told).toBe(1);
    });
    it('a launcher that does not answer, or says something else: the host alone, and no error', async () => {
        for (const call of [async () => ({ ok: false, reason: 'gone' }) as LauncherAnswer, async () => { throw new Error('cut'); }, answer('x'), answer([{ track: 'client', current: '../../x' }, { track: 'browser' }])]) {
            const parts = new InstalledParts(NEW, call, () => {});
            await parts.read();
            expect(parts.now()).toEqual({ builds: { host: NEW }, read: true });
        }
    });
    it('what was read before stays when a later look fails', async () => {
        let ok = true;
        const parts = new InstalledParts(NEW, async () => ok ? { ok: true, value: { tracks: [{ track: 'client', current: OLD }] } } : { ok: false, reason: 'gone' }, () => {});
        await parts.read(); ok = false; await parts.read();
        expect(parts.now().builds).toEqual({ host: NEW, client: OLD });
    });
});

describe('the notes Genie carries', () => {
    const tags = readdirSync('docs/releases').filter((n) => /^(host|client|browser)-v.+[.]md$/.test(n)).map((n) => n.slice(0, -3)).sort();
    it('every part\'s release document, in the host and in the window, each with a What\'s new', () => {
        expect(tags.length).toBeGreaterThanOrEqual(18);
        for (const book of [PART_NOTES, WINDOW_NOTES]) {
            expect(Object.keys(book).sort()).toEqual(tags);
            expect(tags.filter((t) => whatsNewSection(book[t]!) === null)).toEqual([]);
        }
        expect(Object.keys(RELEASE_NOTES).filter((v) => /^(host|client|browser|launcher)/.test(v)), 'CONTROL: the single app\'s book has none of them').toEqual([]);
    });
    it('the host shows them when a launcher started it, and looks again when it is asked', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toContain("whatsNew: (shown: boolean) => { const { builds, read } = installedParts.now(); return shown || read ? whatsNewOfParts(builds, String(settings.get('whats_new_seen_version') ?? ''), PART_NOTES, shown) : null; }");
        expect(host).toContain('whatsNewAsked: () => { void installedParts.read(); }');
        expect(readFileSync('src/main/feature-machine.ts', 'utf8')).toMatch(/case 'whatsNew[.]show':\s+ports[.]whatsNewAsked[?][.][(][)];/);
    });
});

describe('the window', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
    });
    afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
    const draw = async (whatsNew: WhatsNew, clientBuild: string | null = null, load: () => Promise<Readonly<Record<string, string>>> = async () => BOOK) => {
        await act(async () => { root.render(<WhatsNewWindow whatsNew={whatsNew} clientBuild={clientBuild} load={load} onClose={() => {}} />); await new Promise((r) => setTimeout(r, 0)); });
    };
    const part = (name: string) => document.querySelector(`[data-whats-new-part="${name}"]`);

    it('a section for each part: its name, its build, its notes', async () => {
        await draw(whatsNewOfParts({ host: NEW, client: NEW, browser: OLD }, '', BOOK)!);
        expect([...document.querySelectorAll('[data-whats-new-part]')].map((e) => e.getAttribute('data-whats-new-part'))).toEqual(['host', 'client', 'browser']);
        expect(part('host')!.querySelector('h3')!.textContent).toBe(`Genie host ${NEW}`);
        expect(part('browser')!.querySelector('h3')!.textContent).toBe(`Genie browser ${OLD}`);
        expect(part('client')!.textContent).toContain('The window is calmer.');
        expect(part('host')!.textContent).not.toContain('The window is calmer.');
    });
    it('a window newer than its host shows its own build, with the notes it carries itself', async () => {
        const { [`client-v${NEW}`]: _, ...older } = BOOK;
        await draw(whatsNewOfParts({ host: OLD, client: NEW, browser: OLD }, '', older)!, NEW);
        expect(part('client')!.textContent).toContain('The window is calmer.');
    });
    it('the client\'s build is the one of this window, not one installed for its next start', async () => {
        await draw(whatsNewOfParts({ host: NEW, client: NEW }, '', BOOK)!, OLD);
        expect(part('client')!.textContent).toContain('An older window.');
        expect(part('client')!.textContent).not.toContain('calmer');
    });
    it('a launcher that named no client: this window still says its own', async () => {
        await draw(whatsNewOfParts({ host: NEW }, '', BOOK, true)!, NEW);
        expect(part('client')!.textContent).toContain('The window is calmer.');
    });
    it('a part without notes says so, and nothing else', async () => {
        await draw(whatsNewOfParts({ host: '2026.12.29-1.1', client: NEW }, '', BOOK, true)!);
        expect(part('host')!.querySelector('[data-no-notes]')!.textContent).toBe('This build has no notes.');
        expect(part('client')!.querySelector('[data-no-notes]')).toBeNull();
    });
    it('not asked for, an update nobody wrote notes for opens nothing; asked for, it opens', async () => {
        const none = async () => ({});
        await draw(whatsNewOfParts({ host: '2026.12.30-1', client: OLD }, OLD, BOOK)!, null, none);
        expect(document.querySelector('[data-whats-new]')).toBeNull();
        await draw(whatsNewOfParts({ host: '2026.12.30-1', client: OLD }, OLD, BOOK, true)!, null, none);
        expect(document.querySelector('[data-whats-new]')).not.toBeNull();
    });
    it('CONTROL: without a launcher it is one text, as before', async () => {
        await draw({ version: '2.0.0-beta.70', notes: '- One text.' });
        expect(document.querySelector('[data-whats-new="2.0.0-beta.70"]')!.textContent).toContain('One text.');
        expect(document.querySelectorAll('[data-whats-new-part]').length).toBe(0);
    });
});
