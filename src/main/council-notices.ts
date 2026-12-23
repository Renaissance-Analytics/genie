import type { DeckItem } from '../core/deck.js';

/** A stand-in while the tests are red (Tynn #866): it tells nobody and asks nothing. */
export interface CouncilNoticePorts { readonly [port: string]: unknown }
export class CouncilNotices {
    constructor(_ports: CouncilNoticePorts) {}
    onChange(_listener: () => void): () => void { return () => {}; }
    items(): DeckItem[] { return []; }
    stop(): void {}
    async tick(): Promise<void> {}
    async answer(_item: string, _option: string, _note: string): Promise<void> {}
}
export function councilMailer(..._any: unknown[]): (mail: unknown) => Promise<void> { return async () => {}; }
