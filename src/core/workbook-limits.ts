import { DEFAULT_ARCHIVE_LIMITS as ARCHIVE } from '@particle-academy/holy-sheet';
import { FILE_SIZE_CAP } from './files-panel.js';

/** THE LIMITS OF SIZE OF A WORKBOOK IN GENIE (Tynn #1660): one over a limit is not opened, with the reason, and not written either. The host keeps the first, for every file. `repeatedCells`: the window takes over so many in less than a second. */
export const WORKBOOK_LIMITS = { fileBytes: FILE_SIZE_CAP, cells: 1_000_000, repeatedCells: 250_000, sheets: 1_000, mergedRanges: 100_000, letters: 100_000_000 } as const;

export const count = (n: number): string => Math.round(n).toLocaleString('en-US');
export const mib = (n: number): string => `${(n / (1024 * 1024)).toFixed(1)} MiB`;

/** The letters in a value, counted until there are more than `most`. */
export function lettersIn(value: unknown, most: number): number {
    if (typeof value === 'string') return value.length;
    if (typeof value !== 'object' || value === null) return 0;
    let letters = 0;
    for (const one of Object.values(value)) {
        letters += lettersIn(one, most);
        if (letters > most) return letters;
    }
    return letters;
}

/**
 * A WORKBOOK THAT GENIE WRITES IS ONE IT CAN OPEN AGAIN: why this one could not be, or `null`. `bytes` were made of
 * `schema`. holy-sheet writes its parts as they are, not packed, and repeats no cell, so a file under the limit of its size
 * is under those of its cells, its letters and its parts too.
 */
export function tooBigToOpen(bytes: Uint8Array, schema: unknown): string | null {
    const { fileBytes, sheets, mergedRanges } = WORKBOOK_LIMITS;
    if (bytes.length >= fileBytes) return `the file would be ${mib(bytes.length)}, and Genie opens files under ${mib(fileBytes)}.`;
    const list = typeof schema === 'object' && schema !== null && 'sheets' in schema && Array.isArray(schema.sheets) ? schema.sheets : [];
    if (list.length > sheets) return `it has ${count(list.length)} sheets, and the limit is ${count(sheets)} sheets.`;
    const merged = list.reduce((sum: number, sheet: unknown) => sum + (typeof sheet === 'object' && sheet !== null && 'mergedRegions' in sheet && Array.isArray(sheet.mergedRegions) ? sheet.mergedRegions.length : 0), 0);
    return merged > mergedRanges ? `it has ${count(merged)} merged ranges, and the limit is ${count(mergedRanges)} merged ranges.` : null;
}

/** holy-sheet has one reason for all five of its archive limits, so which one it was is read here. */
export function archiveLimitWords(bytes: Uint8Array): string {
    return overArchiveLimit(bytes) ?? SOME_LIMIT;
}
const SOME_LIMIT = 'it is over one of the size limits for a spreadsheet file.';

function overArchiveLimit(bytes: Uint8Array): string | null {
    if (bytes.length > ARCHIVE.maxArchiveBytes) return `the file is ${mib(bytes.length)}, and the limit is 64 MiB.`;
    const entries = zipEntries(bytes);
    if (entries === null) return SOME_LIMIT;
    if (entries.length > ARCHIVE.maxEntries) return `it has ${count(entries.length)} parts, and the limit is ${count(ARCHIVE.maxEntries)}.`;
    const big = entries.find((e) => e.size > ARCHIVE.maxPartBytes);
    if (big) return `${big.name} unpacks to ${mib(big.size)}, and the limit for one part is 64 MiB.`;
    const total = entries.reduce((sum, e) => sum + e.size, 0);
    if (total > ARCHIVE.maxExpandedBytes) return `its parts unpack to ${mib(total)} in all, and the limit is 256 MiB.`;
    const packed = entries.find((e) => e.size > Math.max(1, e.packed) * ARCHIVE.maxCompressionRatio);
    if (packed) return `${packed.name} unpacks to ${count(packed.size / Math.max(1, packed.packed))} times its packed size, and the limit is ${count(ARCHIVE.maxCompressionRatio)} times.`;
    return null;
}

/**
 * The zip's central directory: each part's name and sizes, as recorded (nothing is unpacked). Bounded: the end record is
 * looked for in the last 64 KiB + 22 bytes, and at most 65,535 entries are read. `null` when it can't be read (or is zip64).
 */
function zipEntries(bytes: Uint8Array): { name: string; size: number; packed: number }[] | null {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65_535); i -= 1) {
        if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) return null;
    const total = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    if (at === 0xffffffff) return null;
    const names = new TextDecoder();
    const out: { name: string; size: number; packed: number }[] = [];
    for (let n = 0; n < total; n += 1) {
        if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) return null;
        const packed = view.getUint32(at + 20, true);
        const size = view.getUint32(at + 24, true);
        const nameLength = view.getUint16(at + 28, true);
        const extra = view.getUint16(at + 30, true);
        const comment = view.getUint16(at + 32, true);
        if (packed === 0xffffffff || size === 0xffffffff || at + 46 + nameLength > bytes.length) return null;
        out.push({ name: names.decode(bytes.subarray(at + 46, at + 46 + nameLength)), size, packed });
        at += 46 + nameLength + extra + comment;
    }
    return out;
}
