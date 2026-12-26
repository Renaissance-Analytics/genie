// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pressOfFeature } from '../src/core/feature-press.js';
import { FlowConfirm, SettingsSurface, SiteList } from '../src/renderer/components/FeatureSurfaces.js';
import { HostButton, hostSays, placed } from '../src/renderer/components/HostButton.js';
import { sendAll, type RowAction } from '../src/renderer/components/hosting-rows.js';
import { RowIconButton, RowMenu } from '../src/renderer/components/RowMenu.js';
import { EMPTY_FEATURES, type ActOutcome, type FeatureAction, type HostedSite } from '../src/renderer/features.js';

/** WHAT A ROW ASKED FOR IS SEEN ON IT (Tynn #1285): its icon buttons, its menu and its site, whichever window it was asked in. */
let root: Root; let box: HTMLElement;
const says = (...asked: FeatureAction[]) => act(async () => { hostSays({ featuresAtWork: asked.map(pressOfFeature) }); });
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); box.remove(); });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const click = (el: Element | null | undefined) => { if (!el) throw new Error('nothing to press'); return act(async () => { (el as HTMLElement).click(); }); };
const state = (el: HTMLButtonElement | null | undefined) => [el?.getAttribute('aria-busy') === 'true', el?.disabled];
function held() {
    const sent: FeatureAction[] = [], answers: ((r: ActOutcome) => void)[] = [];
    return { sent, onAction: (a: FeatureAction) => { sent.push(a); return new Promise<ActOutcome>((ok) => { answers.push(ok); }); }, answer: (r: ActOutcome) => act(async () => { answers.shift()!(r); }) };
}
let n = 0;
const START = (id: string): FeatureAction => ({ kind: 'hosting.startProcess', processId: id }), RESTART = (id: string): FeatureAction => ({ kind: 'hosting.restartProcess', processId: id });
const action = (id: string, asks: FeatureAction): RowAction => ({ id, label: id, icon: 'play', acts: [asks] });

describe('a row’s own button and its menu', () => {
    const both = async (onAction: (a: FeatureAction) => Promise<ActOutcome>) => {
        const id = `p${(n += 1)}`, run = (a: RowAction) => sendAll(a.acts, onAction);
        await draw(<><RowIconButton action={action('start', START(id))} onRun={run} data-row="start" /><RowMenu items={[action('restart', RESTART(id))]} onRun={run} /></>);
        return { id, icon: () => box.querySelector<HTMLButtonElement>('[data-row="start"]')!, menu: () => box.querySelector<HTMLButtonElement>('[data-row-menu]')! };
    };
    it('the icon button works from its press until the answer, and says why not', async () => {
        const h = held(), at = await both(h.onAction);
        await click(at.icon()); await click(at.icon());
        expect([h.sent, state(at.icon()), state(at.menu())]).toEqual([[START(at.id)], [true, true], [false, false]]);
        await h.answer({ ok: false, reason: 'The folder is gone.' });
        expect([state(at.icon()), document.querySelector('[data-action-refused]')?.textContent]).toEqual([[false, false], 'The folder is gone.']);
    });
    it('the menu’s button works for what an entry sent, without being told which press that is', async () => {
        const h = held(), at = await both(h.onAction);
        await click(at.menu()); await click(document.querySelector('[data-row-item="restart"]')?.closest('[role="menuitem"]'));
        expect([h.sent, state(at.menu()), state(at.icon())]).toEqual([[RESTART(at.id)], [true, true], [false, false]]);
        await h.answer({ ok: true });
        expect(state(at.menu())).toEqual([false, false]);
    });
    it('both show what was asked in another window', async () => {
        const at = await both(held().onAction);
        await says(START(at.id));
        expect([state(at.icon()), state(at.menu())]).toEqual([[true, true], [false, false]]);
        await says(RESTART(at.id));
        expect([state(at.icon()), state(at.menu())]).toEqual([[false, false], [true, true]]);
    });
});

describe('several things sent by one press', () => {
    const acts = [START('a'), START('b'), START('c')];
    it('go in order, and the last yes is the answer', async () => {
        const sent: FeatureAction[] = [];
        expect(await sendAll(acts, async (a) => { sent.push(a); return { ok: true }; })).toEqual({ ok: true });
        expect(sent).toEqual(acts);
    });
    it('stop at the first no, which is the answer', async () => {
        const sent: FeatureAction[] = [];
        expect(await sendAll(acts, async (a) => { sent.push(a); return sent.length === 2 ? { ok: false, reason: 'no' } : { ok: true }; })).toEqual({ ok: false, reason: 'no' });
        expect(sent).toEqual(acts.slice(0, 2));
    });
});

it('a site restarted in another window says so on its row here, and its Stop can be pressed', async () => {
    const h = held(), s = { id: 'site_w', name: 'w', host: 'w.gen', state: 'running', workspaceId: 'acme', repoPath: '/w/acme', serve: { mode: 'proxy' }, port: 4101, processIds: ['site_w'], problem: null } as unknown as HostedSite;
    await draw(<SiteList sites={[s]} editing={null} onAction={h.onAction} />);
    const stop = () => box.querySelector<HTMLButtonElement>('[data-site-action="stop"]'), step = () => box.querySelector('[data-site-step]')?.getAttribute('data-site-step') ?? null;
    expect([step(), stop()?.disabled]).toEqual([null, false]);
    await says({ kind: 'hosting.restartSite', siteId: 'site_w' });
    expect([step(), stop()?.disabled]).toEqual(['restarting', false]);
    await click(stop());
    expect([h.sent, step(), stop()?.disabled]).toEqual([[{ kind: 'hosting.stopSite', siteId: 'site_w' }], 'stopping', true]);
});

it('a question about a flow stays until the host says yes; a no is said in it', async () => {
    const h = held();
    const flow = { id: 'flow_q', workspaceId: 'w1', name: 'report', armed: false, document: { version: 1, graph: { nodes: [], edges: [] } }, createdBy: { kind: 'user' }, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', refusals: [], runs: [] };
    await draw(<FlowConfirm flow={flow as never} kind="delete" now={0} onAction={h.onAction} onCancel={() => {}} />);
    const yes = () => box.querySelector<HTMLButtonElement>('button[data-host-action]');
    await click(yes());
    expect([h.sent, state(yes())]).toEqual([[{ kind: 'flows.remove', flowId: 'flow_q' }], [true, true]]);
    await h.answer({ ok: false, reason: 'It is running.' });
    expect([state(yes()), document.querySelector('[data-action-refused]')?.textContent]).toEqual([[false, false], 'It is running.']);
});

it('one list saved whole takes one change at a time: only what was pressed works, the other is off, and it is on again after', async () => {
    const h = held(), prompts = JSON.stringify([{ id: 'a', label: 'First', text: 'one' }, { id: 'b', label: 'Second', text: 'two' }]);
    await draw(<SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: { saved_prompts: prompts } } }} onAction={h.onAction} onNavigate={() => {}} section="prompts" />);
    const remove = () => [...box.querySelectorAll<HTMLButtonElement>('[data-action="prompt-remove"]')];
    expect(remove().map(state)).toEqual([[false, false], [false, false]]);
    await click(remove()[0]); await click(remove()[1]);
    expect([h.sent.length, remove().map(state)]).toEqual([1, [[true, true], [false, true]]]);
    await h.answer({ ok: true });
    expect(remove().map(state)).toEqual([[false, false], [false, false]]);
});

describe('where a button sits in its row', () => {
    it.each([
        ['ml-auto shrink-0', 'ml-auto', 'shrink-0'], ['self-start mt-2 gap-1', 'self-start mt-2', 'gap-1'], ['@min-[440px]:ml-0 px-2', '@min-[440px]:ml-0', 'px-2'],
        ['flex-1 text-left', 'flex-1', 'flex-1 text-left'], ['max-w-40 min-w-0', '', 'max-w-40 min-w-0'], ['', '', ''],
    ])('%s: the box around it has "%s", the button "%s"', (className, outside, button) => { expect(placed(className)).toEqual({ box: outside, button }); });
    it('is on the box that the row holds', async () => {
        await draw(<div><HostButton action="mcp.retry" className="ml-auto px-3" run={() => undefined}>Go</HostButton></div>);
        const button = box.querySelector('button')!, around = box.firstElementChild!.firstElementChild!;
        expect([around.classList.contains('ml-auto'), button.classList.contains('ml-auto'), button.classList.contains('px-3')]).toEqual([true, false, true]);
    });
});
