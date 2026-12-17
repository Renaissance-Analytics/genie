import { describe, expect, it } from 'vitest';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { moreGenieTools } from '../src/main/mcp-tools-more.js';
import { SITES_TOOL } from '../src/main/mcp-tools-hosting.js';

/**
 * WHAT GENIE TELLS AN AGENT ABOUT SERVICES (the owner, 2026-10-14: agents use Genie's MCP tools for all configuration;
 * Genie, not the agent, sets up and starts sites and services). The skills Genie writes into every workspace used to
 * send an agent to `manageTerminals` "for shells, builds and services" — i.e. to run docker in a terminal. They now
 * name the `services` and `sites` tools, and every line that mentions docker says never.
 */

const lines = GENIE_SKILLS.flatMap((s) => s.body.split('\n').map((line) => ({ skill: s.name, line })));

describe('the skills Genie writes', () => {
    it('never send an agent to a terminal for services — counted, the offending lines named (control: terminals ARE still named)', () => {
        const terminalLines = lines.filter((l) => l.line.includes('`manageTerminals`'));
        expect(terminalLines.length).toBeGreaterThan(0);
        expect(terminalLines.filter((l) => /service/i.test(l.line) && !/service variables/i.test(l.line)).map((l) => `${l.skill}: ${l.line}`)).toEqual([]);
    });

    it('name the services and sites tools — in the general skill and in one of their own', () => {
        const genie = GENIE_SKILLS.find((s) => s.name === 'genie')!;
        expect(genie.body).toContain('`services`');
        expect(genie.body).toContain('`sites`');
        const own = GENIE_SKILLS.find((s) => s.name === 'genie-services');
        expect(own?.description).toMatch(/never docker/i);
        expect(own?.body).toMatch(/`services` with action `add`/);
        expect(own?.body).toMatch(/`sites` with action `add`/);
    });

    it('name the processes tool (P3) — in the general skill, in one of its own, and the terminals skill sends work that must keep running to it', () => {
        const genie = GENIE_SKILLS.find((s) => s.name === 'genie')!;
        expect(genie.body).toMatch(/^- `processes` for anything that must keep running/m);
        const own = GENIE_SKILLS.find((s) => s.name === 'genie-processes');
        expect(own?.description).toMatch(/never nohup/i);
        for (const action of ['list', 'logs', 'add']) expect(own?.body).toContain(`\`processes\` with action \`${action}\``);
        expect(own?.body).toMatch(/`add`[^\n]*asks the person first/);
        expect(own?.body).toMatch(/`remove` asks the person/);
        const terminals = GENIE_SKILLS.find((s) => s.name === 'genie-terminals')!;
        expect(terminals.body).toMatch(/must keep running[^\n]*`processes`/);
        // The terminals skill no longer offers itself for "a long-running service".
        expect(terminals.description).not.toMatch(/long-running/);
    });

    it('every line that names nohup says never — counted (control: the skills DO name it)', () => {
        const nohup = lines.filter((l) => /nohup/i.test(l.line));
        expect(nohup.length).toBeGreaterThanOrEqual(2);
        expect(nohup.filter((l) => !/never/i.test(l.line)).map((l) => `${l.skill}: ${l.line}`)).toEqual([]);
    });

    it('every line that mentions docker says never — counted (control: the skills DO mention it)', () => {
        const docker = lines.filter((l) => /docker/i.test(l.line));
        expect(docker.length).toBeGreaterThanOrEqual(2);
        expect(docker.filter((l) => !/never/i.test(l.line)).map((l) => `${l.skill}: ${l.line}`)).toEqual([]);
    });
});

describe('the manageTerminals tool', () => {
    it('points an agent at `services` and `sites`, and never at docker in a terminal', () => {
        const never = (() => { throw new Error('not exercised'); }) as never;
        const [, terminals] = moreGenieTools({ knowledge: never, terminals: never, approve: async () => 'denied', resolveCaller: () => null });
        const description = terminals!.definition.description ?? '';
        expect(terminals!.definition.name).toBe('manageTerminals');
        expect(description).toMatch(/`services` tool/);
        expect(description).toMatch(/`sites` tool/);
        expect(description).toMatch(/never run `docker`/);
    });
});

/**
 * SITES ARE NOT FOR SMOKE TESTS (the owner, 2026-12-16: "make sure that the genie sites guide mentions that genie sites
 * are not for smoke testing, only for persistent sites and services"). Sites and services are for things that keep
 * running; a test runs in the project's own test setup. The rule is in the skill, the tool's own description and the
 * automation recipe's sites row, so an agent meets it wherever it reads about sites first.
 */
describe('sites and services are only for things that keep running', () => {
    const NOT_FOR_TESTS = /not for smoke tests, quick checks, previews of unmerged work/;
    const TESTS_GO = /test runs in the project.s own test setup \(its CI or test machines\)/;

    it('the services-and-sites skill says it, and where a test runs instead', () => {
        const body = GENIE_SKILLS.find((s) => s.name === 'genie-services')!.body;
        expect(body).toMatch(/Sites and services are for things that keep running/);
        expect(body).toMatch(NOT_FOR_TESTS);
        expect(body).toMatch(TESTS_GO);
    });

    it('the sites tool says it', () => {
        expect(SITES_TOOL.description).toMatch(/only for something that keeps running/);
        expect(SITES_TOOL.description).toMatch(NOT_FOR_TESTS);
        expect(SITES_TOOL.description).toMatch(TESTS_GO);
    });

    it('the automation recipe offers sites only for something that keeps running (control: the row is there)', () => {
        const body = GENIE_SKILLS.find((s) => s.name === 'genie-automation')!.body;
        const row = body.split('\n').find((l) => l.endsWith('| `sites` |')) ?? '';
        expect(row).not.toBe('');
        expect(row).toMatch(/keeps running/);
        expect(row).toMatch(/not a smoke test/);
    });
});
