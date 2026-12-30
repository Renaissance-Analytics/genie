import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRESETS, SCHEMAS, WORKFLOW_V2, isInstant, validateRecord, type RecordKind } from '../src/core/council/index.js';

/*
 * THE COUNCIL RECORDS AND THEIR SCHEMAS (Tynn #863). Every rule a council runs by is its owner's: a charter or workflow
 * with one missing is refused with it named, the quorum included, and one that tries to switch off a framework invariant
 * is refused too. The cases are vectors/records.json, which another implementation runs as well.
 */

const DIR = join(__dirname, '../src/core/council');
interface Case { name: string; kind: RecordKind; set?: object; unset?: string[]; problems: [string, string][] }
const { bases, cases } = JSON.parse(readFileSync(join(DIR, 'vectors/records.json'), 'utf8')) as { bases: Record<RecordKind, Record<string, unknown>>; cases: Case[] };

const sorted = (pairs: readonly (readonly [string, string])[]) => pairs.map((p) => p.join(' ')).sort();
const problemsOf = (kind: RecordKind, value: unknown) => sorted(validateRecord(kind, value).map((p) => [p.path, p.code] as const));
const without = (value: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(Object.entries(value).filter(([k]) => !keys.includes(k)));

describe('the vectors', () => {
    it('are all here', () => expect(cases).toHaveLength(158));

    it.each(cases.map((c) => [`${c.kind}: ${c.name}`, c] as const))('%s', (_name, c) => {
        expect(problemsOf(c.kind, { ...without(bases[c.kind], ...(c.unset ?? [])), ...c.set })).toEqual(sorted(c.problems));
    });
});

describe('the quorum', () => {
    it('has no default, and the refusal says so', () => {
        expect(validateRecord('workflow', without(bases.workflow, 'quorum'))).toEqual([
            { path: 'quorum', code: 'missing', message: 'quorum is not set, and there is no default' },
        ]);
    });
});

describe('the schemas', () => {
    const KINDS: RecordKind[] = ['charter', 'workflow', 'proposal', 'petition', 'ballot', 'signed-ballot', 'ruling'];

    it('are the files in schemas/, one for each kind, and v1', () => {
        expect(Object.keys(SCHEMAS).sort()).toEqual([...KINDS].sort());
        for (const kind of KINDS) {
            const file = JSON.parse(readFileSync(join(DIR, 'schemas', `${kind}.v1.schema.json`), 'utf8'));
            expect(SCHEMAS[kind]).toEqual(file);
            expect(file.properties.schema).toEqual({ const: `council/${kind}.v1` });
            expect(file.title).toBe(`council/${kind}.v1`);
        }
    });

    it('a workflow has a second version: the first one’s rules, and what a vote costs its members', () => {
        const file = JSON.parse(readFileSync(join(DIR, 'schemas', 'workflow.v2.schema.json'), 'utf8')), first = SCHEMAS.workflow as { required: string[] };
        expect(WORKFLOW_V2).toEqual(file);
        expect(file.properties.schema).toEqual({ const: 'council/workflow.v2' });
        expect(file.additionalProperties).toBe(false);
        expect(file.required.filter((f: string) => !first.required.includes(f))).toEqual(['needs', 'asks', 'others', 'delivery', 'closes', 'tells']);
        expect(first.required.filter((f) => !file.required.includes(f))).toEqual([]);
    });

    it('describe each of their required fields', () => {
        for (const kind of KINDS) {
            const { properties, required } = SCHEMAS[kind] as { properties: object; required: string[] };
            expect(required.filter((f) => !Object.hasOwn(properties, f)), kind).toEqual([]);
        }
    });

    it.each(KINDS)('%s: refuses a value that is not a record at all', (kind) => {
        for (const value of [null, undefined, 'x', 1, [], [bases[kind]]]) expect(validateRecord(kind, value).length, String(value)).toBeGreaterThan(0);
    });
});

describe('a record before it is signed', () => {
    it('is checked for everything but its signature', () => {
        const draft = without(bases.charter, 'key_id', 'signature');
        expect(problemsOf('charter', draft)).toEqual(['key_id missing', 'signature missing']);
        expect(validateRecord('charter', draft, { unsigned: true })).toEqual([]);
        expect(validateRecord('charter', without(draft, 'owners'), { unsigned: true }).map((p) => p.path)).toEqual(['owners']);
    });
});

describe('the presets', () => {
    // §2.3's table.
    it.each([
        ['consent', 'escalate', { decision_method: 'consent', quorum: 'none', blocking_threshold: 1, blocking_severities: ['blocker', 'major'], rounds: 2, round_hours: [72, 48], extension_hours: 24, silence_outcomes: ['silent', 'unreachable', 'undelivered', 'invalid'], unopposed_rule: 'escalate', after: ['notify'] }],
        ['majority', 'proceed_and_notify', { decision_method: 'majority', majority: { num: 1, den: 2 }, quorum: { num: 1, den: 2 }, rounds: 1, round_hours: [72], extension_hours: 0, silence_outcomes: ['silent'], unopposed_rule: 'escalate', after: ['notify'] }],
        ['unanimous', 'escalate', { decision_method: 'unanimous', quorum: 'all_required', rounds: 1, round_hours: [72], extension_hours: 24, silence_outcomes: ['silent', 'unreachable', 'undelivered', 'invalid'], unopposed_rule: 'escalate', after: ['notify'] }],
    ])('%s is as the spec writes it', (id, policy, workflow) => {
        const preset = PRESETS.find((p) => p.id === id);
        expect(preset).toEqual({ id, member_silence_policy: policy, workflow });
    });

    it('are three, and none is a workflow by itself: who may start and who decides is the owner\'s to say', () => {
        expect(PRESETS.map((p) => p.id)).toEqual(['consent', 'majority', 'unanimous']);
        for (const p of PRESETS) {
            const named = { schema: 'council/workflow.v1', project: 'project-1', kind: 'convention', version: 1, ...p.workflow };
            expect(validateRecord('workflow', named, { unsigned: true }).map((x) => `${x.path} ${x.code}`)).toEqual(['initiation missing', 'escalate_to missing']);
            expect(validateRecord('workflow', { ...named, initiation: 'owner_gate', escalate_to: { persons: ['person-1'] } }, { unsigned: true })).toEqual([]);
        }
    });
});

describe('a time', () => {
    it.each([['2026-02-28T23:59:59Z', true], ['2028-02-29T00:00:00Z', true], ['2026-02-29T00:00:00Z', false], ['2026-01-01T24:00:00Z', false], ['2026-13-01T00:00:00Z', false], ['2026-01-01T00:00:00.000Z', false], ['2026-01-01', false], ['', false]])('%s: %s', (text, real) => {
        expect(isInstant(text)).toBe(real);
    });
});
