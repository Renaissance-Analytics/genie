import { describe, expect, it } from 'vitest';
import { addressOf, routeOfAddress } from '../src/core/address.js';
import {
    NEW_COUNCIL, barOf, barParts, councilActionOf, councilRoute, isCouncilRoute, missingIn, needsReason, notYet, openCount, ruleLines, rulesFor, subjectsOf,
    type NewCouncil, type VoteRow,
} from '../src/core/council-page.js';
import { PRESETS } from '../src/core/council/presets.js';
import { councilsOnPhone, mobileHash, mobileView } from '../src/core/mobile.js';
import { railSurfacesFor } from '../src/core/rail-view.js';
import { formatRoute, parseRoute } from '../src/core/route.js';
import { SERVABLE } from '../src/renderer/bridge.js';

/** THE COUNCILS PAGE'S MODEL (Tynn #867): what is drawn of the host's answer, and what a person may send. */
const vote = (name: string, over: Partial<VoteRow> = {}): VoteRow => ({ member: { id: name, name, provider: null, here: true }, tier: 'required', weight: 1, verdict: null, ballot_id: null, words: null, blocking: false, ...over });
const FULL: NewCouncil = { name: 'UI kit', domain: 'the UI kit', subjects: ['style'], project: 'ui', kind: 'convention', members: ['agent-a'], preset: 'consent', start: 'owner_gate', asks: 'subject' };

describe('the vote, by weight', () => {
    it('counts who must vote, and of those only asked an objection', () => {
        expect(barOf([
            vote('a', { verdict: 'approve', weight: 2 }), vote('b', { verdict: 'object' }), vote('c'), vote('d', { verdict: 'abstain' }),
            vote('e', { tier: 'informed', verdict: 'approve', weight: 5 }), vote('f', { tier: 'informed', weight: 5 }), vote('g', { tier: 'informed', verdict: 'object', weight: 3 }),
        ])).toEqual({ approve: 2, object: 4, abstain: 1, waiting: 1 });
    });

    it.each([[{ approve: 1, object: 1, abstain: 1, waiting: 0 }, [33, 34, 33]], [{ approve: 2, object: 0, abstain: 0, waiting: 1 }, [67, 33]], [{ approve: 0, object: 0, abstain: 0, waiting: 0 }, []]] as const)('fills the bar exactly: %j', (bar, percents) => {
        const parts = barParts(bar);
        expect(parts.map((p) => p.percent)).toEqual(percents);
        expect(parts.reduce((n, p) => n + p.percent, 0)).toBe(percents.length ? 100 : 0);
    });

    it('counts as open what is not settled', () => {
        const proposals = (['awaiting_owner', 'round_open', 'awaiting_revision', 'escalated', 'approved', 'rejected', 'withdrawn', 'revoked'] as const).map((state) => ({ state }) as never);
        expect(openCount({ proposals })).toBe(4);
    });
});

describe('when a decision can be sent', () => {
    const view = { votes: [vote('atlas', { verdict: 'object', ballot_id: 2, blocking: true }), vote('birch', { verdict: 'object', ballot_id: 5, blocking: true }), vote('cedar', { verdict: 'object', ballot_id: 6 })] };
    it('approving over objections needs each confirmed by name, then a reason', () => {
        expect(notYet(view, 'approve', new Set(), 'Yes.')).toBe('Confirm the objection of atlas, birch');
        expect(notYet(view, 'approve', new Set([2]), 'Yes.')).toBe('Confirm the objection of birch');
        expect(notYet(view, 'approve', new Set([2, 5]), '  ')).toBe('Say why');
        expect(notYet(view, 'approve', new Set([2, 5]), 'Yes.')).toBeNull();
    });
    it('rejecting needs neither, revoking a reason, and approving with no objection nothing', () => {
        expect(notYet(view, 'reject', new Set(), '')).toBeNull();
        expect(notYet(view, 'revoke', new Set(), '')).toBe('Say why');
        expect(notYet({ votes: [vote('atlas', { verdict: 'approve' })] }, 'approve', new Set(), '')).toBeNull();
        expect([needsReason('start', 3), needsReason('reject', 3), needsReason('approve', 0), needsReason('approve', 1), needsReason('revoke', 0)]).toEqual([false, false, false, true, true]);
    });
});

describe('a new council', () => {
    it('chooses nothing by itself, and says what is missing, one at a time', () => {
        expect(NEW_COUNCIL).toEqual({ name: '', domain: '', subjects: [], project: '', kind: '', members: [], preset: null, start: null, asks: null });
        const steps: string[] = [];
        let now: NewCouncil = NEW_COUNCIL;
        for (const key of ['name', 'domain', 'subjects', 'project', 'kind', 'members', 'preset', 'start', 'asks'] as const) { steps.push(missingIn(now)!); now = { ...now, [key]: FULL[key] }; }
        expect(steps).toEqual(['Give it a name', 'Say what it decides', 'Name what its proposals touch', 'Choose a project', 'Name the kind of proposal it takes', 'Choose its members', 'Choose how it decides', 'Choose who starts a vote', 'Choose who must vote']);
        expect(missingIn(now)).toBeNull();
        expect(rulesFor({ ...FULL, preset: null }, 'p')).toBeNull();
        expect(rulesFor({ ...FULL, start: null }, 'p')).toBeNull();
    });

    it.each(PRESETS.map((p) => p.id))('%s: every rule that is set is on screen before it is', (preset) => {
        const { charter, workflow } = rulesFor({ ...FULL, preset }, 'person-1')!;
        expect(charter.owners).toEqual(['person-1']);
        expect(workflow).toMatchObject({ project: 'ui', kind: 'convention', initiation: 'owner_gate', escalate_to: { persons: ['person-1'] } });
        const lines = ruleLines({ charter, workflow }).map((l) => l.label);
        // Which line says each rule: one that is added and has none fails here.
        const says: Record<string, string> = {
            owners: 'Your vote', admission: 'Members', default_weight: 'Weight', default_silence_policy: 'Silent', ballot_visibility: 'Votes', owner_votes: 'Your vote', owner_step_up: 'Second check of you', amendment: 'Rule changes',
            decision_method: 'Decided', majority: 'Decided', blocking_threshold: 'Decided', blocking_severities: 'Decided', initiation: 'Starts', round_hours: 'Time to vote', extension_hours: 'Time to vote', rounds: 'Rounds',
            quorum: 'Quorum', silence_outcomes: 'Silent', unopposed_rule: 'Nobody must vote', escalate_to: 'No decision', after: 'After', project: '', kind: '',
            asks: 'Who must vote',
            // One value each until a person can set them (Tynn #1663).
            needs: '', others: '', delivery: '', closes: '', tells: '',
        };
        for (const key of [...Object.keys(charter), ...Object.keys(workflow)]) { expect(says, key).toHaveProperty(key); if (says[key]) expect(lines).toContain(says[key]); }
        expect(ruleLines({ charter, workflow }).every((l) => l.text !== '' && !l.text.includes('undefined'))).toBe(true);
    });

    it('reads its subjects from a list as it is typed', () => { expect(subjectsOf(' style, icons ,,style\nerrors')).toEqual(['style', 'icons', 'errors']); });
});

describe('what a client sent', () => {
    const decision = { kind: 'approve', council: 'c1', ref: 'UI-1', shown: { round: 1, digest: 'sha256:aa' }, acknowledged: [2], reason: 'Yes.' };
    it('is an action exactly, with nothing more', () => {
        expect(councilActionOf({ ...decision, extra: 1, decided_by: 'owner:x' })).toEqual(decision);
        expect(councilActionOf({ ...decision, shown: { round: null, digest: null } })).not.toBeNull();
        expect(councilActionOf({ kind: 'create', council: { ...FULL, name: ' UI kit ' } })).toEqual({ kind: 'create', council: FULL });
        expect(councilActionOf({ kind: 'check' })).toEqual({ kind: 'check' });
    });
    it.each([
        ['nothing', null], ['another kind', { kind: 'delete', council: 'c1' }], ['no round and digest', { ...decision, shown: undefined }], ['a round without its digest', { ...decision, shown: { round: 1, digest: null } }],
        ['a digest without a round', { ...decision, shown: { round: null, digest: 'x' } }], ['ids that are no ids', { ...decision, acknowledged: ['2'] }], ['no reason field', { ...decision, reason: undefined }],
        ['a council with no way to decide', { kind: 'create', council: { ...FULL, preset: null } }], ['one nobody starts', { kind: 'create', council: { ...FULL, start: 'anyone' } }], ['a member with no agent', { kind: 'add-member', council: 'c1' }],
    ])('%s is not one', (_what, value) => { expect(councilActionOf(value)).toBeNull(); });
});

describe('its address, on every client', () => {
    const ctx = { workstation: 'alphar', workspaces: [], agents: [] } as unknown as Parameters<typeof addressOf>[1];
    it.each([[null, null, 'genie://councils', '#councils'], ['ui-kit', null, 'genie://councils/ui-kit', '#councils=ui-kit'], ['ui-kit', 'UI KIT/1', 'genie://councils/ui-kit/UI%20KIT%2F1', '#councils=ui-kit&ref=UI%20KIT%2F1']] as const)('%s %s', (council, ref, route, hash) => {
        expect(councilRoute(council, ref)).toBe(route);
        expect(parseRoute(route)).toMatchObject({ surface: 'councils', council, ref });
        expect(formatRoute(parseRoute(route))).toBe(route);
        expect(addressOf(route, ctx)).toBe(route.replace('genie://', 'genie://alphar/'));
        expect(routeOfAddress(addressOf(route, ctx), ctx)).toBe(route);
        expect(mobileHash(councilsOnPhone(route))).toBe(hash);
        expect(mobileView(hash)).toEqual({ kind: 'councils', council, ref });
    });
    it('a broken one is a page that is not there, never a throw', () => {
        expect(parseRoute('genie://councils/%E0%A4%A')).toMatchObject({ surface: 'councils', council: '%E0%A4%A' });
        expect(mobileView('#councils=%E0%A4%A')).toMatchObject({ kind: 'councils' });
    });
    it('a card’s link is a council’s only when it goes there', () => {
        expect(['genie://councils', 'genie://councils/ui-kit', 'genie://councils-x', 'genie://agent/councils', 'https://a.example/councils', null].map(isCouncilRoute)).toEqual([true, true, false, false, false, false]);
    });
    it('Councils is on the rail', () => { expect(railSurfacesFor(SERVABLE)).toContain('councils'); });
});
