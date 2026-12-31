export interface Screen { width: number; height: number }
export function screenFor(width: number, height: number, options?: { run?: (args: string[]) => string; win?: boolean; log?: (line: string) => void }): Screen | null;
interface Page { send(method: string, params?: object): Promise<unknown>; evaluate(fn: () => unknown): Promise<unknown> }
export interface Size { (width: number, height?: number): Promise<void>; said(): { ok: boolean; words: string } }
export function sizer(options: { page: Page; main: { evaluate(fn: (...args: never[]) => unknown, ...args: unknown[]): Promise<unknown> }; screen: Screen | null; win?: boolean; settle?: (ms: number) => Promise<unknown> }): Size;
