import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { saysFile } from '../scripts/host-identity.mjs';

/**
 * EVERY FILE OF GENIE'S THE HOST STARTS IS IN ITS IDENTITY (Tynn #1318). The build finds them by the name the host says
 * (scripts/host-identity.mjs), so there is no list to keep. This holds the other half: a start whose file has no such name
 * (a path put together, a value handed in) would not be found, so each one of those is looked at once, here, and a new one
 * is red until somebody has.
 */
type Sources = ReadonlyMap<string, string>;
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;'"]*?from\s*'(\.[^']+)'|import\(\s*'(\.[^']+)'\s*\)|(?:^|\n)import\s*'(\.[^']+)'/g;
const slashed = (path: string): string => path.replaceAll('\\', '/');

/** Every source file reached from these, by its imports. */
function reached(starts: readonly string[], read: (path: string) => string | null): Map<string, string> {
    const out = new Map<string, string>();
    const todo = [...starts];
    while (todo.length > 0) {
        const path = todo.pop()!;
        const text = out.has(path) ? null : read(path);
        if (text === null) continue;
        out.set(path, text);
        for (const m of text.matchAll(IMPORT)) {
            const at = slashed(join(dirname(path), (m[1] ?? m[2] ?? m[3])!)).replace(/\.js$/, '');
            const found = [`${at}.ts`, `${at}.tsx`, at].find((p) => read(p) !== null);
            if (found) todo.push(found);
        }
    }
    return out;
}

/** What the main build makes: each entry's file and its source (vite.main.config.ts). */
function buildEntries(): Map<string, string> {
    const lib = /lib: \{ entry: \{([^}]*)\}/.exec(readFileSync('vite.main.config.ts', 'utf8'))?.[1] ?? '';
    return new Map([...lib.matchAll(/'?([\w-]+)'?: '([^']+)'/g)].map((m) => [`${m[1]}.js`, m[2]!]));
}

/** The build's entries the host's identity covers: host.js, and by name whatever those say (the build's own rule). */
function covered(entries: ReadonlyMap<string, string>, read: (path: string) => string | null): { names: string[]; sources: Map<string, string> } {
    const names = new Set(['host.js']);
    let sources = new Map<string, string>();
    for (let before = 0; before !== names.size;) {
        before = names.size;
        sources = reached([...names].map((name) => entries.get(name)!), read);
        for (const name of entries.keys()) if ([...sources.values()].some((text) => saysFile(text, name))) names.add(name);
    }
    return { names: [...names].sort(), sources };
}

interface Start { readonly file: string; readonly line: string }
/** Every line that starts a file as a process or a thread: child_process.fork, a Worker, Electron's utilityProcess, cluster. */
function startsIn(sources: Sources): Start[] {
    const out: Start[] = [];
    for (const [file, text] of sources) {
        const calls: string[] = [];
        for (const m of text.matchAll(/import\s+(?:(\w+)|\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s*'(?:node:)?(child_process|worker_threads|cluster|electron)'/g)) {
            const whole = m[1] ?? m[2];
            if (whole) calls.push(m[4] === 'worker_threads' ? `new\\s+${whole}\\.Worker` : `${whole}\\.(?:fork|utilityProcess)`);
            for (const part of (m[3] ?? '').split(',')) {
                const [was = '', now = was] = part.trim().split(/\s+as\s+/);
                if (/^(?:fork|Worker|utilityProcess)$/.test(was)) calls.push(was === 'Worker' ? `new\\s+${now}` : now);
            }
        }
        if (calls.length === 0) continue;
        const start = new RegExp(`\\b(?:${calls.join('|')})(?:\\.fork)?\\s*\\(`);
        for (const line of text.split('\n')) if (start.test(line) && !/^\s*(?:\*|\/\/|\/\*)/.test(line)) out.push({ file, line: line.trim() });
    }
    return out;
}

/** Looked at: these start a file somebody hands them, and who hands it says its name. */
const HANDED: ReadonlyArray<{ readonly file: string; readonly line: RegExp; readonly from: string; readonly says: string }> = [
    { file: 'src/main/spawn-relay.ts', line: /^forkChild\(entry, /, from: 'src/main/genie-host.ts', says: 'spawn-host.js' },
    // Over a link, as in the host, it starts nothing; without one it is the same spawn-host.js.
    { file: 'src/main/spawn-host-client.ts', line: /^child = fork\(this\.#options\.entry, /, from: 'src/main/genie-host.ts', says: 'spawn-host.js' },
];

/** The starts the identity may not cover, each as `file: line`. */
function uncovered(sources: Sources, names: readonly string[]): string[] {
    return startsIn(sources).filter(({ file, line }) => {
        // The worker's program is text in the host's own file.
        if (/\{\s*eval: true\b/.test(line)) return false;
        if (names.some((name) => saysFile(line, name))) return false;
        return !HANDED.some((h) => h.file === file && h.line.test(line) && names.includes(h.says) && saysFile(sources.get(h.from) ?? '', h.says));
    }).map(({ file, line }) => `${file}: ${line}`);
}

const read = (path: string): string | null => (existsSync(path) && /\.\w+$/.test(path) ? readFileSync(path, 'utf8').replaceAll('\r\n', '\n') : null);
const { names, sources } = covered(buildEntries(), read);

describe('every file of Genie’s the host starts is in its identity', () => {
    it('the build finds the ones the host names, and never the window', () => {
        expect(sources.size, 'the host’s sources were read').toBeGreaterThan(500);
        expect(names).toEqual(['host.js', 'spawn-host.js', 'staging-acl-worker.js']);
    });

    it('there is no start it does not cover', () => {
        expect(startsIn(sources).length, 'CONTROL: the starts there are were found').toBeGreaterThanOrEqual(5);
        expect(uncovered(sources, names)).toEqual([]);
    });

    it.each([
        ['a new file, forked by a path that is put together', "import { fork } from 'node:child_process';\nfork(join(here, `${kind}-helper.js`));"],
        ['a worker on a file that is no entry of the build', "import { Worker } from 'node:worker_threads';\nconst w = new Worker(new URL('./extra-worker.js', import.meta.url));"],
        ['fork under another name', "import { fork as start } from 'node:child_process';\nstart(entry, []);"],
        ['Electron’s utility process', "import { utilityProcess } from 'electron';\nutilityProcess.fork(entry);"],
        ['the whole module imported', "import * as cp from 'node:child_process';\ncp.fork(entry);"],
    ])('it is red for %s', (_name, text) => {
        expect(uncovered(new Map([...sources, ['src/main/new-file.ts', text]]), names)).toEqual([expect.stringMatching(/^src\/main\/new-file\.ts: /)]);
    });

    it('it is red when spawn-host.js is not covered', () => {
        expect(uncovered(sources, names.filter((name) => name !== 'spawn-host.js'))).toEqual(expect.arrayContaining([expect.stringMatching(/^src\/main\/spawn-relay\.ts: /)]));
    });

    // The host's own program again, with something else to do: who does that is looked at too. Today: the updater's helper and
    // the process check, which run the install's program; and the plugins' and providers' programs, which are not Genie's files.
    // git-read-policy.ts starts nothing: it only names the program's path.
    it('nobody new starts the host’s own program', () => {
        const users = [...sources].filter(([, text]) => text.split('\n').some((line) => /process\.execPath/.test(line) && !/^\s*(?:\*|\/\/|\/\*)/.test(line))).map(([file]) => file).sort();
        expect(users).toEqual(['src/main/codex-review.ts', 'src/main/genie-host.ts', 'src/main/git-read-policy.ts', 'src/main/plugin-runner.ts', 'src/main/prism-supervisor.ts', 'src/main/review-session.ts', 'src/main/session-host.ts']);
    });
});
