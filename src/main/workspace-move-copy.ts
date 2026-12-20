/**
 * MOVE WORKSPACE, THE COPY (Tynn #1133). Stubs: the tests come first.
 */

export interface FileDigest { readonly size: number; readonly hash: string; readonly sampled: boolean }

export interface TreeManifest {
    readonly files: number;
    readonly dirs: number;
    readonly links: number;
    readonly bytes: number;
    readonly skipped: readonly string[];
    readonly gitMarkers: readonly string[];
    readonly entries: ReadonlyMap<string, FileDigest>;
    readonly linkTargets: ReadonlyMap<string, string>;
}

export interface CopyTreeOptions {
    readonly caseInsensitive?: boolean;
    readonly onProgress?: (progress: { readonly files: number; readonly bytes: number }) => void;
    readonly beforeFile?: (rel: string) => void | Promise<void>;
    readonly sampleOver?: number;
    readonly concurrency?: number;
}

const todo = (): never => { throw new Error('not built yet (Tynn #1133)'); };

export async function copyTree(_source: string, _target: string, _options: CopyTreeOptions = {}): Promise<TreeManifest> { return todo(); }
export async function verifyTree(_manifest: TreeManifest, _target: string, _options: Pick<CopyTreeOptions, 'caseInsensitive'> = {}): Promise<{ ok: true } | { ok: false; reason: string }> { return todo(); }
export async function removeTreeNoFollow(_path: string): Promise<void> { return todo(); }
