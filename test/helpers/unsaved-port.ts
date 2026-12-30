import type { FilesWaiting } from '../../src/core/unsaved-files.js';
import { FilesWindows } from '../../src/main/files-windows.js';
import type { GenieBridge } from '../../src/renderer/bridge.js';
import { shelfRig } from './unsaved-shelf.js';

export type FilesWindowsPort = NonNullable<GenieBridge['files']['windows']>;

/** One machine's files windows, and the port each window has on them, wired as main.ts wires it. */
export function filesWindowsRig() {
    const asked = new Set<(id: string) => void>();
    const closed: string[] = [];
    const main: FilesWindows = new FilesWindows({ openWindow: () => {}, closeWindow: (route) => closed.push(route) });
    const unsaved: FilesWindowsPort['unsaved'] = {
        hold: (id, paths) => main.hold(id, paths),
        onAsked: (l) => { asked.add(l); return () => { asked.delete(l); }; },
        stay: (id) => main.stay(id),
        waiting: async () => main.waiting(),
        onWaiting: (l: (w: readonly FilesWaiting[]) => void) => main.onWaiting(l),
    };
    const port: FilesWindowsPort = { popOut: async (id) => main.popOut(id), bringBack: async (id) => main.bringBack(id), list: async () => main.list(), onChange: (l) => main.onChange(l), unsaved };
    return { main, port, closed, ...shelfRig(), ask: (id: string) => { for (const l of asked) l(id); } };
}
