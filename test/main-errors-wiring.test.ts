import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * main.ts INSTALLS THE MAIN-PROCESS ERROR POLICY — first, and it reaches the Deck. Source guards, comments stripped by
 * line (CRLF-safe) so prose cannot satisfy them; the policy itself is driven in main-errors.test.ts. Red on origin/main:
 * main.ts installs no `uncaughtException` listener at all, so Electron's blocking main-process error dialog is what a
 * stray throw gets (2026-10-15: an EPIPE from the pty froze Genie behind it).
 */

describe('main.ts wires the error policy', () => {
    const main = () => readFileSync('src/main/main.ts', 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
    const INSTALL = 'installMainErrorPolicy(process, mainErrors);';

    it('the policy is installed exactly once, on `process`, with the book the Deck reads', () => {
        const src = main();
        // Tynn #693 added the Deck's "make the host copy now" (retryHostCopy) to the same import.
        expect(src).toMatch(/^import \{ MainErrorBook, dismissMainError, installMainErrorPolicy, retryHostCopy \} from '\.\.\/core\/main-errors\.js';$/m);
        expect(src.match(/installMainErrorPolicy\(/g) ?? []).toHaveLength(1);
        expect(src).toMatch(/^const mainErrors = new MainErrorBook\(\);\ninstallMainErrorPolicy\(process, mainErrors\);$/m);
        // Nothing else in main.ts listens for these: one listener each, and it is the policy's.
        expect(src).not.toMatch(/process\.(on|once|prependListener)\('(uncaughtException|unhandledRejection)'/);
    });

    it('it is the FIRST statement — only imports come before it — so it precedes the lock, boot() and app.whenReady', () => {
        const src = main();
        const at = src.indexOf('const mainErrors = new MainErrorBook();');
        expect(at).toBeGreaterThan(-1);
        const before = src.slice(0, at).replace(/^import\s[\s\S]*?\sfrom\s'[^']+';$/gm, '');
        expect(before.trim()).toBe('');
        const install = src.indexOf(INSTALL);
        for (const later of ['requestSingleInstanceLock(', 'async function boot(', 'app.whenReady()', "app.on('before-quit'"]) {
            const i = src.indexOf(later);
            expect(i, later).toBeGreaterThan(install);
        }
    });

    // What is DRAWN is proved from this process to the page in window-errors-shown-1361.test.tsx: the lines that stood here were
    // right while nothing was drawn (Tynn #1361). Here is only that main.ts joins the parts that test runs.
    it('main gives the book’s items to the main window’s tunnel, says them again at every change, and the Deck’s Dismiss reaches it', () => {
        const src = main();
        const tunnel = src.slice(src.indexOf('tunnelDoor(localDoor, tunnelLinkOf('), src.indexOf('sayErrors(mainErrors,'));
        expect(tunnel).toMatch(/errors: \(connectionId\) => \{\s*const contents = localDoor\.contentsFor\(connectionId\);\s*return contents && contents\.id === window\?\.webContents\.id \? mainErrors\.deckItems\(\) : \[\];/);
        expect(src.indexOf('sayErrors(mainErrors, () => { requestFeaturePush(); });')).toBeGreaterThan(src.indexOf('requestFeaturePush = pushFeatures;'));
        expect(src).toMatch(/const pushFeatures = \(\) => \{\s*windowTunnel\.refreshWindow\(\);/);
        // The tray's waiting count went with the client's tray (Tynn #1058 L5): the launcher's tray reads the host's Deck.
        expect(src).not.toMatch(/refreshTrayWaiting|trayWaiting/);
        expect(src).not.toMatch(/registry\.setDeckSource\(/);
        const ports = src.slice(src.indexOf('const ownFeatureUi = featureWindow(localDoor, {'), src.indexOf('featureEffectNow = ownFeatureUi;'));
        expect(src).toContain('featureEffectNow = ownFeatureUi;');
        // Tynn #693: the Deck's actions on a recorded error, each reaching the book: Dismiss, the host copy made now, the log.
        expect(ports).toMatch(/^\s*mainErrors: \{$/m);
        expect(ports).toMatch(/^\s*dismiss: \(id\) => dismissMainError\(mainErrors, id, \(update\) => clearFailedUpdate\(update\.at\), \(\) => \{ lostEdits\?\.dismiss\(\); \}, \(\) => \{ unsavedShelf\?\.leftOverTold\(\); \}\),$/m);
        expect(ports).toMatch(/^\s*retryHostCopy: \(id\) => retryHostCopy\(mainErrors, id, \(\) => remakeHostCopy\(\)\),$/m);
    });
});
