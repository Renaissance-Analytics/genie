// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCue, CUE_KINDS, cueEvent, cueSubject, groupCues, NO_CUES, seeCues, type CueKind, type NewCue, type SoundCue, type SoundCues } from '../src/core/sound-cues.js';
import { SoundActivity } from '../src/renderer/components/SoundCues.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SoundCuesContext, type SoundCuesView } from '../src/renderer/sound-cues-context.js';

/**
 * THE DASHBOARD'S CHIP ROW SAYS WHAT EACH CHIP IS (Tynn issue #771; the owner, 2026-11-30, of a row of a bell "60", fourteen
 * chips each only the same icon and an age, and "+46": "this is not helpful at all").
 *
 * A chip names its SUBJECT (the agent, else the workspace, else what raised it) and the EVENT in a few words; the icon and
 * the age are secondary. Events of one kind on one subject are ONE chip with a count. A click opens what it is about and
 * clears the whole chip; one "Clear all" clears the row. Fixtures name no person.
 */
registerAppIcons();

const NAMES = { agents: { a1: 'atlas', a2: 'wren' }, workspaces: { tynn: 'Tynn', fancy: 'Fancy' } };
let n = 0;
const cue = (kind: CueKind, over: Partial<NewCue> = {}): NewCue => ({ id: `c${(n += 1)}`, kind, workspaceId: null, agentId: null, who: null, detail: kind, at: 1_000 + n, ...over });
const cuesOf = (...list: NewCue[]): SoundCues => list.reduce<SoundCues>((s, c) => addCue(s, c), NO_CUES);
/** THE OWNER'S ROW, rebuilt: sixty events, most of them one kind on one place, none of them carrying a name of its own. */
const SIXTY = (): SoundCues => cuesOf(
    ...Array.from({ length: 40 }, () => cue('flowdone', { workspaceId: 'fancy' })),
    ...Array.from({ length: 8 }, () => cue('replied', { agentId: 'a1', workspaceId: 'tynn', who: 'atlas' })),
    ...Array.from({ length: 6 }, () => cue('started', { agentId: 'a2', workspaceId: 'tynn' })),
    ...Array.from({ length: 4 }, () => cue('ghci')),
    ...Array.from({ length: 2 }, () => cue('ratelimit', { detail: 'Claude: 9% of the 5-hour limit left' })),
);

describe('every kind has a few words for what happened', () => {
    it('each cue kind has its own event words, none blank', () => {
        for (const kind of CUE_KINDS) expect(cueEvent(kind).trim(), kind).not.toBe('');
        expect(new Set(CUE_KINDS.map(cueEvent)).size).toBe(CUE_KINDS.length);
    });
});

describe('a chip names its subject', () => {
    it('the agent by name, even when the cue was raised before the roster knew it', () => {
        expect(cueSubject({ ...cue('replied', { agentId: 'a1', who: 'atlas' }), seen: false }, NAMES)).toBe('atlas');
        expect(cueSubject({ ...cue('started', { agentId: 'a2', workspaceId: 'tynn' }), seen: false }, NAMES)).toBe('wren');
    });
    it('a workspace by its name when no agent raised it', () => {
        expect(cueSubject({ ...cue('flowdone', { workspaceId: 'fancy' }), seen: false }, NAMES)).toBe('Fancy');
    });
    it('what raised it when it belongs to no workspace: GitHub, the accounts, else Genie', () => {
        expect(cueSubject({ ...cue('ghci'), seen: false }, NAMES)).toBe('GitHub');
        expect(cueSubject({ ...cue('ratelimit'), seen: false }, NAMES)).toBe('Accounts');
        expect(cueSubject({ ...cue('exits'), seen: false }, NAMES)).toBe('Genie');
    });
});

describe('events of one kind on one subject are one chip with a count', () => {
    it('sixty events are five chips, newest first, each with its count', () => {
        const sixty = SIXTY();
        const groups = groupCues(sixty, NAMES);
        expect(groups.map((g) => [g.subject, g.kind, g.count])).toEqual([
            ['Accounts', 'ratelimit', 2], ['GitHub', 'ghci', 4], ['wren', 'started', 6], ['atlas', 'replied', 8], ['Fancy', 'flowdone', 40],
        ]);
        const fancy = groups.find((g) => g.kind === 'flowdone')!;
        expect(fancy.ids).toHaveLength(40);
        expect(fancy.newest.at).toBe(Math.max(...sixty.filter((c) => c.kind === 'flowdone').map((c) => c.at)));
    });
    it('the same kind on two subjects is two chips', () => {
        const groups = groupCues(cuesOf(cue('finished', { agentId: 'a1', who: 'atlas' }), cue('finished', { agentId: 'a2', who: 'wren' })), NAMES);
        expect(groups.map((g) => g.subject).sort()).toEqual(['atlas', 'wren']);
    });
    it('seeCues clears exactly the ids it is given', () => {
        const s = cuesOf(cue('ghci', { id: 'x1' }), cue('ghci', { id: 'x2' }), cue('ghci', { id: 'x3' }));
        expect(seeCues(s, ['x1', 'x3']).map((c) => [c.id, c.seen])).toEqual([['x3', true], ['x2', false], ['x1', true]]);
    });
});

const within = (view: SoundCuesView, el: ReactElement) => renderToStaticMarkup(<SoundCuesContext.Provider value={view}>{el}</SoundCuesContext.Provider>);
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the Dashboard row, drawn', () => {
    it('one chip per group, each saying its subject and its event, with its count', () => {
        const html = within({ cues: SIXTY(), osAgentId: null, names: NAMES }, <SoundActivity scope="dashboard" />);
        expect(html.match(/data-cue-group=/g)).toHaveLength(5);
        expect(html).not.toContain('data-sound-more');
        const text = textOf(html);
        expect(text).toContain(`Fancy ${cueEvent('flowdone')}`);
        expect(text).toContain(`atlas ${cueEvent('replied')}`);
        expect(text).toContain(`wren ${cueEvent('started')}`);
        expect(text).toContain(`GitHub ${cueEvent('ghci')}`);
        expect(html).toMatch(/data-cue-count="40"[^>]*>[^<]*40/);
        expect(html).toContain('aria-label="Fancy · ' + cueEvent('flowdone') + ', 40 times');
    });
    it('one "Clear all", in words', () => {
        const html = within({ cues: SIXTY(), osAgentId: null, names: NAMES, onSeeAll: () => {} }, <SoundActivity scope="dashboard" />);
        expect(html.match(/data-cue-see-all/g)).toHaveLength(1);
        expect(textOf(html)).toContain('Clear all');
    });
});

describe('a click goes to what the chip is about, and clears the chip', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    it('opening hands over the newest cue and every id in the group; × clears every id in it', () => {
        const cues = SIXTY();
        const onOpen = vi.fn<(cue: SoundCue, ids: readonly string[]) => void>();
        const onSee = vi.fn<(ids: readonly string[]) => void>();
        act(() => root.render(<SoundCuesContext.Provider value={{ cues, osAgentId: null, names: NAMES, onOpen, onSee }}><SoundActivity scope="dashboard" /></SoundCuesContext.Provider>));
        const chip = host.querySelector('[data-cue-group][data-cue-kind="flowdone"]')!;
        act(() => { (chip.querySelector('[data-cue-open]') as HTMLElement).click(); });
        expect(onOpen).toHaveBeenCalledTimes(1);
        const [opened, ids] = onOpen.mock.calls[0]!;
        expect(opened.kind).toBe('flowdone');
        expect(opened.workspaceId).toBe('fancy');
        expect(ids).toHaveLength(40);
        act(() => { (chip.querySelector('[data-cue-see]') as HTMLElement).click(); });
        expect(onSee).toHaveBeenCalledWith(ids);
    });
});
