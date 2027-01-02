import type { CloudName } from './deploy-account.js';

/**
 * WHAT A REPOSITORY IS (Tynn #882), as far as its own files say it, so the form that deploys it starts filled in. Each of it is a proposal that
 * the person sees and can change. NAMES ONLY: of a settings file the names are read, and no value goes on from here.
 */
export type Runs = 'php' | 'node' | 'python' | 'ruby' | 'go';
export interface Stack {
    /** Its framework, as people call it. Null: Genie does not know one. */
    readonly name: string | null;
    readonly kind: 'web' | 'static' | null;
    readonly runs: Runs | null;
    /** It says itself how its container is made. */
    readonly docker: boolean;
    /** What stands in the repository for Vercel alone: a container, and workers that go with each deploy there. */
    readonly vercel: { readonly docker: boolean; readonly worker: boolean };
    /** As its files ask for them: "^8.3", ">=22". */
    readonly versions: Readonly<Record<string, string>>;
    /** The command of its queue worker. */
    readonly worker: string | null;
    /** It is made to have a database. */
    readonly database: boolean;
    /** The variable in which its code looks for the address. */
    readonly variables: { readonly database: string | null; readonly cache: string | null };
}

const RUNS: Readonly<Record<Runs, string>> = { php: 'PHP', node: 'Node', python: 'Python', ruby: 'Ruby', go: 'Go' };
/** "Laravel", "PHP ^8.3". */
export const stackWords = (stack: Stack): string[] => [...(stack.name === null ? [] : [stack.name]), ...(stack.runs === null ? stack.kind === 'static' ? ['Files only'] : [] : [`${RUNS[stack.runs]} ${stack.versions[stack.runs] ?? ''}`.trim()])];

/** The files that tell; each is looked for in the folder that is deployed. */
export const STACK_FILES = ['artisan', 'composer.json', 'config/database.php', 'package.json', '.nvmrc', '.node-version', '.env.example', 'Procfile', 'Dockerfile', 'Containerfile', 'Dockerfile.vercel', 'Containerfile.vercel', 'vercel.json', 'index.html', 'requirements.txt', 'pyproject.toml', 'Gemfile', 'go.mod'] as const;
export type StackFiles = Readonly<Partial<Record<string, string>>>;

type Fields = Readonly<Record<string, unknown>>;
const isFields = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v);
function fieldsIn(text: string | undefined): Fields {
    if (text === undefined) return {};
    try { const read = JSON.parse(text) as unknown; return isFields(read) ? read : {}; } catch { return {}; }
}
const textsOf = (v: unknown): Record<string, string> => (isFields(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {});
const firstLine = (text: string | undefined): string | undefined => text?.split('\n').map((l) => l.trim()).find((l) => l !== '');

const namesIn = (settings: string | undefined): string[] => (settings ?? '').split('\n').flatMap((line) => /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/.exec(line)?.[1] ?? []);
/** What a page shows to everybody is no place for an address with a password. */
const SHOWN = /(?:^|_)PUBLIC_|^VITE_/;
const DATABASE = /(?:^|_)(?:DATABASE|DB|POSTGRES|POSTGRESQL|PG|MYSQL|MARIADB|MONGO|MONGODB)_(?:URL|URI|DSN)$/, CACHE = /(?:^|_)(?:REDIS|VALKEY|CACHE)_(?:URL|URI|DSN)$/;
const urlIn = (config: string): string | null => /['"]url['"]\s*=>\s*env\(\s*['"](\w+)['"]/.exec(config)?.[1] ?? null;
const FRAMEWORKS: readonly (readonly [string, string])[] = [['next', 'Next.js'], ['nuxt', 'Nuxt'], ['@remix-run/node', 'Remix'], ['@sveltejs/kit', 'SvelteKit'], ['astro', 'Astro']];

export function stackOf(files: StackFiles): Stack {
    const has = (file: string): boolean => files[file] !== undefined;
    const php = textsOf(fieldsIn(files['composer.json']).require), node = fieldsIn(files['package.json']), uses = { ...textsOf(node.devDependencies), ...textsOf(node.dependencies) };
    const laravel = php['laravel/framework'] !== undefined, framework = FRAMEWORKS.find(([name]) => uses[name] !== undefined)?.[1] ?? null;
    const runs: Runs | null = has('composer.json') || has('artisan') ? 'php' : has('package.json') ? 'node' : has('requirements.txt') || has('pyproject.toml') ? 'python' : has('Gemfile') ? 'ruby' : has('go.mod') ? 'go' : null;
    const docker = has('Dockerfile') || has('Containerfile'), { daemons } = fieldsIn(files['vercel.json']);
    const nodeVersion = textsOf(node.engines).node ?? firstLine(files['.nvmrc']) ?? firstLine(files['.node-version']);
    const names = namesIn(files['.env.example']).filter((n) => !SHOWN.test(n)), named = (of: RegExp, usual: string): string | null => (names.includes(usual) ? usual : names.find((n) => of.test(n)) ?? null);
    // Laravel's own settings say it; where the repository has none, those of the framework hold, which have the address since version 11.
    const [config = '', redis = ''] = (files['config/database.php'] ?? '').split(/['"]redis['"]\s*=>/), own = has('config/database.php'), newer = Number(/\d+/.exec(php['laravel/framework'] ?? '')?.[0] ?? 0) >= 11;
    return {
        name: laravel ? 'Laravel' : framework, runs, docker, vercel: { docker: has('Dockerfile.vercel') || has('Containerfile.vercel'), worker: Object.keys(isFields(daemons) ? daemons : {}).length > 0 },
        kind: runs !== null || docker ? 'web' : has('index.html') ? 'static' : null,
        versions: { ...(php.php === undefined ? {} : { php: php.php }), ...(nodeVersion === undefined ? {} : { node: nodeVersion }) },
        worker: laravel ? `php artisan ${php['laravel/horizon'] === undefined ? 'queue:work' : 'horizon'}` : /^worker:[ \t]*(\S.*)$/m.exec(files.Procfile ?? '')?.[1]?.trim() ?? null,
        database: laravel,
        variables: laravel ? { database: own ? urlIn(config) : newer ? 'DB_URL' : null, cache: own ? urlIn(redis) : 'REDIS_URL' } : { database: named(DATABASE, 'DATABASE_URL'), cache: named(CACHE, 'REDIS_URL') },
    };
}

const parts = (version: string): [number, number | null] | null => { const m = /(\d+)(?:[.](\d+))?/.exec(version); return m ? [Number(m[1]), m[2] === undefined ? null : Number(m[2])] : null; };
/** The lowest of the provider's list that is what the repository asks for. Null: there is none, and the person picks. */
export function listedVersion(wanted: string | undefined, listed: readonly string[]): string | null {
    const from = wanted === undefined ? null : parts(wanted);
    if (from === null) return null;
    const [major, minor] = from, fits = listed.flatMap((value) => {
        const is = parts(value);
        return is && (is[0] === major ? is[1] === null || minor === null || is[1] >= minor : wanted!.trim().startsWith('>') && is[0] > major) ? [{ value, is }] : [];
    });
    return fits.sort((a, b) => a.is[0] - b.is[0] || (a.is[1] ?? 0) - (b.is[1] ?? 0))[0]?.value ?? null;
}

/** Whether the repository says anything of a field, so that its list is worth asking for. */
export const canStart = (stack: Stack, field: string): boolean => (field === 'runtime' ? stack.runs !== null || stack.docker : field === 'framework' ? stack.name !== null || stack.docker || stack.vercel.docker : Object.hasOwn(stack.versions, field.replace(/_version$/, '')) && field.endsWith('_version'));
/** What a field that is chosen from the provider's list starts with, by the names every adapter uses (deploy-provider.ts). `''`: the person picks. */
export function startsWith(stack: Stack, field: string, listed: readonly string[]): string {
    if (field === 'runtime') return [stack.runs, stack.docker ? 'docker' : null].find((r): r is string => r !== null && listed.includes(r)) ?? '';
    if (field === 'framework') {
        // Its container is named only where nothing of the list builds it, or where it stands there for this very provider.
        const name = stack.name?.toLowerCase().replaceAll('.', '') ?? null;
        return [stack.vercel.docker ? 'container' : null, name, stack.docker ? 'container' : null].find((f): f is string => f !== null && listed.includes(f)) ?? '';
    }
    const of = /^(\w+)_version$/.exec(field)?.[1];
    return of === undefined ? '' : listedVersion(stack.versions[of], listed) ?? '';
}

/** Why this provider does not run it, in the adapter's words. One that brings its own container needs nothing of the provider's. */
export const cannotRunIt = (stack: Stack, provider: CloudName, cannotRun: Readonly<Partial<Record<Runs, string>>> | undefined): string | null =>
    (stack.runs === null || stack.docker || (provider === 'vercel' && stack.vercel.docker) ? null : cannotRun?.[stack.runs] ?? null);
/** It runs there only by the container that it brings. */
export const byContainer = (stack: Stack, provider: CloudName, cannotRun: Readonly<Partial<Record<Runs, string>>> | undefined): boolean =>
    stack.runs !== null && cannotRun?.[stack.runs] !== undefined && cannotRunIt(stack, provider, cannotRun) === null;
