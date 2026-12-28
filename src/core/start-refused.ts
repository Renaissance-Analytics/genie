/** `words` as said over any page: each such sentence is written for the agent's own (“this agent starts by itself”); here it names it, or says how many wait. */
export function heldForSeveral(words: string, names: readonly string[]): string {
    const who = names.length === 1 ? `${names[0]!} starts by itself` : `${names.length} agents start by themselves`;
    return names.length === 0 ? words : words.replace('this agent starts by itself', () => who);
}

/** The names of the agents that wait for the same as this one, itself first. */
export function waitingWith(held: { readonly reason: string; readonly agentId: string }, agents: readonly { readonly id: string; readonly name: string; readonly state: string; readonly coming?: { readonly phase: string; readonly words: string } | null | undefined }[]): string[] {
    const same = agents.filter((a) => a.id === held.agentId || (a.state === 'stopped' && a.coming?.phase === 'starting' && a.coming.words === held.reason));
    return [...same.filter((a) => a.id === held.agentId), ...same.filter((a) => a.id !== held.agentId)].map((a) => a.name);
}

/**
 * A START THAT DID NOT GO AHEAD, and why. `held` (Tynn #1159, issue #846): nothing is wrong. The agent waits for its CLI to
 * be checked or updated and starts by itself when that is done, so it is drawn as progress, never as an error. The host that
 * holds it says so beside the words; nobody reads the words to tell. Absent = refused, and from a host that does not say it.
 */
export interface StartRefused { ok: false; reason: string; held?: true }
