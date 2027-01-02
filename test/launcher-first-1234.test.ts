import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { SETTINGS } from '../src/core/settings.js';
import { launcherHostUpdate, launcherUpdaterPort, type LauncherCall } from '../src/main/launcher-updates.js';
import { UpdatesService, type UpdatesCaller } from '../src/main/updates-host.js';

/*
 * THE LAUNCHER ALWAYS UPDATES FIRST (Tynn #1234). It is what updates the rest, and its own update came last: a fix in it was never
 * in charge of the update it was made for. Here: Genie's own ways in (its window, and a paired owner's `host.update`), which ask
 * this host; and what the Updates window shows of each item. The launcher's half, with real processes:
 * native/launcher/tests/updates.rs. In the built app: scripts/launcher-updates-row.mjs --row launcher-first.
 */
const OLD = '2026.12.23-1';
const NEW = '2026.12.24-1';
type Row = { track: string; current: string; state: string; offer: { build: string } | null; applyFailed?: { why: string; at: number }; why?: string };
const ready = (track: string, over: Partial<Row> = {}): Row => ({ track, current: OLD, state: 'ready', offer: { build: NEW }, ...over });

/** A launcher with `rows`. Asked for its own update it hands over (`took`: the pid that answers after, and its rows). */
function launcher(rows: Row[], took: { pid: number; rows: Row[]; silent?: number }) {
    const said: string[] = [];
    let pid = 100;
    let now = rows;
    let silent = 0;
    const call: LauncherCall = async (method, args = []) => {
        const a = args[0] as { track?: string; afterPid?: number } | undefined;
        if (method === 'launcher.apply') {
            said.push(`${pid}: ${a?.track}${a?.afterPid ? ' swap' : ''}`);
            if (a?.track !== 'launcher') return { ok: true, value: { accepted: true } };
            pid = took.pid; now = took.rows; silent = took.silent ?? 0;
            return { ok: true, value: { handingOver: true, build: NEW } };
        }
        if (silent > 0) { silent -= 1; return { ok: false, reason: 'no launcher answers', code: 'unreachable' }; }
        if (method === 'launcher.status') return { ok: true, value: { launcher: { running: true, pid } } };
        return { ok: true, value: { tracks: now } };
    };
    return { said, call };
}
const hostOptions = { installDir: '/opt/genie', ownPid: 10, processes: () => [], kill: () => true, caseInsensitive: false, running: { build: OLD, protocol: 4 }, runningVersion: OLD, agents: { live: () => [{ id: 'a1', name: 'builder' }], stopAll: async () => {} }, stopHosted: async () => {} };
function serviceOf(call: LauncherCall) {
    return new UpdatesService({ host: hostOptions, port: launcherUpdaterPort(call, 10, { waitMs: 5_000, everyMs: 5 }), startHelper: () => {}, defaultLaunch: { file: 'genie', args: [] }, windowConnected: () => true, exit: () => {}, defer: (fn: () => void) => { fn(); } } as unknown as ConstructorParameters<typeof UpdatesService>[0]);
}
const WINDOW = { window: true } as UpdatesCaller;
const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 5)); };
const EVERYTHING = [ready('launcher'), ready('host'), ready('client')];
const AFTER = [{ ...ready('launcher'), current: NEW, state: 'up-to-date', offer: null }, ready('host'), ready('client')];

describe('Genie’s own ways in ask for the launcher’s update first', () => {
    it('from its window: the launcher, and the new one takes the host’s swap', async () => {
        const l = launcher(EVERYTHING, { pid: 200, rows: AFTER, silent: 3 });
        const service = serviceOf(l.call);
        await service.call('check', [], WINDOW);
        await service.call('download', [], WINDOW);
        await service.call('install', [], WINDOW);
        await until(() => l.said.length >= 2);
        expect(l.said).toEqual(['100: launcher', '200: host swap']);
    });

    it('from a paired owner’s host.update: the same', async () => {
        const l = launcher(EVERYTHING, { pid: 200, rows: AFTER });
        const answer = await launcherHostUpdate(serviceOf(l.call), 'here')({ label: 'phone', connectionId: 'c1' });
        expect(answer.started).toBe(true);
        await until(() => l.said.length >= 2);
        expect(l.said).toEqual(['100: launcher', '200: host swap']);
    });

    it('a launcher that was kept: the host still updates, with the launcher there is, at once', async () => {
        const kept = [ready('launcher', { applyFailed: { why: 'The new launcher did not take over within 30 s.', at: 1 } }), ready('host'), ready('client')];
        const l = launcher(EVERYTHING, { pid: 100, rows: kept });
        const service = serviceOf(l.call);
        await service.call('check', [], WINDOW);
        await service.call('download', [], WINDOW);
        const asked = Date.now();
        await service.call('install', [], WINDOW);
        await until(() => l.said.length >= 2);
        expect(l.said).toEqual(['100: launcher', '100: host swap']);
        expect(Date.now() - asked, 'it reads the launcher’s own word, and does not wait out the bound').toBeLessThan(2_500);
    });

    it('not when the launcher itself asked: it has updated first already', async () => {
        const l = launcher(EVERYTHING, { pid: 200, rows: AFTER });
        await serviceOf(l.call).call('install', [], { window: false, launcher: true } as UpdatesCaller);
        await until(() => l.said.length >= 1);
        expect(l.said).toEqual(['100: host swap']);
    });

    it('not for an update of the window alone: nothing of the host is swapped', async () => {
        const l = launcher([ready('launcher'), { ...ready('host'), state: 'up-to-date', offer: null }, ready('client')], { pid: 200, rows: AFTER });
        const service = serviceOf(l.call);
        await service.call('check', [], WINDOW);
        await service.call('download', [], WINDOW);
        await service.call('install', [], WINDOW);
        await until(() => l.said.length >= 1);
        expect(l.said).toEqual(['100: client']);
    });
});

const PAGE = readFileSync('native/launcher/ui/updates.html', 'utf8').replace(/\r\n/g, '\n');
function load() {
    const window = new Window({ url: 'https://updates.invalid/' });
    const document = window.document;
    document.body.innerHTML = PAGE.slice(PAGE.indexOf('>', PAGE.indexOf('<body')) + 1, PAGE.lastIndexOf('<script>'));
    const page: Record<string, unknown> = { ipc: { postMessage: () => {} } };
    runInNewContext(PAGE.slice(PAGE.lastIndexOf('<script>') + 8, PAGE.lastIndexOf('</script>')), { window: page, document, setTimeout: () => 0, JSON, Array, Date, Object, String });
    const button = (track: string) => document.querySelector(`#ulist [data-track="${track}"] button.btn`) as unknown as HTMLButtonElement | null;
    return {
        render: page.render as (v: unknown) => void,
        order: () => [...document.querySelectorAll('#ulist [data-track]')].map((r) => r.getAttribute('data-track')),
        said: (track: string) => { const b = button(track); return b === null ? null : `${b.textContent}${b.disabled ? ' (off)' : ''}`; },
        why: (track: string) => document.querySelector(`#ulist [data-track="${track}"] .why`)?.textContent ?? null,
        all: () => { const b = document.getElementById('all') as unknown as HTMLButtonElement; return b.closest('[hidden]') ? null : `${b.textContent}${b.disabled ? ' (off)' : ''}`; },
        pill: () => { const p = document.getElementById('ready-pill') as unknown as HTMLElement; return p.closest('[hidden]') ? null : p.textContent; },
    };
}
const view = (tracks: object[], atWork: boolean) => ({ tracks, atWork, hostUpdate: {}, tools: { host: true, rows: [] }, checking: false, checkedAt: 1, said: null, ready: tracks.length });

describe('the Updates window says where each item is', () => {
    it('the launcher is at the top of the list', () => {
        const p = load();
        p.render(view([ready('host'), ready('client'), ready('browser'), ready('launcher')], false));
        expect(p.order()).toEqual(['launcher', 'host', 'client', 'browser']);
        expect(p.all()).toBe('Update all');
    });

    it('while it works: what is updating, what waits, and nothing to click twice', () => {
        const p = load();
        const waits = { step: 'waiting' };
        p.render(view([{ ...ready('launcher'), step: 'updating' }, { ...ready('host'), ...waits }, { ...ready('client'), ...waits }, { ...ready('browser'), ...waits }], true));
        expect(['launcher', 'host', 'client', 'browser'].map((t) => p.said(t))).toEqual(['Updating… (off)', 'Waiting… (off)', 'Waiting… (off)', 'Waiting… (off)']);
        expect(p.all()).toBe('Updating… (off)');
        // Done: each says what it is again.
        p.render(view([ready('launcher'), ready('host')], false));
        expect([p.said('launcher'), p.said('host'), p.all()]).toEqual(['Update', 'Update', 'Update all']);
    });

    it('NO UPDATE, NO UPDATE BUTTON: with nothing to update there is no Update all, and it says Up to date', () => {
        const p = load();
        const current = (track: string) => ({ ...ready(track), offer: null, state: 'up-to-date' });
        const all = ['launcher', 'host', 'client', 'browser'];
        p.render(view(all.map(current), false));
        expect([p.all(), p.pill(), ...all.map((t) => p.said(t))]).toEqual([null, 'Up to date', null, null, null, null]);
        // One is ready: the button is back, and gone again with it.
        p.render(view([ready('launcher'), ...all.slice(1).map(current)], false));
        expect([p.all(), p.pill()]).toEqual(['Update all', '1 ready']);
        p.render(view(all.map(current), false));
        expect(p.all()).toBeNull();
        // The last one at work: said, not offered.
        p.render(view(all.map(current), true));
        expect(p.all()).toBe('Updating… (off)');
    });

    it('“Up to date” is said only when it is known: not before a check, not after one that failed, not with a tool to update', () => {
        const p = load();
        const current = (track: string) => ({ ...ready(track), offer: null, state: 'up-to-date' });
        for (const state of ['unchecked', 'refused', 'failed']) {
            p.render(view([current('launcher'), { ...current('host'), state }], false));
            expect([p.all(), p.pill()]).toEqual([null, null]);
        }
        p.render({ ...view([current('launcher')], false), tools: { host: true, rows: [{ tool: 'node', label: 'Node', installed: '24.10.0', to: '24.11.1' }] } });
        expect([p.all(), p.pill()]).toEqual([null, null]);
    });

    it('a launcher that was kept says why, with Retry, while the rest goes on', () => {
        const p = load();
        const why = 'The new launcher did not take over within 30 s, so it was ended and this one kept.';
        p.render(view([{ ...ready('launcher'), applyFailed: { why, at: 1, build: NEW } }, { ...ready('host'), step: 'updating' }], true));
        expect([p.said('launcher'), p.why('launcher'), p.said('host')]).toEqual(['Retry', why, 'Updating… (off)']);
    });
});

describe('the row that proves it, scripts/launcher-updates-row.mjs', () => {
    /* Item 1223-204244-21bcbb: a workspace runs 8 agents at most until the person raises its cap, so agents 9 to 14 never started and the
     * update was never tried. */
    it('raises the workspace\'s cap to a choice of the setting that holds its agents, before any is started', () => {
        const row = readFileSync('scripts/launcher-updates-row.mjs', 'utf8');
        const agents = Number(/const AGENTS = ROW === 'launcher-first' \? (\d+) : 3;/.exec(row)?.[1]);
        const cap = /const AGENT_CAP = '(\d+)';/.exec(row)?.[1];
        expect(agents).toBe(14);
        const setting = SETTINGS.find((s) => s.key === 'agent_cap');
        expect(Number(setting?.default)).toBeLessThan(agents);
        expect(setting && 'options' in setting ? setting.options : []).toContain(cap);
        expect(Number(cap)).toBeGreaterThanOrEqual(agents);
        expect(row.indexOf("setSetting(id, 'agent_cap', cap)")).toBeGreaterThan(0);
        expect(row.indexOf("setSetting(id, 'agent_cap', cap)")).toBeLessThan(row.indexOf("agents.restart(id, 'graceful')"));
    });

    it('stops at the first agent that does not start, with its reason', () => {
        const row = readFileSync('scripts/launcher-updates-row.mjs', 'utf8');
        expect(row).toMatch(/if \(!check\(running === true,[\s\S]{0,500}throw new Error\(`the set-up stops: agent \$\{agents\.indexOf\(ag\) \+ 1\} of \$\{AGENTS\}, \$\{ag\.name\}, did not start: \$\{JSON\.stringify\(why\)\}`\);/);
    });
});
