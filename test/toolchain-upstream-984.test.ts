import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nativeFeatureToolchain } from '../src/main/feature-native-toolchain.js';
import { ProviderHealthBook } from '../src/main/provider-health.js';
import { vendorWeb } from './helpers/vendor-lists.js';

/**
 * Tynn #984: which versions of a language there are is its vendor's to say. No version below is in this repository's code: each
 * came out after the tables that used to be here were last edited.
 */
let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-984-')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

const toolchain = (web: ReturnType<typeof vendorWeb>) => nativeFeatureToolchain({
    home, download: web.download, busy: () => {}, activity: async () => ({ sessions: [], processes: [], engines: [] }),
    providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }),
});
const windows = process.platform === 'win32';

describe.skipIf(process.arch !== 'x64' || process.platform === 'darwin')('a version that came out after this Genie is offered (Tynn #984)', () => {
    it.each([
        ['node', ['26.15.1', '24.24.0']],
        ['python', windows ? ['3.15.3', '3.14.11'] : ['3.15.3', '3.14.11', '3.13.18']],
        ['go', ['1.27.5', '1.26.12']],
        ['ruby', ['4.1.0', '4.0.10', '3.4.13']],
        ['java', windows ? ['25.0.5.1+2'] : ['25.0.5.1+2', '21.0.13.1+2', '17.0.21.1+2']],
        ['dotnet', ['11.0.101', '10.0.405']],
        ['rust', ['1.101.0']],
    ] as const)('%s', async (lang, versions) => {
        const view = await toolchain(vendorWeb())[lang]!.list();
        expect(view.available.map((a) => a.version).slice(0, versions.length)).toEqual(versions);
    });
});
