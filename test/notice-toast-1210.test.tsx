// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityNeeds } from '../src/core/activity.js';
import { alertsBetween } from '../src/core/alert-diff.js';
import { EMPTY_TOASTS, toastReducer, toastView } from '../src/core/approval-toasts.js';
import { needsYouCount, type DeckItem } from '../src/core/deck.js';
import { cueOfAlert } from '../src/core/sound-cues.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { TynnApprovals } from '../src/main/tynn-approvals.js';
import { startRefusal } from '../src/main/workspace-ops-host.js';
import { playAlertSound } from '../src/renderer/alert-sound.js';
import { EMPTY_SNAPSHOT, NO_TERMINALS, type GenieSnapshot } from '../src/renderer/bridge.js';
import { AlertToasts } from '../src/renderer/components/AlertToasts.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';
import { useAlertToasts } from '../src/renderer/use-alerts.js';
import { useSaidAlerts } from './helpers/small-notices.js';

/**
 * A NOTICE THAT ASKS FOR NO APPROVAL IS NOT ANNOUNCED AS ONE (Tynn #1210). What is left after an Approve ("writer is approved in
 * Tynn, but it is not running here") is under the same Deck prefix as the request it came from. It waits on the person, so it is
 * heard and counted, once; it is drawn where it is answered, so nothing says it a second time. Names are fixtures.
 */
vi.mock('../src/renderer/alert-sound.js', () => ({ playAlertSound: vi.fn() }));

const NOT_RUNNING = 'writer is approved in Tynn, but it is not running here';
const NOT_CONFIRMED = 'Genie cannot confirm yet that writer was approved';
const NOT_CREATED = 'writer was not created';
const request = {
    id: 'r1', kind: 'agent', project_id: 'p1', digest: 'd1', requested_at: '2026-12-22T10:00:00Z',
    agent_request: { name: 'writer', agent: 'planner', role: 'Reviewer', reason: 'The guide needs a second reader.', description: 'Reviews.', note: '', can: [], cannot: [] },
};
type Start = { ok: true } | { ok: false; reason: string };

/** The real class: a request that waits, and what is left once it was approved. */
async function genie(status = 'executed', start: Start = { ok: false, reason: 'The limit is reached.' }) {
    let disk: unknown = [];
    let down = false;
    let rows: unknown[] = [request];
    const make = () => new TynnApprovals({
        tynn: {
            signedIn: () => true, credentialId: () => 'c1', person: () => 'person-1',
            request: async (_path: string, init: { method: string }) => {
                if (down) throw new Error('network down');
                if (init.method === 'POST') rows = [];
                const body = init.method === 'GET' ? { approvals: rows } : { approval: { id: 'r1', status, error: null, agent: status === 'executed' ? { name: 'writer', purpose: 'Reviews.' } : null } };
                return { ok: true, status: 200, json: async () => body };
            },
        },
        workspaceOf: () => 'w1', agentNamed: () => null, create: async () => ({ ok: true, id: 'a-writer' }), start: async () => start, running: () => false,
        kept: { load: () => disk, save: async (kept) => { disk = kept; } }, held: () => false, log: () => {}, now: () => Date.UTC(2026, 11, 22, 12),
    });
    let approvals = make();
    await approvals.tick();
    const press = (optionId: string) => answerDeck({ kind: 'deck.answer', item: { id: approvals.items()[0]!.id }, optionId, note: '' } as DeckAnswerAction, { deckItems: () => approvals.items(), approvals: { resolve: () => true }, tynnApprovals: approvals, deliverToAgent: async () => true } as unknown as DeckAnswerPorts);
    return {
        items: () => approvals.items(), press,
        /** The Approve is sent, no answer comes back, and Genie starts again while Tynn is away. */
        lost: async () => { down = true; await press('approve').catch(() => {}); approvals = make(); await approvals.tick(); },
    };
}
const left = {
    [NOT_RUNNING]: async () => { const g = await genie(); await g.press('approve'); return g.items(); },
    [NOT_CREATED]: async () => { const g = await genie('failed'); await g.press('approve'); return g.items(); },
    [NOT_CONFIRMED]: async () => { const g = await genie(); await g.lost(); return g.items(); },
};
const heard = (before: readonly DeckItem[], now: readonly DeckItem[]) => alertsBetween({ deckItems: before, agents: [] }, { deckItems: now, agents: [] });

describe('what is left after an Approve', () => {
    it.each(Object.keys(left) as Array<keyof typeof left>)('"%s" needs the person, in its own workspace, and is no approval', async (title) => {
        const items = await left[title]!();
        expect(items.map((i) => i.title)).toEqual([title]);
        const alerts = heard([], items);
        expect(alerts).toEqual([{ kind: 'genieneeds', workspace: 'w1', agent: 'Tynn', agentId: null, detail: title, deckId: items[0]!.id }]);
        // Its Activity row offers what the notice does.
        const cue = { ...cueOfAlert(alerts[0]!, 1, 'c'), seen: false };
        expect(activityNeeds(cue, new Map([[items[0]!.id, items[0]!]]))?.action).toBe(title === NOT_CREATED ? 'review' : 'retry');
    });

    it('CONTROL: the request itself is an approval', async () => {
        const g = await genie();
        expect(heard([], g.items()).map((a) => a.kind)).toEqual(['approval']);
    });
});

describe('in the window', () => {
    function Window({ snapshot }: { snapshot: GenieSnapshot }) {
        const { alertToasts, dismissAlert, showAlert } = useAlertToasts(snapshot.deckItems, snapshot.agents);
        useSaidAlerts(snapshot, { notification_sounds: true }, showAlert);
        return <AlertToasts toasts={alertToasts} onDismiss={dismissAlert} />;
    }
    const outside: string[] = [];
    let host: HTMLDivElement, root: Root, focused = true;
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        focused = true; outside.length = 0;
        vi.mocked(playAlertSound).mockClear();
        vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
        vi.stubGlobal('Notification', class { static permission = 'granted'; constructor(_title: string, o: { body: string }) { outside.push(o.body); } close() {} });
        host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    });
    afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
    const show = (deckItems: DeckItem[]) => act(() => root.render(<Window snapshot={{ ...EMPTY_SNAPSHOT, deckItems }} />));
    const passing = () => [...host.querySelectorAll('[data-alert-toast]')].map((t) => t.textContent ?? '');

    it('the notice is heard and counted once, and no second toast stands beside its card', async () => {
        const g = await genie();
        show([]);
        show(g.items());
        // CONTROL: a passing toast is drawn here for what does wait for approval.
        expect(passing().join()).toContain('Waits for approval');
        expect(playAlertSound).toHaveBeenCalledTimes(1);
        await g.press('approve');
        const items = g.items();
        show(items);
        expect(passing()).toEqual([]);
        expect(playAlertSound).toHaveBeenCalledTimes(2);
        expect(needsYouCount(items)).toBe(1);
        expect(toastView(toastReducer(EMPTY_TOASTS, { kind: 'items', items, dnd: false }), items).ids).toEqual([items[0]!.id]);
    });

    it('with Genie behind another app, the system says that it needs the person', async () => {
        focused = false;
        show([]);
        show(await left[NOT_RUNNING]!());
        expect(outside).toEqual([`Needs you: ${NOT_RUNNING}`]);
    });
});

describe('the cap on running agents', () => {
    it('is named as the settings page names it, with no key', () => {
        const ops: WorkspaceOpsProps = {
            asleep: false, agentCount: 1, removePreview: false, lastOutcome: null, onHibernate: () => {}, onWake: () => {}, onPreviewRemove: () => {}, onConfirmRemove: () => {}, onCancelRemove: () => {},
            settings: { values: { agent_cap: '4' }, overridden: [], onSet: () => {}, onReset: () => {} },
        };
        const html = renderToStaticMarkup(<Workspace view="settings" workspace={{ id: 'shop', name: 'shop', path: '/w/shop' }} terminals={NO_TERMINALS} ops={ops} />);
        const said = startRefusal({ registry: { workspace: () => ({ id: 'shop' }), nameOf: () => 'shop' } }, { workspaceId: 'shop', name: 'writer' } as never, { running: 4, cap: 4 })!;
        const named = /“([^”]+)”/.exec(said)?.[1];
        expect(named).toBeTruthy();
        const row = html.slice(html.indexOf('data-ws-setting="agent_cap"'));
        expect(row.indexOf(named!)).toBeGreaterThan(-1);
        expect(row.indexOf(named!)).toBeLessThan(row.indexOf('<option'));
        expect(said).not.toMatch(/agent_cap|\w_\w/);
    });
});
