import { useEffect, useState } from 'react';
import type { FilesWaiting } from '../core/unsaved-files.js';
import type { GenieBridge } from './bridge.js';

/** The files windows that stay open because a document in them is not saved (Tynn #1312). */
export function useFilesWaiting(filesWindows: GenieBridge['files']['windows']): readonly FilesWaiting[] {
    const [waiting, setWaiting] = useState<readonly FilesWaiting[]>([]);
    useEffect(() => {
        if (!filesWindows) { setWaiting([]); return; }
        let live = true, told = false;
        const off = filesWindows.unsaved.onWaiting((w) => { told = true; setWaiting(w); });
        filesWindows.unsaved.waiting().then((w) => { if (live && !told) setWaiting(w); })
            .catch((error: unknown) => console.error('[files] Could not read which files windows wait; waiting for the next update.', error));
        return () => { live = false; off(); };
    }, [filesWindows]);
    return waiting;
}
