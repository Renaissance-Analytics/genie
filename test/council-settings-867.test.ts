import { describe, expect, it } from 'vitest';
import { councilActionOf, councilSettingsRoute, rulesFor } from '../src/core/council-page.js';
import { BLANK_WORKFLOW, SETTINGS, draftOf, whole, withPreset, workflowOf, type WorkflowDraft, type WorkflowEdit } from '../src/core/council-settings.js';
import { PRESETS, generateKey, signRecord } from '../src/core/council/index.js';
import { councilsOnPhone, mobileHash, mobileView } from '../src/core/mobile.js';
import { parseRoute } from '../src/core/route.js';

/** A COUNCIL'S SETTINGS AS A PERSON TYPES THEM (Tynn #867 part 2): nothing filled in silently, and nothing lost. */
const editOf = (preset: 'consent' | 'majority' | 'unanimous'): WorkflowEdit => {
    const { escalate_to: _e, after: _a, ...rules } = rulesFor({ preset, start: 'owner_gate', project: 'ui', kind: 'convention' }, 'p')!.workflow;
    return rules;
};
const signed = (rules: WorkflowEdit) => signRecord('workflow', { ...rules, escalate_to: { persons: ['p'] }, after: ['notify'], schema: 'council/workflow.v1', version: 1 }, generateKey().secret_key);
const missing = (d: WorkflowDraft): string | null => { const r = workflowOf(d); return 'missing' in r ? r.missing : null; };

describe('a workflow as it is typed', () => {
    it('A BLANK ONE HAS NOTHING CHOSEN, and asks for each rule by name until all are', () => {
        let d = BLANK_WORKFLOW;
        const asked: string[] = [];
        for (const step of [{ project: 'ui' }, { kind: 'convention' }, { start: 'named' }, { named: ['a'] }, { method: 'consent' }, { severities: ['blocker'] }, { threshold: '1/3' }, { hours: '72, 48' }, { extension: '0' }, { quorum: 'some' }, { enough: '2' }, { silence: ['silent'] }, { unopposed: 'unless_stale' }, { days: '90' }] as const) {
            const now = missing(d);
            expect(now).not.toBeNull();
            expect(asked).not.toContain(now);
            asked.push(now!);
            d = { ...d, ...step };
        }
        const made = workflowOf(d) as { rules: WorkflowEdit };
        expect(made.rules).toEqual({
            project: 'ui', kind: 'convention', initiation: { members: ['a'] }, rounds: 2, round_hours: [72, 48], extension_hours: 0, decision_method: 'consent', blocking_threshold: { num: 1, den: 3 }, blocking_severities: ['blocker'],
            quorum: { count: 2 }, silence_outcomes: ['silent'], unopposed_rule: { approve_unless_stale: { max_age_days: 90 } },
        });
        expect(() => signed(made.rules)).not.toThrow();
    });

    it.each(PRESETS.map((p) => p.id))('%s: from the preset or from the record, the same rules come back, and they can be signed', (id) => {
        const rules = editOf(id);
        expect(workflowOf(draftOf(rules))).toEqual({ rules });
        expect(workflowOf(withPreset({ ...BLANK_WORKFLOW, project: 'ui', kind: 'convention', start: 'owner_gate' }, PRESETS.find((p) => p.id === id)!))).toEqual({ rules });
        expect(() => signed(rules)).not.toThrow();
    });

    it('A PRESET CHOOSES NOT who starts a vote, nor for what', () => { expect(missing(withPreset({ ...BLANK_WORKFLOW, project: 'ui', kind: 'x' }, PRESETS[0]!))).toBe('Choose who starts a vote'); });

    it.each([[{ hours: '72,' }], [{ hours: '0' }], [{ hours: '1.5' }], [{ threshold: '0' }], [{ threshold: '3/2' }], [{ threshold: '1/2/3' }], [{ extension: '' }], [{ kind: 'Two words' }], [{ severities: [] }]] as Partial<WorkflowDraft>[][])('%j is not taken', (over) => {
        expect(missing({ ...draftOf(editOf('consent')), ...over })).not.toBeNull();
    });
    it('a majority of all of them could never be passed, so it is asked again', () => { expect(missing({ ...draftOf(editOf('majority')), majority: '2/2' })).toBe('Say how much must approve: more than 1/2'); });
    it('a whole number is one', () => { expect([whole('7', 0), whole(' 7 ', 0), whole('0', 1), whole('-1', 0), whole('1e3', 0), whole('', 0)]).toEqual([7, 7, null, null, null, null]); });
});

describe('what a client sends', () => {
    const charter = { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' } as const;
    it('is taken exactly, and no field of the owner’s goes along', () => {
        expect(councilActionOf({ kind: 'set-charter', council: 'c', version: 2, charter: { ...charter, owners: ['x'], owner_votes: { weight: 9 } } })).toEqual({ kind: 'set-charter', council: 'c', version: 2, charter });
        expect(councilActionOf({ kind: 'set-workflow', council: 'c', version: 0, workflow: editOf('consent') })).toEqual({ kind: 'set-workflow', council: 'c', version: 0, workflow: editOf('consent') });
        expect(councilActionOf({ kind: 'set-weight', council: 'c', member: 'a', was: 1, weight: 3 })).toEqual({ kind: 'set-weight', council: 'c', member: 'a', was: 1, weight: 3 });
        expect(councilActionOf({ kind: 'set-steward', council: 'c', member: null })).toEqual({ kind: 'set-steward', council: 'c', member: null });
        for (const kind of ['save-copy', 'set-aside']) expect(councilActionOf({ kind, folder: '/elsewhere' })).toEqual({ kind });
    });
    it.each([
        { kind: 'set-charter', council: 'c', charter }, { kind: 'set-charter', council: 'c', version: 1, charter: { ...charter, ballot_visibility: 'all' } }, { kind: 'set-charter', council: 'c', version: 1, charter: { ...charter, default_weight: 1.5 } },
        { kind: 'set-workflow', council: 'c', version: 1 }, { kind: 'set-workflow', council: 'c', version: 1, workflow: { ...editOf('consent'), initiation: { members: [1] } } }, { kind: 'set-weight', council: 'c', member: 'a', weight: 3 }, { kind: 'set-steward', council: 'c' },
    ])('%j is not an action', (action) => { expect(councilActionOf(action)).toBeNull(); });
});

it('its address leads to it, on the desktop and on a phone', () => {
    const address = councilSettingsRoute('ui-kit');
    expect(parseRoute(address)).toMatchObject({ surface: 'councils', council: 'ui-kit', ref: SETTINGS });
    expect(mobileView(mobileHash(councilsOnPhone(address)))).toEqual({ kind: 'councils', council: 'ui-kit', ref: SETTINGS });
});
