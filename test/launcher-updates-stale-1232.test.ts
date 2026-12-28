import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';

/*
 * A NEWER UPDATE IS OFFERED, NOT THE LAST FAILED ONE'S SCREEN (Tynn #1232). A host update that went back two days before kept
 * "Back on the version that worked" in front of every Updates window, so a person who asked for the next update was shown the
 * old failure and never a button to update. The launcher now says whether the screen was dismissed (`hostUpdate.dismissed`)
 * and whether a newer build is ready (`hostUpdate.newer`); the page opens on the list for either, and the screen has a button
 * to the list beside Open Genie. The launcher's half: native/launcher/tests/updates.rs. Pictures:
 * scripts/launcher-updates-fixture-shot.mjs.
 */
const PAGE = readFileSync('native/launcher/ui/updates.html', 'utf8').replace(/\r\n/g, '\n');

function load() {
    const window = new Window({ url: 'https://updates.invalid/' });
    const document = window.document;
    document.body.innerHTML = PAGE.slice(PAGE.indexOf('>', PAGE.indexOf('<body')) + 1, PAGE.lastIndexOf('<script>'));
    const said: { kind: string }[] = [];
    const page: Record<string, unknown> = { ipc: { postMessage: (m: string) => { said.push(JSON.parse(m) as { kind: string }); } } };
    runInNewContext(PAGE.slice(PAGE.lastIndexOf('<script>') + 8, PAGE.lastIndexOf('</script>')), { window: page, document, setTimeout: () => 0, JSON, Array, Date, Object, String });
    const byId = (id: string) => document.getElementById(id) as unknown as HTMLElement;
    return {
        render: page.render as (v: unknown) => void,
        said: () => said.map((m) => m.kind).filter((k) => k !== 'shown'),
        byId,
        screen: () => ['s-list', 's-host', 's-error', 's-back'].filter((id) => !byId(id).hidden),
        host: () => document.querySelector('#ulist [data-track="host"]') as unknown as HTMLElement,
    };
}
const FAILED = '2026.12.18-2';
const NEWER = '2026.12.23-1';
const WHY = 'The new host did not answer in time, so Genie went back to 2026.12.18-1.';
const view = (over: Record<string, unknown>, offer = FAILED, row: Record<string, unknown> = {}) => ({
    tracks: [{ track: 'host', current: '2026.12.18-1', channel: 'stable', state: 'ready', offer: { build: offer, notes: null, prerelease: false }, restartsHost: true, ...row }],
    tools: { host: true, rows: [] }, checking: false, checkedAt: 1, said: null, ready: 1,
    hostUpdate: { phase: 'rolled-back', from: '2026.12.18-1', to: FAILED, at: 7, said: WHY, agents: { count: 1, names: ['builder'] }, newer: false, ...over },
});

describe('the Updates window after a host update that went back', () => {
    it('with a newer build ready it opens on the list, with its Update and the old failure as one line', () => {
        const p = load();
        p.render(view({ newer: true }, NEWER, { earlier: { why: WHY, at: 1, build: FAILED } }));
        expect(p.screen()).toEqual(['s-list']);
        expect(p.host().querySelector('button')?.textContent).toBe('Update');
        const line = p.host().querySelector('.earlier');
        expect(line?.textContent).toBe(`The update to ${FAILED} did not work`);
        expect(line?.getAttribute('title')).toBe(WHY);
        expect(p.host().querySelector('.why')).toBeNull();
    });

    it('with nothing newer its screen is shown, and See updates leads to the list', () => {
        const p = load();
        p.render(view({}));
        expect(p.screen()).toEqual(['s-back']);
        expect(p.byId('back-list')).not.toBeNull();
        p.byId('back-list').click();
        expect(p.said()).toEqual(['seeUpdates']);
        expect(p.screen()).toEqual(['s-list']);
        // The same view again, before the launcher has kept it: it does not come back.
        p.render(view({}));
        expect(p.screen()).toEqual(['s-list']);
    });

    it('once dismissed, a window opened later shows the list, with the reason and Retry on the row', () => {
        const p = load();
        p.render(view({ dismissed: true }, FAILED, { applyFailed: { why: WHY, at: 1, build: FAILED } }));
        expect(p.screen()).toEqual(['s-list']);
        expect(p.host().querySelector('button')?.textContent).toBe('Retry');
        expect(p.host().querySelector('.why')?.textContent).toBe(WHY);
    });

    it('both buttons are in the foot, which never gives way to the agents’ list', () => {
        const p = load();
        for (const id of ['back-list', 'back-open']) expect(p.byId(id)?.closest('.foot'), id).toBeTruthy();
        expect(PAGE).toMatch(/\n\.body>\*\{flex:none\}/);
    });
});
