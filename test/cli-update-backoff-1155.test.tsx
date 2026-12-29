import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderHealth } from '../src/core/provider-health.js';
import { ProviderHold } from '../src/core/provider-hold.js';
import type { ToolStatus } from '../src/core/toolchain.js';
import type { FeatureAction, ToolchainRefusal } from '../src/renderer/features.js';
import { ToolCardView } from '../src/renderer/components/FeatureSurfaces.js';
import { toolchainCards } from '../src/renderer/toolchain-view.js';
import { applyStartupUpdates } from '../src/main/startup-updates-host.js';
import { pressElement } from './helpers/press-element.js';

/*
 * Tynn #1155: AN UPDATE THAT FAILED IS NOT RUN AGAIN AT EVERY START. The owner's host spent about 35 s of each start for
 * three weeks on the same Codex update failing the same way. A failure is kept (which version, from which, why); the same
 * update waits a day, then three, then seven, and a new version, another installed version or the person's Retry runs at
 * once. The Toolchain row says it once, with the reason and Retry.
 */
const load = async () => { const path: string = '../src/main/cli-update-failures.js'; return import(path) as Promise<any>; };
const DAY = 86_400_000;
const dirs: string[] = [];
const runtime = () => { const d = mkdtempSync(join(tmpdir(), 'genie-1155-backoff-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const health = (version: string): ProviderHealth => ({ provider: 'codex', ok: true, installed: true, signedIn: true, version, program: 'p', fault: null, words: null, checkedAt: 1 });
const FAILED = { kind: 'unchanged' as const, installed: '0.163.0', reason: 'the update command exited 0 but codex still reports 0.163.0; nothing was changed' };

/** Host starts over one Genie folder: the clock, the installed and newest versions and the update's outcome are the test's. */
async function host(dir = runtime()) {
    const { CliUpdateFailures, recordedCliUpdate } = await load();
    const state = { now: 1_000 * DAY, installed: '0.163.0', newest: '0.179.0', outcome: FAILED as Record<string, unknown> };
    const ran: string[] = [];
    const logs: string[] = [];
    // A new book each time, as a new host process has: only the file is kept.
    const book = () => new CliUpdateFailures(join(dir, 'cli-update-failures.json'), () => state.now);
    const update = (version?: string) => recordedCliUpdate(book(), 'codex', state.installed, version ?? null, async () => { ran.push(version ?? 'newest'); return state.outcome; });
    const start = () => applyStartupUpdates({
        runtime: dir, safeMode: false, env: {}, log: (l) => { logs.push(l); },
        check: async (p) => (p === 'codex' ? health(state.installed) : null),
        fetchJson: async () => ({ version: state.newest }),
        toolchain: { update: async (_tool: string, version?: string) => update(version), updateHeld: (_tool: string, from: string, to: string) => book().held('codex', from, to) } as never,
    });
    return { state, ran, logs, start, update, book, dir };
}

describe('the start’s update after a failure', () => {
    it('is not run again at the next start; the log says why and when', async () => {
        const h = await host();
        await h.start();
        expect(h.ran).toEqual(['0.179.0']);
        h.logs.length = 0;
        await h.start(); await h.start();
        expect(h.ran).toEqual(['0.179.0']);
        expect(h.logs.filter((l) => /Codex 0\.163\.0 → 0\.179\.0 failed before/.test(l))).toHaveLength(2);
        expect(h.logs.join('\n')).toContain('still reports 0.163.0');
    });

    it('waits a day, then three, then seven', async () => {
        const h = await host();
        await h.start();
        for (const [wait, runs] of [[1, 2], [3, 3], [7, 4], [7, 5]] as const) {
            h.state.now += wait * DAY - 1_000;
            await h.start();
            expect(h.ran).toHaveLength(runs - 1);
            h.state.now += 1_000;
            await h.start();
            expect(h.ran).toHaveLength(runs);
        }
    });

    it('a new version, or another installed version, is tried at once', async () => {
        const h = await host();
        await h.start();
        h.state.newest = '0.180.0';
        await h.start();
        expect(h.ran).toEqual(['0.179.0', '0.180.0']);
        h.state.installed = '0.170.0';
        await h.start();
        expect(h.ran).toEqual(['0.179.0', '0.180.0', '0.180.0']);
    });

    it('a different failure of the same update starts its waits again at a day', async () => {
        const h = await host();
        await h.start();
        h.state.now += DAY; await h.start();
        h.state.outcome = { kind: 'unchanged', installed: '0.163.0', reason: 'no network' };
        h.state.now += 3 * DAY; await h.start();
        expect(h.ran).toHaveLength(3);
        h.state.now += DAY; await h.start();
        expect(h.ran).toHaveLength(4);
    });

    it('a success clears it; a clock set back, or a file that cannot be read, never holds an update', async () => {
        const h = await host();
        await h.start();
        h.state.outcome = { kind: 'repaired', from: '0.163.0', to: '0.179.0' };
        await h.update('0.179.0');
        expect(h.book().latest('codex')).toBeNull();
        h.state.outcome = FAILED;
        await h.start();
        const runs = h.ran.length;
        h.state.now -= 30 * DAY; await h.start();
        expect(h.ran).toHaveLength(runs + 1);
        writeFileSync(join(h.dir, 'cli-update-failures.json'), '{ not json');
        await h.start();
        expect(h.ran).toHaveLength(runs + 2);
    });

    it('the person’s Retry runs whatever the wait is', async () => {
        const h = await host();
        await h.start();
        await h.update('0.179.0');
        expect(h.ran).toHaveLength(2);
    });

    it('is on the row while that version is still the one installed, and gone once it is not', async () => {
        const h = await host();
        await h.start();
        const { withUpdateFailures } = await load();
        const row: ToolStatus = { tool: 'codex', installed: '0.163.0', latest: '0.179.0', tone: 'update-available', source: 'npm' };
        expect(withUpdateFailures([row], h.book())[0]).toMatchObject({ updateFailed: { version: '0.179.0', reason: FAILED.reason } });
        expect(withUpdateFailures([{ ...row, installed: '0.179.0' }], h.book())[0]).not.toHaveProperty('updateFailed');
        expect(withUpdateFailures([{ ...row, tool: 'git' }], h.book())[0]).not.toHaveProperty('updateFailed');
    });
});

// The host serves first and holds each provider's agents until its update is settled (Tynn #1153, core/provider-hold.ts).
describe('the agents held while the start updates', () => {
    async function holding() {
        const h = await host();
        const hold = new ProviderHold(() => {});
        /** One start with both CLIs due; each installer ends when the test says. */
        const begin = async () => {
            for (const p of ['claude', 'codex']) hold.hold(p, `checking ${p}`);
            const ends: Record<string, () => void> = {};
            const run = applyStartupUpdates({
                runtime: h.dir, safeMode: false, env: {}, hold, log: () => {},
                check: async (p) => ({ ...health(h.state.installed), provider: p }),
                fetchJson: async () => ({ version: h.state.newest }),
                toolchain: {
                    update: async (tool: string, version?: string) => {
                        await new Promise<void>((ok) => { ends[tool] = ok; });
                        return tool === 'codex' ? h.update(version) : { kind: 'repaired', from: h.state.installed, to: version };
                    },
                    updateHeld: (tool: string, from: string, to: string) => (tool === 'codex' ? h.book().held('codex', from, to) : null),
                } as never,
            });
            return { run, ends };
        };
        return { h, hold, begin };
    }

    it('a failed update lets its agents go once its installer has ended', async () => {
        const { h, hold, begin } = await holding();
        const { run, ends } = await begin();
        await vi.waitFor(() => { expect(ends['claude-code']).toBeDefined(); });
        ends['claude-code']!();
        await vi.waitFor(() => { expect(ends['codex']).toBeDefined(); });
        expect(hold.words('codex')).toMatch(/updating Codex/);
        ends['codex']!();
        expect((await run)!.failed.map((f) => f.reason)).toEqual([FAILED.reason]);
        expect(hold.words('codex')).toBeNull();
        expect(h.book().latest('codex')).toMatchObject({ to: '0.179.0', times: 1 });
    });

    it('an update held back holds no agent, not even while another CLI is still updating', async () => {
        const { h, hold, begin } = await holding();
        await h.start();
        const { run, ends } = await begin();
        await vi.waitFor(() => { expect(ends['claude-code']).toBeDefined(); });
        expect(hold.words('claude')).toMatch(/updating Claude Code/);
        expect(hold.words('codex')).toBeNull();
        ends['claude-code']!();
        expect((await run)!.failed).toEqual([]);
        expect(h.ran).toEqual(['0.179.0']);
    });
});

describe('the Toolchain row', () => {
    const base: ToolStatus = { tool: 'codex', installed: '0.163.0', latest: '0.179.0', tone: 'update-available', source: 'npm' };
    const draw = (t: ToolStatus, refusal: ToolchainRefusal | null = null, onAction: (a: FeatureAction) => void = () => {}) => {
        const card = toolchainCards({ tools: [t], checkedAt: 1 })[0]!.cards[0]!;
        const props = { card, selected: false, busy: false, updating: null, updated: null, refusal, check: undefined, install: undefined, progress: null, onSelect: () => {}, onAction };
        return { html: renderToStaticMarkup(createElement(ToolCardView, props)), tree: ToolCardView(props) };
    };
    const count = (html: string, text: string) => html.split(text).length - 1;

    it.each([
        ['genie', 2, 'Uses Genie’s copy · 2 others left alone'],
        ['npm', 1, 'Uses the npm copy · 1 other left alone'],
        ['chosen', 1, 'Uses the copy you chose · 1 other left alone'],
        ['path', 1, 'Uses the first on PATH · 1 other left alone'],
    ] as const)('several copies, using %s: says which one, in few words', (using, n, words) => {
        const others = ['C:\\a\\codex.cmd', 'C:\\b\\codex.cmd'].slice(0, n);
        const { html } = draw({ ...base, copies: { using, path: 'C:\\g\\codex.exe', others } });
        expect(html).toContain('data-tool-copies="codex"');
        expect(html).toContain(words);
        for (const p of ['C:\\g\\codex.exe', ...others]) expect(html).toContain(p);
    });

    it('one copy: nothing is said', () => {
        expect(draw({ ...base, copies: { using: 'genie', path: 'x', others: [] } }).html).not.toContain('data-tool-copies');
        expect(draw(base).html).not.toContain('data-tool-copies');
    });

    it('a failed update is said once, with its version, its reason and Retry, and Retry asks for that version', () => {
        const onAction = vi.fn();
        const t = { ...base, updateFailed: { version: '0.179.0', reason: FAILED.reason } };
        const { html, tree } = draw(t, null, onAction);
        expect(count(html, 'data-tool-update-failed')).toBe(1);
        expect(html).toContain('0.179.0');
        expect(html).toContain('still reports 0.163.0');
        const find = (node: any): any => {
            if (!node || typeof node !== 'object') return null;
            if (Array.isArray(node)) { for (const n of node) { const f = find(n); if (f) return f; } return null; }
            if (node.props?.['data-action'] === 'toolchain-retry') return node;
            return find(node.props?.children);
        };
        pressElement(find(tree));
        expect(onAction).toHaveBeenCalledWith({ kind: 'toolchain.update', tool: 'codex', version: '0.179.0' });
    });

    it('the click’s own refusal replaces it: never both', () => {
        const { html } = draw({ ...base, updateFailed: { version: '0.179.0', reason: FAILED.reason } }, { tool: 'codex', reason: FAILED.reason, retry: '0.179.0' });
        expect(html).not.toContain('data-tool-update-failed');
        expect(count(html, 'still reports 0.163.0')).toBe(1);
    });

    it('a signed-out CLI’s failed update is still on its row', () => {
        expect(draw({ ...base, signedOut: true, updateFailed: { version: '0.179.0', reason: 'x' } }).html).toContain('data-tool-update-failed');
    });
});
