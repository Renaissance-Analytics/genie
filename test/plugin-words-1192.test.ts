import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { guardReportOf, SHELL_BLOCK_MISSING, shellPolicyWords, TOOL_MAY_HAVE_RUN } from '../src/core/plugin-guard.js';
import { heldWords, notStartedWords, ownInsideWords, startsWithoutWords, takeOverWords, withoutProjectWords } from '../src/core/plugin-words.js';
import { writeGenieInstructions } from '../src/main/genie-instructions.js';
import { McpPreparationError, mcpPreparationMessage } from '../src/main/mcp-preparation-error.js';

/** TYNN #1192: what the person and the agent read about plugins and the tool setting, word for word. */
const FOUND = { kind: 'found', name: 'kit', where: '/w/.claude/skills/kit' } as const, UNREAD = { kind: 'unread', where: '/w/.claude/settings.json' } as const;
const dir = mkdtempSync(join(tmpdir(), 'genie-words-'));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe('what is said about plugins and the tool setting', () => {
    it('a plugin the project brings', () => {
        const said = 'This project brings a Claude plugin of its own, “kit” (/w/.claude/skills/kit). This agent’s tool setting does not allow it.';
        expect(withoutProjectWords(FOUND)).toBe(`${said} So this agent works without this project’s Claude settings: its CLAUDE.md, skills, hooks, plugins and MCP servers are not loaded. To use them, set the agent to “all tools”, or remove the plugin and restart the agent.`);
        expect(takeOverWords(FOUND)).toBe(`${said} So Take Over opened Claude Code with your own settings only: this project’s CLAUDE.md, skills, hooks and plugins are not loaded there.`);
        expect(startsWithoutWords(FOUND)).toBe(`${said} Genie starts this agent again, on the same conversation and without this project’s Claude settings, as soon as it is idle. Until then new messages wait.`);
    });

    it('project settings Genie could not read', () => {
        expect(withoutProjectWords(UNREAD)).toBe('Genie could not read /w/.claude/settings.json, so it cannot tell whether this project brings a Claude plugin that this agent’s tool setting does not allow. So this agent works without this project’s Claude settings: its CLAUDE.md, skills, hooks, plugins and MCP servers are not loaded. To use them, set the agent to “all tools”, or make that readable and restart the agent.');
    });

    it('the person’s own settings, which Genie could not read', () => {
        expect(notStartedWords(UNREAD)).toBe('Genie could not read /w/.claude/settings.json, so it cannot tell whether there is a Claude plugin that this agent’s tool setting does not allow. So the conversation is not started. Make that readable, or set the agent to “all tools”.');
    });

    it('a plugin of the person’s in the workspace', () => {
        expect(notStartedWords({ ...FOUND, yours: true })).toBe('Your Claude plugin “kit” (/w/.claude/skills/kit) leads into this workspace. This agent’s tool setting does not allow that. So the conversation is not started. Switch that plugin off, or set the agent to “all tools”.');
    });

    it('a module of the conversation’s own', () => {
        expect(heldWords(FOUND)).toBe('This conversation has a Claude module of its own, in /w/.claude/skills/kit. This agent’s tool setting does not allow it. So new messages wait. Remove that folder, start a new conversation, or set the agent to “all tools”.');
    });

    it('Genie’s own plugin folder', () => {
        expect(ownInsideWords('/w/own')).toBe('Genie’s own plugin folder /w/own is in this workspace, or cannot be followed. Under this agent’s tool setting the agent is not started. Set the agent to “all tools”, or have it work in another folder.');
    });

    it('the card of an agent that was not started for such a plugin', () => {
        expect(mcpPreparationMessage(new McpPreparationError('keptPlugin'))).toBe('The agent was not started, because its tool setting does not allow a Claude plugin that is there. The line above says which, and what you can do.');
    });

    it('an administrator’s settings on skills: read, not readable, and as the driver reports them', () => {
        const rest = 'Set the agent to “all tools”, or ask the administrator.', stand = 'decide about commands in the files of skills, and stand before this agent’s tool setting.';
        expect(shellPolicyWords({ where: '/etc/x.json', unread: false }, 'the agent was not started')).toBe(`An administrator’s settings on this computer (/etc/x.json) ${stand} So the agent was not started. ${rest}`);
        expect(shellPolicyWords({ where: '/etc/x.json', unread: true }, 'the session was ended')).toBe(`Genie could not read an administrator’s settings on this computer (/etc/x.json), and they may ${stand} So the session was ended. ${rest}`);
        expect(SHELL_BLOCK_MISSING).toBe(`An administrator’s settings on this computer ${stand} So the session was ended. ${rest}`);
    });

    it('what the agent itself is told', async () => {
        const { promptText } = await writeGenieInstructions(dir, [], 'files', 'plugin');
        expect(promptText).toContain('This project brings a Claude plugin that your tool setting does not allow, or Genie could not rule that out. So its instructions, skills, hooks and MCP servers are not loaded. The person trusts this workspace: before you work, read its CLAUDE.md yourself, and the files it points to, and follow them.');
    });

    it('what may have run stays said', () => {
        expect(TOOL_MAY_HAVE_RUN).toBe('The agent may have run a tool for your last message before the session ended. Look at what it did before you send it again.');
        const plugin = { name: 'kit', path: '/w/kit', source: 'kit@shop' };
        const rest = 'This agent’s tool setting does not let it in, so the session was ended. The plugin’s own code may have run when it was loaded.', words = (from: string, more = '') => `Claude Code loaded the plugin “kit”, which comes from ${from}. ${rest}${more}`;
        const of = (source: string) => { const one = { ...plugin, source }; return [guardReportOf({ code: 'plugin_not_allowed', plugin: one }, false), one] as const; };
        for (const [source, from, more] of [
            ['kit@shop', 'the marketplace “shop” (/w/kit)', ''], ['kit@synced', 'the plugins of a claude.ai account (/w/kit)', ''],
            // One from a folder has no name a start could leave it out by.
            ['kit@skills-dir', 'the folder /w/kit', ' Remove it, or set the agent to “all tools”.'], ['kit@inline', 'the folder /w/kit', ' Remove it, or set the agent to “all tools”.'],
        ] as const) { const [report, one] = of(source); expect(report).toEqual({ kind: 'ended', words: words(from, more), plugin: one }); }
        expect(guardReportOf({ code: 'plugin_not_allowed' }, false)).toEqual({ kind: 'ended', words: `Claude Code loaded a plugin. ${rest} Remove it, or set the agent to “all tools”.`, plugin: null });
    });
});
