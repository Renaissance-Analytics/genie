import type { Shown } from '../core/deploy-view.js';
import { secretIn, secretName } from '../core/secret-scan.js';
import { redactSecrets, type AuditActor } from './deploy-audit.js';
import type { Given, ProviderStep, TargetSpec, Want } from './deploy-provider.js';

/**
 * WHAT WAS ASKED FOR, AS THE PERSON READS IT (Tynn #875). Who approves must see what an agent chose: the address a payment goes to is a plain
 * variable. So each command, field and plain value stands on the card whole, and the host takes it from what was asked: a provider's part
 * only names which of them a step sends. Hidden is only what is marked as a secret or looks like a key, and then it says so and whose it is.
 */
type Values = Readonly<Record<string, string>>;

/** A name that says it is a secret, or a value that looks like one. */
export const looksSecret = (name: string, value: string): boolean => secretName(name) || secretIn(`${name}=${value}`) !== null || secretIn(value) !== null || redactSecrets(value, []) !== value;

/** A command names its variables itself: `KEY=value node x`. What only points at one (`$KEY`) is none. */
const pointed = (text: string, to: string): string => text.replace(/[$](?:[A-Za-z_][A-Za-z0-9_]*|[{][A-Za-z_][A-Za-z0-9_]*[}])/g, () => to);
export const holdsSecret = (name: string, text: string): boolean => looksSecret(name, pointed(text, 'null')) || [...pointed(text, '$').matchAll(/(-{0,2}[A-Za-z_][A-Za-z0-9_-]*)[= ](?=["']?([^\s"'$][^\s"']*))/g)].some(([, key, value]) => /^[A-Z0-9_]+$|^--/.test(key!) && looksSecret(key!, value!));

/** The variables whose value is never shown. */
export const isHidden = ({ name, secret }: TargetSpec['env'][number], value: string): boolean => secret || looksSecret(name, value);
/** The values that stand on the card. They are kept with the plan, so that it can still be approved after a restart. */
export const plainValues = (want: Want, values: Values): Values => (want.kind !== 'be' ? {} : Object.fromEntries(want.spec.env.filter((e) => Object.hasOwn(values, e.name) && !isHidden(e, values[e.name]!)).map((e) => [e.name, values[e.name]!])));

const nameOf = (given: Given): string => (given.of !== 'build' && given.worker !== undefined ? `worker ${given.worker}.${given.of === 'field' ? given.field : 'start'}` : given.of === 'field' ? `${given.resource ?? 'fields'}.${given.field}` : given.of);
export function givenText(spec: TargetSpec, given: Given): string | null {
    const worker = given.of === 'build' || given.worker === undefined ? null : spec.workers?.find((w) => w.name === given.worker);
    if (worker === undefined) return null;
    if (given.of !== 'field') return worker === null ? spec[given.of] : worker.start;
    const fields = worker !== null ? worker.fields : given.resource === undefined ? spec.fields : spec.resources.find((r) => r.name === given.resource)?.fields;
    return fields !== undefined && Object.hasOwn(fields, given.field) ? fields[given.field]! : null;
}
export const allGiven = (spec: TargetSpec): readonly Given[] => [
    ...(['build', 'start'] as const).filter((of) => spec[of] !== null).map((of) => ({ of })), ...Object.keys(spec.fields).map((field) => ({ of: 'field' as const, field })),
    ...spec.resources.flatMap((r) => Object.keys(r.fields).map((field) => ({ of: 'field' as const, field, resource: r.name }))),
    ...(spec.workers ?? []).flatMap((w) => [{ of: 'start' as const, worker: w.name }, ...Object.keys(w.fields).map((field) => ({ of: 'field' as const, field, worker: w.name }))]),
];

/** Each step with what it sends of what was asked. */
export function withShown(want: Want, steps: readonly ProviderStep[], values: Values, by: AuditActor): ProviderStep[] {
    const from = by.kind === 'agent' ? by.name : null;
    return steps.map(({ shows: _theirs, ...step }) => {
        if (want.kind !== 'be') return step;
        const { spec } = want, shows: Shown[] = [];
        for (const given of step.gives) {
            const text = givenText(spec, given), its = given.of === 'build' || given.worker === undefined ? {} : { of: given.worker }, at = { ...(given.of === 'field' ? { what: 'field' as const, name: given.field } : { what: given.of }), ...its };
            if (text !== null) shows.push(holdsSecret(given.of === 'field' ? given.field : given.of, text) ? { ...at, value: null, hidden: 'looks', from } : { ...at, value: text });
        }
        for (const one of spec.env) {
            if (!(step.asks?.includes(one.name) ?? true)) continue;
            const value = Object.hasOwn(values, one.name) ? values[one.name]! : null, at = { what: 'variable' as const, name: one.name };
            shows.push(value !== null && !isHidden(one, value) ? { ...at, value } : { ...at, value: null, hidden: one.secret ? 'secret' : value === null ? 'gone' : 'looks', from });
        }
        return shows.length === 0 ? step : { ...step, shows };
    });
}

/** Every text in it, however deep. */
const textsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : []);
/** A text this short stands in many others. */
const INSIDE_FROM = 8, ALONE_FROM = 3;

/** What these steps send of what was asked and name in no `gives`: the person would not see it. What is on the card in any case is none. */
export function unsaid(want: Want, steps: readonly ProviderStep[]): string[] {
    if (want.kind !== 'be') return [];
    const { spec } = want, said = new Set(steps.flatMap((s) => s.gives.map(nameOf))), sent = steps.flatMap((s) => textsIn(s.with));
    const shown = [spec.name, spec.environment, spec.kind, spec.repo.url, spec.repo.branch, spec.repo.folder ?? '', ...steps.flatMap((s) => [s.resource.name, s.resource.kind, s.detail ?? '']), ...allGiven(spec).filter((g) => said.has(nameOf(g))).map((g) => givenText(spec, g)!)];
    return allGiven(spec).filter((given) => {
        const text = givenText(spec, given)!;
        return !said.has(nameOf(given)) && !shown.includes(text) && sent.some((t) => (text.length >= ALONE_FROM && t === text) || (text.length >= INSIDE_FROM && t.includes(text)));
    }).map(nameOf);
}
/** What was asked and is named by no step, and what is named and was not asked. Of a service that is made for the first time there is none of either. */
export function notGiven(want: Want, steps: readonly ProviderStep[]): string[] {
    if (want.kind !== 'be') return [];
    const asked = allGiven(want.spec).map(nameOf), named = steps.flatMap((s) => s.gives.map(nameOf));
    return [...asked.filter((name) => !named.includes(name)), ...named.filter((name) => !asked.includes(name))];
}
