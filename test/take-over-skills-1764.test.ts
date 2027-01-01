import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SKILL_WORDS } from '../src/core/agent-skill-switches.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { unsafeBatchArgument } from '../src/core/program-lookup.js';
import { takeOverLaunch } from '../src/main/take-over-launch.js';

/*
 * A SKILL SWITCHED OFF FOR AN AGENT IS OFF IN ITS TAKE OVER WINDOW TOO (Tynn #1764), and stays on for every other agent: its window
 * is told what its session is told, for that one start and in no file of the person's or the workspace's. What the real Claude Code
 * makes of it is measured by scripts/skill-off-real-cdp.mjs.
 */
let dir: string;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'take-over-skills-'))); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

async function launched(provider: 'claude' | 'codex', skillsOff?: readonly string[], noTynn = false) {
    const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'fixture', provider, name: 'atlas' }), ...(skillsOff ? { skillsOff } : {}) };
    const got = await takeOverLaunch(record, {
        configured: () => undefined,
        lookup: { platform: 'linux', env: { PATH: '/usr/bin' }, isFile: (path) => path === `/usr/bin/${provider}`, readText: () => '' },
        tynn: async () => (noTynn ? { server: null, why: 'offline' } : { server: { type: 'http', name: 'tynn', url: 'https://tynn.example/mcp', headers: [{ name: 'Authorization', value: 'Bearer synthetic' }] }, why: null }),
        places: [join(dir, 'genie')], restrict: async () => {},
    });
    if (!got.ok) throw new Error(got.reason);
    const { args } = parseCommandLine(got.command), at = args.indexOf('--settings');
    return { args, command: got.command, settings: at < 0 ? null : JSON.parse(readFileSync(args[at + 1]!, 'utf8')) as Record<string, unknown> };
}

describe('Claude Code', () => {
    it('is told to refuse the skill, called alone and with arguments, beside what it is told already', async () => {
        const { settings } = await launched('claude', ['deploy', 'fancy-ui:components']);
        expect(settings).toEqual({ attribution: { commit: '', pr: '' }, permissions: { deny: ['Skill(deploy)', 'Skill(deploy *)', 'Skill(fancy-ui:components)', 'Skill(fancy-ui:components *)'] } });
        expect((await launched('claude', ['deploy'], true)).settings).toMatchObject({ deniedMcpServers: [{ serverName: 'tynn' }], permissions: { deny: ['Skill(deploy)', 'Skill(deploy *)'] } });
    });

    it('CONTROL: an agent with none off, or a name that is no skill’s, is told nothing', async () => {
        for (const off of [undefined, [], ['a b', 'x)', '']]) expect((await launched('claude', off)).settings).toEqual({ attribution: { commit: '', pr: '' } });
    });
});

describe('Codex', () => {
    const switches = (args: readonly string[]) => args.filter((_a, i) => args[i - 1] === '-c').filter((a) => a.startsWith('skills.'));

    it('is told so for this one start, in one word of its command line', async () => {
        const { args } = await launched('codex', ['deploy', 'fancy-ui:components']);
        expect(switches(args)).toEqual(["skills.config=[{name='deploy',enabled=false},{name='fancy-ui:components',enabled=false}]"]);
        expect(unsafeBatchArgument('C:/npm/codex.cmd', args), 'also where Codex is a batch file').toBeNull();
    });

    it('CONTROL: an agent with none off is told nothing of skills', async () => {
        expect(switches((await launched('codex')).args)).toEqual([]);
        expect(switches((await launched('codex', ['x)', "a'b"])).args)).toEqual([]);
    });
});

it('the Skills page says where the switch holds', () => {
    expect(SKILL_WORDS.note('atlas')).toContain('from its next session start and in every Take Over window opened after');
    expect(SKILL_WORDS.saved('atlas')).toBe('Saved. It applies the next time atlas starts a session or is taken over.');
});
