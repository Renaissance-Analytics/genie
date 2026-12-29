import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import type { DeckItem } from '../src/core/deck.js';
import { ComplianceFiles } from '../src/main/compliance-files.js';
import { ComplianceHeld } from '../src/main/compliance-held.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { setGitReadPolicy } from '../src/main/git-read-policy.js';
import { presentationFixture } from './helpers/features-host-presentation.js';
import { CALLER_A } from './helpers/features-host-workspace-caller.js';

/*
 * TYNN #511: WHERE A GAP REVIEW MAY BE WRITTEN. Git ignores it, or GitHub says the repo is private: it is written. Anywhere
 * else it waits, and a person decides on Genie's Deck; no agent can. Real folders, a real git, and the Deck's real answer.
 */

const ONE = 'CTRL-GOV-01', TWO = 'CTRL-GOV-02';
const review = (seen = 'A list is kept in docs/services.md') => ({ flow: 'gap-review', controls: [
    { id: ONE, state: 'seen', seen: [{ text: seen }] }, { id: TWO, state: 'not_seen', missing: [{ text: 'No risk register' }] },
] });
const NO = { 'Q-CARD-DATA': 'no' };
const REPORT = '.ai/compliance/reports/2026-12-23-gap-review.md';
const PROFILE = '.ai/compliance/profile.json';
const OLD = '{"version":1,"answers":{}}';
const HUB = 'https://github.com/example/shop.git';

let dir: string, folder: string;
const at = (path: string, under = folder) => join(under, ...path.split('/'));
const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString();
const git = (...args: string[]) => gitIn(folder, ...args);
const repo = (...remotes: string[]) => { git('init'); remotes.forEach((url, i) => git('remote', 'add', `r${i}`, url)); };

/** One run of the host: what it holds is gone with it, the choices file stays. `gh`: what GitHub says of a repo now. */
function run(gh: Record<string, boolean | null> = {}) {
    const asked: string[] = [];
    const held = new ComplianceHeld({ file: join(dir, 'home', 'choices.json'), workspaceName: (id) => (id === 'shop' ? 'Shop' : null) });
    const door = new ComplianceFiles({ held, isPrivate: async (owner, name) => { asked.push(`${owner}/${name}`); return gh[`${owner}/${name}`] ?? null; } });
    const host = new ComplianceHost({ folderOf: (id) => (id === 'shop' ? folder : null), files: door, today: () => '2026-12-23' });
    const press = (optionId: string, item: DeckItem = held.items()[0]!) => answerDeck({ kind: 'deck.answer', item, optionId } as never, { deckItems: () => held.items(), complianceDoor: door } as unknown as DeckAnswerPorts);
    const options = () => { const a = held.items()[0]?.answer; return a?.kind === 'inline' ? a.options.map((o) => o.label) : null; };
    return { gh, asked, held, door, host, press, options, write: (r: unknown = review()) => host.writeReport('shop', r) };
}

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-511-'));
    folder = join(dir, 'shop');
    await mkdir(folder);
    await mkdir(join(dir, 'home'));
});
afterEach(async () => { setGitReadPolicy(null); await rm(dir, { recursive: true, force: true }); });

describe('a public repo', () => {
    it('holds the first write with the warning, on one card, and writes nothing', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        const held = await g.write();
        expect(held).toMatchObject({ ok: false, held: 'public' });
        expect(existsSync(at('.ai'))).toBe(false);
        expect(existsSync(at('.gitignore'))).toBe(false);
        await g.host.answer('shop', NO, 'agent');
        expect(g.held.items()).toHaveLength(1);
        const [card] = g.held.items();
        expect(card).toMatchObject({ source: 'genie', notice: 'action', agentId: null, workspaceId: 'shop', title: 'This repo is public. A gap review committed here publishes its weak spots.' });
        for (const said of ['Shop', 'gap-review report of 2026-12-23', 'the answers about this workspace', '/.ai/compliance/']) expect(card!.why).toContain(said);
        expect(g.options()).toEqual(['Add to .gitignore', 'Write anyway', 'Don’t save']);
        expect(claimsIn(`${card!.title} ${card!.why} ${held.ok ? '' : held.reason}`)).toEqual([]);
    });

    it('"Add to .gitignore" is done by Genie, and lets it through', async () => {
        repo(HUB);
        await writeFile(at('.gitignore'), 'node_modules/\r\ndist/');
        const g = run({ 'example/shop': false });
        await g.write();
        await g.host.answer('shop', NO, 'person');
        await g.press('ignore');
        expect(await readFile(at('.gitignore'), 'utf8')).toBe('node_modules/\r\ndist/\r\n/.ai/compliance/\r\n');
        expect([existsSync(at(REPORT)), existsSync(at(PROFILE)), g.held.items()]).toEqual([true, true, []]);
        expect(git('status', '--porcelain', '-uall')).not.toContain('.ai');
        // The next write asks nobody, and the line is there once.
        expect(await g.write(review('Moved to a wiki'))).toMatchObject({ ok: true });
        expect((await readFile(at('.gitignore'), 'utf8')).match(/compliance/g)).toHaveLength(1);
    });

    it('a line somebody put there lets it through without a question', async () => {
        repo(HUB);
        await writeFile(at('.gitignore'), '.ai/compliance/\n');
        const g = run({ 'example/shop': false });
        expect(await g.write()).toEqual({ ok: true, path: REPORT, changed: true });
        expect(g.held.items()).toEqual([]);
    });

    it('"Write anyway" lets it through, and is remembered for this workspace after a restart', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.write();
        await g.press('write');
        expect(existsSync(at(REPORT))).toBe(true);
        expect(existsSync(at('.gitignore'))).toBe(false);
        const later = run({ 'example/shop': false });
        expect(await later.host.answer('shop', NO, 'person')).toMatchObject({ ok: true, path: PROFILE });
        expect(later.held.items()).toEqual([]);
        // An address can carry a token: the file names neither it nor the repo.
        expect(await readFile(join(dir, 'home', 'choices.json'), 'utf8')).not.toContain('example');
    });

    it('"Don’t save" drops what waited, and the next write asks again', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.write();
        await g.press('drop');
        expect([existsSync(at('.ai')), g.held.items()]).toEqual([false, []]);
        expect(await g.write()).toMatchObject({ held: 'public' });
        expect(g.held.items()).toHaveLength(1);
    });

    it('one of two remotes that is public is enough (control: both private are written to)', async () => {
        repo(HUB, 'git@github.com:example/mirror.git');
        const g = run({ 'example/shop': true, 'example/mirror': false });
        expect(await g.write()).toMatchObject({ held: 'public' });
        g.gh['example/mirror'] = true;
        expect(await run(g.gh).write()).toMatchObject({ ok: true });
        // A push address of its own is one too.
        git('remote', 'set-url', '--push', 'r0', 'https://github.com/example/open.git');
        expect(await run({ ...g.gh, 'example/open': false }).write()).toMatchObject({ held: 'public' });
    });
});

describe('a private repo, and one that is not known', () => {
    it('a private repo writes and reports the path', async () => {
        repo(HUB);
        const g = run({ 'example/shop': true });
        expect(await g.write()).toEqual({ ok: true, path: REPORT, changed: true });
        expect(await g.host.answer('shop', NO, 'person')).toEqual({ ok: true, path: PROFILE, changed: true });
        expect(g.held.items()).toEqual([]);
        expect(g.asked).toEqual(['example/shop', 'example/shop']);
    });

    it('not known is treated as public: no answer from GitHub, another host, no remote', async () => {
        repo();
        const g = run();
        for (const [how, url] of [[null, ''], ['add', HUB], ['set-url', 'https://git.example.com/a/b.git']] as const) {
            if (how !== null) git('remote', how, 'r0', url);
            expect(await g.write(), url).toMatchObject({ ok: false, held: 'not_known' });
            expect(g.held.items()[0]!.title).toContain('cannot tell whether this repo is public');
        }
        expect(existsSync(at('.ai'))).toBe(false);
        // GitHub was asked about its own repo only.
        expect(new Set(g.asked)).toEqual(new Set(['example/shop']));
    });

    it('a repo that turned public asks again, though "Write anyway" was given before that was known', async () => {
        repo(HUB);
        const g = run({ 'example/shop': null });
        await g.write();
        await g.press('write');
        expect(await g.write()).toMatchObject({ ok: true });
        g.gh['example/shop'] = true;
        expect(await g.write()).toMatchObject({ ok: true });
        g.gh['example/shop'] = false;
        expect(await g.write()).toMatchObject({ ok: false, held: 'public' });
    });

    it('agreed to while public, then private, then public again: asked again', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.write();
        await g.press('write');
        g.gh['example/shop'] = true;
        expect(await g.write()).toMatchObject({ ok: true });
        expect(await run({ 'example/shop': false }).write()).toMatchObject({ ok: false, held: 'public' });
    });

    it('another remote is another repo: asked again', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false, 'example/other': false });
        await g.write();
        await g.press('write');
        git('remote', 'set-url', 'r0', 'https://github.com/example/other.git');
        expect(await g.write()).toMatchObject({ ok: false, held: 'public' });
    });

    it('it turned public while the card waited: the answer to the old words does not cover it, and it asks with the new ones', async () => {
        repo(HUB);
        const g = run({ 'example/shop': null });
        await g.write();
        const [old] = g.held.items();
        g.gh['example/shop'] = false;
        await g.press('write', old);
        expect(existsSync(at('.ai'))).toBe(false);
        expect(g.held.items()[0]!.title).toContain('This repo is public.');
        await expect(g.press('write', old)).rejects.toThrow('no longer waiting');
        expect(existsSync(at('.ai'))).toBe(false);
    });

    it('where git may not run: held, and no line is offered', async () => {
        setGitReadPolicy(async () => false);
        await mkdir(at('.git'));
        const g = run({ 'example/shop': true });
        expect(await g.write()).toMatchObject({ held: 'not_known' });
        expect(g.options()).toEqual(['Write anyway', 'Don’t save']);
    });
});

describe('the line in .gitignore', () => {
    it('is not offered for a file git already has; a new report beside it still gets it', async () => {
        repo(HUB);
        await mkdir(at('.ai/compliance'), { recursive: true });
        await writeFile(at(PROFILE), '{"version":1,"answers":{}}');
        git('add', PROFILE);
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        expect(g.options()).toEqual(['Take out of git', 'Write anyway', 'Don’t save']);
        await g.write();
        expect(g.options()).toEqual(['Add to .gitignore', 'Take out of git', 'Write anyway', 'Don’t save']);
        await g.press('ignore');
        expect(existsSync(at(REPORT))).toBe(true);
        expect(await readFile(at(PROFILE), 'utf8')).toBe('{"version":1,"answers":{}}');
        // What the line did not help waits on, without that button.
        expect(g.options()).toEqual(['Take out of git', 'Write anyway', 'Don’t save']);
    });

    it('that could not be written can be tried again', async () => {
        repo(HUB);
        await mkdir(at('.gitignore'));
        const g = run({ 'example/shop': false });
        await g.write();
        await expect(g.press('ignore')).rejects.toThrow('could not add the line');
        expect(g.options()).toEqual(['Add to .gitignore', 'Write anyway', 'Don’t save']);
        await rm(at('.gitignore'), { recursive: true });
        await g.press('ignore');
        expect([existsSync(at(REPORT)), g.held.items()]).toEqual([true, []]);
    });

    it('goes into the repository the folder is in: `.ai` of its own, or the workspace inside a larger one', async () => {
        repo(HUB);
        await mkdir(at('.ai'));
        gitIn(at('.ai'), 'init');
        const g = run();
        await g.write();
        await g.press('ignore');
        expect(await readFile(at('.ai/.gitignore'), 'utf8')).toBe('/compliance/\n');
        expect([existsSync(at('.gitignore')), existsSync(at(REPORT))]).toEqual([false, true]);

        const inner = folder = join(folder, 'packages', 'app');
        await mkdir(inner, { recursive: true });
        const h = run();
        await h.write();
        await h.press('ignore');
        expect(await readFile(at('.gitignore'), 'utf8')).toBe('/.ai/compliance/\n');
        expect(existsSync(at(REPORT))).toBe(true);
    });

    it('that does not do it is said, and it still waits', async () => {
        repo(HUB);
        await mkdir(at('.ai'));
        await writeFile(at('.ai/.gitignore'), '!compliance/\n');
        const g = run({ 'example/shop': false });
        await g.write();
        await expect(g.press('ignore')).rejects.toThrow('would still commit it');
        expect(existsSync(at('.ai/compliance'))).toBe(false);
        expect(g.held.items()[0]!.why).toContain('would still commit it');
        await g.press('write');
        expect(existsSync(at(REPORT))).toBe(true);
    });

    it('a .gitignore that is not UTF-8 text is left as it is', async () => {
        repo(HUB);
        const bytes = Buffer.from('dist/\n', 'utf16le');
        await writeFile(at('.gitignore'), Buffer.concat([Buffer.from([0xff, 0xfe]), bytes]));
        const g = run({ 'example/shop': false });
        await g.write();
        await expect(g.press('ignore')).rejects.toThrow('not UTF-8');
        expect((await readFile(at('.gitignore'))).length).toBe(bytes.length + 2);
        expect(existsSync(at('.ai'))).toBe(false);
    });
});

describe('files git already has (Tynn #519)', () => {
    const commit = () => git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-m', 'x');
    const had = async () => {
        repo(HUB);
        await mkdir(at('.ai/compliance/reports'), { recursive: true });
        await writeFile(at(PROFILE), OLD);
        await writeFile(at('.ai/compliance/reports/old.md'), 'old');
        await writeFile(at('shop.txt'), 'one');
        git('add', '.');
        commit();
        return git('rev-parse', 'HEAD');
    };

    it('"Take out of git": they stay here, git leaves them out from the next commit, and Genie commits nothing', async () => {
        const head = await had();
        await writeFile(at('shop.txt'), 'two');
        git('add', 'shop.txt');
        await writeFile(at('shop.txt'), 'three');
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        // What it does somewhere else, before the click: a pull is not only git forgetting them.
        for (const said of ['Its files stay on this machine', 'deletes them from other people\'s copies', 'Earlier commits still have them']) expect(g.held.items()[0]!.why).toContain(said);
        await g.press('untrack');
        expect(g.held.items()).toEqual([]);
        expect(JSON.parse(await readFile(at(PROFILE), 'utf8')).answers['Q-CARD-DATA'].answer).toBe('no');
        expect(await readFile(at('.ai/compliance/reports/old.md'), 'utf8')).toBe('old');
        expect(await readFile(at('.gitignore'), 'utf8')).toBe('/.ai/compliance/\n');
        expect(git('ls-files')).toBe('shop.txt\n');
        // The person's own staged and unstaged work is as it was.
        expect(git('rev-parse', 'HEAD')).toBe(head);
        expect([git('show', ':shop.txt'), await readFile(at('shop.txt'), 'utf8')]).toEqual(['two', 'three']);
        expect(await g.write()).toMatchObject({ ok: true });
        expect(git('status', '--porcelain', '-uall')).not.toMatch(/^(?:\?\?| ?[AM]).*\.ai/m);
    });

    /** What the card says of "Take out of git", and the folder it names. */
    const outOf = (item: DeckItem | undefined) => /Take out of git: (.*?) Write anyway:/.exec(item?.why ?? '')?.[1] ?? '';
    const named = (item: DeckItem | undefined) => /the whole (.+?) folder out of git/.exec(outOf(item))?.[1] ?? null;

    it.each([
        ['the workspace is the repository', '.ai/compliance/', ''],
        ['`.ai` is a repository of its own', 'compliance/', ''],
        // Genie works from the workspace there too: its own `.gitignore` gets the line, and git is given the path from it.
        ['the workspace is inside a larger one', '.ai/compliance/', 'packages/my app/'],
    ])('the card names the folder that is given to git, and all of it and nothing else goes: %s (Tynn #1207)', async (_where, expected, inside) => {
        const top = folder;
        if (inside !== '') {
            // The larger one has a folder of that name too, which is not this workspace's.
            await mkdir(join(top, '.ai', 'compliance'), { recursive: true });
            await writeFile(join(top, '.ai', 'compliance', 'theirs.txt'), 'x');
            folder = join(top, 'packages', 'my app');
        }
        await mkdir(at('.ai/compliance/reports'), { recursive: true });
        await writeFile(at(PROFILE), OLD);
        for (const beside of ['.ai/compliance/reports/old.md', '.ai/compliance/notes.txt', '.ai/compliance-notes.txt', '.ai/other.txt']) await writeFile(at(beside), 'x');
        const root = expected === 'compliance/' ? at('.ai') : top;
        gitIn(root, 'init');
        gitIn(root, 'add', '.');
        const has = () => gitIn(root, 'ls-files', '-z').split('\0').filter(Boolean);
        const before = has();

        const given: string[] = [];
        const held = new ComplianceHeld({ file: null, workspaceName: () => 'Shop' });
        const door = new ComplianceFiles({ held, untrack: async (_root, path) => { given.push(path); return 'busy'; } });
        await new ComplianceHost({ folderOf: () => folder, files: door, today: () => '2026-12-23' }).answer('shop', NO, 'person');
        const name = named(held.items()[0]);
        await expect(door.answer(held.items()[0]!.id, 'untrack')).rejects.toThrow('busy');
        expect([name, given.map((path) => `${path}/`)]).toEqual([expected, [expected]]);

        // And what the real git took out is what is in that folder.
        const g = run();
        await g.host.answer('shop', NO, 'person');
        expect(named(g.held.items()[0])).toBe(expected);
        await g.press('untrack');
        expect(before.filter((path) => path.startsWith(inside + expected))).toHaveLength(3);
        expect(has()).toEqual(before.filter((path) => !path.startsWith(inside + expected)));
        expect(has().includes('.ai/compliance/theirs.txt')).toBe(inside !== '');
    });

    it('says that reports go too when git has some, and only then (Tynn #1207)', async () => {
        await had();
        git('rm', '--cached', '--quiet', '.ai/compliance/reports/old.md');
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        const [first] = g.held.items();
        expect(named(first)).toBe('.ai/compliance/');
        expect(outOf(first)).not.toMatch(/report/i);
        git('add', '.ai/compliance/reports/old.md');
        await g.host.answer('shop', { 'Q-SOC2-ASKED': 'yes' }, 'person');
        const [now, ...more] = g.held.items();
        expect([outOf(now).includes('with the reports already in git'), more, now!.id === first!.id]).toEqual([true, [], false]);
        // A new report, which git does not have, waits too: what goes is the same.
        await g.write();
        expect(outOf(g.held.items()[0])).toBe(outOf(now));
        await g.press('untrack');
        expect(git('ls-files')).toBe('shop.txt\n');
    });

    describe('pressed, it reads git again (Tynn #1225)', () => {
        /** A card that says nothing of reports: git had none when it was shown. */
        const shown = async () => {
            await had();
            git('rm', '--cached', '--quiet', '.ai/compliance/reports/old.md');
            const g = run({ 'example/shop': false });
            await g.host.answer('shop', NO, 'person');
            expect(outOf(g.held.items()[0])).not.toMatch(/report/i);
            return { ...g, first: g.held.items()[0]! };
        };
        const files = () => git('ls-files').trim().split('\n');

        it('a report added to git since the card: nothing is taken out, the card comes back and says that reports go too, and a second press does it', async () => {
            const g = await shown();
            git('add', '.ai/compliance/reports/old.md');
            const before = files();
            await expect(g.press('untrack')).rejects.toThrow(/reports.*would go too.*Nothing was taken out/);
            expect([files(), await readFile(at(PROFILE), 'utf8'), existsSync(at('.gitignore'))]).toEqual([before, OLD, false]);
            const [now, ...more] = g.held.items();
            expect([more, now!.id === g.first.id, outOf(now).includes('with the reports already in git')]).toEqual([[], false, true]);
            expect(now!.why).toMatch(/^Git has reports/);
            expect(g.options()).toEqual(['Take out of git', 'Write anyway', 'Don’t save']);
            // The old card asks nothing any more.
            await expect(g.press('untrack', g.first)).rejects.toThrow();
            expect(files()).toEqual(before);
            await g.press('untrack');
            expect([files(), g.held.items()]).toEqual([['shop.txt'], []]);
            expect(JSON.parse(await readFile(at(PROFILE), 'utf8')).answers['Q-CARD-DATA'].answer).toBe('no');
            expect(existsSync(at('.ai/compliance/reports/old.md'))).toBe(true);
        });

        it('one press is enough where no more goes than the card says: another file of the folder was added, or its reports are gone', async () => {
            const g = await shown();
            await writeFile(at('.ai/compliance/notes.txt'), 'x');
            git('add', '.ai/compliance/notes.txt');
            await g.press('untrack');
            expect([files(), g.held.items()]).toEqual([['shop.txt'], []]);

            await rm(at('.gitignore'));
            git('add', '.ai');
            const again = run({ 'example/shop': false });
            await again.host.answer('shop', { 'Q-SOC2-ASKED': 'yes' }, 'person');
            expect(outOf(again.held.items()[0])).toMatch(/reports/);
            git('rm', '--cached', '--quiet', '.ai/compliance/reports/old.md');
            await again.press('untrack');
            expect([files(), again.held.items()]).toEqual([['shop.txt'], []]);
        });

        it('another folder than the card names: it comes back with that one', async () => {
            const g = await shown();
            expect(named(g.first)).toBe('.ai/compliance/');
            // `.ai` became a repository of its own meanwhile.
            gitIn(at('.ai'), 'init');
            gitIn(at('.ai'), 'add', 'compliance/profile.json');
            await expect(g.press('untrack')).rejects.toThrow(/another repository.*Nothing was taken out/);
            expect(gitIn(at('.ai'), 'ls-files')).toBe('compliance/profile.json\n');
            expect(named(g.held.items()[0])).toBe('compliance/');
            await g.press('untrack');
            expect([gitIn(at('.ai'), 'ls-files'), g.held.items()]).toEqual(['', []]);
        });

        it('git does not say what it has there: nothing is taken out, and it can be pressed again', async () => {
            await mkdir(at('.git'));
            let says: boolean | null = false;
            const given: string[] = [], held = new ComplianceHeld({ file: null, workspaceName: () => 'Shop' });
            const door = new ComplianceFiles({ held, gitIgnored: async () => 'not-ignored', seen: async () => ({ visibility: 'public', repo: 'r' }), untrack: async (_root, path) => { given.push(path); return 'busy'; },
                tracked: async (_dir, file) => { if (!file.endsWith('reports')) return true; if (says === null) throw new Error('no answer'); return says; } });
            await new ComplianceHost({ folderOf: () => folder, files: door, today: () => '2026-12-23' }).answer('shop', NO, 'person');
            says = null;
            await expect(door.answer(held.items()[0]!.id, 'untrack')).rejects.toThrow(/Git does not say.*Nothing was taken out/);
            expect([given, existsSync(at('.gitignore'))]).toEqual([[], false]);
            says = false;
            await expect(door.answer(held.items()[0]!.id, 'untrack')).rejects.toThrow('busy');
            expect(given).toHaveLength(1);
        });
    });

    it('is not offered when git cannot say whether it has reports (Tynn #1207)', async () => {
        await mkdir(at('.git'));
        const held = new ComplianceHeld({ file: null, workspaceName: () => 'Shop' });
        const files = new ComplianceFiles({ held, gitIgnored: async () => 'not-ignored', seen: async () => ({ visibility: 'public', repo: 'r' }), tracked: async (_dir, file) => { if (file.endsWith('reports')) throw new Error('no answer'); return true; } });
        await new ComplianceHost({ folderOf: () => folder, files, today: () => '2026-12-23' }).answer('shop', NO, 'person');
        const [item] = held.items();
        expect(item!.answer.kind === 'inline' ? item!.answer.options.map((o) => o.id) : null).toEqual(['write', 'drop']);
    });

    it('when git does not do it: said in git\'s words, nothing is saved, and it can be tried again', async () => {
        await had();
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        await writeFile(at('.git/index.lock'), '');
        await expect(g.press('untrack')).rejects.toThrow(/index\.lock/);
        expect(await readFile(at(PROFILE), 'utf8')).toBe(OLD);
        expect(g.options()).toEqual(['Take out of git', 'Write anyway', 'Don’t save']);
        await rm(at('.git/index.lock'));
        await g.press('untrack');
        expect(g.held.items()).toEqual([]);
        // The line was there from the first try.
        expect((await readFile(at('.gitignore'), 'utf8')).match(/compliance/g)).toHaveLength(1);
    });

    it('it is not offered for a file git does not have, nor taken for an answer there', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.write();
        expect(g.options()).toEqual(['Add to .gitignore', 'Write anyway', 'Don’t save']);
        await expect(g.door.answer(g.held.items()[0]!.id, 'untrack')).rejects.toThrow('not an answer');
    });
});

describe('what waits', () => {
    it('leaves the Deck once it is written, so whoever sees it go can read it', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        const seen: boolean[] = [];
        g.held.onChange(() => { if (g.held.items().length === 0) seen.push(existsSync(at(PROFILE))); });
        await g.press('write');
        expect(seen).toEqual([true]);
    });

    it('is written in the order it was given, on what is there when the person answers', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        await g.host.answer('shop', { 'Q-CARD-DATA': 'yes', 'Q-SOC2-ASKED': 'yes' }, 'person');
        await g.press('write');
        const saved = JSON.parse(await readFile(at(PROFILE), 'utf8')).answers;
        expect([saved['Q-CARD-DATA'].answer, saved['Q-SOC2-ASKED'].answer]).toEqual(['yes', 'yes']);
    });

    it('never comes after a later word: a write that is allowed takes what waited for the same file first', async () => {
        repo(HUB);
        await mkdir(at('.ai/compliance'), { recursive: true });
        await writeFile(at(PROFILE), JSON.stringify({ version: 1, answers: { 'Q-CARD-DATA': { answer: 'yes', by: 'person', on: '2026-12-01' } } }));
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        await writeFile(at('.gitignore'), '.ai/compliance/\n');
        // Said again as it still stands on disk: the last word, so what waited must not undo it afterwards.
        expect(await g.host.answer('shop', { 'Q-CARD-DATA': 'yes' }, 'person')).toMatchObject({ ok: true });
        expect(g.held.items()).toEqual([]);
        expect(JSON.parse(await readFile(at(PROFILE), 'utf8')).answers['Q-CARD-DATA'].answer).toBe('yes');
    });

    it('given again waits once: the last one of the same person to the same question, and room is made for it', async () => {
        // No git here: a hundred writes would ask it hundreds of times.
        await mkdir(at('.git'));
        const held = new ComplianceHeld({ file: null, workspaceName: () => 'Shop' });
        const files = new ComplianceFiles({ held, gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) });
        const host = new ComplianceHost({ folderOf: () => folder, files, today: () => '2026-12-23' });
        const g = { held, host, write: () => host.writeReport('shop', review()), press: (option: string) => files.answer(held.items()[0]!.id, option) };
        const waiting = () => held.asked(held.items()[0]!.id)!.waiting.length;
        await g.write();
        for (let i = 0; i < 60; i++) expect(await g.host.answer('shop', { 'Q-CARD-DATA': i % 2 ? 'yes' : 'no' }, 'person')).toMatchObject({ ok: false, held: 'public' });
        expect(waiting()).toBe(2);
        const [card] = g.held.items();
        // Another question, and somebody else's answer to the same one, are not it.
        await g.host.answer('shop', { 'Q-SOC2-ASKED': 'no' }, 'person');
        await g.host.answer('shop', { 'Q-CARD-DATA': 'no' }, 'guest');
        await g.host.answer('shop', { 'Q-CARD-DATA': 'no' }, 'agent', 'agent-a');
        expect(waiting()).toBe(5);
        expect(g.held.items()[0]!.id).toBe(card!.id);
        for (let i = 0; i < 45; i++) await g.write();
        expect(waiting()).toBe(50);
        expect(await g.write()).toMatchObject({ ok: false, full: true });
        expect(await g.host.answer('shop', { 'Q-SOC2-ASKED': 'yes' }, 'person')).toMatchObject({ held: 'public' });
        expect(waiting()).toBe(50);
        // The guest and the agent answered after the person, and may not change that.
        await expect(g.press('write')).rejects.toThrow('A person answered');
        const saved = JSON.parse(await readFile(at(PROFILE), 'utf8')).answers;
        expect([saved['Q-CARD-DATA'], saved['Q-SOC2-ASKED']]).toEqual([expect.objectContaining({ answer: 'yes', by: 'person' }), expect.objectContaining({ answer: 'yes', by: 'person' })]);
    });

    it('its card says that it is lost if Genie stops before the answer', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.write();
        expect(g.held.items()[0]!.why).toMatch(/lost if Genie stops before you answer/);
    });

    it('that cannot be written any more is said to the person', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.host.answer('shop', NO, 'person');
        await mkdir(at('.ai/compliance'), { recursive: true });
        await writeFile(at(PROFILE), '{ half');
        await expect(g.press('write')).rejects.toThrow('not whole JSON');
        expect(await readFile(at(PROFILE), 'utf8')).toBe('{ half');
    });

    it('is not without end, and nothing is shown for a workspace that is gone', async () => {
        const files = new ComplianceFiles({ gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) });
        const host = new ComplianceHost({ folderOf: () => folder, files, today: () => '2026-12-23' });
        const said = [];
        await mkdir(at('.git'));
        for (let i = 0; i < 52; i++) said.push(await host.writeReport('shop', review()));
        expect(said.map((r) => !r.ok && r.reason.includes('this was not kept'))).toEqual([...Array(50).fill(false), true, true]);
        const gone = new ComplianceHeld({ file: null, workspaceName: () => null });
        gone.hold('x', { key: 'k', what: 'w', folder, name: 'n', note: null, run: async () => ({ ok: true, path: '', changed: false }) }, { told: 'public', repo: '', line: null, tracked: false });
        expect(gone.items()).toEqual([]);
    });
});

describe('who may answer', () => {
    it('whoever has full control; a one-workspace link, View and a read-only link are refused, and it still waits', async () => {
        const f = await presentationFixture();
        try {
            repo(HUB);
            const g = run({ 'example/shop': false });
            await g.write();
            Object.assign(f.service.ports, { deck: { ...f.service.ports.deck!, deckItems: () => g.held.items(), complianceDoor: g.door } });
            const act = (over: object, optionId = 'write') => f.act({ kind: 'deck.answer', item: g.held.items()[0]!, optionId }, { ...CALLER_A, ...over });
            /** Everything this item can be answered with. What it does not offer is refused to anybody. */
            const refused = async (offered: string[]) => {
                const { answer } = g.held.items()[0]!;
                expect(answer.kind === 'inline' ? answer.options.map((o) => o.id) : []).toEqual(offered);
                for (const optionId of offered) {
                    for (const who of [{ isOwner: false, workspaceId: 'shop' }, { isOwner: false, viewOnly: true }, { isOwner: false, readonly: true }, { readonly: true }]) await expect(act({ ...who, origin: 'relay', connectionId: 'g1' }, optionId)).rejects.toThrow('only someone with full control');
                }
                expect(g.held.items()).toHaveLength(1);
            };
            await refused(['ignore', 'write', 'drop']);
            expect([existsSync(at('.ai')), existsSync(at('.gitignore'))]).toEqual([false, false]);
            await act({}, 'drop');
            // The other card: git has the file.
            await mkdir(at('.ai/compliance'), { recursive: true });
            await writeFile(at(PROFILE), OLD);
            git('add', '.');
            await g.host.answer('shop', NO, 'person');
            await refused(['untrack', 'write', 'drop']);
            expect([await readFile(at(PROFILE), 'utf8'), existsSync(at('.gitignore')), git('ls-files')]).toEqual([OLD, false, `${PROFILE}\n`]);
            await g.write();
            // A guest with full control answers it as the owner does.
            await act({ isOwner: false, origin: 'relay', connectionId: 'full' });
            expect(existsSync(at(REPORT))).toBe(true);
        } finally { await f.close(); }
    });

    it('nothing else in the source calls it, and what an agent\'s tool gets has nothing that answers', () => {
        const root = join(__dirname, '..', 'src');
        const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => f.replaceAll('\\', '/'));
        const holding = (re: RegExp) => files.filter((f) => re.test(readFileSync(join(root, f), 'utf8'))).sort();
        expect(holding(/complianceDoor\??\.answer\(/)).toEqual(['main/deck-answer.ts']);
        expect(holding(/\bcomplianceDoor\b/)).toEqual(['main/deck-answer.ts', 'main/features-host.ts', 'main/genie-host.ts']);
        expect(holding(/\bnew ComplianceFiles\(/)).toEqual(['main/compliance-host.ts', 'main/genie-host.ts']);
        expect(Object.getOwnPropertyNames(ComplianceHost.prototype).sort()).toEqual(['answer', 'constructor', 'fill', 'flows', 'guides', 'record', 'report', 'result', 'reviews', 'run', 'runAsPerson', 'runs', 'scope', 'stop', 'view', 'writeReport']);
    });

    it('an answer to no question of ours, or an option it does not have, does nothing', async () => {
        repo(HUB);
        const g = run({ 'example/shop': false });
        await g.write();
        await expect(g.press('allow')).rejects.toThrow('not one of this item');
        await expect(g.door.answer('genie:compliance:shop:1', 'write')).rejects.toThrow('no longer waiting');
        await expect(g.door.answer(g.held.items()[0]!.id, 'allow')).rejects.toThrow('not an answer');
        expect([existsSync(at('.ai')), g.held.items().length]).toEqual([false, 1]);
    });
});

describe('a report', () => {
    const text = (path = REPORT) => readFileSync(at(path), 'utf8');
    const section = (t: string, name: string) => t.split(/\n(?=## )/).find((s) => s.startsWith(`## ${name}`)) ?? '';

    it('says per control what was seen, what was not and what needs a person; never a result', async () => {
        await run().write({ flow: 'gap-review', controls: [
            { id: ONE, state: 'seen', seen: [{ text: 'A list is kept', where: 'docs/services.md:3' }], missing: [{ text: 'Owners' }], ask: [{ text: 'Is the console in the list?' }] },
            { id: TWO, state: 'not_assessed', ask: [{ text: 'Who owns the risks?' }] },
        ] });
        const t = text();
        expect(section(t, ONE)).toContain('Seen in the repo\n\nSeen:\n- A list is kept (docs/services.md:3)\n\nLooked for, not found in the repo:\n- Owners\n\nAsk a person:\n- Is the console in the list?');
        expect(section(t, TWO)).toContain('Not assessed: needs a person');
        expect(section(t, ONE)).toContain(`Content checked ${SHIPPED.controls[0]!.as_of}`);
        expect(t).toContain('This is the first report of this review.');
        expect(claimsIn(t)).toEqual([]);
        expect(t).not.toMatch(/\b(?:compliant|passed|score|grade)\b/i);
    });

    it('a second run marks what changed since the last, by the controls\' ids, and writes over nothing', async () => {
        const g = run();
        await g.write();
        const first = text();
        const second = await g.write({ flow: 'gap-review', controls: [
            { id: ONE, state: 'not_seen', missing: [{ text: 'The list is gone' }] },
            { id: 'CTRL-GOV-03', state: 'not_assessed', ask: [{ text: 'Who reviews them?' }] },
        ] });
        expect(second).toEqual({ ok: true, path: REPORT.replace('.md', '.2.md'), changed: true });
        expect(text()).toBe(first);
        const since = section(text(REPORT.replace('.md', '.2.md')), 'Since the last report');
        expect(since).toContain('Compared with 2026-12-23-gap-review.md');
        expect(since).toContain(`- Changed: ${ONE}, from "Seen in the repo" to "Not seen in the repo"`);
        expect(since).toContain('- New: CTRL-GOV-03');
        expect(since).toContain(`- Not in this one: ${TWO}`);
        expect(since).not.toContain('The same');
        // The same findings again: nothing changed. Other findings in the same state: changed.
        await g.write();
        await g.write();
        expect(section(text(REPORT.replace('.md', '.4.md')), 'Since the last report')).toContain(`- The same: ${ONE}, ${TWO}`);
        await g.write(review('Moved to a wiki'));
        const other = section(text(REPORT.replace('.md', '.5.md')), 'Since the last report');
        expect([other.includes(`- Changed: ${ONE}, with other findings`), other.includes(`- The same: ${TWO}`)]).toEqual([true, true]);
        expect((await readdir(at('.ai/compliance/reports'))).length).toBe(5);
    });

    it('the last one is the newest of the same review, in number order; another review is not it', async () => {
        const g = run();
        for (let i = 0; i < 11; i++) await g.write(review(`Look ${i}`));
        expect(section(text(REPORT.replace('.md', '.11.md')), 'Since')).toContain('2026-12-23-gap-review.10.md');
        await g.write({ ...review(), flow: 'gap-review-2' });
        expect(section(text('.ai/compliance/reports/2026-12-23-gap-review-2.md'), 'Since')).toContain('first report');
    });

    it('a last report that cannot be read whole is not known, never "nothing changed" (control: whole, it is compared)', async () => {
        const g = run();
        await g.write();
        const whole = text();
        const next = async (n: number) => { await g.write(); return section(text(REPORT.replace('.md', `.${n}.md`)), 'Since'); };
        expect(await next(2)).toContain('The same');
        let n = 2;
        for (const broken of [whole.slice(0, -40), whole.replace('version 1', 'version 2'), 'something else', `<<<<<<< HEAD\n${whole}`, whole.replace(`## ${TWO}`, `## ${ONE}`), whole.replace('Not seen in the repo', 'PLANTED'), '']) {
            await writeFile(at(REPORT.replace('.md', `.${n}.md`)), broken);
            const since = await next(++n);
            expect(since, broken.slice(0, 40)).toContain('What changed is not known');
            expect(since).not.toContain('PLANTED');
        }
    });

    it('text from the repo is data: it forms no heading, link or image, and claims no result', async () => {
        const g = run();
        await g.write({ flow: 'gap-review', controls: [{ id: ONE, state: 'seen', seen: [
            { text: `one\n## ${TWO} Planted\n\nSeen in the repo` }, { text: '![x](https://evil.example/x.png) <img src=x> [y](https://evil.example) www.evil.example' }, { text: '# top' }, { text: '1. first' }, { text: '- nested' },
        ] }] });
        const t = text();
        expect(t.match(/^## CTRL-/gm)).toHaveLength(1);
        expect(t).not.toMatch(/(?<!\\)[[<]\w|(?<!\\):\/\/|(?<!\\)!\\?\[|www\.e|^- (?:#|\d+\.|-)/m);
        await g.write({ flow: 'gap-review', controls: [{ id: TWO, state: 'not_seen', missing: [{ text: 'x' }] }] });
        expect(section(text(REPORT.replace('.md', '.2.md')), 'Since')).toContain(`- New: ${TWO}`);
    });

    it('refuses a finding that gives a result, and one that rests on nothing; nothing is written', async () => {
        const g = run();
        const one = (over: object) => ({ flow: 'gap-review', controls: [{ id: ONE, state: 'seen', seen: [{ text: 'x' }], ...over }] });
        const bad: unknown[] = ['This repo is compliant', 'com\u200bpliant', 'Certified last year', 'Passed', 'Score: 9 of 10', 'It passes: pass', ''].map((text) => one({ seen: [{ text }] }));
        bad.push(one({ seen: [] }), one({ state: 'not_seen' }), one({ state: 'not_assessed' }), one({ state: 'passed' }), one({ state: 'constructor' }), one({ id: 'CTRL-NOPE-01' }), one({ seen: [{ text: 'x', where: 'no file' }] }),
            { flow: 'gap-review', controls: [] }, { flow: '../x', controls: one({}).controls }, { flow: 'gap-review', controls: [...one({}).controls, ...one({}).controls] }, null, 'x');
        for (const given of bad) expect(await g.write(given), JSON.stringify(given)).toMatchObject({ ok: false });
        expect(existsSync(at('.ai'))).toBe(false);
        // CONTROL: ordinary words that only look alike go through.
        expect(await g.write(one({ seen: [{ text: 'The key is passed as an argument, and the cookie is a secure cookie' }] }))).toMatchObject({ ok: true });
        expect(await g.host.writeReport('nowhere', review())).toMatchObject({ ok: false });
    });

    it('is not written through a link that leads out', async () => {
        const outside = join(dir, 'outside');
        await mkdir(outside);
        await mkdir(at('.ai/compliance'), { recursive: true });
        symlinkSync(outside, at('.ai/compliance/reports'), 'junction');
        expect(await run().write()).toMatchObject({ ok: false });
        expect(await readdir(outside)).toEqual([]);
    });
});
