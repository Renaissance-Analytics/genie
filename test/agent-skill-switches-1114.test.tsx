import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { AGENT_SCOPED_METHODS, capabilityOf, REMOTE_METHODS } from '../src/core/remote-protocol.js';
import { SKILL_WORDS, skillPolicyOptions, skillRows, withSkill } from '../src/core/agent-skill-switches.js';
import type { ProviderExtensions } from '../src/core/provider-commands.js';
import { setSkill } from '../src/main/agent-ops-host.js';
import { Registry } from '../src/main/registry.js';
import { Store } from '../src/main/store.js';
import { SkillsAndCommands } from '../src/renderer/components/AgentSkills.js';

/**
 * SKILLS, SWITCHED ON AND OFF PER AGENT (Tynn #1114), the way its MCP servers are (Tynn #628). The Skills tab only listed
 * what the agent's CLI reported; now each skill has a switch. Off is kept on THAT agent's record and handed to its provider
 * at its next session start, so the skill is really not available to it — not a stored flag the CLI never hears:
 *
 * - Claude Code: a deny rule for the skill (`Skill(<name>)`, and `Skill(<name> *)` for a call with arguments), passed as the
 *   CLI's own `--disallowed-tools`. Checked here through prism-acp's REAL argument builder (`claudeArgs`), which also
 *   validates each rule.
 * - Codex: a per-thread config rule `skills.config = [{ name, enabled: false }]` (Codex's config reference: "Enable or
 *   disable skills by name or path … the last one wins"). Checked here on the wire: a real prism-acp CodexDriver starts a
 *   stand-in Codex app-server (scripts/stub-codex.mjs), which writes down the `skills` config its thread/start carried.
 *
 * The switches are kept on the agent's record only, as the MCP switches are; neither is synced to Tynn today.
 */
const captured = vi.hoisted(() => [] as Array<{ provider: string; options: Record<string, unknown> }>);
vi.mock('@particle-academy/prism-acp', async (original) => {
    const real = await original<typeof import('@particle-academy/prism-acp')>();
    return {
        ...real,
        ClaudeDriver: class { constructor(options: Record<string, unknown>) { captured.push({ provider: 'claude', options }); } },
        CodexDriver: class { constructor(options: Record<string, unknown>) { captured.push({ provider: 'codex', options }); } },
        __realCodexDriver: real.CodexDriver,
    };
});
import * as prism from '@particle-academy/prism-acp';
import { realDriverFor } from '../src/main/session-host.js';

const src = (p: string) => readFileSync(p, 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n');
const agent = (provider: 'claude' | 'codex', name: string, skillsOff?: readonly string[]) => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider, name }), ...(skillsOff ? { skillsOff } : {}) });
const launched = (record: ReturnType<typeof agent>, extras: Record<string, unknown> = {}) => {
    realDriverFor(record, '/workspace', null, { mcpServers: [], ...extras } as never)!({ cwd: '/workspace', events: {} });
    return captured.at(-1)!;
};

const EXT: ProviderExtensions = {
    commands: [
        { name: 'deploy', description: 'Ship it', source: 'skill' },
        { name: 'fancy-ui:components', description: 'Fancy parts', source: 'skill' },
        { name: 'compact', description: 'Compact the chat', source: 'command' },
    ],
    plugins: null,
    subagents: null,
};

describe('the switch', () => {
    it('off, then on again', () => {
        expect(withSkill({}, 'deploy', false)).toEqual({ ok: true, record: { skillsOff: ['deploy'] } });
        expect(withSkill({ skillsOff: ['deploy', 'review'] }, 'deploy', true)).toEqual({ ok: true, record: { skillsOff: ['review'] } });
        // Off twice is still one entry.
        expect(withSkill({ skillsOff: ['deploy'] }, 'deploy', false)).toEqual({ ok: true, record: { skillsOff: ['deploy'] } });
    });

    it('a name that could not be a skill (empty, a space, a bracket, a line break) or a value that is not on/off is refused', () => {
        for (const bad of ['', 'a b', 'x)', 'a\nb', 7, null]) expect(withSkill({}, bad, false)).toEqual({ ok: false, reason: SKILL_WORDS.invalid });
        expect(withSkill({}, 'deploy', 'no')).toEqual({ ok: false, reason: SKILL_WORDS.invalid });
    });
});

describe('what is listed', () => {
    it('every skill the CLI reported, on unless switched off; commands are not skills and get no row', () => {
        expect(skillRows(EXT.commands, ['deploy']).map((r) => `${r.name}:${r.on ? 'on' : 'off'}`)).toEqual(['deploy:off', 'fancy-ui:components:on']);
    });
    it('a skill switched off stays listed, off, even when the CLI no longer reports it — so it can be switched back on', () => {
        expect(skillRows(EXT.commands, ['old-skill']).map((r) => `${r.name}:${r.on ? 'on' : 'off'}`)).toEqual(['deploy:on', 'fancy-ui:components:on', 'old-skill:off']);
    });
});

describe('what the provider is told', () => {
    it('claude: a deny rule per skill switched off, with and without arguments', () => {
        expect(skillPolicyOptions('claude', { skillsOff: ['deploy', 'fancy-ui:components'] })).toEqual({ disallowedTools: ['Skill(deploy)', 'Skill(deploy *)', 'Skill(fancy-ui:components)', 'Skill(fancy-ui:components *)'] });
    });
    it('codex: a skills.config rule per skill, by name, disabled', () => {
        expect(skillPolicyOptions('codex', { skillsOff: ['deploy'] })).toEqual({ config: { 'skills.config': [{ name: 'deploy', enabled: false }] } });
    });
    it('CONTROL: nothing switched off, nothing said', () => {
        expect(skillPolicyOptions('claude', {})).toEqual({});
        expect(skillPolicyOptions('codex', { skillsOff: [] })).toEqual({});
    });
});

describe('the launch: really not available to that agent', () => {
    it('claude: the switched-off skill is denied in THAT agent\'s CLI arguments (prism-acp\'s own builder), and not in another agent\'s', () => {
        const off = launched(agent('claude', 'atlas', ['deploy']));
        expect(off.options.disallowedTools).toEqual(['Skill(deploy)', 'Skill(deploy *)']);
        const args = prism.claudeArgs(off.options as never, undefined, undefined);
        const at = args.indexOf('--disallowed-tools');
        expect(at, args.join(' ')).toBeGreaterThan(-1);
        expect(args.slice(at + 1, at + 3)).toEqual(['Skill(deploy)', 'Skill(deploy *)']);
        const other = launched(agent('claude', 'bolt'));
        // The driver takes some tools of its own away from every agent that asks; no skill is among them.
        expect(prism.claudeArgs(other.options as never, undefined, undefined).filter((a) => a.startsWith('Skill'))).toEqual([]);
    });

    it('codex: the rule is in THAT agent\'s thread config, beside the untrusted-workspace settings when there are some', () => {
        expect(launched(agent('codex', 'atlas', ['deploy'])).options.config).toEqual({ 'skills.config': [{ name: 'deploy', enabled: false }] });
        expect(launched(agent('codex', 'bolt')).options.config).toBeUndefined();
        const untrusted = { promptFile: '/g/p.md', pluginDir: '/g/plugin', promptText: 'x' };
        expect(launched(agent('codex', 'atlas', ['deploy']), { untrusted }).options.config).toEqual({ project_doc_max_bytes: 0, 'skills.include_instructions': false, 'skills.config': [{ name: 'deploy', enabled: false }] });
    });

    it('codex, on the wire: the stand-in app-server\'s thread/start carried the disabled skill', async () => {
        const options = launched(agent('codex', 'atlas', ['deploy'])).options;
        const dir = await mkdtemp(join(tmpdir(), 'genie-skill-switch-1114-'));
        const journal = join(dir, 'thread-config.log');
        const Real = (prism as unknown as { __realCodexDriver: typeof prism.CodexDriver }).__realCodexDriver;
        const driver = new Real({ cwd: dir, binary: process.execPath, binaryArgs: [resolve('scripts/stub-codex.mjs'), '--record-thread-config', journal], parentEnv: { ...process.env, CODEX_HOME: dir }, config: options.config as never }, {});
        try {
            driver.start();
            await driver.ready;
            const lines = (await readFile(journal, 'utf8')).trim().split(/\r?\n/).map((l) => JSON.parse(l) as { method: string; skills: Record<string, unknown> });
            const start = lines.find((l) => l.method === 'thread/start');
            expect(start, JSON.stringify(lines)).toBeDefined();
            expect(JSON.stringify(start!.skills)).toContain('"name":"deploy","enabled":false');
        } finally {
            await driver.stop({ graceMs: 0 });
            if (dirname(resolve(dir)) !== resolve(tmpdir()) || !basename(dir).startsWith('genie-skill-switch-1114-')) throw new Error('Refusing fixture cleanup outside its temporary root');
            await rm(dir, { recursive: true, force: true });
        }
    });
});

describe('kept on the agent\'s record', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie2-skill-switch-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
    const open = async () => { const r = new Registry(new Store(dir)); await r.load({ name: 'host', healthy: true }); return r; };

    it('set through the host\'s agent operation, kept across a reload, and one agent\'s only', async () => {
        const registry = await open();
        await registry.addWorkspace({ id: 'orbit', path: '/w/orbit' });
        const a = await registry.register({ workspaceId: 'orbit', provider: 'claude', name: 'atlas' });
        const b = await registry.register({ workspaceId: 'orbit', provider: 'claude', name: 'bolt' });
        expect(await setSkill({ registry } as never, a.id, 'deploy', false)).toMatchObject({ ok: true });
        const again = await open();
        expect(again.find(a.id)?.skillsOff).toEqual(['deploy']);
        expect(again.find(b.id)?.skillsOff ?? []).toEqual([]);
        expect(await setSkill({ registry: again } as never, a.id, 'deploy', true)).toMatchObject({ ok: true });
        expect((await open()).find(a.id)?.skillsOff ?? []).toEqual([]);
    });

    it('a bad name is refused in words and nothing is written; an agent that is not there is refused', async () => {
        const registry = await open();
        await registry.addWorkspace({ id: 'orbit', path: '/w/orbit' });
        const a = await registry.register({ workspaceId: 'orbit', provider: 'claude', name: 'atlas' });
        expect(await setSkill({ registry } as never, a.id, 'a b', false)).toEqual({ ok: false, reason: SKILL_WORDS.invalid });
        expect(registry.find(a.id)?.skillsOff ?? []).toEqual([]);
        expect(await setSkill({ registry } as never, 'agent_nope', 'deploy', false)).toMatchObject({ ok: false });
    });
});

describe('the page', () => {
    const draw = (more: Partial<Parameters<typeof SkillsAndCommands>[0]> = {}) => renderToStaticMarkup(<SkillsAndCommands extensions={EXT} provider="claude" agentName="atlas" skillsOff={['deploy']} onSetSkill={async () => ({ ok: true })} {...more} />);
    const row = (html: string, name: string) => { const at = html.indexOf(`data-command="${name}"`); return html.slice(at, html.indexOf('</li>', at)); };

    it('a skill has a Fancy switch, on or off as kept; a command has none', () => {
        expect(row(draw(), 'deploy')).toMatch(/data-skill-switch="deploy"[\s\S]*role="switch" aria-checked="false"|role="switch" aria-checked="false"[\s\S]*data-skill-switch="deploy"/);
        expect(row(draw(), 'fancy-ui:components')).toMatch(/role="switch" aria-checked="true"/);
        expect(row(draw(), 'compact')).not.toMatch(/role="switch"/);
    });

    it('says when a change applies', () => {
        expect(draw()).toContain(SKILL_WORDS.note('atlas'));
        expect(SKILL_WORDS.saved('atlas')).toBe('Saved. It applies the next time atlas starts a session or is taken over.');
    });

    it('a skill switched off that the CLI no longer reports is still listed, off', () => {
        expect(row(draw({ skillsOff: ['old-skill'] }), 'old-skill')).toMatch(/role="switch" aria-checked="false"/);
    });

    it('CONTROL: a window that cannot change them shows the list and no switch', () => {
        const html = renderToStaticMarkup(<SkillsAndCommands extensions={EXT} provider="claude" />);
        expect(html).toContain('data-command="deploy"');
        expect(html).not.toMatch(/role="switch"/);
    });
});

describe('carried to every window', () => {
    it('a write, scoped to its agent, in the protocol', () => {
        expect(REMOTE_METHODS).toContain('agents.setSkill' as never);
        expect(capabilityOf('agents.setSkill' as never)).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.setSkill' as never);
    });

    it('the host answers it, both bridges ask it, and the launch reads it', () => {
        expect(src('src/main/host-api.ts')).toContain('return deps.agentOps.setSkill(args[0], args[1], args[2]);');
        expect(src('src/renderer/local-session.ts')).toContain('setSkill: (id, name, on) => requestAgent((agents) => agents.setSkill(id, name, on))');
        expect(src('src/renderer/remote-bridge.ts')).toMatch(/setSkill: \(agentId, name, on\) => answer\('agents\.setSkill', agentId, name, on\)/);
    });
});
