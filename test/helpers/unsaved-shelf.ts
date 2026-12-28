import { UnsavedShelf, type UnsavedEdit, type UnsavedPlace } from '../../src/core/unsaved-shelf.js';
import type { UnsavedFilesPort } from '../../src/renderer/kept-files.js';

/** Goes on when Genie opens again, as a clock does. */
let n = 0;

/** This device's shelf and the port a window has on it. `disk`: what is written down; `again`: Genie opens again with that. */
export function shelfRig(disk = new Map<string, UnsavedEdit>()) {
    const refuses = { now: false };
    const shelf = new UnsavedShelf([...disk.values()], {
        write: (edit) => { if (refuses.now) return false; disk.set(edit.id, edit); return true; },
        remove: (id) => { disk.delete(id); },
    }, { newId: () => `edit-${(n += 1)}`, now: () => (n += 1) });
    const free = new Set<(at: UnsavedPlace) => void>();
    const kept: UnsavedFilesPort = {
        take: (at, panel, which) => structuredClone(shelf.take(at, panel, which)),
        leave: (at, panel, files) => shelf.leave(at, panel, structuredClone(files)),
        put: async (at, panel, files, gone) => shelf.put(at, panel, structuredClone(files), gone),
        unsaved: async (machine, workspaceId) => shelf.unsaved(machine, workspaceId),
        letGo: async (machine, workspaceId) => { shelf.letGo(machine, workspaceId); },
        notHanded: (at, panel, names) => { shelf.notHanded(at, panel, names); },
        onFree: (l) => { free.add(l); return () => { free.delete(l); }; },
    };
    const onDisk = () => [...disk.values()].map((e) => ({ machine: e.machine, workspaceId: e.workspaceId, path: e.path, text: e.text }));
    return { shelf, kept, disk, onDisk, refuses, tellFree: (at: UnsavedPlace) => { for (const l of free) l(at); }, again: () => shelfRig(new Map(disk)) };
}
