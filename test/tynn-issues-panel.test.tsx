import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseIssueQueue, performIssueAction, type IssueOp } from '../src/core/tynn-issues.js';
import { TRIAGE_LOOK, TynnIssuesPanel } from '../src/renderer/components/TynnIssuesPanel.js';
import { ICON_NAMES } from '../src/renderer/icons.js';
import { ISSUE_TYPE_LOOK } from '../src/core/tynn-issues.js';
import { Button } from '@particle-academy/react-fancy';
import { markupText } from './helpers/markup-text.js';

/**
 * THE TYNN TAB'S ISSUES LOOK AND BEHAVE LIKE tynn.ai's ISSUES PAGE (genie#1295 row I1).
 *
 * tynn.ai: status tabs (Open first), a source filter (Any source / From people), a search; a grid of cards, each with its
 * number, title, a short body, its type (icon, the type's colour on the card's edge), who raised it, its GitHub repo and
 * number, and its status when it is not open; "No issues match" when nothing does; a New issue button; an issue opens
 * into its form, with its triage (Propose a Slice on a release, Spike, Correction, Discard, Resolve: what Tynn's row names,
 * for a person who may triage) and the links back to what it became; Delete only on an open issue. Genie's
 * rules on top (the owner): icons over words, named for a screen reader; every action a real button that says it is
 * running, then that it worked, or Tynn's reason with Retry; a live icon while it follows Tynn.
 */
const issue = (over: Record<string, unknown> = {}) => ({
    id: 'i1', issue_number: 7, title: 'Dark <mode>', description: 'Please **bold**', status: 'open', type: 'fix', priority: 'normal',
    source: 'issue', context_url: null, from: 'Ada', release_number: null, feature_ids: [], solutions: [],
    actions: ['propose', 'spike', 'correction', 'discard', 'resolve'], links: [], slices: [], spike_group: null,
    github: null, created_at: '2026-10-31T10:00:00+00:00', ...over,
});
const SLICE = { kind: 'slice', number: 12, title: 'Theme toggle', url: 'https://tynn.ai/slice/01S' };
const GROUP = { kind: 'spike_group', number: 3, title: 'Can we theme it?', url: 'https://tynn.ai/p/x/spikes?group=3' };
const QUEUE = (over: Record<string, unknown> = {}) => parseIssueQueue({
    project_id: 'p1', cursor: 'c1',
    issues: [
        issue(),
        issue({ id: 'i2', issue_number: 6, title: 'Slow export', type: 'enhancement', from: null, source: 'github', github: { repo: 'acme/app', number: 42, url: 'https://github.com/acme/app/issues/42', state: 'open' } }),
        issue({ id: 'i3', issue_number: 5, title: 'Old', status: 'resolved', actions: [] }),
        issue({ id: 'i4', issue_number: 4, title: 'Themes', status: 'proposed', release_number: '0.4', actions: ['propose'], links: [SLICE, GROUP], slices: [SLICE], spike_group: GROUP }),
    ],
    filters: { status: 'open', source: null, q: '' },
    statuses: ['open', 'proposed', 'spiked', 'correction', 'discarded', 'resolved'],
    features: [{ id: 'f1', title: 'Theming', slug: 'theming' }],
    triage_releases: [{ id: 'r1', number: '0.4', title: 'Now', status: 'active' }, { id: 'r2', number: '0.3', title: 'Then', status: 'accepted' }],
    can_triage: true,
    ...over,
})!;
const noop = () => {};
/** The disabled ATTRIBUTE (the class list always carries `disabled:opacity-50`, so a substring check proves nothing). */
const DISABLED = /\sdisabled(?:=""|\s|>|\/)/;
const render = (props: Partial<Parameters<typeof TynnIssuesPanel>[0]> = {}) =>
    renderToStaticMarkup(<TynnIssuesPanel state={{ state: 'ready', view: QUEUE() }} onFilters={noop} onAction={noop} {...props} />);
const tag = (html: string, attr: string) => html.match(new RegExp(`<[^>]*${attr}[^>]*>`))?.[0] ?? '';
/** The element whose opening tag carries `attr`, with what it holds (to the first closing tag of that name). */
function el(html: string, attr: string): string {
    const open = tag(html, attr);
    if (open === '') return '';
    const name = open.slice(1).split(/[ >]/)[0]!;
    const start = html.indexOf(open);
    const end = html.indexOf(`</${name}>`, start);
    return end < 0 ? open : html.slice(start, end + name.length + 3);
}

describe('the queue\'s toolbar', () => {
    it('has tynn.ai\'s status tabs in tynn.ai\'s order, Open pressed first', () => {
        const html = render();
        const order = ['open', 'proposed', 'spiked', 'correction', 'discarded', 'resolved', 'all'].map((s) => html.indexOf(`data-issues-status="${s}"`));
        expect(html).not.toMatch(/data-issues-status="converted"/);
        expect(order.every((i) => i >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        expect(tag(html, 'data-issues-status="open"')).toContain('aria-pressed="true"');
        expect(tag(html, 'data-issues-status="all"')).toContain('aria-pressed="false"');
    });

    it('has the source filter (Any source / From people) and a search', () => {
        const html = render();
        expect(tag(html, 'data-issues-source="any"')).toContain('aria-pressed="true"');
        expect(tag(html, 'data-issues-source="feedback"')).toMatch(/aria-label="From people"/);
        expect(html).toMatch(/<input[^>]*aria-label="Search issues"/);
    });

    it('offers a New issue button, an icon named for a screen reader', () => {
        expect(tag(render(), 'data-issues-new')).toMatch(/aria-label="New issue"/);
    });
});

describe('the cards', () => {
    it('show the number, the title as text (never markup), who raised it, the type as an icon, GitHub, and a closed status', () => {
        const html = render();
        expect(html).toContain('#7');
        expect(html).toContain('Dark &lt;mode&gt;');
        expect(html).toContain('Ada');
        expect(tag(html, 'data-issue-type="fix"')).toMatch(/aria-label="Fix"/);
        expect(html).toContain('acme/app#42');
        expect(el(html, 'data-issue-status-chip="resolved"')).toMatch(/Resolved/);
        // An open card says nothing about its status; no submitter is a blank, never an invented name.
        expect(html).not.toMatch(/data-issue-status-chip="open"/);
        expect(el(html, 'data-issue-status-chip="proposed"')).toMatch(/Proposed/);
    });

    it('say what an issue became (its Slices, its Spike group), as words on the card — the links are in its form', () => {
        const card = el(render(), 'data-issue-card="i4"');
        expect(card).toMatch(/data-issue-became=""/);
        expect(card).toContain('Slice #12');
        expect(card).toContain('Spike group #3');
        expect(el(render(), 'data-issue-card="i1"')).not.toMatch(/data-issue-became/);
    });

    it('colour the card\'s edge by its type, as tynn.ai does', () => {
        expect(tag(render(), 'data-issue-card="i1"')).toMatch(/border-left-color:var\(--rose-500\)/);
    });

    it('say "No issues match" when nothing does, and offer a new issue', () => {
        const html = render({ state: { state: 'ready', view: QUEUE({ issues: [] }) } });
        expect(html).toContain('No issues match');
        expect(html).toMatch(/data-issues-empty/);
    });

    it('register every type\'s icon (an unregistered name is a blank)', () => {
        for (const look of Object.values(ISSUE_TYPE_LOOK)) expect(ICON_NAMES).toContain(look.icon);
    });

    it('register every triage action\'s icon, and name one for each action the door has', () => {
        expect(Object.keys(TRIAGE_LOOK)).toEqual(['issue.propose', 'issue.spike', 'issue.correction', 'issue.discard', 'issue.resolve']);
        for (const look of Object.values(TRIAGE_LOOK)) expect(ICON_NAMES).toContain(look.icon);
        expect(ICON_NAMES).toContain('link');
    });
});

describe('an open issue', () => {
    const TRIAGE = ['propose', 'spike', 'correction', 'discard', 'resolve'];

    it('opens into its form with who raised it, and the triage buttons for a person who may triage, in the door\'s order', () => {
        const html = render({ open: 'i1' });
        expect(html).toMatch(/data-issue-form="i1"/);
        expect(html).toContain('Raised by Ada');
        const at = [...TRIAGE, 'delete'].map((a) => html.indexOf(`data-issue-action="${a}"`));
        expect(at.every((i) => i >= 0)).toBe(true);
        expect([...at.slice(0, 5)].sort((a, b) => a - b)).toEqual(at.slice(0, 5));
        expect(tag(html, 'data-issue-action="propose"')).toMatch(/aria-label="Propose a Slice"/);
        expect(tag(html, 'data-issue-action="spike"')).toMatch(/aria-label="Open a Spike group"/);
        expect(tag(html, 'data-issue-action="correction"')).toMatch(/aria-label="Record a correction"/);
        expect(tag(html, 'data-issue-action="resolve"')).toMatch(/aria-label="Resolve"/);
        expect(html).not.toMatch(/data-issue-action="convert"|Convert to a story/);
    });

    it('each triage verb shows its icon AND a word, in a row of its own; Delete stands apart on the right, a danger icon, away from Save (review of shots 02/03, 2026-12-13)', () => {
        const html = render({ open: 'i1' });
        const words: Record<string, string> = { propose: 'Slice', spike: 'Spike', correction: 'Correction', discard: 'Discard', resolve: 'Resolve' };
        const row = el(html, 'data-issue-triage-row=""');
        expect(row).not.toBe('');
        for (const [a, word] of Object.entries(words)) {
            const button = el(html, `data-issue-action="${a}"`);
            expect(button).toMatch(/data-react-fancy-icon/);
            // Visible text, not only an aria-label: the word is the button's own text.
            expect(markupText(button).trim()).toBe(word);
            expect(row).toContain(`data-issue-action="${a}"`);
        }
        // Delete is not a triage verb: outside the triage row, in its own danger spot after Save, icon only with a label.
        expect(row).not.toContain('data-issue-action="delete"');
        const danger = el(html, 'data-issue-danger=""');
        expect(danger).toContain('data-issue-action="delete"');
        expect(tag(html, 'data-issue-action="delete"')).toMatch(/aria-label="Delete this issue"/);
        expect(markupText(el(html, 'data-issue-action="delete"')).trim()).toBe('');
        expect(html.indexOf('data-issue-action="save"')).toBeLessThan(html.indexOf('data-issue-danger=""'));
        expect(danger).toMatch(/ml-auto/);
    });

    it('has no triage buttons and no Save for a person who may not triage', () => {
        const html = render({ open: 'i1', state: { state: 'ready', view: QUEUE({ can_triage: false }) } });
        for (const a of [...TRIAGE, 'delete', 'save']) expect(html).not.toMatch(new RegExp(`data-issue-action="${a}"`));
    });

    it('has no triage buttons on a closed issue', () => {
        const html = render({ open: 'i3' });
        for (const a of [...TRIAGE, 'delete']) expect(html).not.toMatch(new RegExp(`data-issue-action="${a}"`));
    });

    it('offers a proposed issue another Slice and nothing else, and shows what it became as links back', () => {
        const html = render({ open: 'i4' });
        expect(html).toMatch(/data-issue-action="propose"/);
        for (const a of ['spike', 'correction', 'discard', 'resolve', 'delete']) expect(html).not.toMatch(new RegExp(`data-issue-action="${a}"`));
        expect(html).toContain('on release 0.4');
        const slice = el(html, 'data-issue-link="slice"');
        expect(slice).toMatch(/href="https:\/\/tynn\.ai\/slice\/01S"/);
        expect(slice).toMatch(/target="_blank"/);
        expect(slice).toContain('Slice #12');
        expect(slice).toContain('Theme toggle');
        expect(el(html, 'data-issue-link="spike_group"')).toMatch(/href="https:\/\/tynn\.ai\/p\/x\/spikes\?group=3"/);
        // Its text is never copied: the link carries the Slice's title, not the issue's body.
        expect(el(html, 'data-issue-links')).not.toContain('Please');
    });

    it('proposes a Slice on a release chosen from the active and accepted ones', () => {
        const html = render({ open: 'i1', triaging: 'issue.propose' });
        const form = el(html, 'data-issue-triage-form="issue.propose"');
        expect(form).toMatch(/<select[^>]*aria-label="Release"/);
        expect(form).toMatch(/<option value="r1" selected[^>]*>v0\.4 Now \(active\)/);
        expect(form).toMatch(/<option value="r2"[^>]*>v0\.3 Then \(accepted\)/);
        expect(form).toMatch(/<input[^>]*aria-label="Slice title \(optional\)"/);
        expect(tag(html, 'data-issue-confirm-triage="issue.propose"')).not.toMatch(DISABLED);
    });

    it('says there is no release to propose on, and offers no Propose, when Tynn lists none', () => {
        const html = render({ open: 'i1', triaging: 'issue.propose', state: { state: 'ready', view: QUEUE({ triage_releases: [] }) } });
        expect(html).toContain('No active or accepted release to propose a Slice on.');
        expect(tag(html, 'data-issue-confirm-triage="issue.propose"')).toMatch(DISABLED);
    });

    it('opens a Spike group with its question, success boundary, baseline, representative data, time-box and release', () => {
        const form = el(render({ open: 'i1', triaging: 'issue.spike' }), 'data-issue-triage-form="issue.spike"');
        for (const label of ['Question', 'Success boundary', 'Baseline', 'Representative data', 'Time-box ends']) expect(form).toMatch(new RegExp(`aria-label="${label}"`));
        expect(form).toMatch(/<select[^>]*aria-label="Release \(optional\)"/);
    });

    it('records a correction on a Slice with a claim, and cannot send one without both', () => {
        const html = render({ open: 'i1', triaging: 'issue.correction' });
        const form = el(html, 'data-issue-triage-form="issue.correction"');
        expect(form).toMatch(/<input[^>]*aria-label="Slice \(number or id\)"/);
        expect(form).toMatch(/<textarea[^>]*aria-label="Claim"/);
        expect(form).toMatch(/<input[^>]*aria-label="Scope \(optional\)"/);
        expect(tag(html, 'data-issue-confirm-triage="issue.correction"')).toMatch(DISABLED);
    });

    it('stays on a triaged issue as Tynn answered it, showing what it became, when the queue\'s filters no longer hold it', () => {
        const answered = parseIssueQueue({ project_id: 'p1', cursor: 'c', filters: {}, issues: [issue({ id: 'i9', issue_number: 9, status: 'proposed', actions: ['propose'], links: [SLICE], slices: [SLICE] })] })!.issues[0]!;
        const html = render({ open: 'i9', held: answered });
        expect(html).toMatch(/data-issue-form="i9"/);
        expect(el(html, 'data-issue-link="slice"')).toContain('Slice #12');
        // Held is only for the issue that is open.
        expect(render({ open: 'nope', held: answered })).toContain('This issue may have been deleted.');
    });

    it('says an issue that is gone is gone', () => {
        expect(render({ open: 'nope' })).toContain('This issue may have been deleted.');
    });

    it('asks for a reason before it resolves or discards', () => {
        const html = render({ open: 'i1', triaging: 'issue.discard' });
        expect(html).toMatch(/<textarea[^>]*aria-label="Why is this not being done\?"/);
        expect(tag(html, 'data-issue-confirm-triage="issue.discard"')).toMatch(DISABLED);
        expect(render({ open: 'i1', triaging: 'issue.resolve' })).toMatch(/<textarea[^>]*aria-label="How was this dealt with\?"/);
    });
});

describe('a new issue', () => {
    it('opens the web form with its defaults: enhancement, normal, the features to tick', () => {
        const html = render({ open: 'new' });
        expect(html).toMatch(/data-issue-form="new"/);
        expect(html).toMatch(/<select[^>]*aria-label="Type"[\s\S]*?<option value="enhancement" selected/);
        expect(html).toMatch(/<select[^>]*aria-label="Priority"[\s\S]*?<option value="normal" selected/);
        expect(html).toContain('Theming');
        expect(el(html, 'data-issue-action="create"')).toMatch(/Raise issue/);
    });
});

describe('every action says what it is doing', () => {
    it('running, then done — or Tynn\'s reason with Retry', async () => {
        const ops: IssueOp[] = [];
        const ok = await performIssueAction({ act: async () => ({ ok: true, issue: null }) }, 'w1', { action: 'issue.delete', issueId: 'i1' }, (op) => ops.push(op));
        expect(ok.ok).toBe(true);
        expect(ops).toEqual([{ action: 'issue.delete', phase: 'running' }, { action: 'issue.delete', phase: 'done' }]);

        ops.length = 0;
        await performIssueAction({ act: async () => ({ ok: false, state: 'transition-refused', reason: 'Issue #5 is already resolved: it takes no more triage.' }) }, 'w1', { action: 'issue.resolve', issueId: 'i3', body: { reason: 'x' } }, (op) => ops.push(op));
        expect(ops.at(-1)).toEqual({ action: 'issue.resolve', phase: 'failed', reason: 'Issue #5 is already resolved: it takes no more triage.' });

        const failed = render({ open: 'i1', op: { action: 'issue.propose', phase: 'failed', reason: 'The release id field is required.' }, onRetry: noop });
        expect(failed).toContain('The release id field is required.');
        expect(el(failed, 'data-issue-retry')).toMatch(/Retry/);
        const running = render({ open: 'i1', triaging: 'issue.propose', op: { action: 'issue.propose', phase: 'running' } });
        expect(running).toContain('Proposing a Slice…');
        expect(tag(running, 'data-issue-action="propose"')).toMatch(DISABLED);
        expect(tag(running, 'data-issue-confirm-triage="issue.propose"')).toMatch(DISABLED);
    });
});

describe('the states with nothing to show, and live', () => {
    it('says why there is no queue', () => {
        expect(render({ state: { state: 'loading' } })).toContain('Reading Tynn…');
        expect(render({ state: { state: 'not-linked' } })).toContain('This workspace has no Tynn project.');
        expect(render({ state: { state: 'signed-out', reason: 'Sign in to Tynn again.' } })).toContain('Sign in to Tynn again.');
    });

    it('shows a live icon while it follows Tynn, and reconnecting while the link is down', () => {
        expect(tag(render({ live: 'live' }), 'data-tynn-live')).toMatch(/aria-label="Live: following Tynn"/);
        expect(tag(render({ live: 'reconnecting' }), 'data-tynn-live')).toMatch(/aria-label="Reconnecting to Tynn"/);
    });
});

describe('the tab\'s nav', () => {
    it('lists Issues in tynn.ai\'s place (before the board) with tynn.ai\'s icon', async () => {
        const { TYNN_SECTIONS } = await import('../src/core/tynn-pages.js');
        const ids = TYNN_SECTIONS.map((s) => s.id);
        expect(ids.indexOf('issues')).toBeGreaterThanOrEqual(0);
        expect(ids.indexOf('issues')).toBeLessThan(ids.indexOf('board'));
        expect(TYNN_SECTIONS.find((s) => s.id === 'issues')).toMatchObject({ icon: 'sparkles', label: 'Issues' });
    });

    it('offers Issues only where the window can reach it', async () => {
        const { TynnSectionNav } = await import('../src/renderer/components/TynnTab.js');
        expect(renderToStaticMarkup(<TynnSectionNav current="board" onSection={noop} />)).toMatch(/aria-label="Issues"/);
        const without = renderToStaticMarkup(<TynnSectionNav current="board" onSection={noop} offered={['board']} />);
        expect(without).not.toMatch(/aria-label="Issues"/);
        expect(without).toMatch(/aria-label="Board"/);
    });

    it('opens the Issues page from the tab when the window has an Issues host', async () => {
        const { TynnTab } = await import('../src/renderer/components/TynnTab.js');
        const board = { read: async () => ({ ok: false as const, state: 'error' as const, reason: 'x' }), act: async () => ({ ok: true as const }), page: async () => ({ ok: false as const, state: 'error' as const, reason: 'x' }) };
        const issues = { read: async () => ({ ok: false as const, state: 'error' as const, reason: 'x' }), act: async () => ({ ok: true as const, issue: null }) };
        const html = renderToStaticMarkup(<TynnTab workspaceId="w1" host={board as never} issues={issues} initialSection="issues" />);
        expect(html).toMatch(/data-tynn-issues-state="loading"/);
        expect(html).toMatch(/data-tynn-section="issues"[^>]*aria-current="page"|aria-current="page"[^>]*data-tynn-section="issues"/);
    });
});

describe('a button that can be pressed looks like one (Tynn #1720)', () => {
    /** The classes that paint: backgrounds, text colours and borders, at any state or look; sizes are left out. */
    const paint = (html: string) => (html.match(/class="([^"]*)"/)?.[1] ?? '').split(/[ ]+/)
        .filter((c) => /^(?:[a-z-]+:)*(?:bg|text|border)-/.test(c) && !/text-(?:[[][0-9]|xs|sm|base|left|center)/.test(c)).sort();
    const violet = paint(renderToStaticMarkup(<Button color="violet" size="sm">send</Button>));

    it.each([
        ['Save', 'data-issue-action="save"', { open: 'i1' }],
        ['Open Spike group', 'data-issue-confirm-triage="issue.spike"', { open: 'i1', triaging: 'issue.spike' }],
        ['Discard', 'data-issue-confirm-triage="issue.discard"', { open: 'i1', triaging: 'issue.discard' }],
        ['Raise issue', 'data-issue-action="create"', { open: 'new' }],
        ['New issue', 'data-issues-new', {}],
    ])('%s carries the paint of Genie’s main buttons, and nothing over it', (_word, attr, props) => {
        expect(violet.length).toBeGreaterThan(0);
        expect(paint(tag(render(props), attr))).toEqual(violet);
    });
});
