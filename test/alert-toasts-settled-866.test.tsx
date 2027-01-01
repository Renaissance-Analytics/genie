// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import { AlertToasts } from '../src/renderer/components/AlertToasts.js';
import { useAlertToasts } from '../src/renderer/use-alerts.js';
import { useSaidAlerts } from './helpers/small-notices.js';

/**
 * A NOTICE ABOUT SOMETHING THAT NO LONGER WAITS IS WRONG (Tynn #866). The Deck said "Needs you 0" while the passing toasts
 * still said "Waits for approval". A client hears of every settling the same way, from its next snapshot: answered here,
 * on another client, withdrawn, or cleared by itself, the item is not on the Deck any more, and its notice goes with it.
 */
const item = (id: string): DeckItem => ({
    id, source: 'agent-question', agentId: 'agent_a', agentName: 'atlas', workspaceId: null, title: `about ${id}`, blocking: true, priority: 'high', at: 1,
    answer: { kind: 'inline', options: [] }, forwardedFrom: null,
});
type Row = GenieSnapshot['agents'][number];
const atlas = (at: number | null) => ({ id: 'agent_a', name: 'atlas', workspaceId: '__genie__', state: 'idle', reason: null, handoff: at === null ? null : { text: 'done', at } }) as unknown as Row;
const deck = (ids: readonly string[] | null, more: Partial<GenieSnapshot> = {}): GenieSnapshot => ({ ...EMPTY_SNAPSHOT, deckItems: ids === null ? null : ids.map(item), agents: [atlas(null)], ...more });

let settings: Record<string, boolean> = { notification_sounds: false };
function Window({ snapshot }: { snapshot: GenieSnapshot }) {
    const { alertToasts, dismissAlert, showAlert } = useAlertToasts(snapshot.deckItems, snapshot.agents);
    useSaidAlerts(snapshot, settings, showAlert);
    return <AlertToasts toasts={alertToasts} onDismiss={dismissAlert} />;
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
let focused = true;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true; focused = true; settings = { notification_sounds: false };
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const show = (snapshot: GenieSnapshot) => act(() => root.render(<Window snapshot={snapshot} />));
const said = () => [...host.querySelectorAll('[data-alert-toast]')].map((t) => /about ([^\s×]+)/.exec(t.textContent ?? '')?.[1] ?? t.textContent);

describe('the notice of what waited goes when it is settled', () => {
    it.each(['appr_1', 'approval:agent_a', 'tynnreq_7', 'q_1', 'msg_1'])('%s, by its id, and no other', (id) => {
        show(deck([]));
        show(deck([id, 'appr_other']));
        expect(said().sort()).toEqual([id, 'appr_other'].sort());
        show(deck(['appr_other']));
        expect(said()).toEqual(['appr_other']);
    });

    it('one beyond the three that are drawn goes too', () => {
        show(deck([]));
        show(deck(['appr_1', 'appr_2', 'appr_3', 'appr_4', 'appr_5']));
        expect(host.querySelector('[data-alert-more]')!.textContent).toBe('+2 more');
        show(deck([]));
        expect(host.textContent).toBe('');
    });

    it('a finish waits for nobody: its notice stays its time', () => {
        show(deck([]));
        show(deck(['appr_1'], { agents: [atlas(5)] }));
        show(deck([], { agents: [atlas(5)] }));
        expect(host.textContent).toContain('done');
        expect(host.textContent).not.toContain('appr_1');
    });

    it('a Deck that is not read says nothing of what waits, so nothing goes', () => {
        show(deck([]));
        show(deck(['appr_1']));
        show(deck(null));
        expect(said()).toEqual(['appr_1']);
        show(deck([]));
        expect(said()).toEqual([]);
    });

    it('with Genie behind another app, the system’s notification is taken back', () => {
        const open = new Set<string>();
        vi.stubGlobal('Notification', class {
            static permission = 'granted';
            constructor(_title: string, readonly options: { body: string }) { open.add(options.body); }
            close(): void { open.delete(this.options.body); }
        });
        focused = false;
        show(deck([]));
        show(deck(['appr_1', 'appr_2']));
        expect([...open].map((b) => b.split(' ').at(-1))).toEqual(['appr_1', 'appr_2']);
        show(deck(['appr_2']));
        expect([...open].map((b) => b.split(' ').at(-1))).toEqual(['appr_2']);
    });
});

describe('a Broken notice goes when the agent is no longer broken', () => {
    const row = (id: string, state: string) => ({ id, name: id, workspaceId: '__genie__', state, reason: state === 'broken' ? `about ${id}` : null, handoff: null }) as unknown as Row;
    const rows = (atlasState: string, wren = 'idle') => deck([], { agents: [row('atlas', atlasState), row('wren', wren)] });

    it.each(['starting', 'working', 'idle', 'stopped'])('%s: it goes, and another agent’s stays', (state) => {
        show(rows('idle'));
        show(rows('broken', 'broken'));
        expect(said().sort()).toEqual(['atlas', 'wren']);
        show(rows('broken', 'broken'));
        expect(said().sort()).toEqual(['atlas', 'wren']);
        show(rows(state, 'broken'));
        expect(said()).toEqual(['wren']);
    });

    it('an agent that is not listed for a moment (the host is out of reach) keeps its notice', () => {
        show(rows('idle'));
        show(rows('broken'));
        show(deck([], { agents: [] }));
        expect(said()).toEqual(['atlas']);
    });

    it('with Genie behind another app, the system’s notification is taken back', () => {
        const open = new Set<string>();
        vi.stubGlobal('Notification', class {
            static permission = 'granted';
            constructor(_title: string, readonly options: { body: string }) { open.add(options.body); }
            close(): void { open.delete(this.options.body); }
        });
        focused = false;
        show(rows('idle'));
        show(rows('broken'));
        expect([...open]).toEqual(['Broken: about atlas']);
        show(rows('working'));
        expect([...open]).toEqual([]);
    });
});

describe('what a council asks has a card that stays, so no passing notice says it beside that (Tynn #1199)', () => {
    const ASK = 'council_kit/kit-0001/start';

    it('with Genie in front the card is all; another approval still has its notice (CONTROL)', () => {
        show(deck([]));
        show(deck([ASK, 'appr_1']));
        expect(said()).toEqual(['appr_1']);
    });

    it('under Do Not Disturb nothing says it until that goes off, when it is a card (Tynn #1768)', () => {
        settings = { notification_sounds: false, do_not_disturb: true };
        show(deck([]));
        show(deck([ASK]));
        expect(said()).toEqual([]);
        settings = { notification_sounds: false, do_not_disturb: false };
        show(deck([ASK]));
        expect(said()).toEqual([]);
    });

    it('with Genie behind another app the system says it, and takes it back when it is settled', () => {
        const open: string[] = [];
        vi.stubGlobal('Notification', class {
            static permission = 'granted';
            constructor(_title: string, readonly options: { body: string }) { open.push(options.body); }
            close(): void { open.splice(open.indexOf(this.options.body), 1); }
        });
        focused = false;
        show(deck([]));
        show(deck([ASK]));
        expect(open).toEqual([expect.stringContaining(ASK)]);
        show(deck([]));
        expect(open).toEqual([]);
    });
});
