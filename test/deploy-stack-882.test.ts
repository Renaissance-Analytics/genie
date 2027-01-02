import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cannotRunIt, listedVersion, startsWith, stackOf, type Stack } from '../src/core/deploy-stack.js';
import { readQuestion } from '../src/main/deploy-protocol.js';
import { stackAt } from '../src/main/deploy-stack.js';
import { clearWorlds, ENGINES_REPO, pageWorld } from './helpers/deploy-page-world.js';

/** WHAT A REPOSITORY IS, for the form that deploys it (Tynn #882): it starts filled in, and nothing is written into the repository. */
const dirs: string[] = [];
afterEach(() => { clearWorlds(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'deploy-stack-')); dirs.push(dir); return dir; };
const json = (value: unknown): string => JSON.stringify(value);

const CONFIG = `<?php return [
    'default' => env('DB_CONNECTION', 'sqlite'),
    'connections' => ['sqlite' => ['url' => env('MAIN_DB_ADDRESS')], 'pgsql' => ['url' => env('MAIN_DB_ADDRESS')]],
    'redis' => ['client' => env('REDIS_CLIENT'), 'default' => ['url' => env('MAIN_REDIS_ADDRESS')]],
];`;
const LARAVEL = { 'artisan': '#!/usr/bin/env php\n', 'composer.json': json({ require: { 'php': '^8.3', 'laravel/framework': '^12.0' } }), 'package.json': json({ devDependencies: { vite: '^7' } }), 'config/database.php': CONFIG, '.env.example': 'DB_CONNECTION=canary\nDB_URL=\n' };
const NEXT = { 'package.json': json({ dependencies: { next: '16.0.0' }, engines: { node: '>=22' } }), '.env.example': '# DATABASE_URL=no\nNEXT_PUBLIC_DATABASE_URL=\nexport POSTGRES_URL="canary"\nREDIS_URL=\n' };

describe('what a repository is', () => {
    it.each<[string, Readonly<Record<string, string>>, Partial<Stack>]>([
        ['Laravel: a site with PHP as composer.json has it, its queue worker, and a database with the variable its code reads', LARAVEL, { name: 'Laravel', kind: 'web', runs: 'php', versions: { php: '^8.3' }, worker: 'php artisan queue:work', database: true, variables: { database: 'MAIN_DB_ADDRESS', cache: 'MAIN_REDIS_ADDRESS' } }],
        ['Laravel with Horizon: that is its worker', { ...LARAVEL, 'composer.json': json({ require: { 'php': '^8.3', 'laravel/framework': '^12.0', 'laravel/horizon': '^5' } }) }, { worker: 'php artisan horizon' }],
        ['Laravel that keeps no database settings of its own', { artisan: '', 'composer.json': json({ require: { 'laravel/framework': '^12.0' } }) }, { name: 'Laravel', versions: {}, variables: { database: 'DB_URL', cache: 'REDIS_URL' } }],
        ['Next.js: a site with Node as package.json has it; the variable by its name in .env.example', NEXT, { name: 'Next.js', kind: 'web', runs: 'node', versions: { node: '>=22' }, worker: null, database: false, variables: { database: 'POSTGRES_URL', cache: 'REDIS_URL' } }],
        ['Node by .nvmrc', { 'package.json': json({}), '.nvmrc': 'v24.1.0\n' }, { name: null, runs: 'node', versions: { node: 'v24.1.0' } }],
        ['files only', { 'index.html': '<!doctype html>' }, { kind: 'static', runs: null, worker: null }],
        ['a Procfile names a worker', { 'requirements.txt': '', 'Procfile': 'web: gunicorn app\nworker: celery -A app worker\n' }, { kind: 'web', runs: 'python', worker: 'celery -A app worker' }],
        ['a container', { 'Dockerfile': 'FROM scratch', 'go.mod': 'module x' }, { runs: 'go', docker: true }],
        ['a container by its other name', { 'Containerfile': 'FROM scratch' }, { kind: 'web', runs: null, docker: true, vercel: { docker: false, worker: false } }],
        ['what stands there for Vercel alone', { ...LARAVEL, 'Dockerfile.vercel': 'FROM scratch', 'vercel.json': json({ daemons: { queue: {} } }) }, { docker: false, vercel: { docker: true, worker: true } }],
        ['nothing that Genie knows', { 'README.md': '# x' }, { name: null, kind: null, runs: null, worker: null, database: false, variables: { database: null, cache: null } }],
        ['a file that is broken is not guessed at', { 'package.json': '{', 'composer.json': '[]' }, { name: null, versions: {} }],
    ])('%s', (_what, files, is) => { expect(stackOf(files)).toMatchObject(is); });

    it('names only: no value of a settings file is in it', () => { for (const files of [LARAVEL, NEXT]) expect(json(stackOf(files))).not.toContain('canary'); });

    it.each([
        ['^8.3', ['8.2', '8.3', '8.4'], '8.3'], ['>=22', ['24.x', '22.x', '20.x'], '22.x'], ['v24.1.0', ['24.x', '22.x'], '24.x'],
        ['^8.1', ['8.2', '8.3'], '8.2'], ['^8.5', ['8.2', '8.3'], null], ['^7.4', ['8.2'], null], ['*', ['8.2'], null], [undefined, ['8.2'], null],
    ] as const)('%s of %j is %s', (wanted, listed, is) => { expect(listedVersion(wanted, listed)).toBe(is); });
});

describe('what a field of the provider starts with', () => {
    const start = (files: Readonly<Record<string, string>>, field: string, listed: readonly string[]) => startsWith(stackOf(files), field, listed);
    it('is one of its own list, by the names all adapters use', () => {
        expect(start(LARAVEL, 'php_version', ['8.2', '8.3'])).toBe('8.3');
        expect(start(NEXT, 'node_version', ['24.x', '22.x'])).toBe('22.x');
        expect(start(NEXT, 'framework', ['astro', 'nextjs'])).toBe('nextjs');
        expect(start(NEXT, 'runtime', ['docker', 'node'])).toBe('node');
        expect(start({ ...LARAVEL, Dockerfile: 'x' }, 'framework', ['nextjs', 'container'])).toBe('container');
        expect(start({ ...NEXT, Dockerfile: 'x' }, 'framework', ['nextjs', 'container'])).toBe('nextjs');
        expect(start({ ...NEXT, 'Containerfile.vercel': 'x' }, 'framework', ['nextjs', 'container'])).toBe('container');
        expect(start(LARAVEL, 'framework', ['nextjs', 'container'])).toBe('');
        expect(start({ ...LARAVEL, Dockerfile: 'x' }, 'runtime', ['docker', 'node'])).toBe('docker');
    });
    it('is empty where the list has none for it, and for what is the person\'s to choose', () => {
        expect(start(LARAVEL, 'runtime', ['docker', 'node'])).toBe('');
        for (const field of ['region', 'size', 'plan']) expect(start(LARAVEL, field, ['php', '8.3'])).toBe('');
    });
});

describe('read at the repository', () => {
    const URL_ = 'https://git.example/team/web.git';
    function repository(files: Readonly<Record<string, string>>) {
        const dir = folder(), git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@git.example', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
        git('init', '--quiet');
        for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
        git('add', '--all'); git('commit', '--quiet', '-m', 'x');
        return { dir, git, commit: git('rev-parse', 'HEAD'), env: { GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${dir.split(sep).join('/')}.insteadOf`, GIT_CONFIG_VALUE_0: URL_ } };
    }
    const inApi = Object.fromEntries(Object.entries(LARAVEL).map(([name, text]) => [`apps/api/${name}`, text]));

    it('the folder that is asked for, and no other; nothing is written into the repository and nothing stays here', async () => {
        const at = folder(), repo = repository({ ...inApi, 'index.html': 'x' }), read = (of: string | null) => stackAt(at, { url: URL_, commit: repo.commit, folder: of }, { env: repo.env });
        expect(await read('apps/api')).toMatchObject({ ok: true, stack: { name: 'Laravel' } });
        expect(await read(null)).toMatchObject({ ok: true, stack: { name: null, kind: 'static' } });
        expect(await read('apps/none')).toMatchObject({ ok: false, reason: 'There is no folder apps/none in this commit.' });
        for (const out of ['../x', '/etc', 'apps/../../x', '-x', '']) expect(await read(out), out).toMatchObject({ ok: false, reason: 'This is no folder of a repository.' });
        expect([repo.git('status', '--porcelain'), repo.git('rev-parse', 'HEAD'), readdirSync(at)]).toEqual(['', repo.commit, []]);
    });

    it('a repository that does not answer is not known, without git\'s words', async () => {
        const repo = repository({ 'index.html': 'x' });
        expect(await stackAt(folder(), { url: URL_, commit: 'f'.repeat(40), folder: null }, { env: repo.env })).toEqual({ ok: false, why: 'unreachable', reason: 'Genie could not read this commit at the repository.' });
    });
});

describe('a provider that does not run it', () => {
    const PHP = 'It does not run PHP. Pick another provider.', laravel = stackOf(LARAVEL), next = stackOf(NEXT);
    const add = async (setup: Parameters<typeof pageWorld>[0], kind: 'web' | 'static' = 'web') => { const w = pageWorld(setup), accountId = await w.connect(); return { w, done: await w.act({ do: 'add', place: { ...w.place, kind, accountId } }) }; };

    it('refuses it in words before there is a plan, whoever asks', async () => {
        const { w, done } = await add({ cannotRun: { php: PHP }, stack: laravel });
        expect([done, (await w.page()).places, w.did.wants]).toEqual([{ ok: false, reason: PHP }, [], []]);
    });

    it('CONTROL: another stack, files only, a repository that could not be read, or a provider that runs it goes on', async () => {
        for (const [setup, kind] of [[{ cannotRun: { php: PHP }, stack: next }, 'web'], [{ cannotRun: { php: PHP }, stack: laravel }, 'static'], [{ cannotRun: { php: PHP } }, 'web'], [{ stack: laravel }, 'web']] as const) expect((await add(setup, kind)).done).toMatchObject({ ok: true });
    });

    it('a repository that brings its own container is not refused: that is what runs there', async () => {
        expect((await add({ cannotRun: { php: PHP }, stack: stackOf({ ...LARAVEL, Dockerfile: 'x' }) })).done).toMatchObject({ ok: true });
        expect([cannotRunIt(stackOf({ ...LARAVEL, 'Dockerfile.vercel': 'x' }), 'vercel', { php: PHP }), cannotRunIt(stackOf({ ...LARAVEL, 'Dockerfile.vercel': 'x' }), 'render', { php: PHP })]).toEqual([null, PHP]);
    });

    it('the form is told what the repository is, and what the provider does not run; only for a repository of this workspace', async () => {
        const w = pageWorld({ cannotRun: { php: PHP }, stack: laravel }), before = w.repos.now;
        expect(await w.host.ask('ws-1', { ask: 'stack', repo: ENGINES_REPO, branch: 'main', folder: null })).toEqual({ ok: true, stack: laravel });
        expect(await w.host.ask('ws-1', { ask: 'stack', repo: 'https://git.example/other/x.git', branch: 'main', folder: null })).toEqual({ ok: false, reason: 'This workspace has no such repository.' });
        w.repos.now = { ok: false, reason: 'Genie could not read .gitmodules.' };
        expect(await w.host.ask('ws-1', { ask: 'stack', repo: ENGINES_REPO, branch: 'main', folder: null })).toEqual({ ok: false, reason: 'Genie could not read .gitmodules.' });
        w.repos.now = before;
        expect((await w.page()).providers[0]!.cannotRun).toEqual({ php: PHP });
        const q = { ask: 'stack', repo: ENGINES_REPO, branch: 'main', folder: null };
        expect([readQuestion(q), readQuestion({ ...q, branch: 1 })]).toEqual([q, null]);
    });
});
