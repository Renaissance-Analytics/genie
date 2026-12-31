import { CanonicalError, MAX_DEPTH, canonicalize, isPlainObject } from './canonical.js';
import ballot from './schemas/ballot.v1.schema.json' with { type: 'json' };
import charter from './schemas/charter.v1.schema.json' with { type: 'json' };
import petition from './schemas/petition.v1.schema.json' with { type: 'json' };
import proposal from './schemas/proposal.v1.schema.json' with { type: 'json' };
import ruling from './schemas/ruling.v1.schema.json' with { type: 'json' };
import signedBallot from './schemas/signed-ballot.v1.schema.json' with { type: 'json' };
import workflow from './schemas/workflow.v1.schema.json' with { type: 'json' };
import workflow2 from './schemas/workflow.v2.schema.json' with { type: 'json' };
import { COST_KEYS, type Fraction, type Problem, type ProblemCode, type RecordKind, type Ruling, type Workflow } from './types.js';

/**
 * WHETHER A VALUE IS A COUNCIL RECORD (Tynn #863). The schemas are the contract and are read as they are: this is a reader
 * of the JSON Schema keywords they use, not a second list of the rules. What JSON Schema cannot say is in `rules`, and in
 * the schemas' descriptions.
 *
 * A charter, a workflow and a ballot are STRICT: a field nobody knows is refused, so a rule is never silently dropped.
 * A proposal, a petition and a ruling ignore one, unless their `must_understand` names it (spec §3.4).
 */
export const SCHEMAS: Readonly<Record<RecordKind, Readonly<Record<string, unknown>>>> = {
    charter, workflow, proposal, petition, ballot, 'signed-ballot': signedBallot, ruling,
};

/** The second version of a workflow (Tynn #1442). One of the first stays what it was, byte for byte, and is held to its own schema. */
export const WORKFLOW_V2: Readonly<Record<string, unknown>> = workflow2;
/** A workflow about to be signed: of the second version as soon as it says one of that version's rules, and then it has to say all six. */
export function workflowRecord(rules: Omit<Workflow, 'schema' | 'version' | 'key_id' | 'signature'>, version: number): Omit<Workflow, 'key_id' | 'signature'> {
    const said = Object.fromEntries(Object.entries(rules).filter(([, value]) => value !== undefined)) as typeof rules;
    return { ...said, schema: COST_KEYS.some((key) => said[key] !== undefined) ? 'council/workflow.v2' : 'council/workflow.v1', version };
}
const schemaOf = (kind: RecordKind, value: unknown): Schema => (kind === 'workflow' && isPlainObject(value) && value.schema === 'council/workflow.v2' ? WORKFLOW_V2 : SCHEMAS[kind]) as Schema;

export interface ValidateOptions {
    /** The record is about to be signed: its `key_id` and signature may be absent. */
    readonly unsigned?: boolean;
}

interface Schema {
    readonly $ref?: string;
    readonly $defs?: Readonly<Record<string, Schema>>;
    readonly type?: string | readonly string[];
    readonly const?: unknown;
    readonly enum?: readonly unknown[];
    readonly required?: readonly string[];
    readonly properties?: Readonly<Record<string, Schema>>;
    readonly additionalProperties?: boolean;
    readonly items?: Schema;
    readonly contains?: Schema;
    readonly minItems?: number;
    readonly maxItems?: number;
    readonly uniqueItems?: boolean;
    readonly pattern?: string;
    readonly minLength?: number;
    readonly maxLength?: number;
    readonly 'x-maxBytes'?: number;
    readonly minimum?: number;
    readonly maximum?: number;
    readonly anyOf?: readonly Schema[];
    readonly allOf?: readonly Schema[];
    readonly not?: Schema;
    readonly if?: Schema;
    readonly then?: Schema;
    readonly else?: Schema;
}

const at = (path: string, key: string | number): string => (typeof key === 'number' ? `${path}[${key}]` : path ? `${path}.${key}` : key);
const problem = (path: string, code: ProblemCode, message: string): Problem => ({ path, code, message: `${path || 'the record'} ${message}` });

const typeOf = (value: unknown): string =>
    value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;

/** `value` against `schema`: every problem, by the path it is at. */
function check(schema: Schema, value: unknown, path: string, root: Schema): Problem[] {
    const out: Problem[] = [];
    const bad = (message: string) => out.push(problem(path, 'bad_value', message));
    const into = (sub: Schema, v: unknown = value, p: string = path) => out.push(...check(sub, v, p, root));

    if (schema.$ref) into(root.$defs![schema.$ref.slice('#/$defs/'.length)]!);
    if (schema.type !== undefined) {
        const types = typeof schema.type === 'string' ? [schema.type] : schema.type;
        if (!types.includes(typeOf(value))) return [...out, problem(path, 'wrong_type', `must be ${types.join(' or ')}`)];
    }
    if (schema.const !== undefined && value !== schema.const) bad(`must be ${JSON.stringify(schema.const)}`);
    if (schema.enum && !schema.enum.includes(value)) bad(`must be one of ${schema.enum.join(', ')}`);

    if (isPlainObject(value)) {
        for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) out.push(problem(at(path, key), 'missing', 'is not set, and there is no default'));
        for (const [key, item] of Object.entries(value)) {
            if (schema.properties && Object.hasOwn(schema.properties, key)) into(schema.properties[key]!, item, at(path, key));
            else if (schema.additionalProperties === false) out.push(problem(at(path, key), 'unknown_field', 'is not a field of this record'));
        }
    } else if (Array.isArray(value)) {
        if (schema.items) value.forEach((item, i) => into(schema.items!, item, at(path, i)));
        if (value.length < (schema.minItems ?? 0)) bad(`needs at least ${schema.minItems}`);
        if (value.length > (schema.maxItems ?? Infinity)) bad(`has more than ${schema.maxItems}`);
        if (schema.uniqueItems && new Set(value.map(canonicalize)).size < value.length) bad('lists something twice');
        if (schema.contains && !value.some((item) => check(schema.contains!, item, path, root).length === 0)) bad(`must include ${JSON.stringify(schema.contains.const)}`);
    } else if (typeof value === 'string') {
        // JSON Schema counts characters, not UTF-16 units.
        const length = [...value].length;
        if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) bad('is not written as it must be');
        if (length < (schema.minLength ?? 0)) bad('is empty');
        if (length > (schema.maxLength ?? Infinity)) bad(`is longer than ${schema.maxLength} characters`);
        if (new TextEncoder().encode(value).length > (schema['x-maxBytes'] ?? Infinity)) bad(`is longer than ${schema['x-maxBytes']} bytes`);
    } else if (typeof value === 'number') {
        if (value < (schema.minimum ?? -Infinity)) bad(`must be at least ${schema.minimum}`);
        if (value > (schema.maximum ?? Infinity)) bad(`must be at most ${schema.maximum}`);
    }

    schema.allOf?.forEach((sub) => into(sub));
    if (schema.anyOf && !schema.anyOf.some((sub) => check(sub, value, path, root).length === 0)) bad('is none of the forms it may take');
    if (schema.not && check(schema.not, value, path, root).length === 0) {
        const field = schema.not.required?.[0];
        out.push(field === undefined ? problem(path, 'bad_value', 'is not allowed') : problem(at(path, field), 'not_allowed', 'does not apply here'));
    }
    if (schema.if) {
        const branch = check(schema.if, value, path, root).length === 0 ? schema.then : schema.else;
        if (branch) into(branch);
    }
    return out;
}

/** What has no canonical form, and object keys that are decimal integers: some languages turn those into list positions. */
function unwritable(value: unknown, path: string, depth: number): Problem[] {
    const list = Array.isArray(value);
    if ((list || isPlainObject(value)) && depth < MAX_DEPTH) {
        if (list) return Array.from(value as unknown[], (item, i) => unwritable(item, at(path, i), depth + 1)).flat();
        return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => [
            ...(/^-?\d+$/.test(key) ? [problem(at(path, key), 'integer_key', 'is a whole number, which a key may not be')] : []),
            ...unwritable(key, at(path, key), depth + 1), ...unwritable(item, at(path, key), depth + 1),
        ]);
    }
    try {
        canonicalize(value);
        return depth < MAX_DEPTH || typeof value !== 'object' || value === null ? [] : [problem(path, 'not_canonical', `is more than ${MAX_DEPTH} levels deep`)];
    } catch (error) {
        if (error instanceof CanonicalError) return [problem(path, 'not_canonical', `cannot be signed: ${error.message}`)];
        throw error;
    }
}

/** Whether a text is a real UTC time in whole seconds, as every council record writes one. */
export function isInstant(text: string): boolean {
    const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(text) ? Date.parse(text) : Number.NaN;
    return !Number.isNaN(ms) && new Date(ms).toISOString() === text.replace('Z', '.000Z');
}

const isFraction = (value: unknown): value is Fraction => isPlainObject(value) && 'num' in value;

/** The rules between fields that the schemas can only describe. `value` already fits its schema. */
function rules(kind: RecordKind, value: Record<string, unknown>): Problem[] {
    const out: Problem[] = [];
    const bad = (path: string, message: string) => out.push(problem(path, 'bad_value', message));
    for (const field of ['deadline', 'signed_at', 'decided_at']) {
        if (Object.hasOwn(SCHEMAS[kind].properties as object, field) && !isInstant(value[field] as string)) bad(field, 'is not a real time');
    }
    if (kind === 'workflow') {
        const w = value as unknown as Workflow;
        if (w.round_hours.length !== w.rounds) bad('round_hours', `must have one window for each of the ${w.rounds} rounds`);
        for (const field of ['quorum', 'blocking_threshold'] as const) {
            const f = w[field];
            if (isFraction(f) && f.num > f.den) bad(field, 'is more than the whole');
        }
        if (w.majority && w.majority.num >= w.majority.den) bad('majority', 'must be less than the whole: more than all of it can never approve');
    }
    if (kind === 'signed-ballot') out.push(...validateRecord('ballot', value.ballot).map((p) => ({ ...p, path: at('ballot', p.path) })));
    if (kind === 'ruling') {
        const { override, decided_by, state, rounds } = value as unknown as Ruling;
        const last = rounds.at(-1)?.weighing;
        // What members voted on is decided by them, or over them by an owner who says why (spec §2.6).
        if (!override && last && decided_by !== 'tally' && state !== 'revoked') bad('override', 'is not given, and an owner decided what was voted on');
        const blocked = last !== undefined && (last.threshold === null ? last.blocking_weight > 0 : last.blocking_weight >= last.threshold);
        if (override?.decision === 'approve' && blocked && !override.acknowledged.length) bad('override.acknowledged', 'names none of the objections it was approved over');
        if (override && override.by !== decided_by) bad('override.by', 'is not who decided');
        if (override && state !== ({ approve: 'approved', reject: 'rejected', revoke: 'revoked' } as const)[override.decision]) bad('override.decision', 'is not what was decided');
    }
    return out;
}

/** Every problem with `value` as a record of `kind`; empty when it is one. Never throws on what it is given. */
export function validateRecord(kind: RecordKind, value: unknown, options: ValidateOptions = {}): readonly Problem[] {
    const written = unwritable(value, '', 0);
    if (written.length) return written;
    const schema = schemaOf(kind, value);
    const record = options.unsigned && isPlainObject(value)
        ? { ...value, key_id: '0'.repeat(16), [kind === 'signed-ballot' ? 'ballot_sig' : 'signature']: `${'A'.repeat(86)}==` }
        : value;
    const problems = check(schema, record, '', schema);
    if (isPlainObject(record) && schema.properties!.must_understand && Array.isArray(record.must_understand)) {
        for (const field of record.must_understand) {
            if (typeof field === 'string' && !Object.hasOwn(schema.properties!, field)) problems.push(problem(field, 'must_understand', 'must be understood to read this record, and this version does not know it'));
        }
    }
    return problems.length ? problems : rules(kind, record as Record<string, unknown>);
}
