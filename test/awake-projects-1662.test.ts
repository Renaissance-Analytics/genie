import { describe, expect, it } from 'vitest';
import { awakeProjects } from '../src/main/awake-projects.js';

/** Which Tynn projects have an awake workspace here (Tynn #1662). */
const linked = (projectId: string) => JSON.stringify({ tynn: { projectId } });
function world(files: Record<string, string>) {
    const list = Object.keys(files).map((path) => ({ id: path.slice(1), path }));
    const read = awakeProjects({ workspaces: () => list, manifest: (path) => { const text = files[path]; if (text === undefined) throw new Error('ENOENT'); return text; } });
    return { files, list, now: () => [...read()].sort() };
}

describe('the projects with an awake workspace here', () => {
    it('are those the awake workspaces are linked to, each once; one with no link names none', () => {
        expect(world({ '/a': linked('p1'), '/b': linked('p1'), '/c': linked('p2'), '/d': '{}' }).now()).toEqual(['p1', 'p2']);
    });

    it('follow the link: linked to another project, and linked to none', () => {
        const w = world({ '/a': linked('p1') });
        expect(w.now()).toEqual(['p1']);
        w.files['/a'] = linked('p2'); expect(w.now()).toEqual(['p2']);
        w.files['/a'] = '{}'; expect(w.now()).toEqual([]);
    });

    it('a workspace whose file cannot be read just now keeps the project it had; one that is gone does not', () => {
        const w = world({ '/a': linked('p1'), '/b': linked('p2') });
        expect(w.now()).toEqual(['p1', 'p2']);
        delete w.files['/a']; expect(w.now()).toEqual(['p1', 'p2']);
        w.list.splice(0, 1); expect(w.now()).toEqual(['p2']);
        w.list.push({ id: 'a', path: '/a' }); expect(w.now(), 'back, and never read since').toEqual(['p2']);
    });
});
