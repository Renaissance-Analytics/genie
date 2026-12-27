import type { ComposerView } from '../core/php-composer.js';
import type { Fetched } from './php-versions.js';
import type { InstallOutcome } from './toolchain-ops.js';
import type { CommandRunner } from './toolchain-prober.js';

/** STUB (red, Tynn #1396): nothing is installed, kept new or named. */
export interface ComposerFs {
    exists(path: string): boolean;
    isFile(path: string): boolean;
    list(dir: string): string[];
    readText(path: string): string | null;
    readBytes(path: string): Uint8Array | null;
    writeBytes(path: string, bytes: Uint8Array): void;
    makeRunnable(path: string): void;
    mkdirp(dir: string): void;
    rename(from: string, to: string): void;
    removeTree(path: string): void;
}
export interface ComposerPorts {
    readonly platform: 'win32' | 'linux' | 'darwin';
    readonly toolchainDir: string;
    readonly home: string;
    readonly fs: ComposerFs;
    readonly key?: string;
    path(): string;
    id(): string;
    readonly run: CommandRunner;
    fetchText(url: string): Promise<Fetched<string>>;
    fetchBytes(url: string): Promise<Fetched<Uint8Array>>;
    starter(): Uint8Array | null;
    phpByGenie(): boolean;
    changeFile(path: string, change: (before: string) => string | null): Promise<boolean>;
    readonly progress?: (step: string | null) => void;
    readonly log?: (line: string) => void;
}
export interface ComposerPass { readonly changed: boolean; readonly version: string | null; readonly reason?: string }
export type AliasOutcome = { readonly kind: 'removed'; readonly copy: string } | { readonly kind: 'refused'; readonly reason: string };
export class GenieComposer {
    constructor(_ports: ComposerPorts) {}
    version(): string | null { return null; }
    async view(): Promise<ComposerView> { return { version: null, newest: null, others: [], aliases: [] }; }
    async install(_consent: boolean): Promise<InstallOutcome> { return { kind: 'refused', reason: 'not here' }; }
    async pass(): Promise<ComposerPass> { return { changed: false, version: null }; }
    async removeAlias(_file: string, _text: string, _consent: boolean): Promise<AliasOutcome> { return { kind: 'refused', reason: 'not here' }; }
}
export function composerStarterPath(_options: { platform?: NodeJS.Platform; resources?: readonly (string | undefined)[]; devRoot?: string; exists?: (path: string) => boolean } = {}): string | null { return null; }
