/**
 * WHAT CAME OF ASKING A WORKSPACE'S AGENTS FOR A HANDOFF BEFORE IT HIBERNATED (Tynn #1285), as the person reads it: names, never ids.
 * `null`: nobody was asked, so there is nothing to say.
 */
export function handoffWords(_handoffs: { readonly landed: readonly string[]; readonly missing: readonly string[] }, _agents: readonly { readonly id: string; readonly name: string }[]): string | null {
    return null;
}
