import { useEffect, useRef, useState } from 'react';
import type { TerminalPlace } from '../core/terminal-names.js';
import type { GenieBridge } from './bridge.js';

/** How long a terminal is quiet before the folders are asked for again: a folder changes only by a command, and a command prints. */
export const FOLDERS_AFTER_MS = 1_000;

/** A terminal's place as the window keeps it. `gone`: the host's last list had it no more, so it has ended, seen or not. */
export interface TerminalKnown extends TerminalPlace { readonly gone?: true | undefined }

/** What is known after an answer: one that says no folder leaves the one that was known (the host was started again, and the shell has not reported since). */
const placeNow = (was: TerminalPlace | undefined, { folder, path, started, number }: TerminalPlace): TerminalKnown =>
    (folder === undefined && was?.folder !== undefined ? { folder: was.folder, path: was.path, started: was.started, number } : { folder, path, started, number });

/** After an answer for the terminals `asked` about: one it does not list has ended, and keeps what was known of it. */
const answered = (known: Readonly<Record<string, TerminalKnown>>, asked: readonly string[], list: readonly (TerminalPlace & { readonly id: string })[]): Readonly<Record<string, TerminalKnown>> => ({
    ...known,
    ...Object.fromEntries(asked.map((id) => [id, { ...known[id], gone: true as const }])),
    ...Object.fromEntries(list.map((t) => [t.id, placeNow(known[t.id], t)])),
});

/**
 * Each terminal's place, asked for when they come on screen, and again once one of them has printed and is quiet: one that never stops printing keeps
 * nobody waiting but itself. `ids` are those on screen ('' = none), `printed` how far each has printed, in the same order.
 */
export function useTerminalFolders(terminals: Pick<GenieBridge['terminals'], 'list'>, workspaceId: string, ids: string, printed: string): Readonly<Record<string, TerminalKnown>> {
    const [folders, setFolders] = useState<Readonly<Record<string, TerminalKnown>>>({});
    /** Asks for those on screen now; an answer for others is not taken. */
    const ask = useRef(() => {});
    const waiting = useRef(new Map<string, ReturnType<typeof setTimeout>>()), ends = useRef<ReadonlyMap<string, string | undefined>>(new Map());
    useEffect(() => {
        if (ids === '') return;
        let here = true;
        // No answer leaves what was known, and the next output asks again. One that was opened after the question is not judged by its answer.
        ask.current = () => { terminals.list(workspaceId).then((list) => { if (here) setFolders((known) => answered(known, ids.split(' '), list)); }, () => {}); };
        const timer = setTimeout(() => ask.current(), 0);
        return () => { here = false; ask.current = () => {}; clearTimeout(timer); };
    }, [terminals, workspaceId, ids]);
    useEffect(() => {
        const far = printed.split(' '), now = new Map(ids === '' ? [] : ids.split(' ').map((id, i) => [id, far[i]] as const));
        for (const [id, timer] of waiting.current) if (!now.has(id)) { clearTimeout(timer); waiting.current.delete(id); }
        for (const [id, end] of now) {
            if (!ends.current.has(id) || ends.current.get(id) === end) continue;
            clearTimeout(waiting.current.get(id));
            waiting.current.set(id, setTimeout(() => { waiting.current.delete(id); ask.current(); }, FOLDERS_AFTER_MS));
        }
        ends.current = now;
    }, [ids, printed]);
    useEffect(() => { const all = waiting.current; return () => { for (const timer of all.values()) clearTimeout(timer); all.clear(); }; }, []);
    return folders;
}
