import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { whoUses, type Reading } from '../src/core/council-uses.js';
import { readUses } from '../src/main/council-uses-host.js';

/**
 * WHAT GENIE COULD NOT SEE IS NOT KNOWN, SO ITS MEMBER IS ASKED (Tynn #1442). Never "does not use it": that member would lose its
 * vote without a word. Real links and real permissions, since both are another thing on Windows: a link to a folder is a junction
 * there, and what may not be read is said by an access list and not by a mode.
 */
const WINDOWS = process.platform === 'win32';
const dirs: string[] = [], undo: (() => void)[] = [];
afterEach(() => {
    for (const back of undo.splice(0)) back();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
const uses = (...names: string[]) => ({ name: 'x', dependencies: Object.fromEntries(names.map((n) => [n, '1'])) });
function workspace(files: Record<string, unknown>): string {
    const dir = mkdtempSync(join(tmpdir(), 'genie-not-known-'));
    dirs.push(dir);
    for (const [name, v] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), typeof v === 'string' ? v : JSON.stringify(v)); }
    return dir;
}
/** The system itself refuses to read it: a file its content, a folder its list. */
function bar(path: string): void {
    if (!WINDOWS) { chmodSync(path, 0o000); undo.push(() => chmodSync(path, 0o755)); return; }
    const who = `${process.env['USERDOMAIN'] ?? ''}/${process.env['USERNAME'] ?? ''}`.split('/').filter(Boolean).join(String.fromCharCode(92));
    const icacls = (...args: string[]) => spawnSync(join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32', 'icacls.exe'), [path, ...args], { encoding: 'utf8', windowsHide: true });
    const said = icacls('/deny', `${who}:(RD)`);
    expect(said.status, `${said.stdout}${said.stderr}`).toBe(0);
    undo.push(() => { icacls('/remove:d', who); });
}
const link = (to: string, from: string): void => { mkdirSync(dirname(from), { recursive: true }); symlinkSync(to, from, 'junction'); };
/** Why the member is asked about a package that nothing Genie could read names. */
const asked = (r: Reading) => whoUses(new Map([['member', r]]), ['@kit/button']).because.get('member');
const notKnown = (file: string) => [expect.objectContaining({ kind: 'unread', file })];
/** One repository is registered and in order; what the case is about is beside it, and nobody registered it. */
const SHOP = { 'project.json': { name: 'shop', repos: [{ name: 'Site', slug: 'site', path: 'repos/site' }] }, 'repos/site/package.json': uses('@kit/table') };

it('CONTROL: where everything could be read, one that does not use it is not asked', async () => {
    expect(asked(await readUses(workspace({ ...SHOP, 'repos/other/package.json': uses('@kit/lamp') })))).toEqual([]);
});

describe('a link among the repositories', () => {
    for (const [name, from] of [['nobody registered', {}], ['in a workspace without a project.json', { 'project.json': undefined }]] as const) {
        const files = Object.fromEntries(Object.entries({ ...SHOP, ...from }).filter(([, v]) => v !== undefined));
        it(`${name}: it leads nowhere`, async () => {
            const dir = workspace(files), gone = workspace({});
            link(gone, join(dir, 'repos/linked'));
            rmSync(gone, { recursive: true });
            expect(asked(await readUses(dir))).toEqual(notKnown('repos/linked'));
        });
        it(`${name}: it leads out of the workspace, and nothing there is read`, async () => {
            const dir = workspace(files);
            link(workspace({ 'package.json': uses('@kit/secret') }), join(dir, 'repos/linked'));
            const r = await readUses(dir);
            expect(asked(r)).toEqual(notKnown('repos/linked'));
            expect(JSON.stringify(r)).not.toContain('secret');
        });
    }

    it('one that is registered: it leads nowhere, or out of the workspace', async () => {
        const manifest = { name: 'shop', repos: [{ name: 'Linked', slug: 'linked', path: 'repos/linked' }] };
        const lost = workspace({ 'project.json': manifest }), out = workspace({ 'project.json': manifest }), gone = workspace({});
        link(gone, join(lost, 'repos/linked'));
        rmSync(gone, { recursive: true });
        link(workspace({ 'package.json': uses('@kit/secret') }), join(out, 'repos/linked'));
        expect(asked(await readUses(lost))?.[0]).toMatchObject({ kind: 'unread', file: 'repos/linked' });
        const r = await readUses(out);
        expect(asked(r)?.[0]).toMatchObject({ kind: 'unread', file: 'repos/linked' });
        expect(JSON.stringify(r)).not.toContain('secret');
    });

    it('one that leads to a folder of the workspace is read there, once', async () => {
        const dir = workspace({ ...SHOP, 'code/jobs/package.json': uses('@kit/button') });
        link(join(dir, 'code/jobs'), join(dir, 'repos/jobs'));
        link(join(dir, 'repos/site'), join(dir, 'repos/same'));
        const r = await readUses(dir);
        expect(r.unread).toEqual([]);
        expect(asked(r)).toEqual([expect.objectContaining({ kind: 'uses', file: 'code/jobs/package.json' })]);
        expect(r.uses.filter((u) => u.name === '@kit/table')).toHaveLength(1);
    });

    it('the folder of the repositories is a link out of the workspace itself: nothing there is read, and that is said', async () => {
        const dir = workspace({ 'project.json': { name: 'shop', repos: [{ name: 'Site', slug: 'site', path: 'code/site' }] }, 'code/site/package.json': uses('@kit/table') });
        link(workspace({ 'other/package.json': uses('@kit/secret') }), join(dir, 'repos'));
        const r = await readUses(dir);
        expect(asked(r)).toEqual(notKnown('repos'));
        expect(JSON.stringify(r)).not.toContain('secret');
    });

    it('a folder deeper in a repository that is a link out of the workspace', async () => {
        const dir = workspace(SHOP);
        link(workspace({ 'package.json': uses('@kit/secret') }), join(dir, 'repos/site/packages/linked'));
        const r = await readUses(dir);
        expect(asked(r)).toEqual(notKnown('repos/site/packages/linked'));
        expect(JSON.stringify(r)).not.toContain('secret');
    });

    // Windows asks for a right of its own to make a link to a file.
    it.skipIf(WINDOWS)('a link to a file is no repository, so nothing is said of it', async () => {
        const dir = workspace({ ...SHOP, 'notes.txt': 'x' });
        symlinkSync(join(dir, 'notes.txt'), join(dir, 'repos/notes'), 'file');
        expect((await readUses(dir)).unread).toEqual([]);
    });
});

// Whoever is root may read everything.
describe.skipIf(!WINDOWS && process.getuid?.() === 0)('what the system does not let Genie read', () => {
    it('the package file of a repository nobody registered, in a folder that can be listed', async () => {
        const dir = workspace({ ...SHOP, 'repos/other/package.json': uses('@kit/button') });
        bar(join(dir, 'repos/other/package.json'));
        expect(asked(await readUses(dir))).toEqual(notKnown('repos/other/package.json'));
    });
    it('the package file of one that is registered', async () => {
        const dir = workspace({ ...SHOP, 'repos/site/package.json': uses('@kit/button') });
        bar(join(dir, 'repos/site/package.json'));
        expect(asked(await readUses(dir))).toEqual(notKnown('repos/site/package.json'));
    });
    it('a repository that cannot be listed', async () => {
        const dir = workspace({ ...SHOP, 'repos/other/package.json': uses('@kit/button') });
        bar(join(dir, 'repos/other'));
        expect(asked(await readUses(dir))).toEqual(notKnown('repos/other'));
    });
    it('the folder of the repositories', async () => {
        const dir = workspace({ 'project.json': { name: 'shop', repos: [{ name: 'Site', slug: 'site', path: 'code/site' }] }, 'code/site/package.json': uses('@kit/table'), 'repos/other/package.json': uses('@kit/button') });
        bar(join(dir, 'repos'));
        expect(asked(await readUses(dir))).toEqual(notKnown('repos'));
    });
});

it('no folder of repositories at all is not worth a word', async () => {
    const dir = workspace({ 'project.json': { name: 'shop', repos: [{ name: 'Site', slug: 'site', path: 'code/site' }] }, 'code/site/package.json': uses('@kit/table') });
    expect((await readUses(dir)).unread).toEqual([]);
});
