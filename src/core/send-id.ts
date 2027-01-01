/**
 * THE ID A WINDOW GIVES A MESSAGE IT SENDS (Tynn #1718): the host writes it into the message's row, so the window knows the row it waits for.
 * A name, nothing more: it opens nothing, and the host keeps its own ids for what it queues.
 */
export function newSendId(): string {
    const c = (globalThis as { crypto?: Crypto }).crypto;
    if (typeof c?.randomUUID === 'function') return c.randomUUID();
    // A phone's page over plain http has no `randomUUID`.
    const bytes = c?.getRandomValues ? [...c.getRandomValues(new Uint8Array(16))] : Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What came from a window, as an id; anything else is none. */
export const sendIdOf = (value: unknown): string | undefined => (typeof value === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(value) ? value : undefined);
