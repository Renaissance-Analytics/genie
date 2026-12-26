import type { AttachKind } from '../core/attach-report.js';

export interface WriterRecord { readonly pid: number; readonly at: number | null }
export interface EndedWritesPorts {
    readonly home: string;
    readonly attached: AttachKind;
    readonly hosts: readonly (WriterRecord | null)[];
    readonly window: WriterRecord | null;
    readonly lives?: (record: WriterRecord) => Promise<boolean>;
    readonly log?: (line: string) => void;
}
export async function noteEndedWrites(_ports: EndedWritesPorts): Promise<{ readonly ended: number; readonly left: number }> { return { ended: 0, left: 0 }; }
export async function writerLives(_record: WriterRecord, _alive?: (pid: number) => boolean, _read?: () => Promise<readonly { readonly pid: number; readonly started: number }[] | null>): Promise<boolean> { return true; }
