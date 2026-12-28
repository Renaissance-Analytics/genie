import { isGenHost } from './browser-origins.js';

/**
 * THE MACHINES THE GENIE BROWSER SHOWS SITES OF (Tynn #1078): this computer, and every other machine a window here is
 * connected to, through Tynn or by its address and a PIN. genie-host says which are connected (device-link-service.ts `machines`); the browser's picker lists them.
 * Pure.
 */

/**
 * This computer's own key. Another machine's is `relay:<workstation id>` through Tynn, or `direct:<16 hex digits>` by its
 * address, which the key does not spell: a page's id and a log line carry it.
 */
export const THIS_COMPUTER = 'local';
export const isOtherMachine = (key: unknown): key is string => typeof key === 'string' && /^(?:relay|direct):./.test(key);

/** A connected machine. */
export interface BrowserMachine {
    readonly key: string;
    /** As its own welcome says it, which is what the header shows. */
    readonly name: string;
    /** The `.gen` sites its link lets this computer open. */
    readonly hosts: readonly string[];
    /** Why none of its sites opens over this link; null = nothing to say. */
    readonly notice: string | null;
}

/** A row of the picker. */
export interface BrowserMachineRow {
    readonly key: string;
    readonly name: string;
    readonly connected: boolean;
}

const NAME_MAX = 60;
/** The most of a name the picker shows: its state stands after it, and is never what is cut. */
const SHOWN_MAX = 28;
const NOTICE_MAX = 400;
const HOSTS_MAX = 500;

/** Another machine's own word for its name: one plain line. */
export function machineName(raw: unknown): string {
    const line = typeof raw === 'string' ? raw.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';
    return line === '' ? 'another workstation' : line.slice(0, NAME_MAX);
}

/** What a window says of the sites of the machine it is connected to: `.gen` names only, and one text. */
export function machineSites(hosts: unknown, notice: unknown): { readonly hosts: readonly string[]; readonly notice: string | null } {
    return {
        hosts: Array.isArray(hosts) ? hosts.filter((h): h is string => typeof h === 'string' && isGenHost(h)).slice(0, HOSTS_MAX) : [],
        notice: typeof notice === 'string' && notice.trim() !== '' ? notice.slice(0, NOTICE_MAX) : null,
    };
}

const shortName = (name: string): string => { const all = [...name]; return all.length <= SHOWN_MAX ? name : `${all.slice(0, SHOWN_MAX - 1).join('')}…`; };
const numbered = (name: string, n: number): string => { const all = [...name], end = ` (${n})`; return `${all.length + end.length <= SHOWN_MAX ? name : `${all.slice(0, SHOWN_MAX - end.length - 1).join('')}…`}${end}`; };

/** The picker's rows, this computer first. Two machines of one name are told apart by a number. */
export function machineRows(others: Iterable<{ readonly key: string; readonly name: string; readonly connected: boolean }>): BrowserMachineRow[] {
    const rows: BrowserMachineRow[] = [{ key: THIS_COMPUTER, name: 'This computer', connected: true }];
    for (const { key, name, connected } of others) {
        let shown = shortName(name);
        for (let n = 2; rows.some((r) => r.name.toLowerCase() === shown.toLowerCase()); n += 1) shown = numbered(name, n);
        rows.push({ key, name: shown, connected });
    }
    return rows;
}

/** A row in words: the picker is the system's own list, which holds text only, so its dot is a letter. */
export function machineLabel(row: BrowserMachineRow): string {
    return row.connected ? `● ${row.name}` : `○ ${row.name} (not connected)`;
}

const PAGES_NAMED = 8;

/** Asked once, after the person left a machine, when text they typed in its pages is not saved: close those pages? */
export function closePagesQuestion(name: string, pages: readonly string[]): { readonly message: string; readonly detail: string; readonly buttons: readonly [string, string] } {
    const one = pages.length === 1, more = pages.length - PAGES_NAMED;
    return {
        message: one ? `Close this page of ${name}?` : `Close these ${pages.length} pages of ${name}?`,
        detail: `You are disconnected from ${name}. What you typed in ${one ? 'this page' : 'these pages'} is not saved:\n\n${pages.slice(0, PAGES_NAMED).join('\n')}${more > 0 ? `\nand ${more} more` : ''}`,
        buttons: one ? ['Close it', 'Keep it open'] : ['Close them', 'Keep them open'],
    };
}

/** Said while a machine that went is still chosen. */
export function notConnectedWords(name: string): string {
    return `${name} is not connected. Connect to it again, or choose another computer.`;
}
