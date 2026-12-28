import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { removeDotnetVersion, dotnetVersionsRoot, managedDotnet } from '../../src/main/dotnet-versions.js';
import { goVersionsRoot, managedGo, removeGoVersion } from '../../src/main/go-versions.js';
import { javaVersionsRoot, managedJava, removeJavaVersion } from '../../src/main/java-versions.js';
import { managedNode, nodeVersionsRoot, removeNodeVersion } from '../../src/main/node-versions.js';
import { managedPhp, phpVersionsRoot, removePhpVersion, type PhpVersionsFs } from '../../src/main/php-versions.js';
import { managedPython, pythonVersionsRoot, removePythonVersion } from '../../src/main/python-versions.js';
import { managedRuby, removeRubyVersion, rubyVersionsRoot } from '../../src/main/ruby-versions.js';
import { managedRust, removeRustVersion, rustVersionsRoot } from '../../src/main/rust-versions.js';

/** Every language Genie keeps versions of, as it lies on disk: what a removal is held to is one rule for all eight. */
const WIN = process.platform === 'win32';
const platform = WIN ? 'win32' as const : 'linux' as const;
type Answer = { readonly kind: 'removed'; readonly version: string } | { readonly kind: 'refused'; readonly reason: string };
type Lang = 'php' | 'node' | 'python' | 'go' | 'rust' | 'ruby' | 'java' | 'dotnet';
export interface Layout {
    readonly lang: Lang; readonly name: string; readonly version: string; readonly binary: string;
    readonly root: (toolchainDir: string) => string;
    readonly managed: (root: string, fs: PhpVersionsFs) => readonly { readonly version: string }[];
    readonly remove: (version: string, root: string, fs: PhpVersionsFs) => Answer | Promise<Answer>;
}
const none = async (): Promise<{ stdout: string; exitCode: number }> => ({ stdout: '', exitCode: 0 });
export const LAYOUTS: readonly Layout[] = [
    { lang: 'php', name: 'PHP', version: '8.4.27', binary: WIN ? 'php-cgi.exe' : 'php-cgi', root: phpVersionsRoot, managed: (root, fs) => managedPhp({ platform, root, fs }), remove: (v, root, fs) => removePhpVersion(v, [], { platform, root, fs }) },
    { lang: 'node', name: 'Node', version: '24.22.1', binary: WIN ? 'node.exe' : 'bin/node', root: nodeVersionsRoot, managed: (root, fs) => managedNode({ platform, root, fs }), remove: (v, root, fs) => removeNodeVersion(v, { platform, root, fs }) },
    { lang: 'python', name: 'Python', version: '3.14.9', binary: WIN ? 'python.exe' : 'bin/python3', root: pythonVersionsRoot, managed: (root, fs) => managedPython({ platform, root, fs }), remove: (v, root, fs) => removePythonVersion(v, { platform, root, fs }) },
    { lang: 'go', name: 'Go', version: '1.27.3', binary: WIN ? 'bin/go.exe' : 'bin/go', root: goVersionsRoot, managed: (root, fs) => managedGo({ platform, root, fs }), remove: (v, root, fs) => removeGoVersion(v, { platform, root, fs }) },
    { lang: 'rust', name: 'Rust', version: '1.99.1', binary: WIN ? 'bin/rustc.exe' : 'bin/rustc', root: rustVersionsRoot, managed: (root, fs) => managedRust({ platform, root, fs }), remove: (v, root, fs) => removeRustVersion(v, { platform, root, fs }) },
    { lang: 'ruby', name: 'Ruby', version: '4.0.9', binary: WIN ? 'bin/ruby.exe' : 'bin/ruby', root: rubyVersionsRoot, managed: (root, fs) => managedRuby({ platform, root, fs }), remove: (v, root, fs) => removeRubyVersion(v, { platform, root, fs }) },
    { lang: 'java', name: 'Java', version: '25.0.5+8', binary: WIN ? 'bin/java.exe' : 'bin/java', root: javaVersionsRoot, managed: (root, fs) => managedJava({ platform, root, fs }), remove: (v, root, fs) => removeJavaVersion(v, { platform, root, fs }) },
    { lang: 'dotnet', name: '.NET SDK', version: '10.0.402', binary: WIN ? 'dotnet.exe' : 'dotnet', root: dotnetVersionsRoot, managed: (root, fs) => managedDotnet({ platform, root, fs }), remove: (v, root, fs) => removeDotnetVersion(v, { platform, root, fs, run: none }) },
];

/** One version of it on disk: its program, and a cache of `files` files below it, as PHP's opcache keeps one. */
export function putVersion(layout: Layout, toolchainDir: string, files = 0): string {
    const dir = join(layout.root(toolchainDir), layout.version);
    const put = (path: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, 'x'); };
    put(join(dir, layout.binary));
    for (let i = 0; i < files; i += 1) put(join(dir, 'opcache', `d${i % 7}`, `s${i % 31}`, `script-${i}.php.bin`));
    return dir;
}
