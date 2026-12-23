import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sharedProtocol } from '../src/core/genie-protocol.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { routerText } from '../src/main/agent-routers.js';
import { CLAUDE_LAUNCH_SETTINGS, claudeLaunchSettingsFile } from '../src/main/claude-launch-settings.js';
import { configSyncTargets, writeAgentProtocol } from '../src/main/config-sync-targets.js';
import { writeGenieInstructions } from '../src/main/genie-instructions.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import type { TerminalOptions } from '../src/main/terminal-host.js';

/**
 * NO CO-AUTHOR AND NO "GENERATED WITH" LINE (Tynn #1253; the owner: "That should be part of the genie protocol"). Said to every
 * provider in the one file they all read, and switched off where Genie starts Claude Code's own terminal interface: in settings
 * given on that command line, never in a settings file of the person's. What the real CLI then tells the agent is measured in a
 * test VM (test/live/attribution-1253.live.ts).
 */
const RULE = /No co-author line and no “Generated with …” line in a commit message or a pull request description/;
const W = '/w/project';

function disk(seed: Record<string, string> = {}) {
    const files = new Map(Object.entries(seed));
    return {
        files,
        read: async (path: string) => files.get(path) ?? null,
        write: async (path: string, text: string) => { files.set(path, text); },
        exists: async (path: string) => files.has(path),
        list: async (path: string) => [...files.keys()].filter((f) => f.startsWith(`${path}/`)).map((f) => f.slice(path.length + 1)),
    };
}

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'no-attribution-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

describe('the protocol says it', () => {
    it.each(['tynn', 'files'] as const)('to every provider, with the work planned in %s: the rule, that it stands against the CLI’s own words, and who can ask for one', (tracking) => {
        const text = sharedProtocol([], tracking);
        expect(text).toMatch(RULE);
        expect(text).toMatch(/even when your own CLI tells you to add one/);
        expect(text).toMatch(/unless `RULES\.md` asks for one/);
        expect(text).toMatch(/Leave commits already made as they are/);
    });

    it('Claude Code and Codex both read that file', () => {
        for (const harness of ['claude', 'codex'] as const) expect(routerText(harness, { readme: false, operator: false }), harness).toContain('@.agents/_genie/shared.md');
    });

    it('a workspace that has the older text gets it at the next sync, and the sync after that writes nothing', async () => {
        const shared = `${W}/.agents/_genie/shared.md`;
        const fs = disk({ [shared]: '## Genie 2\n\nThe text of an older Genie.\n', [`${W}/RULES.md`]: '# Workspace rules\n\nUse tabs.\n' });
        const sync = () => writeAgentProtocol({ workspacePath: W, fs, enabled: true, tools: [] });
        await sync();
        expect(fs.files.get(shared)).toMatch(RULE);
        const after = new Map(fs.files); let writes = 0;
        const write = fs.write; fs.write = async (path, text) => { writes += 1; await write(path, text); };
        await sync();
        expect(writes).toBe(0);
        expect(fs.files).toEqual(after);
    });

    it('an agent in a workspace that is not trusted is told too, on either provider', async () => {
        const files = await writeGenieInstructions(join(dir, 'untrusted'), []);
        expect(files.promptText).toMatch(RULE);
        expect(files.codexPromptText).toMatch(RULE);
    });
});

describe('the settings Genie gives Claude Code at launch', () => {
    it('take away the commit and the pull request text, and say nothing else', () => {
        expect(CLAUDE_LAUNCH_SETTINGS).toEqual({ attribution: { commit: '', pr: '' } });
    });

    it('are a file of Genie’s own, written once: a file already right is left', () => {
        const file = claudeLaunchSettingsFile(dir)!;
        expect(file.startsWith(dir)).toBe(true);
        expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(CLAUDE_LAUNCH_SETTINGS);
        const before = statSync(file).mtimeMs;
        expect(claudeLaunchSettingsFile(dir)).toBe(file);
        expect(statSync(file).mtimeMs).toBe(before);
        writeFileSync(file, '{}');
        expect(claudeLaunchSettingsFile(dir)).toBe(file);
        expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(CLAUDE_LAUNCH_SETTINGS);
        expect(readdirSync(join(file, '..')), 'no temporary file is left').toHaveLength(1);
    });

    it('cannot be written: none, said in the log, and nothing throws', () => {
        writeFileSync(join(dir, 'in-the-way'), '');
        const said: string[] = [];
        expect(claudeLaunchSettingsFile(join(dir, 'in-the-way'), (line) => said.push(line))).toBeNull();
        expect(said).toHaveLength(1);
    });

    it('never reach a settings file of the workspace', async () => {
        const fs = disk();
        const flags = { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true };
        for (const target of configSyncTargets({ workspacePath: W, fs, flags })) await target.write({ GENIE_MCP_URL: 'http://127.0.0.1:4242/mcp', GENIE_MCP_TOKEN: 'tok' });
        expect([...fs.files.keys()], 'CONTROL: the sync wrote the workspace’s settings').toContain(`${W}/.claude/settings.local.json`);
        for (const [file, text] of fs.files) expect(text, file).not.toMatch(/attribution|includeCoAuthoredBy/);
    });
});

describe('Take Over starts Claude Code with them', () => {
    function takeOver(provider: 'claude' | 'codex', settings: string | null, tui: string = provider) {
        const opened: TerminalOptions[] = [];
        const host = new TakeOverHost({
            terminals: { open: (o: TerminalOptions) => { opened.push(o); return { id: 'term_1', pid: 1, shell: '', scrollback: '' }; }, close: () => true, onData: () => () => {}, onExit: () => () => {} },
            openWindow: () => {},
            claudeSettings: () => settings,
        });
        expect(host.start(agentRecord({ id: mintAgentId(), workspaceId: 'fixture', provider, name: 'fixture' }), '/work', tui)).toMatchObject({ ok: true });
        return parseCommandLine(opened[0]!.command!);
    }

    it('on its command line, as one argument each, a folder with a space included', () => {
        expect(takeOver('claude', '/home/a person/.genie/claude-launch/settings.json')).toEqual({ command: 'claude', args: ['--settings', '/home/a person/.genie/claude-launch/settings.json'] });
    });

    it('Codex, which has no such setting, is started as it was', () => {
        expect(takeOver('codex', '/home/person/settings.json')).toEqual({ command: 'codex', args: [] });
    });

    it.each([['no file', null], ['a path a batch file would read a command from', 'C:\\Users\\a&b\\settings.json'], ['a path with a quote', '/home/a"b/settings.json']])('%s: it opens all the same, without them', (_name, settings) => {
        expect(takeOver('claude', settings)).toEqual({ command: 'claude', args: [] });
    });

    it('wired: genie-host gives it the file in its own folder', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/claudeSettings: \(\) => claudeLaunchSettingsFile\(join\(runtime, 'claude-launch'\)/);
    });
});
