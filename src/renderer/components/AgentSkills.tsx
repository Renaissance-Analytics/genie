import { Button, Switch } from '@particle-academy/react-fancy';
import { useRef, useState } from 'react';
import { useWorking } from '../working.js';
import { HostButton } from './HostButton.js';
import { MCP_WORDS, type McpRow } from '../../core/agent-mcp.js';
import { notUsedWhy, PUT_IT_BACK, type CodexNotUsed, type CodexPutBack } from '../../core/codex-not-used.js';
import { commandGroups, notHereWords, type ProviderExtensions } from '../../core/provider-commands.js';
import { SKILL_WORDS, skillRows } from '../../core/agent-skill-switches.js';

type Outcome = { name: string; ok: boolean; text: string };
/**
 * A LIST OF SWITCHES THAT ASK THE HOST (Tynn #1285): one at a time, "Saving…" at its own, then that it is saved or why not. No answer for
 * 30 s is said as well, and then any can be pressed again.
 */
function useSwitches(onSet: ((name: string, on: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined, saved: string, initialBusy: string | null = null, initialOutcome: Outcome | null = null) {
    const working = useWorking(), last = useRef(0);
    const [asked, setAsked] = useState<string | null>(initialBusy);
    const [outcome, setOutcome] = useState<Outcome | null>(initialOutcome);
    const late = asked !== null && working.late('switch') ? asked : null, busy = late === null ? asked : null;
    const set = (name: string, on: boolean) => {
        if (!onSet || busy !== null) return;
        setAsked(name); setOutcome(null);
        // The one pressed last says how it ended: an answer that comes after another press is not that one's.
        const mine = (last.current += 1), over = (said: Outcome) => { if (mine === last.current) { setAsked(null); setOutcome(said); } };
        working.start('switch', () => onSet(name, on).then((r) => over({ name, ok: r.ok, text: r.ok ? saved : r.reason }), (e: unknown) => over({ name, ok: false, text: e instanceof Error ? e.message : String(e) })), { again: true });
    };
    return { busy, late, outcome, set };
}

/**
 * AN AGENT'S MCP SERVERS, EACH WITH ITS SWITCH (Tynn #628; core/agent-mcp.ts). Genie's own are required: said, and no
 * switch. A change shows progress, then that it is saved and when it applies, or the failure in its words. `onSet` absent
 * (a window that cannot change them): the list alone.
 *
 * `workspace`: the same list as a workspace's default for its agents (its name in `agentName`). On an agent's row, an off
 * it inherits from its workspace says so, and so does an on that overrides it; the switch is the override.
 */
export function McpServerSwitches({ rows: all, notUsed = [], onPutBack, agentName, workspace = false, onSet, initialBusy, initialOutcome }: { rows: readonly McpRow[]; /** What the agent goes without of Codex's own files (Tynn #1246). */ notUsed?: readonly CodexNotUsed[] | undefined; /** Absent = this window may not. */ onPutBack?: ((id: string) => Promise<CodexPutBack>) | undefined; agentName: string; workspace?: boolean | undefined; onSet?: ((name: string, on: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined; initialBusy?: string | undefined; initialOutcome?: { name: string; ok: boolean; text: string } | undefined }) {
    // A server a session once reported, and that is not used now, is one row: the one that says why.
    const rows = all.filter((row) => row.required || row.builtIn || !notUsed.some((one) => one.name === row.name && !(one.kind === 'switched-off' && one.setting)));
    const { busy, late, outcome, set } = useSwitches(onSet, workspace ? MCP_WORDS.workspaceSaved : MCP_WORDS.saved(agentName), initialBusy, initialOutcome);
    return (
        <section data-rail="mcp-servers" className="mb-5 min-w-0">
            <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">MCP servers</h3>
            <p data-mcp-note="" className="mb-2 max-w-[80ch] text-[11px] leading-normal text-[var(--fg-3)]">{workspace ? MCP_WORDS.workspaceNote : MCP_WORDS.note(agentName)}</p>
            <ul data-mcp-servers={rows.length} className="flex flex-col">
                {rows.map((row) => (
                    <li key={row.name} data-mcp-server={row.name} data-mcp-state={row.required ? 'required' : row.on ? 'on' : 'off'} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border-1)]/50 py-1.5 text-[12px]">
                        {row.label ? <span data-mcp-label="" title={row.description} className="shrink-0 text-[12px] font-medium text-[var(--fg-1)]">{row.label}</span> : null}
                        <span className="min-w-0 break-all font-mono text-[var(--fg-1)]">{row.name}</span>
                        {row.builtIn ? <span data-mcp-built-in="" className="shrink-0 text-[11px] text-[var(--fg-3)]">{MCP_WORDS.builtIn}</span> : null}
                        {row.required ? (
                            <span data-mcp-required="" className="shrink-0 text-[11px] text-[var(--fg-3)]">{MCP_WORDS.required}</span>
                        ) : onSet ? (
                            <span className="shrink-0"><Switch checked={row.on} disabled={busy !== null} aria-busy={busy === row.name ? true : undefined} onCheckedChange={(checked) => set(row.name, checked)} aria-label={workspace ? `${row.label ?? row.name}, on by default in ${agentName}` : `${row.label ?? row.name}, on for ${agentName}`} /></span>
                        ) : (
                            <span className="shrink-0 text-[11px] text-[var(--fg-3)]">{row.on ? 'On' : 'Off'}</span>
                        )}
                        {row.inherited ? <span data-mcp-inherited="" className="shrink-0 text-[11px] text-[var(--fg-3)]">{MCP_WORDS.inherited}</span> : null}
                        {row.overrides ? <span data-mcp-overrides="" className="shrink-0 text-[11px] text-[var(--fg-3)]">{MCP_WORDS.overrides}</span> : null}
                        {late === row.name ? <span data-mcp-late="" role="status" className="text-[11px] text-[var(--fg-3)]">No answer yet</span> : null}
                        {busy === row.name ? <span data-mcp-busy="" role="status" className="text-[11px] text-[var(--fg-3)]">Saving…</span> : null}
                        {outcome?.name === row.name && busy !== row.name ? (
                            outcome.ok
                                ? <span data-mcp-outcome="saved" role="status" className="min-w-0 text-[11px] text-[var(--fg-2)]">{outcome.text}</span>
                                : <span data-mcp-outcome="failed" role="alert" className="min-w-0 text-[11px] text-[var(--danger)]">{outcome.text}</span>
                        ) : null}
                    </li>
                ))}
            </ul>
            {notUsed.length > 0 ? (
                <ul data-codex-not-used={notUsed.length} className="flex flex-col">
                    {notUsed.map((row) => (
                        <li key={row.kind === 'left-out' ? `${row.name} in ${row.file}` : row.id} data-codex-entry={row.name} data-codex-state={row.kind} className="flex min-w-0 flex-col items-start gap-1 border-b border-[var(--border-1)]/50 py-1.5 text-[12px]">
                            <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="min-w-0 break-all font-mono text-[var(--fg-1)]">{row.name}</span>
                                <span data-codex-why="" className="min-w-0 text-[11px] text-[var(--fg-3)]">{notUsedWhy(row)}</span>
                                {row.kind === 'switched-off' && onPutBack ? <PutBackEntry id={row.id} onPutBack={onPutBack} /> : null}
                            </span>
                            <span data-codex-file="" className="min-w-0 max-w-full break-all font-mono text-[11px] text-[var(--fg-4)]">{row.file}</span>
                        </li>
                    ))}
                </ul>
            ) : null}
        </section>
    );
}

/** The entry Genie switched off, put back as it was (Tynn #1246): the same button in the settings and on the chat's line. */
export function PutBackEntry({ id, onPutBack }: { id: string; onPutBack: (id: string) => Promise<CodexPutBack> }) {
    return <HostButton action="codex.put-back" of={id} type="button" size="xs" data-action="put-back-entry" data-entry={id} run={() => onPutBack(id)}>{PUT_IT_BACK}</HostButton>;
}

/**
 * AN AGENT'S SETTINGS → SKILLS (Tynn #628; the owner, beta.61: "the agent skills UX is still garbage"). Read-only: what
 * the agent's own CLI reported it can run, grouped by where each comes from (core/provider-commands.ts commandGroups).
 *
 * One row per item, in ONE column. The name is whole and never shrinks; the description is the part that gives way: one
 * line, cut inside its own cell, whole on hover and when the row is opened. It was the other way round: the description
 * never shrank and the name was the only part that could, so a long description squeezed its name to "/…" or to nothing
 * and ran into a second column.
 */
export function SkillsAndCommands({ extensions: reported, provider, initialQuery = '', initiallyOpen = [], agentName = 'this agent', skillsOff = [], onSetSkill }: { extensions: ProviderExtensions; provider: string; initialQuery?: string | undefined; initiallyOpen?: readonly string[] | undefined; agentName?: string | undefined; skillsOff?: readonly string[] | undefined; onSetSkill?: ((name: string, on: boolean) => Promise<{ ok: true } | { ok: false; reason: string }>) | undefined }) {
    const [query, setQuery] = useState(initialQuery);
    const [open, setOpen] = useState<readonly string[]>(initiallyOpen);
    // SKILLS SWITCHED ON AND OFF (Tynn #1114): a skill switched off that the CLI no longer reports is still listed, off.
    const rows = skillRows(reported.commands, skillsOff);
    const skillOn = new Map(rows.map((r) => [r.name, r.on]));
    const listed = new Set(reported.commands.map((c) => c.name));
    const extensions: ProviderExtensions = { ...reported, commands: [...reported.commands, ...rows.filter((r) => !listed.has(r.name)).map((r) => ({ name: r.name, description: r.description, source: 'skill' as const }))] };
    const { busy, late, outcome, set: setSkill } = useSwitches(onSetSkill, SKILL_WORDS.saved(agentName));
    const total = extensions.commands.length;
    const groups = commandGroups(extensions, { provider, query });
    const shown = groups.reduce((n, g) => n + g.items.length, 0);
    const asked = query.trim();
    return (
        <section data-rail="extensions" className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 data-commands-total={total} className="text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">Skills and commands</h3>
                {total > 0 ? <span className="text-[11px] text-[var(--fg-3)]">{asked ? `${shown} of ${total}` : total}</span> : null}
                {total > 0 ? (
                    <input data-field="command-search" type="search" aria-label="Search skills and commands" value={query} placeholder="Search by name or description" onChange={(e) => setQuery(e.target.value)} className="ml-auto w-56 max-w-full rounded-md border border-[var(--border-1)] bg-transparent px-2 py-1 text-[12px]" />
                ) : null}
            </div>
            {onSetSkill && rows.length > 0 ? <p data-skills-note="" className="mb-2 max-w-[80ch] text-[11px] leading-normal text-[var(--fg-3)]">{SKILL_WORDS.note(agentName)}</p> : null}
            {total === 0 ? (
                <p className="text-[11px] text-[var(--fg-3)]">Its CLI offers none.</p>
            ) : shown === 0 ? (
                <p data-commands-none="" className="text-[12px] text-[var(--fg-3)]">Nothing matches “{asked}”.</p>
            ) : (
                <div data-rail-commands={total} className="flex flex-col gap-3">
                    {groups.map((group) => (
                        <div key={group.key} data-command-group={group.key} data-command-group-count={group.items.length} className="min-w-0">
                            <p className="flex items-baseline gap-2 border-b border-[var(--border-1)] pb-1 text-[12px] font-semibold text-[var(--fg-1)]">
                                <span className="min-w-0 break-words">{group.label}</span>
                                <span className="shrink-0 font-normal text-[var(--fg-4)]">{group.items.length}</span>
                            </p>
                            <ul className="flex flex-col">
                                {group.items.map((c) => {
                                    const opened = open.includes(c.name);
                                    const about = c.description;
                                    return (
                                        <li key={c.name} data-command={c.name} className={`flex min-w-0 items-baseline gap-x-3 ${outcome?.name === c.name && busy !== c.name ? 'flex-wrap gap-y-0.5' : ''} border-b border-[var(--border-1)]/50 py-1 text-[12px]`}>
                                            <span data-command-name="" className={`${about ? 'max-w-[45%] shrink-0' : 'min-w-0 flex-1'} break-all font-mono text-[var(--fg-1)]`}>/{c.name}</span>
                                            {/* The part that gives way. A click opens the whole text; hover shows it too. With nothing to say there is none. */}
                                            {about ? <Button size="xs" variant="ghost" type="button" data-command-about="" title={about} aria-expanded={opened} onClick={() => setOpen((now) => (now.includes(c.name) ? now.filter((n) => n !== c.name) : [...now, c.name]))} className={`h-auto min-w-0 flex-1 justify-start p-0 text-left font-sans text-[12px] font-normal text-[var(--fg-3)] ${opened ? 'whitespace-normal break-words' : 'truncate'}`}>
                                                {about}
                                            </Button> : null}
                                            {c.source ? <span data-command-kind={c.source} className="shrink-0 text-[11px] text-[var(--fg-4)]">{c.source}</span> : null}
                                            {/* Its switch (Tynn #1114): a skill only; a command is the CLI's own and has none. */}
                                            {onSetSkill && skillOn.has(c.name) ? (
                                                <span data-skill-switch={c.name} data-skill-state={skillOn.get(c.name) ? 'on' : 'off'} className="flex shrink-0 items-center gap-2 self-center">
                                                    {late === c.name ? <span data-skill-late="" role="status" className="text-[11px] text-[var(--fg-3)]">No answer yet</span> : null}
                                                    {busy === c.name ? <span data-skill-busy="" role="status" className="text-[11px] text-[var(--fg-3)]">Saving…</span> : null}
                                                    <Switch checked={skillOn.get(c.name) === true} disabled={busy !== null} aria-busy={busy === c.name ? true : undefined} onCheckedChange={(checked) => setSkill(c.name, checked)} aria-label={`${c.name}, on for ${agentName}`} />
                                                </span>
                                            ) : null}
                                            {/* Said on its own line, so the description keeps its width. */}
                                            {outcome?.name === c.name && busy !== c.name ? (
                                                outcome.ok
                                                    ? <span data-skill-outcome="saved" role="status" className="basis-full text-right text-[11px] text-[var(--fg-2)]">{outcome.text}</span>
                                                    : <span data-skill-outcome="failed" role="alert" className="basis-full text-right text-[11px] text-[var(--danger)]">{outcome.text}</span>
                                            ) : null}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ))}
                </div>
            )}
            {extensions.plugins && extensions.plugins.length > 0 ? (
                <p data-rail-plugins={extensions.plugins.length} className="mt-2 text-[11px] leading-normal text-[var(--fg-3)]">
                    Plugins: {extensions.plugins.map((p) => (p.version ? `${p.name} ${p.version}` : p.name)).join(', ')}
                </p>
            ) : null}
            {extensions.notHere && extensions.notHere.length > 0 ? (
                <p data-plugins-not-here={extensions.notHere.length} className="mt-1 break-words text-[11px] leading-normal text-[var(--fg-3)]">{notHereWords(extensions.notHere)}</p>
            ) : null}
            {extensions.subagents && extensions.subagents.length > 0 ? (
                <p data-rail-subagents={extensions.subagents.length} className="mt-1 text-[11px] leading-normal text-[var(--fg-3)]">
                    Subagents: {extensions.subagents.join(', ')}
                </p>
            ) : null}
        </section>
    );
}
