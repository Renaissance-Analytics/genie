import { parseRules, RULES_API, rulesActionBody, rulesActionRequest, type RulesView } from '../core/tynn-rules.js';
import type { TynnPageActionAnswer } from '../core/tynn-pages.js';
import { bodyOf, NOT_LINKED, refusal, SIGNED_OUT, thrownRefusal, type TynnBoardPorts, type TynnBoardRefusal } from './tynn-board-client.js';

/**
 * THE TYNN TAB'S RULES (PM GC-4, Tynn #935; workspace-ux 0.15.0 surface `rules`), read and written at the contract's doors
 * only, on the WORKSPACE's project through the person's pairing:
 *   - GET /rules and GET /rules/proposals, side by side. The rules are the project owner's alone: Tynn answers anyone
 *     else 404 (it never says "forbidden"), so a 404 on the rules — from a Genie that is signed in — reads as "the Rules
 *     are the owner's", not as an error. Proposals Tynn will not give are said in their place; the rules still draw.
 *   - Each write (a ruleset edit, an override select or clear, a proposal approve or reject) sends only its contract
 *     body; Tynn's refusal comes back whole (a stale revision names Tynn's current one), and on success the tab reads
 *     the rules again.
 */
export async function readTynnRules(ports: TynnBoardPorts, workspaceId: string): Promise<({ ok: true; page: 'rules'; view: RulesView }) | TynnBoardRefusal> {
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    if (!ports.signedIn()) return SIGNED_OUT;
    const base = `/api/v1/projects/${encodeURIComponent(projectId)}`;
    const get = async (path: string) => {
        try { return { res: await ports.request(`${base}${path}`, { method: 'GET' }) }; }
        catch (error) { return { thrown: thrownRefusal(error) }; }
    };
    const [rules, proposals] = await Promise.all([get(RULES_API['rules.read']!.path), get(RULES_API['rule_proposal.list']!.path)]);
    if ('thrown' in rules) return rules.thrown;
    if (rules.res.status === 404) return { ok: true, page: 'rules', view: { access: 'not-owner' } };
    if (!rules.res.ok) return refusal(rules.res);
    let pending: unknown;
    if ('thrown' in proposals) pending = proposals.thrown.reason;
    else if (!proposals.res.ok) pending = (await refusal(proposals.res)).reason;
    else pending = await bodyOf(proposals.res);
    const view = parseRules(await bodyOf(rules.res), pending);
    return view ? { ok: true, page: 'rules', view } : { ok: false, state: 'error', reason: 'Tynn answered with something that is not its Rules page.' };
}

/** One rules write; `null` when the action is not a rules write (another page's). */
export async function runTynnRulesAction(ports: TynnBoardPorts, projectId: string, action: unknown, id: string | undefined, raw: unknown): Promise<TynnPageActionAnswer | null> {
    if (typeof action !== 'string') return null;
    const request = rulesActionRequest(projectId, action, id);
    if (request === null) return null;
    const body = rulesActionBody(action, raw);
    if (body === null) return { ok: false, state: 'error', reason: action === 'rule_proposal.reject' ? 'Say why you reject it.' : 'The rules were not read: read them again before saving.' };
    if (!ports.signedIn()) return SIGNED_OUT;
    let answer;
    try { answer = await ports.request(request.path, { method: request.method, ...(body !== undefined ? { body } : {}) }); }
    catch (error) { return thrownRefusal(error); }
    return answer.ok ? { ok: true, page: null } : refusal(answer);
}
