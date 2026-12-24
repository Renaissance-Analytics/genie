import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ToolStatus } from '../src/core/toolchain.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { toolchainCards, type LangKey } from '../src/renderer/toolchain-view.js';
import { markupText } from './helpers/markup-text.js';

/**
 * Tynn #1239: GENIE NEVER OFFERS A VERSION OLDER THAN THE ONE IN USE. A machine with .NET 10.0.405 of its own had one blue
 * button on its card: "Install Genie's 10.0.402". The rule is the same for every language, in one place
 * (core/toolchain-update.ts): beside the system's copy, the card offers a version only when it is newer ON THAT LINE. Genie's own
 * copy is still in the card's details for whoever wants it, and never below the version in use there either.
 */
type Tc = NonNullable<FeatureData['toolchain']>;
const DEFAULTS = { php: null, node: null, go: null, python: null, dotnet: null, rust: null, ruby: null, java: null };
const row = (tool: string, installed: string | null, extra: Partial<ToolStatus> = {}): ToolStatus => ({ tool, installed, latest: null, tone: installed === null ? 'not-installed' : 'unknown', source: null, ...extra });

interface Case { readonly lang: LangKey; readonly tool: string | null; readonly newer: string; readonly genie: string; readonly older: string; readonly otherLine: string | null }
/** `newer` and `older`: the system's copy, above and below Genie's `genie` on the same line. Go and Rust have one line. */
const CASES: readonly Case[] = [
    { lang: 'dotnet', tool: null, newer: '10.0.405', genie: '10.0.402', older: '10.0.300', otherLine: '9.0.319' },
    { lang: 'php', tool: 'php', newer: '8.5.14', genie: '8.5.12', older: '8.5.9', otherLine: '8.4.27' },
    { lang: 'node', tool: 'node', newer: '24.23.0', genie: '24.22.1', older: '24.10.0', otherLine: '22.24.0' },
    { lang: 'python', tool: 'python', newer: '3.15.2', genie: '3.15.1', older: '3.15.0', otherLine: '3.14.9' },
    { lang: 'ruby', tool: null, newer: '4.0.10', genie: '4.0.9', older: '4.0.8', otherLine: '3.4.12' },
    { lang: 'java', tool: null, newer: '25.0.6', genie: '25.0.5+8', older: '25.0.4', otherLine: '21.0.9+10' },
    { lang: 'go', tool: 'go', newer: '1.27.4', genie: '1.27.3', older: '1.26.1', otherLine: null },
    { lang: 'rust', tool: 'rustc', newer: '1.99.2', genie: '1.99.1', older: '1.98.0', otherLine: null },
];
/** Go and Rust are drawn from their own row, whose update is Genie's or rustup's. */
const FROM_VIEW = CASES.filter((c) => c.lang !== 'go' && c.lang !== 'rust');

const machine = (c: Case, system: string | null, extra: Partial<ToolStatus> = {}): Tc => ({
    tools: c.tool ? [row(c.tool, system, extra)] : [],
    checkedAt: 1,
    defaults: DEFAULTS,
    [c.lang]: {
        managed: [], system: system === null ? null : { version: system },
        available: [c.genie, ...(c.otherLine ? [c.otherLine] : [])].map((version) => ({ version, installed: false, ...(c.lang === 'java' ? { line: Number(version.split('.')[0]) } : {}) })),
    },
} as unknown as Tc);
const cardOf = (tc: Tc, lang: LangKey) => toolchainCards(tc).flatMap((g) => g.cards).find((x) => x.key === lang)!;
const render = (toolchain: Tc, selected?: string) => renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={() => {}} onNavigate={() => {}} {...(selected ? { selected } : {})} />);
const cardHtml = (html: string, key: string) => { const at = html.indexOf(`data-tool-card="${key}"`); return html.slice(at, html.indexOf('</li>', at)); };
const panelHtml = (html: string) => { const at = html.indexOf('data-toolchain-panel='); return at < 0 ? '' : html.slice(at); };
const INSTALLS = /data-card-primary="(?:install|patch)"|data-action="toolchain-update"/;
const withoutBuild = (version: string) => version.split('+')[0]!;

describe('#1239: the system’s version is the same as or newer than Genie’s on that line', () => {
    it.each(CASES)('$lang: $newer in use beside Genie’s $genie: no install button, and it says it is up to date', (c) => {
        const tc = machine(c, c.newer, { latest: c.newer, tone: 'up-to-date' });
        expect(cardOf(tc, c.lang).primary).toBeUndefined();
        expect(cardOf(tc, c.lang).state).toBe('ok');
        const html = cardHtml(render(tc), c.lang);
        expect(html).not.toMatch(INSTALLS);
        expect(html).not.toContain('Install Genie');
        expect(markupText(html, ' ')).toMatch(/Up to date/);
    });

    it.each(FROM_VIEW)('$lang: the very same version ($genie) is up to date too', (c) => {
        expect(cardOf(machine(c, withoutBuild(c.genie)), c.lang)).toMatchObject({ state: 'ok' });
        expect(cardOf(machine(c, withoutBuild(c.genie)), c.lang).primary).toBeUndefined();
    });

    it.each(CASES)('$lang: nothing below the version in use is in the details; the same version, as Genie’s own copy, is', (c) => {
        const html = panelHtml(render(machine(c, c.newer), c.lang));
        expect(html).toContain(`data-${c.lang}-versions=`);
        expect(html).not.toContain(`data-${c.lang}-install="${c.genie}"`);
        if (c.otherLine) expect(html).toContain(`data-${c.lang}-install="${c.otherLine}"`);
        else expect(html).not.toContain('data-install-another');
        expect(panelHtml(render(machine(c, withoutBuild(c.genie)), c.lang))).toContain(`data-${c.lang}-install="${c.genie}"`);
    });

    it('another line is never the card’s button: the system’s Python 3.13.15, Genie has 3.15.1', () => {
        const tc = machine(CASES.find((c) => c.lang === 'python')!, '3.13.15');
        expect(cardOf(tc, 'python').primary).toBeUndefined();
        expect(panelHtml(render(tc, 'python'))).toContain('data-python-install="3.15.1"');
    });
});

describe('#1239: CONTROL: where Genie’s is newer, or nothing is there, it is offered', () => {
    it.each(FROM_VIEW)('$lang: $older in use: the card installs Genie’s $genie, named', (c) => {
        const tc = machine(c, c.older);
        expect(cardOf(tc, c.lang)).toMatchObject({ state: 'update', primary: { kind: 'install', version: c.genie } });
        const words = markupText(cardHtml(render(tc), c.lang), ' ');
        expect(words).toContain(`Install Genie's ${c.genie}`);
        expect(words).not.toMatch(/Up to date/);
    });

    it.each(FROM_VIEW)('$lang: none on this machine: its first install', (c) => {
        expect(cardOf(machine(c, null), c.lang)).toMatchObject({ state: 'missing', primary: { kind: 'install', version: c.genie } });
    });

    it('PHP below its security floor keeps the fix on its line as the button', () => {
        const c = CASES.find((x) => x.lang === 'php')!;
        const tc = machine(c, c.older);
        const view = { ...tc.php!, system: { version: c.older, advisory: 'PHP 8.5.9 is vulnerable; update to 8.5.12' } };
        expect(cardOf({ ...tc, php: view }, 'php')).toMatchObject({ state: 'problem', primary: { kind: 'install', version: c.genie } });
    });
});
