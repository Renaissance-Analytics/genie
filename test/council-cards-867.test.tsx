// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { councilDeckItem, type CouncilAsk, type CouncilItemInput } from '../src/core/council-deck.js';
import type { CouncilCard, CouncilsView, ProposalView } from '../src/core/council-page.js';
import type { DeckItem } from '../src/core/deck.js';
import { EMPTY_SNAPSHOT, SERVABLE, type CouncilsBridge } from '../src/renderer/bridge.js';
import { CouncilsSurface } from '../src/renderer/components/CouncilsPage.js';
import { ToastColumn } from '../src/renderer/components/ToastColumn.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';

/** THE CARDS OVER THE COUNCILS PAGE (Tynn #867): what is open there is no card over it, and the page can be scrolled clear of the rest. */
const REF = 'ui-kit-0002';
const waits = (ask: CouncilAsk, over: Partial<CouncilItemInput> = {}): DeckItem => councilDeckItem({
    key: `ui-kit/${ask.kind === 'member' ? 'member/agent_birch/7' : `${REF}/${ask.kind}`}`, council: 'UI kit', slug: 'ui-kit', ref: ask.kind === 'member' ? null : REF, ask, agent: { id: 'agent_atlas', name: 'atlas' }, words: [], cannot: null, at: 1, ...over,
});
const START = waits({ kind: 'start' }), OTHER = waits({ kind: 'start' }, { key: 'ui-kit/ui-kit-0003/start', ref: 'ui-kit-0003' });
const MEMBER = waits({ kind: 'member', member: 'agent_birch', because: 'it is not in Genie any more', subjects: 'style in ui', waiting: [] });
const NEXT_DOOR = waits({ kind: 'member', member: 'agent_birch', because: 'gone', subjects: 'style in ui', waiting: [] }, { key: 'ui-kit-2/member/agent_birch/7', slug: 'ui-kit-2' });

const window_ = (route: string, items: readonly DeckItem[], alerts: readonly DeckItem[] = []) => renderToStaticMarkup(
    <Shell
        route={route} snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_shop', path: '/w/shop.example', name: 'shop.example' }] as never, deckItems: [...items] }} features={EMPTY_FEATURES} servable={SERVABLE} agentDetail={null} agentResolved selectedRowId={null}
        chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}}
        answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} alertToasts={alerts.map((i) => ({ id: `alert:${i.id}`, title: 'atlas', body: i.title, deckId: i.id }))} onDismissAlert={() => {}}
    />,
);
const cards = (html: string) => [...html.matchAll(/data-approval-toast="([^"]+)"/g)].map((m) => m[1]);
const alerts = (html: string) => [...html.matchAll(/data-alert-toast="alert:([^"]+)"/g)].map((m) => m[1]);

describe('what is open on the page', () => {
    const all = [START, OTHER, MEMBER, NEXT_DOOR], ids = (items: readonly DeckItem[]) => items.map((i) => i.id).sort();
    const drawn = (route: string) => { const html = window_(route, all.slice(0, 3)); return cards(html).sort(); };

    it('A PROPOSAL that is open has no card over it, and every other one keeps its card', () => {
        expect(drawn('genie://dashboard')).toEqual(ids([START, OTHER, MEMBER]));
        expect(drawn(`genie://councils/ui-kit/${REF}`)).toEqual(ids([OTHER, MEMBER]));
        expect(drawn('genie://councils')).toEqual(ids([START, OTHER, MEMBER]));
    });

    it('A COUNCIL that is open has no card for its suspended member; another council’s has', () => {
        expect(cards(window_('genie://councils/ui-kit', [MEMBER, NEXT_DOOR, START])).sort()).toEqual(ids([NEXT_DOOR, START]));
        // Its settings show neither.
        expect(cards(window_('genie://councils/ui-kit/settings', [MEMBER, START])).sort()).toEqual(ids([MEMBER, START]));
    });

    it('BOTH PAGES keep their own item out of the stacks, and no other: a council’s proposal, and compliance files that wait', () => {
        const files: DeckItem = {
            id: 'genie:compliance:ws_shop:1', source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: 'ws_shop', title: 'Compliance files wait', blocking: false, priority: 'high', at: 1,
            answer: { kind: 'inline', options: [{ id: 'write', label: 'Write anyway', tone: 'bad' }] }, forwardedFrom: null,
        };
        const both = (route: string) => { const html = window_(route, [START, files], [START, files]); return [cards(html), [...html.matchAll(/data-notice-toast="([^"]+)"/g)].map((m) => m[1]), alerts(html).sort()]; };
        expect(both('genie://dashboard')).toEqual([[START.id], [files.id], ids([START, files])]);
        expect(both(`genie://councils/ui-kit/${REF}`)).toEqual([[], [files.id], [files.id]]);
        expect(both('genie://compliance?workspace=ws_shop')).toEqual([[START.id], [], [START.id]]);
    });

    it('nor an alert that says the same', () => {
        expect(alerts(window_('genie://dashboard', all, [START, OTHER])).sort()).toEqual(ids([START, OTHER]));
        expect(alerts(window_(`genie://councils/ui-kit/${REF}`, all, [START, OTHER]))).toEqual([OTHER.id]);
    });
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const face = (name: string) => ({ id: `agent_${name}`, name, provider: 'claude', here: true });
const council: CouncilCard = {
    id: 'c1', slug: 'ui-kit', name: 'UI kit', domain: 'How the kit looks', subjects: ['style'], members: [], cannot: null, earlier: 0,
    proposals: [{ ref: REF, title: null, held: 'its workspace’s env could not be read', state: 'approved', by: face('atlas'), yours: false, deadline: null }],
    settings: { cannot: null, version: 1, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' }, lines: [], workflows: [] },
};
const proposal: ProposalView = {
    council: { id: 'c1', slug: 'ui-kit', name: 'UI kit' }, ref: REF, state: 'approved', project: 'ui', kind: 'convention', subjects: ['style'], by: face('atlas'), words: { held: null, flagged: [], said: { title: 'Use tabs', summary: 's', approach: 'a', pros: [], cons: [], links: [], more: null } },
    round: null, votes: [], hidden: false, bar: { approve: 0, object: 0, abstain: 0, waiting: 0 }, rule: 'r', because: null, outcome: null, can: ['revoke'], cannot: null,
};
const answered: [string, string][] = [];
const show = (waiting: readonly DeckItem[], ref: string | null = REF) => act(async () => {
    const view: CouncilsView = { stopped: null, cannot: null, councils: [council], agents: [], projects: [] };
    const bridge = { overview: async () => view, proposal: async () => proposal, act: async () => ({ ok: true }), subscribe: (l: () => void) => { queueMicrotask(l); return () => {}; } } as CouncilsBridge;
    root.render(<CouncilsSurface bridge={bridge} council="ui-kit" proposal={ref} onNavigate={() => {}} waiting={waiting} onAnswerWaiting={(item, optionId) => { answered.push([item.id, optionId]); }} />);
});
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('[data-council-answer]')];

describe('an answer that only the card had', () => {
    beforeEach(() => { answered.length = 0; });

    it('is on the page while the card is not: Acknowledge, Let it run, Put away', async () => {
        for (const [item, option] of [[waits({ kind: 'below' }), 'acknowledge'], [waits({ kind: 'quorum', lapsed: ['birch'], deadline: 'tomorrow' }), 'let-run'], [waits({ kind: 'escalated', because: 'no round is left' }, { cannot: 'Not here.' }), 'acknowledge']] as const) {
            await show([item]);
            expect(buttons().map((b) => b.dataset.councilAnswer)).toEqual([option]);
            expect(host.querySelector('[data-council-says="waits"]')!.textContent).toContain(item.title);
            await act(async () => { buttons()[0]!.click(); });
            await act(async () => { buttons()[0]!.click(); });
            expect(answered.splice(0)).toEqual([[item.id, option]]);
        }
    });

    it('comes back with why when it did not go through, to be pressed again', async () => {
        await show([waits({ kind: 'below' })]);
        await act(async () => { buttons()[0]!.click(); });
        await show([waits({ kind: 'below' }, { failed: { n: 1, why: 'The disk is full.' } })]);
        expect(host.querySelector('[data-council-says="waits"]')!.textContent).toContain('The disk is full.');
        expect(buttons()[0]!.disabled).toBe(false);
    });

    it('one the page has a button for is not there twice', async () => {
        await show([START]);
        expect(host.querySelector('[data-council-decide]')).not.toBeNull();
        expect(host.querySelector('[data-council-says="waits"]')).toBeNull();
        await show([MEMBER], null);
        expect(host.querySelector('[data-council-says="waits"]')).toBeNull();
    });
});

describe('a title that is not shown', () => {
    it('says why, and never another reason', async () => {
        await show([], null);
        const row = host.querySelector(`[data-council-proposal="${REF}"]`)!;
        expect(row.textContent).toContain('Not shown: its workspace’s env could not be read');
        expect(row.textContent).not.toContain('secret');
    });
});

describe('the page can be scrolled clear of the cards', () => {
    it('the column says how much it takes, again when it changes, and nothing when it is empty or gone', async () => {
        let resized = (): void => {}, height = 300;
        vi.stubGlobal('ResizeObserver', class { constructor(say: () => void) { resized = say; } observe() { resized(); } unobserve() {} disconnect() {} });
        const spy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height);
        try {
            const clear = () => host.style.getPropertyValue('--toast-clear');
            await act(async () => { root.render(<ToastColumn>card</ToastColumn>); });
            expect(clear()).toBe('332px');
            height = 120; resized();
            expect(clear()).toBe('152px');
            height = 0; resized();
            expect(clear()).toBe('');
            height = 120; resized();
            await act(async () => { root.render(null); });
            expect(clear()).toBe('');
        } finally { spy.mockRestore(); }
    });

    it('the councils page leaves that much below its content, and there is always room above the cards', async () => {
        await show([]);
        const scroll = host.querySelector('[data-councils-scroll]')!;
        expect(scroll.firstElementChild!.className).toContain('var(--toast-clear');
        expect(scroll.className).toContain('scroll-pb-[var(--toast-clear');
        const column = (route: string) => window_(route, [START]).match(/<div[^>]*data-toast-column=""[^>]*>/)![0];
        expect(column('genie://councils/ui-kit')).toContain('max-h-[60%]');
        expect(column('genie://dashboard')).toContain('max-h-[calc(100%-2rem)]');
    });
});
