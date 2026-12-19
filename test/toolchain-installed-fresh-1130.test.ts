import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DefaultLang } from '../src/core/toolchain-defaults.js';
import { probeToolNamed } from '../src/main/toolchain-prober.js';
import type { FeatureAction, FeatureData } from '../src/renderer/features.js';
import { groupThreeFixture, type GroupThreeFixture } from './helpers/features-host-group3.js';

/**
 * THE INSTALLED VERSION IS WHAT IS INSTALLED (Tynn #1130). The launcher's Updates window read "PHP 8.4.28" while 8.4.29
 * was installed. The PHP row's `installed` is the host's last full scan (`php --version`, cached for every caller), and
 * what changes PHP without a scan never re-read it: the security keeper installing 8.4.29 and moving the default in the
 * background (Tynn #1066, `setToolchainPhp`), or the person making another version the default. The PHP list moved; the
 * row kept the old number.
 */

let f: GroupThreeFixture;
const latest = async () => null;
beforeEach(async () => {
    f = await groupThreeFixture();
    f.versions['php'] = '8.4.28';
    // The one-tool probe main wires (Tynn #714), over the fixture's own runner.
    Object.assign(f.toolchain, { probeTool: async (name: string) => (await probeToolNamed(name, f.run, latest, 'linux'))! });
});
afterEach(async () => { await f?.close(); });

async function read(): Promise<FeatureData> {
    const result = await f.outcome('features.snapshot');
    if (!result.ok) throw new Error(result.reason);
    return result.value as FeatureData;
}
async function act(action: FeatureAction): Promise<FeatureData> {
    const result = await f.outcome('features.act', [action]);
    if (!result.ok) throw new Error(result.reason);
    return result.value as FeatureData;
}
const phpOf = (data: FeatureData) => data.toolchain?.tools.find((t) => t.tool === 'php');

describe('#1130 — the PHP row reads the PHP that is installed now', () => {
    it('CONTROL: a scan reads 8.4.28', async () => {
        expect(phpOf(await act({ kind: 'toolchain.check', force: true }))).toMatchObject({ installed: '8.4.28' });
    });

    it('the keeper installs 8.4.29 in the background and moves the default: the row reads 8.4.29, not the last scan', async () => {
        await act({ kind: 'toolchain.check', force: true });
        f.versions['php'] = '8.4.29';
        f.service.setToolchainPhp({ managed: [{ version: '8.4.29', dir: '/toolchain/php/8.4.29', usedBy: [] }], system: null, available: [] });
        await f.settle();
        expect(phpOf(await read())).toMatchObject({ installed: '8.4.29' });
    });

    it('the person makes 8.4.29 the default: the row reads 8.4.29 at once', async () => {
        let current: string | null = '8.4.28';
        Object.assign(f.toolchain, { defaults: {
            list: () => ({ php: current }) as Record<DefaultLang, string | null>,
            set: (_lang: DefaultLang, version: string | null) => { current = version; if (version) f.versions['php'] = version; return { kind: 'set', version }; },
        } });
        await act({ kind: 'toolchain.check', force: true });
        const data = await act({ kind: 'toolchain.setDefault', lang: 'php', version: '8.4.29' });
        expect(phpOf(data)).toMatchObject({ installed: '8.4.29' });
    });
});
