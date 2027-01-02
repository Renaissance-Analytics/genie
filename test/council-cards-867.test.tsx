// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { councilDeckItem, type CouncilAsk, type CouncilItemInput } from '../src/core/council-deck.js';
import type { CouncilCard, CouncilsView, ProposalView } from '../src/core/council-page.js';
import type { DeckItem } from '../src/core/deck.js';
import type { ComplianceBridge } from '../src/core/compliance-view.js';
import { playAlertSound } from '../src/renderer/alert-sound.js';
import { EMPTY_SNAPSHOT, SERVABLE, type CouncilsBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { CouncilsSurface } from '../src/renderer/components/CouncilsPage.js';
import { ToastColumn } from '../src/renderer/components/ToastColumn.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import { useSaidAlerts } from './helpers/small-notices.js';

vi.mock('../src/renderer/alert-sound.js', async (real) => ({ ...await real<object>(), playAlertSound: vi.fn() }));
const sounded = vi.mocked(playAlertSound);

/** THE CARDS OVER THE COUNCILS PAGE (Tynn #867): what is open there is no card over it, and the page can be scrolled clear of the rest. */
const REF = 'ui-kit-0002';
const waits = (ask: CouncilAsk, over: Partial<CouncilItemInput> = {}): DeckItem => councilDeckItem({
    key: `ui-kit/${ask.kind === 'member' ? 'member/agent_birch/7' : `${REF}/${ask.kind}`}`, council: 'UI kit', slug: 'ui-kit', ref: ask.kind === 'member' ? null : REF, ask, agent: { id: 'agent_atlas', name: 'atlas' }, words: [], cannot: null, at: 1, ...over,
});
const START = waits({ kind: 'start' }), OTHER = waits({ kind: 'start' }, { key: 'ui-kit/ui-kit-0003/start', ref: 'ui-kit-0003' });
const MEMBER = waits({ kind: 'member', member: 'agent_birch', because: 'it is not in Genie any more', subjects: 'style in ui', waiting: [] });
const NEXT_DOOR = waits({ kind: 'member', member: 'agent_birch', because: 'gone', subjects: 'style in ui', waiting: [] }, { key: 'ui-kit-2/member/agent_birch/7', slug: 'ui-kit-2' });

const window_ = (route: string, items: readonly DeckItem[]) => renderToStaticMarkup(
    <Shell
        route={route} snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_shop', path: '/w/shop.example', name: 'shop.example' }] as never, deckItems: [...items] }} features={EMPTY_FEATURES} servable={SERVABLE} agentDetail={null} agentResolved selectedRowId={null}
        chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}}
        answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}}
    />,
);
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); sounded.mockClear(); snapshots.clear(); fresh(); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

type Cards = readonly [approvals: string[], notices: string[], alerts: string[]];
const FILES: DeckItem = {
    id: 'genie:compliance:ws_shop:1', source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: 'ws_shop', title: 'Compliance files wait', blocking: false, priority: 'high', at: 1,
    answer: { kind: 'inline', options: [{ id: 'write', label: 'Write anyway', tone: 'bad' }] }, forwardedFrom: null,
};
const ids = (items: readonly DeckItem[]) => items.map((i) => i.id).sort();

/** What the host answers the two pages, changed by a test, and held back while `hold` is set. */
const answers = { view: null as CouncilsView | null, proposal: null as ProposalView | null, compliance: 'ready' as 'ready' | 'failed', broken: false, hold: null as Promise<void> | null };
const told = new Set<() => void>();
const COUNCILS = {
    overview: async () => { await answers.hold; if (answers.broken) throw new Error('The host did not answer.'); return answers.view; }, proposal: async () => answers.proposal, act: async () => ({ ok: true }),
    subscribe: (l: () => void) => { told.add(l); queueMicrotask(l); return () => { told.delete(l); }; },
} as CouncilsBridge;
const COMPLIANCE = {
    scope: async () => { await answers.hold; return answers.compliance === 'failed' ? { ok: false, reason: 'The folder cannot be read.' } : { ok: true, scope: { profile: { state: 'not_known', reason: 'It does not read.' }, obligations: [], work: [] } }; },
    onRuns: () => () => {},
} as unknown as ComplianceBridge;
/** The host has something new; the compliance page asks when the window comes back into view. */
const news = () => act(async () => { for (const l of told) l(); window.dispatchEvent(new Event('focus')); });

function Window({ route, snapshot, alerts }: { route: string; snapshot: GenieSnapshot; alerts: readonly DeckItem[] }) {
    useSaidAlerts(snapshot, null, () => {});
    return (
        <Shell
            route={route} snapshot={snapshot} features={EMPTY_FEATURES} servable={SERVABLE} agentDetail={null} agentResolved selectedRowId={null} councils={COUNCILS} compliance={COMPLIANCE} onAnswerCompliance={async () => ({ state: 'done' })}
            chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}}
            answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} alertToasts={alerts.map((i) => ({ id: `alert:${i.id}`, title: 'atlas', body: i.title, deckId: i.id }))} onDismissAlert={() => {}}
        />
    );
}
const snapshots = new Map<readonly DeckItem[], GenieSnapshot>();
const snapshotOf = (items: readonly DeckItem[]): GenieSnapshot => { const s = snapshots.get(items) ?? { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_shop', path: '/w/shop.example', name: 'shop.example' }, { id: 'ws_other', path: '/w/other.example', name: 'other.example' }] as never, deckItems: [...items] }; snapshots.set(items, s); return s; };
const open = async (route: string, items: readonly DeckItem[], alerts: readonly DeckItem[] = []) => {
    await act(async () => { root.render(<Window route={route} snapshot={snapshotOf(items)} alerts={alerts} />); });
    // One card is drawn, the rest is counted (Tynn #1255): the list opened, to see which have a card.
    await act(async () => { host.querySelector<HTMLElement>('[data-toast-more]')?.click(); });
};
const drawnAs = (attr: string) => [...host.querySelectorAll(`[${attr}]`)].map((e) => e.getAttribute(attr)!.replace(/^alert:/, '')).sort();
const over = (): Cards => [drawnAs('data-approval-toast'), drawnAs('data-notice-toast'), drawnAs('data-alert-toast')];
const PAGE = `genie://councils/ui-kit/${REF}`, FILES_PAGE = 'genie://compliance?workspace=ws_shop';

describe('what is open on the page', () => {
    const three = [START, OTHER, MEMBER], doors = [MEMBER, NEXT_DOOR, START], both = [START, FILES], settings = [MEMBER, START];

    it('A PROPOSAL that is open has no card over it, and every other one keeps its card', async () => {
        for (const [route, left] of [['genie://dashboard', three], [PAGE, [OTHER, MEMBER]], ['genie://councils', three], [PAGE, [OTHER, MEMBER]], ['genie://dashboard', three]] as const) {
            await open(route, three);
            expect(over()[0], route).toEqual(ids(left));
        }
    });

    it('A COUNCIL that is open has no card for its suspended member; another council’s has', async () => {
        await open('genie://councils/ui-kit', doors);
        expect(over()[0]).toEqual(ids([NEXT_DOOR, START]));
        // Its settings show neither.
        await open('genie://councils/ui-kit/settings', settings);
        expect(over()[0]).toEqual(ids(settings));
    });

    it('BOTH PAGES keep their own item out of the stacks, and no other: a council’s proposal, and compliance files that wait', async () => {
        await open('genie://dashboard', both, both);
        // What has its approval card gets no small notice as well (Tynn #1316).
        expect(over()).toEqual([[START.id], [FILES.id], [FILES.id]]);
        await open(PAGE, both, both);
        expect(over()).toEqual([[], [FILES.id], [FILES.id]]);
        await open(FILES_PAGE, both, both);
        expect(over()).toEqual([[START.id], [], []]);
    });
});

/** One page, its item, its card, and what the page has of it. */
const PAGES = [
    { page: 'the councils page', route: PAGE, item: START, at: 0, on: '[data-council-decide]', unread: 'card' },
    { page: 'the compliance page', route: FILES_PAGE, item: FILES, at: 1, on: '[data-compliance-waiting]', unread: 'page' },
] as const;
describe.each(PAGES)('$page has an item only while it draws it', ({ route, item, at, on, unread }) => {
    const one = [item];
    /** Where the item is: on the page, on a card, on both or on neither. */
    const where = () => [host.querySelector(on) ? 'page' : null, over()[at].length ? (over()[at].join() === item.id ? 'card' : 'another card') : null].filter(Boolean).join('+') || 'nowhere';

    /** After a read that failed: a council's card is there, whatever the page still draws; compliance files stay on the page alone. */
    const notRead = (): void => { if (unread === 'card') expect(over()[at]).toEqual([item.id]); else expect(where()).toBe('page'); };

    // `unread`: a council's proposal is drawn once it is read. What compliance files wait for is the host's own item, drawn above
    // every tab of the page (Tynn #520): it needs no read, so it is there before one and when one fails.
    it('READING: its card stays until the page draws it, and is gone from then on', async () => {
        let read = (): void => {};
        answers.hold = new Promise((ok) => { read = ok; });
        await open('genie://dashboard', one);
        expect(where()).toBe('card');
        await open(route, one);
        expect(where()).toBe(unread);
        await act(async () => { read(); });
        expect(where()).toBe('page');
        // It is read again, and nothing moves meanwhile.
        let again = (): void => {};
        answers.hold = new Promise((ok) => { again = ok; });
        await news();
        expect(where()).toBe('page');
        await act(async () => { again(); });
        expect(where()).toBe('page');
    });

    it('A READ THAT FAILS keeps the card, and brings it back when the page had drawn it', async () => {
        answers.broken = true; answers.compliance = 'failed';
        await open(route, one);
        notRead();
        if (unread === 'page') expect(host.querySelector('[data-compliance-failed]')).not.toBeNull();
        answers.broken = false; answers.compliance = 'ready';
        await news();
        expect(where()).toBe('page');
        answers.broken = true; answers.compliance = 'failed';
        await news();
        notRead();
    });

    it('AN ITEM THAT COMES while the page is open is on the page, and it sounds once however it moves', async () => {
        const none: DeckItem[] = [];
        await open(route, none);
        expect(sounded).not.toHaveBeenCalled();
        await open(route, one);
        expect(where()).toBe('page');
        answers.broken = true; answers.compliance = 'failed';
        await news();
        notRead();
        answers.broken = false; answers.compliance = 'ready';
        await news();
        await open('genie://dashboard', one);
        expect(where()).toBe('card');
        expect(sounded).toHaveBeenCalledTimes(1);
    });
});

describe('a page without what the item is about', () => {
    it('A COUNCIL OR A PROPOSAL THAT IS NOT THERE, or councils that have stopped: the card stays', async () => {
        const one = [START];
        const gone: [string, () => void][] = [
            ['no such council', () => { answers.view = { ...answers.view!, councils: [] }; }], ['no such proposal', () => { answers.proposal = null; }], ['stopped', () => { answers.view = { ...answers.view!, stopped: 'It does not check out.' }; }],
        ];
        for (const [name, change] of gone) {
            fresh();
            await open(PAGE, one);
            await news();
            expect(over()[0], `${name}: before`).toEqual([]);
            change();
            await news();
            expect(over()[0], name).toEqual([START.id]);
        }
    });

    it('A WORKSPACE THAT IS NOT THE ONE: its files keep their card on another’s page', async () => {
        await open('genie://compliance?workspace=ws_other', [FILES]);
        expect(over()[1]).toEqual([FILES.id]);
    });
});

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
function fresh(): void { Object.assign(answers, { view: { stopped: null, cannot: null, councils: [council], agents: [], projects: [] }, proposal: { ...proposal, state: 'awaiting_owner', can: ['start', 'reject'] }, compliance: 'ready', broken: false, hold: null }); }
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

    it('A CARD THAT LEAVES DOES NOT MOVE THE PAGE (Tynn #1250): the room it had stays under what is scrolled to, and goes as the person scrolls', async () => {
        let resized = (): void => {}, height = 300;
        vi.stubGlobal('ResizeObserver', class { constructor(say: () => void) { resized = say; } observe() { resized(); } unobserve() {} disconnect() {} });
        const spy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height);
        try {
            const clear = () => host.style.getPropertyValue('--toast-clear'), room = () => Number.parseInt(clear() || '0', 10);
            await act(async () => { root.render(<><main style={{ overflowY: 'auto' }}><div>rows</div></main><ToastColumn>card</ToastColumn></>); });
            // A page of 1000 px and the room below it, seen through 400: scrolled to its end, over the cards.
            const main = host.querySelector('main')!, box = { top: 0, bottom: 400, left: 0, right: 400, width: 400, height: 400 } as DOMRect;
            Object.defineProperties(main, { clientHeight: { get: () => 400 }, scrollHeight: { get: () => 1000 + (main.hasAttribute('data-toast-room') ? room() : 0) } });
            main.getBoundingClientRect = () => box; host.querySelector('[data-toast-column]')!.getBoundingClientRect = () => box;
            resized();
            const to = (top: number) => { main.scrollTop = top; main.dispatchEvent(new Event('scroll')); };
            to(1000 + 332 - 400);
            height = 120; resized();
            expect(clear()).toBe('332px');
            height = 0; resized();
            expect(clear()).toBe('332px');
            // Up a little: what is no longer needed is given back, and nothing on the screen moves by it.
            to(800);
            expect(clear()).toBe('200px');
            // Another card needs less than that; a taller one more.
            height = 120; resized();
            expect(clear()).toBe('200px');
            height = 300; resized();
            expect(clear()).toBe('332px');
            height = 0; resized(); to(600);
            expect(clear()).toBe('');
        } finally { spy.mockRestore(); }
    });

    it('the councils page scrolls, so it is given that much below its content (toast-scrollers-1435), and there is always room above the cards', async () => {
        await show([]);
        expect(host.querySelector('[data-councils-scroll]')!.className).toMatch(/(^| )overflow-y-auto( |$)/);
        const column = (route: string, items = [START]) => window_(route, items).match(/<div[^>]*data-toast-column=""[^>]*>/)![0];
        expect(column('genie://councils/ui-kit')).toContain('max-h-[round(down,calc(50%+var(--toast-alert,0px)),var(--toast-px,1px))]');
        // On any page while an approval waits (Tynn #1255); a notice alone keeps the column's own height, which ends below the Dashboard's row of numbers (Tynn #1435).
        expect(column('genie://dashboard')).toContain('max-h-[round(down,calc(50%+var(--toast-alert,0px)),var(--toast-px,1px))]');
        expect(column('genie://dashboard', [FILES])).toContain('max-h-[round(down,calc(100%-9rem),var(--toast-px,1px))]');
    });
});
