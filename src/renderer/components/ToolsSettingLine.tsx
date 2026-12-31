import { Button } from '@particle-academy/react-fancy';
import type { AgentRow } from '../../core/dashboard-view.js';
import { byAgentName } from './ImportedAgents.js';
import { ProviderLogo } from './ProviderLogo.js';

/** The page of an agent's settings where its Tools setting is. */
const toolsSettingRoute = (agentId: string): string => `genie://agent/${encodeURIComponent(agentId)}?tab=settings&section=permissions`;

/** Which calls ask first is a setting of each agent (Tynn #1635): where it is, and on a workspace's own page a way to each of its agents that has it. */
export function ToolsSettingLine({ agents = [] }: { agents?: readonly AgentRow[] | undefined }) {
    const having = agents.filter((a) => a.provider === 'claude' && a.fidelity === 'declared').sort(byAgentName);
    return (
        <div data-tools-setting-is="" className="flex flex-wrap items-center gap-1.5 py-2.5 text-xs text-[var(--fg-3)]">
            <p className="basis-full">What a Claude agent may run without asking you is set on the agent: Settings, Permissions, Tools. A Codex agent has no such setting.</p>
            {having.map((a) => (
                // A link, not a button: a window that may only look can still go and read it.
                <Button key={a.id} href={`#${toolsSettingRoute(a.id)}`} data-tools-setting-of={a.id} title={`Open ${a.name}’s permissions`} size="xs">
                    <span className="flex items-center gap-1.5">
                        <ProviderLogo provider={a.provider} size="xs" />
                        {a.name}
                    </span>
                </Button>
            ))}
        </div>
    );
}
