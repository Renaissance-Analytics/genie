import { join } from 'node:path';
import type { ProjectJsonWrite } from '../../src/main/project-json.js';

/**
 * `changeProjectJson` over a test's own files (Tynn #1370), for a test that keeps no real folder: its `readText` and `writeTextAtomic`,
 * and nothing else happens in between. What holds of two changes at once and of a hand edit is proven on real folders
 * (project-json-both-stay-1370.test.ts).
 */
export function withProjectJson<F extends { readText(path: string): Promise<string | null>; writeTextAtomic(path: string, text: string): Promise<void> }>(fs: F) {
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
