import { useCallback, useEffect, useRef, useState } from 'react';
import { beganToRun, noticeStays, withNotice, type DockNotice } from '../core/dock.js';

/** How long the dock's notice stands when there is nothing to do about it. */
export const DOCK_NOTICE_MS = 8_000;

const without = (all: readonly DockNotice[], is: (notice: DockNotice) => boolean) => (all.some(is) ? all.filter((n) => !is(n)) : all);

/** The dock's notices (§4.4), one shown at a time: a handoff goes by itself, one that a person has to act on stays until it is put away or over. */
export function useDockNotices(agents: readonly { readonly id: string; readonly state: string }[]): { notice: DockNotice | null; say: (next: DockNotice) => void; over: (is: (notice: DockNotice) => boolean) => void } {
    const [all, setAll] = useState<readonly DockNotice[]>([]);
    const say = useCallback((next: DockNotice) => setAll((now) => withNotice(now, next)), []);
    const over = useCallback((is: (notice: DockNotice) => boolean) => setAll((now) => without(now, is)), []);
    const notice = all.at(-1) ?? null;
    // One at a time only passes. Its time starts when it is said, also when one that stays comes in front of it.
    const passing = all.find((n) => !noticeStays(n)) ?? null;
    useEffect(() => {
        if (!passing) return;
        const t = setTimeout(() => over((n) => n === passing), DOCK_NOTICE_MS);
        return () => clearTimeout(t);
    }, [passing, over]);
    // A held Start's notice (Tynn #1159) goes the moment its agent runs, and so does that of an answer that waits for it (Tynn #1771).
    useEffect(() => { over((n) => (n.kind === 'held' || n.kind === 'kept') && agents.some((a) => a.id === n.agentId && a.state !== 'stopped')); }, [notice, agents, over]);
    const before = useRef<ReadonlyMap<string, string>>(new Map());
    useEffect(() => {
        const began = agents.filter((a) => beganToRun(before.current.get(a.id), a.state)).map((a) => a.id);
        before.current = new Map(agents.map((a) => [a.id, a.state]));
        if (began.length > 0) over((n) => n.kind === 'refused' && n.agentId !== undefined && began.includes(n.agentId));
    }, [agents, over]);
    return { notice, say, over };
}
