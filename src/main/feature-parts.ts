import type { DefaultLang } from '../core/toolchain-defaults.js';
import type { FeatureState } from './feature-ipc.js';

/** WHAT AN ACTION CHANGED OF A WINDOW'S VIEW (Tynn #1369): not built yet, the whole view is put back as before. */
export const FEATURE_PARTS: { readonly [K in keyof FeatureState]?: object } = {};
type Key = keyof FeatureState;
export interface FeatureChange { readonly parts: ReadonlyMap<Key, { readonly before: unknown; readonly after: unknown }>; readonly asked: number; readonly all: FeatureState }
export function changedParts(_before: FeatureState, after: FeatureState, asked: number): FeatureChange { return { parts: new Map(), asked, all: after }; }
export function answerOf(_change: FeatureChange): Partial<FeatureState> { return {}; }
export interface Merged { readonly state: FeatureState; readonly langs: readonly DefaultLang[]; readonly tools: readonly string[] }
export function withChange(_now: FeatureState, change: FeatureChange, _last?: Map<Key, number>): Merged { return { state: change.all, langs: [], tools: [] }; }
export const same = (a: unknown, b: unknown): boolean => Object.is(a, b);
