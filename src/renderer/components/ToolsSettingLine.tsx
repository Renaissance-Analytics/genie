import type { AgentRow } from '../../core/dashboard-view.js';
import { ProviderLogo } from './ProviderLogo.js';

/** The page of an agent's settings where its Tools setting is. */
const toolsSettingRoute = (agentId: string): string => `genie://agent/${encodeURIComponent(agentId)}?tab=settings&section=permissions`;

/** Which calls ask first is a setting of each agent (Tynn #1635): where it is, with a way to each agent here that has it. */
export function ToolsSettingLine({ agents, workspaceName }: { agents: readonly AgentRow[]; /** Names the workspace beside each agent; absent on a workspace's own page. */ workspaceName?: ((id: string) => string) | undefined }) {
    const having = agents.filter((a) => a.provider === 'claude' && a.fidelity === 'declared');
    return (
        <div data-tools-setting-is="" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-xs text-[var(--fg-3)]">
            <p className="basis-full">What a Claude agent may run without asking you is set on the agent: Settings, Permissions, Tools. A Codex agent has no such setting.</p>
            {having.map((a) => (
                // A link, not a button: a window that may only look can still go and read it.
                <a key={a.id} href={`#${toolsSettingRoute(a.id)}`} data-tools-setting-of={a.id} title={`Open ${a.name}’s permissions`} className="flex items-center gap-1.5 rounded-md border border-[var(--border-1)] px-2 py-0.5 text-[var(--fg-1)] hover:bg-[var(--bg-2)]">
                    <ProviderLogo provider={a.provider} size="xs" />
                    {a.name}
                    {workspaceName ? <span className="text-[var(--fg-3)]">{workspaceName(a.workspaceId)}</span> : null}
                </a>
            ))}
        </div>
    );
}
