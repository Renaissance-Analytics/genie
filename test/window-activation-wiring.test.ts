import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * NO WINDOW TAKES FOCUS EXCEPT FROM A GESTURE (genie#1235) — the Electron half, read from source. The rule itself is
 * core/window-activation.ts (window-activation.test.ts); this holds that main calls it, and nothing else, to put a window
 * in front: every raw focus()/show()/restore() in src/main is a way round the rule. Line comments stripped (CRLF-safe).
 */

const strip = (text: string): string => text.split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, '')).join('\n');
const code = (path: string): string => strip(readFileSync(new URL(path, import.meta.url), 'utf8'));
const mainDir = new URL('../src/main/', import.meta.url);
const sources = readdirSync(mainDir).filter((f) => f.endsWith('.ts')).map((f) => ({ file: f, text: strip(readFileSync(new URL(f, mainDir), 'utf8')) }));
const main = code('../src/main/main.ts');

describe('no raw activation anywhere in src/main', () => {
    it('no window.focus() / restore() / moveTop() / app.focus() — only bringUp may (core/window-activation.ts)', () => {
        // The process book's restore() is not a window's; it is the only other `.restore()` in src/main — called
        // `processBook`, in genie-host (the host split, P3.3c).
        const found = sources.flatMap(({ file, text }) => (text.match(/\b[\w!.]+\.(focus|restore|moveTop)\(\)|\bapp\.focus\(/g) ?? []).filter((m) => m !== 'processBook.restore()').map((m) => `${file}: ${m}`));
        expect(found).toEqual([]);
    });

    it('no window.show(): only the two that put a notice on the desktop, each by its name, and doctor mode’s window, the launch the person asked for', () => {
        const found = sources.flatMap(({ file, text }) => (text.match(/\b[\w!?.]+\.show\(\)/g) ?? []).map((m) => `${file}: ${m}`));
        expect(found.toSorted()).toEqual(['desktop-notices.ts: notice.show()', 'desktop-notices.ts: notice?.show()', 'doctor.ts: win.show()', 'waits-notices.ts: n.show()']);
        // And those two know no window that they could show.
        for (const file of ['desktop-notices.ts', 'waits-notices.ts']) expect(code(`../src/main/${file}`)).not.toMatch(/BrowserWindow|from 'electron'/);
    });

    it('the question window still opens inactive, and is the only always-on-top window', () => {
        const q = code('../src/main/question-window-electron.ts');
        expect(q).toMatch(/onceShowable\(win, process\.platform, \(\) => win\.showInactive\(\)\)/);
        expect(sources.filter(({ text }) => /setAlwaysOnTop\(/.test(text)).map(({ file }) => file)).toEqual(['question-window-electron.ts']);
    });
});

describe('a NEW window is shown when Wayland lets it be (genie#1370)', () => {
    it('no window in src/main waits on ready-to-show alone — each goes through onceShowable', () => {
        // On native Wayland a hidden window never paints, so ready-to-show never comes for a page that renders after
        // load (Genie's: React into an empty root). A bare once('ready-to-show') is a window that never appears there.
        const bare = sources.flatMap(({ file, text }) => (text.match(/\.once\('ready-to-show'/g) ?? []).map(() => file));
        expect(bare).toEqual([]);
        const through = sources.flatMap(({ file, text }) => (text.match(/onceShowable\(\w+, process\.platform, /g) ?? []).map(() => file)).sort();
        // main.ts: the take-over, route, files and flow windows, and the host directory (Tynn #1058 L4).
        expect(through).toEqual(['doctor.ts', 'genie-browser-electron.ts', 'main.ts', 'main.ts', 'main.ts', 'main.ts', 'main.ts', 'question-window-electron.ts']);
    });
});

describe('the paths an agent or a job can reach are BACKGROUND', () => {
    it('openFileForUser never reveals the main window (the owner’s report: an agent took the keyboard) — nor moves its view (genie#1265)', () => {
        const openFile = /openFile: async \(\{ workspaceId, path, line \}\) => \{([^\n]*)\}/.exec(main)?.[1] ?? '';
        expect(openFile).toMatch(/showToPerson\(\{ activation: 'background', workspaceId, file: path, line, reason: 'openFileForUser' \}\)/);
        expect(openFile).not.toMatch(/genie:navigate/);
        expect(openFile).not.toMatch(/revealMainWindow/);
        expect(openFile).toMatch(/attractMainWindow\('openFileForUser'\)/);
    });

    it('an agent’s `sites open` opens the Genie browser in the background, in genie-host; the Hosting row’s Open is the person’s', () => {
        expect(main).toMatch(/openInBrowserFor\('user-gesture'\)/);
        // The agents' `sites open` is genie-host's, in the background (Tynn #1046 D2); here the site's workspace only pulses
        // (genie#1265), and no window hands an agent an opener.
        expect(main).not.toMatch(/agentOpensSite|openInBrowserFor\('background'\)/);
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toMatch(/browserService\.call\('open', \[url, 'background'\], 'genie-host'\)/);
        expect(main).toMatch(/featureWindow\(localDoor, \{[\s\S]*?openInBrowser: openInBrowserFor\('user-gesture'\),/);
    });

    it('a page in a site panel opening a window (window.open, a script, an agent driving the page) is background', () => {
        const panels = code('../src/main/site-webview-guard.ts');
        expect(panels).toMatch(/setWindowOpenHandler\(\(\{ url \}\) => \{\s*ports\.openInWindow\(url, 'background'\);/);
        // Read raw: the line holds `https://`, which the comment strip would cut.
        const raw = readFileSync(new URL('../src/main/site-panels-electron.ts', import.meta.url), 'utf8');
        expect(raw).toMatch(/'site-panel:open-window'[^\n]*options\.openInWindow\(`https:\/\/\$\{key\(host\)\}\/`, 'user-gesture'\)/);
    });

    it('the Genie browser window shows and re-raises through the rule, with the caller’s activation', () => {
        const browser = code('../src/main/genie-browser-electron.ts');
        expect(browser).toMatch(/onceShowable\(window, process\.platform, \(\) => showWhenReady\(window, \{ activation, /);
        expect(browser).toMatch(/bringUp\(window, \{ activation: how, /);
        // The caller says which: `open(address, activation, remote)` has no default to fall back on.
        expect(browser).toMatch(/open\(address: string \| undefined, activation: Activation, remote\?: RemoteBrowsing, anchor\?: Rect, newWindow\?: boolean\)/);
    });
});

describe('every main-process activation names its gesture', () => {
    it('revealMainWindow takes a reason and is the user-gesture path; it is never handed over bare', () => {
        // With no window (tray-only, P1b) the person's gesture builds one; otherwise it is shown as the user-gesture it is.
        // No host linked yet (Tynn #1058 L4): the host directory is the client's window, raised as the same user gesture.
        expect(main).toMatch(/function revealMainWindow\(reason: string\): void \{\s*if \(hostDirectoryWindow && !hostDirectoryWindow\.isDestroyed\(\)\) \{ bringUp\(hostDirectoryWindow, \{ activation: 'user-gesture', reason, ledger: activationLedger, label: 'host-directory' \}\); return; \}\s*if \(!window \|\| window\.isDestroyed\(\)\) \{ mountMainWindow\(true, reason\); return; \}\s*bringUp\(window, \{ activation: 'user-gesture', reason/);
        expect(main.match(/[(,:]\s*revealMainWindow\s*[,)]/g) ?? []).toEqual([]);
    });

    it('take-over, files, flow editor, main and remote windows are shown through showWhenReady, with the opener’s activation', () => {
        // Five `win` windows: genie#1204 added the flow editor's own, Tynn #1058 L4 the host directory (a user gesture: it is the window the person opened).
        expect(main.match(/onceShowable\(win, process\.platform, \(\) => showWhenReady\(win, (request|\{ activation)/g) ?? []).toHaveLength(5);
        expect(main).toMatch(/onceShowable\(win, process\.platform, \(\) => showWhenReady\(win, \{ activation: 'user-gesture', reason: 'host directory'/);
        expect(main).toMatch(/function openFlowEditorWindow\(route: string, activation: Activation\): void/);
        // Settled when the window closes: genie-host ends what it started then (Tynn #896).
        expect(main).toMatch(/function openTakeOverWindow\(route: string, activation: Activation\): Promise<'closed' \| 'raised'>/);
        expect(main).toMatch(/function openFilesWindow\(route: string, activation: Activation\): void/);
    });

    it('THE DIAGNOSTIC: every window that takes focus is logged with the request that came before it', () => {
        expect(main).toMatch(/app\.on\('browser-window-focus', \(_event, focused\) => \{[^}]*activationLedger\.explain\(windowLabelOf\(focused\.webContents\.getURL\(\)\), Date\.now\(\)\)/);
    });
});
