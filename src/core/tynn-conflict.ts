/**
 * WHY AN AGENT HAS NO PLACE IN TYNN HERE (Tynn #1315), and what the person can do about it. Tynn is named only where the
 * change has to be made there; what can be done in Genie is said as Genie's own menus call it. Where nothing can be done it says
 * so: each piece of advice here is one that was seen to work (test/agent-put-back-1315.test.ts).
 */
export type TynnConflictWhy =
    /** Another agent of this computer has the Tynn agent this one would be. */
    | 'twin'
    /** One had it, and Genie could not read its list of agents to see whether it is still here. */
    | 'list'
    /** One had it, and a row of that list that cannot be read could be it. */
    | 'entry'
    /** Tynn's agent of this name is a different one. */
    | 'name'
    /** The Tynn agent this one was joined to is not in the project any more. */
    | 'gone'
    /** Tynn has two agents that both say they are this one. */
    | 'double'
    /** Tynn did not say this agent back as it was asked to make it, or answered for another project. */
    | 'answer'
    /** What this agent is here is nothing Tynn takes. */
    | 'config';
/** `workspace`: where the row that cannot be read belongs, when it still says so. */
export interface TynnConflict { readonly why: TynnConflictWhy; readonly workspace?: string | null }

const WORDS: Readonly<Record<TynnConflictWhy, readonly [what: string, more: string]>> = {
    twin: ['Another agent on this computer already uses this agent’s place in Tynn', ' Unmount the one you do not need (“Unmount from Genie…” in its menu), then restart the other.'],
    list: ['Genie could not read its list of agents, and another agent on this computer had this one’s place in Tynn', ' The list is read again each time this agent starts.'],
    entry: ['Genie cannot read one entry in its list of agents, and it may be the agent that has this one’s place in Tynn', ' Nothing in Genie mends that entry. What is wrong with it is in Genie’s log, genie-host.log.'],
    name: ['Tynn has a different agent with this name in this project', ' Rename that one in Tynn, then restart this agent.'],
    gone: ['Tynn no longer has the agent this one was joined to', ' Unmount this agent, then mount it again under Agents in the workspace’s Settings.'],
    double: ['Tynn has two agents that both stand for this one', ' Remove the one you do not need in Tynn, then restart this agent.'],
    answer: ['Tynn did not confirm this agent for this workspace’s project', ' Restart this agent to ask again.'],
    config: ['Tynn does not take this agent’s name or settings as they are', ''],
};
const what = ({ why, workspace }: TynnConflict): string => (why === 'entry' && workspace ? WORDS.entry[0].replace('its list of agents', `its list of agents (in the workspace ${workspace})`) : WORDS[why][0]);

/** What a person who asked for something is answered. */
export const tynnConflictWords = (conflict: TynnConflict): string => `${what(conflict)}.${WORDS[conflict.why][1]}`;
/** The agent's chat, when it started without its tools. */
export const tynnConflictNote = (conflict: TynnConflict): string => `${what(conflict)}, so this agent started without its Tynn tools.${WORDS[conflict.why][1]}`;
