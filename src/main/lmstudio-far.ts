import type { LocalModel } from '../core/local-models.js';
import { askLocal } from './local-http.js';
import { lookForServer } from './local-servers.js';

/**
 * A MODEL OF AN LM STUDIO ON ANOTHER COMPUTER (Tynn #1610). Measured 2026-12-30: a load over the network takes no name of ours,
 * the same model loaded again is a second copy with its own memory, and the names "model" and "model:2" are given out again.
 *
 *  - Nothing is ever unloaded there: whose copy it is cannot be told.
 *  - A copy with enough room is used, whoever loaded it. It is found by its model and its context, each time anew, never by the
 *    name it had before.
 *  - A second copy beside a smaller one only when the person said so.
 */
export type FarCopy =
    | { readonly ok: true; readonly name: string; readonly context: number }
    | { readonly ok: false; readonly why: 'server' | 'gone' | 'failed' }
    /** Only smaller copies are loaded: another one takes the memory again. `sizeBytes`: the model's, on disk. */
    | { readonly ok: false; readonly why: 'second'; readonly have: number | null; readonly want: number; readonly sizeBytes: number | null }
    /** LM Studio refused it for its memory. `fits`: the largest that did load, when it was looked for. */
    | { readonly ok: false; readonly why: 'room'; readonly want: number; readonly needsBytes: number | null; readonly fits: number | null };

export class FarLmStudio {
    constructor(private readonly o: { readonly address: string; readonly key?: string }) {}
    beforeTurn(_model: string, _want: number): Promise<FarCopy> { return Promise.reject(new Error('not built')); }
    check(_model: string, _want: number, _how: { readonly second: boolean }): Promise<FarCopy> { return Promise.reject(new Error('not built')); }
}
