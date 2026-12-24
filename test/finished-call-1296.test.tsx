// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LiveSession } from '../src/core/roster.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { StreamPrep, prepareStream } from '../src/core/stream-prep.js';
import { activityRows, ledgerRow, type TimedEvent } from '../src/core/stream-view.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { AgentView } from '../src/renderer/components/AgentView.js';

/**
 * A FINISHED CALL STOPS SAYING "running", WHEREVER ITS ROW STANDS (Tynn #1296; the owner's picture on 69.1: Bash, MCP and
 * SendMessage rows of a finished turn still "running", edits still orange, while the thread on disk had every one completed).
 *
 * A call's end comes as a later frame and changes the call's OWN row. The Agent view folded the ledger before it gave it to
 * the Stream, so that end changed a row in the middle of what StreamPrep was handed, and StreamPrep only looks at the end.
 * These tests push frames one at a time through the real Agent view, as the wire does (kept rows keep their identity):
 * test/stream-prep.test.ts gives StreamPrep raw ledgers, which it always folded right.
 */
type Tool = Extract<StreamEvent, { kind: 'tool' }>;
const T0 = Date.UTC(2026, 11, 23, 9, 0, 0);
const at = (id: string, event: StreamEvent, s: number): TimedEvent => ({ id, event, at: T0 + s * 1000 });
const starts = (call: string, s: number, over: Partial<Tool> = {}) => at(`${call}-start`, { kind: 'tool', toolCallId: call, name: 'Bash', title: `step ${call}`, status: 'in_progress', toolKind: 'execute', rawInput: { command: `step ${call}` }, ...over }, s);
const ends = (call: string, s: number, over: Partial<Tool> = {}) => at(`${call}-end`, { kind: 'tool', toolCallId: call, name: null, title: null, status: 'completed', toolKind: null, rawInput: null, ...over }, s);
const turn = at('t1', { kind: 'turn', n: 1, by: 'you' }, 0);

const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/alpha', instructions: null };
const session = { running: true, turnState: 'working', startedAt: T0, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null } as unknown as LiveSession;

let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });

type Props = Partial<Parameters<typeof AgentView>[0]>;
const draw = (rows: readonly TimedEvent[], props: Props = {}) => act(async () => {
    root.render(<AgentView agent={agent} session={session} rows={rows} tab="stream" lanes={null} at={null} selectedId={null} turns={1} cost={null} onNavigate={() => {}} onSelect={() => {}} now={() => T0 + 60_000} workspace={{ id: 'alpha', path: '/w/alpha' }} width={1400} {...props} />);
});
/** Each frame its own push, the rows before it the same objects. */
const push = async (frames: readonly TimedEvent[], props: Props = {}) => { for (let n = 1; n <= frames.length; n += 1) await draw(frames.slice(0, n), props); };
const row = (id: string) => box.querySelector(`[data-stream-row="${id}"]`);
const meta = (id: string) => row(id)?.querySelector('[data-meta]')?.textContent ?? null;

describe('in the Agent view, a call that ends after later rows came', () => {
    it('two calls together: each says its result and its time the moment it ends, and until then that it runs', async () => {
        const frames = [turn, starts('A', 1), starts('B', 2), ends('A', 4), ends('B', 7)];
        await push(frames.slice(0, 3));
        expect([meta('A-start'), meta('B-start')]).toEqual(['running', 'running']);
        await draw(frames.slice(0, 4));
        expect([meta('A-start'), meta('B-start')]).toEqual(['ok · 3s', 'running']);
        await draw(frames);
        expect([meta('A-start'), meta('B-start')]).toEqual(['ok · 3s', 'ok · 5s']);
        // The end is no row of its own.
        expect(box.querySelectorAll('[data-stream-row]')).toHaveLength(3);
    });

    it('three calls, one of them failing, and more work between their ends', async () => {
        const think = at('k1', { kind: 'think', text: 'reading what came back', tokens: null }, 6);
        await push([turn, starts('A', 1), starts('B', 1), starts('C', 1), ends('B', 5, { status: 'failed' }), think, ends('C', 8), ends('A', 9)]);
        expect([meta('A-start'), meta('B-start'), meta('C-start')]).toEqual(['ok · 8s', 'err · 4s', 'ok · 7s']);
    });

    it('several frames in one push', async () => {
        const frames = [turn, starts('A', 1), starts('B', 2), ends('A', 4), starts('C', 5), ends('B', 6)];
        await draw(frames.slice(0, 3));
        await draw(frames);
        expect([meta('A-start'), meta('B-start'), meta('C-start')]).toEqual(['ok · 3s', 'ok · 4s', 'running']);
    });

    it('a call that ends as the newest row has its time too', async () => {
        await push([turn, starts('A', 1), ends('A', 3)]);
        expect(meta('A-start')).toBe('ok · 2s');
    });

    it('a subagent’s calls, and the call that started it', async () => {
        const inner = { parentToolCallId: 'T' };
        await push([turn, starts('T', 1, { name: 'Agent', title: 'Agent', toolKind: 'other', rawInput: { description: 'look around' } }), starts('A', 2, inner), starts('B', 3, inner), ends('A', 5, inner), ends('B', 6, inner), ends('T', 9)]);
        expect([meta('T-start'), meta('A-start'), meta('B-start')]).toEqual(['ok · 8s', 'ok · 3s', 'ok · 3s']);
    });

    it('an edit is applied, with the lines its end said it changed', async () => {
        const edits = [{ path: '/w/alpha/src/a.ts', kind: 'update' as const, diff: '@@ -1 +1,2 @@\n-a\n+b\n+c\n', plus: 2, minus: 1 }];
        await push([turn, starts('E', 1, { name: 'Edit', title: 'Edit', toolKind: 'edit', rawInput: null }), starts('A', 2), ends('E', 4, { edits })]);
        expect(meta('E-start')).toMatch(/^applied/);
        expect(row('E-start')!.querySelector('[data-plus]')?.textContent).toBe('+2');
        expect(row('E-start')!.querySelector('[data-minus]')?.textContent).toBe('−1');
        // Opened, it shows what its end said, not what its start did not know.
        await draw([turn, starts('E', 1, { name: 'Edit', title: 'Edit', toolKind: 'edit', rawInput: null }), starts('A', 2), ends('E', 4, { edits })], { selectedId: 'E-start' });
        expect(box.querySelector('[data-inspector]')?.getAttribute('data-inspector')).toBe('unified');
    });

    it('its output opens under it', async () => {
        await push([turn, starts('A', 1), starts('B', 2), ends('A', 4, { output: 'forty-two files' })]);
        const control = row('A-start') as HTMLElement;
        expect(control.getAttribute('data-expandable')).toBe('true');
        await act(async () => { control.click(); });
        expect(box.textContent).toContain('forty-two files');
    });
});

describe('the same with only part of the stream shown', () => {
    const frames = [turn, starts('A', 1), starts('B', 2), at('k1', { kind: 'think', text: 'meanwhile', tokens: null }, 3), ends('A', 4), ends('B', 7)];
    it.each([
        ['a lane', { lanes: ['tools'] } as Props],
        ['a find', { find: 'step' } as Props],
        // The range ends before the calls do: a row on screen says how it ended, not how it stood then.
        ['a time range', { range: { from: T0, to: T0 + 2_500 } } as Props],
    ])('%s', async (_name, props) => {
        await push(frames, props);
        expect([meta('A-start'), meta('B-start')]).toEqual(['ok · 3s', 'ok · 5s']);
        expect(row('k1')).toBeNull();
    });

    it('one card per turn', async () => {
        await push(frames, { layout: 'turns' });
        expect([meta('A-start'), meta('B-start')]).toEqual(['ok · 3s', 'ok · 5s']);
    });
});

describe('the rest of the Agent view reads one row per call', () => {
    it('the turn’s count: a call with three frames is one tool, an edit is one edit and no tool', async () => {
        const edit = { name: 'Edit', title: 'Edit', toolKind: 'edit' as const, rawInput: { file_path: '/w/alpha/src/a.ts', old_string: 'a', new_string: 'b' } };
        await draw([turn, starts('A', 1), at('A-more', { ...starts('A', 1).event as Tool, name: null, title: null, toolKind: null }, 2), ends('A', 3), starts('E', 4, edit), ends('E', 5)]);
        expect(box.querySelector('[data-index-item="turn:1"]')?.textContent).toContain('1 tool · 1 edit');
    });

    it('E goes to the next edit’s own row, never to its end', async () => {
        const edit = { name: 'Edit', title: 'Edit', toolKind: 'edit' as const, rawInput: { file_path: '/w/alpha/src/a.ts', old_string: 'a', new_string: 'b' } };
        const picked: Array<string | null> = [];
        await draw([turn, starts('E', 1, edit), ends('E', 2, { toolKind: 'edit' }), starts('F', 3, edit), ends('F', 4, { toolKind: 'edit' })], { selectedId: 'E-start', onSelect: (id) => { picked.push(id); } });
        await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true })); });
        expect(picked).toEqual(['F-start']);
    });
});

describe('an edit says what is true of it', () => {
    const edit = (call: string, s: number, over: Partial<Tool> = {}) => starts(call, s, { name: 'Edit', title: 'Edit', toolKind: 'edit', rawInput: { file_path: '/w/alpha/src/a.ts', old_string: 'a', new_string: 'b' }, ...over });
    const amber = (id: string) => row(id)?.querySelector('[data-meta]')?.className.includes('--warning') ?? null;
    const asked = (toolCallId: string | null) => ({ ...session, pendingApproval: { question: 'Edit', options: [{ id: 'y', label: 'Allow', tone: 'ok' }], toolCallId } }) as unknown as LiveSession;

    it.each(['pending', 'in_progress'] as const)('under way (%s): it is being applied', async (status) => {
        await push([turn, edit('E', 1, { status }), starts('A', 2)]);
        expect(meta('E-start')).toBe('applying');
        expect(amber('E-start')).toBe(true);
    });

    it('a new file under way is not said to be there', async () => {
        const write = edit('E', 1, { name: 'Write', title: 'Write', rawInput: { file_path: '/w/alpha/src/n.ts', old_string: '', new_string: 'b' } });
        await push([turn, write]);
        expect(meta('E-start')).toBe('applying');
        await draw([turn, write, ends('E', 3)]);
        expect(meta('E-start')).toMatch(/^(applied|new file)/);
    });

    it('waiting for approval: the one asked about says so, and only while it waits', async () => {
        const two = [turn, edit('E', 1, { status: 'pending' }), edit('F', 2, { status: 'pending' })];
        await draw(two, { session: asked('E') });
        expect([meta('E-start'), meta('F-start')]).toEqual(['needs approval', 'applying']);
        await draw(two);
        expect(meta('E-start')).toBe('applying');
    });

    it('an approval that does not name its call: no row is said to wait', async () => {
        await draw([turn, edit('E', 1)], { session: asked(null) });
        expect(meta('E-start')).toBe('applying');
    });

    it('failed, and applied only once it is', async () => {
        await push([turn, edit('E', 1), edit('F', 2), ends('E', 3, { status: 'failed' }), ends('F', 4)]);
        expect([meta('E-start'), meta('F-start')]).toEqual(['failed', 'applied']);
    });

    describe('no answer came', () => {
        const open = [turn, edit('E', 1), starts('A', 2)];
        const over = (change: Partial<LiveSession>) => ({ ...session, ...change }) as LiveSession;
        it.each<[string, LiveSession | null]>([
            ['its turn is over', over({ turnState: 'idle' })],
            ['its turn was stopped', over({ turnState: 'stopped' })],
            ['its process has gone', over({ running: false })],
            ['an earlier run asked for it', over({ startedAt: T0 + 30_000 })],
            ['the agent is not started', null],
        ])('%s: the edit and the command both say so', async (_name, then) => {
            await draw(open);
            expect([meta('E-start'), meta('A-start')]).toEqual(['applying', 'running']);
            await draw(open, { session: then });
            expect([meta('E-start'), meta('A-start')]).toEqual(['no answer', 'no answer']);
            expect(amber('E-start')).toBe(false);
        });

        it('a later turn runs: what the one before left open does not run with it', async () => {
            await push([...open, at('t2', { kind: 'turn', n: 2, by: 'you' }, 9), edit('F', 10)]);
            expect([meta('E-start'), meta('A-start'), meta('F-start')]).toEqual(['no answer', 'no answer', 'applying']);
        });

        it('CONTROL: a turn still open though the agent reads idle, and a subagent’s call after the turn, still run', async () => {
            await draw(open, { session: over({ turnState: 'idle', inTurn: true }) });
            expect([meta('E-start'), meta('A-start')]).toEqual(['applying', 'running']);
            await draw([turn, starts('S', 1, { parentToolCallId: 'T' })], { session: over({ turnState: 'idle' }) });
            expect(meta('S-start')).toBe('running');
        });

        it('an answer that comes late is shown', async () => {
            await draw(open, { session: over({ turnState: 'idle' }) });
            await draw([...open, ends('E', 5), ends('A', 6)], { session: over({ turnState: 'idle' }) });
            expect([meta('E-start'), meta('A-start')]).toEqual(['applied', 'ok · 4s']);
        });

        it.each<[string, 'declared' | 'observed' | 'remote', LiveSession | null, string[]]>([
            ['a turn runs', 'declared', session, ['applying', 'running']],
            ['the turn is over', 'declared', over({ turnState: 'idle' }), ['no answer', 'no answer']],
            // Genie has no record of these agents' turns: the row says what the ledger does.
            ['CONTROL: an agent in its own terminal', 'observed', null, ['applying', 'running']],
            ['CONTROL: an agent on another workstation', 'remote', null, ['applying', 'running']],
        ])('the phone’s work panel says the same: %s', async (_name, fidelity, now, said) => {
            const detail = { agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity, cwd: '/w/alpha' }, session: now, rows: open, comms: [], turns: 1, cost: null, refusal: null } as unknown as AgentDetail;
            await act(async () => { root.render(<MobileAgent detail={detail} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} needs={[]} answering={null} onAnswer={() => {}} agents={{ rows: [], onOpen: () => {} }} initialPanel="work" />); });
            expect([meta('E-start'), meta('A-start')]).toEqual(said);
        });

        it('one card per turn says the same', async () => {
            await draw(open, { session: over({ turnState: 'idle' }), layout: 'turns' });
            expect([meta('E-start'), meta('A-start')]).toEqual(['no answer', 'no answer']);
        });
    });
});

describe('a call without a kind', () => {
    it.each(['mcp__tynn__find', 'SendMessage', null])('%s: nothing is said about the kind', (name) => {
        const r = ledgerRow(starts('A', 1, { name, title: null, toolKind: null }));
        expect(r.note).toBeNull();
        // It is still no `other`: that one is a kind the provider did claim, and has its own mark.
        expect(r.icon).not.toBe(ledgerRow(starts('A', 1, { name, title: null, toolKind: 'other' })).icon);
    });
});

describe('StreamPrep is told when it is given rows it cannot follow', () => {
    const frames = [turn, starts('A', 1), starts('B', 2), ends('A', 4), at('k1', { kind: 'think', text: 'next', tokens: null }, 5), ends('B', 7)];

    it('an already folded ledger: said once, and the rows are right all the same', () => {
        const said: string[] = [];
        const prep = new StreamPrep((why) => { said.push(why); });
        for (let n = 1; n <= frames.length; n += 1) {
            // What the Agent view did: the call's end changes its row in the middle.
            const folded = activityRows(frames.slice(0, n));
            expect(prep.update(folded).rows, `after ${n} frames`).toEqual(prepareStream(folded).rows);
        }
        expect(said).toHaveLength(1);
    });

    it('CONTROL: a raw ledger, its newest row growing: nothing is said', () => {
        const said: string[] = [];
        const prep = new StreamPrep((why) => { said.push(why); });
        for (let n = 1; n <= frames.length; n += 1) {
            prep.update(frames.slice(0, n));
            prep.update([...frames.slice(0, n - 1), { ...frames[n - 1]! }]);
        }
        expect(said).toEqual([]);
    });

    it('calls that never ended are no reason to log: a cut-off history, many pushes, watched again', () => {
        const said: string[] = [];
        const prep = new StreamPrep((why) => { said.push(why); });
        // Forty calls nobody answered, then two hundred rows of later work, one a push, the newest growing each time.
        const history: TimedEvent[] = [turn];
        for (let n = 0; n < 40; n += 1) history.push(starts(`old${n}`, n + 1));
        prep.update([...history]);
        for (let n = 0; n < 200; n += 1) {
            history.push(n % 3 === 0 ? starts(`new${n}`, 100 + n) : at(`k${n}`, { kind: 'think', text: 'on it', tokens: null }, 100 + n));
            prep.update([...history]);
            history[history.length - 1] = { ...history.at(-1)! };
            prep.update([...history]);
        }
        // Watched again: every row a new object, twice, then a shorter history than before.
        for (let n = 0; n < 2; n += 1) prep.update(history.map((r) => ({ ...r })));
        prep.update(history.slice(0, 60).map((r) => ({ ...r })));
        expect(said).toEqual([]);
    });
});

describe('the ledger is folded in one place', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /[.]tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
    const naming = (words: readonly string[]) => files('src/renderer').filter((f) => { const text = readFileSync(f, 'utf8'); return words.some((w) => text.includes(w)); }).map((f) => f.split(sep).join('/'));

    it('no page folds rows itself, and only the hook holds a StreamPrep', () => {
        expect(naming(['new StreamPrep('])).toEqual(['src/renderer/use-stream-prep.ts']);
        expect(naming(['activityRows(', 'joinToolCalls('])).toEqual([]);
    });
});
