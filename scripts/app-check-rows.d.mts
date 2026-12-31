export interface AppCheck { readonly path: string; readonly linux: boolean; readonly windows: boolean }
export function isAppCheck(path: string): boolean;
export function withoutComments(path: string, text: string): string;
export function reached(text: string, scripts: ReadonlyMap<string, string>): Set<string>;
export function allScripts(root?: string): Map<string, string>;
export function wholeRun(system: 'linux' | 'windows', root?: string): string;
export function appChecks(root?: string): AppCheck[];
