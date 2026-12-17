export interface CdpFrame { id?: number; result?: any; error?: any; [key: string]: unknown }
export type CdpSend = (method: string, params?: Record<string, unknown>) => Promise<CdpFrame>;
export function callFunctionParams(fn: (...args: any[]) => unknown, args?: unknown[]): {
    functionDeclaration: string; arguments: { value: unknown }[]; returnByValue: true; awaitPromise: true;
};
export function callFunction(send: CdpSend, fn: (...args: any[]) => unknown, args?: unknown[]): Promise<CdpFrame>;
