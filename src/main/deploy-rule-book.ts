import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { ASK_ALWAYS, readOwnRules, rulesFrom, sameRules, type DeployRules, type OwnRules, type RuleName } from '../core/deploy-rules.js';
import type { Approver } from './deploy-approval.js';
import type { DeployAudit } from './deploy-audit.js';
import { repositoryKey } from './deploy-branch.js';

/**
 * WHERE THE PERSON'S DEPLOYMENT RULES ARE KEPT (Tynn #874). For a workspace, for one of its repositories, for one of its services.
 *
 * ONLY A PERSON CHANGES THEM, and each change is written down first. When the file cannot be read, or holds something nobody can have set,
 * nothing goes alone, and nothing is written over it: a rule that was stricter must not be lost as if it had never been set.
 */
export type RulePlace = { readonly workspaceId: string } & ({ readonly of: 'workspace' } | { readonly of: 'repo'; readonly repo: string } | { readonly of: 'target'; readonly targetId: string });
interface Kept { readonly place: RulePlace; readonly own: OwnRules }

export interface RuleBook {
    /** What holds for one service. */
    rulesFor(target: { readonly workspaceId: string; readonly id: string; readonly repo: { readonly url: string } | null }): DeployRules;
    /** Where this one rule was set for a service: at the closest place that has it. Null: nowhere, or the rules cannot be read. */
    setAt(target: Parameters<RuleBook['rulesFor']>[0], rule: RuleName): RulePlace | null;
    /** What was set at this place itself; null: the rules cannot be read. */
    own(place: RulePlace): OwnRules | null;
    /** `own` with nothing in it: this place is as the wider one again. `was`: what the person saw there; refused once it is another, so an older window puts nothing back. */
    set(place: RulePlace, own: OwnRules, by: Approver, was?: OwnRules): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
}

const NOT_READ = 'Genie cannot read the deployment rules, so agents ask for everything.';

/** Two addresses of one repository are one: a provider names it by https, and the person may reach it with a key. */
const repoKey = (url: string): string => repositoryKey(url.trim()) ?? url.trim().toLowerCase();
const keyOf = (place: RulePlace): string => JSON.stringify([place.workspaceId, place.of, place.of === 'repo' ? repoKey(place.repo) : place.of === 'target' ? place.targetId : '']);

function readKept(value: unknown): Kept | null {
    const row = value as { place?: Partial<Record<'workspaceId' | 'of' | 'repo' | 'targetId', unknown>>; own?: unknown } | null, place = row?.place, own = readOwnRules(row?.own);
    if (!place || own === null || typeof place.workspaceId !== 'string') return null;
    const right = place.of === 'workspace' || (place.of === 'repo' && typeof place.repo === 'string') || (place.of === 'target' && typeof place.targetId === 'string');
    return right ? { place: place as RulePlace, own } : null;
}

export function deployRuleBook(file: string, audit: Pick<DeployAudit, 'append'>): RuleBook {
    /** Null: it is there and cannot be read. */
    const read = (): Kept[] | null => {
        let text: string;
        try { text = readFileSync(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; return null; }
        try {
            const { rules } = JSON.parse(text) as { rules?: unknown };
            if (!Array.isArray(rules)) return null;
            const kept = rules.map(readKept);
            return kept.every((k) => k !== null) ? kept : null;
        } catch { return null; }
    };
    const at = (all: readonly Kept[], place: RulePlace): OwnRules | undefined => all.find((k) => keyOf(k.place) === keyOf(place))?.own;
    let last: Promise<unknown> = Promise.resolve();

    return {
        rulesFor: ({ workspaceId, id, repo }) => {
            const all = read();
            return all === null ? ASK_ALWAYS : rulesFrom([at(all, { workspaceId, of: 'workspace' }), repo === null ? undefined : at(all, { workspaceId, of: 'repo', repo: repo.url }), at(all, { workspaceId, of: 'target', targetId: id })]);
        },
        setAt: ({ workspaceId, id, repo }, rule) => {
            const all = read() ?? [], has = (own: OwnRules | undefined): boolean => (rule === 'notKnown' || rule === 'over' ? own?.[rule] : own?.deeds?.[rule]) !== undefined;
            const places: RulePlace[] = [{ workspaceId, of: 'target', targetId: id }, ...(repo === null ? [] : [{ workspaceId, of: 'repo' as const, repo: repo.url }]), { workspaceId, of: 'workspace' }];
            return places.find((place) => has(at(all, place))) ?? null;
        },
        own: (place) => { const all = read(); return all === null ? null : at(all, place) ?? {}; },
        set: (place, own, by, was) => {
            const mine = last.then(async () => {
                if (by.kind !== 'person') return { ok: false, reason: 'Only the person changes the deployment rules.' } as const;
                const wanted = readOwnRules(own);
                if (wanted === null) return { ok: false, reason: 'This is not a rule Genie knows.' } as const;
                const all = read();
                if (all === null) return { ok: false, reason: NOT_READ } as const;
                if (was !== undefined && !sameRules(was, at(all, place) ?? {})) return { ok: false, reason: 'These rules were changed somewhere else just now. This is how they are; set it again if you still want it.' } as const;
                try { await audit.append({ actor: { kind: 'person' }, action: 'rules', result: `was ${JSON.stringify(at(all, place) ?? {})}, is ${JSON.stringify(wanted)}`, target: keyOf(place), workspaceId: place.workspaceId }); } catch { return { ok: false, reason: 'Genie could not write this down, so the rule is as it was.' } as const; }
                const others = all.filter((k) => keyOf(k.place) !== keyOf(place));
                mkdirSync(dirname(file), { recursive: true });
                writeFileSync(`${file}.tmp`, JSON.stringify({ rules: Object.keys(wanted).length === 0 ? others : [...others, { place, own: wanted }] }, null, 2), { mode: 0o600 });
                renameOverSync(`${file}.tmp`, file);
                return { ok: true } as const;
            });
            last = mine.catch(() => undefined);
            return mine;
        },
    };
}
