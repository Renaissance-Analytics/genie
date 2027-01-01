import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseIssueQueue } from '../src/core/tynn-issues.js';
import { TynnIssuesPanel } from '../src/renderer/components/TynnIssuesPanel.js';
import { codeOf, hitsIn, OLD_WORDS, pathRules, type Allow, type RemovedPath } from './helpers/tynn-cutover-guard.js';
import { CUTOVER_ALLOW } from './tynn-cutover-allowlist.js';
import { markupText } from './helpers/markup-text.js';

/**
 * GENIE SPEAKS ONLY THE CUTOVER MODEL (PM GC-5, Tynn #1101; spec #909 part 8 §6.3; coordinator ruling 2026-12-16).
 *
 * A guard over src/: no Tynn path the pinned REST contract lists as removed, and none of the retired surface's words
 * (VIP, WIP, wish) in code, strings or anything a person or an agent reads, unless an allowlist entry
 * (test/tynn-cutover-allowlist.ts) names the exact token, the files and the reason. Comments do not count. It is proven
 * both ways: the old surface planted anywhere fails, even inside a file with allowed tokens; every allowed token passes
 * in its own files only; an entry whose token no longer occurs fails, so the list cannot go stale.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHAPES = JSON.parse(readFileSync(join(ROOT, 'contracts/tynn-rest/2026-12-01/shapes.json'), 'utf8')) as Record<string, unknown>;
function removedOf(o: unknown): RemovedPath[] | null {
    if (Array.isArray(o)) { for (const v of o) { const r = removedOf(v); if (r) return r; } return null; }
    if (o && typeof o === 'object') {
        for (const [k, v] of Object.entries(o)) {
            if (k === 'removed' && Array.isArray(v) && v.every((x) => x && typeof x === 'object' && 'old' in x)) return v as RemovedPath[];
            const r = removedOf(v);
            if (r) return r;
        }
    }
    return null;
}
const REMOVED = removedOf(SHAPES) ?? [];
const PATHS = pathRules(REMOVED);

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return sourceFiles(p);
        return /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') ? [relative(ROOT, p).split('\\').join('/')] : [];
    });
}
/** src/ once, for every test here: its files, and each one's code. Making the code of all of them is what takes the time. */
let files: readonly string[] | null = null;
const srcFiles = (): readonly string[] => (files ??= sourceFiles(join(ROOT, 'src')));
const codes = new Map<string, string>();
const srcCode = (file: string): string => {
    let code = codes.get(file);
    if (code === undefined) codes.set(file, code = codeOf(file, readFileSync(join(ROOT, file), 'utf8')));
    return code;
};
/** Whichever test is the first to need all of src/ waits for it: room for a machine that is busy with the other test files. */
const ALL_OF_SRC_MS = 30_000;
/**
 * WHERE GENIE BUILDS A REQUEST TO TYNN, so where the removed paths are checked (coordinator ruling 2026-12-16): the Tynn
 * modules of src/core and src/main, and the other files that join Tynn's API base. A file that builds a Tynn API path
 * and is not here fails the "every Tynn caller is in scope" test below, so a new caller cannot slip past.
 */
const TYNN_MODULE = /^src\/(core|main)\/tynn(-[a-z0-9-]+)?\.ts$/;
const TYNN_CALLERS: readonly string[] = [
    'src/core/release-tag.ts',
    'src/main/agent-archive.ts',
    'src/main/agent-sync-queue.ts',
    'src/main/agi-remote-host.ts',
    'src/main/proof-of-done.ts',
    'src/main/tynn-release-list.ts',
];
const inPathScope = (file: string) => TYNN_MODULE.test(file) || TYNN_CALLERS.includes(file);
/** A file that builds a Tynn API path: Tynn's two API roots, or its dated header. */
const BUILDS_TYNN_PATHS = /\/api\/v1\/projects?\/|Tynn-Version/;
const hits = (file: string, text: string, allow: readonly Allow[] = CUTOVER_ALLOW) => hitsIn(file, codeOf(file, text), allow, PATHS, inPathScope(file));

describe('the removed paths come from the pinned contract', () => {
    it('reads the contract\'s removed list and refuses each family of it', () => {
        expect(REMOVED.length).toBeGreaterThan(30);
        const ids = PATHS.map((p) => p.id);
        for (const id of ['/stories', '/versions', '/vip', '/wip', 'release-decision']) expect(ids, id).toContain(id);
        expect(ids.find((id) => id.startsWith('/tasks/'))).toMatch(/ready/);
        expect(ids.find((id) => id.startsWith('/issues/'))).toMatch(/convert/);
        // A resource that stays is not refused as a whole: the new paths under it are the contract's own.
        expect(ids).not.toContain('/tasks');
        expect(ids).not.toContain('/issues');
    });
});

describe('the old surface fails wherever it is planted', () => {
    const PLANTED: ReadonlyArray<[string, string]> = [
        ['a WIP page in the sections', "export const S = [{ id: 'wip', label: 'WIP', icon: 'flame' }];"],
        ['a WIP panel component', 'export function TynnWipPanel() { return null; }'],
        ['a VIP constant', "export const VIP_LANE = 'lane';"],
        ['a VIP nav label in JSX', 'export const N = () => <nav aria-label="VIP">Hotfix</nav>;'],
        ['a Wishlist chip', 'export const C = () => <span>Wishlist</span>;'],
        ['a story verb path', 'export const p = (id: string) => `/stories/${id}/start`;'],
        ['a version release decision', 'export const p = (v: string) => `/versions/${v}/release-decision`;'],
        ['the old VIP read', "export const p = '/vip';"],
        ['a task\'s old ready', 'export const p = (t: string) => `/tasks/${t}/ready`;'],
        ['an issue\'s old convert', 'export const p = (i: string) => `/issues/${i}/convert`;'],
    ];
    for (const [what, code] of PLANTED) {
        it(`${what}: refused`, () => {
            // JSX lives in .tsx files; a path is the Tynn callers' business only, a word is refused in the renderer too.
            const isPath = /[`'"]\/(stories|versions|vip|tasks|issues)/.test(code);
            const files = code.includes('<') ? ['src/renderer/components/TynnTab.tsx', 'src/renderer/components/TynnIssuesPanel.tsx']
                : isPath ? ['src/core/tynn-pages.ts', 'src/main/tynn-page-client.ts']
                : ['src/core/tynn-pages.ts', 'src/main/tynn-page-client.ts', 'src/renderer/components/TynnTab.tsx'];
            for (const f of files) expect(hits(f, code).length, `${f}: ${code}`).toBeGreaterThan(0);
        });
    }

    it('a "WIP" nav label is refused even in the files with allowed WIP tokens (the Rules page, the board)', () => {
        const nav = "export const S = [{ id: 'home', label: 'WIP' }];";
        expect(hits('src/renderer/components/TynnRulesPanel.tsx', nav)).not.toEqual([]);
        expect(hits('src/renderer/components/TynnBoardPanel.tsx', nav)).not.toEqual([]);
        expect(hits('src/renderer/components/TynnRulesPanel.tsx', 'export function TynnWipPanel() { return null; }')).not.toEqual([]);
    });

    it('the path rules are Tynn\'s API only: another service\'s /versions/ is not checked, a Tynn caller\'s is', () => {
        const pkg = 'export const p = (id: string, v: string) => `/api/v1/marketplace/packages/${id}/versions/${v}`;';
        expect(hits('src/main/marketplace-host.ts', pkg)).toEqual([]);
        expect(hits('src/main/tynn-releases-client.ts', pkg).length).toBeGreaterThan(0);
        expect(hits('src/main/proof-of-done.ts', 'export const p = (v: string) => `/versions/${v}/release-decision`;').length).toBeGreaterThan(0);
    });

    it('the new paths and the words around them pass', () => {
        expect(hits('src/core/tynn-pages.ts', 'export const p = (id: string) => [`/slices/${id}/run`, `/releases/${id}/decision`, `/tasks/${id}/submit`, `/issues/${id}/triage`, "wipe", "Vipassana"];')).toEqual([]);
    });

    it('comments are not code: a note about the old model is not the old model', () => {
        expect(hits('src/core/tynn-pages.ts', '// the old WIP and VIP pages are gone\n/* `/stories/${id}/start` */\nexport const x = 1;')).toEqual([]);
    });
});

describe('the allowlist', () => {
    it('every entry names files that exist, says why, and every token is used in one of its files today', () => {
        for (const a of CUTOVER_ALLOW) {
            expect(a.reason.trim().length, JSON.stringify(a.tokens)).toBeGreaterThan(20);
            expect(a.tokens.length).toBeGreaterThan(0);
            for (const f of a.files) {
                expect(f, 'a file, not a glob').not.toMatch(/[*?[\]{}]/);
                expect(existsSync(join(ROOT, f)), f).toBe(true);
            }
            for (const t of a.tokens) {
                const used = a.files.some((f) => srcCode(f).includes(t));
                expect(used, `"${t}" no longer occurs in ${a.files.join(', ')}: drop it`).toBe(true);
            }
        }
    });

    it('each allowed token passes in its own files and fails anywhere else', () => {
        const elsewhere = 'src/main/tynn-page-host-stray.ts';
        for (const a of CUTOVER_ALLOW) {
            for (const t of a.tokens) {
                const code = `export const x = ${JSON.stringify(t)};`;
                const words = (t.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) ?? []).map((w) => w.toLowerCase());
                const old = words.some((w) => OLD_WORDS.includes(w)) || PATHS.some((p) => p.pattern.test(t));
                if (!old) continue;
                expect(hits(a.files[0]!, code), `${t} in ${a.files[0]}`).toEqual([]);
                expect(hits(elsewhere, code).length, `${t} outside its files`).toBeGreaterThan(0);
            }
        }
    });
});

describe('the tree', () => {
    it('every file that builds a Tynn API path is in the path scope (and every named caller still does)', () => {
        const callers = srcFiles().filter((f) => BUILDS_TYNN_PATHS.test(srcCode(f)));
        expect(callers.filter((f) => !inPathScope(f))).toEqual([]);
        for (const f of TYNN_CALLERS) expect(callers, `${f} no longer builds a Tynn path: drop it`).toContain(f);
    }, ALL_OF_SRC_MS);

    it('src/ carries no removed Tynn path and no retired word outside the allowlist', () => {
        const found = srcFiles().flatMap((f) => hitsIn(f, srcCode(f), CUTOVER_ALLOW, PATHS, inPathScope(f)));
        expect(found.map((h) => `${h.file}: ${h.what} … ${h.near}`)).toEqual([]);
    }, ALL_OF_SRC_MS);
});

describe('"wish" is a value exchanged with Tynn, never shown (coordinator 2026-12-16)', () => {
    // tynn.ai's Issues page (release/pm-cutover Issues.jsx) shows "Any source" and "From people" only: no label for
    // 'wish', and no source on a card. Genie shows nothing for it either, not even to a screen reader.
    const queue = parseIssueQueue({
        project_id: 'p1', cursor: 'c1',
        issues: [{
            id: 'w1', issue_number: 9, title: 'Dark mode', description: 'Please', status: 'open', type: 'enhancement', priority: 'normal',
            source: 'wish', context_url: null, from: null, release_number: null, feature_ids: [], solutions: [],
            actions: ['propose', 'discard', 'resolve'], links: [], slices: [], spike_group: null, github: null, created_at: '2026-12-15T10:00:00+00:00',
        }],
        filters: { status: 'open', source: 'wish', q: '' },
        statuses: ['open', 'proposed', 'spiked', 'correction', 'discarded', 'resolved'],
        features: [], triage_releases: [], can_triage: true,
    });

    it('a wish-sourced issue, with the source filter on it, shows no "wish" in text, label, title or alt', () => {
        expect(queue).not.toBeNull();
        const html = renderToStaticMarkup(<TynnIssuesPanel state={{ state: 'ready', view: queue! }} onFilters={() => {}} onAction={() => {}} />);
        expect(html).toContain('Dark mode');
        const text = markupText(html, ' ');
        expect(text).not.toMatch(/wish/i);
        const shown = [...html.matchAll(/\s(aria-label|title|alt|placeholder|aria-description)="([^"]*)"/g)].map((m) => m[2]);
        expect(shown.filter((v) => /wish/i.test(v!))).toEqual([]);
    });
});
