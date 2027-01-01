import { useEffect, useRef, useState } from 'react';
import type { GenieBridge } from './bridge.js';

/** How long terminals are quiet before their folders are asked for again: a folder changes only by a command, and a command prints. */
export const FOLDERS_AFTER_MS = 1_000;

/** What the host says of a terminal: its folder, if its shell reported one, and its number (absent from a host before Tynn #1723). */
export interface TerminalPlace { readonly folder?: string | undefined; readonly number?: number | undefined }

/** Each terminal's place, asked for when they come on screen and again once they have printed. `ids` are those on screen ('' = none), `printed` moves with their output. */
export function useTerminalFolders(terminals: Pick<GenieBridge['terminals'], 'list'>, workspaceId: string, ids: string, printed: number): Readonly<Record<string, TerminalPlace>> {
    const [folders, setFolders] = useState<Readonly<Record<string, TerminalPlace>>>({});
    /** The workspace whose folders have been asked for since its terminals came on screen: the first time does not wait. */
    const asked = useRef<string | null>(null);
    useEffect(() => {
        if (ids === '') { asked.current = null; return; }
        const timer = setTimeout(() => {
            asked.current = workspaceId;
            // An answer counts though more was printed meanwhile; none at all leaves what was known, and the next output asks again.
            terminals.list(workspaceId).then((list) => { if (asked.current === workspaceId) setFolders(Object.fromEntries(list.map(({ id, folder, number }) => [id, { folder, number }]))); }, () => {});
        }, asked.current === workspaceId ? FOLDERS_AFTER_MS : 0);
        return () => clearTimeout(timer);
    }, [terminals, workspaceId, ids === '', printed]);
    return folders;
}
