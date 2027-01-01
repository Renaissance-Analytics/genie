import { readFile, readdir, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';

/**
 * THE PYTHON ENVIRONMENTS IN THE WORKSPACES THAT WERE MADE FROM ONE PYTHON (Tynn #1780). An environment (`python -m venv`) names the
 * folder of the Python it came from in `pyvenv.cfg`, and breaks without it: that Python is in use, whether anything runs or not.
 *
 * The look is bounded, and one that was cut short says so (`null`): then nobody knows, and nothing is removed. Links are not followed.
 */
const DEPTH = 5;
const SKIP = new Set(['node_modules', '.git', 'vendor']);
export const ENVIRONMENTS_LOOK = 50_000;

const real = async (path: string): Promise<string> => { try { return await realpath(path); } catch { return path; } };

export async function environmentsMadeFrom(dir: string, workspaces: ReadonlyArray<{ readonly name: string; readonly path: string }>, platform: NodeJS.Platform = process.platform, most = ENVIRONMENTS_LOOK): Promise<string[] | null> {
    const norm = (path: string): string => { const p = path.replace(/[\\/]+/g, '/').replace(/[/]$/, ''); return `${platform === 'win32' ? p.toLowerCase() : p}/`; };
    const roots = [...new Set([norm(dir), norm(await real(dir))])];
    const under = async (path: string): Promise<boolean> => { const seen = [norm(path), norm(await real(path))]; return roots.some((r) => seen.some((s) => s.startsWith(r))); };
    const found: string[] = [];
    let looked = 0;
    for (const workspace of workspaces) {
        const todo: Array<{ readonly at: string; readonly depth: number }> = [{ at: workspace.path, depth: 0 }];
        for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
            const { at, depth } = next;
            let list;
            try { list = await readdir(at, { withFileTypes: true }); } catch (error) {
                // A folder that is gone has nothing that uses it. Any other reason: nobody looked into it.
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
                return null;
            }
            looked += list.length;
            if (looked > most) return null;
            if (list.some((e) => e.name === 'pyvenv.cfg')) {
                const text = await readFile(join(at, 'pyvenv.cfg'), 'utf8').catch(() => null);
                if (text === null) return null;
                const named = [...text.matchAll(/^(?:home|executable|base-executable|base-prefix)\s*=\s*(.+?)\s*$/gim)].map((m) => m[1]!);
                for (const path of named) if (await under(path)) { found.push(`${relative(workspace.path, at).replace(/[\\]/g, '/') || '.'} in ${workspace.name}`); break; }
                continue;
            }
            if (depth < DEPTH) for (const e of list) if (e.isDirectory() && !SKIP.has(e.name)) todo.push({ at: join(at, e.name), depth: depth + 1 });
        }
    }
    return found.sort();
}
