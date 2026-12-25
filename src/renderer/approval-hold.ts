import { createContext } from 'react';

/** How long a request's buttons are off once it is drawn, and every other card's after an answer is pressed. */
export const REST_MS = 500;

/** Which approvals take no answer now (Tynn #1332): the window's own. */
export class ApprovalHold {
    readonly off = (_request: string): boolean => false;
}
export const ApprovalHoldContext = createContext<ApprovalHold | null>(null);
