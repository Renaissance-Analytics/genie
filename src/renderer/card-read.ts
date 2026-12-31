import { createContext } from 'react';

/** How far the person has read one of the bottom-left cards (read-down.ts). */
export interface CardRead {
    /** Something above its answers has not been in view: they are held. */
    readonly unread: boolean;
    /** One view further down. */
    readonly onward: () => void;
}
export const CardReadContext = createContext<CardRead>({ unread: false, onward: () => {} });
