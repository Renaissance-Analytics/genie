// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseIssueQueue, triageBody, type IssueActionInput } from '../src/core/tynn-issues.js';
import { parseSpikeGroup, parseSpikeGroups } from '../src/core/tynn-spikes.js';
import { TynnIssuesPanel } from '../src/renderer/components/TynnIssuesPanel.js';
import { TynnSpikesPanel } from '../src/renderer/components/TynnSpikesPanel.js';
import { endOfDay } from '../src/renderer/day.js';

/**
 * THE DAY THAT IS PICKED IS THE DAY THAT IS SHOWN (Tynn #1640). The time-box of a Spike group is a moment for Tynn. A day sent
 * alone is midnight in UTC there: the evening before everywhere west of it. So the form sends the end of the picked day where the
 * person is, as a full time, like tynn.ai's own form does. Here from the field, through what is sent, to the page that shows it.
 */
const ZONE = process.env.TZ;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); if (ZONE === undefined) delete process.env.TZ; else process.env.TZ = ZONE; });

/** The zone, with a control that it took: the hour there at noon UTC on 28 November 2026. */
const here = (zone: string, hourOfNoonUtc: number): void => { process.env.TZ = zone; expect(new Date('2026-11-28T12:00:00Z').getHours()).toBe(hourOfNoonUtc); };
const queue = () => parseIssueQueue({
    project_id: 'p1', cursor: 'c1', filters: { status: 'open', source: null, q: '' }, statuses: ['open'], features: [], triage_releases: [], can_triage: true,
    issues: [{ id: 'i1', issue_number: 7, title: 'Slow export', description: '', status: 'open', type: 'fix', priority: 'normal', source: 'issue', feature_ids: [], solutions: [], actions: ['spike'], links: [], slices: [], spike_group: null, github: null }],
})!;
const field = () => host.querySelector<HTMLInputElement>('[aria-label="Time-box ends"]')!;
/** Picks the day in the form and presses its button: what goes to the host. */
function sentFor(day: string | null): IssueActionInput {
    const sent: IssueActionInput[] = [];
    act(() => root.render(<TynnIssuesPanel state={{ state: 'ready', view: queue() }} onFilters={() => {}} onAction={(input) => { sent.push(input); }} open="i1" triaging="issue.spike" onTriaging={() => {}} />));
    if (day !== null) act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), day);
        field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => { host.querySelector<HTMLElement>('[data-issue-confirm-triage="issue.spike"]')!.click(); });
    expect(sent).toHaveLength(1);
    return sent[0]!;
}
/** What Tynn is sent for it, and Tynn's answer as it writes a time (UTC), on the Spikes page. */
function shown(input: IssueActionInput): string {
    const at = triageBody('issue.spike', input.body)!.timebox_ends_at!;
    const row = { id: 'g', number: 3, question: 'Which one?', state: 'open', timebox_ends_at: new Date(at).toISOString().replace('.000Z', '+00:00'), overdue: false, spike_count: 0, hidden_spikes: 0, awaiting_review: 0 };
    const group = parseSpikeGroup({ spike_group: { ...row, success_boundary: null, baseline: null, representative_data: null, revision: 1, repository: null, spikes: [], winner_slice_id: null, follow_on: null, memo: null, memo_history: [], signoff: null } });
    const html = renderToStaticMarkup(<TynnSpikesPanel state={{ state: 'ready', view: { groups: parseSpikeGroups({ data: [row] })!, chosen: 3, group, groupRefused: null } }} onGroup={() => {}} onDecide={() => {}} decide={null} />);
    const page = document.createElement('div'); page.innerHTML = html;
    return page.querySelector('[data-spike-timebox]')?.textContent ?? '(no time-box shown)';
}

describe('the day a Spike’s time-box ends', () => {
    it.each([
        ['America/New_York', 7, '2026-12-20', '2026-12-21T04:59:00.000Z', /\bDec 20\b/],
        ['Asia/Tokyo', 21, '2026-12-20', '2026-12-20T14:59:00.000Z', /\bDec 20\b/],
        ['UTC', 12, '2026-12-20', '2026-12-20T23:59:00.000Z', /\bDec 20\b/],
        // The clocks go back in the night of 1 November, and forward on 14 March: 25 hours, and 23.
        ['America/New_York', 7, '2026-11-01', '2026-11-02T04:59:00.000Z', /\bNov 1\b/],
        ['America/New_York', 7, '2027-03-14', '2027-03-15T03:59:00.000Z', /\bMar 14\b/],
        // In Santiago they go back at midnight: 23:59 comes twice on that day, and either is that day.
        ['America/Santiago', 9, '2027-04-03', null, /\bApr 3\b/],
    ] as const)('in %s (%i h) %s is sent as the end of that day and shown as that day', (zone, noon, day, moment, says) => {
        here(zone, noon);
        const input = sentFor(day);
        expect(shown(input)).toMatch(says);
        const at = String(input.body!.timebox_ends_at);
        // What tynn.ai's form sends for the last minute of that day.
        expect(at).toBe(new Date(`${day}T23:59`).toISOString());
        if (moment !== null) expect(at).toBe(moment);
    });
    it('the field keeps the day that was picked, and none picked sends none', () => {
        here('America/New_York', 7);
        sentFor('2026-12-20');
        expect(field().value).toBe('2026-12-20');
        act(() => root.unmount()); root = createRoot(host);
        expect(triageBody('issue.spike', sentFor('').body)).toEqual({ action: 'spike' });
    });
    it('what is no day goes on as it is: Tynn says what is wrong with it', () => {
        expect([endOfDay('soon'), endOfDay('2026-02-30'), endOfDay('2026-12-20T10:00:00Z')]).toEqual(['soon', '2026-02-30', '2026-12-20T10:00:00Z']);
    });
});

/** A new date field in a window makes this red until it is said here what is sent for it. */
describe('every field for a date in Genie’s windows', () => {
    it('is the time-box, or the day a cloud key ends on (test/deploy-tab-883): both go through endOfDay', async () => {
        const { readdirSync, readFileSync } = await import('node:fs'), { join, sep } = await import('node:path');
        const dir = join(process.cwd(), 'src', 'renderer');
        const files = readdirSync(dir, { recursive: true }).map((f) => String(f).split(sep).join('/')).filter((f) => f.endsWith('.tsx'));
        expect(files.length).toBeGreaterThan(100);
        const fields = files.flatMap((f) => (readFileSync(join(dir, f), 'utf8').match(/type="(?:date|datetime-local|month|week)"|<DatePicker\b/g) ?? []).map((what) => `${f}: ${what}`));
        expect(fields.sort()).toEqual(['components/DeployConnect.tsx: type="date"', 'components/TynnIssuesPanel.tsx: type="date"']);
    });
});
