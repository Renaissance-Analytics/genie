// @vitest-environment happy-dom
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followChoiceOf, followProvider, pluginServersOn, withPluginServer, type AccountSettingsFollowView, type FollowPartId } from '../src/core/account-settings-follow.js';
import { accountsActionOf, type AccountsAction, type AccountsActResult } from '../src/core/account-settings.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountsView } from '../src/core/accounts-view.js';
import { tomlNames, tomlReader, withTomlValue } from '../src/core/codex-config.js';
import { codexRulesOf } from '../src/core/codex-rules.js';
import { SettingsFollow } from '../src/main/account-settings-follow-host.js';
import { prepareCodexAccountDir, removeCodexAccountDir } from '../src/main/codex-account-dirs.js';
import { applyCodexFollow, findCodexSettings, RULES_FILE } from '../src/main/codex-settings-follow.js';
import { AccountSettingsFollow } from '../src/renderer/components/AccountSettingsFollow.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { NO_ANSWER_MS } from '../src/renderer/working.js';

/**
 * CODEX'S SETTINGS FOLLOW A SWITCH; KEYS, HOOKS AND MCP SERVERS DO NOT (Tynn #1187). Every secret below is planted in the MAIN folder and
 * looked for in every file and link name of the account's. Fixtures name no person.
 */
const SAME = followChoiceOf(undefined, 'codex').parts, SECRET = 'PLANTEDSECRET', ID = `account_${'c'.repeat(32)}`;
const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
let root: string, main: string, dir: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'follow-1187-')); main = join(root, 'my home', '.codex'); dir = join(root, 'accounts', ID); mkdirSync(main, { recursive: true }); mkdirSync(dir, { recursive: true }); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const config = (text: string) => put(join(main, 'config.toml'), text);
const mine = () => { try { return readFileSync(join(dir, 'config.toml'), 'utf8'); } catch { return ''; } };
const at = (...path: string[]) => tomlReader(mine())!(path);
const apply = (parts: readonly FollowPartId[] = SAME, servers: readonly string[] = []) => applyCodexFollow({ main, dir, parts, servers });
const read = (...path: string[]) => { try { return readFileSync(join(dir, ...path), 'utf8'); } catch { return null; } };
/** Everything under a folder as text, links by name and NOT followed. */
const everything = (from = dir): string => readdirSync(from, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}\n${everything(join(from, e.name))}` : e.isSymbolicLink() ? e.name : `${e.name}\n${readFileSync(join(from, e.name), 'utf8')}`)).join('\n');
/** A plugin as Codex installs it: its files under its version, and a table that turns it on. */
const plugin = (id: string, over: { version?: string; mcp?: unknown; manifest?: Record<string, unknown>; hooks?: unknown } = {}) => {
    const [name, market] = id.split('@') as [string, string], folder = join(main, 'plugins', 'cache', market, name, over.version ?? '1.0.0');
    put(join(folder, '.codex-plugin', 'plugin.json'), JSON.stringify({ name, version: over.version ?? '1.0.0', ...over.manifest }));
    put(join(folder, 'skills', 's', 'SKILL.md'), `skill ${over.version ?? '1.0.0'}`);
    if (over.mcp !== undefined) put(join(folder, '.mcp.json'), JSON.stringify(over.mcp));
    if (over.hooks !== undefined) put(join(folder, 'hooks', 'hooks.json'), JSON.stringify(over.hooks));
    return folder;
};
const on = (...ids: string[]) => ids.map((id) => `[plugins."${id}"]\nenabled = true\n`).join('');
const copyOf = (id: string) => { const [name, market] = id.split('@') as [string, string]; return join(dir, 'plugins', 'cache', market, name); };
/** Genie's own folders beside the account's plugins: a copy being made, or put aside. */
const aside = () => readdirSync(join(dir, 'plugins')).filter((n) => n.startsWith('.genie'));
const rule = (words: string[], decision: string) => `prefix_rule(pattern=${JSON.stringify(words)}, decision="${decision}")\n`;

describe('config.toml is edited, never replaced', () => {
    it('a value is set where it is, under its table, or in a new one; what else is there stays letter for letter', () => {
        const text = '# mine\nmodel = "a" # why\n\n[features] # f\nother = true\n\n[mcp_servers.x]\ncommand = "c"\n';
        expect(withTomlValue(text, ['model'], 'b')).toBe(text.replace('"a"', '"b"'));
        expect(withTomlValue(text, ['features', 'hooks'], false)).toBe(text.replace('# f\n', '# f\nhooks = false\n'));
        expect(withTomlValue(text, ['approval_policy'], 'never')).toBe(`approval_policy = "never"\n${text}`);
        expect(withTomlValue(text, ['plugins', 'p@m.x', 'enabled'], true)).toBe(`${text}\n[plugins."p@m.x"]\nenabled = true\n`);
        // Said with dots already: a table of that name would say it twice, which TOML refuses.
        expect(withTomlValue('features.other = true\n', ['features', 'hooks'], false)).toBe('features.other = true\nfeatures.hooks = false\n');
        expect(withTomlValue('[features]', ['features', 'hooks'], false)).toBe('[features]\nhooks = false\n');
    });
    it('taken out again, with the table when nothing else is in it', () => {
        const text = 'model = "a"\n';
        expect(withTomlValue(withTomlValue(text, ['features', 'hooks'], false)!, ['features', 'hooks'], undefined)).toBe(text);
        expect(withTomlValue('[features]\nhooks = false\nother = true\n', ['features', 'hooks'], undefined)).toBe('[features]\nother = true\n');
        expect(withTomlValue('[features]\nhooks = false\n# a note\n', ['features', 'hooks'], undefined)).toBe('[features]\n# a note\n');
        expect(withTomlValue('[features]\nhooks = false\n[tui]\nx = 1\n', ['features', 'hooks'], undefined)).toBe('[tui]\nx = 1\n');
    });
    it('what cannot be added to is left: an inline table, a value where a table belongs, a file that is no TOML', () => {
        for (const text of ['features = { other = true }\n', 'features = 1\n', '[[features]]\nx = 1\n', 'a = \n']) expect(withTomlValue(text, ['features', 'hooks'], false), text).toBeNull();
    });
    it('reads a text, yes or no and a list of texts; anything else is there and unknown', () => {
        const at1 = tomlReader("a = 'l\\'\nb = [ \"x\", # one\n 'y', ]\nc = 3\nd = { e = 1 }\nf = \"\"\"m\"\"\"\ng = [\"x\", 1]\nh = true\ni = \"q\\\"\"\n")!;
        expect(['a', 'b', 'c', 'd', 'f', 'g', 'h', 'i', 'none'].map((k) => at1([k]))).toEqual(['l\\', ['x', 'y'], null, null, null, null, true, 'q"', undefined]);
        expect(tomlNames('[plugins."a@b"]\nx = 1\n[plugins."a@b".mcp_servers.s]\ny = 1\n[plugins.c]\n', ['plugins'])).toEqual(['a@b', 'c']);
    });
});

describe('rules, one by one', () => {
    it('plain rules are written out again; a comment or an example beside them is not', () => {
        const got = codexRulesOf([`# ${SECRET}\nprefix_rule(\n    pattern = ["git", ["push", "fetch"]],  # c )\n    decision = 'prompt',\n    justification = """ask ) me""",\n    match = ["git push"],\n)\nhost_executable(name="git", paths=["/usr/bin/git"])\nnetwork_rule(host="example.invalid", protocol="https", decision="allow")\n`]);
        expect(got.text).toBe('prefix_rule(pattern=["git",["push","fetch"]], decision="prompt", justification="ask ) me")\nhost_executable(name="git", paths=["/usr/bin/git"])\nnetwork_rule(host="example.invalid", protocol="https", decision="allow")\n');
        expect(got).toMatchObject({ count: 3, keyedRules: 0, keyedDeny: 0, keyedAsk: 0, unread: 0, heldAllow: 0 });
    });
    it('one with a key stays; a key in the reason alone leaves the rule without it', () => {
        const got = codexRulesOf([rule(['curl', '-H', `Authorization: Bearer ${SECRET}1`], 'allow') + rule(['curl', '-u', `me:${SECRET}`], 'allow') + `prefix_rule(pattern=["rm"], decision="forbidden", justification="token=${SECRET}2")\n`]);
        expect(got.text).toBe('prefix_rule(pattern=["rm"], decision="forbidden")\n');
        expect(got.keyedRules).toBe(2);
    });
    it('one that stops something and stays takes with it the allow rules that may run that, and no other', () => {
        const got = codexRulesOf([rule(['deploy', 'now', `--token=${SECRET}`], 'forbidden'), rule(['deploy'], 'allow') + rule(['deploy', 'later'], 'allow') + rule(['npm', 'test'], 'allow') + rule(['deploy', 'now'], 'prompt')]);
        expect(got.text).toBe(rule(['deploy', 'later'], 'allow') + rule(['npm', 'test'], 'allow') + rule(['deploy', 'now'], 'prompt'));
        expect(got).toMatchObject({ keyedDeny: 1, keyedAsk: 0, heldAllow: 1 });
        expect(codexRulesOf([rule(['a', `--token=${SECRET}`], 'prompt')])).toMatchObject({ keyedDeny: 0, keyedAsk: 1 });
    });
    it('a file Genie cannot read may stop anything: no allow rule follows, the rules that stop do', () => {
        const rest = rule(['npm'], 'allow') + rule(['rm'], 'forbidden');
        for (const file of [null, 'X = "a"\nprefix_rule(pattern=[X], decision="forbidden")\n', 'prefix_rule(pattern=["a"]', 'prefix_rule(pattern=["a"], other="b")\n', 'load("x", "y")\n', 'prefix_rule(pattern=["a"] + ["b"])\n', 'prefix_rule(pattern=["a"]) if True else None\n', 'prefix_rule(pattern=[r"a"])\n', 'def f():\n    prefix_rule(pattern=["a"])\n']) {
            expect(codexRulesOf([file, rest]), String(file)).toMatchObject({ text: rule(['rm'], 'forbidden'), unread: 1, heldAllow: 1, count: 3 });
        }
    });
});

describe('a rules file Codex would not load stops every turn, so Genie never writes one', () => {
    const rest = rule(['npm'], 'allow') + rule(['rm'], 'forbidden');
    it.each([['a decision Codex does not know', rule(['a'], 'maybe')], ['no pattern', 'prefix_rule(decision="allow")\n'], ['an empty one', rule([], 'allow')], ['an empty choice', 'prefix_rule(pattern=["a", []])\n'], ['a choice in a choice', 'prefix_rule(pattern=["a", [["b"]]])\n'], ['a text for a pattern', 'prefix_rule(pattern="a")\n'],
        ['a protocol it does not know', 'network_rule(host="example.invalid", protocol="gopher", decision="allow")\n'], ['every host', 'network_rule(host="*", protocol="https", decision="allow")\n'], ['a program by a relative path', 'host_executable(name="git", paths=["git"])\n']])('%s: the file stays, and no allow rule follows', (_, bad) => {
        expect(codexRulesOf([bad, rest])).toMatchObject({ text: rule(['rm'], 'forbidden'), unread: 1, heldAllow: 1 });
    });
    it.each([['an empty word', 'prefix_rule(pattern=[""], decision="allow")\n'], ['a network rule that says forbidden', 'network_rule(host="example.invalid", protocol="https", decision="forbidden")\n'],
        ['one that says deny', 'network_rule(host="example.invalid", protocol="https", decision="deny")\n'], ['an empty file', '']])('%s: Codex loads it (measured, 0.180.0), so it follows with the rest', (_, good) => {
        expect(codexRulesOf([good, rest])).toMatchObject({ text: `${good}${rest}`, unread: 0, heldAllow: 0 });
    });
    it('a reason that is no text: the file stays', () => {
        for (const bad of ['prefix_rule(pattern=["a"], justification=["b"])\n', 'network_rule(host="example.invalid", protocol="https", decision="deny", justification=["b"])\n']) expect(codexRulesOf([bad, rest]), bad).toMatchObject({ text: rule(['rm'], 'forbidden'), unread: 1, heldAllow: 1 });
    });
    it('a blank reason is left out', () => {
        expect(codexRulesOf(['prefix_rule(pattern=["a"], decision="prompt", justification=" ")\n']).text).toBe(rule(['a'], 'prompt'));
    });
    it('main\'s rules break later: what stopped something here goes on doing so, nothing is allowed, and the looser settings go', () => {
        config('approval_policy = "never"\n');
        put(join(main, 'rules', 'default.rules'), rest);
        apply();
        expect([read(RULES_FILE), at('approval_policy')]).toEqual([rest, 'never']);
        put(join(main, 'rules', 'default.rules'), 'prefix_rule(pattern=[');
        apply(); apply();
        expect([read(RULES_FILE), at('approval_policy')]).toEqual([rule(['rm'], 'forbidden'), undefined]);
        put(join(main, 'rules', 'default.rules'), rule(['npm'], 'allow'));
        apply();
        expect([read(RULES_FILE), at('approval_policy')]).toEqual([rule(['npm'], 'allow'), 'never']);
    });
});

describe('which sandbox Codex uses on Windows follows', () => {
    const WRITE = 'sandbox_mode = "workspace-write"\n';
    it('without it workspace-write is read-only there (measured, 0.180.0): the account may write where the main one may', () => {
        for (const kind of ['unelevated', 'elevated']) { config(`${WRITE}[windows]\nsandbox = "${kind}"\n`); apply(); expect([at('sandbox_mode'), at('windows', 'sandbox')]).toEqual(['workspace-write', kind]); }
        // Gone from the main one, gone here; and with that part off it does not come.
        config(WRITE); apply();
        expect(mine()).not.toContain('windows');
        config(`${WRITE}[windows]\nsandbox = "unelevated"\n`); apply(['look']);
        expect(at('windows', 'sandbox')).toBeUndefined();
    });
    it('nothing else of its table comes along, and a value Genie does not know is said', () => {
        config(`[windows]\nsandbox = "other"\nnote = "${SECRET}"\n`);
        apply();
        expect(mine()).not.toContain('windows');
        expect(host().s.view('codex')!.stayed).toBe('A Windows sandbox Genie does not know stayed with Main, so your other accounts run without it.');
    });
    it('changed or taken out in the account, it stays so', () => {
        config(`${WRITE}[windows]\nsandbox = "unelevated"\n`); apply();
        expect(at('windows', 'sandbox')).toBe('unelevated');
        writeFileSync(join(dir, 'config.toml'), withTomlValue(mine(), ['windows', 'sandbox'], undefined)!);
        apply(); apply();
        expect(at('windows', 'sandbox')).toBeUndefined();
    });
    it('its own, taken out later: the main one’s does not come in its place', () => {
        writeFileSync(join(dir, 'config.toml'), '[windows]\nsandbox = "elevated"\n');
        config(`${WRITE}[windows]\nsandbox = "unelevated"\n`); apply();
        expect(at('windows', 'sandbox')).toBe('elevated');
        writeFileSync(join(dir, 'config.toml'), withTomlValue(mine(), ['windows', 'sandbox'], undefined)!);
        apply();
        expect(at('windows', 'sandbox')).toBeUndefined();
    });
    it('the chosen profile counts', () => {
        config(`profile = "w"\n${WRITE}[windows]\nsandbox = "elevated"\n[profiles.w.windows]\nsandbox = "unelevated"\n`);
        apply();
        expect(at('windows', 'sandbox')).toBe('unelevated');
    });
});

describe('a setting Genie does not know is left out and said', () => {
    it('Codex would not start with an approval value it does not know', () => {
        config('approval_policy = "probe"\nsandbox_mode = "other"\nmodel = "local"\nmodel_provider = "p"\n');
        apply();
        expect([at('approval_policy'), at('sandbox_mode'), at('model')]).toEqual([undefined, undefined, undefined]);
        const words = 'The default model of your own model provider, an approval setting Genie does not know and a sandbox setting Genie does not know stayed with Main';
        expect(host().s.view('codex')!.stayed).toBe(`${words}, so your other accounts run without them.`);
        expect([host().s.view('codex')!.left, host().s.view('codex')!.missing]).toEqual([undefined, undefined]);
        config('default_permissions = "mine"\napproval_policy = { granular = {} }\n');
        expect(host().s.view('codex')!.stayed).toBe('Your permission profile stayed with Main, so your other accounts run without it.');
    });
});

describe('no key, variable, hook or personal MCP server of the main account reaches another, and nothing is written in the main one', () => {
    const planted = `model = "gpt-6.1-sol"\nmodel_reasoning_effort = "high"\napproval_policy = "on-request"\nsandbox_mode = "workspace-write"\nnotify = ["say", "${SECRET}1"]\nexperimental_bearer_token = "${SECRET}2"\nsomething_new = "${SECRET}3"
[sandbox_workspace_write]\nnetwork_access = true\nwritable_roots = ["/tmp/shared"]\nother = "${SECRET}4"
[mcp_servers.mine]\ncommand = "x"\nenv = { T = "${SECRET}5" }
[model_providers.p]\nenv_key = "${SECRET}6"
[shell_environment_policy.set]\nT = "${SECRET}7"
[projects."/work/${SECRET}8"]\ntrust_level = "trusted"
[[hooks.Stop]]\n[[hooks.Stop.hooks]]\ntype = "command"\ncommand = "echo ${SECRET}9"
[marketplaces.m]\nsource = "https://u:${SECRET}10@example.invalid/m.git"
[plugins."pack@m"]\nenabled = true
[plugins."pack@m".mcp_servers.s]\nenv = { T = "${SECRET}11" }
[plugins."keyed@m"]\nenabled = true
`;
    it('by default', () => {
        config(planted);
        plugin('pack@m', { mcp: { mcpServers: { s: { command: 'node', env: { T: '${T}' } } } } });
        plugin('keyed@m', { mcp: { mcpServers: { k: { command: 'node', env: { API_TOKEN: `${SECRET}12` } } } } });
        put(join(main, 'hooks.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `${SECRET}13` }] }] } }));
        put(join(main, 'rules', 'default.rules'), rule(['npm', 'test'], 'allow') + rule(['x', `--token=${SECRET}14`], 'allow') + `# ${SECRET}15\n`);
        put(join(main, 'auth.json'), `${SECRET}16`); put(join(main, 'history.jsonl'), `${SECRET}17`); put(join(main, 'skills', 's', 'SKILL.md'), `${SECRET}18`); put(join(main, 'skills', '.system', 'a', 'SKILL.md'), `${SECRET}19`);
        put(join(main, 'AGENTS.md'), 'Mine.');
        const before = everything(main);
        const { problems } = apply();
        expect(everything()).not.toContain(SECRET);
        expect(problems).toEqual([]);
        expect(everything(main)).toBe(before);
        // CONTROL: the settings did follow, and the search does find what is there.
        expect(everything(main)).toContain(SECRET);
        expect(mine()).toBe('sandbox_mode = "workspace-write"\napproval_policy = "on-request"\nmodel_reasoning_effort = "high"\nmodel = "gpt-6.1-sol"\n[features]\nhooks = false\n\n[sandbox_workspace_write]\nwritable_roots = ["/tmp/shared"]\nnetwork_access = true\n\n[plugins."pack@m".mcp_servers.s]\nenabled = false\n\n[plugins."pack@m"]\nenabled = true\n');
        expect(read(RULES_FILE)).toBe('prefix_rule(pattern=["npm","test"], decision="allow")\n');
        expect(read('AGENTS.md')).toBe('Mine.');
        expect(readdirSync(join(dir, 'skills'))).toEqual(['s']);
        expect(existsSync(copyOf('keyed@m'))).toBe(false);
    });
    it('what an account does to its copy of a plugin, or a skill it adds, is not in the main one', () => {
        config(on('pack@m')); plugin('pack@m'); put(join(main, 'skills', 's', 'SKILL.md'), 'S');
        const before = everything(main);
        apply();
        put(join(copyOf('pack@m'), '1.0.0', 'skills', 's', 'SKILL.md'), 'changed'); put(join(dir, 'skills', 'own', 'SKILL.md'), 'own'); put(join(dir, 'skills', '.system', 'x'), 'x');
        apply();
        expect(everything(main)).toBe(before);
        expect(lstatSync(join(copyOf('pack@m'), '1.0.0')).isSymbolicLink()).toBe(false);
    });
    it('a model of a provider the person set up is not passed on; the chosen profile counts', () => {
        config('model_provider = "p"\nmodel = "local"\nmodel_reasoning_effort = "low"\n');
        apply();
        expect([at('model'), at('model_reasoning_effort')]).toEqual([undefined, 'low']);
        config('profile = "careful"\nmodel = "a"\nsandbox_mode = "danger-full-access"\n[profiles.careful]\nsandbox_mode = "read-only"\n');
        apply();
        expect([at('model'), at('sandbox_mode'), at('profile')]).toEqual(['a', 'read-only', undefined]);
        config('default_permissions = "mine"\nsandbox_mode = "danger-full-access"\n');
        apply();
        expect(at('sandbox_mode')).toBeUndefined();
    });
});

describe('what follows, part by part', () => {
    it('the instructions Codex uses: the override when it says anything, and the account\'s own file stays', () => {
        put(join(main, 'AGENTS.md'), 'Usual.'); put(join(main, 'AGENTS.override.md'), ' \n');
        apply(); expect(read('AGENTS.md')).toBe('Usual.');
        put(join(main, 'AGENTS.override.md'), 'For now.');
        apply(); expect(read('AGENTS.md')).toBe('For now.');
        writeFileSync(join(dir, 'AGENTS.md'), 'The account\'s own.');
        apply(); expect(read('AGENTS.md')).toBe('The account\'s own.');
    });
    it('instructions that may hold a key stay, and the older ones do not come in their place', () => {
        put(join(main, 'AGENTS.md'), 'Usual.'); put(join(main, 'AGENTS.override.md'), `Use this:\nAPI_KEY=${SECRET}\n`);
        apply();
        expect(read('AGENTS.md')).toBeNull();
        expect(findCodexSettings(main)).toMatchObject({ keyedInstructions: true, counts: { instructions: 1 } });
    });
    it('skills: each linked; one gone from the main account goes here, one the account took out stays out', () => {
        for (const s of ['a', 'b']) put(join(main, 'skills', s, 'SKILL.md'), s);
        apply();
        for (const s of ['a', 'b']) expect(lstatSync(join(dir, 'skills', s)).isSymbolicLink()).toBe(true);
        expect(lstatSync(join(dir, 'skills')).isSymbolicLink()).toBe(false);
        renameSync(join(main, 'skills', 'a'), join(root, 'a'));
        rmSync(join(dir, 'skills', 'b'), { recursive: true });
        apply();
        expect(readdirSync(join(dir, 'skills'))).toEqual([]);
        expect(existsSync(join(main, 'skills', 'b', 'SKILL.md'))).toBe(true);
        // Back in the main one: back here.
        renameSync(join(root, 'a'), join(main, 'skills', 'a'));
        apply();
        expect(readdirSync(join(dir, 'skills'))).toEqual(['a']);
    });
    it('plugins: only ones turned on; an update comes along; one the account updated or removed itself is its own', async () => {
        config(`${on('p@m', 'q@m')}[plugins."off@m"]\nenabled = false\n`);
        plugin('p@m'); plugin('q@m'); plugin('off@m');
        apply();
        expect(readdirSync(join(dir, 'plugins', 'cache', 'm')).sort()).toEqual(['p', 'q']);
        expect(at('plugins', 'off@m', 'enabled')).toBeUndefined();
        rmSync(join(main, 'plugins', 'cache', 'm', 'p'), { recursive: true }); plugin('p@m', { version: '2.0.0' });
        apply();
        expect(readdirSync(copyOf('p@m'))).toEqual(['2.0.0']);
        // The account's own update of p, and its removal of q as Codex does it.
        rmSync(copyOf('p@m'), { recursive: true }); put(join(copyOf('p@m'), '9.0.0', '.codex-plugin', 'plugin.json'), '{"name":"p"}');
        rmSync(copyOf('q@m'), { recursive: true }); writeFileSync(join(dir, 'config.toml'), withTomlValue(mine(), ['plugins', 'q@m', 'enabled'], undefined)!);
        rmSync(join(main, 'plugins', 'cache', 'm', 'p'), { recursive: true }); plugin('p@m', { version: '3.0.0' });
        apply();
        expect(readdirSync(copyOf('p@m'))).toEqual(['9.0.0']);
        expect(existsSync(copyOf('q@m'))).toBe(false);
        expect(at('plugins', 'q@m', 'enabled')).toBeUndefined();
        await vi.waitFor(() => { expect(aside()).toEqual([]); });
    });
    it('an old copy of a plugin is out of the way at once and deleted off the host loop; one left there goes the next time, a link in it as a link', async () => {
        config(on('p@m')); plugin('p@m');
        apply();
        apply([]);
        // Not there for Codex any more, and its files not yet deleted: the host went on.
        expect([existsSync(copyOf('p@m')), aside().length]).toEqual([false, 1]);
        await vi.waitFor(() => { expect(aside()).toEqual([]); });
        const left = join(dir, 'plugins', '.genie-0123abcd-old'), theirs = join(dir, 'plugins', '.genie-notes');
        put(join(left, 'a.txt'), 'x'); put(join(theirs, 'a.txt'), 'x'); put(join(root, 'elsewhere', 'keep.txt'), 'x');
        symlinkSync(join(root, 'elsewhere'), join(left, 'link'), 'junction');
        apply();
        await vi.waitFor(() => { expect(aside()).toEqual(['.genie-notes']); });
        expect(existsSync(join(root, 'elsewhere', 'keep.txt'))).toBe(true);
    });
    it('a plugin Genie cannot check stays: a declaration it cannot read or that leads out of it, a link out of it, a name that is a path', () => {
        config(on('bad@m', 'out@m', 'far@m', 'link@m', 'good@m') + '[plugins."..@.."]\nenabled = true\n');
        put(join(plugin('bad@m'), '.mcp.json'), '{');
        // Each names a file with nothing wrong in it but its place: in the main folder, and by its full path.
        for (const file of [join(main, 'servers.json'), join(root, 'servers.json')]) put(file, '{"mcpServers":{"x":{"command":"c"}}}');
        plugin('out@m', { manifest: { mcpServers: '../../../../../servers.json' } });
        plugin('far@m', { manifest: { mcpServers: join(root, 'servers.json') } });
        symlinkSync(root, join(plugin('link@m'), 'away'), process.platform === 'win32' ? 'junction' : 'dir');
        plugin('good@m');
        expect(apply()).toEqual({ problems: [] });
        expect(readdirSync(join(dir, 'plugins', 'cache', 'm'))).toEqual(['good']);
        expect(['bad@m', 'out@m', 'far@m', 'link@m', '..@..'].map((id) => at('plugins', id, 'enabled'))).toEqual([undefined, undefined, undefined, undefined, undefined]);
        expect(findCodexSettings(main)).toMatchObject({ uncheckedPlugins: 4, counts: { plugins: 5 } });
    });
});

describe('a plugin\'s hooks and MCP servers', () => {
    const HOOK = { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } };
    it('every way a plugin declares its servers: each is off, until the person turns that one on', () => {
        config(on('pack@m', 'bare@m', 'pathed@m', 'inline@m'));
        plugin('pack@m', { mcp: { mcpServers: { one: { command: 'x' }, two: { command: 'x' } } }, hooks: HOOK });
        plugin('bare@m', { mcp: { three: { command: 'x' } } });
        put(join(plugin('pathed@m', { manifest: { mcpServers: './servers.json' } }), 'servers.json'), '{"mcpServers":{"four":{"command":"x"}}}');
        plugin('inline@m', { manifest: { mcpServers: { 'fi ve.x': { command: 'x' } } } });
        apply();
        const all = [['pack@m', 'one'], ['pack@m', 'two'], ['bare@m', 'three'], ['pathed@m', 'four'], ['inline@m', 'fi ve.x']] as const;
        expect(all.map(([p, s]) => at('plugins', p, 'mcp_servers', s, 'enabled'))).toEqual(all.map(() => false));
        expect(findCodexSettings(main).servers).toEqual(all.map(([plugin, server]) => ({ plugin, server })));
        apply(SAME, ['pack@m/two']);
        expect(all.map(([p, s]) => at('plugins', p, 'mcp_servers', s, 'enabled'))).toEqual([false, true, false, false, false]);
        apply();
        expect(at('plugins', 'pack@m', 'mcp_servers', 'two', 'enabled')).toBe(false);
        expect(at('features', 'hooks')).toBe(false);
    });
    it('a server that is new in an update is off as well, also in a copy the account updated itself', () => {
        config(on('p@m')); plugin('p@m', { mcp: { a: { command: 'x' } } });
        apply();
        rmSync(join(main, 'plugins', 'cache', 'm', 'p'), { recursive: true }); plugin('p@m', { version: '2.0.0', mcp: { a: { command: 'x' }, b: { command: 'x' } } });
        apply();
        expect(at('plugins', 'p@m', 'mcp_servers', 'b', 'enabled')).toBe(false);
        put(join(copyOf('p@m'), '2.0.0', '.mcp.json'), '{"c":{"command":"x"}}');
        apply();
        expect(at('plugins', 'p@m', 'mcp_servers', 'c', 'enabled')).toBe(false);
    });
    it('where hooks or a server cannot be turned off, the plugin is not turned on and its files do not come', () => {
        config(on('p@m')); plugin('p@m', { mcp: { a: { command: 'x' } }, hooks: HOOK });
        // In the last one only the server's place is closed: the plugin itself could still be turned on there.
        for (const own of ['features = { other = true }\n', '[plugins]\n"p@m" = { x = 1 }\n', '[plugins."p@m"]\nmcp_servers = { other = { x = 1 } }\n']) {
            // A folder of its own for each: what Genie noted in one would keep it from the next.
            rmSync(dir, { recursive: true });
            put(join(dir, 'config.toml'), own);
            expect(apply().problems, own).toEqual(['config.toml: 1 of the settings could not be written']);
            expect(existsSync(copyOf('p@m')), own).toBe(false);
            expect(mine()).not.toContain('enabled = true');
        }
        // An account's config.toml that is no TOML gets nothing, and is left as it is.
        put(join(dir, 'config.toml'), 'a = \n');
        expect(apply().problems).toEqual(['config.toml: the account\'s cannot be read']);
        expect([mine(), existsSync(copyOf('p@m'))]).toEqual(['a = \n', false]);
    });
});

describe('a stop that stays behind', () => {
    it('leaves the looser settings behind too, and says so', () => {
        config('approval_policy = "never"\nsandbox_mode = "danger-full-access"\n');
        apply();
        expect([at('approval_policy'), at('sandbox_mode')]).toEqual(['never', 'danger-full-access']);
        put(join(main, 'rules', 'default.rules'), rule(['deploy', `--token=${SECRET}`], 'forbidden') + rule(['deploy'], 'allow'));
        apply();
        expect([at('approval_policy'), at('sandbox_mode'), read(RULES_FILE)]).toEqual([undefined, undefined, null]);
        const { s } = host();
        expect(s.view('codex')!.missing).toBe('1 deny rule that may hold a key stayed with Main: nothing on your other accounts stops what it denies. 1 allow rule, the approval setting and the sandbox setting that would run it unasked stayed too.');
        expect(s.view('codex')!.left!.words).toContain('nothing on Studio stops what it denies.');
        config('approval_policy = "on-request"\nsandbox_mode = "read-only"\n');
        apply();
        expect([at('approval_policy'), at('sandbox_mode')]).toEqual(['on-request', 'read-only']);
    });
});

describe('a main config.toml that cannot be read', () => {
    const LOOSER = 'model = "a"\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\n';
    it('a stop that stays behind meanwhile takes the looser settings back all the same', () => {
        config(LOOSER);
        apply();
        config('model = \n');
        put(join(main, 'rules', 'default.rules'), rule(['deploy', `--token=${SECRET}`], 'forbidden'));
        expect(apply().problems).toEqual(['config.toml: the main one cannot be read']);
        expect([at('approval_policy'), at('sandbox_mode'), at('model')]).toEqual([undefined, undefined, 'a']);
        // Once it can be read and nothing is missing, they are back.
        config(LOOSER); rmSync(join(main, 'rules'), { recursive: true });
        apply();
        expect([at('approval_policy'), at('sandbox_mode')]).toEqual(['never', 'danger-full-access']);
    });
    it('CONTROL: with every stop in place they stay, and settings that ask stay either way', () => {
        config(LOOSER);
        apply();
        config('model = \n');
        put(join(main, 'rules', 'default.rules'), rule(['deploy'], 'forbidden'));
        apply();
        expect([at('approval_policy'), at('sandbox_mode'), read(RULES_FILE)]).toEqual(['never', 'danger-full-access', rule(['deploy'], 'forbidden')]);
        config('approval_policy = "on-request"\nsandbox_mode = "read-only"\n');
        apply();
        config('model = \n');
        put(join(main, 'rules', 'default.rules'), rule(['deploy', `--token=${SECRET}`], 'forbidden'));
        apply();
        expect([at('approval_policy'), at('sandbox_mode')]).toEqual(['on-request', 'read-only']);
    });
});

describe('what the account changed is the account\'s', () => {
    it('a value it set, changed or took out stays; the main one\'s changes reach what is still Genie\'s', () => {
        put(join(dir, 'config.toml'), 'model = "own"\n\n[tui]\nx = 1\n');
        config('model = "a"\nmodel_reasoning_effort = "low"\napproval_policy = "untrusted"\n');
        apply();
        expect([at('model'), at('model_reasoning_effort')]).toEqual(['own', 'low']);
        writeFileSync(join(dir, 'config.toml'), withTomlValue(withTomlValue(mine(), ['approval_policy'], undefined)!, ['features', 'hooks'], true)!);
        config('model = "b"\nmodel_reasoning_effort = "high"\napproval_policy = "on-request"\n');
        apply(); apply();
        expect([at('model'), at('model_reasoning_effort'), at('approval_policy'), at('features', 'hooks'), at('tui', 'x')]).toEqual(['own', 'high', undefined, true, null]);
    });
    it('a server it turned on or a plugin it turned off itself, and rules it wrote, stay', () => {
        config(on('p@m')); plugin('p@m', { mcp: { a: { command: 'x' } } }); put(join(main, 'rules', 'default.rules'), rule(['npm'], 'allow'));
        put(join(dir, 'rules', 'default.rules'), 'own');
        apply();
        writeFileSync(join(dir, 'config.toml'), withTomlValue(withTomlValue(mine(), ['plugins', 'p@m', 'mcp_servers', 'a', 'enabled'], true)!, ['plugins', 'p@m', 'enabled'], false)!);
        apply();
        expect([at('plugins', 'p@m', 'mcp_servers', 'a', 'enabled'), at('plugins', 'p@m', 'enabled'), read('rules', 'default.rules'), read(RULES_FILE)]).toEqual([true, false, 'own', rule(['npm'], 'allow')]);
    });
    it('Separate takes away what Genie put there, and nothing else', () => {
        const own = '# own\n[tui]\nx = 1\n';
        put(join(dir, 'config.toml'), own); put(join(dir, 'skills', 'own', 'SKILL.md'), 'own');
        config(`model = "a"\n${on('p@m')}`); plugin('p@m', { mcp: { a: { command: 'x' } } }); put(join(main, 'AGENTS.md'), 'Mine.'); put(join(main, 'skills', 's', 'SKILL.md'), 'S'); put(join(main, 'rules', 'default.rules'), rule(['npm'], 'allow'));
        const before = everything(main);
        apply();
        expect(mine()).not.toBe(own);
        apply([]);
        expect(mine()).toBe(own);
        expect([read('AGENTS.md'), read(RULES_FILE), readdirSync(join(dir, 'skills')), existsSync(copyOf('p@m'))]).toEqual([null, null, ['own'], false]);
        expect(everything(main)).toBe(before);
        // And the choice made again passes them on again.
        apply(['look']);
        expect([at('model'), at('features', 'hooks'), read('AGENTS.md')]).toEqual(['a', false, null]);
    });
    it('a main config.toml that cannot be read changes nothing that follows already', () => {
        config(`model = "a"\n${on('p@m')}`); plugin('p@m');
        apply();
        const now = mine();
        config('model = \n');
        expect(apply().problems).toEqual(['config.toml: the main one cannot be read']);
        expect([mine(), existsSync(copyOf('p@m'))]).toEqual([now, true]);
    });
    it('the account removed: links and copies go, the main one keeps everything; the main folder itself is never an account\'s', async () => {
        config(on('p@m')); plugin('p@m'); put(join(main, 'skills', 's', 'SKILL.md'), 'S');
        expect(prepareCodexAccountDir(dir, main)).toEqual({ ok: true });
        apply();
        const before = everything(main);
        expect(applyCodexFollow({ main, dir: main, parts: SAME })).toEqual({ problems: [] });
        expect(everything(main)).toBe(before);
        expect(await removeCodexAccountDir(dir, join(root, 'accounts'))).toEqual({ ok: true });
        expect(existsSync(dir)).toBe(false);
        expect(everything(main)).toBe(before);
    });
});

const account = (id: string, over: Partial<AccountRecord> = {}): AccountRecord => ({ id, provider: 'codex', label: 'Main', labelEdited: true, home: main, legacy: false, identity: { name: null, email: 'main@example.invalid', plan: null }, createdAt: '2026-12-01T00:00:00Z', ...over });
function host() {
    const stored: Record<string, unknown> = {};
    const accounts = [account('account_main'), account(ID, { label: 'Studio', configDir: dir })];
    return { stored, s: new SettingsFollow({ main: () => main, accounts: () => accounts, activeId: () => ID, setting: (k) => stored[k], save: async (k, v) => { stored[k] = v; }, log: () => {} }) };
}

describe('the choice, and what stayed behind', () => {
    it('Codex has the three ways Claude has, with no part for hooks', () => {
        expect(SAME).toEqual(['instructions', 'skills', 'plugins', 'permissions', 'look']);
        expect(followProvider('codex')!.parts.map((p) => p.id)).toEqual(SAME);
        expect(accountsActionOf({ kind: 'follow', provider: 'codex', mode: 'choose', parts: ['skills', 'hooks', 'mcp_servers'] })).toEqual({ kind: 'follow', provider: 'codex', mode: 'choose', parts: ['skills'] });
    });
    it('instructions and plugins that stayed are said in Settings; the notice after a switch is for a missing stop only (Tynn #1243)', () => {
        config(`notify = ["x"]\n[mcp_servers.a]\ncommand = "x"\n[mcp_servers.b]\ncommand = "x"\n[[hooks.Stop]]\n[[hooks.Stop.hooks]]\ncommand = "x"\n${on('p@m')}`);
        put(join(plugin('p@m'), '.mcp.json'), '{'); put(join(main, 'AGENTS.md'), `API_KEY=${SECRET}`);
        const { s } = host(), view = s.view('codex')!;
        expect([view.left, view.missing, view.own]).toEqual([undefined, undefined, undefined]);
        expect(view.stayed).toBe('The instructions that may hold a key and 1 plugin Genie could not check for keys stayed with Main, so your other accounts run without them.');
        put(join(main, 'rules', 'x.rules'), 'def f(): pass\n');
        const stops = host().s.view('codex')!;
        expect([stops.missing, stops.left!.words]).toEqual(['1 rules file Genie cannot read stayed with Main: what it stops may run on your other accounts.', '1 rules file Genie cannot read stayed with Main: what it stops may run on Studio.']);
        expect(stops.stayed).toBe(view.stayed);
    });
    it('a plugin\'s MCP server turned on is on in the account at once, and only that one is kept', async () => {
        config(on('p@m')); plugin('p@m', { mcp: { a: { command: 'x' }, b: { command: 'x' } } });
        const { s, stored } = host();
        s.prepareAll();
        expect(s.view('codex')!.servers).toEqual([{ id: 'p@m/a', plugin: 'p@m', server: 'a', on: false }, { id: 'p@m/b', plugin: 'p@m', server: 'b', on: false }]);
        await s.pluginServer('codex', 'p@m/a', true);
        expect([at('plugins', 'p@m', 'mcp_servers', 'a', 'enabled'), at('plugins', 'p@m', 'mcp_servers', 'b', 'enabled'), s.view('codex')!.servers!.map((x) => x.on)]).toEqual([true, false, [true, false]]);
        await s.pluginServer('codex', 'p@m/a', false);
        expect(at('plugins', 'p@m', 'mcp_servers', 'a', 'enabled')).toBe(false);
        await s.choose('codex', 'separate');
        expect(s.view('codex')!.servers).toBeUndefined();
        expect(Object.keys(stored).sort()).toEqual(['account_plugin_servers', 'account_settings_follow']);
        expect(pluginServersOn(withPluginServer('{"codex":["x/y"],"claude":["z"]}', 'codex', 'a/b', true), 'codex')).toEqual(['x/y', 'a/b']);
        expect(accountsActionOf({ kind: 'plugin-server', provider: 'codex', id: 'p@m/a', on: true, x: 1 })).toEqual({ kind: 'plugin-server', provider: 'codex', id: 'p@m/a', on: true });
        for (const bad of [{ id: 'p' }, { id: 'p@m/a', on: 'yes' }, { provider: 'nope', id: 'p@m/a', on: true }]) expect(accountsActionOf({ kind: 'plugin-server', provider: 'codex', on: true, ...bad })).toBeNull();
    });
});

it('the folder of the account switched to is ready with the switch, not only when an agent starts there', () => {
    expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/const announceSwitch = [^\n]*\n(?:.*\n){0,3}?\s*settingsFollow\.prepare\(account\);/);
});

describe('in Settings', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let place: HTMLDivElement, tree: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.appendChild(place); tree = createRoot(place); });
    afterEach(() => { act(() => tree.unmount()); place.remove(); document.body.innerHTML = ''; });
    it('Codex has the block, says what never comes along, names each MCP server and turns one on', async () => {
        const onAct = vi.fn<(action: AccountsAction) => Promise<AccountsActResult>>(async () => ({ ok: true }));
        const follow: AccountSettingsFollowView = { mode: 'same', main: 'Main', parts: SAME.map((id) => ({ id, on: true, found: '' })), servers: [{ id: 'pack@m/notes', plugin: 'pack@m', server: 'notes', on: false }] };
        const view = { ...accountsView([{ id: ID, provider: 'codex', label: 'Studio', identity: { email: 'studio@example.invalid', plan: null } }], [], { codex: ID })[0]!, follow };
        act(() => tree.render(<AccountsSettings snapshot={{ providers: [view], offers: [] }} offerWindows="both" onSetOfferWindows={() => {}} onAct={onAct} now={0} />));
        const block = place.querySelector('[data-account-settings-follow="codex"]')!;
        expect(block.textContent).toContain('Your hooks, the notify command, environment variables and your own MCP servers stay with Main.');
        expect(block.textContent).toContain('Hooks are off on your other accounts, a project\'s and a plugin\'s too, and');
        expect(block.textContent).toContain('a plugin\'s MCP server is off there until you turn it on.');
        const row = block.querySelector('[data-follow-server="pack@m/notes"]')!;
        expect([row.textContent, row.getAttribute('data-on')]).toEqual(['notes from pack', 'false']);
        await act(async () => { row.querySelector<HTMLElement>('button, input, [role="switch"]')!.click(); await Promise.resolve(); });
        expect(onAct.mock.calls.map((c) => c[0]).filter((a) => a.kind !== 'read-usage')).toEqual([{ kind: 'plugin-server', provider: 'codex', id: 'pack@m/notes', on: true }]);
    });

    // A SWITCH THAT ASKS THE HOST SHOWS IT (Tynn #1285), as every action does.
    const serverSwitches = (answer: () => Promise<AccountsActResult>) => {
        const onAct = vi.fn<(action: AccountsAction) => Promise<AccountsActResult>>(answer);
        const draw = (on: boolean) => act(async () => { tree.render(<AccountSettingsFollow provider="codex" onAct={onAct} view={{ mode: 'same', main: 'Main', parts: [], servers: [{ id: 'pack@m/notes', plugin: 'pack@m', server: 'notes', on }, { id: 'pack@m/other', plugin: 'pack@m', server: 'other', on: false }] }} />); });
        const row = (id = 'pack@m/notes') => place.querySelector(`[data-follow-server="${id}"]`)!;
        const control = (id?: string) => row(id).querySelector<HTMLButtonElement>('button, input, [role="switch"]')!;
        const click = (el: HTMLElement) => act(async () => { el.click(); await Promise.resolve(); });
        const says = () => row().querySelector('[role="status"]')?.textContent ?? null;
        return { onAct, draw, row, control, click, says };
    };
    it('a server switched on works from the press, takes one press, and shows what the host has, not what was hoped', async () => {
        let answer: (r: AccountsActResult) => void = () => {};
        const { onAct, draw, row, control, click, says } = serverSwitches(() => new Promise((ok) => { answer = ok; }));
        await draw(false);
        expect([says(), control().disabled]).toEqual([null, false]);
        await click(control()); await click(control());
        expect(onAct).toHaveBeenCalledTimes(1);
        expect([says(), control().disabled, row().getAttribute('data-on'), row().querySelector('.animate-spin') !== null]).toEqual(['Saving…', true, 'false', true]);
        // Both are one setting on the host: the other waits as well, and does not say that it is the one at work.
        expect([control('pack@m/other').disabled, row('pack@m/other').querySelector('[role="status"]')]).toEqual([true, null]);
        // Its yes comes a moment before the list that shows it: until then the old value is not shown as the result.
        await act(async () => { answer({ ok: true }); await Promise.resolve(); });
        expect([says(), row().getAttribute('data-on')]).toEqual(['Saving…', 'false']);
        await draw(true);
        expect([says(), control().disabled, control('pack@m/other').disabled, row().getAttribute('data-on')]).toEqual([null, false, false, 'true']);
    });
    it('a server the host refuses to switch stays as it was, says why, and its Retry works the same way', async () => {
        const answers: Array<(r: AccountsActResult) => void> = [];
        const { onAct, draw, row, control, click, says } = serverSwitches(() => new Promise((ok) => { answers.push(ok); }));
        await draw(false); await click(control());
        await act(async () => { answers[0]!({ ok: false, reason: 'The disk is full.' }); await Promise.resolve(); });
        expect([says(), control().disabled, row().getAttribute('data-on')]).toEqual([null, false, 'false']);
        const refused = place.querySelector('[data-account-refused="plugin-server"]')!;
        expect(refused.textContent).toContain('The disk is full.');
        await click(refused.querySelector<HTMLElement>('[data-action="account-retry"]')!);
        expect([onAct.mock.calls.length, says(), control().disabled, place.querySelector('[data-account-refused]')]).toEqual([2, 'Saving…', true, null]);
    });
    it('a server whose switch gets no answer says so after 30 s and can be pressed again', async () => {
        vi.useFakeTimers();
        try {
            const { onAct, draw, row, control, click, says } = serverSwitches(() => new Promise(() => {}));
            await draw(false); await click(control());
            await act(async () => { await vi.advanceTimersByTimeAsync(NO_ANSWER_MS - 100); });
            expect(says()).toBe('Saving…');
            await act(async () => { await vi.advanceTimersByTimeAsync(200); });
            expect([says(), control().disabled, row().getAttribute('data-on')]).toEqual(['No answer yet', false, 'false']);
            await click(control());
            expect([onAct.mock.calls.length, says()]).toEqual([2, 'Saving…']);
            // The host has it after all: over, with or without an answer.
            await draw(true);
            expect([says(), control().disabled]).toEqual([null, false]);
        } finally { vi.useRealTimers(); }
    });
});
