import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComposerView } from '../src/core/php-composer.js';
import type { ToolStatus } from '../src/core/toolchain.js';
import { probeToolNamed } from '../src/main/toolchain-prober.js';
import type { FeatureAction, FeatureData } from '../src/renderer/features.js';
import { groupTwoContext } from './helpers/features-host-group2.js';
import { groupThreeFixture, type GroupThreeFixture } from './helpers/features-host-group3.js';

/**
 * WHAT GENIE DID BY ITSELF WHILE A LOOK AT THE TOOLS RAN STAYS SHOWN (Tynn #1396). A look takes seconds and reads its lists before
 * its programs. Genie's own pass, a minute after the start, put Composer there in between; the look ended with what it had read
 * before that, and the page said "Composer is not Genie's" with Genie's Composer there, until the next look. The same for a PHP
 * that Genie updated and an older Node it took away.
 */

let f: GroupThreeFixture;
let composer: ComposerView;
let looks: number;
let node: string[];
/** The look has read its lists and waits at its programs. */
let atPrograms: Promise<void>;
let goOn: () => void;
const view = (version: string | null): ComposerView => ({ version, newest: version, others: ['/usr/bin/composer'], aliases: [] });
const list = (versions: string[]) => ({ managed: versions.map((version) => ({ version, dir: `/toolchain/${version}`, usedBy: [] })), system: null, available: [] });

beforeEach(async () => {
    f = await groupThreeFixture();
    composer = view(null); looks = 0; node = ['24.23.0', '24.22.1'];
    f.versions['composer'] = 'Composer version 2.0.0'; f.versions['php'] = '8.4.28';
    const probe = f.toolchain.probe;
    let reached = (): void => {};
    atPrograms = new Promise((r) => { reached = r; });
    const wait = new Promise<void>((r) => { goOn = r; });
    Object.assign(f.toolchain, {
        composer: { view: async () => { looks += 1; return composer; }, removeAlias: async () => ({ kind: 'refused', reason: 'no' }) },
        php: { list: async () => list([f.versions['php']!]) },
        node: { list: async () => list(node) },
        probeTool: async (name: string) => (await probeToolNamed(name, f.run, async () => null, 'linux'))!,
        // What the programs say is taken before the wait too: the look as a whole is older than what comes in it.
        probe: async () => { const seen = await probe(); reached(); await wait; return seen; },
    });
});
afterEach(async () => { goOn(); await f?.close(); });

async function act(action: FeatureAction): Promise<FeatureData> {
    const result = await f.outcome('features.act', [action]);
    if (!result.ok) throw new Error(result.reason);
    return result.value as FeatureData;
}
async function read(): Promise<FeatureData> {
    const result = await f.outcome('features.snapshot');
    if (!result.ok) throw new Error(result.reason);
    return result.value as FeatureData;
}
const row = (data: FeatureData, tool: string): ToolStatus | undefined => data.toolchain?.tools.find((t) => t.tool === tool);
/** A look with `meanwhile` in its middle: its answer, and what a window reads after it. */
async function lookWith(meanwhile: () => Promise<void> | void): Promise<FeatureData[]> {
    const looking = act({ kind: 'toolchain.check', force: true });
    await atPrograms;
    await meanwhile();
    goOn();
    const answer = await looking;
    await f.settle();
    return [answer, await read()];
}

describe('what came while a look ran', () => {
    it('Composer: the page says it is Genie\'s, and its row has its version', async () => {
        const seen = await lookWith(async () => { composer = view('2.11.4'); f.versions['composer'] = 'Composer version 2.11.4'; await f.service.refreshComposer(); });
        for (const data of seen) {
            expect(data.toolchain!.composer).toMatchObject({ version: '2.11.4' });
            expect(row(data, 'composer')).toMatchObject({ installed: '2.11.4' });
        }
    });

    it('PHP: the newer one is in its list and in its row', async () => {
        const seen = await lookWith(() => { f.versions['php'] = '8.4.29'; f.service.setToolchainPhp(list(['8.4.29'])); });
        for (const data of seen) {
            expect(data.toolchain!.php!.managed.map((m) => m.version)).toEqual(['8.4.29']);
            expect(row(data, 'php')).toMatchObject({ installed: '8.4.29' });
        }
    });

    it('Node: the one taken away is in no list', async () => {
        const seen = await lookWith(async () => { node = ['24.23.0']; await f.service.refreshToolchain(['node']); });
        for (const data of seen) expect(data.toolchain!.node!.managed.map((m) => m.version)).toEqual(['24.23.0']);
    });

    it('a program found at the start of an agent: its row has it', async () => {
        delete f.versions['codex'];
        const seen = await lookWith(() => { f.versions['codex'] = '0.9.0'; f.service.toolFound('codex'); });
        for (const data of seen) expect(row(data, 'codex')).toMatchObject({ installed: '0.9.0' });
    });

    it('an agent CLI that another window updated (Tynn #984): its row never goes back to the old version', async () => {
        const shown: Array<string | null | undefined> = [];
        const seen = await lookWith(async () => {
            // The update's own look at the tools is not the one that waits.
            Object.assign(f.toolchain, {
                probe: async () => Promise.all(['codex', 'git'].map((name) => f.toolchain.probeTool!(name))),
                update: async () => { f.versions['codex'] = '0.2.0'; return { kind: 'repaired', from: '0.1.0', to: '0.2.0' }; },
            });
            const other = await f.api.invoke('features.act', [{ kind: 'toolchain.update', tool: 'codex', version: '0.2.0' }], { ...groupTwoContext, connectionId: 'another-window' }) as FeatureData;
            expect(row(other, 'codex')).toMatchObject({ installed: '0.2.0' });
            const probeTool = f.toolchain.probeTool!;
            Object.assign(f.toolchain, { probeTool: async (name: string) => { shown.push(row(await read(), 'codex')?.installed); return probeTool(name); } });
        });
        for (const data of seen) expect(row(data, 'codex')).toMatchObject({ installed: '0.2.0' });
        // What a window reads while the look's own rows are there and this one is read again.
        expect([...new Set(shown)]).toEqual(['0.2.0']);
    });

    const waitingStill: ToolStatus = { tool: 'codex', installed: null, latest: null, tone: 'unknown', source: null, unanswered: true, checking: true };
    /** This window's own update of Codex, whose row was still being looked for; `after`: what the look after it answers for that row. */
    async function updateWhileLooking(after: () => Promise<ToolStatus>): Promise<{ readonly answer: FeatureData; readonly asked: string[] }> {
        const probeTool = f.toolchain.probeTool!, asked: string[] = [];
        Object.assign(f.toolchain, { probe: async () => [waitingStill] });
        expect(row(await act({ kind: 'toolchain.check', force: true }), 'codex')).toMatchObject({ checking: true });
        Object.assign(f.toolchain, {
            probe: async () => [await after()],
            probeTool: async (name: string) => { asked.push(name); return probeTool(name); },
            update: async () => { f.versions['codex'] = '0.2.0'; return { kind: 'repaired', from: '0.1.0', to: '0.2.0' }; },
        });
        return { answer: await act({ kind: 'toolchain.update', tool: 'codex', version: '0.2.0' }), asked };
    }

    it('an update of an agent CLI (Tynn #984): its own row came while the look after it ran, and does not stay "Still checking"', async () => {
        await updateWhileLooking(async () => { f.service.toolFound('codex'); await f.settle(); return waitingStill; });
        await vi.waitFor(async () => {
            const codex = row(await read(), 'codex');
            expect(codex).toMatchObject({ installed: '0.2.0' });
            expect(codex?.checking).toBeUndefined();
        }, 2_000);
    });

    it('the same when that row says what it said before the update: the look does not leave "Still checking" over it', async () => {
        const now = async () => (await probeToolNamed('codex', f.run, async () => null, 'linux'))!;
        Object.assign(f.toolchain, { probe: async () => [await now()] });
        const before = row(await act({ kind: 'toolchain.check', force: true }), 'codex');
        expect(before).toMatchObject({ installed: '0.1.0' }); expect(before?.checking).toBeUndefined();
        // The program answers the version it had: read again beside the look, its row is as it was.
        Object.assign(f.toolchain, {
            probe: async () => { f.service.toolFound('codex'); await f.settle(); return [waitingStill]; },
            update: async () => ({ kind: 'repaired', from: '0.1.0', to: '0.1.0' }),
        });
        await act({ kind: 'toolchain.update', tool: 'codex', version: '0.2.0' });
        await vi.waitFor(async () => { const codex = row(await read(), 'codex'); expect(codex).toMatchObject({ installed: '0.1.0' }); expect(codex?.checking).toBeUndefined(); }, 2_000);
    });

    it('the update is over while that row is read again: a program that does not answer holds nobody up', async () => {
        const { answer } = await updateWhileLooking(async () => {
            f.service.toolFound('codex'); await f.settle();
            Object.assign(f.toolchain, { probeTool: () => new Promise<never>(() => {}) });
            return waitingStill;
        });
        expect(answer.toolchain!.updated).toMatchObject({ tool: 'codex', version: '0.2.0' });
    });

    it('CONTROL: an update whose look has its row reads it no second time', async () => {
        const { answer, asked } = await updateWhileLooking(async () => (await probeToolNamed('codex', f.run, async () => null, 'linux'))!);
        expect(row(answer, 'codex')).toMatchObject({ installed: '0.2.0' });
        await f.settle();
        expect(asked).toEqual([]);
    });

    it('which Playwright is newest came late (Tynn #984): its card has it', async () => {
        let latest: string | null = null;
        const { list: _list, ...rest } = f.toolchain.playwright ?? {};
        Object.assign(f.toolchain, { playwright: { ...rest, list: async () => ({ browsersPath: '/b', totalBytes: 0, sets: [], stable: '1.60.0', latest, optional: [] }) } });
        const seen = await lookWith(() => { latest = '1.61.0'; f.service.toolFound('playwright'); });
        for (const data of seen) expect(data.toolchain!.playwright).toMatchObject({ latest: '1.61.0' });
    });

    it('CONTROL: what came before a look is in it, and nothing is read a second time', async () => {
        composer = view('2.11.4'); await f.service.refreshComposer();
        const before = looks;
        const [answer] = await lookWith(() => {});
        expect(answer!.toolchain!.composer).toMatchObject({ version: '2.11.4' });
        expect(looks - before).toBe(1);
    });

    it('a list that cannot be read again does not make the look fail', async () => {
        const [answer] = await lookWith(async () => {
            await f.service.refreshComposer();
            Object.assign(f.toolchain.composer!, { view: async () => { throw new Error('the disk is away'); } });
        });
        expect(answer!.toolchain!.tools.length).toBeGreaterThan(0);
    });
});

describe('one that did not answer a check in time (Tynn #1769)', () => {
    it('comes into its own row later, and no check runs again for it', async () => {
        goOn(); await act({ kind: 'toolchain.check', force: true });
        Object.assign(f.toolchain, { checkTool: async (name: string) => (name === 'composer' ? null : f.toolchain.probeTool!(name)) });
        const over = await act({ kind: 'toolchain.checkUpdates' });
        expect(row(over, 'composer')).toMatchObject({ installed: '2.0.0', checking: true });
        expect(over.toolchain!.checkRun?.running).toBe(false);
        f.versions['composer'] = 'Composer version 2.11.4';
        f.service.toolFound('composer');
        await f.settle();
        const seen = await read();
        expect(row(seen, 'composer')).toMatchObject({ installed: '2.11.4' });
        expect(row(seen, 'composer')!.checking).toBeUndefined();
        expect(seen.toolchain!.checkRun?.running ?? false).toBe(false);
    });

    /** A check of Composer alone, which does not answer; `during`: what happens before (`false`) or after (`true`) it is asked. */
    async function checkWith(during: (asked: boolean) => Promise<void> | void): Promise<{ readonly over: FeatureData; readonly again: string[] }> {
        goOn(); await act({ kind: 'toolchain.check', force: true });
        const probeTool = f.toolchain.probeTool!, again: string[] = [];
        Object.assign(f.toolchain, {
            probeTool: async (name: string) => { again.push(name); return probeTool(name); },
            checkTool: async (name: string) => { if (name !== 'composer') return probeTool(name); await during(true); return null; },
            languages: undefined,
            checking: (run: { rows: Record<string, { state: string }> } | null) => { if (run?.rows['composer']?.state === 'waiting') void during(false); },
        });
        return { over: await act({ kind: 'toolchain.checkUpdates', tool: 'composer' }), again };
    }

    it('an answer to an older question, there before it is asked anew, does not end "Still checking", and is not waited for again', async () => {
        const { over, again } = await checkWith((asked) => { if (!asked) f.service.toolFound('composer'); });
        expect(row(over, 'composer')).toMatchObject({ checking: true });
        expect(again).toEqual(['composer']);
    });

    it('its own late answer, there before the check is over, is its row, and it is asked no second time', async () => {
        const { over, again } = await checkWith(async (asked) => { if (asked) { f.versions['composer'] = 'Composer version 2.11.4'; f.service.toolFound('composer'); await f.settle(); } });
        expect(row(over, 'composer')).toMatchObject({ installed: '2.11.4' });
        expect(row(over, 'composer')!.checking).toBeUndefined();
        expect(again).toEqual(['composer']);
    });

    it('an older reading that ends after a newer check writes over nothing', async () => {
        goOn(); await act({ kind: 'toolchain.check', force: true });
        const probeTool = f.toolchain.probeTool!;
        let old = (_: ToolStatus): void => {};
        Object.assign(f.toolchain, { probeTool: () => new Promise<ToolStatus>((r) => { old = r; }), checkTool: probeTool });
        f.service.toolFound('composer');
        f.versions['composer'] = 'Composer version 2.11.4';
        expect(row(await act({ kind: 'toolchain.checkUpdates', tool: 'composer' }), 'composer')).toMatchObject({ installed: '2.11.4' });
        old({ tool: 'composer', installed: null, latest: null, tone: 'unknown', source: null, unanswered: true });
        await f.settle();
        expect(row(await read(), 'composer')).toMatchObject({ installed: '2.11.4' });
    });
});
