/**
 * READING A WORKBOOK IN A PROCESS OF ITS OWN (Tynn #1660): what the window, its preload and its main process say to each other.
 * The page sends one end of a channel with an id; main gives that end to the process it starts for that one file.
 */
export const LONGEST_READ_MS = 20_000;
/** The most memory that process may take, in MB, and how often it is measured. */
export const MOST_READER_MB = 1_536, MEASURE_EVERY_MS = 200;
/** The page's message to its preload; the port comes with it. */
export const WORKBOOK_PORT = 'genie-workbook-port';

/** Why the process is gone before it answered: ended by the clock, by itself, or because nobody waits for it. */
export type WorkbookReadEnd = 'late' | 'ended' | 'stopped';

/** What the preload gives the page. */
export interface WorkbookReader {
    /** Settles when the process for `id` is gone. Asked before its port is sent. */
    over(id: string): Promise<WorkbookReadEnd>;
    /** It answered, or nobody waits for it any more. */
    stop(id: string): void;
}
