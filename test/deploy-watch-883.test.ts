import { afterEach, describe, expect, it } from 'vitest';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { deployNoticeAt, DEPLOY_NOTICE_OPEN } from '../src/core/deploy-notices.js';
import { DeployWatch } from '../src/main/deploy-watch.js';
import { clearWorlds, NOW } from './helpers/deploy-page-world.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** WHAT IS WRONG WITH A DEPLOYMENT COMES TO THE PERSON (Tynn #883), once for each incident. */
const dirs: string[] = [];
afterEach(() => { clearWorlds(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function world() {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-watch-')); dirs.push(dir);
    const is = { health: 'green', failed: null as string | null, answers: true, running: false, status: 'ok' }, told = { n: 0 };
    const target = { id: 'p-1', workspaceId: 'ws-1', accountId: 'a-1', provider: 'render', name: 'shop', environment: 'Production', service: { id: 'app-1' } };
    const no = { ok: false, reason: 'It did not answer.' } as const;
    const deployment = {
        accounts: { list: () => [{ id: 'a-1', provider: 'render', label: 'Main team', how: 'key', status: is.status, expiresAt: null, tooWide: 'much', workspaces: ['ws-9', 'ws-1'] }] },
        targets: { get: (id: string) => (id === 'p-1' ? target : null), forWorkspace: () => [target] }, runner: { items: () => (is.running ? [{ targetId: 'p-1', state: 'running' }] : []) },
        desk: {
            health: async () => (is.answers ? { ok: true, health: { state: is.health, why: 'No answer in 20 seconds.', at: NOW } } : no),
            deploys: async () => (is.answers ? { ok: true, deploys: [...(is.failed ? [{ id: is.failed, commit: null, state: 'failed', startedAt: NOW, endedAt: NOW, why: 'The build failed.', goBack: { can: false } }] : []), { id: 'd-1', commit: null, state: 'live', startedAt: NOW, endedAt: NOW, why: null, goBack: { can: false } }] } : no),
        },
    } as never;
    const make = () => new DeployWatch({ deployment, workspaces: () => ['ws-1'], file: join(dir, 'watch.json'), changed: () => { told.n += 1; }, now: () => NOW, every: () => () => undefined });
    return { is, told, watch: make(), again: make };
}
const titles = (w: { items(): { title: string }[] }) => w.items().map((i) => i.title);

describe('an incident', () => {
    it('a failed deploy is one item, however often it is looked at; the next failed one is another', async () => {
        const { is, told, watch } = world(); is.failed = 'd-2';
        await watch.look(); await watch.look();
        expect([titles(watch), told.n]).toEqual([['The deploy of shop, Production failed'], 1]);
        const id = watch.items()[0]!.id;
        expect([watch.dismiss(id), watch.dismiss(id)]).toEqual([true, false]);
        await watch.look();
        expect(watch.items()).toEqual([]);
        is.failed = 'd-3'; await watch.look();
        expect(watch.items()).toHaveLength(1);
    });
    it('one look at a service that does not answer is no incident; the second is, until it answers again', async () => {
        const { is, watch } = world(); is.health = 'red';
        await watch.look(); expect(watch.items()).toEqual([]);
        await watch.look(['p-1']); expect(titles(watch)).toEqual(['shop, Production does not answer']);
        is.health = 'green'; await watch.look(); expect(watch.items()).toEqual([]);
    });
    it('a provider that says nothing raises nothing and clears nothing', async () => {
        const { is, watch } = world(); is.answers = false;
        await watch.look(); await watch.look(); expect(watch.items()).toEqual([]);
        is.answers = true; is.failed = 'd-2'; await watch.look();
        is.answers = false; await watch.look(); expect(watch.items()).toHaveLength(1);
    });
    it('what Genie changes just now is not judged', async () => {
        const { is, watch } = world(); is.failed = 'd-2'; is.running = true;
        await watch.look(); expect(watch.items()).toEqual([]);
    });
    it('a dismissed one stays away over a restart, and comes again once it was over', async () => {
        const { is, watch, again } = world(); is.failed = 'd-2';
        await watch.look(); watch.dismiss(watch.items()[0]!.id);
        const next = again(); await next.look(); expect(next.items()).toEqual([]);
        is.failed = null; await next.look(); is.failed = 'd-2'; await next.look(); expect(next.items()).toHaveLength(1);
    });
    it('an ended sign-in is one, in a workspace that is awake; one that only allows much is none', () => {
        const { is, watch } = world(); expect(watch.items()).toEqual([]);
        is.status = 'sign-in-again';
        expect(watch.items()).toMatchObject([{ title: 'Render, Main team: the key does not work any more', workspaceId: 'ws-1', notice: 'action' }]);
    });
    it('a dismissed end of a sign-in comes again with the next one', async () => {
        const { is, watch } = world(); is.status = 'sign-in-again'; watch.dismiss(watch.items()[0]!.id); await watch.look();
        expect(watch.items()).toEqual([]);
        is.status = 'ok'; await watch.look(); is.status = 'sign-in-again';
        expect(watch.items()).toHaveLength(1);
    });
    it('its press leads to the place, and puts it away', async () => {
        const { is, watch } = world(); is.failed = 'd-2'; await watch.look();
        const item = watch.items()[0]!;
        expect(deployNoticeAt(item)).toEqual({ workspaceId: 'ws-1', placeId: 'p-1' });
        for (const option of [DEPLOY_NOTICE_OPEN, 'dismiss']) expect(resolveDeckAnswer(item, option)).toEqual({ kind: 'dismiss-deployment', id: item.id });
    });
});
