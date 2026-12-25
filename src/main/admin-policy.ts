import { readdir, readFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { absent } from './real-place.js';
import { execFileText } from './toolchain-runner.js';

/**
 * WHAT AN ADMINISTRATOR SAYS ABOUT A SESSION'S RULES (Tynn #1192), in three of Claude Code's settings:
 * `allowModsToOverrideDenyRules`, `disableSkillShellExecution` and `disableBypassPermissionsMode`. Genie reads it itself: only these
 * places, only to read, and none that holds a sign-in. It is read at each start and with each look at the plugins.
 *
 * What is there and cannot be read counts as each of them, and so does a policy that a program is to give (`policyHelper`): Genie does not
 * run it. What is not there says nothing.
 */
const OVERRIDE = 'allowModsToOverrideDenyRules', SHELL = 'disableSkillShellExecution', HELPER = 'policyHelper', BYPASS = 'disableBypassPermissionsMode';

/** The place of each, or `null`. `unread`: it is there, and what it says could not be read. */
export interface AdministratorsPolicy { readonly override: string | null; readonly shell: { readonly where: string; readonly unread: boolean } | null; /** Where the mode without questions is switched off. */ readonly bypass?: string }
export const NO_POLICY: AdministratorsPolicy = { override: null, shell: null };

export interface PolicyPlace { readonly kind: 'file' | 'folder' | 'registry' | 'preferences'; readonly where: string }

const managed = (folder: string): PolicyPlace[] => [{ kind: 'file', where: `${folder}/managed-settings.json` }, { kind: 'folder', where: `${folder}/managed-settings.d` }];
const preferences = (folder: string): PolicyPlace => ({ kind: 'preferences', where: `${folder}/com.anthropic.claudecode.plist` });
const personsName = (): string => { try { return userInfo().username; } catch { return ''; } };

const PLACES: Partial<Record<NodeJS.Platform, () => PolicyPlace[]>> = {
    // The second pair is Windows', from a Linux that runs in it.
    linux: () => [...managed('/etc/claude-code'), ...managed('/mnt/c/Program Files/ClaudeCode')],
    darwin: () => [...managed('/Library/Application Support/ClaudeCode'), preferences('/Library/Managed Preferences'), preferences(`/Library/Managed Preferences/${personsName()}`)],
    win32: () => [...managed('C:/Program Files/ClaudeCode'), { kind: 'registry', where: 'HKLM' }, { kind: 'registry', where: 'HKCU' }],
};

/** `configDir`: the account's folder, where Claude Code keeps what its server last sent. */
export const policyPlaces = (platform: NodeJS.Platform, configDir: string): PolicyPlace[] => [...(PLACES[platform]?.() ?? []), { kind: 'file', where: `${configDir.replace(/[\\/]+$/, '')}/remote-settings.json` }];

export interface PolicyPorts {
    readonly platform: NodeJS.Platform;
    readFile(path: string): Promise<string>;
    readdir(path: string): Promise<string[]>;
    /** Its output; rejects when it fails. */
    run(program: string, args: readonly string[]): Promise<string>;
}

type Word = 'override' | 'shell' | 'bypass' | 'unread';
type Said = ReadonlySet<Word>;
const NOTHING: Said = new Set(), UNREAD: Said = new Set(['unread'] as const);

/**
 * What is said anywhere in there; a text that is itself a settings file is read too. One that begins as such a file, is broken and has one
 * of the names in it could not be read; any other text says nothing.
 */
function says(value: unknown): Said {
    if (typeof value === 'string') { try { return /^\s*\{/.test(value) ? says(JSON.parse(value)) : NOTHING; } catch { return [OVERRIDE, SHELL, HELPER, BYPASS].some((name) => value.includes(name)) ? UNREAD : NOTHING; } }
    if (typeof value !== 'object' || value === null) return NOTHING;
    return new Set(Object.entries(value).flatMap(([key, of]): Word[] => {
        if (key === OVERRIDE) return of !== false ? ['override'] : [];
        if (key === SHELL) return of !== true ? ['shell'] : [];
        if (key === BYPASS) return of === 'disable' ? ['bypass'] : [];
        if (key === HELPER) return of !== null ? ['unread'] : [];
        return [...says(of)];
    }));
}
const textSays = (text: string): Said => says(JSON.parse(text.replace(/^\uFEFF/, '')));

async function fileSays(path: string, ports: PolicyPorts): Promise<Said> {
    try { return textSays(await ports.readFile(path)); } catch (e) { return absent(e) ? NOTHING : UNREAD; }
}

const POLICIES = 'SOFTWARE\\Policies';
/** A `reg query` that fails does not say why, so whether a key is there is read from the one above it. */
async function registrySays(hive: string, ports: PolicyPorts): Promise<Said> {
    const query = (key: string): Promise<string | null> => ports.run(`${process.env['SystemRoot'] ?? 'C:\\Windows'}\\System32\\reg.exe`, ['query', `${hive}\\${key}`]).catch(() => null);
    const has = (listed: string, name: string): boolean => listed.split(/\r?\n/).some((line) => line.trim().toLowerCase().endsWith(`\\${name.toLowerCase()}`));
    const policies = await query(POLICIES);
    if (policies === null) { const above = await query('SOFTWARE'); return above === null || has(above, 'Policies') ? UNREAD : NOTHING; }
    if (!has(policies, 'ClaudeCode')) return NOTHING;
    const values = await query(`${POLICIES}\\ClaudeCode`);
    if (values === null) return UNREAD;
    const settings = /(?:^|\n) +Settings +REG_\w+ +([\s\S]*?)(?=\r?\n +\S.* REG_|\r?\nHKEY_|\s*$)/i.exec(values)?.[1];
    if (settings === undefined) return NOTHING;
    try { return textSays(settings); } catch { return UNREAD; }
}

async function placeSays({ kind, where }: PolicyPlace, ports: PolicyPorts): Promise<{ where: string; said: Said }[]> {
    if (kind === 'file') return [{ where, said: await fileSays(where, ports) }];
    if (kind === 'registry') return [{ where: `${where}\\${POLICIES}\\ClaudeCode`, said: await registrySays(where, ports) }];
    if (kind === 'preferences') {
        try { await ports.readFile(where); } catch (e) { return [{ where, said: absent(e) ? NOTHING : UNREAD }]; }
        try { return [{ where, said: textSays(await ports.run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', where])) }]; } catch { return [{ where, said: UNREAD }]; }
    }
    let names: string[];
    try { names = await ports.readdir(where); } catch (e) { return [{ where, said: absent(e) ? NOTHING : UNREAD }]; }
    return Promise.all(names.filter((n) => n.toLowerCase().endsWith('.json')).sort().map(async (n) => ({ where: `${where}/${n}`, said: await fileSays(`${where}/${n}`, ports) })));
}

/** How long one good reading of the registry holds: each one starts a program, and Claude Code itself reads it every half hour. */
const REGISTRY_HOLDS_MS = 60_000;
type Run = PolicyPorts['run'];
export function holding(run: Run, now: () => number = Date.now): Run {
    const held = new Map<string, { readonly at: number; readonly output: Promise<string> }>();
    return (program, args) => {
        const key = args.join(' '), last = held.get(key);
        if (last && now() - last.at < REGISTRY_HOLDS_MS) return last.output;
        const output = run(program, args);
        held.set(key, { at: now(), output });
        // One that failed would refuse each start for that long.
        output.catch(() => { if (held.get(key)?.output === output) held.delete(key); });
        return output;
    };
}
const real: PolicyPorts = {
    platform: process.platform,
    readFile: (path) => readFile(path, 'utf8'),
    readdir: (path) => readdir(path),
    run: holding((program, args) => execFileText(program, args, { timeoutMs: 10_000 })),
};

/** Each place is read once. */
export async function administratorsPolicy(configDir: string, ports: PolicyPorts = real): Promise<AdministratorsPolicy> {
    const all = (await Promise.all(policyPlaces(ports.platform, configDir).map((place) => placeSays(place, ports)))).flat();
    const override = all.find(({ said }) => said.has('override') || said.has('unread'));
    const bypass = all.find(({ said }) => said.has('bypass') || said.has('unread'));
    const shell = all.find(({ said }) => said.has('shell')), unread = all.find(({ said }) => said.has('unread'));
    return { override: override?.where ?? null, shell: shell ? { where: shell.where, unread: false } : unread ? { where: unread.where, unread: true } : null, ...(bypass ? { bypass: bypass.where } : {}) };
}
