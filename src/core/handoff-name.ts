import { createHash } from 'node:crypto';

/**
 * THE FILE A FLOW'S HANDOFF NOTE IS IN (Tynn #1835). An agent's name is a file name by its own rule; a flow's or an app's is anybody's
 * words. What is left of them is small letters, digits and hyphens, at most 40, for the person who looks for it. The end is from its id,
 * so no two share a file and no name is one that Windows keeps for itself.
 */
export function handoffFileName(name: string, id: string): string {
    const words = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '');
    return `${words === '' ? '' : `${words}-`}${createHash('sha256').update(id).digest('hex').slice(0, 12)}.md`;
}
