import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ToolStatus } from '../src/core/toolchain.js';
import { type ComposedServices } from '../src/main/compose.js';
import { handleFeatureAction, type FeaturePorts, type FeatureState } from '../src/main/feature-ipc.js';
import type { PhpVersionsView } from '../src/main/php-versions.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { ToolUpdateActions } from '../src/renderer/components/FeatureSurfaces.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { composeServices } from './helpers/compose-alone.js';

/** The PHP row's own Update, stopped by a runtime that is too old (Tynn #1437): the same button, and the update goes on after it. */
const REASON = 'PHP 8.4.29 could not be installed: PHP 8.4 needs a newer Microsoft Visual C++ runtime (14.44 or newer for php-8.4.29-nts-Win32-vs17-x64.zip; this machine has 14.40). Nothing was installed';
const BUTTON = 'Install it (asks for administrator)';
const PHP: ToolStatus = { tool: 'php', installed: '8.4.28', latest: '8.4.29', tone: 'security-update', source: 'php.net releases', patch: '8.4.29' };

const elements = (node: ReactNode): ReactElement<Record<string, unknown>>[] => {
    const out: ReactElement<Record<string, unknown>>[] = [];
    const walk = (n: ReactNode) => Children.forEach(n, (c) => { if (isValidElement(c)) { out.push(c as ReactElement<Record<string, unknown>>); walk((c.props as { children?: ReactNode }).children); } });
    walk(node);
    return out;
};
const drawn = (reason: string, sent: FeatureAction[] = []) => ({ t: PHP, busy: false, refusal: { tool: 'php', reason, retry: '8.4.29' }, onAction: (a: FeatureAction) => { sent.push(a); } });

describe('the PHP row after its Update was refused', () => {
    it('one plain line and the button, which goes on with that update', () => {
        const sent: FeatureAction[] = [], props = drawn(REASON, sent);
        const html = renderToStaticMarkup(<ToolUpdateActions {...props} />);
        expect(html).toContain('PHP 8.4 needs a newer Microsoft Visual C++ runtime.');
        expect(html).toContain(BUTTON);
        expect(html).not.toContain('data-action="toolchain-retry"');
        // The line with the button is a part of its own: what it is given to press.
        const line = elements(ToolUpdateActions(props)).find((e) => e.props['onVcRuntime'] !== undefined)!;
        (line.props['onVcRuntime'] as () => void)();
        expect(sent).toEqual([{ kind: 'toolchain.update', tool: 'php', version: '8.4.29', runtime: true }]);
    });

    it('declined: said, and the button is still there', () => {
        const html = renderToStaticMarkup(<ToolUpdateActions {...drawn('The Microsoft Visual C++ runtime was not installed: administrator approval was declined.')} />);
        expect(html).toContain('administrator approval was declined');
        expect(html).toContain(BUTTON);
    });

    it('CONTROL: any other reason keeps its words and Retry', () => {
        const html = renderToStaticMarkup(<ToolUpdateActions {...drawn('PHP 8.4.29 could not be installed: no network')} />);
        expect(html).toContain('no network');
        expect(html).toContain('data-action="toolchain-retry"');
        expect(html).not.toContain(BUTTON);
    });
});

describe('the host', () => {
    const pty: PtyPort = { open: (o) => ({ id: 'term_x', pid: 1, shell: o.command ?? 'sh', scrollback: '' }), write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {} };
    let dir: string, services: ComposedServices, did: string[], answer: { ok: true } | { ok: false; reason: string; outcome: 'declined' };
    const view: PhpVersionsView = { managed: [], system: null, available: [] };
    const ports = (processes: ReadonlyArray<{ id: string; label: string; command: string }> = []): FeaturePorts => ({
        toolchain: {
            probe: async () => [PHP],
            update: async (_tool, version) => { did.push(`update ${version}`); return { kind: 'repaired', from: '8.4.28', to: '8.4.29' }; },
            activity: async () => ({ sessions: [], processes, engines: [] }),
            now: () => 5_000,
            php: {
                list: async () => view, install: async (version) => ({ kind: 'installed', version, dir: '/x' }), remove: (version) => ({ kind: 'removed', version }),
                installVcRuntime: async (version) => { did.push(`runtime for ${version}`); return answer; },
            },
        },
    } as FeaturePorts);
    const state = (): FeatureState => ({ toolStatuses: [PHP], knowledgeQuery: '', toolchainCheckedAt: 1 });
    const act = (action: object, p = ports()) => handleFeatureAction(services, { kind: 'toolchain.update', tool: 'php', version: '8.4.29', ...action } as FeatureAction, state(), p);

    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1437-')); services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, roster: () => [] }); did = []; answer = { ok: true }; });
    afterEach(async () => { await services.shutdown(); await rm(dir, { recursive: true, force: true }); });

    it('installs the runtime first and then updates', async () => {
        const after = await act({ runtime: true });
        expect(did).toEqual(['runtime for 8.4.29', 'update 8.4.29']);
        expect(after.toolchain?.refusals).toBeUndefined();
    });

    it('CONTROL: a plain Update asks for no runtime', async () => {
        await act({});
        expect(did).toEqual(['update 8.4.29']);
    });

    it('declined: nothing is updated, and the row says so with a way to try again', async () => {
        answer = { ok: false, reason: 'x', outcome: 'declined' };
        const after = await act({ runtime: true });
        expect(did).toEqual(['runtime for 8.4.29']);
        expect(after.toolchain?.refusals).toEqual([{ tool: 'php', reason: 'The Microsoft Visual C++ runtime was not installed: administrator approval was declined.', retry: '8.4.29' }]);
    });

    it('what runs on PHP is asked about after the runtime is in, so the answer needs it no more', async () => {
        const after = await act({ runtime: true }, ports([{ id: 'p1', label: 'queue worker', command: 'php artisan queue:work' }]));
        expect(did).toEqual(['runtime for 8.4.29']);
        expect(after.toolchain?.warning).toMatchObject({ tool: 'php', version: '8.4.29' });
    });
});
