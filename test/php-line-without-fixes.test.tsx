import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { phpAdvisoryText } from '../src/core/php-advisories.js';
import { bakedPhpCatalog } from '../src/core/php-releases.js';
import { toolStatus } from '../src/core/toolchain.js';
import { listPhpVersions, type PhpVersionsPorts, type PhpVersionsView } from '../src/main/php-versions.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { toolchainProblems, toolchainTally } from '../src/renderer/toolchain-view.js';
import { markupText } from './helpers/markup-text.js';

/**
 * A PHP LINE THAT GETS NO FIXES SAYS ONLY THAT (Tynn #1237, the pictures of 2026-12-23): "PHP 7.4.33 has a security fix" stood
 * above "its line gets no fix". Its title, its badge and its card name no fix; its words name the versions to move to. A
 * supported line below its fix goes on saying "security fix" (the control in each test).
 */

const NONE = '7.4.33', BEHIND = '8.4.24', FIXED = '8.4.27';
const ROOT = join('/data', 'genie2-toolchain', 'php-versions');

const listed = (versions: readonly string[], onPath: string): Promise<PhpVersionsView> => {
    const ports: PhpVersionsPorts = {
        platform: 'win32', root: ROOT,
        fs: { exists: (p) => versions.some((v) => p === join(ROOT, v, 'php-cgi.exe')), list: () => [...versions], mkdirp: () => {}, writeBytes: () => {}, writeText: () => {}, rename: () => {}, removeTree: () => {} },
        run: async () => ({ stdout: `PHP ${onPath} (cgi-fcgi) (built: Jul 29 2026) (NTS Visual C++ 2022 x64)`, exitCode: 0 }),
        fetchBytes: async () => ({ ok: false, error: 'unused' }), fetchText: async () => ({ ok: false, error: 'unused' }),
    };
    return listPhpVersions(ports);
};
const draw = (toolchain: FeatureData['toolchain']) => renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain }} onAction={() => {}} onNavigate={() => {}} selected="php" />);
/** One installed version's row, as text. */
const row = (html: string, version: string) => {
    const at = html.indexOf(`data-php-version="${version}"`);
    expect(at, `the row of ${version}`).toBeGreaterThan(-1);
    return markupText(html.slice(html.indexOf('>', at) + 1, html.indexOf('</li>', at)), ' ');
};

describe('a PHP line that gets no fixes', () => {
    it('the words say so once, with the versions to move to', () => {
        expect(phpAdvisoryText(NONE)).toBe('PHP 7.4 is no longer supported and gets no security fixes; move to 8.2.35, 8.3.36, 8.4.27, 8.5.12');
    });

    it('the versions to move to are the newest php.net has, not the first ones that were fixed', () => {
        const baked = bakedPhpCatalog();
        const live = { ...baked, source: 'live' as const, lines: baked.lines.map((l) => (l.line === '8.5' ? { ...l, newest: '8.5.14' } : l)) };
        expect(phpAdvisoryText(NONE, live)).toMatch(/8\.4\.27, 8\.5\.14$/);
    });

    it('the problem titles promise no fix, for an installed version and for the one on PATH', async () => {
        const php = await listed([BEHIND, NONE], NONE);
        const titles = toolchainProblems({ tools: [], checkedAt: 1, php }).map((p) => p.title);
        expect(titles).toEqual([`PHP ${BEHIND} has a security fix`, `PHP ${NONE} gets no security fixes`, 'The PHP on your PATH gets no security fixes']);
    });

    it('a tool’s own problem and card promise no fix', () => {
        const tool = (installed: string) => ({ tools: [toolStatus({ tool: 'php', installed, latest: null, source: null })], checkedAt: 1 });
        expect(toolchainProblems(tool(NONE)).map((p) => p.title)).toEqual([`PHP ${NONE} gets no security fixes`]);
        expect(toolchainProblems(tool(BEHIND)).map((p) => p.title)).toEqual([`PHP ${BEHIND} has a security fix`]);
        const none = renderToStaticMarkup(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: tool(NONE) }} onAction={() => {}} onNavigate={() => {}} />);
        expect(none).toContain('Gets no security fixes');
        expect(none).not.toContain('Security update required');
    });

    it('the badge beside the version promises no fix; a supported line keeps its own', async () => {
        const html = draw({ tools: [], checkedAt: 1, php: await listed([BEHIND, NONE], FIXED) });
        expect(row(html, NONE)).toMatch(/no fixes/);
        expect(row(html, NONE)).not.toMatch(/security fix(?!es)/);
        expect(row(html, BEHIND)).toMatch(/security fix(?!es)/);
        expect(row(html, BEHIND)).not.toMatch(/no fixes/);
    });

    it('the count beside the updates is of fixes there are', async () => {
        const problems = toolchainProblems({ tools: [], checkedAt: 1, php: await listed([BEHIND, NONE], FIXED) });
        expect(toolchainTally([], problems)).toMatchObject({ security: 1, needYou: 2 });
    });
});
