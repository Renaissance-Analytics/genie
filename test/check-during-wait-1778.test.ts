import { describe, expect, it } from 'vitest';
import { UpdateHost, type UpdaterPort, type UpdateState } from '../src/main/updater.js';

type FoundUpdate = Awaited<ReturnType<UpdaterPort['check']>>;

/** The host's own check falls into a wait (Tynn #1778): the screen with both ways out stays, and what the check found is kept for after it. */
function rig(found: FoundUpdate | null) {
    let answer: (() => void) | null = null, goOn: (() => void) | null = null, checks = 0;
    const port: UpdaterPort = {
        configure: () => undefined,
        check: () => { checks += 1; return new Promise((done) => { answer = () => { done(found); }; }); },
        download: async () => undefined,
        quitAndInstall: () => undefined,
    };
    const host = new UpdateHost({
        port, ownPid: 1, installDir: '/app', caseInsensitive: false, processes: async () => [], kill: () => true,
        agents: {
            live: () => [], stopAll: async () => undefined,
            waitForSafe: (_reason, progress) => { progress({ waiting: [], moving: ['Harbor'], movesCancel: true, deadline: 0 }); return new Promise((done) => { goOn = () => { done({ interrupted: [], forced: false, timedOut: false }); }; }); },
        },
    });
    const seen: UpdateState[] = [];
    host.onChange((state) => { seen.push(state); });
    return { host, seen, checks: () => checks, answer: async () => { answer!(); await new Promise((r) => { setTimeout(r, 0); }); }, goOn: () => goOn!() };
}
const waits = { phase: 'installing', installing: { step: 'waiting', reason: 'quit', moving: ['Harbor'], movesCancel: true } };

describe('a check for updates while a quit waits for a workspace move (Tynn #1778)', () => {
    it.each([['nothing', null, 'none'], ['an update', { version: '9.9.9' } as FoundUpdate, 'available']] as const)('one that began before the quit and finds %s leaves the screen; after the wait its answer stands', async (_what, found, after) => {
        const r = rig(found);
        void r.host.check(false);
        void r.host.prepareQuit();
        expect(r.host.state()).toMatchObject(waits);
        const from = r.seen.length;
        await r.answer();
        expect(r.host.state()).toMatchObject(waits);
        expect(r.seen.slice(from).every((s) => s.phase === 'installing')).toBe(true);
        r.host.cancelDrain();
        expect(r.host.state().phase).toBe(after);
    });

    it('one asked for during the wait asks nobody and leaves the screen', async () => {
        const r = rig(null);
        void r.host.prepareQuit();
        expect(await r.host.check()).toMatchObject(waits);
        expect(r.checks()).toBe(0);
        expect(r.host.state()).toMatchObject(waits);
    });
});
