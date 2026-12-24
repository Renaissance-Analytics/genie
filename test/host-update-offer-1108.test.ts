import { describe, expect, it } from 'vitest';
import { hostBehind, hostUpdateOffered, hostUpdateWords, runHostUpdate, type HostUpdateStep } from '../src/core/host-update-offer.js';
import type { HostUpdateView } from '../src/core/protocol-version.js';

/**
 * A CLIENT OFFERS TO UPDATE AN OUT-OF-DATE HOST (Tynn #1108; the owner, 2026-11-18: "clients detect and trigger updates on
 * hosts on first connection and anytime"). The wire has had `host.version` and `host.update` since #894 (remote-bridge.ts
 * `checkHost`, `requestHostUpdate`); nothing in a window asked them. This is the window's side: when the host is behind,
 * whether to offer, and the update itself, step by step, with its result.
 */

const view = (over: Partial<HostUpdateView> = {}): HostUpdateView => ({ needed: false, compatible: true, hostSchema: '2026.11.18', hostBuild: null, hostMinSchema: '2026.10.19', windowDays: 30, ...over });

describe('hostBehind: is the host older than this client?', () => {
    it('a host on an older wire schema is behind, whatever the builds say', () => {
        expect(hostBehind({ hostUpdate: view({ needed: true }), hostBuild: null }, null)).toBe(true);
    });

    it('a host on an older release build is behind (semver, the build hash ignored)', () => {
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2.0.0-beta.67+0123abcd4567' }, '2.0.0-beta.68')).toBe(true);
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2.0.0-beta.9' }, '2.0.0-beta.10')).toBe(true);
    });

    it('a host on an older track build is behind (schema, then release, then hotfix)', () => {
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2026.11.18-1' }, '2026.11.18-2')).toBe(true);
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2026.11.18-2' }, '2026.11.18-2.1')).toBe(true);
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2026.11.01-9' }, '2026.11.18-1')).toBe(true);
    });

    it('CONTROL: the same build, a newer host, or a build that cannot be placed is not behind', () => {
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2.0.0-beta.68+ffff' }, '2.0.0-beta.68')).toBe(false);
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2.0.0-beta.69' }, '2.0.0-beta.68')).toBe(false);
        expect(hostBehind({ hostUpdate: view(), hostBuild: 'dev' }, '2.0.0-beta.68')).toBe(false);
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2.0.0-beta.67' }, null)).toBe(false);
        // A track build and a release version are different tracks: neither is placed against the other.
        expect(hostBehind({ hostUpdate: view(), hostBuild: '2026.11.18-1' }, '2.0.0-beta.68')).toBe(false);
        expect(hostBehind({ hostUpdate: null, hostBuild: null }, '2.0.0-beta.68')).toBe(false);
    });
});

describe('hostUpdateOffered: the prompt on connection', () => {
    const behind = { connected: true, host: 'studio', isOwner: true, workspaceId: null, hostUpdate: view({ needed: true }), hostBuild: '2.0.0-beta.67' };

    it('is offered to the host’s owner when the host is behind', () => {
        expect(hostUpdateOffered(behind, '2.0.0-beta.68', [])).toBe(true);
    });

    it('is offered on a link outside the support window too: that link is open for the update and nothing else', () => {
        expect(hostUpdateOffered({ ...behind, connected: false, hostUpdate: view({ needed: true, compatible: false }) }, '2.0.0-beta.68', [])).toBe(true);
    });

    it('is offered with full control of the host and to nobody else: the host refuses `host.update` to them (remote-host.ts)', () => {
        expect(hostUpdateOffered({ ...behind, isOwner: false }, '2.0.0-beta.68', [])).toBe(true);
        for (const who of [{ isOwner: false, workspaceId: 'shop' }, { isOwner: false, viewOnly: true }, { isOwner: false, readonly: true }, { readonly: true }]) expect(hostUpdateOffered({ ...behind, ...who }, '2.0.0-beta.68', [])).toBe(false);
    });

    it('CONTROL: not when the host is current, not on a dropped link, not once dismissed for that host', () => {
        expect(hostUpdateOffered({ ...behind, hostUpdate: view(), hostBuild: '2.0.0-beta.68' }, '2.0.0-beta.68', [])).toBe(false);
        expect(hostUpdateOffered({ ...behind, connected: false }, '2.0.0-beta.68', [])).toBe(false);
        expect(hostUpdateOffered(behind, '2.0.0-beta.68', ['studio'])).toBe(false);
        expect(hostUpdateOffered({ ...behind, host: null }, '2.0.0-beta.68', [])).toBe(false);
    });
});

/** A fake host for the flow: its answer to `host.update`, then what each later read finds. */
function flow(answer: Awaited<ReturnType<Parameters<typeof runHostUpdate>[0]['request']>>, reads: Array<{ connected: boolean; build: string | null }>, giveUpMs = 60_000) {
    const steps: HostUpdateStep[] = [];
    let clock = 0;
    let asked = 0;
    const run = runHostUpdate({
        request: async () => { asked++; return answer; },
        read: async () => reads.shift() ?? { connected: false, build: null },
        sleep: async (ms) => { clock += ms; },
        now: () => clock,
        onStep: (s) => steps.push(s),
        retryMs: 2_000,
        giveUpMs,
    }, '2.0.0-beta.67+aaaa');
    return { run, steps, asked: () => asked };
}

describe('runHostUpdate: the update, step by step', () => {
    it('asks the host once, says it is updating, waits out the restart, and ends on the build it came back on', async () => {
        const f = flow({ ok: true, value: { started: true, reason: 'studio is updating to 2.0.0-beta.68: its agents pause at a safe moment and come back after.' } }, [
            { connected: true, build: '2.0.0-beta.67+aaaa' },
            { connected: false, build: null },
            { connected: false, build: null },
            { connected: true, build: '2.0.0-beta.68+bbbb' },
        ]);
        const end = await f.run;
        expect(f.asked()).toBe(1);
        expect(f.steps.map((s) => s.kind)).toEqual(['asking', 'updating', 'restarting', 'done']);
        expect(f.steps[1]).toMatchObject({ kind: 'updating', reason: expect.stringContaining('2.0.0-beta.68') });
        expect(end).toEqual({ kind: 'done', build: '2.0.0-beta.68+bbbb' });
    });

    it('a refusal (not the owner, an older host without `host.update`) ends the flow in the host’s words', async () => {
        const f = flow({ ok: false, reason: 'only studio’s owner may update it' }, []);
        expect(await f.run).toEqual({ kind: 'refused', reason: 'only studio’s owner may update it' });
        expect(f.steps.map((s) => s.kind)).toEqual(['asking', 'refused']);
    });

    it('a host with nothing to install says so, and nothing waits for a restart', async () => {
        const f = flow({ ok: true, value: { started: false, reason: 'studio is up to date: there is no host update to install.' } }, []);
        expect(await f.run).toEqual({ kind: 'not-started', reason: 'studio is up to date: there is no host update to install.' });
    });

    it('a host that never comes back on a new build is said as lost, after the wait', async () => {
        const f = flow({ ok: true, value: { started: true, reason: 'updating' } }, [], 10_000);
        expect(await f.run).toEqual({ kind: 'lost' });
        expect(f.steps.at(-1)).toEqual({ kind: 'lost' });
    });
});

describe('runHostUpdate: a read that never settles', () => {
    it('is given up on after its own bound, so the flow still reaches "lost" in words (a dial that hangs never stalls it)', async () => {
        const steps: HostUpdateStep[] = [];
        let clock = 0;
        let reads = 0;
        const end = await runHostUpdate({
            request: async () => ({ ok: true, value: { started: true, reason: 'updating' } }),
            // The window's re-dial never answers, and never fails.
            read: () => { reads++; return new Promise<never>(() => {}); },
            sleep: async (ms) => { clock += ms; },
            now: () => clock,
            onStep: (s) => steps.push(s),
            retryMs: 2_000,
            giveUpMs: 10_000,
            readTimeoutMs: 5,
        }, '2.0.0-beta.67');
        expect(end).toEqual({ kind: 'lost' });
        expect(steps.map((s) => s.kind)).toEqual(['asking', 'updating', 'restarting', 'lost']);
        expect(reads).toBeGreaterThanOrEqual(2);
    }, 2_000);
});

describe('hostUpdateWords: each step, said for the host', () => {
    it('says every step in words that name the host', () => {
        expect(hostUpdateWords({ kind: 'asking' }, 'studio')).toBe('Asking studio to update…');
        expect(hostUpdateWords({ kind: 'updating', reason: 'studio is updating to 2.0.0-beta.68.' }, 'studio')).toBe('studio is updating to 2.0.0-beta.68.');
        expect(hostUpdateWords({ kind: 'restarting' }, 'studio')).toBe('studio is restarting on its update. This window reconnects by itself.');
        expect(hostUpdateWords({ kind: 'done', build: '2.0.0-beta.68+bbbb' }, 'studio')).toBe('studio is updated: it runs Genie 2.0.0-beta.68.');
        expect(hostUpdateWords({ kind: 'done', build: null }, 'studio')).toBe('studio is updated.');
        expect(hostUpdateWords({ kind: 'not-started', reason: 'studio is up to date.' }, 'studio')).toBe('studio is up to date.');
        expect(hostUpdateWords({ kind: 'refused', reason: 'only studio’s owner may update it' }, 'studio')).toBe('Not updated: only studio’s owner may update it.');
        expect(hostUpdateWords({ kind: 'lost' }, 'studio')).toBe('studio did not come back on a new build. Check that machine.');
    });
});
