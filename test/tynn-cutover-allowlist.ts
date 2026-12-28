import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OLD_WORDS, type Allow } from './helpers/tynn-cutover-guard.js';

/**
 * WHERE THE CUTOVER GUARD LETS A RETIRED WORD STAND (PM GC-5, Tynn #1101; coordinator rulings 2026-12-16). Only five
 * categories, each as exact tokens in named files, never a glob:
 *  (a) the work-in-progress keys and fields the pinned contracts name, read from them here, so a key the contract drops
 *      stops being allowed;
 *  (b) the Rules page's labels for them, in the Rules panel only;
 *  (c) the pull board's one WIP meter, in the board's panel and core only;
 *  (d) 'wish' as an issue source VALUE exchanged with Tynn (never shown: test/tynn-cutover-source-guard.test.tsx);
 *  (e) no word at all: letters inside a published key.
 * Anything else the guard finds is the old model, to be removed, not listed here.
 */
const read = (rel: string) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')) as Record<string, unknown>;
const UX = read('../contracts/workspace-ux.json') as { surfaces: { id: string }[] };
const SHAPES = read('../contracts/tynn-rest/2026-12-01/shapes.json') as { bodies: Record<string, { shape?: Record<string, unknown> }> };

const old = (s: string) => (s.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) ?? []).some((w) => OLD_WORDS.includes(w.toLowerCase()));
function strings(o: unknown): string[] {
    if (typeof o === 'string') return [o];
    if (Array.isArray(o)) return o.flatMap(strings);
    if (o && typeof o === 'object') return Object.entries(o).flatMap(([k, v]) => [k, ...strings(v)]);
    return [];
}
/** The short tokens (an id, a key, a value: no spaces) of one workspace-ux surface that carry a retired word. */
function surfaceTokens(id: string): string[] {
    const surface = UX.surfaces.find((s) => s.id === id);
    return [...new Set(strings(surface).filter((s) => !/\s/.test(s) && s.length <= 40 && old(s)))].sort();
}
/** The field names of one REST shape that carry a retired word (`catalogue.wip_states[]` → wip_states). */
function shapeTokens(body: string): string[] {
    const shape = SHAPES.bodies[body]?.shape ?? {};
    return [...new Set(Object.keys(shape).flatMap((k) => k.split(/[.[\]]+/)).filter((seg) => seg !== '' && old(seg)))].sort();
}

const BOARD = ['src/core/tynn-board.ts', 'src/renderer/components/TynnBoardPanel.tsx'];
const RULES = ['src/core/tynn-rules.ts', 'src/renderer/components/TynnRulesPanel.tsx'];

export const CUTOVER_ALLOW: readonly Allow[] = [
    {
        files: BOARD,
        reason: '(a) the pull board answer\'s `wip` field and its wip-counter / wip-at-limit states, as workspace-ux 0.15.0 names them',
        tokens: surfaceTokens('board'),
    },
    {
        files: RULES,
        reason: '(a) the rules surface\'s repository `wip` field and rules.v1\'s catalogue.wip_states, as the pinned contracts name them',
        tokens: [...new Set([...surfaceTokens('rules'), ...shapeTokens('rules.v1')])].sort(),
    },
    {
        files: ['src/renderer/components/TynnRulesPanel.tsx'],
        reason: '(b) the Rules card\'s work-in-progress chip, in tynn.ai\'s own words (Rules.jsx: WIP n / m, WIP n / no limit) (rows take Tynn\'s catalogue labels)',
        tokens: ['WIP ${r.wip.count} / ${limit}'],
    },
    {
        files: BOARD,
        reason: '(c) the pull board\'s one WIP meter (spec §4.1: WIP counters on the board), its look, label, title and level',
        tokens: ['WIP_LOOK', 'WipMeter', 'data-tynn-wip-meter', 'WIP ${view.wip.count}/${view.wip.limit}', 'Counts toward WIP', 'wipOf', 'wipLevel'],
    },
    {
        files: ['src/core/tynn-issues.ts'],
        reason: '(d) an issue source value Tynn sends and filters by (workspace-ux issues.source); never shown to a person',
        tokens: surfaceTokens('issues'),
    },
    {
        files: ['src/core/php-composer.ts'],
        reason: '(e) letters inside the release key Composer publishes (base64); the key stands as it was published',
        tokens: ['sHEq5ynIXd5lhv6tC5PBdHlWipDK'],
    },
];
