import { relayWorkstationOf } from '../core/remote-window.js';
import type { AuthRequest } from '../core/remote-protocol.js';
/**
 * CONNECTING TO ANOTHER MACHINE — the client-local half (§6.8). The device's memory of where it has
 * paired is a DEVICE preference (the three-way split), so it lives in the window's own storage under
 * one key, never on a host. `remoteUrl` turns what a person types into the host's socket URL.
 */

/*
 * ONLY AN ADDRESS THAT ITSELF BEGINS WITH ws:// IS DIALLED PLAIN (Tynn #1273). One with no scheme means wss://, whatever is
 * remembered of that machine, and a secure connection that fails is refused, never tried again without it.
 */
export function remoteUrl(input: string): { ok: true; url: string } | { ok: false; reason: string } {
    const text = input.trim();
    if (text.length === 0) return { ok: false, reason: 'name the host — its name or address, with the port Genie shows under Remote access' };
    if (/^https?:\/\//i.test(text)) return { ok: false, reason: 'a Genie host is reached over ws:// or wss://, not http://' };
    if (/^wss?:\/\//i.test(text)) return { ok: true, url: text };
    // A Tynn workstation (Tynn #837): main holds its connection; the address passes through.
    if (relayWorkstationOf(text) !== null) return { ok: true, url: text };
    return { ok: true, url: `wss://${text}/genie` };
}

export interface TokenStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

const KEY = 'genie.remote.tokens';

export function rememberedTokens(storage: TokenStorage) {
    const read = (): Record<string, string> => {
        try {
            const raw = storage.getItem(KEY);
            const parsed: unknown = raw ? JSON.parse(raw) : {};
            return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
        } catch {
            return {};
        }
    };
    const write = (all: Record<string, string>) => {
        if (Object.keys(all).length === 0) storage.removeItem(KEY);
        else storage.setItem(KEY, JSON.stringify(all));
    };
    return {
        tokenFor: (url: string): string | null => read()[url] ?? null,
        remember: (url: string, token: string): void => write({ ...read(), [url]: token }),
        forget: (url: string): void => {
            const all = read();
            delete all[url];
            write(all);
        },
        hosts: (): string[] => Object.keys(read()),
    };
}

export { relayWorkstationOf, remoteFromSearch, remoteNameFromSearch, remoteWindowSearch } from '../core/remote-window.js';

const HOSTS_KEY = 'genie.remote.hosts';

export interface DeviceLinkBridge {
    open(url: string): Promise<{ ok: true; channel: string } | { ok: false; reason: string }>;
    hosts(): Promise<string[]>;
    forget(url: string): Promise<boolean>;
    adopt(url: string, token: string): Promise<boolean>;
    /** The person disconnected from that machine (Tynn #1078): its sites' logins here end. */
    leave?(url: string): void;
}

/**
 * THE ONE-TIME MOVE (M-e): a token an earlier Genie left in this window's storage goes to the host, and is deleted here only once the host has read the same bytes back.
 * Anything else stays, and the next open tries again. Answers the addresses still here.
 */
export async function moveRememberedTokens(storage: TokenStorage, link: DeviceLinkBridge): Promise<string[]> {
    const tokens = rememberedTokens(storage);
    const left: string[] = [];
    for (const url of tokens.hosts()) {
        const token = tokens.tokenFor(url);
        if (token === null) continue;
        const moved = await link.adopt(url, token).catch(() => false);
        if (moved) tokens.forget(url);
        else left.push(url);
    }
    return left;
}

/** What a desktop window says to another machine: the PIN it was given, or the saved hello the host fills in. Nothing to say: null. */
export function deviceAuth(pin: string, label: string, paired: readonly string[], url: string): AuthRequest | null {
    const code = pin.trim();
    if (code) return { kind: 'pin', code, label };
    return paired.includes(url) ? { kind: 'saved', label } : null;
}

/** A host this device has connected to (Genie 1's `remote.known`). `name` is the host's own, from its welcome. */
export interface KnownHost {
    readonly url: string;
    readonly name: string | null;
    readonly lastConnectedAt: number | null;
    /** This device holds a token for it: no PIN needed to connect. */
    readonly paired: boolean;
}

/**
 * THE KNOWN HOSTS (Tynn #819): every host this device holds a token for or has connected to, newest first, with its name
 * and when it was last connected. A host remembered before names were kept is listed by its address, never dropped.
 * `entered`: the address as the person entered it, for the form to show again (Tynn #1273). Cut short, it lost its ws:// and led to
 * wss://. Kept only while it leads to that same address: anything else is not shown for it.
 * Forget removes the host AND its token — the next connection needs the PIN again. On a desktop the host holds the tokens, so `held` answers; a phone reads its own storage.
 */
export function knownHosts(storage: TokenStorage, held?: { hosts(): string[]; forget(url: string): void }) {
    const tokens = held ?? rememberedTokens(storage);
    type Kept = { name: string | null; at: number | null; entered?: string };
    const read = (): Record<string, Kept> => {
        try {
            const raw = storage.getItem(HOSTS_KEY);
            const parsed: unknown = raw ? JSON.parse(raw) : {};
            return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, Kept>) : {};
        } catch {
            return {};
        }
    };
    const leadsTo = (entered: unknown, url: string): entered is string => {
        const to = typeof entered === 'string' ? remoteUrl(entered) : null;
        return to?.ok === true && to.url === url;
    };
    const write = (all: Record<string, Kept>) => {
        if (Object.keys(all).length === 0) storage.removeItem(HOSTS_KEY);
        else storage.setItem(HOSTS_KEY, JSON.stringify(all));
    };
    return {
        list: (): KnownHost[] => {
            const meta = read();
            const urls = [...new Set([...Object.keys(meta), ...tokens.hosts()])];
            return urls
                .map((url): KnownHost => ({ url, name: meta[url]?.name ?? null, lastConnectedAt: meta[url]?.at ?? null, paired: tokens.hosts().includes(url) }))
                .sort((a, b) => (b.lastConnectedAt ?? -1) - (a.lastConnectedAt ?? -1));
        },
        /** The address as the person entered it; whole, scheme and path, when that is not known. */
        entered: (url: string): string => {
            const kept = read()[url]?.entered;
            return leadsTo(kept, url) ? kept : url;
        },
        /** `entered`: from the form only. A connection made again by itself keeps what was entered. */
        noteConnected: (url: string, name: string | null, at: number, entered?: string): void => {
            const all = read();
            const as = entered?.trim() ?? all[url]?.entered;
            write({ ...all, [url]: { name, at, ...(leadsTo(as, url) ? { entered: as } : {}) } });
        },
        forget: (url: string): void => {
            const all = read();
            delete all[url];
            write(all);
            tokens.forget(url);
        },
    };
}

/** What Tynn's list says of a workstation, as far as remembering it goes. */
type ListedWorkstations = { readonly ok: true; readonly workstations: readonly { readonly id: string; readonly sessionOnly?: boolean | undefined }[] } | { readonly ok: false };

/**
 * REMEMBER A TYNN WORKSTATION THIS DEVICE CONNECTED TO, unless a share link let it in (Tynn #1299): that is listed by
 * Tynn while the link lasts, and nowhere once it is over. Only Tynn's list tells the two apart, so one it does not name, or a list that cannot be read, is not remembered.
 */
export async function rememberWorkstation(hosts: Pick<ReturnType<typeof knownHosts>, 'noteConnected'>, list: () => Promise<ListedWorkstations>, seen: { id: string; name: string | null; at: number }): Promise<void> {
    const said = await list().catch(() => null);
    const row = said?.ok === true ? said.workstations.find((w) => w.id === seen.id) : undefined;
    if (row !== undefined && row.sessionOnly !== true) hosts.noteConnected(`relay:${seen.id}`, seen.name, seen.at);
}

/** Take out what an earlier Genie remembered of a share link's machine. */
export function forgetLinkMachines(hosts: Pick<ReturnType<typeof knownHosts>, 'list' | 'forget'>, list: ListedWorkstations): void {
    if (!list.ok) return;
    const passes = new Set(list.workstations.filter((w) => w.sessionOnly === true).map((w) => `relay:${w.id}`));
    for (const { url } of hosts.list()) if (passes.has(url)) hosts.forget(url);
}

/**
 * OPEN A HOST IN ITS OWN WINDOW (Genie 1's remote.open; the two-VM proof, 2026-10-20): through the bridge that can open
 * windows — the injected one (tests), else this window's own (`window.genie`, the real app) — and only with neither does
 * this window connect in place. Asking the injected bridge alone meant the real app never opened a window.
 */
export function openRemoteHost(
    url: string,
    injected: { remoteWindows?: { open(url: string, name?: string | null): Promise<void> } | undefined } | undefined,
    own: { remoteWindows?: { open(url: string, name?: string | null): Promise<void> } | undefined } | undefined,
    connectHere: (url: string) => void,
    /** The machine's name, for its window to say (never the raw `relay:<id>`). */
    name?: string | null,
): Promise<void> {
    const windows = injected?.remoteWindows ?? own?.remoteWindows;
    if (windows) return windows.open(url, name ?? null);
    connectHere(url);
    return Promise.resolve();
}
