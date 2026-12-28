import { join } from 'node:path';
import type { AgentConfigFs } from '../../src/main/agent-config-host.js';
import type { ProjectJsonWrite } from '../../src/main/project-json.js';

interface TextFiles { readText(path: string): Promise<string | null>; writeTextAtomic(path: string, text: string): Promise<void> }

/**
 * `changeProjectJson` over a test's own files (Tynn #1370), for a test that keeps no real folder: its `readText` and `writeTextAtomic`,
 * and nothing else happens in between. What holds of two changes at once and of a hand edit is proven on real folders
 * (project-json-both-stay-1370.test.ts).
 * `NoInfer`: what is given is what it is, never all that the place it goes to needs.
 */
export function withProjectJson<M extends object>(fs: TextFiles & M): TextFiles & NoInfer<M> & Pick<AgentConfigFs, 'changeProjectJson'> {
    return {
        ...fs,
        async changeProjectJson<W extends ProjectJsonWrite>(workspace: string, change: (text: string | null) => W): Promise<W | { readonly ok: false; readonly reason: string }> {
            const base = workspace.replace(/[\\/]+$/, '');
            let file = '', text: string | null = null;
            // Some tests name their files with `/`, some as this system does.
            for (file of new Set([`${base}/project.json`, join(base, 'project.json')])) if ((text = await fs.readText(file)) !== null) break;
            const next = change(text), write: ProjectJsonWrite = next;
            if (!write.ok || !write.changed || text === null) return next;
            if (write.backup) await fs.writeTextAtomic(file.replace(/project\.json$/, write.backup.name), write.backup.text);
            await fs.writeTextAtomic(file, write.text);
            return next;
        },
    };
}
