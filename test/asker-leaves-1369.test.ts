import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ElevatedResult } from '../src/core/elevation.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { WORK_SHOWN_AFTER_MS } from '../src/main/features-host.js';
import type { FeatureAction, FeatureData } from '../src/renderer/features.js';
import { lanedToolchainFixture, type LanedToolchain } from './helpers/laned-toolchain.js';
import { CALLER_A, CALLER_B, deferred } from './helpers/features-host-workspace-caller.js';

/**
 * WHO ASKED IS GONE (Tynn #1369): a window that closes, or connects again, while what it asked is waited for by another one too. The work
 * goes on for whoever is left, with that one's right to ask; with nobody left, what only waited is not started, and what runs finishes.
 */
let f: LanedToolchain;
beforeEach(async () => { f = await lanedToolchainFixture(); await f.act({ kind: 'toolchain.check', force: true }); });
afterEach(async () => { vi.restoreAllMocks(); await f.close(); });
const CALLER_C: CallContext = Object.freeze({ ...CALLER_A, connectionId: 'workspace-caller-c', label: 'window C' });
const steps = async () => { for (let i = 0; i < 40; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };
const shown = () => new Promise<void>((done) => { setTimeout(done, WORK_SHOWN_AFTER_MS + 50); });
const outcome = (asked: Promise<FeatureData>) => asked.then((data) => ({ data: data as FeatureData | null, why: null as string | null }), (error: Error) => ({ data: null, why: error.message }));
const managed = (data: FeatureData | null) => data?.toolchain?.node?.managed.map((v) => v.version);
/** Something else holds the language until it is let. */
const behind = () => { const gate = deferred(), over = f.lanes.run({ lanes: ['lang node'], says: 'the Node removal', run: () => gate.promise }); return async () => { gate.resolve(); await over; await steps(); }; };

describe('one of two is gone, and the other has its answer and its view', () => {
    it('gone while a scan waits its turn', async () => {
        const probe = f.toolchain.probe, gate = deferred();
        Object.assign(f.toolchain, { probe: async () => { await gate.promise; return probe(); } });
        const before = f.act({ kind: 'toolchain.check', force: true }, CALLER_C); await steps();
        const a = outcome(f.act({ kind: 'toolchain.check', force: false }, CALLER_A)), b = outcome(f.act({ kind: 'toolchain.check', force: false }, CALLER_B)); await steps();
        f.service.releaseCaller(CALLER_A); gate.resolve(); await before; await a;
        const left = await b;
        expect([left.why, (left.data?.toolchain?.tools.length ?? 0) > 0]).toEqual([null, true]);
    });
    it('gone while an install waits its turn', async () => {
        const free = behind(), a = outcome(f.act(f.install('node'), CALLER_A)), b = outcome(f.act(f.install('node'), CALLER_B)); await steps();
        f.service.releaseCaller(CALLER_A); await free(); await a;
        const left = await b;
        expect([left.why, managed(left.data), f.calls]).toEqual([null, [f.versions.node], [`install node ${f.versions.node}`]]);
    });
    it('gone while it runs', async () => {
        const release = f.hold('node'), a = outcome(f.act(f.install('node'), CALLER_A)), b = outcome(f.act(f.install('node'), CALLER_B)); await steps();
        f.service.releaseCaller(CALLER_A); release(); await a;
        const left = await b;
        expect([left.why, managed(left.data), managed(await f.snapshot(CALLER_B)), left.data?.toolchain?.result]).toEqual([null, [f.versions.node], [f.versions.node], `Node ${f.versions.node} is installed in Genie's toolchain.`]);
    });
    it('gone just before the end', async () => {
        const own = f.toolchain.node!;
        Object.assign(f.toolchain, { node: { ...own, list: async () => { f.service.releaseCaller(CALLER_A); return own.list(); } } });
        const a = outcome(f.act(f.install('node'), CALLER_A)), b = outcome(f.act(f.install('node'), CALLER_B)); await a;
        const left = await b;
        expect([left.why, managed(left.data), f.calls.length]).toEqual([null, [f.versions.node], 1]);
    });
    it('CONTROL: the second one gone changes nothing for the first', async () => {
        const free = behind(), a = outcome(f.act(f.install('node'), CALLER_A)), b = outcome(f.act(f.install('node'), CALLER_B)); await steps();
        f.service.releaseCaller(CALLER_B); await free(); await b;
        expect(managed((await a).data)).toEqual([f.versions.node]);
    });
});

describe('the question for the password goes to one who is there', () => {
    const GIT: FeatureAction = { kind: 'toolchain.install', tool: 'git', consent: true };
    const RAN: ElevatedResult = { kind: 'ran', exitCode: 0, output: '', failedStep: null };
    /** An install that asks once it is let; who is asked, and what each answers. */
    const asks = (answers: Partial<Record<string, () => Promise<ElevatedResult>>> = {}) => {
        const asked: string[] = [], gate = deferred(), closed = new Map<string, () => void>();
        Object.assign(f.toolchain, { install: async (_tool: string, _consent: boolean, elevate: (batch: unknown) => Promise<ElevatedResult>) => {
            await gate.promise; const said = await elevate({ title: 'Install git', items: [], steps: [] });
            return said.kind === 'ran' ? { kind: 'installed', version: '2.51.0' } : { kind: 'refused', reason: said.reason };
        } });
        const open = (id: string) => new Promise<ElevatedResult>((done) => { closed.set(id, () => { done({ kind: 'refused', reason: 'the window that was asked for the password closed; nothing was run' }); }); });
        Object.assign(f.service.ports, { elevation: {
            elevateFor: (context: CallContext) => () => { asked.push(context.connectionId); return answers[context.connectionId]?.() ?? Promise.resolve(RAN); },
            answer: () => false, dropConnection: (id: string) => { closed.get(id)?.(); },
        } });
        return { asked, go: () => { gate.resolve(); }, open };
    };
    it('the one that asked first is gone: the other is asked, and it is installed', async () => {
        const t = asks(), a = outcome(f.act(GIT, CALLER_A)), b = outcome(f.act(GIT, CALLER_B)); await steps();
        f.service.releaseCaller(CALLER_A); t.go(); await a;
        expect([(await b).data?.toolchain?.result, t.asked]).toEqual(['git 2.51.0 is installed.', [CALLER_B.connectionId]]);
    });
    it('gone with the question on its screen: the other is asked', async () => {
        const answers: Record<string, () => Promise<ElevatedResult>> = {}, t = asks(answers); answers[CALLER_A.connectionId] = () => t.open(CALLER_A.connectionId);
        const a = outcome(f.act(GIT, CALLER_A)), b = outcome(f.act(GIT, CALLER_B)); await steps(); t.go(); await steps();
        expect(t.asked).toEqual([CALLER_A.connectionId]);
        f.service.releaseCaller(CALLER_A); await a;
        expect([(await b).data?.toolchain?.result, t.asked]).toEqual(['git 2.51.0 is installed.', [CALLER_A.connectionId, CALLER_B.connectionId]]);
    });
    it('CONTROL: one who is there and says no is not asked over again through the other', async () => {
        const t = asks({ [CALLER_A.connectionId]: () => Promise.resolve({ kind: 'refused', reason: 'you cancelled the password prompt; nothing was run' }) });
        const a = outcome(f.act(GIT, CALLER_A)), b = outcome(f.act(GIT, CALLER_B)); await steps(); t.go(); await a; await b;
        expect(t.asked).toEqual([CALLER_A.connectionId]);
    });
});

describe('everybody is gone', () => {
    it('while it only waits: it is not started, and holds nothing', async () => {
        const free = behind(), both = [outcome(f.act(f.install('node'), CALLER_A)), outcome(f.act(f.install('node'), CALLER_B))]; await steps();
        f.service.releaseCaller(CALLER_A); f.service.releaseCaller(CALLER_B); await free();
        const why = (await Promise.all(both)).map((one) => one.why ?? '');
        expect([f.calls, f.lanes.free('lang node')]).toEqual([[], true]);
        for (const words of why) { expect(words).toMatch(/not started/); expect(words).not.toMatch(/caller|action|lane/); }
    });
    it('while it runs: it finishes', async () => {
        const release = f.hold('node'), both = [outcome(f.act(f.install('node'), CALLER_A)), outcome(f.act(f.install('node'), CALLER_B))]; await steps();
        f.service.releaseCaller(CALLER_A); f.service.releaseCaller(CALLER_B); release(); await Promise.all(both);
        expect(managed(await f.act({ kind: 'toolchain.check', force: true }, CALLER_C))).toEqual([f.versions.node]);
    });
    it('while it waits for its second part: it has begun, so it cannot be taken back, and it finishes', async () => {
        const done: string[] = [], REPAIR: FeatureAction = { kind: 'toolchain.repair' };
        Object.assign(f.toolchain, { repair: async () => {
            for (const lang of ['go', 'node']) await f.lanes.run({ lanes: [`lang ${lang}`], says: `the repair of ${lang}`, run: () => { done.push(lang); } });
            return { findings: [], checkedAt: 7_000 };
        } });
        const free = behind(), asked = outcome(f.act(REPAIR, CALLER_A)); await shown();
        const work = pressOfFeature(REPAIR), listed = (await f.snapshot(CALLER_B)).atWork?.find((one) => one.action === work.action && one.of === work.of);
        expect([done, listed?.waits, listed?.back]).toEqual([['go'], 'the Node removal', undefined]);
        f.service.releaseCaller(CALLER_A); await free(); await asked;
        expect(done).toEqual(['go', 'node']);
    });
});
