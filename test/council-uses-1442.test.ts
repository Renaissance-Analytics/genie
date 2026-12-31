import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { asksFit, looksAfter, readFolder, whoUses, whyNot, type Reading } from '../src/core/council-uses.js';
import { readUses } from '../src/main/council-uses-host.js';

/* WHO USES A PACKAGE (Tynn #1442): Genie reads it from manifests and lockfiles, so nobody keeps a list. All names are made up. */

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v));
const folder = (files: Record<string, unknown>, at = 'app'): Reading => readFolder(at, new Map(Object.entries(files).map(([n, v]) => [n, text(v)])));
const uses = (r: Reading) => Object.fromEntries(r.uses.map((u) => [`${u.ecosystem}:${u.name}`, u.through === null ? u.file : `${u.file} through ${u.through}`]));
function workspace(files: Record<string, unknown>): string {
    const dir = mkdtempSync(join(tmpdir(), 'genie-uses-'));
    dirs.push(dir);
    for (const [name, v] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text(v)); }
    return dir;
}

describe('npm', () => {
    it('a direct dependency of any kind, by its manifest', () => {
        const r = folder({ 'package.json': { name: 'shop', dependencies: { '@kit/button': '^2' }, devDependencies: { '@kit/lint': '*' }, peerDependencies: { '@kit/theme': '*' }, optionalDependencies: { '@kit/print': '*' } } });
        expect(uses(r)).toEqual({ 'npm:@kit/button': 'app/package.json', 'npm:@kit/lint': 'app/package.json', 'npm:@kit/theme': 'app/package.json', 'npm:@kit/print': 'app/package.json' });
        expect(r.makes).toEqual([expect.objectContaining({ ecosystem: 'npm', name: 'shop', file: 'app/package.json' })]);
        expect(r.unread).toEqual([]);
    });

    it('one that came with another, by the lockfile, and which one it came with', () => {
        const r = folder({
            'package.json': { name: 'shop', dependencies: { '@kit/dialog': '^1' } },
            'package-lock.json': { lockfileVersion: 3, packages: {
                '': { name: 'shop', dependencies: { '@kit/dialog': '^1' } }, 'node_modules/@kit/dialog': { version: '1.0.0', dependencies: { '@kit/button': '^2' } },
                'node_modules/@kit/button': { version: '2.0.0', dependencies: { 'tiny-colour': '1' } }, 'node_modules/@kit/dialog/node_modules/tiny-colour': { version: '1.0.0' },
            } },
        });
        expect(uses(r)).toEqual({ 'npm:@kit/dialog': 'app/package.json', 'npm:@kit/button': 'app/package-lock.json through @kit/dialog', 'npm:tiny-colour': 'app/package-lock.json through @kit/dialog' });
    });

    it('the older lockfile, Yarn’s and pnpm’s', () => {
        const manifest = { name: 'shop', dependencies: { '@kit/dialog': '^1' } }, both = (file: string) => ({ 'npm:@kit/dialog': 'app/package.json', 'npm:@kit/button': `app/${file} through @kit/dialog` });
        expect(uses(folder({ 'package.json': manifest, 'package-lock.json': { lockfileVersion: 1, dependencies: { '@kit/dialog': { version: '1.0.0', requires: { '@kit/button': '^2' } }, '@kit/button': { version: '2.0.0' } } } }))).toEqual(both('package-lock.json'));
        expect(uses(folder({ 'package.json': manifest, 'yarn.lock': '# yarn lockfile v1\n\n\n"@kit/button@^2", "@kit/button@^2.1":\n  version "2.1.0"\n\n"@kit/dialog@^1":\n  version "1.0.0"\n  dependencies:\n    "@kit/button" "^2"\n' }))).toEqual(both('yarn.lock'));
        expect(uses(folder({ 'package.json': manifest, 'yarn.lock': '__metadata:\n  version: 8\n\n"@kit/button@npm:^2":\n  version: 2.1.0\n  resolution: "@kit/button@npm:2.1.0"\n\n"@kit/dialog@npm:^1":\n  version: 1.0.0\n  dependencies:\n    "@kit/button": "npm:^2"\n' }))).toEqual(both('yarn.lock'));
        expect(uses(folder({ 'package.json': manifest, 'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n  '@kit/button@2.0.0': {}\n  '@kit/dialog@1.0.0': {}\nsnapshots:\n  '@kit/button@2.0.0': {}\n  '@kit/dialog@1.0.0':\n    dependencies:\n      '@kit/button': 2.0.0\n" }))).toEqual(both('pnpm-lock.yaml'));
    });
});

describe('Composer', () => {
    it('direct, through another, and never the language itself', () => {
        const r = folder({
            'composer.json': { name: 'shop/site', require: { php: '^8.3', 'ext-json': '*', 'kit/Mail': '^1' }, 'require-dev': { 'kit/testing': '*' } },
            'composer.lock': { packages: [{ name: 'kit/mail', require: { 'kit/queue': '^1', php: '^8' } }, { name: 'kit/queue' }], 'packages-dev': [{ name: 'kit/testing' }] },
        });
        expect(uses(r)).toEqual({ 'composer:kit/mail': 'app/composer.json', 'composer:kit/testing': 'app/composer.json', 'composer:kit/queue': 'app/composer.lock through kit/mail' });
        expect(r.makes[0]).toMatchObject({ ecosystem: 'composer', name: 'shop/site' });
    });
});

describe('PyPI', () => {
    it('pyproject, its groups, and a lockfile', () => {
        const r = folder({
            'pyproject.toml': '[project]\nname = "Shop_Jobs"\ndependencies = ["kit-mail[async]>=1.0 ; python_version > \'3.9\'"]\n[project.optional-dependencies]\ndocs = ["Kit.Docs"]\n[dependency-groups]\ndev = ["kit_testing", {include-group = "docs"}]\n',
            'uv.lock': 'version = 1\n[[package]]\nname = "kit-mail"\nversion = "1.0"\ndependencies = [{ name = "kit-queue" }]\n[[package]]\nname = "kit-queue"\nversion = "1.0"\n',
        });
        expect(uses(r)).toEqual({ 'pypi:kit-mail': 'app/pyproject.toml', 'pypi:kit-docs': 'app/pyproject.toml', 'pypi:kit-testing': 'app/pyproject.toml', 'pypi:kit-queue': 'app/uv.lock through kit-mail' });
        expect(r.makes[0]).toMatchObject({ ecosystem: 'pypi', name: 'shop-jobs' });
    });

    it('Poetry, and a list of requirements', () => {
        expect(uses(folder({
            'pyproject.toml': '[tool.poetry]\nname = "jobs"\n[tool.poetry.dependencies]\npython = "^3.12"\nkit-mail = "^1"\n[tool.poetry.group.dev.dependencies]\nkit-testing = "*"\n',
            'poetry.lock': '[[package]]\nname = "kit-mail"\nversion = "1.0"\n[package.dependencies]\nkit-queue = ">=1"\n[[package]]\nname = "kit-queue"\nversion = "1.0"\n',
        }))).toEqual({ 'pypi:kit-mail': 'app/pyproject.toml', 'pypi:kit-testing': 'app/pyproject.toml', 'pypi:kit-queue': 'app/poetry.lock through kit-mail' });
        expect(uses(folder({ 'requirements-dev.txt': '# tools\n-r requirements.txt\nKit.Mail==1.0 --hash=sha256:00\nkit_queue @ https://example.invalid/kit_queue.whl\n\n--index-url https://example.invalid\n' })))
            .toEqual({ 'pypi:kit-mail': 'app/requirements-dev.txt', 'pypi:kit-queue': 'app/requirements-dev.txt' });
    });

    it('a setup.py alone is a program: it is not run, and Genie says it cannot tell', () => {
        expect(folder({ 'setup.py': 'setup(install_requires=["kit-mail"])' }).unread).toEqual([{ file: 'app/setup.py', why: expect.stringContaining('program') }]);
        expect(folder({ 'setup.py': 'setup()', 'pyproject.toml': '[project]\nname = "jobs"\ndependencies = []\n' }).unread).toEqual([]);
    });
});

describe('the other lockfiles of the three', () => {
    const manifest = { name: 'shop', dependencies: { '@kit/dialog': '^1' } };
    it('Bun’s, with its commas at the end, and a second version of a package under the one that brought it', () => {
        const r = folder({ 'package.json': manifest, 'bun.lock': '{\n  "lockfileVersion": 1,\n  "workspaces": {\n    "": { "name": "shop", "dependencies": { "@kit/dialog": "^1", }, },\n  },\n  "packages": {\n    "@kit/dialog": ["@kit/dialog@1.0.0", "", { "dependencies": { "@kit/button": "^2" } }, "sha512-,}"],\n\n    "@kit/dialog/@kit/button": ["@kit/button@2.0.0", "", {}, "sha512-,]"],\n  }\n}\n' });
        expect(uses(r)).toEqual({ 'npm:@kit/dialog': 'app/package.json', 'npm:@kit/button': 'app/bun.lock through @kit/dialog' });
        expect(r.unread).toEqual([]);
    });
    it('PDM’s, the one every Python tool shares, and a Pipfile', () => {
        const python = '[project]\nname = "jobs"\ndependencies = ["kit-mail"]\n', want = (file: string) => ({ 'pypi:kit-mail': 'app/pyproject.toml', 'pypi:kit-queue': `app/${file} through kit-mail` });
        expect(uses(folder({ 'pyproject.toml': python, 'pdm.lock': '[metadata]\ngroups = ["default"]\n[[package]]\nname = "kit-mail"\nversion = "1.0"\ndependencies = ["kit-queue>=1; python_version > \'3.9\'"]\n[[package]]\nname = "kit-queue"\nversion = "1.0"\n' }))).toEqual(want('pdm.lock'));
        for (const file of ['pylock.toml', 'pylock.dev.toml']) expect(uses(folder({ 'pyproject.toml': python, [file]: 'lock-version = "1.0"\n[[packages]]\nname = "kit-mail"\ndependencies = [{ name = "kit-queue" }]\n[[packages]]\nname = "kit-queue"\n' }))).toEqual(want(file));
        expect(uses(folder({ Pipfile: '[packages]\nkit-mail = "*"\n[dev-packages]\nKit_Testing = "*"\n[requires]\npython_version = "3.12"\n' }))).toEqual({ 'pypi:kit-mail': 'app/Pipfile', 'pypi:kit-testing': 'app/Pipfile' });
    });
    it('a package under another name is the package it is', () => {
        expect(uses(folder({ 'package.json': { name: 'shop', dependencies: { knob: 'npm:@kit/button@^2', plain: 'npm:tiny-colour' } } }))).toMatchObject({ 'npm:@kit/button': 'app/package.json', 'npm:tiny-colour': 'app/package.json' });
    });
    it.each([
        ['package-lock.json', { lockfileVersion: 3, packages: { 'node_modules/@kit/dialog': { dependencies: { knob: 'npm:@kit/button@^2', chip: '1' } }, 'node_modules/knob': { name: '@kit/button', version: '2.0.0' }, 'node_modules/chip': { version: '1.0.0' } } }],
        ['package-lock.json', { lockfileVersion: 1, dependencies: { '@kit/dialog': { version: '1.0.0', requires: { knob: 'npm:@kit/button@^2', chip: '1' } }, knob: { version: 'npm:@kit/button@2.0.0' }, chip: { version: '1.0.0' } } }],
        ['yarn.lock', '"@kit/dialog@^1":\n  version "1.0.0"\n  dependencies:\n    knob "npm:@kit/button@^2"\n    chip "1"\n\nchip@1:\n  version "1.0.0"\n\n"knob@npm:@kit/button@^2":\n  version "2.0.0"\n'],
        ['yarn.lock', '"@kit/dialog@npm:^1":\n  version: 1.0.0\n  dependencies:\n    knob: "npm:@kit/button@^2"\n    chip: "npm:1"\n\n"chip@npm:1":\n  version: 1.0.0\n\n"knob@npm:@kit/button@^2":\n  version: 2.0.0\n  resolution: "@kit/button@npm:2.0.0"\n'],
        ['pnpm-lock.yaml', "lockfileVersion: '9.0'\nsnapshots:\n  '@kit/dialog@1.0.0':\n    dependencies:\n      knob: '@kit/button@2.0.0'\n      chip: 1.0.0(@kit/theme@1.0.0)\n  chip@1.0.0(@kit/theme@1.0.0): {}\n  '@kit/button@2.0.0': {}\n"],
        ['pnpm-lock.yaml', "lockfileVersion: 5.4\npackages:\n  /@kit/dialog/1.0.0:\n    dependencies:\n      knob: /@kit/button/2.0.0\n      chip: 1.0.0\n  /chip/1.0.0: {}\n  /@kit/button/2.0.0: {}\n"],
        ['bun.lock', '{ "packages": { "@kit/dialog": ["@kit/dialog@1.0.0", "", { "dependencies": { "knob": "npm:@kit/button@^2", "chip": "1" } }, "x"], "knob": ["@kit/button@2.0.0", "", {}, "x"], "chip": ["chip@1.0.0", "", {}, "x"] } }'],
    ] as const)('%s: one that came with another under another name is the package it is (CONTROL: chip has its own)', (file, lock) => {
        expect(uses(folder({ 'package.json': manifest, [file]: lock }))).toEqual({ 'npm:@kit/dialog': 'app/package.json', 'npm:@kit/button': `app/${file} through @kit/dialog`, 'npm:chip': `app/${file} through @kit/dialog` });
    });
    it('lists of requirements in a folder of that name, and no other text there or elsewhere', async () => {
        const r = await readUses(workspace({ 'requirements/base.txt': 'kit-mail\n', 'requirements/README.md': 'kit-docs\n', 'notes/base.txt': 'kit-notes\n' }));
        expect(uses(r)).toEqual({ 'pypi:kit-mail': 'requirements/base.txt' });
    });
    it.each(['bun.lockb', 'deno.lock', 'pixi.lock', 'conda-lock.yml'])('%s holds what Genie does not read: that is said', async (file) => {
        const r = await readUses(workspace({ 'package.json': manifest, [file]: 'x' }));
        expect(r.unread).toEqual([{ file, why: 'is a lockfile Genie does not read' }]);
    });
    it('Bun’s older one says nothing more when its newer one is beside it', () => {
        expect(folder({ 'package.json': manifest, 'bun.lockb': 'x', 'bun.lock': '{ "lockfileVersion": 1, "packages": {} }' }).unread).toEqual([]);
        expect(folder({ 'package.json': manifest, 'bun.lockb': 'x', 'bun.lock': '{ "lockfileVersion": 1 }' }).unread.map((u) => u.file).sort()).toEqual(['app/bun.lock', 'app/bun.lockb']);
    });
    it('a setup.cfg that lists what it needs is said; one with settings only is not', () => {
        expect(folder({ 'setup.cfg': '[options]\ninstall_requires =\n    kit-mail\n' }).unread.map((u) => u.file)).toEqual(['app/setup.cfg']);
        expect(folder({ 'setup.cfg': '[flake8]\nmax-line-length = 100\n' }).unread).toEqual([]);
    });
});

describe('what cannot be read is said, never taken for "does not use it"', () => {
    it.each([['package.json', '{ "name": '], ['package-lock.json', '[]'], ['composer.lock', 'x'], ['pyproject.toml', '[project'], ['pnpm-lock.yaml', 'a: [']])('%s that is not one', (name, broken) => {
        const r = folder({ [name]: broken });
        expect(r.unread.map((u) => u.file)).toEqual([`app/${name}`]);
        expect(r.unread[0]!.why).not.toBe('');
    });
    it('dependencies in no form a manifest has', () => {
        expect(folder({ 'package.json': { name: 'shop', dependencies: ['@kit/button'] } }).unread.map((u) => u.file)).toEqual(['app/package.json']);
    });
    it('a hostile name does nothing', () => {
        const r = folder({ 'package.json': '{"name":"__proto__","dependencies":{"__proto__":"1","constructor":"1"}}' });
        expect(Object.getPrototypeOf(r)).toBe(Object.prototype);
        expect(r.uses.map((u) => u.name).sort()).toEqual(['__proto__', 'constructor']);
    });
});

describe('a workspace', () => {
    it('all its repositories, wherever they are registered, and no installed package', async () => {
        const dir = workspace({
            'project.json': { name: 'shop', repos: [{ name: 'Site', slug: 'site', path: 'repos/site' }, { name: 'Jobs', slug: 'jobs', path: 'code/jobs' }] },
            'repos/site/package.json': { name: 'site', dependencies: { '@kit/button': '^2' } }, 'repos/site/node_modules/@kit/hidden/package.json': { name: '@kit/hidden', dependencies: { '@kit/deep': '1' } },
            'repos/site/packages/admin/package.json': { name: 'admin', dependencies: { '@kit/table': '1' } }, 'repos/site/vendor/kit/mail/composer.json': { name: 'kit/mail' },
            'code/jobs/requirements.txt': 'kit-mail\n', 'repos/extra/composer.json': { name: 'shop/extra', require: { 'kit/queue': '1' } }, 'scratch/try/package.json': { name: 'try', dependencies: { '@kit/tried': '1' } },
        });
        const r = await readUses(dir);
        expect(uses(r)).toEqual({ 'npm:@kit/button': 'repos/site/package.json', 'npm:@kit/table': 'repos/site/packages/admin/package.json', 'pypi:kit-mail': 'code/jobs/requirements.txt', 'composer:kit/queue': 'repos/extra/composer.json' });
        expect(r.makes.map((m) => m.name).sort()).toEqual(['admin', 'shop/extra', 'site']);
        expect(r.unread).toEqual([]);
    });

    it('a package in a folder called build, dist or vendor is one of the repository’s; what was built or installed beside a manifest is not', async () => {
        const made = Object.fromEntries(['build', 'dist', 'vendor'].flatMap((n) => [[`packages/${n}/package.json`, { name: `@kit/${n}` }], [`site/${n}/package.json`, { name: `copy-${n}` }]]));
        const r = await readUses(workspace({ ...made, 'site/package.json': { name: 'site' }, 'packages/node_modules/x/package.json': { name: 'x' } }));
        expect(r.makes.map((m) => m.name).sort()).toEqual(['@kit/build', '@kit/dist', '@kit/vendor', 'site']);
    });

    it('one that is a repository itself', async () => {
        expect(uses(await readUses(workspace({ 'package.json': { name: 'solo', dependencies: { '@kit/button': '1' } }, 'web/package.json': { name: 'web', dependencies: { '@kit/table': '1' } } }))))
            .toEqual({ 'npm:@kit/button': 'package.json', 'npm:@kit/table': 'web/package.json' });
    });

    // Windows answers for a file that is listed as a folder as if it were not there.
    it.skipIf(process.platform === 'win32')('says when it cannot look for repositories nobody registered, and nothing when there are none', async () => {
        const manifest = { name: 'shop', repos: [{ name: 'Site', slug: 'site', path: 'code/site' }] }, site = { 'project.json': manifest, 'code/site/package.json': { name: 'site' } };
        expect((await readUses(workspace(site))).unread).toEqual([]);
        expect((await readUses(workspace({ ...site, repos: 'a file' }))).unread).toEqual([{ file: 'repos', why: 'could not be read' }]);
    });

    it('a repository that is not checked out, or a folder that is gone, cannot be read', async () => {
        const dir = workspace({ 'project.json': { name: 'shop', repos: [{ name: 'Site', slug: 'site', path: 'repos/site' }, { name: 'Gone', slug: 'gone', path: 'repos/gone' }] } });
        mkdirSync(join(dir, 'repos/site'), { recursive: true });
        expect((await readUses(dir)).unread.map((u) => u.file).sort()).toEqual(['repos/gone', 'repos/site']);
        expect((await readUses(join(dir, 'nowhere'))).unread).toHaveLength(1);
    });

    it('nothing outside the workspace is read, by a path or by a link', async () => {
        const outside = workspace({ 'package.json': { name: 'private-thing', dependencies: { '@kit/secret': '1' } } });
        const dir = workspace({ 'project.json': { name: 'shop', repos: [{ name: 'Out', slug: 'out', path: '../../etc' }, { name: 'Site', slug: 'site', path: 'repos/site' }] }, 'repos/site/package.json': { name: 'site' } });
        symlinkSync(outside, join(dir, 'repos/site/linked'), 'junction');
        symlinkSync(outside, join(dir, 'repos/linked'), 'junction');
        const r = await readUses(dir);
        expect(JSON.stringify(r)).not.toMatch(/secret|private-thing/);
        expect(r.unread.map((u) => u.file)).toEqual(['../../etc']);
    });

    // Windows asks for a right of its own to make a link to a file; to a folder it does not (above).
    it.skipIf(process.platform === 'win32')('a manifest that is a link is not read, and that is said', async () => {
        const outside = workspace({ 'package.json': { name: 'private-thing', dependencies: { '@kit/secret': '1' } } });
        const dir = workspace({ 'a/readme.txt': 'x' });
        symlinkSync(join(outside, 'package.json'), join(dir, 'a/package.json'), 'file');
        const r = await readUses(dir);
        expect(JSON.stringify(r)).not.toMatch(/secret|private-thing/);
        expect(r.unread).toEqual([{ file: 'a/package.json', why: 'is a link, which Genie does not follow' }]);
    });

    it('a limit that is reached is said, and it stops', async () => {
        const dir = workspace({ 'package.json': { name: 'solo', dependencies: { '@kit/button': '1' } }, 'a/package.json': { name: 'a' }, 'b/package.json': { name: 'b' } });
        expect((await readUses(dir, { bytes: 10 })).unread.map((u) => u.why).join()).toMatch(/larger/);
        const few = await readUses(dir, { files: 1 });
        expect(few.makes).toHaveLength(1);
        expect(few.unread).toHaveLength(1);
        expect((await readUses(dir, { folders: 1 })).unread).toHaveLength(1);
        expect((await readUses(dir, { depth: 0 })).unread).toHaveLength(1);
    });
});

describe('who a package concerns', () => {
    const kit = () => new Map<string, Reading>([
        ['maker', folder({ 'package.json': { name: '@kit/button' } }, 'button')],
        ['dialog', folder({ 'package.json': { name: '@kit/dialog', dependencies: { '@kit/button': '^2' } } }, 'dialog')],
        ['shop', folder({ 'package.json': { name: 'shop', dependencies: { '@kit/dialog': '^1' } } }, 'shop')],
        ['jobs', folder({ 'requirements.txt': 'button\n' }, 'jobs')],
        ['broken', folder({ 'package.json': '{' }, 'broken')],
    ]);

    it('its maker, who uses it, who uses it through a package of the council, and who cannot be read', () => {
        const { because, strange } = whoUses(kit(), ['@kit/button']);
        expect(strange).toEqual([]);
        expect(because.get('maker')).toEqual([{ kind: 'makes', package: '@kit/button', file: 'button/package.json' }]);
        expect(because.get('dialog')).toEqual([{ kind: 'uses', package: '@kit/button', file: 'dialog/package.json', through: null }]);
        expect(because.get('shop')).toEqual([{ kind: 'uses', package: '@kit/button', file: 'shop/package.json', through: '@kit/dialog' }]);
        expect(because.get('jobs')).toEqual([]);
        expect(because.get('broken')).toEqual([{ kind: 'unread', file: 'broken/package.json', why: expect.any(String) }]);
    });

    it('looks at each package a workspace has once, however many are asked about: a real lockfile has thousands, and genie-host waits', () => {
        let looks = 0;
        const many = (n: number): Reading => ({ makes: Array.from({ length: 5 }, (_, i) => ({ ecosystem: 'npm', name: `@kit/of-${n}-${i}`, file: 'package.json', needs: [] })), unread: [],
            uses: Array.from({ length: 200 }, (_, i) => ({ ecosystem: 'npm', get name() { looks += 1; return `some-${i}`; }, file: 'package-lock.json', through: i === 0 ? null : 'some-0' })) });
        const readings = new Map(Array.from({ length: 12 }, (_, n) => [`m${n}`, many(n)]));
        const { because, strange } = whoUses(readings, ['some-7', 'some-8', 'some-9', 'some-10', 'nobody-has-it']);
        expect([[...because.values()].every((b) => b.length === 4), strange]).toEqual([true, ['nobody-has-it']]);
        expect(looks).toBeLessThanOrEqual(2 * 12 * 200);
        looks = 0;
        expect(asksFit(readings, ['of']).asks).toBe('subject');
        expect(looks).toBeLessThanOrEqual(2 * 12 * 200);
    });

    it('packages that need each other in a circle are gone through once', () => {
        const readings = kit();
        readings.set('ring', folder({ 'package.json': { name: '@kit/ring', dependencies: { '@kit/chain': '1' } } }, 'ring'));
        readings.set('chain', folder({ 'package.json': { name: '@kit/chain', dependencies: { '@kit/ring': '1' } } }, 'chain'));
        readings.set('lamp', folder({ 'package.json': { name: 'lamp', dependencies: { '@kit/ring': '1' } } }, 'lamp'));
        expect(whoUses(readings, ['@kit/button']).because.get('lamp')).toEqual([]);
        expect(whoUses(readings, ['@kit/chain']).because.get('lamp')).toEqual([{ kind: 'uses', package: '@kit/chain', file: 'lamp/package.json', through: '@kit/ring' }]);
    });

    it('a name nobody knows is given back, and one kind of package can be meant', () => {
        expect(whoUses(kit(), ['@kit/buton', '@kit/button']).strange).toEqual(['@kit/buton']);
        const { because } = whoUses(kit(), ['pypi:Button']);
        expect(because.get('jobs')).toHaveLength(1);
        expect(because.get('maker')).toEqual([]);
        expect(whoUses(kit(), ['npm:button']).strange).toEqual(['npm:button']);
    });

    it('what a council looks after: a package one member makes and another uses, when its subjects name it', () => {
        const id = (name: string) => ({ ecosystem: 'npm' as const, name, file: 'package.json' });
        const read = new Map([
            ['a', { makes: [{ ...id('@kit/button'), needs: [] }, { ...id('@kit/date-field'), needs: [] }, { ...id('@kit/icons'), needs: [] }], uses: [{ ...id('@kit/icons'), through: null }], unread: [] }],
            ['b', { makes: [], uses: [{ ...id('@kit/button'), through: null }, { ...id('@kit/date-field'), through: '@kit/button' }, { ...id('style'), through: null }], unread: [] }],
        ]);
        expect(looksAfter(read, ['buttons'])).toEqual(['@kit/button']);
        expect(looksAfter(read, ['Date fields', '@kit/button'])).toEqual(['@kit/button', '@kit/date-field']);
        // CONTROLS: a word that is no package of theirs, one only its maker uses, the family's name alone, and no word at all.
        for (const none of ['style', 'icons', 'kit', 'how errors are said', '–']) expect(looksAfter(read, [none]), none).toEqual([]);
        expect(asksFit(read, ['buttons'])).toEqual({ asks: 'users', because: 'Its members share @kit/button, which its proposals touch.' });
        expect(asksFit(read, ['style'])).toEqual({ asks: 'subject', because: 'Its proposals touch no package that one member makes and another uses.' });
    });
    it('packages that need each other end', () => {
        const ring = new Map([['a', folder({ 'package.json': { name: 'a', dependencies: { b: '1' } } }, 'a')], ['b', folder({ 'package.json': { name: 'b', dependencies: { a: '1' } } }, 'b')]]);
        expect([...whoUses(ring, ['a']).because.values()].every((why) => why.length > 0)).toBe(true);
    });
});

it('why the others are not asked, by the rule the council has', () => {
    const kit = { packages: ['@kit/button'] }, four = { packages: ['a', 'b', 'c', 'd'] };
    expect(whyNot('users', kit, ['buttons'], true)).toBe('it does not use @kit/button');
    expect(whyNot('users', four, ['buttons'], false)).toBe('they do not use a, b, c or 1 more');
    expect(whyNot('users', { ...kit, new_packages: ['@kit/new'] }, ['buttons'], false)).toBe('they do not use @kit/button or depend on buttons');
    for (const touches of [undefined, { new_packages: ['@kit/new'] }]) expect(whyNot('users', touches, ['buttons', 'icons'], false)).toBe('they do not depend on buttons or icons');
    expect(whyNot('subject', { whole_kit: true }, ['buttons'], true)).toBe('it does not depend on buttons');
    expect([whyNot('users', { whole_kit: true }, ['buttons'], true), whyNot('everyone', kit, ['buttons'], true)]).toEqual([null, null]);
});
