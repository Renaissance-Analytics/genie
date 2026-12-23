/** Shape only (Tynn #512, tests first). */
export type HeldEnd = 'saved' | 'dropped' | { readonly refused: string };
export interface HeldMailPorts { readonly file: string | null; readonly send: (agentId: string, text: string) => Promise<void>; readonly log?: (line: string) => void }
export class HeldMail {
    constructor(readonly ports?: HeldMailPorts) {}
    async waits(_agentId: string, _what: string): Promise<string | null> { return null; }
    async ended(_id: string | null, _end: HeldEnd): Promise<void> {}
    async tellLost(): Promise<void> {}
}
