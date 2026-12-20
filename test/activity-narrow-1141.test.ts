import { describe, expect, it } from 'vitest';
import {
    ACTIVITY_COLUMNS, activityColumnsMinPx, activityGridTemplate, activityView, fitActivityColumns, MACHINE_NAME,
    type ActivityColumn, type ActivityEvent,
} from '../src/core/activity.js';
import { OS_WORKSPACE } from '../src/core/os-agent.js';
import { addCue, cueSubject, cueWorkspaceName, NO_CUES, type NewCue, type SoundCues } from '../src/core/sound-cues.js';
import { V1_SYSTEM_WORKSPACE } from '../src/core/v1-import.js';

/**
 * THE ACTIVITY TAB AT THE DASHBOARD'S NARROWEST, AND NO INTERNAL ID ON SCREEN (Tynn Slice #1141, issue #828). The #2282
 * Windows picture `11-activity-after-host-restart-1280.png` showed both: at a 1280 px window with Genie's chat open the
 * board is ~550 px, and "What happened" and "Context" were cut to a few letters; and Genie's own Deck rows said
 * `__gen…` in the Workspace column — Genie's own workspace id (`__genie__`), drawn raw because no workspace of the
 * person's has that id. Fixtures name no person.
 */

const NOW = new Date(2026, 11, 19, 9, 42).getTime();
const at = (minutesAgo: number) => NOW - minutesAgo * 60_000;
let n = 0;
const cue = (over: Partial<NewCue> = {}): NewCue => ({ id: `c${(n += 1)}`, kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', at: at(1), ...over });
const cuesOf = (...list: NewCue[]): SoundCues => [...list].sort((a, b) => a.at - b.at).reduce<SoundCues>((s, c) => addCue(s, c), NO_CUES);
const NAMES = { agents: { a1: 'atlas', g0: 'Genie' }, workspaces: { orbitapi: 'orbit-api' } };
const events = (view: ReturnType<typeof activityView>): ActivityEvent[] => view.items.filter((i): i is ActivityEvent => i.type === 'event');

describe('a workspace is said by its name; Genie\'s own internal workspaces read "Genie"', () => {
    it('Genie\'s own workspace (`__genie__`) and v1\'s system workspace (`__system__`) read "Genie", whatever names are known', () => {
        expect(OS_WORKSPACE).toBe('__genie__');
        expect(cueWorkspaceName(OS_WORKSPACE, NAMES)).toBe('Genie');
        expect(cueWorkspaceName(OS_WORKSPACE, {})).toBe('Genie');
        expect(cueWorkspaceName(V1_SYSTEM_WORKSPACE, NAMES)).toBe('Genie');
        // Any id in the reserved `__…__` form is internal: never drawn.
        expect(cueWorkspaceName('__anything__', {})).toBe('Genie');
    });

    it('CONTROL: a workspace of the person\'s reads its name', () => {
        expect(cueWorkspaceName('orbitapi', NAMES)).toBe('orbit-api');
    });

    it('a cue with no agent and no "who" in Genie\'s own workspace is subject "Genie", not its id', () => {
        expect(cueSubject({ ...cue({ agentId: null, who: null, workspaceId: OS_WORKSPACE }), seen: false } as never, NAMES)).toBe('Genie');
    });
});

describe('the Activity rows carry the workspace\'s words, resolved where the row is built', () => {
    const view = activityView(cuesOf(
        cue({ id: 'deck', kind: 'genieneeds', agentId: 'g0', who: 'Genie', workspaceId: OS_WORKSPACE, detail: 'Open storefront.gen in your browser', deckId: 'genie:open-site', at: at(1) }),
        cue({ id: 'mine', at: at(2) }),
        cue({ id: 'gh', kind: 'ghci', agentId: null, who: null, workspaceId: null, detail: 'CI failed: orbit-api main', at: at(3) }),
    ), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });

    it('Genie\'s Deck row says "Genie"; the person\'s workspace its name; a machine row "This workstation"', () => {
        expect(events(view).map((e) => [e.newest.id, e.workspace])).toEqual([['deck', 'Genie'], ['mine', 'orbit-api'], ['gh', MACHINE_NAME]]);
    });

    it('the workspace filter names Genie\'s own workspace "Genie" too', () => {
        expect(view.workspaces.find((w) => w.id === OS_WORKSPACE)?.name).toBe('Genie');
    });

    it('no word the tab draws holds an internal id', () => {
        const words = JSON.stringify([events(view).map((e) => [e.subject, e.event, e.workspace]), view.workspaces.map((w) => w.name)]);
        expect(words).not.toContain('__gen');
    });
});

describe('the columns that fit the board: lower-value ones fold under the event text', () => {
    const ALL: readonly ActivityColumn[] = ['dot', 'when', 'agent', 'workspace', 'what', 'context', 'actions'];

    it('not measured (a server render): every column, nothing folded', () => {
        expect(ACTIVITY_COLUMNS).toEqual(ALL);
        expect(fitActivityColumns({ width: null, actions: true })).toEqual({ columns: ALL, folded: [] });
    });

    it('wide (1180 px, the chat closed): every column, nothing folded', () => {
        expect(fitActivityColumns({ width: 1180, actions: true })).toEqual({ columns: ALL, folded: [] });
    });

    it('THE #2282 PICTURE: ~552 px (1280 window, chat open) folds Workspace and Context under the event, keeps Agent', () => {
        const fit = fitActivityColumns({ width: 552, actions: true });
        expect(fit.folded).toEqual(['workspace', 'context']);
        expect(fit.columns).toEqual(['dot', 'when', 'agent', 'what', 'actions']);
    });

    it('narrower still (420 px): the agent folds too; the event text and its actions always stay', () => {
        const fit = fitActivityColumns({ width: 420, actions: true });
        expect(fit.folded).toEqual(['workspace', 'context', 'agent']);
        expect(fit.columns).toEqual(['dot', 'when', 'what', 'actions']);
    });

    it('with no Answer/Review/Retry on the board the actions take less, so more stays', () => {
        expect(fitActivityColumns({ width: 700, actions: false }).folded).toEqual([]);
        expect(fitActivityColumns({ width: 700, actions: true }).folded).toEqual(['workspace']);
    });

    it('at every width from 360 to 1400 px: what is kept fits (or only the floor is left), the event is always kept, and folding only grows as it narrows', () => {
        let last: readonly ActivityColumn[] = [];
        for (let width = 1400; width >= 360; width -= 4) {
            for (const actions of [true, false]) {
                const fit = fitActivityColumns({ width, actions });
                expect(fit.columns).toContain('what');
                expect(fit.columns).toContain('actions');
                expect([...fit.columns, ...fit.folded].sort()).toEqual([...ALL].sort());
                const floor = fit.folded.length === 3;
                if (!floor) expect(activityColumnsMinPx(fit.columns, actions)).toBeLessThanOrEqual(width);
                if (actions) { expect(fit.folded.slice(0, last.length)).toEqual(last); last = fit.folded; }
            }
        }
    });

    it('the event text has a floor in the grid itself, so it is never cut to a few letters', () => {
        const template = activityGridTemplate(['dot', 'when', 'agent', 'what', 'actions']);
        const tracks = template.split(' ');
        expect(tracks).toHaveLength(5);
        const what = tracks[3]!;
        const floor = Number(/^minmax\((\d+)px,/.exec(what)?.[1] ?? 0);
        expect(floor).toBeGreaterThanOrEqual(140);
        // CONTROL: every column in order, each track its own.
        expect(activityGridTemplate(ALL).split(' ')).toHaveLength(7);
    });

    it('THE #1141 1280 PICTURE: once Context folds under the event, the event column takes Context\'s share too (its second line carries it)', () => {
        const fr = (template: string, i: number) => Number(/,(\d+(?:\.\d+)?)fr\)$/.exec(template.split(' ')[i] ?? '')?.[1] ?? 0);
        const wide = activityGridTemplate(ALL);
        const folded = activityGridTemplate(['dot', 'when', 'agent', 'what', 'actions']);
        // Wide: agent 3, what 4, context 6 (mockup A's proportions, as they were).
        expect([fr(wide, 2), fr(wide, 4), fr(wide, 5)]).toEqual([3, 4, 6]);
        // Folded: the event column is what + context, so at ~552 px its second line is not cut to a word.
        expect(fr(folded, 3)).toBe(10);
        expect(fr(folded, 2)).toBe(3);
    });
});
