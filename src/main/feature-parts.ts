import { DEFAULT_LANGS, type DefaultLang } from '../core/toolchain-defaults.js';
import type { FeatureState } from './feature-ipc.js';

/**
 * WHAT AN ACTION CHANGED OF A WINDOW'S VIEW, AND NOTHING ELSE (Tynn #1369). Actions of one window run side by side. Each began from the
 * view as it was then, and by the time it is over another may have changed another part: only what the action itself changed is put into
 * the view, part by part, and row by row where a part has rows.
 */
interface Part {
    /** Its rows: the value as rows by key, and back. */
    readonly rows?: { readonly of: (value: unknown) => ReadonlyMap<string, unknown>; readonly from: (rows: ReadonlyMap<string, unknown>) => unknown };
    /** What the person opened or typed last stays: an older press that ends later does not put its own over it. */
    readonly later?: true;
    /** Given in the answer to the action that asked, and never kept. */
    readonly answer?: true;
    /** Read from this machine: where two changed it at once, it is read again. */
    readonly again?: (rows: readonly string[]) => { readonly langs?: readonly DefaultLang[]; readonly tools?: readonly string[] };
}

const list = (key: (row: never) => string): Pick<Part, 'rows'> => ({ rows: { of: (value) => new Map((value as readonly never[]).map((row) => [key(row), row])), from: (rows) => [...rows.values()] } });
const record: Pick<Part, 'rows'> = { rows: { of: (value) => new Map(Object.entries(value as object)), from: (rows) => Object.fromEntries(rows) } };
const ofLang = (lang: DefaultLang): Part => ({ again: () => ({ langs: [lang] }) });
const whole: Part = {}, later: Part = { later: true }, answer: Part = { answer: true };

/** One row for every part of the view. A new part without one does not compile. */
export const FEATURE_PARTS: { readonly [K in keyof Required<FeatureState>]: Part } = {
    toolStatuses: { ...list((row: { tool: string }) => row.tool), again: (tools) => ({ tools }) },
    tynnSignInUrl: whole, tynnMessage: whole,
    knowledgeQuery: later, knowledgeAdding: later, knowledgeLastAdd: whole,
    browserUrl: later, browserHandedOff: later, browserCanGoBack: later, browserCanGoForward: later,
    toolchainCheckedAt: whole, toolchainInstalls: record, toolchainBusy: whole, toolchainFindings: whole, toolchainRepairedAt: whole,
    toolchainWarning: whole, toolchainUpdating: whole, toolchainRunning: whole, toolchainUpdated: whole, toolchainResult: whole, toolchainCheckRun: whole,
    whatsNewShown: later,
    toolchainRefusals: list((row: { tool: string; version?: string }) => `${row.tool} ${row.version ?? ''}`),
    toolchainKept: { ...record, again: (rows) => ({ langs: langsIn(rows.map((row) => row.split(':')[0]!)) }) },
    toolchainPatches: { ...record, again: (rows) => ({ langs: langsIn(rows) }) },
    toolchainPhp: ofLang('php'), toolchainNode: ofLang('node'), toolchainGo: ofLang('go'), toolchainPython: ofLang('python'),
    toolchainDotnet: ofLang('dotnet'), toolchainRust: ofLang('rust'), toolchainRuby: ofLang('ruby'), toolchainJava: ofLang('java'),
    toolchainPlaywright: whole, toolchainComposer: { again: () => ({ tools: ['composer'] }) },
    toolchainDefaults: { ...record, again: (rows) => ({ langs: langsIn(rows) }) },
    toolchainMachinePath: whole,
    siteAdding: later, siteEditing: later, flowAdding: later, serviceAdding: later, serviceLogs: later, processLogOpen: later, serviceUpdating: later,
    firewallOutcome: whole, tailscaleOutcome: whole, lastSync: whole,
    flowSaved: answer, inboxThread: answer, servedAttachment: answer, inboxSearch: answer, servedQuestion: answer, mailList: answer, mailDone: answer,
};

const langsIn = (names: readonly string[]): DefaultLang[] => DEFAULT_LANGS.filter((lang) => names.includes(lang));
type Key = keyof FeatureState;

/** What one action made of the view it began with. */
export interface FeatureChange {
    /** The parts it changed: before, and after. */
    readonly parts: ReadonlyMap<Key, { readonly before: unknown; readonly after: unknown }>;
    /** When it was asked, among the others: a later one's number is higher. */
    readonly asked: number;
}

export function changedParts(before: FeatureState, after: FeatureState, asked: number): FeatureChange {
    const parts = new Map<Key, { before: unknown; after: unknown }>();
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)] as Key[])) if (!same(before[key], after[key])) parts.set(key, { before: before[key], after: after[key] });
    return { parts, asked };
}

/** What only the one who asked is given. */
export function answerOf(change: FeatureChange): Partial<FeatureState> {
    return Object.fromEntries([...change.parts].filter(([key]) => FEATURE_PARTS[key]?.answer).map(([key, { after }]) => [key, after]));
}

/** What was put in, and what two changed at once, to be read again. */
export interface Merged { readonly state: FeatureState; readonly langs: readonly DefaultLang[]; readonly tools: readonly string[] }

/** The view with the change in it. `last`: which press set each part that the later press keeps. */
export function withChange(now: FeatureState, change: FeatureChange, last: Map<Key, number> = new Map()): Merged {
    const state = { ...now } as Record<Key, unknown>, langs = new Set<DefaultLang>(), tools = new Set<string>();
    const twice = (part: Part, rows: readonly string[]) => { const read = part.again?.(rows); read?.langs?.forEach((lang) => langs.add(lang)); read?.tools?.forEach((tool) => tools.add(tool)); };
    for (const [key, { before, after }] of change.parts) {
        const part = FEATURE_PARTS[key] ?? whole, current = state[key];
        if (part.answer) continue;
        if (part.later) {
            if (!same(current, before) && (last.get(key) ?? 0) > change.asked) continue;
            last.set(key, change.asked); state[key] = after; continue;
        }
        if (part.rows && current && after) {
            const was = before ? part.rows.of(before) : new Map<string, unknown>(), is = part.rows.of(after), rows = new Map(part.rows.of(current)), both: string[] = [];
            for (const row of new Set([...was.keys(), ...is.keys()])) {
                if (same(was.get(row), is.get(row))) continue;
                if (!same(rows.get(row), was.get(row)) && !same(rows.get(row), is.get(row))) both.push(row);
                if (is.has(row)) rows.set(row, is.get(row)); else rows.delete(row);
            }
            if (both.length > 0) twice(part, both);
            state[key] = part.rows.from(rows); continue;
        }
        if (!same(current, before) && !same(current, after)) twice(part, []);
        state[key] = after;
    }
    return { state: state as unknown as FeatureState, langs: [...langs], tools: [...tools] };
}

/** Whether two values say the same. Nothing, and no value at all, are the same here. */
export function same(a: unknown, b: unknown): boolean {
    if (Object.is(a, b) || (a ?? null) === (b ?? null)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
    const one = a as Record<string, unknown>, other = b as Record<string, unknown>;
    return [...new Set([...Object.keys(one), ...Object.keys(other)])].every((key) => same(one[key], other[key]));
}
