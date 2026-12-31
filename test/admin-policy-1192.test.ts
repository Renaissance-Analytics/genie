import { describe, expect, it } from 'vitest';
import { administratorsPolicy, holding, NO_POLICY, policyPlaces, type PolicyPorts } from '../src/main/admin-policy.js';

/** TYNN #1192: what an administrator can say about plugins and about commands in the files of skills. Read only. */
const CONFIG = '/person/.claude';
const TRUE = JSON.stringify({ allowModsToOverrideDenyRules: true });
const gone = (code = 'ENOENT') => Object.assign(new Error(code), { code });

/** A machine with nothing but what is given: files by path, folders by their names, programs by their arguments. */
function machine(platform: NodeJS.Platform, has: { files?: Record<string, string | Error>; folders?: Record<string, string[] | Error>; run?: (args: readonly string[]) => string } = {}) {
    const read: string[] = [], ran: string[] = [];
    const of = <T>(all: Record<string, T | Error> | undefined, path: string): T => { const found = all?.[path] ?? gone(); if (found instanceof Error) throw found; return found; };
    const ports: PolicyPorts = {
        platform,
        readFile: async (path) => { read.push(path); return of(has.files, path); },
        readdir: async (path) => of(has.folders, path),
        run: async (program, args) => { ran.push(`${program} ${args.join(' ')}`); if (!has.run) throw new Error('exit 1'); return has.run(args); },
    };
    const policy = () => administratorsPolicy(CONFIG, ports);
    return { ports, read, ran, policy, look: async () => (await policy()).override, shell: async () => (await policy()).shell };
}
const HIVES = ['HKLM', 'HKCU'] as const;
const LONG = { HKLM: 'HKEY_LOCAL_MACHINE', HKCU: 'HKEY_CURRENT_USER' };
/** What `reg query` prints. */
const registry = (settings: Partial<Record<'HKLM' | 'HKCU', string | null>>) => (args: readonly string[]): string => {
    const [hive, ...path] = args[1]!.split('\\') as ['HKLM' | 'HKCU', ...string[]], at = `${LONG[hive]}\\${path.join('\\')}`;
    if (path.at(-1) === 'Policies') return `\r\n${at}\\Microsoft\r\n${hive in settings ? `${at}\\ClaudeCode\r\n` : ''}`;
    const value = settings[hive];
    if (value === undefined || value === null) throw new Error('exit 1');
    return `\r\n${at}\r\n    Settings    REG_SZ    ${value}\r\n\r\n`;
};

const FILES = (['linux', 'darwin', 'win32'] as const).flatMap((platform) => policyPlaces(platform, CONFIG).filter(({ kind }) => kind === 'file').map(({ where }) => [platform, where] as const));
const FOLDERS = (['linux', 'darwin', 'win32'] as const).flatMap((platform) => policyPlaces(platform, CONFIG).filter(({ kind }) => kind === 'folder').map(({ where }) => [platform, where] as const));

describe('a file of an administrator’s with nothing in it', () => {
    it.each(FILES)('on %s, the file %s: could not be read', async (platform, where) => {
        for (const text of ['', ' ']) expect(await machine(platform, { files: { [where]: text }, ...(platform === 'win32' ? { run: registry({}) } : {}) }).policy()).toEqual({ override: where, shell: { where, unread: true }, bypass: where });
    });
});

describe('the administrator’s override', () => {
    it('the places, on each system', () => {
        const of = (platform: NodeJS.Platform) => policyPlaces(platform, CONFIG).map(({ kind, where }) => `${kind} ${where}`);
        expect(of('linux')).toEqual([
            'file /etc/claude-code/managed-settings.json', 'folder /etc/claude-code/managed-settings.d',
            'file /mnt/c/Program Files/ClaudeCode/managed-settings.json', 'folder /mnt/c/Program Files/ClaudeCode/managed-settings.d',
            'file /person/.claude/remote-settings.json',
        ]);
        expect(of('darwin').slice(0, 2)).toEqual(['file /Library/Application Support/ClaudeCode/managed-settings.json', 'folder /Library/Application Support/ClaudeCode/managed-settings.d']);
        expect(of('darwin')).toContain('preferences /Library/Managed Preferences/com.anthropic.claudecode.plist');
        expect(of('darwin').filter((p) => p.startsWith('preferences '))).toHaveLength(2);
        expect(of('win32')).toEqual([
            'file C:/Program Files/ClaudeCode/managed-settings.json', 'folder C:/Program Files/ClaudeCode/managed-settings.d',
            'registry HKLM', 'registry HKCU', 'file /person/.claude/remote-settings.json',
        ]);
    });

    it.each(['linux', 'darwin'] as const)('none of them there on %s: not set', async (platform) => {
        expect(await machine(platform).look()).toBeNull();
    });

    it.each(FILES)('on %s, the file %s', async (platform, where) => {
        const run = platform === 'win32' ? registry({}) : undefined;
        const look = (text: string | Error) => machine(platform, { files: { [where]: text }, ...(run ? { run } : {}) }).look();
        expect(await look(TRUE)).toBe(where);
        expect(await look(`\uFEFF${JSON.stringify({ settings: { allowModsToOverrideDenyRules: true } })}`)).toBe(where);
        expect(await look(JSON.stringify({ allowModsToOverrideDenyRules: false, other: 1 }))).toBeNull();
        expect(await look('{}')).toBeNull();
        // There, and not readable; and one that a program is to say.
        expect(await look('{ not json')).toBe(where);
        expect(await look(gone('EACCES'))).toBe(where);
        expect(await look(JSON.stringify({ policyHelper: { path: '/a/b' } }))).toBe(where);
        expect(await look(JSON.stringify({ allowModsToOverrideDenyRules: 'yes' }))).toBe(where);
    });

    it.each(FOLDERS)('on %s, each file in %s', async (platform, where) => {
        const run = platform === 'win32' ? { run: registry({}) } : {};
        const look = (names: string[] | Error, files: Record<string, string | Error> = {}) => machine(platform, { folders: { [where]: names }, files, ...run }).look();
        expect(await look(['a.json', 'b.json'], { [`${where}/a.json`]: '{}', [`${where}/b.json`]: TRUE })).toBe(`${where}/b.json`);
        expect(await look(['a.json', 'notes.txt'], { [`${where}/a.json`]: '{}', [`${where}/notes.txt`]: TRUE })).toBeNull();
        expect(await look(gone('EACCES'))).toBe(where);
    });

    it.each(HIVES)('on Windows, the registry under %s', async (hive) => {
        const look = (value: string | null) => machine('win32', { run: registry({ [hive]: value }) }).look();
        expect(await look(TRUE)).toContain(hive);
        expect(await look('{"allowModsToOverrideDenyRules":false}')).toBeNull();
        expect(await look('{ not json')).toContain(hive);
        // The key is there, and its values cannot be read.
        expect(await look(null)).toContain(hive);
        expect(await machine('win32', { run: registry({}) }).look()).toBeNull();
        // Nothing at all can be read of it.
        expect(await machine('win32').look()).toContain('HKLM');
        // A person without any policies has no such key.
        const bare = (args: readonly string[]): string => { if (args[1]!.endsWith('Policies')) throw new Error('exit 1'); return `\r\n${args[1]}\\Microsoft\r\n`; };
        expect(await machine('win32', { run: bare }).look()).toBeNull();
    });

    it('on macOS, the managed preferences, by the system’s own reader', async () => {
        for (const { where } of policyPlaces('darwin', CONFIG).filter(({ kind }) => kind === 'preferences')) {
            const look = (run?: () => string) => { const m = machine('darwin', { files: { [where]: 'bplist00' }, ...(run ? { run } : {}) }); return m.look().then((found) => ({ found, ran: m.ran })); };
            const { found, ran } = await look(() => TRUE);
            expect([found, ran]).toEqual([where, [`/usr/bin/plutil -convert json -o - ${where}`]]);
            expect((await look(() => '{}')).found).toBeNull();
            expect((await look()).found).toBe(where);
        }
    });

    describe('what it says about commands in the files of skills', () => {
        const SAID = [false, null, 'yes', 0, {}], of = (value: unknown) => JSON.stringify({ disableSkillShellExecution: value });

        it.each(['linux', 'darwin'] as const)('nothing there on %s: not set', async (platform) => {
            expect(await machine(platform).policy()).toEqual({ override: null, shell: null });
        });

        it.each(FILES)('for skills on %s, the file %s', async (platform, where) => {
            const run = platform === 'win32' ? { run: registry({}) } : {};
            const look = (text: string | Error) => machine(platform, { files: { [where]: text }, ...run }).shell();
            for (const value of SAID) expect(await look(of(value)), String(value)).toEqual({ where, unread: false });
            expect(await look(JSON.stringify({ settings: { disableSkillShellExecution: false } }))).toEqual({ where, unread: false });
            expect(await look(of(true))).toBeNull();
            expect(await look('{}')).toBeNull();
            for (const text of ['{ not json', gone('EACCES'), JSON.stringify({ policyHelper: { path: '/a/b' } })]) expect(await look(text)).toEqual({ where, unread: true });
            // One does not speak for the other.
            expect(await look(TRUE)).toBeNull();
            expect(await machine(platform, { files: { [where]: of(false) }, ...run }).look()).toBeNull();
        });

        it.each(FOLDERS)('for skills on %s, each file in %s', async (platform, where) => {
            const run = platform === 'win32' ? { run: registry({}) } : {};
            const look = (names: string[] | Error, files: Record<string, string | Error> = {}) => machine(platform, { folders: { [where]: names }, files, ...run }).shell();
            for (const value of SAID) expect(await look(['a.json', 'b.json'], { [`${where}/a.json`]: of(true), [`${where}/b.json`]: of(value) }), String(value)).toEqual({ where: `${where}/b.json`, unread: false });
            expect(await look(['a.json', 'notes.txt'], { [`${where}/a.json`]: of(true), [`${where}/notes.txt`]: of(false) })).toBeNull();
            expect(await look(['a.json'], { [`${where}/a.json`]: gone('EACCES') })).toEqual({ where: `${where}/a.json`, unread: true });
            expect(await look(gone('EACCES'))).toEqual({ where, unread: true });
        });

        it.each(HIVES)('for skills on Windows, the registry under %s', async (hive) => {
            const look = (value: string | null) => machine('win32', { run: registry({ [hive]: value }) }).shell(), where = `${hive}\\SOFTWARE\\Policies\\ClaudeCode`;
            for (const value of SAID) expect(await look(of(value)), String(value)).toEqual({ where, unread: false });
            expect(await look(of(true))).toBeNull();
            expect(await look('{ not json')).toEqual({ where, unread: true });
            expect(await look(null)).toEqual({ where, unread: true });
            expect(await machine('win32', { run: registry({}) }).shell()).toBeNull();
            expect(await machine('win32').shell()).toMatchObject({ unread: true });
        });

        it('for skills on macOS, the managed preferences', async () => {
            for (const { where } of policyPlaces('darwin', CONFIG).filter(({ kind }) => kind === 'preferences')) {
                const look = (run?: () => string) => machine('darwin', { files: { [where]: 'bplist00' }, ...(run ? { run } : {}) }).shell();
                for (const value of SAID) expect(await look(() => of(value)), String(value)).toEqual({ where, unread: false });
                expect(await look(() => of(true))).toBeNull();
                expect(await look()).toEqual({ where, unread: true });
            }
        });

        it('a place that says it is named before one that could not be read', async () => {
            const [first, last] = [policyPlaces('linux', CONFIG)[0]!.where, policyPlaces('linux', CONFIG).at(-1)!.where];
            expect(await machine('linux', { files: { [first]: '{ not json', [last]: of(false) } }).shell()).toEqual({ where: last, unread: false });
        });
    });

    it.each(FILES)('whether an agent may work without questions on %s, the file %s', async (platform, where) => {
        const look = async (text: string | Error) => (await machine(platform, { files: { [where]: text }, ...(platform === 'win32' ? { run: registry({}) } : {}) }).policy()).bypass;
        expect(await look(JSON.stringify({ permissions: { disableBypassPermissionsMode: 'disable' } }))).toBe(where);
        for (const text of ['{ not json', gone('EACCES')]) expect(await look(text)).toBe(where);
        for (const text of ['{}', JSON.stringify({ permissions: { disableBypassPermissionsMode: 'allow' } }), gone()]) expect(await look(text)).toBeUndefined();
    });

    it.each(HIVES)('whether an agent may work without questions on Windows, the registry under %s', async (hive) => {
        expect((await machine('win32', { run: registry({ [hive]: JSON.stringify({ permissions: { disableBypassPermissionsMode: 'disable' } }) }) }).policy()).bypass).toContain(hive);
    });

    it.each(['allowModsToOverrideDenyRules', 'disableSkillShellExecution', 'policyHelper', 'disableBypassPermissionsMode'])('a settings text inside another that is broken and has %s in it counts as one that could not be read', async (name) => {
        const { where } = policyPlaces('linux', CONFIG)[0]!;
        const policy = (inner: string, of: (text: string) => unknown = (text) => ({ settings: text })) => machine('linux', { files: { [where]: JSON.stringify(of(inner)) } }).policy();
        const unread = { override: where, shell: { where, unread: true }, bypass: where };
        expect(await policy(`{"${name}": tr`)).toEqual(unread);
        expect(await policy(`  {"a": {"${name}":`, (text) => ({ list: [{ deep: text }] }))).toEqual(unread);
        // Controls: broken with none of the names in it, the name in words that are no settings, and a text that can be read.
        expect(await policy('{not settings')).toEqual(NO_POLICY);
        expect(await policy(`Set ${name} in {settings`)).toEqual(NO_POLICY);
        expect(await policy('{"other": 1}')).toEqual(NO_POLICY);
    });

    it('both are answered from one reading of each place', async () => {
        for (const platform of ['linux', 'darwin', 'win32'] as const) {
            const m = machine(platform, platform === 'win32' ? { run: registry({}) } : {});
            await m.policy();
            expect([new Set(m.read).size, new Set(m.ran).size]).toEqual([m.read.length, m.ran.length]);
        }
    });

    it('a good reading holds for a minute, one that failed is made again at once, and two at once are one', async () => {
        let calls = 0, fails = true, at = 0;
        const read = holding(async (_program, args) => { calls++; await Promise.resolve(); if (fails) throw new Error('exit 1'); return args.join(' '); }, () => at);
        for (const n of [1, 2]) { await expect(read('reg', ['a'])).rejects.toThrow('exit 1'); expect(calls).toBe(n); }
        await Promise.allSettled([read('reg', ['a']), read('reg', ['a'])]);
        expect(calls).toBe(3);
        fails = false;
        expect(await read('reg', ['a'])).toBe('a');
        at = 59_999; expect([await read('reg', ['a']), calls]).toEqual(['a', 4]);
        at = 60_000; expect([await read('reg', ['a']), calls]).toEqual(['a', 5]);
        expect([await read('reg', ['b']), calls]).toEqual(['b', 6]);
    });

    it('reads no file with a sign-in in it', async () => {
        for (const platform of ['linux', 'darwin', 'win32'] as const) {
            const m = machine(platform, platform === 'win32' ? { run: registry({}) } : {});
            await m.look();
            expect(m.read.length).toBeGreaterThan(1);
            expect(m.read.filter((p) => /credential|\.claude\.json/i.test(p))).toEqual([]);
        }
    });
});
