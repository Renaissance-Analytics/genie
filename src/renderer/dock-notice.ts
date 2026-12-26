import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { noticeStays, type DockNotice } from '../core/dock.js';

/** How long the dock's notice stands when there is nothing to do about it. */
export const DOCK_NOTICE_MS = 8_000;

/** The dock's notice (§4.4): a handoff goes by itself, one that a person has to act on stays until it is put away or over. */
export function useDockNotice(): [DockNotice | null, Dispatch<SetStateAction<DockNotice | null>>] {
    const [notice, setNotice] = useState<DockNotice | null>(null);
    useEffect(() => {
        if (!notice || noticeStays(notice)) return;
        const t = setTimeout(() => setNotice(null), DOCK_NOTICE_MS);
        return () => clearTimeout(t);
    }, [notice]);
    return [notice, setNotice];
}

export function useDockNotices(_agents: readonly { readonly id: string; readonly state: string }[]): { notice: DockNotice | null; say: (next: DockNotice) => void; over: (is: (notice: DockNotice) => boolean) => void } {
    const [notice, setNotice] = useDockNotice();
    return { notice, say: setNotice, over: (is) => setNotice((now) => (now !== null && is(now) ? null : now)) };
}
