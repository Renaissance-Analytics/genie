import { DEFAULT_LANGS, type DefaultLang } from '../core/toolchain-defaults.js';
import type { Platform } from '../core/toolchain.js';
import type { FeaturePorts } from './feature-ipc.js';
import type { WorkLanes } from './work-lanes.js';

type Toolchain = NonNullable<FeaturePorts['toolchain']>;

export const langLane = (lang: DefaultLang): string => `lang ${lang}`;
export const PACKAGES = 'packages';
/** THE TOOLCHAIN'S LANES (Tynn #1369): not built yet, nothing waits. */
export function laneToolchain(tc: Toolchain, _lanes: WorkLanes, _platform: Platform): Toolchain { return tc; }
export async function eachLanguage<T>(_lanes: WorkLanes | undefined, run: (lang: DefaultLang) => Promise<readonly T[]>): Promise<T[]> {
    const all: T[] = [];
    for (const lang of DEFAULT_LANGS) all.push(...await run(lang));
    return all;
}
