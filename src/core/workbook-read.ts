/**
 * READING A WORKBOOK IN A PROCESS OF ITS OWN (Tynn #1660): what the window, its preload and its main process say to each other.
 * The page sends one end of a channel with an id; main gives that end to the process it starts for that one file.
 */
export const LONGEST_READ_MS = 20_000;
/** The most memory that process may take, in MB, and how often it is measured. */
export const MOST_READER_MB = 1_536, MEASURE_EVERY_MS = 200;
/** So many at once, in all windows together: the others wait for their turn. */
export const READ_AT_ONCE = 2;
/** The page's message to its preload; the port comes with it. */
export const WORKBOOK_PORT = 'genie-workbook-port';

/**
 * Why there is no process any more: over its time, over its memory, ended by itself, never started, or because it answered or
 * nobody waits for it.
 */
export type WorkbookReadEnd = 'late' | 'memory' | 'crashed' | 'not-started' | 'stopped';
/** Two are read already, or it is this one's turn: said over its own channel, before the process has the other end. */
export type WorkbookTurn = 'waiting' | 'reading';

/** What the preload gives the page. */
export interface WorkbookReader {
    /** Settles when the process for `id` is gone. Asked before its port is sent. */
    over(id: string): Promise<WorkbookReadEnd>;
    /** It answered and ends by itself, or nobody waits for it any more and it is ended. */
    stop(id: string, answered: boolean): void;
}
