/**
 * AN AGENT'S SKILLS, SWITCHED ON AND OFF (Tynn #1114), the way its MCP servers are (Tynn #628, core/agent-mcp.ts).
 *
 * `skillsOff` on the agent's record: the skills switched off for it, by the name its CLI reports. Kept there, and handed
 * to its provider when its next session starts (main/session-host.ts realDriverFor) and when its Take Over window opens
 * (main/take-over-launch.ts, Tynn #1764), so one agent's switch is never
 * another's, and a skill in the workspace's own folder stays for the agents that keep it on:
 *
 * - Claude Code: a deny rule for the skill, `Skill(<name>)` and `Skill(<name> *)` (a call with arguments), passed as the
 *   CLI's own `--disallowed-tools` (prism-acp's `disallowedTools`). Claude Code's skills page: "`Skill(name)` for exact
 *   match, `Skill(name *)` for prefix match with any arguments".
 * - Codex: a per-thread config rule, `skills.config = [{ name, enabled: false }]` (prism-acp's `config`). Codex's config
 *   reference: "Enable or disable skills by name or path. If several rules match a skill, the last one wins."
 *
 * Neither is synced to Tynn: the agent's MCP switches are not either, today; both live on the record (agents.json).
 */
import type { ProviderCommand } from './provider-commands.js';

export const SKILL_WORDS = {
    invalid: 'Name the skill, and say on or off.',
    note: (agent: string) => `Each skill ${agent}’s CLI reported, with its switch. A skill switched off cannot be used by ${agent} from its next session start and in every Take Over window opened after; it stays in its folder for every other agent.`,
    saved: (agent: string) => `Saved. It applies the next time ${agent} starts a session or is taken over.`,
} as const;

/**
 * A name a CLI could report for a skill and a deny rule can carry whole: letters, digits and `. _ - : @ /` (a plugin's
 * skill is `plugin:skill`). No space, bracket or control character: those would change what the rule says.
 */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;

export interface SkillRow { readonly name: string; readonly description: string; readonly on: boolean }

const names = (list: Iterable<string>): string[] => [...new Set(list)].sort((a, b) => a.localeCompare(b));
const kept = (list: readonly string[] | undefined): string[] => (list ?? []).filter((n) => SKILL_NAME.test(n));

/** The record with that one skill on or off; a name that is not a skill's, or a value that is not on/off, is refused. */
export function withSkill(record: { readonly skillsOff?: readonly string[] | undefined }, name: unknown, on: unknown): { ok: true; record: { skillsOff: string[] } } | { ok: false; reason: string } {
    if (typeof name !== 'string' || !SKILL_NAME.test(name) || typeof on !== 'boolean') return { ok: false, reason: SKILL_WORDS.invalid };
    const rest = kept(record.skillsOff).filter((n) => n !== name);
    return { ok: true, record: { skillsOff: on ? names(rest) : names([...rest, name]) } };
}

/**
 * The Skills tab's switches: every skill the CLI reported (a command is not a skill), on unless switched off; then each
 * one switched off that the CLI no longer reports, so it can be switched back on.
 */
export function skillRows(commands: readonly ProviderCommand[], skillsOff: readonly string[] = []): SkillRow[] {
    const off = new Set(kept(skillsOff));
    const reported = commands.filter((c) => c.source === 'skill');
    const seen = new Set(reported.map((c) => c.name));
    return [
        ...reported.map((c) => ({ name: c.name, description: c.description, on: !off.has(c.name) })),
        ...names([...off].filter((n) => !seen.has(n))).map((name) => ({ name, description: '', on: false })),
    ];
}

/** What the provider is told at launch for the skills switched off; `{}` when none (or a provider with no such switch). */
export function skillPolicyOptions(provider: string, record: { readonly skillsOff?: readonly string[] | undefined }): { disallowedTools?: string[]; config?: { readonly 'skills.config': readonly { readonly name: string; readonly enabled: boolean }[] } } {
    const off = names(kept(record.skillsOff));
    if (off.length === 0) return {};
    if (provider === 'claude') return { disallowedTools: off.flatMap((n) => [`Skill(${n})`, `Skill(${n} *)`]) };
    if (provider === 'codex') return { config: { 'skills.config': off.map((name) => ({ name, enabled: false })) } };
    return {};
}

/** The same for a Take Over window, which is told on its command line and by its own settings file (Tynn #1764): Codex's one `-c` value, with no quotation mark a batch file could trip on. */
export function skillPolicyLaunch(record: { readonly skillsOff?: readonly string[] | undefined }): { claude: { permissions?: { deny: string[] } }; codex: string[] } {
    const deny = skillPolicyOptions('claude', record).disallowedTools, rules = skillPolicyOptions('codex', record).config?.['skills.config'];
    return { claude: deny ? { permissions: { deny } } : {}, codex: rules ? [`skills.config=[${rules.map((r) => `{name='${r.name}',enabled=${r.enabled}}`).join(',')}]`] : [] };
}
