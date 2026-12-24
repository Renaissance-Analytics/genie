import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { judgeProviderHealth, type ProgramFile, type ProviderHealth } from '../src/core/provider-health.js';
import { withProviderHealth, type ToolStatus } from '../src/core/toolchain.js';
import { diagnoseAgent } from '../src/core/workspace-model.js';
import { ProviderHealthBook } from '../src/main/provider-health.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { toolchainProblems } from '../src/renderer/toolchain-view.js';
import { markupText } from './helpers/markup-text.js';

/**
 * NOT INSTALLED, OR INSTALLED AND NOT RUNNING (a customer's Claude Code "keeps showing as not installed"; the pictures of
 * 2026-12-23: the list at the top said Install and the card Repair). The health check knows which: its fault is the one
 * source, and the list, the card, the tool's panel and the Agent view all say the same. All mixes of the two CLIs.
 * One that is there and DID NOT ANSWER IN TIME is a third thing (Tynn #1229): nothing says it does not run, so it is asked again.
 */

type Tc = NonNullable<FeatureData['toolchain']>;
type Is = 'missing' | 'not running' | 'silent';
const NAME = { claude: 'Claude Code', codex: 'Codex' } as const;
const TOOL = { claude: 'claude-code', codex: 'codex' } as const;
type Cli = keyof typeof NAME;

const health = (provider: Cli, is: Is): ProviderHealth => {
    const program: ProgramFile | null = is === 'missing' ? null : { path: `/opt/bin/${provider}`, exists: true, head: null };
    return judgeProviderHealth({ provider, arch: 'x64', program, version: is === 'missing' ? null : is === 'silent' ? { exitCode: null, output: '', error: 'ETIMEDOUT' } : { exitCode: 1, output: '' }, status: null, checkedAt: 1 });
};
/** What the plain version call left: nothing answered, whichever it is. */
const plain = (provider: Cli): ToolStatus => ({ tool: TOOL[provider], installed: null, latest: null, tone: 'not-installed', source: null });
const page = (claude: Is, codex: Is, extra: Partial<Tc> = {}): Tc => ({ tools: withProviderHealth([plain('claude'), plain('codex')], [health('claude', claude), health('codex', codex)]), checkedAt: Date.now(), ...extra });
const draw = (tc: Tc, selected?: string) => renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: tc }} onAction={() => {}} onNavigate={() => {}} {...(selected ? { selected } : {})} />);
const text = (html: string) => markupText(html, ' ').replace(/\s+/g, ' ');
const card = (html: string, provider: Cli) => {
    const at = html.indexOf(`data-tool-card="${TOOL[provider]}"`);
    expect(at, `the card of ${provider}`).toBeGreaterThan(-1);
    return text(html.slice(html.indexOf('>', at) + 1, html.indexOf('</li>', at)));
};

const MIXES: readonly { readonly claude: Is; readonly codex: Is }[] = [
    { claude: 'missing', codex: 'missing' }, { claude: 'missing', codex: 'not running' },
    { claude: 'not running', codex: 'missing' }, { claude: 'not running', codex: 'not running' },
    { claude: 'silent', codex: 'missing' }, { claude: 'missing', codex: 'silent' }, { claude: 'silent', codex: 'silent' },
    { claude: 'silent', codex: 'not running' }, { claude: 'not running', codex: 'silent' },
];

describe('the list at the top and the card say the same', () => {
    it.each(MIXES)('Claude Code $claude, Codex $codex', (mix) => {
        const tc = page(mix.claude, mix.codex), html = draw(tc), problems = toolchainProblems(tc);
        for (const provider of ['claude', 'codex'] as const) {
            const problem = problems.find((p) => p.key === TOOL[provider])!, said = card(html, provider);
            if (mix[provider] === 'missing') {
                expect([problem.title, problem.label]).toEqual([`${NAME[provider]} isn't installed`, 'Install']);
                expect(said).toMatch(/ Not installed .* Install( |$)/);
                expect(said).not.toMatch(/Repair|does not run/);
            } else if (mix[provider] === 'silent') {
                expect([problem.title, problem.label]).toEqual([`${NAME[provider]} did not answer`, 'Check again']);
                expect(said).toMatch(/ Version not known .* Check again( |$)/);
                expect(said).not.toMatch(/Not installed|does not run|Repair|Install( |$)/);
            } else {
                expect([problem.title, problem.label]).toEqual([`${NAME[provider]} can't run`, 'Repair']);
                expect(said).toMatch(/ Installed, does not run .* Repair( |$)/);
                expect(said).not.toMatch(/Not installed|Install( |$)/);
            }
        }
    });

    it('the button of the card does what the button of the list does', () => {
        const tc = page('missing', 'not running', { installs: { 'claude-code': { label: 'the vendor’s installer', elevated: false } } });
        expect(toolchainProblems(tc).map((p) => p.action)).toEqual([{ kind: 'toolchain.install', tool: 'claude-code', consent: true }, { kind: 'toolchain.repairCli', tool: 'codex' }]);
        const html = draw(tc), at = (key: string) => html.slice(html.indexOf(`data-tool-card="${key}"`), html.indexOf('</li>', html.indexOf(`data-tool-card="${key}"`)));
        expect(at('claude-code')).toContain('data-action="toolchain-install"');
        expect(at('codex')).toContain('data-action="toolchain-repair-cli"');
    });

    it('the tool’s panel says which too', () => {
        const origin = (html: string) => text(/data-panel-origin="none"[^>]*>([^]*?)<\/div>/.exec(html)?.[1] ?? '').trim();
        expect(origin(draw(page('missing', 'missing'), 'claude-code'))).toBe('Not installed');
        expect(origin(draw(page('not running', 'missing'), 'claude-code'))).toBe('Installed, does not run');
        expect(origin(draw(page('silent', 'missing'), 'claude-code'))).toBe('Version not known');
    });

    it('found nowhere, it says what to do, with no file to edit', () => {
        const why = toolchainProblems(page('missing', 'missing'))[0]!.why!;
        expect(why).toBe('Genie found no `claude` program on this machine. Install adds a copy for Genie; one you already have stays as it is.');
        expect(card(draw(page('missing', 'missing')), 'claude')).toContain(why);
        expect(why).not.toMatch(/PATH|profile|\.bashrc|file/i);
    });
});

describe('the Agent view says the same', () => {
    const asked = { threadId: 't', lastUsedAt: 'x', session: null, signedIn: true, provider: 'claude' };

    it('not installed: install it; installed and not running: its own words, and repair', () => {
        expect(diagnoseAgent({ ...asked, providerInstalled: false })).toMatchObject({ cause: 'claude is not installed', repair: { action: 'install-provider' } });
        const words = health('claude', 'not running').words!;
        expect(diagnoseAgent({ ...asked, providerInstalled: false, providerProblem: words })).toMatchObject({ state: 'broken', cause: words, repair: { action: 'repair-provider' } });
    });

    it('the health book tells them apart', async () => {
        const book = new ProviderHealthBook(async (provider) => health(provider as Cli, provider === 'claude' ? 'not running' : 'missing'));
        expect(book.problem('claude')).toBeNull();
        await book.refreshAll(['claude', 'codex']);
        expect(book.problem('claude')).toMatch(/installed but does not run/);
        expect(book.problem('codex')).toBeNull();
        expect([book.installed('claude'), book.installed('codex')]).toEqual([false, false]);
    });

    it('one that did not answer in time is installed, and is no reason to refuse an agent', async () => {
        const book = new ProviderHealthBook(async (provider) => health(provider as Cli, 'silent'));
        await book.refreshAll(['claude']);
        expect([book.installed('claude'), book.problem('claude')]).toEqual([true, null]);
    });

    it('genie-host hands the book’s answer to the agents’ operations', () => {
        const file = (path: string) => readFileSync(new URL(`../src/main/${path}`, import.meta.url), 'utf8');
        expect(file('genie-host.ts')).toMatch(/providerProblem: \(provider\) => providerHealth\.problem\(provider\)/);
        expect(file('host-alone-api.ts')).toMatch(/providerProblem: ports\.providerProblem/);
        expect(file('agent-ops-api.ts')).toMatch(/providerProblem: wiring\.providerProblem/);
        expect(file('agent-ops-host.ts')).toMatch(/providerProblem: ports\.providerProblem\?\.\(record\.provider\)/);
    });
});

describe('the count of updates', () => {
    const one = (extra: Partial<Tc> = {}): Tc => ({
        tools: [{ tool: 'git', installed: '2.52.0', latest: '2.53.0', tone: 'update-available', source: 'winget' }], checkedAt: Date.now(),
        php: { managed: [{ version: '8.4.24', dir: '/t/8.4.24', usedBy: [], advisory: 'PHP 8.4.24 is missing a fix; update to 8.4.27' }], system: null, available: [] }, ...extra,
    });
    const tally = (tc: Tc) => text(/data-tally="updates"[^>]*>([^]*?)<\/span><\/span>/.exec(draw(tc))?.[1] ?? '').trim();

    it('one is "1 update", with a security fix beside it too', () => {
        expect(tally(one())).toBe('1 update · 1 security');
        expect(tally({ tools: one().tools, checkedAt: Date.now() })).toBe('1 update');
    });
});
