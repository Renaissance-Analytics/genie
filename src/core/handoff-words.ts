/** `atlas`, `atlas and nova`, `atlas, nova and kestrel`; `or` in a sentence that says no. */
function listed(names: readonly string[], last: 'and' | 'or'): string {
    return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${last} ${names[names.length - 1]}`;
}

/**
 * WHAT CAME OF ASKING A WORKSPACE'S AGENTS FOR A HANDOFF BEFORE IT HIBERNATED (Tynn #1285), as the person reads it: names, never ids.
 * `null`: nobody was asked, so there is nothing to say.
 */
export function handoffWords({ landed, missing }: { readonly landed: readonly string[]; readonly missing: readonly string[] }, agents: readonly { readonly id: string; readonly name: string }[]): string | null {
    const names = (ids: readonly string[]): string[] => {
        const known = ids.flatMap((id) => agents.find((a) => a.id === id)?.name ?? []), others = ids.length - known.length;
        if (others === 0) return known;
        return [...known, known.length === 0 ? (others === 1 ? 'an agent' : `${others} agents`) : others === 1 ? 'another agent' : `${others} other agents`];
    };
    const said: string[] = [];
    if (landed.length > 0) said.push(`${landed.length === 1 ? 'Handoff' : 'Handoffs'} from ${listed(names(landed), 'and')}.`);
    if (missing.length > 0) said.push(`${landed.length > 0 ? 'None' : 'No handoff'} from ${listed(names(missing), 'or')}.`);
    return said.length > 0 ? said.join(' ') : null;
}
