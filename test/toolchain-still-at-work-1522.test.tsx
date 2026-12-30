// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { hostSays, useLetGo } from '../src/renderer/components/HostButton.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';

/**
 * NOTHING ON THE TOOLCHAIN PAGE MOVES BECAUSE A TOOL IS AT WORK (Tynn #1522): its card is as high as it was with its buttons, and its panel
 * has no line more. How high things are drawn is measured in the real app (scripts/long-install-cdp.mjs); here, what they are drawn from.
 */
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); hostSays({ featuresAtWork: [] }); }); box.remove(); vi.restoreAllMocks(); });

/** The page in a window that can take back what waits, as the app is. */
const Page = (props: Parameters<typeof ToolchainSurface>[0]) => { useLetGo(() => {}); return <ToolchainSurface {...props} />; };
type Toolchain = NonNullable<FeatureData['toolchain']>;
const tools = [{ tool: 'git', installed: '2.50', latest: '2.51', tone: 'update-available' as const, source: 'winget' }];
const running: Toolchain['running'] = [{ tool: 'git', step: 'Installing', work: { action: 'feature.once', of: 'git' } }];
const draw = (more: Partial<Toolchain> = {}) => act(async () => { root.render(<Page data={{ ...EMPTY_FEATURES, toolchain: { tools, checkedAt: 1, ...more } }} onAction={() => {}} onNavigate={() => {}} />); });
const card = () => box.querySelector<HTMLElement>('[data-tool-card="git"]')!;
const foot = () => card().querySelector<HTMLElement>('[data-card-progress]')!.parentElement!;

describe('a tool at work', () => {
    it('its card keeps the height its buttons had, also where two stood under each other', async () => {
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(62);
        await draw(); await draw({ running });
        expect(foot().style.minHeight).toBe('62px');
    });
    it('with a page hidden behind a panel there is no height to keep, and the last one seen stands', async () => {
        const high = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(62);
        await draw(); high.mockReturnValue(0); await draw({ checkedAt: 2 }); await draw({ running });
        expect(foot().style.minHeight).toBe('62px');
    });
    it.each([['at work', {}], ['that can be ended', { stops: true }], ['that waits', { waits: 'the Node install', back: true }], ['that has not answered', { late: true, stops: true }]] as const)('%s: one block as high as a button, whatever it says', async (_, more) => {
        await act(async () => { hostSays({ featuresAtWork: [{ action: 'feature.once', of: 'git', ...more }] }); });
        await draw({ running });
        expect(card().querySelectorAll('[data-card-progress]')).toHaveLength(1);
        expect(card().querySelector('[data-card-progress]')!.classList.contains('h-7')).toBe(true);
        // Cards under each other have their button at the right: Stop comes up at the left there, not under a double click.
        expect(card().querySelector('[data-card-progress]')!.className).toContain('[&_button]:col-start-1 @min-[440px]:[&_button]:col-start-2');
    });
    it('a version whose removal waits says so, with Cancel, in the whole room after its number, in a window where nobody pressed; Cancel stands before the words, never where Remove was', async () => {
        const node = { managed: [{ version: '24.1.0', dir: '/t/24.1.0' }, { version: '22.1.0', dir: '/t/22.1.0' }], available: [], system: null };
        await draw({ node });
        await act(async () => { box.querySelector<HTMLButtonElement>('[data-select-tool="node"]')!.click(); });
        const row = () => box.querySelector<HTMLElement>('[data-node-version="22.1.0"]')!;
        const rest = row().querySelector('[data-row-end]')!.innerHTML;
        expect(row().querySelector('[data-row-end]')!.className).toBe('contents');
        await act(async () => { hostSays({ featuresAtWork: [{ ...pressOfFeature({ kind: 'toolchain.removeNode', version: '22.1.0' } as FeatureAction)!, waits: 'the Node install', back: true }] }); });
        const line = row().querySelector<HTMLElement>('[data-remove-waits]')!;
        expect([line.textContent, line.title, row().querySelector('[data-row-end]')!.className]).toEqual(['Waits for the Node installCancel', 'Waits for the Node install', 'invisible contents']);
        // What it covers stays in the row, unseen: the row is as high as before at every width, also when the window is made narrower meanwhile.
        expect(row().querySelector('[data-row-end]')!.innerHTML).toBe(rest);
        expect(line.className.split(' ')).toEqual(expect.arrayContaining(['absolute', '[&>button]:order-first']));
        await act(async () => { hostSays({ featuresAtWork: [] }); });
        expect([row().querySelector('[data-remove-waits]'), row().querySelector('[data-row-end]')!.className]).toEqual([null, 'contents']);
    });
    it('held during an update, a card and a removal say that they are not started, in the words and in what the pointer shows (Tynn #1535)', async () => {
        await act(async () => { hostSays({ featuresAtWork: [{ action: 'feature.once', of: 'git', waits: 'Genie to update', back: true }] }); });
        await draw({ running });
        const held = card().querySelector<HTMLElement>('[data-card-held]')!;
        expect([held.textContent, held.title]).toEqual(['Not started while Genie updatesCancel', 'Not started while Genie updates']);
        await draw({ node: { managed: [{ version: '24.1.0', dir: '/t/24.1.0' }, { version: '22.1.0', dir: '/t/22.1.0' }], available: [], system: null } });
        await act(async () => { box.querySelector<HTMLButtonElement>('[data-select-tool="node"]')!.click(); });
        await act(async () => { hostSays({ featuresAtWork: [{ ...pressOfFeature({ kind: 'toolchain.removeNode', version: '22.1.0' } as FeatureAction)!, waits: 'Genie to update', back: true }] }); });
        const line = box.querySelector<HTMLElement>('[data-node-version="22.1.0"] [data-remove-waits]')!;
        expect([line.textContent, line.title]).toEqual(['Not started while Genie updatesCancel', 'Not started while Genie updates']);
    });
    it('its panel says so in the place of where it comes from, with no line more', async () => {
        await draw();
        await act(async () => { box.querySelector<HTMLButtonElement>('[data-select-tool="git"]')!.click(); });
        const lines = () => box.querySelector('[data-toolchain-panel="git"]')!.children.length, before = lines();
        await draw({ running });
        expect([box.querySelector('[data-panel-busy="git"]')?.textContent, lines()]).toEqual(['Installing', before]);
    });
});
