import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPrivateFile } from '../src/main/private-credentials.js';
import { PRIVATE_FILE, savesSettled, writeJsonAtomic, writeTextPrivate } from '../src/main/store.js';

/**
 * THE HOST'S STOP WAITS FOR WHAT IS STILL BEING SAVED (Tynn #1397): a paired phone's last connection, a renewed sign-in, a kept
 * approval. The host ends itself at the end of its stop, and a write on its way then would be lost.
 */
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-stop-saves-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

describe('what is still being saved', () => {
    it('is waited for, also what another write brought after the wait began', async () => {
        const first = join(dir, 'first.json'), second = join(dir, 'second.json');
        let go = (): void => {};
        const held = new Promise<void>((r) => { go = r; });
        const writing = writeTextPrivate(first, 'one', { create: async (path) => { await held; await createPrivateFile(path); } })
            .then(() => { void writeJsonAtomic(second, { two: 2 }, PRIVATE_FILE); });
        let settled = false;
        const all = savesSettled(60_000).then((left) => { settled = true; return left; });
        await new Promise((r) => { setTimeout(r, 50); });
        expect(settled).toBe(false);
        go();
        expect(await all).toBe(0);
        await writing;
        expect(readFileSync(first, 'utf8')).toBe('one');
        expect(JSON.parse(readFileSync(second, 'utf8'))).toEqual({ two: 2 });
    }, 60_000);

    it('one that fails is over too', async () => {
        const failing = writeTextPrivate(join(dir, 'a.json'), 'a', { create: async () => { throw new Error('no room'); } });
        const refused = expect(failing).rejects.toThrow('no room');
        expect(await savesSettled(60_000)).toBe(0);
        await refused;
    }, 60_000);

    it('is not waited for without end: how many are left is answered', async () => {
        let go = (): void => {};
        const held = new Promise<void>((r) => { go = r; });
        const writing = writeTextPrivate(join(dir, 'a.json'), 'a', { create: async (path) => { await held; await createPrivateFile(path); } });
        expect(await savesSettled(20)).toBe(1);
        go(); await writing;
        expect(await savesSettled(60_000)).toBe(0);
    }, 60_000);
});

it('the host waits for it after everything that saves has stopped, and before the next host may start', () => {
    const source = readFileSync('src/main/genie-host.ts', 'utf8');
    const stop = source.slice(source.indexOf('async function shutdown(why: string)'), source.indexOf('safeMode.writeCleanExit(why);'));
    const order = ['await stopHostedSaid();', 'await takeOverFilesGone();', "stopping.step('saves');", 'await savesSettled(SAVES_ON_STOP_MS)', 'server.close();'].map((text) => stop.indexOf(text));
    expect(order.every((at) => at > 0), String(order)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
});

it('it waits for less long than the launcher takes a step that stands still for a stall', () => {
    const ms = Number(/const SAVES_ON_STOP_MS = ([0-9_]+);/.exec(readFileSync('src/main/genie-host.ts', 'utf8'))?.[1]?.replaceAll('_', ''));
    const stall = Number(/StopBounds \{ stall: Duration::from_secs\((\d+)\)/.exec(readFileSync('native/launcher/src/host.rs', 'utf8'))?.[1]) * 1000;
    expect(ms).toBeGreaterThan(20_000);
    expect(ms).toBeLessThan(stall);
});
