import { readFile, readdir, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';

/**
 * THE PYTHON ENVIRONMENTS IN THE WORKSPACES THAT WERE MADE FROM ONE PYTHON (Tynn #1780). An environment (`python -m venv`) names the
 * folder of the Python it came from in `pyvenv.cfg`, and breaks without it: that Python is in use, whether anything runs or not.
 *
 * The look is bounded: five folders deep, no links, and a count for each workspace. The first two are said in the question before a removal. A
 * folder that could not be read, and a workspace with too much in it, are named in `unread`: nobody knows then, and nothing is removed.
 */
export interface Environments { readonly made: readonly string[]; readonly unread: readonly string[] }
const DEPTH = 5;
const SKIP = new Set(['node_modules', '.git', 'vendor']);
export const ENVIRONMENTS_LOOK = 50_000;

const real = async (path: string): Promise<string> => { try { return await realpath(path); } catch { return path; } };

export async function environmentsMadeFrom(dir: string, workspaces: ReadonlyArray<{ readonly name: string; readonly path: string }>, platform: NodeJS.Platform = process.platform, most = ENVIRONMENTS_LOOK): Promise<Environments> {
    const norm = (path: string): string => { const p = path.replace(/[\\/]+/g, '/').replace(/[/]$/, ''); return `${platform === 'win32' ? p.toLowerCase() : p}/`; };
    const roots = [...new Set([norm(dir), norm(await real(dir))])];
    const under = async (path: string): Promise<boolean> => { const seen = [norm(path), norm(await real(path))]; return roots.some((r) => seen.some((s) => s.startsWith(r))); };
    const found: string[] = [], unread: string[] = [];
    for (const workspace of workspaces) {
        let looked = 0;
        const named = (at: string): string => { const inside = relative(workspace.path, at).replace(/[\\]/g, '/'); return inside === '' ? workspace.name : `${inside} in ${workspace.name}`; };
        const todo: Array<{ readonly at: string; readonly depth: number }> = [{ at: workspace.path, depth: 0 }];
        for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
            const { at, depth } = next;
            let list;
            try { list = await readdir(at, { withFileTypes: true }); } catch (error) {
                // One that went while Genie looked has nothing that uses it; a workspace that is away may come back. Any other reason: nobody looked into it.
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || depth === 0) unread.push(named(at));
                continue;
            }
            looked += list.length;
            if (looked > most) { unread.push(workspace.name); break; }
            if (list.some((e) => e.name === 'pyvenv.cfg')) {
                const text = await readFile(join(at, 'pyvenv.cfg'), 'utf8').catch(() => null);
                if (text === null) { unread.push(named(at)); continue; }
                const homes = [...text.matchAll(/^(?:home|executable|base-executable|base-prefix)\s*=\s*(.+?)\s*$/gim)].map((m) => m[1]!);
                for (const path of homes) if (await under(path)) { found.push(named(at)); break; }
                continue;
            }
            if (depth < DEPTH) for (const e of list) if (e.isDirectory() && !SKIP.has(e.name)) todo.push({ at: join(at, e.name), depth: depth + 1 });
        }
    }
    return { made: found.sort(), unread };
}
