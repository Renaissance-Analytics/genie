/**
 * WHICH WINDOW THIS IS, as Windows knows it (Tynn #1193): its handle, which Electron gives as the bytes of a pointer. Windows
 * Hello asks over the window it is told of. null: these are no window's.
 */
export function windowNumber(handle: Buffer): string | null {
    const n = handle.length === 8 ? handle.readBigUInt64LE() : handle.length === 4 ? BigInt(handle.readUInt32LE()) : 0n;
    return n === 0n ? null : n.toString();
}
