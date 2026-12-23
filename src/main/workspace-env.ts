import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDotEnv } from '../core/dotenv.js';
import type { EnvValues } from '../core/secret-scan.js';

/**
 * A WORKSPACE'S ENV, FOR THE SECRET SCAN (Tynn #865): what Genie gives its shells, and each `.env` file in its folders and
 * their `repos/`. A file that is there and cannot be read is an error, never an empty answer: the scan must not pass
 * because it could not look.
 */
export interface EnvFs {
    list(dir: string): Promise<readonly { readonly name: string; readonly folder: boolean }[]>;
    read(file: string): Promise<string>;
}

const nodeFs: EnvFs = {
    list: async (dir) => (await readdir(dir, { withFileTypes: true })).map((e) => ({ name: e.name, folder: e.isDirectory() })),
    read: (file) => readFile(file, 'utf8'),
};
const isGone = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as { code?: string }).code ?? '');
const isEnvFile = (name: string): boolean => /^\.env(?:\..+)?$/.test(name) && !/\.(?:example|sample|template|dist)$/.test(name);

export async function workspaceEnv(vars: Readonly<Record<string, string>>, dirs: readonly string[], fs: EnvFs = nodeFs): Promise<EnvValues> {
    const list = async (dir: string): ReturnType<EnvFs['list']> => {
        try { return await fs.list(dir); } catch (error) { if (isGone(error)) return []; throw error; }
    };
    const folders = new Set(dirs);
    for (const dir of dirs) for (const repo of await list(join(dir, 'repos'))) folders.add(join(dir, 'repos', repo.name));
    const out: [string, string][] = Object.entries(vars);
    for (const dir of folders) {
        for (const file of await list(dir)) {
            if (file.folder || !isEnvFile(file.name)) continue;
            try { out.push(...parseDotEnv(await fs.read(join(dir, file.name)))); } catch (error) { if (!isGone(error)) throw error; }
        }
    }
    return out;
}
