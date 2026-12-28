import { join } from 'node:path';
import { splitBom } from './agent-config-files.js';
import { changePersonsFile, LeftAlone } from './persons-file.js';

/**
 * GENIE CHANGES A WORKSPACE'S project.json HERE (Tynn #1370). It is the person's file, and several parts of Genie keep something in it:
 * the colour, the agents, the sites, a save to the repo. Each used to read it, make its change and write the whole file back, so of two
 * at once the later one took the earlier one's away, and a hand edit saved in between was lost the same way.
 *
 * `change` is given the file as it says NOW and answers what it is to say. It is given it again when somebody else wrote it meanwhile
 * (persons-file.ts), so it works from what it is given and from nothing read before. One change at a time for a workspace, in this
 * process: genie-host is the only process that writes it. Every other key, the order and the layout are the person's (`formatLike`).
 *
 * What it refuses (not JSON at this moment, a newer schema) writes nothing: the file stays as it is, and the reason goes to whoever asked.
 */
export type ProjectJsonWrite =
    | { readonly ok: true; readonly text: string; readonly changed: boolean; readonly backup: { readonly name: string; readonly text: string } | null }
    | { readonly ok: false; readonly reason: string };

/** `text`: what the file says, without the mark some editors put at its start; null: there is no project.json, and none is made here. */
export type ChangeProjectJson = typeof changeProjectJson;

export async function changeProjectJson<W extends ProjectJsonWrite>(workspace: string, change: (text: string | null) => W): Promise<W | { readonly ok: false; readonly reason: string }> {
    const answers: W[] = [];
    try {
        await changePersonsFile(workspace, join(workspace, 'project.json'), async (before, there, target) => {
            const { bom, body } = splitBom(before);
            const mine = change(there ? body : null), next: ProjectJsonWrite = mine;
            answers.push(mine);
            if (!next.ok || !next.changed || !there) return null;
            // The copy MIGRATIONS.md asks for, of exactly what is replaced.
            const kept = next.backup;
            if (kept) await changePersonsFile(workspace, join(workspace, kept.name), () => `${bom}${kept.text}`, target);
            return `${bom}${next.text}`;
        });
    } catch (error) {
        if (error instanceof LeftAlone) return { ok: false, reason: error.message };
        throw error;
    }
    return answers.at(-1)!;
}
