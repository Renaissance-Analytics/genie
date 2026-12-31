/**
 * WHICH APP CHECKS NO ROW RUNS (Tynn #1530). A check of the real app that is in no list of scripts/ci/linux.sh or windows.ps1 runs once, by
 * hand, and a later change breaks it unseen: twenty of them had gathered by 2.0.0-beta.70. test/app-check-rows-1530.test.ts reads this.
 *
 *   node scripts/app-check-rows.mjs      prints what each system runs of them
 *
 * A row runs a script when its body names it, or a script it runs does; a name in a comment is no run.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = /[A-Za-z0-9_.-]+[.](?:mjs|cjs|js|ts|sh|ps1)(?![A-Za-z0-9])/g;

/** What is named like a check of the app: `<name>-cdp.mjs`, `-proof.mjs`, `-row.mjs`. */
export const isAppCheck = (path) => /-(?:cdp|proof|row)[.]mjs$/.test(path) && !path.startsWith('scripts/ci/');

/** A script without its comments. */
export function withoutComments(path, text) {
    const code = text.replace(/\r\n/g, '\n');
    if (/[.](?:mjs|cjs|js|ts)$/.test(path)) return code.replace(/^\s*\/[*][^]*?[*]\/\s*$/gm, '').split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
    return code.replace(/<#[^]*?#>/g, '').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
}

/** Every script a text runs, and those they run in turn. `scripts`: path to code without comments. */
export function reached(text, scripts) {
    const at = new Map();
    for (const path of scripts.keys()) { const name = path.split('/').at(-1); at.set(name, [...(at.get(name) ?? []), path]); }
    const seen = new Set(), queue = [text];
    while (queue.length > 0) {
        for (const [name] of queue.pop().matchAll(SCRIPT)) for (const path of at.get(name) ?? []) if (!seen.has(path)) { seen.add(path); queue.push(scripts.get(path)); }
    }
    return seen;
}

/** Every script of the tree but the two lists of rows themselves. */
export function allScripts(root = ROOT) {
    const out = new Map();
    for (const entry of readdirSync(join(root, 'scripts'), { recursive: true, withFileTypes: true })) {
        const path = join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll('\\', '/');
        if (entry.isFile() && new RegExp(`^${SCRIPT.source}$`).test(entry.name) && !/^scripts[/]ci[/](?:linux[.]sh|windows[.]ps1)$/.test(path) && path !== 'scripts/app-check-rows.mjs') out.set(path, withoutComments(path, readFileSync(join(root, path), 'utf8')));
    }
    return out;
}

/** What a whole run of a system can run: its script without the rows that are asked for by name only. */
export function wholeRun(system, root = ROOT) {
    const linux = system === 'linux', file = linux ? 'linux.sh' : 'windows.ps1', text = withoutComments(file, readFileSync(join(root, 'scripts', 'ci', file), 'utf8'));
    const rows = new Set(linux ? /^ROWS=[(]([^]*?)^[)]/m.exec(text)[1].split(/\s+/).filter(Boolean) : [.../^[$]Rows = @[(]([^]*?)^[)]/m.exec(text)[1].matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]));
    const row = linux ? /^row_([a-z0-9-]+)[(][)]/ : /^function Row-([a-z0-9-]+)/;
    return text.split(linux ? /^(?=[A-Za-z_][A-Za-z0-9_-]*[(][)])/m : /^(?=function )/m).filter((part) => { const name = row.exec(part)?.[1]; return name === undefined || rows.has(name); }).join('\n');
}

/** Per app check, whether a row of each system runs it. */
export function appChecks(root = ROOT) {
    const scripts = allScripts(root), by = (system) => reached(wholeRun(system, root), scripts), linux = by('linux'), windows = by('windows');
    return [...scripts.keys()].filter(isAppCheck).sort().map((path) => ({ path, linux: linux.has(path), windows: windows.has(path) }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) for (const c of appChecks()) console.log(`${c.linux ? 'L' : '-'}${c.windows ? 'W' : '-'} ${c.path}`);
