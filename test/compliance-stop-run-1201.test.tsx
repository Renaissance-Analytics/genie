// @vitest-environment happy-dom
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import type { ComplianceBridge, RunReply } from '../src/core/compliance-view.js';
import type { LocalFramePort } from '../src/core/local-frame.js';
import { inMemoryPair, type PreAuth, type ServerConnection } from '../src/core/remote-protocol.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { answerCompliance, complianceOwnAnswers } from '../src/main/compliance-protocol.js';
import { buildHostApi } from '../src/main/host-api.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { localSession } from '../src/renderer/local-session.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { complianceBridge } from './support/compliance-bridge.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';
import { GAP, TWO } from './support/review-flows.js';
import { findings, reviews, TODAY, type Reviews, type ReviewsOver } from './support/reviews.js';

/*
 * STOP ENDS THE RUN YOU WERE LOOKING AT (Tynn #1201), never a newer one of the same review. A page can be behind: its run ended
 * and another of the same review was started, here or on another machine, before it heard. So Stop names the run, not the review.
 */
vi.mock('../src/core/builtin-flows.js', async (original) => {
    const real = await original<typeof import('../src/core/builtin-flows.js')>();
    return { ...real, BUILTIN_FLOWS: (await import('./support/review-flows.js')).reviewFlows(real.RUN_AGENT) };
});

let dir: string, box: HTMLDivElement, root: Root | null;
const started: Reviews[] = [], closes: (() => void)[] = [];
const genie = async (over: ReviewsOver = {}) => { const g = await reviews(dir, over); started.push(g); return g; };
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    registerAppIcons();
    dir = await mkdtemp(join(tmpdir(), 'genie-1201-'));
    box = document.createElement('div'); document.body.append(box); root = null;
});
afterEach(async () => {
    await act(async () => { root?.unmount(); }); box.remove();
    for (const c of closes.splice(0)) c();
    for (const g of started.splice(0)) await g.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const until = async (what: string, so: () => boolean | Promise<boolean>) => { for (let i = 0; i < 500; i++) { if (await so()) return; await pause(10); } throw new Error(`never: ${what}. The page says: ${box.textContent?.slice(0, 900)}`); };
const one = findings('gap-review', { id: 'CTRL-GOV-01', state: 'seen', text: 'A list is kept in docs/services.md' });
const kinds = async (g: Reviews) => (await g.runs.of('shop')).map((r) => r.end?.kind ?? (r.progress!.stopping ? 'stopping' : 'going'));
/** Starts one, up to where its agent works on it, and says its id. */
const run = async (g: Reviews, flow = GAP): Promise<string> => {
    const n = g.prompts.length;
    expect(await g.host.runAsPerson('shop', flow, 'person')).toEqual({ ok: true });
    await until('the prompt', () => g.prompts.length > n);
    return (await g.runs.of('shop'))[0]!.id;
};
/** The run that is going ends with its report. */
const finish = async (g: Reviews) => { g.reply('wren', one); await until('it is over', async () => (await g.runs.of('shop'))[0]!.end !== null); };
const refusedAsOver = (reason: RegExp) => ({ ok: false, over: true, reason: expect.stringMatching(reason) });

describe('the host stops the run it was given, and no other', () => {
    it('A RUN THAT IS OVER, while a newer one of the same review goes on: that one goes on to its report, and the answer says so', async () => {
        const g = await genie();
        const old = await run(g);
        await finish(g);
        const now = await run(g);
        expect(now).not.toBe(old);
        expect(await g.host.stop('shop', old)).toEqual(refusedAsOver(/already ended.*Nothing was stopped.*another.*goes on/));
        await pause(50);
        expect(await kinds(g)).toEqual(['going', 'report']);
        await finish(g);
        expect(await kinds(g)).toEqual(['report', 'report']);
        expect(await readdir(join(dir, 'shop', '.ai', 'compliance', 'reports'))).toHaveLength(2);
    });

    it('while another review goes on, the same', async () => {
        const g = await genie();
        const old = await run(g);
        await finish(g);
        await run(g, TWO);
        expect(await g.host.stop('shop', old)).toEqual(refusedAsOver(/another.*goes on/));
        await pause(50);
        expect(await kinds(g)).toEqual(['going', 'report']);
    });

    it('the one that is going is stopped (control); once more is no error while it ends, and says that it is over after', async () => {
        const g = await genie();
        const id = await run(g);
        expect(await Promise.all([g.host.stop('shop', id), g.host.stop('shop', id)])).toEqual([{ ok: true }, { ok: true }]);
        await until('it is over', async () => (await kinds(g))[0] === 'stopped');
        expect(await g.host.stop('shop', id)).toEqual(refusedAsOver(/not running any more\. Nothing was stopped/));
        expect(await kinds(g)).toEqual(['stopped']);
        // A third press, when it was run again since.
        await run(g);
        expect(await g.host.stop('shop', id)).toEqual(refusedAsOver(/another.*goes on/));
        await pause(50);
        expect(await kinds(g)).toEqual(['going', 'stopped']);
    });

    it('a review\'s id, as an older page sends, another workspace\'s run and no id at all stop nothing', async () => {
        const g = await genie();
        const id = await run(g);
        const owner = { connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'desk' } as const;
        const stop = (...args: unknown[]) => answerCompliance(g.host, 'compliance.stop', args, owner);
        for (const args of [['shop', GAP], ['other', id], ['shop'], ['shop', ''], ['shop', null], ['shop', { id }]]) expect(await stop(...args), JSON.stringify(args)).toMatchObject({ ok: false });
        await pause(50);
        expect(await kinds(g)).toEqual(['going']);
        expect(await stop('shop', id)).toEqual({ ok: true });
    });

    it('what it says gives no result', async () => {
        const g = await genie();
        const old = await run(g);
        await finish(g);
        const said = [await g.host.stop('shop', old)];
        await run(g);
        said.push(await g.host.stop('shop', old));
        for (const s of said) expect(s.ok ? ['it was stopped'] : claimsIn(s.reason)).toEqual([]);
    });
});

describe('from every client, over the one protocol', () => {
    const settle = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r)); };
    async function wire(g: Reviews) {
        const devices = await DeviceStore.open(dir, { now: Date.now, random: () => 'w1201' });
        const api = hostRemoteApi({ hostName: 'h', own: complianceOwnAnswers(g.host), alone: buildHostApi(protocolContractDeps(dir)), complianceRuns: g.runs });
        let accept!: (c: ServerConnection) => void;
        new RemoteHost({ api, hostName: 'h', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (l) => { accept = l; return () => {}; } } });
        const LOCAL: PreAuth = { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false }, OWNER: PreAuth = { ...LOCAL, kind: 'relay', label: 'desk' };
        const own = (): ComplianceBridge => {
            const listeners = new Set<Parameters<LocalFramePort['onFrame']>[0]>(), open = new Map<string, ReturnType<typeof inMemoryPair>['client']>();
            return localSession({
                onFrame: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
                send: (action, handle, text) => {
                    if (action === 'frame') { open.get(handle)?.send(text); return; }
                    if (action === 'close') { open.get(handle)?.close(); open.delete(handle); return; }
                    const pair = inMemoryPair();
                    pair.client.onMessage((back) => { for (const l of listeners) l('frame', handle, back); });
                    open.set(handle, pair.client);
                    accept({ ...pair.server, preAuth: LOCAL });
                },
            }).compliance;
        };
        const away = async (profile?: 'mobile'): Promise<ComplianceBridge> => {
            const pair = inMemoryPair();
            accept({ ...pair.server, preAuth: OWNER });
            const c = connectRemote(pair.client, { kind: 'relay' }, 'desk', profile ? { profile } : {}); closes.push(() => c.close());
            expect(await c.ready).toEqual({ ok: true });
            expect(await c.takeBaton({ force: true })).toEqual({ ok: true });
            await settle();
            return c.bridge.compliance!;
        };
        return { own, away };
    }
    const going = async (b: ComplianceBridge): Promise<string> => { const r = await b.reviews('shop'); if (!r.ok) throw new Error(r.reason); return r.reviews.find((x) => x.id === GAP)!.running!.id; };

    it.each(['this machine’s own window', 'a window on another machine', 'the phone'])('%s: its run was stopped and run again from another window; its Stop ends neither, and then stops the one it is shown', async (who) => {
        const g = await genie(), w = await wire(g);
        const mine = who === 'this machine’s own window' ? w.own() : await w.away(who === 'the phone' ? 'mobile' : undefined);
        const other = w.own();
        await run(g);
        const old = await going(mine);
        expect(await other.stop('shop', old)).toEqual({ ok: true });
        await until('it is over', async () => (await kinds(g))[0] === 'stopped');
        const n = g.prompts.length;
        expect(await other.run('shop', GAP)).toEqual({ ok: true });
        await until('the next one runs', () => g.prompts.length > n);
        expect(await mine.stop('shop', old)).toEqual(refusedAsOver(/another.*goes on/));
        await pause(50);
        expect(await kinds(g)).toEqual(['going', 'stopped']);
        expect(await mine.stop('shop', await going(mine))).toEqual({ ok: true });
        await until('it is stopped', async () => (await kinds(g))[0] === 'stopped');
    });
});

describe('on the page', () => {
    const card = `[data-review="${GAP}"]`, STOP = `${card} [data-action="stop-review"]`, SAID = `${card} [data-review-refused]`;
    const at = (selector: string) => box.querySelector<HTMLElement>(selector);
    const click = async (selector: string) => { const el = at(selector); if (!el) throw new Error(`nothing at ${selector}. The page says: ${box.textContent?.slice(0, 900)}`); await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); }); };
    const look = () => act(async () => { window.dispatchEvent(new Event('focus')); });
    /** The Runs tab. `deaf`: it hears of no run by itself, as a page that is behind. */
    async function page(g: Reviews, deaf: boolean, stop?: (real: ComplianceBridge, id: string) => Promise<RunReply>) {
        const real = complianceBridge(g.host, g.runs), asked: string[] = [];
        const bridge: ComplianceBridge = { ...real, ...(deaf ? { onRuns: () => () => {} } : {}), stop: (ws, id) => { asked.push(id); return stop ? stop(real, id) : real.stop(ws, id); } };
        root = createRoot(box);
        await act(async () => { root!.render(<ComplianceBody bridge={bridge} workspaceId="shop" />); });
        await until('the page is read', () => at('[data-compliance-ready]') !== null);
        await click('[data-compliance-tab="runs"]');
        await until('the review', () => at(card) !== null);
        return asked;
    }

    it('Stop on a page that is behind: the newer run goes on, the page says so calmly and shows it; Stop again is that one\'s', async () => {
        const g = await genie();
        const old = await run(g);
        const asked = await page(g, true);
        await until('its run', () => at(STOP) !== null);
        await finish(g);
        const now = await run(g);
        await click(STOP);
        await until('it says so', () => at(SAID) !== null);
        expect(asked).toEqual([old]);
        expect(await kinds(g)).toEqual(['going', 'report']);
        const said = at(SAID)!;
        expect(said.textContent).toMatch(/already ended.*goes on/);
        expect([said.getAttribute('role'), /danger/.test(said.className)]).toEqual(['status', false]);
        expect(at(`${card} [data-review-running]`)).not.toBeNull();
        expect([at(STOP)!.textContent, (at(STOP) as HTMLButtonElement).disabled]).toEqual(['Stop', false]);
        await click(STOP);
        await until('it is stopped', async () => (await kinds(g))[0] === 'stopped');
        expect(asked).toEqual([old, now]);
        // Said of the run that went on. That one is over too, so it is not said any more.
        await look();
        await until('how it ended', () => at(`${card} [data-review-ended="stopped"]`) !== null);
        expect(at(SAID)).toBeNull();
    });

    it('what it said goes with the run that went on: once that has its report, nothing "goes on"', async () => {
        const g = await genie();
        await run(g);
        await page(g, true);
        await until('its run', () => at(STOP) !== null);
        await finish(g);
        await run(g);
        await click(STOP);
        await until('it says so', () => at(SAID) !== null);
        await finish(g);
        await look();
        await until('its report', () => at(`${card} [data-review-running]`) === null);
        expect(at(SAID)).toBeNull();
    });

    it('a second press while the first is under way asks nothing more', async () => {
        const g = await genie();
        const id = await run(g);
        let go!: () => void;
        const gate = new Promise<void>((r) => { go = r; });
        const asked = await page(g, false, async (real, run) => { await gate; return real.stop('shop', run); });
        await until('its run', () => at(STOP) !== null);
        // Both before the page is drawn again: the button is not disabled yet.
        await act(async () => { for (let i = 0; i < 2; i += 1) at(STOP)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
        await click(STOP);
        go();
        await until('it is stopped', () => at(`${card} [data-review-ended="stopped"]`) !== null);
        expect(asked).toEqual([id]);
        expect(at(SAID)).toBeNull();
    });

    it('each run has a Stop of its own: a press begun on the one before does not end on the newer', async () => {
        const g = await genie();
        await run(g);
        const asked = await page(g, true);
        await until('its run', () => at(STOP) !== null);
        const before = at(STOP)!;
        await finish(g);
        await run(g);
        await look();
        await until('the newer one', () => at(STOP) !== null && at(STOP) !== before);
        await act(async () => { before.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
        expect(asked).toEqual([]);
        expect(await kinds(g)).toEqual(['going', 'report']);
    });

    it('too late, as its report is saved, is said calmly too', async () => {
        let writing!: () => void, letGo!: () => void;
        const saving = new Promise<void>((r) => { writing = r; }), gate = new Promise<void>((r) => { letGo = r; });
        const g = await genie({ files: { gitIgnored: async () => { writing(); await gate; return 'ignored'; } } });
        await run(g);
        await page(g, false);
        await until('its run', () => at(STOP) !== null);
        g.reply('wren', one);
        await saving;
        await click(STOP);
        await until('it says so', () => at(SAID) !== null);
        expect([at(SAID)!.getAttribute('role'), at(SAID)!.textContent]).toEqual(['status', expect.stringMatching(/what it found is being saved/)]);
        letGo();
        await until('its report', () => at(`${card} [data-action="open-report"]`) !== null);
        expect(at(`${card} [data-action="open-report"]`)!.textContent).toContain(TODAY);
    });
});
