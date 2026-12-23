import type { DeckItem } from '../core/deck.js';

export interface ComplianceHeldPorts { readonly file: string | null; readonly workspaceName: (workspaceId: string) => string | null }
export class ComplianceHeld {
    constructor(_ports: ComplianceHeldPorts = { file: null, workspaceName: (id) => id }) {}
    onChange(_listener: () => void): () => void { return () => {}; }
    items(): DeckItem[] { return []; }
    hold(_workspaceId: string, _write: unknown, _why: unknown): boolean { return true; }
}
