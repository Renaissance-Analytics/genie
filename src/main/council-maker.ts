import type { CharterRules, WorkflowRules } from '../core/council-page.js';
import type { CouncilDesk } from './council-desk.js';
import type { Council, CouncilStore } from './council-store.js';

/**
 * MAKES A COUNCIL (Tynn #867): the one way, for the person's form (council-page.ts) and for a request of an agent's that the
 * person approved (council-requests.ts). Nothing is made when it throws. Every member's ballot key is in the keychain before
 * the council is there (Tynn #1446): one that lacks members would decide without them. Once the council is there, what fails
 * is said beside it and can be done again on its page.
 */
export interface CouncilPlan {
    readonly name: string; readonly domain: string; readonly subjects: readonly string[];
    /** `asked`: the vote weight an agent asked for, beside the one the person approved. */
    readonly members: readonly { readonly id: string; readonly weight?: number | null; readonly asked?: { readonly by: string; readonly weight: number } }[];
    readonly steward?: string | null;
    readonly charter: CharterRules; readonly workflow: WorkflowRules;
}
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function makeCouncil(store: CouncilStore, desk: Pick<CouncilDesk, 'admit' | 'keysFor' | 'dropKeys'>, plan: CouncilPlan, name: (agent: string) => string): Promise<{ readonly council: Council; readonly failed: readonly string[] }> {
    const keys = await desk.keysFor(plan.members.length);
    let council: Council;
    try { council = await store.createCouncil({ name: plan.name, domain: plan.domain, subjects: plan.subjects, charter: plan.charter }); } catch (error) { await desk.dropKeys(keys); throw error; }
    const failed: string[] = [];
    const part = async (what: string, run: () => Promise<unknown>): Promise<void> => { try { await run(); } catch (error) { failed.push(`${what}: ${words(error)}`); } };
    await part('it takes no proposals yet', () => store.setWorkflow(council.id, plan.workflow));
    // Each must vote on all of it.
    for (const [i, { id, weight, asked }] of plan.members.entries()) {
        await part(`${name(id)} is not a member`, () => desk.admit(council.id, { agent: id, subjects: { [plan.workflow.project]: council.subjects }, ...(weight == null ? {} : { weight }) }, keys[i], asked));
    }
    const { steward } = plan;
    if (steward != null) await part(`${name(steward)} is not its steward`, () => store.setSteward(council.id, steward));
    return { council, failed };
}
