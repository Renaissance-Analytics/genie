import { isGenHost } from './browser-origins.js';

/**
 * THE MACHINES THE GENIE BROWSER SHOWS SITES OF (Tynn #1078): this computer, and every Tynn workstation a window here is
 * connected to. genie-host says which are connected (device-link-service.ts `machines`); the browser's picker lists them.
 * Pure.
 */

/** This computer's own key; another machine's is `relay:<workstation id>`. */
export const THIS_COMPUTER = 'local';

/** A connected workstation. */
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

/** The picker's rows, this computer first. Two machines of one name are told apart by a number. */
export function machineRows(others: Iterable<{ readonly key: string; readonly name: string; readonly connected: boolean }>): BrowserMachineRow[] {
    const rows: BrowserMachineRow[] = [{ key: THIS_COMPUTER, name: 'This computer', connected: true }];
    for (const { key, name, connected } of others) {
        let shown = name;
        for (let n = 2; rows.some((r) => r.name.toLowerCase() === shown.toLowerCase()); n += 1) shown = `${name} (${n})`;
        rows.push({ key, name: shown, connected });
    }
    return rows;
}

/** A row in words: the picker is the system's own list, which holds text only, so its dot is a letter. */
export function machineLabel(row: BrowserMachineRow): string {
    return row.connected ? `● ${row.name}` : `○ ${row.name} (not connected)`;
}

/** Said while a machine that went is still chosen. */
export function notConnectedWords(name: string): string {
    return `${name} is not connected. Connect to it again, or choose another computer.`;
}
