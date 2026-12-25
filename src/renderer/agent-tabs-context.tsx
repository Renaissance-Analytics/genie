import { createContext, useContext, type ReactNode } from 'react';
import { WorkspaceTabs, type WorkspaceTabsProps } from './components/WorkspaceTabs.js';
import { useShared } from './stable-view.js';

type AgentTabsShown = WorkspaceTabsProps['agents'];
const AgentTabsContext = createContext<AgentTabsShown | null>(null);

/**
 * THE AGENTS ON AN AGENT PAGE'S STRIP GO TO THE STRIP ALONE (Tynn #1230). Each of them has its state on its tab, so as part of the
 * page's own props one agent's status redrew the whole page of another, its Stream with it (genie#1340). Handed on here, a status
 * that changed, an agent added or a new name redraws the strip, and the page is left as it is.
 */
export function AgentTabsProvider({ agents, children }: { readonly agents: AgentTabsShown; readonly children: ReactNode }) {
    return <AgentTabsContext.Provider value={useShared(agents)}>{children}</AgentTabsContext.Provider>;
}

/** The strip on an agent's page. With no provider above it there would be no agent on it and nothing to say why, so that is an error. */
export function AgentPageTabs(props: Omit<WorkspaceTabsProps, 'agents'>) {
    const agents = useContext(AgentTabsContext);
    if (agents === null) throw new Error('An agent page’s strip was drawn outside AgentTabsProvider');
    return <WorkspaceTabs {...props} agents={agents} />;
}
