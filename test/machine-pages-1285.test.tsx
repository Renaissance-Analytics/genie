// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtWork } from '../src/core/at-work.js';
import { marketplacePress, pressOfFeature } from '../src/core/feature-press.js';
import { hostDirectory } from '../src/core/host-directory.js';
import type { MarketplaceApi, MarketplaceReview, MarketplaceRow } from '../src/core/marketplace.js';
import type { PairRequest } from '../src/core/pair-confirm.js';
import type { StorageReport, StorageView } from '../src/core/workspace-storage.js';
import { marketplaceAtWork } from '../src/main/marketplace-at-work.js';
import { ConnectedHereBanner } from '../src/renderer/components/ConnectedHereBanner.js';
import { NO_ANSWER_MS, hostSays } from '../src/renderer/components/HostButton.js';
import { HostDirectoryScreen } from '../src/renderer/components/HostDirectoryScreen.js';
import { MarketplacePane } from '../src/renderer/components/MarketplacePane.js';
import { PairGuide } from '../src/renderer/components/PairGuide.js';
import { PairPrompt } from '../src/renderer/components/PairPrompt.js';
import { PluginsPage } from '../src/renderer/components/PluginsPage.js';
import { StoragePanel } from '../src/renderer/components/StoragePanel.js';
import type { ActOutcome, FeatureAction, FeatureData, RemoteSection } from '../src/renderer/features.js';

/**
 * THE MACHINE'S OTHER PAGES ANSWER AT EVERY BUTTON (Tynn #1285): the Marketplace, Plugins, pairing, who is connected, Storage and the
 * list of hosts. A press works until its answer, a no is said, a dialog closes with the yes, and other windows show the same work.
 */
let root: Root; let box: HTMLElement;
const says = (...asked: AtWork[]) => act(async () => { hostSays({ featuresAtWork: asked }); });
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { vi.useRealTimers(); await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); box.remove(); document.body.innerHTML = ''; });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const click = (selector: string) => { const el = find(selector); if (!el) throw new Error(`nothing to press: ${selector}`); return act(async () => { el.click(); }); };
/** [works, cannot be pressed]; `null`: it is not there. */
const state = (selector: string) => { const el = find(selector); return el === null ? null : [el.getAttribute('aria-busy') === 'true', el.disabled]; };
const WORKS = [true, true], FREE = [false, false], OFF = [false, true];
const NO = { ok: false, reason: 'The disk is full.' } as const;
function held() {
    const sent: FeatureAction[] = [], answers: ((r: ActOutcome) => void)[] = [];
    return { sent, onAction: (a: FeatureAction) => { sent.push(a); return new Promise<ActOutcome>((ok) => { answers.push(ok); }); }, answer: (r: ActOutcome) => act(async () => { answers.shift()!(r); }) };
}
/** An answer that is given when the test says so. */
function later<T>() { let yes!: (value: T) => void, no!: (error: Error) => void; const promise = new Promise<T>((a, b) => { yes = a; no = b; }); return { promise, yes: (value: T) => act(async () => { yes(value); }), no: (why: string) => act(async () => { no(new Error(why)); }) }; }

describe('the Marketplace', () => {
    const capabilities = { network: { hosts: [] }, genieApi: [] };
    const row = (id: string): MarketplaceRow => ({
        id, name: id, publisher: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', name: 'Example', verification: { method: 'domain', identity: 'publisher.example.org' } },
        version: { version: '1.1.0', digest: 'a'.repeat(64), key_id: `sha256:${'b'.repeat(64)}`, permissions: capabilities, file_count: 1, uncompressed_size: 1, published_at: '2026-11-08T12:00:00Z', download_url: 'https://example.org/x' },
        installedVersion: null, updateAvailable: false,
    });
    const review = (id: string): MarketplaceReview => ({ token: `token-${id}`, package: row(id), installedVersion: null, needsConsent: true, manifest: { id, name: id, version: '1.1.0', publisher: { name: 'Example', keyId: 'k' }, capabilities, panels: [], editors: [], mcpTools: [] } as unknown as MarketplaceReview['manifest'] });
    const A = 'org.example.a', B = 'org.example.b';
    const button = (action: string) => `[data-marketplace-action="${action}"]`;
    const of = (id: string) => `[data-marketplace-row="${id}"] [data-marketplace-action="install"]`;
    const page = async (over: Partial<MarketplaceApi> = {}) => {
        const api = { search: vi.fn(async () => ({ packages: [row(A), row(B)], nextCursor: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })), prepare: vi.fn(async (id: string) => review(id)), install: vi.fn(async () => ({ id: A, version: '1.1.0' })), discard: vi.fn(async () => {}), ...over };
        await draw(<MarketplacePane api={api as MarketplaceApi} />);
        return api;
    };
    it('the package’s own button works while it is downloaded, and while it is installed', async () => {
        const ready = later<MarketplaceReview>(), done = later<{ id: string; version: string }>();
        await page({ prepare: () => ready.promise, install: () => done.promise });
        await click(of(A));
        expect([state(of(A)), state(of(B))]).toEqual([WORKS, OFF]);
        await ready.yes(review(A));
        expect([state(of(A)), state(button('confirm'))]).toEqual([OFF, FREE]);
        await click(button('confirm'));
        expect([state(of(A)), state(of(B))]).toEqual([WORKS, OFF]);
        await done.yes({ id: A, version: '1.1.0' });
        expect(state(of(B))).toEqual(FREE);
    });
    it('a package another window installs works here too, and only that one', async () => {
        await page();
        await says(marketplacePress(A));
        expect([state(of(A)), state(of(B))]).toEqual([WORKS, FREE]);
    });
    it('Cancel works until the download is thrown away, and then the review closes', async () => {
        const gone = later<void>(); await page({ discard: () => gone.promise });
        await click(of(A)); await click(button('cancel'));
        expect(state(button('cancel'))).toEqual(WORKS);
        await gone.yes();
        expect([find('[data-marketplace-review]'), state(of(A))]).toEqual([null, FREE]);
    });
    it('Search, and Load more, each work for what they asked', async () => {
        const more = later<{ packages: MarketplaceRow[]; nextCursor: null }>(), first = { packages: [row(A)], nextCursor: '01ARZ3NDEKTSV4RRFFQ69G5FAV' };
        const search = vi.fn().mockResolvedValueOnce(first).mockReturnValueOnce(more.promise).mockReturnValue(new Promise(() => {}));
        await page({ search });
        await click(button('more'));
        expect([state(button('more')), state(button('search'))]).toEqual([WORKS, OFF]);
        await more.yes({ packages: [row(B)], nextCursor: null });
        await click(button('search'));
        expect([state(button('more')), state(button('search'))]).toEqual([null, WORKS]);
    });
    it('Retry of a search stays with its reason until the answer', async () => {
        const again = later<{ packages: MarketplaceRow[]; nextCursor: null }>();
        await page({ search: vi.fn().mockRejectedValueOnce(new Error('Not reached.')).mockReturnValueOnce(again.promise) });
        await click(button('retry-search'));
        expect([state(button('retry-search')), document.body.textContent?.includes('Not reached.')]).toEqual([WORKS, true]);
        await again.yes({ packages: [row(A)], nextCursor: null });
        expect([state(button('retry-search')), document.body.textContent?.includes('Not reached.')]).toEqual([null, false]);
    });
    it('the host lists a package for as long as it downloads or installs it, and names nothing of it', async () => {
        const on: string[] = [], log: string[] = [], api = { search: vi.fn(), prepare: vi.fn(async (id: string) => { log.push(`prepare ${on.length}`); return review(id); }), install: vi.fn(async () => { log.push(`install ${on.length}`); return { id: A, version: '1.1.0' }; }), discard: vi.fn(async () => {}) };
        const seen: AtWork[] = [];
        const listed = marketplaceAtWork(api as unknown as MarketplaceApi, async (work, run) => { seen.push(work); on.push(work.of); try { return await run(); } finally { on.pop(); } });
        const { token } = await listed.prepare(A, '1.1.0');
        expect(on).toEqual([]);
        await listed.install(token, true);
        expect([log, on, seen]).toEqual([['prepare 1', 'install 1'], [], [marketplacePress(A), marketplacePress(A)]]);
        expect(JSON.stringify(seen)).not.toContain('example');
        await expect(listed.install('no-such-token', true)).resolves.toEqual({ id: A, version: '1.1.0' });
        await listed.discard(token);
        expect([api.discard.mock.calls, seen.length]).toEqual([[[token]], 2]);
    });
});

describe('Plugins', () => {
    type Plugins = NonNullable<FeatureData['plugins']>;
    const entry = { id: 'com.example.local', folder: 'local', name: 'Local', version: '0.1.0', state: 'enabled', label: 'Unverified', reason: null, publisher: 'Me', unverified: true, networkHosts: ['api.example.com'], networkAllowed: false } as unknown as Plugins['entries'][number];
    const page = (onAction: (a: FeatureAction) => Promise<ActOutcome>, over: Partial<Plugins> = {}) => draw(<PluginsPage plugins={{ dir: '/plugins', publisherChecksOff: false, panels: [], entries: [entry], ...over } as Plugins} onAction={onAction} />);
    const ALLOW = '[data-action="plugin-allow-network"]', SWITCH = '[data-plugin-switch] button', CONFIRM = '[data-action="publisher-checks-off-confirm"]';
    it('its switch says Saving, shows what the host has, and keeps no other button off', async () => {
        const h = held(); await page(h.onAction);
        await click(SWITCH);
        expect([find(SWITCH)?.getAttribute('aria-checked'), find('[data-choice-saving]')?.textContent, state(ALLOW)]).toEqual(['true', 'Saving…', FREE]);
        await click(ALLOW);
        expect([h.sent.map((a) => a.kind), state(ALLOW)]).toEqual([['plugins.setEnabled', 'plugins.setNetworkAllowed'], WORKS]);
        await h.answer({ ok: true }); await h.answer({ ok: true });
    });
    it('what another window changes is under way here', async () => {
        await page(held().onAction);
        await says(pressOfFeature({ kind: 'plugins.setEnabled', id: entry.id, enabled: false }), pressOfFeature({ kind: 'plugins.setNetworkAllowed', id: entry.id, allowed: true }));
        expect([find('[data-choice-saving]') !== null, state(ALLOW)]).toEqual([true, WORKS]);
    });
    it('Retry works with its reason beside it, until the answer', async () => {
        const h = held(); await page(h.onAction);
        await click(ALLOW); await h.answer(NO);
        await click('[data-action="package-retry"]');
        expect([state('[data-action="package-retry"]'), find('[data-package-problem]')?.textContent?.includes(NO.reason)]).toEqual([WORKS, true]);
        await h.answer({ ok: true });
        expect(find('[data-package-problem]')).toBeNull();
    });
    it('Turn off publisher checks: the question closes with the yes, and a no is said in it', async () => {
        const h = held(); await page(h.onAction);
        await click('[data-publisher-checks] button'); await click(CONFIRM);
        expect(state(CONFIRM)).toEqual(WORKS);
        await h.answer(NO);
        expect([state(CONFIRM), find('[data-action-refused]')?.textContent]).toEqual([FREE, NO.reason]);
        await click(CONFIRM); await h.answer({ ok: true });
        expect([find(CONFIRM), h.sent.length]).toEqual([null, 2]);
    });
});

const REMOTE: RemoteSection & { url: string } = { host: 'studio', url: 'ws://studio.example.ts.net:7421/genie', unavailable: null, locked: false, pin: null, devices: [], connections: [], enabled: true, firewall: false };

describe('pairing', () => {
    const NOW = 1_800_000_000_000;
    const request = { id: 'pair_1', label: 'Pixel 7', from: '192.0.2.9', host: 'studio', replaces: null, raisedAt: NOW, expiresAt: NOW + 120_000 } as PairRequest;
    const guide = (onAction: (a: FeatureAction) => Promise<ActOutcome>, over: Partial<RemoteSection> = {}) => draw(<PairGuide remote={{ ...REMOTE, ...over } as RemoteSection & { url: string }} pairUrl="https://example.org/pair" now={NOW} onAction={onAction} button="" />);
    const NEXT = '[data-action="pair-next"]', NEW = '[data-action="new-pin"]', PAIR = '[data-action="pair-device"]';
    it('Next works until the PIN is there; a no leaves the step where it is, and says why', async () => {
        const h = held(); await guide(h.onAction);
        await click(PAIR); await click(NEXT);
        expect(state(NEXT)).toEqual(WORKS);
        await h.answer(NO);
        expect([state(NEXT), find('[data-action-refused]')?.textContent]).toEqual([FREE, NO.reason]);
        await click(NEXT); await h.answer({ ok: true });
        expect(find(NEXT)).toBeNull();
    });
    it('Pair a device and New PIN work too, wherever it was asked', async () => {
        const h = held(); await guide(h.onAction, { pinEnded: { reason: 'expired', at: NOW }, devices: [{ id: 'dev_1', label: 'phone', pairedAt: 't', lastSeenAt: 't', expiresAt: new Date(NOW).toISOString() }] } as unknown as Partial<RemoteSection>);
        expect([state(PAIR), state(NEW)]).toEqual([FREE, FREE]);
        await click(NEW);
        expect([h.sent, state(NEW)]).toEqual([[{ kind: 'remote.issuePin' }], WORKS]);
        await h.answer({ ok: true });
        await says(pressOfFeature({ kind: 'remote.issuePin' }));
        expect([state(PAIR), state(NEW)]).toEqual([WORKS, WORKS]);
    });
    const ALLOW = '[data-action="allow-pair"]', DENY = '[data-action="deny-pair"]';
    const prompt = (onAnswer: () => Promise<unknown>) => draw(<PairPrompt requests={[request]} now={NOW} onAnswer={onAnswer} />);
    it('an answer the host refuses is said, whichever way it says no', async () => {
        await prompt(async () => NO);
        await click(ALLOW);
        expect([find('[data-pair-failed]')?.textContent?.includes(NO.reason), state(ALLOW), state(DENY)]).toEqual([true, FREE, FREE]);
    });
    it('answered in another window, neither can be pressed here', async () => {
        await prompt(async () => {});
        await says(pressOfFeature({ kind: 'remote.answerPair', id: request.id, allow: true }));
        expect([find(ALLOW)?.disabled, find(DENY)?.disabled]).toEqual([true, true]);
    });
    it('taken by the host, it stays off until the question leaves', async () => {
        await prompt(async () => {}); await click(DENY);
        expect([find(DENY)?.textContent, find(ALLOW)?.disabled]).toEqual(['Denying…', true]);
    });
    it('with no answer for 30 s it says so, and can be answered again', async () => {
        vi.useFakeTimers();
        const never = later<unknown>();
        await prompt(() => never.promise); await click(ALLOW);
        await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([find('[data-pair-late]') !== null, find(ALLOW)?.disabled, find(DENY)?.disabled]).toEqual([true, false, false]);
        await never.no('The connection closed.');
    });
    const left = (onAnswer: (id: string, allow: boolean) => Promise<unknown>) => draw(<PairPrompt requests={[]} now={NOW} onAnswer={onAnswer} />);
    const said = () => find('[data-pair-outcome]')?.getAttribute('data-pair-outcome') ?? null;
    it.each(['its answer comes first', 'the question leaves first'])('Allow is late, Deny is pressed, and the host took the Allow: it says paired (%s)', async (order) => {
        vi.useFakeTimers();
        const yes = later<unknown>(), no = later<unknown>(), onAnswer = (_id: string, allow: boolean) => (allow ? yes.promise : no.promise);
        await draw(<PairPrompt requests={[request]} now={NOW} onAnswer={onAnswer} />);
        await click(ALLOW); await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); }); await click(DENY);
        if (order === 'its answer comes first') await yes.yes({}); else { await left(onAnswer); expect(said()).toBeNull(); await yes.yes({}); }
        await no.no('that pairing request is no longer waiting');
        await left(onAnswer);
        expect(said()).toBe('allowed');
    });
    it('CONTROL: it leaves, and the answer that was on its way is refused: the device went away', async () => {
        const no = later<unknown>(), onAnswer = () => no.promise;
        await draw(<PairPrompt requests={[request]} now={NOW} onAnswer={onAnswer} />); await click(ALLOW);
        await left(onAnswer); await no.no('that pairing request is no longer waiting');
        expect(said()).toBe('gone');
    });
});

describe('who is connected', () => {
    const conn = (id: string, label: string, agentMail?: boolean) => ({ id, label, isOwner: true, workspaceId: null, driving: false, ...(agentMail === undefined ? {} : { agentMail }) }) as RemoteSection['connections'][number];
    const bar = (onAction: (a: FeatureAction) => Promise<ActOutcome>, over: Partial<RemoteSection> = {}) => draw(<ConnectedHereBanner remote={{ ...REMOTE, connections: [conn('c1', 'Work laptop', true), conn('c2', 'Work laptop', true)], ...over }} onAction={onAction} onNavigate={() => {}} />);
    const LOCK = '[data-action="connected-here-lock"]', UNLOCK = '[data-action="connected-here-unlock"]';
    it('Lock and Unlock work until the answer, and say why not', async () => {
        const h = held(); await bar(h.onAction);
        await click(LOCK); expect(state(LOCK)).toEqual(WORKS);
        await h.answer(NO); expect(find('[data-action-refused]')?.textContent).toBe(NO.reason);
        await bar(h.onAction, { locked: true }); await click(UNLOCK); expect(state(UNLOCK)).toEqual(WORKS);
        await h.answer({ ok: true });
    });
    it('what someone may do is saved while the host takes it, and Lock can be pressed meanwhile', async () => {
        const h = held(); await bar(h.onAction);
        const view = [...document.querySelectorAll<HTMLElement>('[data-connected-mode="Work laptop"] button, [data-connected-mode="Work laptop"] [role="radio"]')].find((e) => e.textContent?.trim() === 'View');
        await act(async () => { view!.click(); });
        expect([h.sent, find('[data-choice-saving]') !== null, state(LOCK)]).toEqual([[{ kind: 'remote.setMode', label: 'Work laptop', mode: 'view' }], true, FREE]);
        await h.answer({ ok: true });
    });
    it('Agent mail is set for each of their windows in turn, and stops at the first no', async () => {
        const h = held(); await bar(h.onAction);
        await click('[data-connected-mail] button');
        expect(h.sent).toEqual([{ kind: 'remote.setAgentMail', id: 'c1', on: false }]);
        await h.answer(NO);
        expect([h.sent.length, find('[data-action-refused]')?.textContent]).toEqual([1, NO.reason]);
    });
});

describe('Storage', () => {
    const report = {
        measuredAt: Date.now(), truncated: false, totals: { repos: 0, worktrees: 2, 'ci-artifacts': 0, 'chat-files': 0, dirty: 0, trash: 1 }, reclaimableBytes: 2,
        items: ['a', 'b'].map((n) => ({ id: `worktrees:wt/${n}`, category: 'worktrees', label: `wt/${n}`, rel: `wt/${n}`, bytes: 1, files: 1, truncated: false, reclaimable: true, refusal: null, state: 'merged', newest: 1 })),
        trash: [{ id: 'old', origin: { kind: 'unknown', name: 'old' }, movedAt: null, bytes: 1 }],
    } as unknown as StorageReport;
    const tab = (onAction: (a: FeatureAction) => Promise<ActOutcome>, over: Partial<StorageView> = {}) => draw(<StoragePanel workspaceId="ws1" view={{ measuring: false, report, error: null, outcome: null, ...over }} onAction={onAction} />);
    const MEASURE = '[data-action="storage-measure"]', item = (n: string) => `[data-action="storage-trash"][data-item="worktrees:wt/${n}"]`;
    it('the row that was pressed works, and the others can be pressed', async () => {
        const h = held(); await tab(h.onAction);
        await click(item('a'));
        expect([state(item('a')), state(item('b'))]).toEqual([WORKS, FREE]);
    });
    it('Measure again works for as long as the host measures', async () => {
        const h = held(); await tab(h.onAction);
        await click(MEASURE); await h.answer({ ok: true }); await tab(h.onAction, { measuring: true });
        expect(state(MEASURE)).toEqual(WORKS);
        await tab(h.onAction); expect(state(MEASURE)).toEqual(FREE);
    });
    it.each([['cleanup', 'cleanup-confirm'], ['empty-trash', 'empty-confirm']])('%s: the question stays until the yes, and with a no', async (opens, confirms) => {
        const h = held(), CONFIRM = `[data-action="storage-${confirms}"]`; await tab(h.onAction);
        await click(`[data-action="storage-${opens}"]`); await click(CONFIRM);
        expect(state(CONFIRM)).toEqual(WORKS);
        await h.answer(NO);
        expect([state(CONFIRM), find('[data-storage-refusal]')?.textContent]).toEqual([FREE, NO.reason]);
        await click(CONFIRM); await h.answer({ ok: true });
        expect([find(CONFIRM), find('[data-storage-refusal]')]).toEqual([null, null]);
    });
});

describe('the list of hosts', () => {
    const view = hostDirectory({ profile: 'both', local: { kind: 'failed', reason: 'It ended at once.' }, paired: [], launcher: false });
    it('each button works from its press, and a window that cannot be asked is said', async () => {
        const asked = later<void>(), sent: string[] = [];
        await draw(<HostDirectoryScreen view={view} busy={null} onAction={(a) => { sent.push(a); return asked.promise; }} />);
        const kind = view.hosts[0]!.action!.kind;
        await click(`[data-action="${kind}"]`);
        expect([sent, state(`[data-action="${kind}"]`)]).toEqual([[kind], WORKS]);
        await asked.no('Genie is closing.');
        expect([state(`[data-action="${kind}"]`), find('[data-action-refused]')?.textContent]).toEqual([FREE, 'Genie is closing.']);
        await click('[data-action="add-host"]');
        expect(sent).toEqual([kind, 'add-host']);
    });
});
