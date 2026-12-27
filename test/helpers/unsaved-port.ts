import type { FilesWaiting, UnsavedFile } from '../../src/core/unsaved-files.js';
import { FilesWindows } from '../../src/main/files-windows.js';
import type { GenieBridge } from '../../src/renderer/bridge.js';

export type FilesWindowsPort = NonNullable<GenieBridge['files']['windows']>;

/** One machine's files windows, and the port each window has on them, wired as main.ts wires it. */
export function filesWindowsRig() {
    const left = new Set<(id: string) => void>(), asked = new Set<(id: string) => void>();
    const closed: string[] = [];
    const main: FilesWindows = new FilesWindows({ openWindow: () => {}, closeWindow: (route) => closed.push(route) });
    const unsaved: FilesWindowsPort['unsaved'] = {
        leave: (id: string, files: readonly UnsavedFile[]) => main.leave(id, structuredClone(files)),
        take: (id) => structuredClone(main.take(id)),
        onLeft: (l) => { left.add(l); return () => { left.delete(l); }; },
        hold: (id, paths) => main.hold(id, paths),
        onAsked: (l) => { asked.add(l); return () => { asked.delete(l); }; },
        stay: (id) => main.stay(id),
        waiting: async () => main.waiting(),
        onWaiting: (l: (w: readonly FilesWaiting[]) => void) => main.onWaiting(l),
    };
    const port: FilesWindowsPort = { popOut: async (id) => main.popOut(id), bringBack: async (id) => main.bringBack(id), list: async () => main.list(), onChange: (l) => main.onChange(l), unsaved };
    return { main, port, closed, tellLeft: (id: string) => { for (const l of left) l(id); }, ask: (id: string) => { for (const l of asked) l(id); } };
}
