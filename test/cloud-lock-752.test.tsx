// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';

/** Tynn #752: the lock that says "Asks for your password" went alone onto the next line of a card in a narrow window. */
const defaults = { php: null, node: null, go: null, python: null, dotnet: null, rust: null, ruby: null, java: null };
const missing = (tool: string) => ({ tool, installed: null, latest: null, tone: 'not-installed', source: null });
const asks = { label: 'pacman -S (as administrator)', elevated: true };
const toolchain = {
    tools: [missing('php'), missing('docker')], checkedAt: 1, defaults, installs: { php: asks, docker: asks },
    php: { managed: [], system: null, available: [{ version: '8.5.12', installed: false }] },
} as unknown as FeatureData['toolchain'];

describe('an install that asks for the password (Tynn #752)', () => {
    it.each(['php', 'docker'])('%s: the lock and its button are one piece that no line breaks, and nothing else is in it', (tool) => {
        const box = document.createElement('div');
        box.innerHTML = renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={() => {}} onNavigate={() => {}} />);
        const lock = box.querySelector(`[data-tool-card="${tool}"] [data-install-note="${tool}"]`)!, pair = lock.parentElement!;
        expect([...pair.children].map((e) => e.getAttribute('data-action') ?? e.getAttribute('data-install-note'))).toEqual(['toolchain-install', tool]);
        expect([...pair.classList]).toEqual(expect.arrayContaining(['inline-flex', 'shrink-0']));
        expect([...pair.classList]).not.toContain('flex-wrap');
    });
});
