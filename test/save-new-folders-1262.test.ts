import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeEnvelopeFs } from '../src/main/envelope-sites-host.js';
import { WorkspaceSave, type SaveGit } from '../src/main/workspace-save-host.js';
import { withProjectJson } from './helpers/project-json.js';

/**
 * SAVE TO REPO ON A REAL DISK (Tynn #1262). A workspace that never had a flow, a process or tabs in its repo has no `.flows`,
 * `.processes` or `.genie` folder, and the first save must make them. The other save tests hold their files in a plain
 * object, where a folder is only part of a name, so none of them could see a missing one. Here the file system is the one
 * Genie runs with (`nodeEnvelopeFs`), on a folder of its own.
 */

const FLOW = '.flows/nightly.json';
const PROCESS = '.processes/queue.json';
const TABS = '.genie/tabs.json';

let base: string;
let ws: string;
let outside: string;

beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'genie-save-1262-'));
    ws = join(base, 'acme');
    outside = join(base, 'elsewhere');
    await mkdir(ws);
    await mkdir(outside);
    await writeFile(join(ws, 'project.json'), manifestText('Acme'));
});
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const manifestText = (name: string) => `${JSON.stringify({ name }, null, 2)}\n`;
const git: SaveGit = { async fetchUpstream() { return { ok: true }; }, async upstream() { return null; }, async mergeBase() { return null; }, async show() { return null; } };

const saver = (paths: readonly string[] = [FLOW, PROCESS, TABS]) => new WorkspaceSave({
    fs: nodeEnvelopeFs(),
    git,
    liveModel: async () => ({ manifest: { name: 'Acme two' }, manifestText: await readFile(join(ws, 'project.json'), 'utf8'), files: paths.map((path) => ({ path, value: { saved: path } })) }),
});
const inRepo = (path: string) => readFile(join(ws, path), 'utf8').catch(() => null);
/** A link to a folder: a junction on Windows, which needs no rights to make. */
const linkTo = (target: string, at: string) => symlink(target, at, process.platform === 'win32' ? 'junction' : 'dir');

describe('the first save of a workspace, on a real disk', () => {
    it('CONTROL: with the folders there, every file is written', async () => {
        for (const folder of ['.flows', '.processes', '.genie']) await mkdir(join(ws, folder));
        expect(await saver().save(ws)).toEqual({ ok: true, written: ['project.json', FLOW, PROCESS, TABS] });
    });

    it.each([FLOW, PROCESS, TABS])('makes the folder of %s and saves it', async (path) => {
        expect(await saver([path]).save(ws)).toEqual({ ok: true, written: ['project.json', path] });
        expect(JSON.parse((await inRepo(path))!)).toEqual({ saved: path });
        expect(await inRepo('project.json')).toBe(manifestText('Acme two'));
    });

    it('all three at once, and a second save has nothing left to write', async () => {
        expect(await saver().save(ws)).toEqual({ ok: true, written: ['project.json', FLOW, PROCESS, TABS] });
        expect(await saver().save(ws)).toEqual({ ok: true, written: [] });
    });

    it('looking at what a save would do makes no folder', async () => {
        const preview = await saver().preview(ws);
        expect(preview.files.map((f) => f.status)).toEqual(['changed', 'added', 'added', 'added']);
        expect(await readdir(ws)).toEqual(['project.json']);
    });
});

describe('a folder that is not the workspace’s own', () => {
    it.each([['.flows', FLOW], ['.processes', PROCESS], ['.genie', TABS]])('%s is a link that leads out: nothing is written there or anywhere, and it says so', async (folder, path) => {
        await linkTo(outside, join(ws, folder));
        const result = await saver([path]).save(ws);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.reason).toMatch(/^Nothing was saved\. /);
        expect(result.reason).toContain(`${folder} in this workspace is a link`);
        expect(result.written).toEqual([]);
        expect(await readdir(outside)).toEqual([]);
        expect(await inRepo('project.json')).toBe(manifestText('Acme'));
        expect((await lstat(join(ws, folder))).isSymbolicLink()).toBe(true);
    });

    it('a link that leads nowhere is refused the same way, and its target is not made', async () => {
        await linkTo(join(outside, 'not-there'), join(ws, '.flows'));
        const result = await saver([FLOW]).save(ws);
        expect(result.ok ? '' : result.reason).toContain('.flows in this workspace is a link');
        expect(await readdir(outside)).toEqual([]);
        expect(await inRepo('project.json')).toBe(manifestText('Acme'));
    });

    it('the preview says it, before anyone presses Save', async () => {
        await linkTo(outside, join(ws, '.flows'));
        const { plan } = await saver([FLOW]).preview(ws);
        expect(plan.ok ? '' : plan.reason).toContain('.flows in this workspace is a link');
    });

    it('a file of that name is refused in words, with project.json as it was', async () => {
        await writeFile(join(ws, '.processes'), 'mine');
        const result = await saver([PROCESS]).save(ws);
        expect(result.ok ? '' : result.reason).toBe('Nothing was saved. .processes in this workspace is a file, and Genie needs a folder of that name. Rename the file, then save again.');
        expect(await inRepo('project.json')).toBe(manifestText('Acme'));
        expect(await inRepo('.processes')).toBe('mine');
    });
});

describe('a save that stops part of the way', () => {
    /** The real file system, with one file it cannot write. */
    const failing = (path: string, error: Error) => {
        const real = nodeEnvelopeFs();
        const live = async () => ({ manifest: { name: 'Acme two' }, manifestText: await readFile(join(ws, 'project.json'), 'utf8'), files: [FLOW, PROCESS].map((p) => ({ path: p, value: { saved: p } })) });
        return new WorkspaceSave({ git, liveModel: live, fs: withProjectJson({ ...real, writeTextAtomic: async (at: string, text: string) => { if (at.endsWith(path)) throw error; await real.writeTextAtomic(at, text); } }) });
    };
    const coded = (code: string, message: string) => Object.assign(new Error(message), { code });

    it('says what was saved, what was not and why, with no temp file name and no error code', async () => {
        const error = coded('ENOSPC', `ENOSPC: no space left on device, open '${join(ws, FLOW)}.4242.7.tmp'`);
        expect(await failing(FLOW, error).save(ws)).toEqual({
            ok: false,
            written: ['project.json'],
            reason: `Only part of it was saved. Saved: project.json. Not saved: ${FLOW}, ${PROCESS}. Genie could not write ${FLOW}: the disk is full. Put that right, then save again.`,
        });
    });

    it('says that nothing was saved when the first file could not be written', async () => {
        const result = await failing('project.json', coded('EACCES', `EACCES: permission denied, open '${join(ws, 'project.json')}.4242.8.tmp'`)).save(ws);
        expect(result).toEqual({ ok: false, written: [], reason: 'Nothing was saved. Genie could not write project.json: it is not allowed to write there, or another program is holding it. Put that right, then save again.' });
    });

    it('an error it has no words for keeps its code, at the end, and no path of this machine', async () => {
        const result = await failing(FLOW, coded('EIO', `EIO: i/o error, write '${join(ws, FLOW)}.4242.9.tmp'`)).save(ws);
        expect(result.ok ? '' : result.reason).toContain(`Genie could not write ${FLOW}: the disk refused it (EIO).`);
        expect(result.ok ? '' : result.reason).not.toMatch(/\.tmp|acme/);
    });

    it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('a folder that cannot be made stops the save before project.json', async () => {
        await chmod(ws, 0o555);
        try {
            const result = await saver([FLOW]).save(ws);
            expect(result).toEqual({ ok: false, written: [], reason: 'Nothing was saved. Genie could not make the folder .flows: it is not allowed to write there, or another program is holding it. Put that right, then save again.' });
        } finally { await chmod(ws, 0o755); }
    });
});
