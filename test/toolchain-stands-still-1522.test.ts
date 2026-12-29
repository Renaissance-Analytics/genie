import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FeatureData } from '../src/renderer/features.js';
import { groupThreeFixture, type GroupThreeFixture } from './helpers/features-host-group3.js';

/**
 * THE TOOLCHAIN PAGE SHOWS THE SAME IN EVERY PICTURE THE HOST SENDS (Tynn #1522). A look at the tools ends with two of them: one to every
 * window at once, then the answer to the window that asked. The first had the tools without the card "Terminals outside Genie use these
 * versions too", so that card came above the tools a second later and pushed them down; and any later word from the host took it away
 * again. What a tool that is missing would be installed with went the same way, and its Install button with it.
 */

let f: GroupThreeFixture;
let sent: FeatureData[];
let off: () => void;
let applied: boolean;
const status = () => ({ applied, where: applied ? ['/h/.profile'] : [], entries: ['/h/tc/current/node/bin'], targets: ['/h/.profile'] });

beforeEach(async () => {
    f = await groupThreeFixture();
    applied = false; sent = [];
    f.missing.add('git');
    Object.assign(f.toolchain, { machinePath: {
        status: async () => status(),
        apply: async () => { applied = true; return { kind: 'applied', where: ['/h/.profile'] }; },
        remove: async () => { applied = false; return { kind: 'removed', where: ['/h/.profile'] }; },
    } });
    off = f.service.onChange((data) => { sent.push(data); });
});
afterEach(async () => { off(); await f.close(); });

const withTools = () => sent.filter((data) => data.toolchain !== null).map((data) => data.toolchain!);

describe('what the page has above and on its cards', () => {
    it('is in the first picture that has the tools, and in the answer', async () => {
        const answer = await f.act({ kind: 'toolchain.check', force: true });
        await f.settle();
        expect(withTools().length).toBeGreaterThan(0);
        expect(answer.toolchain!.machinePath).toEqual(status());
        for (const seen of withTools()) {
            expect(seen.machinePath).toEqual(answer.toolchain!.machinePath);
            expect(seen.installs).toEqual(answer.toolchain!.installs);
        }
        expect(answer.toolchain!.installs).toHaveProperty('git');
    });

    it('stays when the host sends word of something else', async () => {
        const answer = await f.act({ kind: 'toolchain.check', force: true });
        await f.settle(); sent = [];
        f.changed(); await f.settle();
        expect(withTools().length).toBeGreaterThan(0);
        for (const seen of withTools()) expect(seen).toMatchObject({ machinePath: status(), installs: answer.toolchain!.installs });
    });

    it('is right after it was turned on, in every window', async () => {
        await f.act({ kind: 'toolchain.check', force: true });
        await f.settle(); sent = [];
        await f.act({ kind: 'toolchain.machinePath', apply: true, consent: true });
        f.changed(); await f.settle();
        expect(withTools().at(-1)!.machinePath).toEqual({ ...status(), applied: true });
    });

    it('is there too where the tools were read for work that began before any look', async () => {
        const seen: Array<FeatureData['toolchain']> = [];
        Object.assign(f.toolchain, { repair: async () => { f.service.busy('Looking'); await f.settle(); seen.push(...withTools()); return { findings: [], checkedAt: 7_000 }; } });
        await f.act({ kind: 'toolchain.repair' });
        expect(seen.length).toBeGreaterThan(0);
        for (const one of seen) expect(one!.machinePath).toEqual(status());
    });

    it('CONTROL: where there is no such switch, nothing is said of one', async () => {
        delete (f.toolchain as { machinePath?: unknown }).machinePath;
        await f.act({ kind: 'toolchain.check', force: true });
        await f.settle();
        for (const seen of withTools()) expect(seen).not.toHaveProperty('machinePath');
    });
});
