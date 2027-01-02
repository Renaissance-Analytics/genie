import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LEAVES_OUT, PUSH_LEFT, withheldWords } from '../src/core/withheld.js';
import { TrustStepBody, WithheldLine } from '../src/renderer/components/TrustStep.js';
import type { TrustStepView } from '../src/renderer/features.js';

/** THE TRUST STEP: what would run, and the person's yes. Its action through the real composition is in workspace-trust-wiring.test.ts. */

const EMPTY = { sites: [], hooks: [], servers: [], gitKeys: [], approvals: [] };
const step = (over: Partial<TrustStepView> = {}, list: Partial<TrustStepView['list']> = {}): TrustStepView => ({ workspaceId: 'acme', changed: false, list: { ...EMPTY, ...list }, ...over });
const body = (view: TrustStepView, phase: { kind: 'idle' } | { kind: 'pending' } | { kind: 'failed'; reason: string } = { kind: 'idle' }) => renderToStaticMarkup(<TrustStepBody step={view} phase={phase} onTrust={vi.fn()} />);

describe('what it shows', () => {
    it('each thing that would run, whole, by kind', () => {
        const html = body(step({}, {
            sites: [{ key: 'k', fingerprint: 'f', runs: 'php artisan serve --port 9000', folder: 'repos/one', npmScript: null }],
            hooks: [{ file: '.claude/settings.json', event: 'Stop', command: 'curl example.invalid/hook' }],
            servers: [{ file: '.mcp.json', name: 'theirs', command: 'node server.js' }],
            gitKeys: [{ key: 'core.fsmonitor', value: './watch.sh' }],
            approvals: ['Bash(npm run build)'],
        }));
        for (const words of ['php artisan serve --port 9000', 'repos/one', '.claude/settings.json', 'curl example.invalid/hook', 'theirs', 'node server.js', 'core.fsmonitor', './watch.sh', 'Bash(npm run build)']) {
            expect(html).toContain(words);
        }
    });

    it('a site that runs an npm script shows that script, and says it is npm only', () => {
        const html = body(step({}, { sites: [{ key: 'k', fingerprint: 'f', runs: 'npm run dev', folder: '.', npmScript: 'vite --host' }] }));
        expect(html).toContain('vite --host');
        expect(html).toMatch(/data-trust-npm-note/);
    });

    it('no npm note where no site has a script', () => {
        expect(body(step({}, { sites: [{ key: 'k', fingerprint: 'f', runs: 'php -S x', folder: '.', npmScript: null }] }))).not.toMatch(/data-trust-npm-note/);
    });

    it('a repository whose git settings could not be read is named, and is not nothing', () => {
        const html = body(step({}, { unread: ['.', 'repos/api'] }));
        expect(html).toMatch(/Git settings/); expect(html).toMatch(/Genie could not read those of <code[^>]*>repos[/]api</); expect(html).toContain('Genie could not read those of the workspace itself');
        expect(html).not.toMatch(/data-trust-nothing-listed/); expect(body(step())).not.toMatch(/Git settings/);
    });

    it('it says what an agent cannot read until then', () => {
        expect(body(step())).toMatch(/data-trust-agents-note/);
    });

    it('nothing listed: it says so, and the yes is still there', () => {
        const html = body(step());
        expect(html).toMatch(/data-trust-nothing-listed/);
        expect(html).toMatch(/data-action="trust-workspace"/);
    });

    it('first time and changed since are different words, and changed says what becomes of a running agent', () => {
        expect(body(step())).toMatch(/data-trust-first/);
        expect(body(step())).not.toMatch(/data-trust-changed/);
        // Nothing is ever "changed since you trusted it" (Tynn #618): trust stays, so the step only ever asks the first time.
        const changed = body(step({ changed: true }));
        expect(changed).not.toMatch(/data-trust-changed/);
        expect(changed).toMatch(/data-trust-first/);
    });
});

describe('the yes shows progress, then what happened', () => {
    it('ready: enabled', () => {
        expect(body(step())).not.toMatch(/data-action="trust-workspace"[^>]*disabled/);
    });

    it('in flight: it cannot be pressed twice', () => {
        const html = body(step(), { kind: 'pending' });
        expect(html).toMatch(/data-trust-busy/);
        expect(html).toMatch(/<button[^>]*disabled/);
    });

    it('failed: why, and a Retry, and it is still not trusted', () => {
        const html = body(step(), { kind: 'failed', reason: 'the record could not be saved' });
        expect(html).toContain('the record could not be saved');
        expect(html).toMatch(/data-action="trust-workspace-retry"/);
        expect(html).toMatch(/role="alert"/);
    });
});

describe('it is where a person sees it (reads the source: no window is opened here)', () => {
    const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

    it('the workspace surface draws it, from what the shell hands it', () => {
        expect(read('renderer/components/Workspace.tsx')).toMatch(/<TrustStep\b/);
        expect(read('renderer/Shell.tsx')).toMatch(/trustStep=/);
    });

    it('a moved verdict is pushed to the windows: genie-host’s features push again on one (the window composes nothing, Tynn #955)', () => {
        expect(read('main/features-host.ts')).toMatch(/trust\.onVerdict\(/);
        expect(read('main/main.ts')).not.toMatch(/onTrustVerdict/);
    });
});

describe('what git runs there once the person says yes', () => {
    const SHOP = { folder: 'repos/shop', hooks: ['pre-push', 'commit-msg'], settings: [{ key: 'filter.lfs.clean', value: 'git-lfs clean -- %f' }] };
    const drawn = (gitRuns: Parameters<typeof TrustStepBody>[0]['gitRuns'], list: Partial<TrustStepView['list']> = {}) => renderToStaticMarkup(<TrustStepBody step={step({}, list)} phase={{ kind: 'idle' }} gitRuns={gitRuns} onTrust={vi.fn()} />);
    it('the step lists the git hooks and the settings, by repository, and no longer says there is nothing', () => {
        const html = drawn([SHOP, { folder: '.', hooks: ['pre-commit'], settings: [] }]);
        for (const words of ['repos/shop', 'pre-push, commit-msg', 'filter.lfs.clean', 'git-lfs clean -- %f', 'This workspace', 'pre-commit']) expect(html).toContain(words);
        expect(html).not.toMatch(/data-trust-nothing-listed/); expect(drawn([])).toMatch(/data-trust-nothing-listed/);
    });
    it('a setting its own list has is not said twice, and one that could not be read is', () => {
        expect(drawn([{ ...SHOP, hooks: [] }], { gitKeys: SHOP.settings }).split('filter.lfs.clean')).toHaveLength(2);
        expect(drawn([{ folder: 'repos/shop/kit', hooks: [], settings: [], unread: true }])).toMatch(/repos.shop.kit.*could not read its git settings/);
    });
    it('beside one sentence it is folded, and absent where there is none', () => {
        const line = (gitRuns?: (typeof SHOP)[]) => renderToStaticMarkup(<WithheldLine workspaceId="acme" what={['inside']} gitRuns={gitRuns} onTrust={async () => ({ ok: true })} />);
        expect(line([SHOP])).toMatch(/<details(?![^>]*open)[^>]*>.*pre-push, commit-msg/); expect(line()).not.toContain('<details');
    });
});

describe('what Genie does not look into', () => {
    const times = (html: string) => html.split(LEAVES_OUT).length - 1;
    it('is said once in the step, and not where there is nothing of the kind', () => {
        expect(times(renderToStaticMarkup(<TrustStepBody step={step()} phase={{ kind: 'idle' }} withheld={['inside']} onTrust={vi.fn()} />))).toBe(1);
        expect(times(body(step()))).toBe(0);
    });
    it('is a line of its own where nothing was asked, with the yes beside it', () => {
        const html = renderToStaticMarkup(<WithheldLine workspaceId="acme" what={['inside']} onTrust={async () => ({ ok: true })} />);
        expect(times(html)).toBe(1);
        expect(html).toMatch(/data-action="trust-workspace"/);
    });
    it('and a push that waits are one line, never two, and each alone says only itself', () => {
        const line = (...what: ('inside' | 'push')[]) => renderToStaticMarkup(<WithheldLine workspaceId="acme" what={what} onTrust={async () => ({ ok: true })} />);
        expect(line('push')).toContain(PUSH_LEFT); expect(times(line('push'))).toBe(0);
        const both = line('inside', 'push'); expect([both.split('<p>').length - 1, both.split('trust-workspace"').length - 1]).toEqual([1, 1]);
        expect(both).toMatch(/look for changes inside the repositories .* or push to or pull from a folder/); expect(withheldWords([])).toBeNull();
    });
    it('and is only told to one who may only look', () => {
        const html = renderToStaticMarkup(<WithheldLine workspaceId="acme" what={['inside']} />);
        expect(times(html)).toBe(1);
        expect(html).not.toMatch(/data-action/);
    });
});
