import { unsaid } from '../../src/main/deploy-shown.js';
import type { ProviderAdapter, Want } from '../../src/main/deploy-provider.js';

/**
 * EVERY PLAN OF AN ADAPTER, WATCHED (Tynn #874, #875). This adapter is the real one; whatever a test is about, each plan it makes is held to:
 *   - a step that destroys says itself whether data goes with it, so that the person types the name of what is lost;
 *   - what a step sends of a command or a field is named in its `gives`, so that the person sees it;
 *   - a text that was asked for stands in “ ” in every sentence, so that it never reads as Genie's own.
 */
export function watched(adapter: ProviderAdapter): { readonly adapter: ProviderAdapter; /** What did not hold since the last call. */ silent(): string[] } {
    let found: string[] = [];
    return {
        adapter: {
            ...adapter,
            live: async (s, service, want) => {
                const said = await adapter.live(s, service, want);
                if (!said.ok) found.push(...bare(want, [said.reason]));
                return said;
            },
            plan: async (s, want, live) => {
                const said = await adapter.plan(s, want, live);
                if (!said.ok) { found.push(...bare(want, [said.reason])); return said; }
                const { steps, first } = said.plan;
                found.push(...steps.filter((x) => x.kind === 'destroy' && typeof (x.data as unknown) !== 'boolean').map((x) => `${x.resource.kind} ${x.resource.name}`));
                found.push(...unsaid(want, steps).map((name) => `sent and not said: ${name}`));
                found.push(...bare(want, [...steps.flatMap((x) => [x.detail ?? '', x.loses ?? '', ...(x.alsoMeans ?? [])]), ...first.map((f) => f.what)]));
                return said;
            },
        },
        silent() { const all = [...new Set(found)]; found = []; return all; },
    };
}

/** The texts of the asker that stand in these sentences outside “ ”. A number, a yes and a very short one are in many sentences anyway. */
export function bare(want: Want, sentences: readonly string[]): string[] {
    const asked = want.kind === 'destroy' ? want.refs.map((r) => r.name) : want.kind !== 'be' ? [] : [
        want.spec.name, want.spec.environment, want.spec.repo.branch, want.spec.repo.folder ?? '', ...Object.values(want.spec.fields),
        ...[...want.spec.resources, ...(want.spec.workers ?? [])].flatMap((r) => [r.name, ...Object.values(r.fields)]),
    ];
    const isIn = (text: string, words: string): boolean => {
        for (let at = words.indexOf(text); at !== -1; at = words.indexOf(text, at + 1)) {
            const before = words[at - 1] ?? ' ', after = words[at + text.length] ?? ' ';
            if (!/[\w-]/.test(before) && !/[\w-]/.test(after)) return true;
        }
        return false;
    };
    // An address of a page is the provider's.
    const own = sentences.map((words) => words.replace(/“[^“”]*”/g, '“”').replace(/https:[/][/]\S+/g, ''));
    return [...new Set(asked)].filter((text) => text.length >= 4 && /[a-z]/i.test(text)).flatMap((text) => own.filter((words) => isIn(text, words)).map((words) => `not in “ ”: ${text}, in: ${words}`));
}

/** For `notSaid` (test/helpers/deploy-says-all.ts), which knows nothing of what is there: it is read first, as the host does. */
export const afterReading = (adapter: ProviderAdapter): Pick<ProviderAdapter, 'plan'> => ({
    plan: async (s, want) => { const read = await adapter.live(s, null, want); return read.ok ? adapter.plan(s, want, read.live) : read; },
});
