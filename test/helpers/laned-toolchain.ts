import type { CallContext } from '../../src/core/remote-protocol.js';
import { laneToolchain } from '../../src/main/toolchain-lanes.js';
import { WorkLanes } from '../../src/main/work-lanes.js';
import type { FeatureAction, FeatureData } from '../../src/renderer/features.js';
import { nodeGoVersionsFixture } from './features-host-versions-node-go.js';
import { CALLER_A, deferred } from './features-host-workspace-caller.js';

type Lang = 'node' | 'go';
/** The real host features and version managers over inert effects, with the toolchain in its lanes as genie-host builds it. */
export async function lanedToolchainFixture() {
    const f = await nodeGoVersionsFixture(), lanes = new WorkLanes((says) => { f.service.laneSays(says); });
    const calls: string[] = [], gates = new Map<string, ReturnType<typeof deferred<void>>>();
    for (const lang of ['node', 'go'] as const) {
        const own = { ...f.managers[lang] };
        Object.assign(f.managers[lang], { install: async (version: string, consent: boolean) => {
            calls.push(`install ${lang} ${version}`); await gates.get(`install ${lang}`)?.promise;
            return own.install(version, consent);
        }, remove: (version: string) => { calls.push(`remove ${lang} ${version}`); return own.remove(version); } });
    }
    Object.assign(f.toolchain, laneToolchain({ ...f.toolchain }, lanes, 'linux'));
    const act = (action: FeatureAction, context: CallContext = CALLER_A) => f.api.invoke('features.act', [action], context) as Promise<FeatureData>;
    const snapshot = (context: CallContext = CALLER_A) => f.api.invoke('features.snapshot', [], context) as Promise<FeatureData>;
    /** An install of the language waits until it is let. */
    const hold = (lang: Lang) => { const gate = deferred(); gates.set(`install ${lang}`, gate); return () => { gates.delete(`install ${lang}`); gate.resolve(); }; };
    const install = (lang: Lang, version = f.versions[lang]): FeatureAction => ({ kind: lang === 'node' ? 'toolchain.installNode' : 'toolchain.installGo', version, consent: true });
    return { ...f, lanes, calls, act, snapshot, hold, install };
}
export type LanedToolchain = Awaited<ReturnType<typeof lanedToolchainFixture>>;
