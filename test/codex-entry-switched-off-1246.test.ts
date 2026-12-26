import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CodexSwitchOff } from '../src/core/codex-not-used.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { splitBom, tomlTable } from '../src/main/agent-config-files.js';
import { putBackCodexEntryFor, switchOffCodexEntryFor } from '../src/main/agent-ops-host.js';
import { agentSyncFile } from '../src/main/agent-sync-file.js';
import { CodexConfigOff, type CodexPlace } from '../src/main/codex-config-off.js';
import { putBackIn, switchOffPlan } from '../src/main/codex-config-switch.js';

/**
 * A DAMAGED ENTRY OF A WORKSPACE'S .codex/config.toml IS SWITCHED OFF AND PUT BACK (Tynn #1246): `#` before its lines, after a yes,
 * and nothing else in the file changes. No button where a limit of the agent would go off with it, or where that cannot be known.
 */
const nowhere = (): boolean => false;
const plan = (text: string, elsewhere: (name: string) => boolean = nowhere) => { const got = switchOffPlan(text, elsewhere); return got === null || 'why' in got ? null : got; };
/** Why nothing is offered, and of which entry when that is known. */
const whyNot = (text: string, elsewhere: (name: string) => boolean = nowhere) => { const got = switchOffPlan(text, elsewhere); return got !== null && 'why' in got ? [got.why, got.entry?.name ?? null] : null; };
/** Every line of the file that is not one of the entry's, in order. */
const untouched = (was: string, now: string): boolean => {
    const a = was.split('\n'), b = now.split('\n');
    return a.length === b.length && a.every((line, n) => b[n] === line || b[n] === `# ${line}`);
};

const BEFORE = 'model = "gpt-x" # mine\napproval_policy = "never"\n\n# my servers\n[mcp_servers.one]\nurl = "https://one.example/a#b"\n\n';
const AFTER = '\n# the last one\n[mcp_servers.two]\ncommand = "two"\nargs = ["#1", """a\n# b"""]\n\n[sandbox_workspace_write]\nnetwork_access = false\n';
const BAD = '[mcp_servers.keep]\ncommand = "run\nargs = ["-y"] # quiet\n';
const file = (bad: string, before = BEFORE, after = AFTER): string => `${before}${bad}${after}`;

describe('what is switched off', () => {
    it('the damaged entry and nothing else: every other line is the same, and every other entry has the value it had', () => {
        const text = file(BAD), got = plan(text)!;
        expect(got.entries.map(({ name, setting }) => ({ name, setting }))).toEqual([{ name: 'keep', setting: false }]);
        expect(got.text).toBe(file('# [mcp_servers.keep]\n# command = "run\n# args = ["-y"] # quiet\n'));
        expect(tomlTable(got.text)).toEqual(tomlTable(file('')));
        expect(tomlTable(got.text)).toMatchObject({ approval_policy: 'never', mcp_servers: { one: { url: 'https://one.example/a#b' }, two: { args: ['#1', 'a\n# b'] } } });
    });

    it.each([
        ['a quote that is not closed', 'command = "run\n'], ['no value', 'command =\n'], ['no equals sign', 'command "run"\n'], ['a colon', 'url: "https://a.example"\n'],
        ['a list that is not closed', 'command = "run"\nargs = ["-y",\n  "x"\n'], ['a Windows path', 'command = "C:\\Users\\me\\run.exe"\n'], ['a value twice', 'command = "a"\ncommand = "b"\n'],
        ['a damaged variable', 'command = "a"\nenv = { A = "b }\n'], ['a table under it', 'command = "a"\n[mcp_servers.keep.env]\nA = b\n'], ['its time limit', 'command = "a"\ntool_timeout_sec = 5s\n'],
    ])('one with %s', (_what, body) => {
        const text = file(`[mcp_servers.keep]\n${body}`), got = plan(text)!;
        expect(got.entries.map((e) => e.name)).toEqual(['keep']);
        expect(untouched(text, got.text)).toBe(true);
        expect(tomlTable(got.text)).toEqual(tomlTable(file('')));
        expect(putBackIn(got.text, got.entries[0]!.pieces)).toBe(text);
    });

    it('one whose header is not closed, one that is there twice, and two damaged ones', () => {
        expect(plan(file('[mcp_servers.keep\ncommand = "a"\n'))!.text).toBe(file('# [mcp_servers.keep\n# command = "a"\n'));
        const twice = plan(`${file('[mcp_servers.keep]\ncommand = "a"\n')}[mcp_servers.keep]\ncommand = "b"\n`)!;
        expect(twice.entries.map((e) => e.pieces.length)).toEqual([2]);
        expect(plan(file(`${BAD}[mcp_servers.more]\nurl = \n`))!.entries.map((e) => e.name)).toEqual(['keep', 'more']);
    });

    it('a setting that says how Codex answers, its one line', () => {
        const text = file('', 'model = gpt-x\napproval_policy = "never"\n[mcp_servers.one]\nurl = "https://one.example"\n'), got = plan(text)!;
        expect(got.entries).toEqual([{ name: 'model', setting: true, pieces: [{ was: 'model = gpt-x\n', off: '# model = gpt-x\n' }] }]);
        expect(got.text).toBe(`# ${text}`);
    });

    it('comments, order, line endings, the mark at its start and a last line without an end stay', () => {
        const windows = String.fromCharCode(0xfeff) + file(BAD, BEFORE, '').replaceAll('\n', '\r\n').replace(/\r\n$/, ''), got = plan(windows)!;
        expect(got.text).toBe(windows.replace('[mcp_servers.keep]', '# [mcp_servers.keep]').replace('command = "run', '# command = "run').replace('args = ["-y"]', '# args = ["-y"]'));
        expect(putBackIn(got.text, got.entries[0]!.pieces)).toBe(windows);
    });

    it('a file with nothing wrong is left alone', () => { expect(switchOffPlan(file(''), nowhere)).toBeNull(); });
});

describe('nothing is offered', () => {
    it.each([
        ['a damaged approval', 'approval_policy = never\n', 'limit', 'approval_policy'], ['a damaged sandbox', 'sandbox_mode = "read-only\n', 'limit', 'sandbox_mode'], ['a damaged sandbox table', '[sandbox_workspace_write]\nnetwork_access = no\n', 'limit', null],
        ['a damaged trust', '[projects."/a"]\ntrust_level = trusted\n', 'limit', null], ['a damaged hook', 'notify = ["a"\n', 'lines', null], ['a damaged table of tools', '[tools]\nweb_search = no\n', 'limit', null],
        ['its list of tools', '[mcp_servers.keep]\ncommand = "run\nenabled_tools = ["a"]\n', 'limit', 'keep'], ['its damaged list of tools', '[mcp_servers.keep]\ncommand = "a"\ndisabled_tools = ["a"\n', 'limit', 'keep'],
        ['a table of its tools', '[mcp_servers.keep]\ncommand = "run\n[mcp_servers.keep.tools.a]\napproval_mode = "approve"\n', 'limit', 'keep'], ['a header that limits it and says nothing else', '[mcp_servers.keep]\ncommand = "run\n[mcp_servers.keep.tools.a]\nnote = "x"\n', 'limit', 'keep'], ['one that is switched off by the person', '[mcp_servers.keep]\ncommand = "run\nenabled = false\n', 'off', 'keep'],
        ['one whose switch cannot be read', '[mcp_servers.keep]\ncommand = "a"\nenabled = fals\n', 'lines', null],
        ['a header nobody can read', '[mcp_servers.keep]\ncommand = "run\n[sandbox_workspace_write\nnetwork_access = false\n', 'lines', null], ['a header of another table nobody can read', '[mcp_servers.keep]\ncommand = "run\n[other_table\nnote = 1\n', 'lines', null], ['a header without its first bracket', '[mcp_servers.keep]\ncommand = "a"\nmcp_servers.other]\ncommand = "b"\n', 'lines', null],
        ['a quoted one without its first bracket', '[mcp_servers.keep]\ncommand = "a"\n"mcp_servers".other]\ncommand = "b"\n', 'lines', null], ['a name with a space', '[mcp_servers.my keep]\ncommand = "a"\n', 'lines', null],
        ['a text over several lines', '[mcp_servers.keep]\ncommand = """run\nargs = ["a"]\n', 'lines', null], ['a key with an escape', '[mcp_servers.keep]\n"\\u0061pproval" = run\n', 'lines', null],
        ['a header in quotes', '["mcp_servers".keep]\ncommand = "run\n', 'lines', null], ['another part of it above', 'mcp_servers.keep.url = "https://a.example"\n[mcp_servers.keep]\ncommand = "run\n', 'lines', null],
        ['a setting twice', 'model = "a"\nmodel = "b"\n', 'lines', null], ['a line of no entry', 'hello there\n', 'lines', null],
    ])('for %s, and says why', (_what, text, why, name) => { expect(plan(text)).toBeNull(); expect(whyNot(text)).toEqual([why, name]); });

    it('for an entry of a name that another file has too: that one would come in its place', () => {
        expect(plan(file(BAD), (name) => name === 'keep')).toBeNull();
        expect(whyNot(file(BAD), (name) => name === 'keep')).toEqual(['elsewhere', 'keep']);
        expect(plan(file(BAD), (name) => name === 'one')).not.toBeNull();
    });

    it('of two damaged ones, for the one that may not: it is that one the reason is about', () => {
        expect(whyNot(file(`${BAD}[mcp_servers.more]\nurl = \nenabled_tools = ["a"]\n`))).toEqual(['limit', 'more']);
    });

    it('where the damage stands inside a text over several lines of another entry', () => {
        expect(plan('developer_instructions = """\nmodel = x\n[mcp_servers.keep]\ncommand = "run\n"""\napproval_policy = never\n')).toBeNull();
        expect(plan('developer_instructions = """\nmodel = x\n"""\nreview_model = y\n')).toBeNull();
    });
});

let dir: string, ws: string, home: string;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'switched-off-'))); ws = join(dir, 'ws'); home = join(dir, 'home'); mkdirSync(ws); mkdirSync(home); });
afterEach(() => { if (existsSync(config())) chmodSync(config(), 0o644); rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const put = (path: string, text: string): string => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };
const config = () => join(ws, '.codex', 'config.toml'), list = () => join(dir, 'genie', 'codex-switched-off', 'entries.json');
const open = () => CodexConfigOff.open(agentSyncFile(list()));
const place = (over: Partial<CodexPlace> = {}): CodexPlace => ({ workspaceId: 'w1', workspace: ws, files: [join(home, 'config.toml'), config()], home, over: join(dir, 'managed_config.toml'), ...over });
const planned = (r: CodexSwitchOff) => { if (!r.ok || r.done) throw new Error(`no plan: ${JSON.stringify(r)}`); return r.plan; };
async function off(book: CodexConfigOff): Promise<string> {
    const done = await book.switchOff(place(), planned(await book.switchOff(place(), null)).agreed);
    if (!done.ok || !done.done) throw new Error(JSON.stringify(done));
    return done.off[0]!.id;
}

describe('the file', () => {
    it('is written only after the yes to this plan, stands in the settings while it is off, and comes back byte for byte, also after a new start of Genie', async () => {
        const text = file(BAD).replace(/\n$/, ''), book = await open(), at = put(config(), text);
        const asked = planned(await book.switchOff(place(), null));
        expect(asked).toMatchObject({ file: at, entries: [{ name: 'keep', setting: false }] });
        expect(await book.switchOff(place(), 'another')).toMatchObject({ done: false });
        expect(readFileSync(at, 'utf8')).toBe(text); expect(existsSync(list())).toBe(false);
        const id = await off(book);
        expect(readFileSync(at, 'utf8')).toBe(plan(text)!.text);
        const again = await open();
        expect(again.rows('w1', ws)).toEqual([{ kind: 'switched-off', id, name: 'keep', setting: false, file: at }]);
        expect(again.rows('w2', ws)).toEqual([]);
        expect(await again.putBack('w1', ws, id)).toEqual({ ok: true, words: `The server "keep" is back in ${at} as it was. Codex reads it at the next start.` });
        expect(readFileSync(at)).toEqual(Buffer.from(text));
        expect(again.rows('w1', ws)).toEqual([]); expect(readFileSync(list(), 'utf8')).not.toContain('command');
        expect(await again.putBack('w1', ws, id)).toMatchObject({ ok: false });
    });

    it('keeps what was written elsewhere in it since, and one that was changed in that place is not put back', async () => {
        const text = file(BAD), book = await open(), at = put(config(), text), id = await off(book);
        writeFileSync(at, `${readFileSync(at, 'utf8').replace('"gpt-x"', '"gpt-y"')}\n# later\n`);
        expect(await book.putBack('w1', ws, id)).toMatchObject({ ok: true });
        expect(readFileSync(at, 'utf8')).toBe(`${text.replace('"gpt-x"', '"gpt-y"')}\n# later\n`);
        const second = await off(book), changed = readFileSync(at, 'utf8').replace('# command = "run', '# command = "other');
        writeFileSync(at, changed);
        expect(await book.putBack('w1', ws, second)).toEqual({ ok: false, reason: `The lines of the server "keep" in ${at} are not as Genie left them, so Genie changed nothing.` });
        expect(readFileSync(at, 'utf8')).toBe(changed);
        expect(book.rows('w1', ws).map((r) => r.name)).toEqual(['keep']);
        // The person wrote it anew: it is no longer off.
        writeFileSync(at, `${changed}[mcp_servers.keep]\ncommand = "a"\n`);
        expect(book.rows('w1', ws)).toEqual([]);
    });

    it('one changed after the question is asked about again, and never written over', async () => {
        const book = await open(), at = put(config(), file(BAD)), { agreed } = planned(await book.switchOff(place(), null));
        const other = file('[mcp_servers.other]\ncommand = "run\n');
        writeFileSync(at, other);
        expect(planned(await book.switchOff(place(), agreed)).entries).toEqual([{ name: 'other', setting: false }]);
        expect(readFileSync(at, 'utf8')).toBe(other);
    });

    it('the person’s own Codex settings and a file set over the others are never written, also where the workspace is that folder', async () => {
        const book = await open(), mine = put(join(home, 'config.toml'), file(BAD));
        expect(book.offered(place())).toBe(false);
        expect(await book.switchOff(place(), null)).toMatchObject({ ok: false });
        expect(book.offered(place({ workspace: dir }))).toBe(false);
        put(config(), file(BAD));
        expect(book.offered(place()), 'two damaged files').toBe(false);
        writeFileSync(mine, '');
        expect(book.offered(place())).toBe(true);
        writeFileSync(mine, '[mcp_servers.keep]\nurl = "https://a.example"\n');
        expect(book.offered(place()), 'the same name in the person’s').toBe(false);
        writeFileSync(mine, ''); put(join(dir, 'managed_config.toml'), 'model = \n');
        expect(book.offered(place()), 'one over the others that cannot be read').toBe(false);
    });

    it.skipIf(process.platform === 'win32')('a link that leads out of the workspace is not followed, one inside it is and stays a link', async () => {
        const book = await open(), outside = put(join(dir, 'outside.toml'), file(BAD));
        mkdirSync(join(ws, '.codex')); symlinkSync(outside, config());
        expect(book.offered(place())).toBe(false); expect(readFileSync(outside, 'utf8')).toBe(file(BAD));
        rmSync(config()); const inside = put(join(ws, 'inside.toml'), file(BAD)); symlinkSync(inside, config());
        await off(book);
        expect(readFileSync(inside, 'utf8')).toBe(plan(file(BAD))!.text); expect(realpathSync(config())).toBe(inside);
    });

    it('a read-only one is left as it is, and nothing is on the list', async () => {
        const book = await open(), at = put(config(), file(BAD)); chmodSync(at, 0o444);
        const { agreed } = planned(await book.switchOff(place(), null));
        expect(await book.switchOff(place(), agreed)).toEqual({ ok: false, reason: 'config.toml is read-only. Genie left it as it is.' });
        expect(readFileSync(at, 'utf8')).toBe(file(BAD)); expect(book.rows('w1', ws)).toEqual([]);
        expect(readFileSync(list(), 'utf8')).not.toContain('keep');
    });

    it('the list is private, and one that cannot be read is never written over: nothing is switched off then', async () => {
        const book = await open(); put(config(), file(BAD)); await off(book);
        if (process.platform !== 'win32') expect(statSync(list()).mode & 0o777).toBe(0o600);
        writeFileSync(list(), 'broken'); put(config(), file(BAD));
        const other = await open();
        expect(other.offered(place())).toBe(false);
        expect(await other.switchOff(place(), null)).toMatchObject({ ok: false });
        expect(readFileSync(list(), 'utf8')).toBe('broken');
    });

    it('a list that cannot be written: the person’s file is not touched', async () => {
        const book = await CodexConfigOff.open({ read: async () => null, write: async () => { throw new Error('full'); } }), at = put(config(), file(BAD));
        const { agreed } = planned(await book.switchOff(place(), null));
        expect(await book.switchOff(place(), agreed)).toMatchObject({ ok: false });
        expect(readFileSync(at, 'utf8')).toBe(file(BAD));
    });

    it('everything Codex reads can be read: nothing had to be done', async () => {
        put(config(), splitBom(file('')).body);
        expect(await (await open()).switchOff(place(), null)).toEqual({ ok: true, done: true, off: [] });
    });
});

describe('why there is no button, in a sentence', () => {
    const NOT = 'Genie does not switch off the server "keep"', OTHER = 'Genie does not switch this entry off';
    const said = async (over: Partial<CodexPlace> = {}) => (await open()).whyNot(place(over));
    it.each([
        ['it limits the agent', 'command = "run\nenabled_tools = ["a"]\n', `${NOT}: it also limits what this agent may do.`],
        ['it is off', 'command = "run\nenabled = false\n', `${NOT}: it is switched off in that file already.`],
        ['its lines cannot be told', 'command = "run\n[other_table\nnote = 1\n', `${OTHER}: it cannot tell for sure which lines are its own and what they do.`],
    ])('%s', async (_what, body, words) => { put(config(), file(`[mcp_servers.keep]\n${body}`)); expect(await said()).toBe(words); });

    it('a setting that is a limit itself', async () => { put(config(), 'approval_policy = never\n'); expect(await said()).toBe('Genie does not switch off the setting "approval_policy": it limits what this agent may do.'); });

    it('another file has a server of that name; another file cannot be read either', async () => {
        put(config(), file(BAD)); const mine = put(join(home, 'config.toml'), '[mcp_servers.keep]\nurl = "https://a.example"\n');
        expect(await said()).toBe(`${NOT}: another of Codex’s files has a server of the same name, and that one would come in its place.`);
        writeFileSync(mine, 'model = \n');
        expect(await said()).toBe(`${OTHER}: another of Codex’s files cannot be read either.`);
    });

    it('the file is not this workspace’s: the person’s own', async () => {
        put(join(home, 'config.toml'), file(BAD));
        expect(await said()).toBe('Genie leaves this file as it is: it never changes your own Codex settings, nor a file outside this workspace.');
    });

    it('its own list cannot be read', async () => {
        put(config(), file(BAD)); put(list(), 'broken');
        expect(await said()).toBe('Genie does not switch this entry off: it could not read its list of what it switched off before.');
    });

    it('nothing is said where there is the button, or where nothing is damaged; a press that comes too late is told the same', async () => {
        put(config(), file(BAD)); expect(await said()).toBeNull();
        put(config(), file('')); expect(await said()).toBeNull();
        put(config(), file('[mcp_servers.keep]\ncommand = "run\nenabled = false\n'));
        expect(await (await open()).switchOff(place(), null)).toEqual({ ok: false, reason: `${NOT}: it is switched off in that file already.` });
    });
});

describe('the agent it is asked on', () => {
    const agent = (provider: 'claude' | 'codex'): AgentRecord => agentRecord({ id: mintAgentId(), workspaceId: 'w1', provider, name: provider });
    it('hears of each in its chat with what its button puts back; only a Codex agent’s is switched off', async () => {
        const codex = agent('codex'), claude = agent('claude'), said: unknown[][] = [], asked: unknown[] = [];
        const ports = {
            registry: { find: (id: string) => [codex, claude].find((a) => a.id === id) ?? null },
            chatNotice: (...one: unknown[]) => { said.push(one); },
            codexEntries: {
                switchOff: async (_record: AgentRecord, agreed: string | null): Promise<CodexSwitchOff> => { asked.push(agreed); return { ok: true, done: true, off: [{ id: 'e1', name: 'keep', setting: false, file: '/w/.codex/config.toml' }] }; },
                putBack: async () => ({ ok: true as const, words: 'It is back.' }),
            },
        };
        await switchOffCodexEntryFor(ports, codex.id, 'yes');
        expect(said).toEqual([[codex.id, 'Genie switched off the server "keep" in /w/.codex/config.toml, because it was not valid TOML. Codex starts without it.', 'e1']]);
        expect(await switchOffCodexEntryFor(ports, claude.id, 'yes')).toEqual({ ok: false, reason: 'claude does not run on Codex.' });
        expect(await switchOffCodexEntryFor(ports, 'nobody', 'yes')).toMatchObject({ ok: false });
        expect(asked).toEqual(['yes']);
        expect(await putBackCodexEntryFor(ports, codex.id, 'e1')).toEqual({ ok: true, words: 'It is back.' });
        expect(said.at(-1)).toEqual([codex.id, 'It is back.']);
    });
});
