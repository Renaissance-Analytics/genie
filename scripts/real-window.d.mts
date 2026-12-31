export function screenFor(width: number, height: number, options?: { run?: (args: string[]) => string; win?: boolean; log?: (line: string) => void }): boolean;
interface Page { send(method: string, params?: object): Promise<unknown>; evaluate(fn: () => unknown): Promise<unknown> }
export function sizer(options: { page: Page; main: { evaluate(fn: (...args: never[]) => unknown, ...args: unknown[]): Promise<unknown> }; real: boolean; settle?: (ms: number) => Promise<unknown> }): (width: number, height?: number) => Promise<void>;
