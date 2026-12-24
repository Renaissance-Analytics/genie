// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activityFeed } from '../src/core/activity-feed.js';
import { agentIndex } from '../src/core/agent-index.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { LiveSession } from '../src/core/roster.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { Workspace } from '../src/renderer/components/Workspace.js';

/**
 * A CALL THAT NEVER GOT AN ANSWER IS NOT COUNTED AS WORK (Tynn #1298). A turn cut off in the middle of a command and an edit
 * leaves both open in the ledger for good. The rows say "no answer" since #1296; the Dashboard still said "running", and Files
 * touched and the turn's line count still had the edit. They read where a call stands from the same place
 * (core/call-state.ts), and what the Agent view says beside the rows reads the rows as drawn: one per call.
 */
type Tool = Extract<StreamEvent, { kind: 'tool' }>;
const T0 = Date.UTC(2026, 11, 24, 9, 0, 0);
const ROOT = '/w/alpha';
const at = (id: string, event: StreamEvent, s: number): TimedEvent => ({ id, event, at: T0 + s * 1000 });
const turn = (n: number, s: number) => at(`t${n}`, { kind: 'turn', n, by: 'you' }, s);
const edit = (call: string, file: string, s: number) => at(`${call}-start`, { kind: 'tool', toolCallId: call, name: 'Edit', title: null, status: 'in_progress', toolKind: 'edit', rawInput: { file_path: `${ROOT}/${file}`, old_string: 'a', new_string: 'a\nb' } }, s);
const command = (call: string, s: number, over: Partial<Tool> = {}) => at(`${call}-start`, { kind: 'tool', toolCallId: call, name: 'Bash', title: 'npm test', status: 'in_progress', toolKind: 'execute', rawInput: { command: 'npm test' }, ...over }, s);
const ends = (call: string, s: number, status: 'completed' | 'failed' = 'completed') => at(`${call}-end`, { kind: 'tool', toolCallId: call, name: null, title: null, status, toolKind: null, rawInput: null }, s);
const session = (over: Partial<LiveSession> = {}) => ({ running: true, turnState: 'working', startedAt: T0 - 1000, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null, ...over }) as unknown as LiveSession;
const over = session({ turnState: 'idle' });
/** One edit answered; then the turn is cut off in the middle of a command and a second edit. */
const CUT = [turn(1, 0), edit('E', 'done.ts', 1), ends('E', 2), command('C', 3), edit('U', 'never.ts', 4)];

let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });

const feed = (rows: readonly TimedEvent[], now: LiveSession | null) => activityFeed({ agentId: 'a1', rows, session: now, now: T0 + 60_000 });
const statuses = (rows: readonly TimedEvent[], now: LiveSession | null) => feed(rows, now).items.filter((i) => i.kind === 'command' || i.kind === 'edit').map((i) => i.status);

describe('the Dashboard', () => {
    it.each<[string, LiveSession | null]>([['its turn is over', over], ['its process has gone', session({ running: false })], ['the agent is stopped', null]])('%s: nothing is running', (_name, now) => {
        expect(statuses(CUT, now)).toEqual(['no-answer', 'no-answer', null]);
    });

    it('CONTROL: while the turn runs both run; a call that waits for the person waits', () => {
        expect(statuses(CUT, session())).toEqual(['running', 'running', null]);
        expect(statuses(CUT, session({ pendingApproval: { id: 'p', question: 'Run it?', options: [], toolCallId: 'C' } as never }))).toEqual(['running', 'approval', null]);
    });

    it('a later turn runs: what the one before left open does not run with it', () => {
        expect(statuses([...CUT, turn(2, 9), command('D', 10)], session())).toEqual(['running', 'no-answer', 'no-answer', null]);
    });

    it('the lane says so in the words of the agent’s own rows', async () => {
        const row: AgentRow = { id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'alpha', fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null };
        const lane = async (now: LiveSession | null) => {
            await act(async () => { root.render(<Workspace workspace={{ id: 'alpha', name: 'alpha', path: ROOT }} terminals={NO_TERMINALS} rows={[row]} deckItems={[]} feeds={{ a1: feed(CUT, now) }} view="home" />); });
            return [...box.querySelectorAll('[data-feed-item="command"], [data-feed-item="edit"]')].map((e) => /running|no answer|needs approval/.exec(e.textContent ?? '')?.[0] ?? null);
        };
        expect(await lane(session())).toEqual(['running', 'running', null]);
        expect(await lane(over)).toEqual(['no answer', 'no answer', null]);
        expect(await lane(session({ pendingApproval: { id: 'p', question: 'Run it?', options: [], toolCallId: 'C' } as never }))).toEqual(['running', 'needs approval', null]);
    });
});

type Props = Partial<Parameters<typeof AgentView>[0]>;
const draw = (rows: readonly TimedEvent[], props: Props = {}) => act(async () => {
    root.render(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: ROOT, instructions: null }} session={session()} rows={rows} tab="stream" lanes={null} at={null} selectedId={null} turns={1} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => T0 + 60_000} workspace={{ id: 'alpha', path: ROOT }} width={1400} {...props} />);
});
const files = () => [...box.querySelectorAll('[data-index-item^="file:"]')].map((e) => e.getAttribute('data-index-item'));
const turnLine = () => box.querySelector('[data-index-item="turn:1"]')?.textContent ?? '';

describe('the Agent view', () => {
    it('Files touched and the turn’s counts leave out an edit that got no answer', async () => {
        await draw(CUT, { session: over });
        expect(files()).toEqual(['file:done.ts']);
        expect(turnLine()).toContain('1 edit');
        // An edit under way is listed, as before.
        await draw(CUT);
        expect(files().sort()).toEqual(['file:done.ts', 'file:never.ts']);
        expect(turnLine()).toContain('2 edits');
        // An answer that comes late counts.
        await draw([...CUT, ends('U', 8)], { session: over });
        expect(files().sort()).toEqual(['file:done.ts', 'file:never.ts']);
    });

    it('one card per turn: its files and lines are the answered ones', async () => {
        await draw(CUT, { session: over, layout: 'turns' });
        const card = box.querySelector('[data-turn-card]')?.textContent ?? box.textContent ?? '';
        expect(card).toContain('done.ts +1');
        expect(card).not.toContain('2 files');
    });

    it('CONTROL: with nothing said of its calls, as for an agent in its own terminal, every edit its log names is listed', () => {
        const listed = agentIndex(CUT, null, ROOT, null)?.flatMap((section) => section.items.map((i) => i.id)).filter((id) => id.startsWith('file:')) ?? [];
        expect(listed.sort()).toEqual(['file:done.ts', 'file:never.ts']);
    });

    it('the open edit’s place is counted in calls, not frames, and not in edits that got no answer', async () => {
        const rows = [turn(1, 0), edit('E', 'done.ts', 1), at('E-mid', { kind: 'tool', toolCallId: 'E', name: null, title: null, status: 'in_progress', toolKind: 'edit', rawInput: null }, 1), ends('E', 2), edit('U', 'never.ts', 3), turn(2, 5), edit('F', 'next.ts', 6), ends('F', 7)];
        await draw(rows, { session: over, selectedId: 'F-start' });
        expect(box.textContent).toMatch(/edit 2 of 2/);
        expect(box.querySelector('[data-right-column]')?.textContent).toContain('+1');
    });

    it('a process that ended names its last call by the call’s own name, also when that call’s end came last', async () => {
        await draw([turn(1, 0), command('C', 1), ends('C', 3, 'failed')], { session: session({ running: false, turnState: 'failed', failure: { reason: 'the stream closed', fixes: [] } as never }) });
        const column = box.querySelector('[data-right-column]')?.textContent ?? '';
        expect(column).toContain('Bash');
        expect(column).not.toContain('not named');
    });
});
