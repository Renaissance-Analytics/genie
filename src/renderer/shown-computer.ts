import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { AlertShown } from './use-alerts.js';

/**
 * WHOSE IT IS, IN A WINDOW THAT SWITCHES (Tynn #1438). One window shows this computer and then another, and what was pressed on
 * the first can answer after the switch. What came of a press belongs to the computer it was pressed on: it is kept under that
 * one's address (two can have one name), not shown for the other, and there again when the window is back. A connection made
 * again is the same computer.
 */

/** The computer the window shows, by its address; '' is its own. */
export const ShownComputerContext = createContext('');
export const useShownComputer = (): string => useContext(ShownComputerContext);

/** A state of its own for each computer. The setter goes on setting that of the computer it was handed out for. */
export function useAtComputer<T>(at: string, none: T): [T, (next: T | ((now: T) => T)) => void] {
    const [all, setAll] = useState<ReadonlyMap<string, T>>(() => new Map());
    const set = useCallback((next: T | ((now: T) => T)): void => setAll((was) => {
        const now = was.has(at) ? was.get(at) as T : none;
        const then = typeof next === 'function' ? (next as (now: T) => T)(now) : next;
        return Object.is(then, now) ? was : new Map(was).set(at, then);
    }), [at, none]);
    return [all.has(at) ? all.get(at) as T : none, set];
}

/**
 * Whether something the window holds was read from the computer it shows. After a switch it still holds the one before's until
 * the first answer (use-snapshot.ts), and that says nothing of this one.
 */
export function useReadHere(at: string): (read: object) => boolean {
    const from = useRef(new WeakMap<object, string>());
    return useCallback((read: object): boolean => {
        const first = from.current.get(read);
        if (first === undefined) { from.current.set(read, at); return true; }
        return first === at;
    }, [at]);
}

/**
 * A toast for the computer the window showed when this was handed out. After a switch it names that computer, and carries nothing
 * to press or to be settled by: that would be the other one's. `name` is what the person knows it by.
 */
export function useAlertFrom(show: (toast: AlertShown) => void, at: string, name: string | null): (toast: AlertShown) => void {
    const now = useRef(at);
    useLayoutEffect(() => { now.current = at; }, [at]);
    return useCallback((toast: AlertShown): void => {
        if (now.current === at) { show(toast); return; }
        show({ title: `${at === '' ? 'This computer' : name ?? 'Another computer'}: ${toast.title}`, body: toast.body, ...(toast.color ? { color: toast.color } : {}) });
    }, [show, at, name]);
}
