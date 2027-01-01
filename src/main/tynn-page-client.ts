import { featuresActionRequest, featuresBody } from '../core/tynn-features.js';
import { detailsBody, homeActionRequest, MARK_PUBLISHED, parsePublishedMarked, parseTynnPage, PUBLISHED_PATH, publishedNamed, tynnPagePath, TYNN_PAGES, type TynnPage, type TynnPageActionAnswer, type TynnPageActionInput, type TynnPageView } from '../core/tynn-pages.js';
import { bodyOf, NOT_LINKED, refusal, SIGNED_OUT, thrownRefusal, type TynnBoardPorts, type TynnBoardRefusal } from './tynn-board-client.js';
import { readTynnIssues } from './tynn-issues-client.js';
import { readTynnReleases } from './tynn-releases-client.js';
import { decideBody, spikesActionRequest } from '../core/tynn-spikes.js';
import { readTynnSpikes } from './tynn-spikes-client.js';
import { readTynnRules, runTynnRulesAction } from './tynn-rules-client.js';

/**
 * THE TYNN TAB'S OTHER PAGES TALK TO TYNN AS AN APP, the same way the board does (genie#1295; tynn-board-client.ts):
 * through the person's pairing, on the WORKSPACE's project (looked up here: the renderer names a workspace, never a
 * project), and Tynn's 404 for every refusal reads as "sign in to Tynn again". A page is read whole, as tynn.ai renders
 * it; its buttons that are board verbs go through the board's own action path.
 */
export async function readTynnPage(
    ports: TynnBoardPorts,
    workspaceId: string,
    rawPage: unknown,
    query: unknown,
): Promise<({ ok: true } & TynnPageView) | TynnBoardRefusal> {
    if (typeof rawPage !== 'string' || !TYNN_PAGES.includes(rawPage as TynnPage)) return { ok: false, state: 'error', reason: 'The Tynn tab does not have that page.' };
    const page = rawPage as TynnPage;
    if (page === 'issues') {
        const answer = await readTynnIssues(ports, workspaceId, query);
        return answer.ok ? { ok: true, page, view: answer.view } : answer;
    }
    // Releases reads three of the contract's doors (overview, list, each waiting release's decision): PM GC-3.
    if (page === 'releases') return readTynnReleases(ports, workspaceId, query);
    // Spikes reads the groups, then one group (PM GC-3).
    if (page === 'spikes') return readTynnSpikes(ports, workspaceId, query);
    // Rules reads the rules and the pending proposals (PM GC-4); the project owner's alone.
    if (page === 'rules') return readTynnRules(ports, workspaceId);
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    if (!ports.signedIn()) return SIGNED_OUT;
    const asked: Record<string, string> = {};
    if (typeof query === 'object' && query !== null && !Array.isArray(query)) {
        for (const [k, v] of Object.entries(query)) if (typeof v === 'string') asked[k] = v;
    }
    let res;
    try { res = await ports.request(tynnPagePath(projectId, page, asked), { method: 'GET' }); }
    catch (error) { return thrownRefusal(error); }
    if (!res.ok) return refusal(res);
    const parsed = parseTynnPage(page, await bodyOf(res));
    return parsed ? { ok: true, ...parsed } : { ok: false, state: 'error', reason: `Tynn answered with something that is not its ${page} page.` };
}

/** Each page write's body, as its contract declares it; null = not sent (the tab says why). */
const PAGE_BODY: Readonly<Record<string, { build: (raw: unknown) => Record<string, unknown> | null; why: string }>> = {
    'details.update': { build: detailsBody, why: 'Nothing to save.' },
};

/**
 * One write on a page of the tab (the Home's Details save, row H1), on the WORKSPACE's own project through the person's
 * pairing — the same way the board's and the Issues' writes go. Only the contract's action, only the web form's fields;
 * Tynn's 422 in Tynn's words. Tynn answers the page as it now stands, and that answer is what the tab draws.
 */
export async function runTynnPageAction(ports: TynnBoardPorts, workspaceId: string, input: TynnPageActionInput): Promise<TynnPageActionAnswer> {
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    // Features, Domains and Repositories (row F1): the row's own door; Tynn answers the row, and the tab reads the page again.
    const featureRequest = typeof input.action === 'string' ? featuresActionRequest(projectId, input.action, input.id) : null;
    if (featureRequest !== null) {
        const built = featuresBody(input.action, input.body);
        if (!built.ok) return { ok: false, state: 'error', reason: built.reason };
        if (!ports.signedIn()) return SIGNED_OUT;
        let answer;
        try { answer = await ports.request(featureRequest.path, { method: featureRequest.method, ...(built.body !== undefined ? { body: built.body } : {}) }); }
        catch (error) { return thrownRefusal(error); }
        return answer.ok ? { ok: true, page: null } : refusal(answer);
    }
    // Spikes' decide (PM GC-3): the group's door; a person's decide is a draft memo, and the tab reads the group again to
    // show it waiting for its signer on tynn.ai.
    const decideRequest = typeof input.action === 'string' ? spikesActionRequest(projectId, input.action, input.id) : null;
    if (decideRequest !== null) {
        const built = decideBody(input.body);
        if (!built.ok) return { ok: false, state: 'error', reason: built.reason };
        if (!ports.signedIn()) return SIGNED_OUT;
        let answer;
        try { answer = await ports.request(decideRequest.path, { method: decideRequest.method, body: built.body }); }
        catch (error) { return thrownRefusal(error); }
        return answer.ok ? { ok: true, page: null } : refusal(answer);
    }
    // The releases GitHub has published, as the person was shown them (Tynn #1819): exactly those, and what Tynn did with each.
    if (input.action === MARK_PUBLISHED) {
        const body = publishedNamed(input.body);
        if (body === null) return { ok: false, state: 'error', reason: 'No release was named to mark as released.' };
        if (!ports.signedIn()) return SIGNED_OUT;
        let answer;
        try { answer = await ports.request(`/api/v1/projects/${encodeURIComponent(projectId)}${PUBLISHED_PATH}`, { method: 'POST', body }); }
        catch (error) { return thrownRefusal(error); }
        if (!answer.ok) return refusal(answer);
        const marked = parsePublishedMarked(await bodyOf(answer));
        return marked ? { ok: true, page: null, marked } : { ok: false, state: 'error', reason: 'Tynn did not say what it marked. Look at what is unfinished here now.' };
    }
    // The Rules' writes (PM GC-4): a ruleset, an override, a proposal; the tab reads the rules again.
    const rulesAnswer = await runTynnRulesAction(ports, projectId, input.action, input.id, input.body);
    if (rulesAnswer !== null) return rulesAnswer;
    const request = typeof input.action === 'string' ? homeActionRequest(projectId, input.action) : null;
    const shape = request ? PAGE_BODY[input.action] : undefined;
    if (request === null || shape === undefined) return { ok: false, state: 'error', reason: `The Tynn tab does not offer ${String(input.action)} here.` };
    const body = shape.build(input.body);
    if (body === null) return { ok: false, state: 'error', reason: shape.why };
    if (!ports.signedIn()) return SIGNED_OUT;
    let res;
    try { res = await ports.request(request.path, { method: request.method, body }); }
    catch (error) { return thrownRefusal(error); }
    if (!res.ok) return refusal(res);
    const parsed = parseTynnPage('home', await bodyOf(res));
    return parsed ? { ok: true, ...parsed } : { ok: false, state: 'error', reason: 'Tynn answered with something that is not the project\'s Details.' };
}
