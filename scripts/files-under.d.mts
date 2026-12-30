export interface FileUnder { readonly path: string; readonly name: string; readonly file: boolean }
export interface WalkOptions {
    /** Of its path under the start, with `/`: a file or folder that is left out, with all that is in it. */
    readonly skip?: (name: string) => boolean;
    /** How many levels of folders below the start are gone into. */
    readonly depth?: number;
    readonly list?: (dir: string) => readonly { readonly name: string; isDirectory(): boolean; isFile(): boolean }[];
}
export function filesUnder(start: string, options?: WalkOptions): Generator<FileUnder>;
export function unlessGone<T>(read: () => T): T | null;
