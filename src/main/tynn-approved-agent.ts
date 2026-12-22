/**
 * AN AGENT THE PERSON ALREADY APPROVED IN TYNN (Tynn #1180; the owner, 2026-12-22: "You should be able to create this like
 * you could other agents and the human just approves the action"). An agent asks Tynn for a new agent with a role; the
 * person approves it there; Tynn makes the agent, with no key, under an external id of its own (`tynn-request:…`). Making
 * the Genie agent of that name is the rest of the same decision, so createAgent does not ask the person a second time.
 *
 * Only while nobody runs it: active, with a role, made by such an approval, and never given a key. Anything else, and a Tynn
 * that cannot be asked, is null: the person is asked in the Deck, as for any other agent.
 *
 * `purpose` is TYNN's words, which the person read. The words of the agent that asks here are not used: the person has not
 * seen them, and an agent must not write the instructions of its own reviewer.
 */
export interface ApprovedAgent { readonly role: string; readonly purpose: string }

export async function tynnApprovedAgent(request: (path: string, init: { method: 'GET' }) => Promise<{ ok: boolean; json(): Promise<unknown> }>, projectId: string, name: string): Promise<ApprovedAgent | null> {
    try {
        const response = await request(`/api/v1/projects/${encodeURIComponent(projectId)}/agents`, { method: 'GET' });
        if (!response.ok) return null;
        const body = (await response.json()) as { project_id?: unknown; agents?: unknown } | null;
        if (body?.project_id !== projectId || !Array.isArray(body.agents)) return null;
        const row = (body.agents as Record<string, unknown>[]).find((a) => a?.name === name);
        const purpose = (row?.purpose as { description?: unknown } | null | undefined)?.description;
        if (!row || row.status !== 'active' || typeof row.role !== 'string' || row.role === '' || typeof row.external_id !== 'string' || !row.external_id.startsWith('tynn-request:')
            || !Array.isArray(row.tokens) || row.tokens.length > 0 || typeof purpose !== 'string' || purpose.trim() === '') return null;
        return { role: row.role, purpose: purpose.trim() };
    } catch { return null; }
}
