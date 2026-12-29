// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type ActOutcome, type FeatureAction, type FeatureData, type ToolchainRefusal, type ToolchainSection } from '../src/renderer/features.js';

/**
 * AN UPDATE THAT IS REFUSED SAYS WHY, ALSO WHEN THE PANEL WAS CLOSED BEFORE (Tynn #1437). PHP's card has no line for it: the reason
 * and the runtime button stand in PHP's panel. The whole page is drawn here, and the answer comes as App.tsx gives it: the refusal
 * in the next snapshot, then the click's own promise.
 */
const REFUSED: ToolchainRefusal = { tool: 'php', version: '8.4.29', replaces: '8.4.28', reason: 'PHP 8.4 needs a newer Microsoft Visual C++ runtime (14.52 or newer for php-8.4.29-nts-Win32-vs17-x64.zip; this machine has 14.44). Nothing was downloaded' };
const BUTTON = 'Install it (asks for administrator)';
const PAGE: ToolchainSection = {
    tools: [], checkedAt: 1,
    php: { managed: [{ version: '8.4.28', dir: '/t/8.4.28', usedBy: [] }], system: null, available: [{ version: '8.4.29', installed: false }] },
    node: { managed: [{ version: '24.1.0', dir: '/t/24.1.0' }], system: null, available: [] },
} as unknown as ToolchainSection;

let host: HTMLDivElement, root: Root, sent: FeatureAction[], refusals: readonly ToolchainRefusal[], again: () => void, finish: (() => void) | null;
/** What the host answers the next install with. */
let answer: readonly ToolchainRefusal[], waits: boolean, late: boolean;

function Page() {
    const [data, setData] = useState<FeatureData>({ ...EMPTY_FEATURES, toolchain: { ...PAGE, refusals } });
    const show = () => setData({ ...EMPTY_FEATURES, toolchain: { ...PAGE, refusals } });
    again = show;
    const onAction = async (action: FeatureAction): Promise<ActOutcome> => {
        sent.push(action);
        if (action.kind === 'toolchain.installPhp') {
            if (waits) await new Promise<void>((done) => { finish = done; });
            refusals = answer;
            if (!late) show();
        }
        return { ok: true };
    };
    return <ToolchainSurface data={data} onAction={onAction} onNavigate={() => {}} />;
}

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    sent = []; refusals = []; answer = [REFUSED]; waits = false; late = false; finish = null;
    await act(async () => { root.render(<Page />); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

const at = (selector: string) => host.querySelector<HTMLElement>(selector);
const panel = () => at('[data-toolchain-panel]')?.getAttribute('data-toolchain-panel') ?? null;
const press = (selector: string) => act(async () => { at(selector)!.click(); });
const escape = () => act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
const UPDATE = '[data-tool-card="php"] [data-card-primary="patch"]';
const closedBefore = async () => { await press('[data-select-tool="php"]'); expect(panel()).toBe('php'); await escape(); expect(panel()).toBeNull(); };

describe('PHP’s Update on its card, refused for an old runtime', () => {
    it('the panel was closed before: it opens again, says why and has the button', async () => {
        await closedBefore();
        await press(UPDATE);
        expect(sent.at(-1)).toEqual({ kind: 'toolchain.installPhp', version: '8.4.29', consent: true, replaces: '8.4.28' });
        expect(panel()).toBe('php');
        expect(at('[data-php-refusal="8.4.29"]')!.textContent).toContain('PHP 8.4 needs a newer Microsoft Visual C++ runtime.');
        expect(at('[data-refusal-vcruntime]')!.textContent).toBe(BUTTON);
        await press('[data-refusal-vcruntime]');
        expect(sent.at(-1)).toEqual({ kind: 'toolchain.installVcRuntime', version: '8.4.29', replaces: '8.4.28' });
    });

    it('closed again, and refused once more: it opens again', async () => {
        await closedBefore();
        await press(UPDATE);
        await escape();
        expect(panel()).toBeNull();
        await press(UPDATE);
        expect(panel()).toBe('php');
    });

    it('another tool’s panel is open: PHP’s takes its place', async () => {
        await press('[data-select-tool="node"]');
        expect(panel()).toBe('node');
        await press(UPDATE);
        expect(panel()).toBe('php');
    });

    it('it opens with the answer, not with the click', async () => {
        waits = true; refusals = [REFUSED];
        await act(async () => { again(); });
        await closedBefore();
        await press(UPDATE);
        expect(panel()).toBeNull();
        await act(async () => { finish!(); });
        expect(panel()).toBe('php');
    });

    // The window keeps the newer of two snapshots: a push that began during the action can be numbered after its answer, without the refusal.
    it('the refusal comes a snapshot after the answer: it opens then, and once', async () => {
        late = true;
        await closedBefore();
        await press(UPDATE);
        expect(panel()).toBeNull();
        await act(async () => { again(); });
        expect(panel()).toBe('php');
        await escape();
        await act(async () => { again(); });
        expect(panel()).toBeNull();
    });

    it('CONTROL: no panel was opened yet: it opens, as before', async () => {
        await press(UPDATE);
        expect(panel()).toBe('php');
    });

    it('CONTROL: closed after the refusal it stays closed, whatever comes next', async () => {
        await press(UPDATE);
        await escape();
        await act(async () => { again(); });
        expect(panel()).toBeNull();
    });

    it('CONTROL: an update that worked opens nothing', async () => {
        answer = [];
        await closedBefore();
        await press(UPDATE);
        expect(panel()).toBeNull();
    });

    it('CONTROL: an older refusal of another version is not this click’s', async () => {
        answer = [{ ...REFUSED, version: '8.6.1' }];
        await closedBefore();
        await press(UPDATE);
        expect(panel()).toBeNull();
    });
});
