import { genieTools, type GenieToolsDeps, type Registration } from './mcp-tools.js';
import { attentionTools, type AttentionToolsDeps } from './mcp-tools-attention.js';
import { hostingTools, type HostingToolsDeps } from './mcp-tools-hosting.js';
import { moreGenieTools, type MoreToolsDeps } from './mcp-tools-more.js';
import { agentTools, type AgentToolsDeps } from './mcp-tools-agents.js';
import { pluginTools, type PluginToolsDeps } from './mcp-tools-plugins.js';
import { processTools, type ProcessToolsDeps } from './mcp-tools-processes.js';
import { flowTools, type FlowToolsDeps } from './mcp-tools-flows.js';
import { deployTools, type DeployToolDeps } from './mcp-tools-deploy.js';
import { complianceTools, type ComplianceToolDeps } from './mcp-tools-compliance.js';
import { computerLoadTools, type ComputerLoadToolDeps } from './mcp-tools-computer-load.js';
import { agentMcpTools, type AgentMcpToolDeps } from './mcp-tools-agent-mcp.js';
import { pinTools, type PinToolDeps } from './mcp-tools-pin.js';
import { councilTools, type CouncilToolDeps } from './mcp-tools-council.js';
import { mailTools, type MailToolsDeps } from './mcp-tools-mail.js';
import { workspaceTabsTools, type WorkspaceTabsToolDeps } from './mcp-tools-workspace-tabs.js';
import { pagesTools, type PagesToolDeps } from './mcp-tools-pages.js';
import { playwrightTools, type PlaywrightToolDeps } from './mcp-tools-playwright.js';
import type { Catalog } from '../core/catalog.js';
import { genieCatalog, pluginPackage } from './genie-catalog.js';

/**
 * EVERY GENIE TOOL, ONCE (§6.9), AS THE CATALOG HOLDS THEM (ADF A2, Tynn #446). What is offered is the catalog's tools,
 * in the catalog's order (main/genie-catalog.ts): the builtin tools, the official plugins' tools, then each enabled
 * installed plugin's, registered as its own package through the same validator. The tool modules supply HANDLERS, bound
 * by name; a tool the catalog does not hold is not offered, and a part that is absent (doctor mode has no agents) offers
 * nothing for its tools. A plugin that does not register — it does not validate, or it poses as a package already
 * there — offers nothing.
 */

export interface AllToolsDeps {
    readonly genie: GenieToolsDeps;
    readonly more: MoreToolsDeps;
    readonly attention: AttentionToolsDeps;
    readonly hosting: HostingToolsDeps;
    readonly processes: ProcessToolsDeps;
    readonly flows: FlowToolsDeps;
    /** `mail` (Genie Mail G6). Absent = no Genie Mail here, and the tool says so. */
    readonly mail?: MailToolsDeps;
    readonly plugins: PluginToolsDeps;
    /** `createAgent`, for every agent (mcp-tools-agents.ts, Tynn #1015). Absent = not registered (doctor mode). */
    readonly agents?: AgentToolsDeps;
    /** `workspaceTabs`, visible to the default agent and agents allowed to manage tabs (mcp-tools-workspace-tabs.ts). Absent = not registered (doctor mode). */
    readonly workspaceTabs?: WorkspaceTabsToolDeps;
    /** `pages`, visible to the default agent and agents allowed to drive pages (mcp-tools-pages.ts). Absent = not registered (doctor mode). */
    readonly pages?: PagesToolDeps;
    /** `playwright` (Tynn #846): what Genie has, and asking it for a version. Absent = not registered (no installer here: the window, doctor mode). */
    readonly playwright?: PlaywrightToolDeps;
    /** `council` (Tynn #865): this host's councils. Absent = not registered (the window, doctor mode). */
    readonly council?: CouncilToolDeps;
    /** `agentMcp` (Tynn #1033), visible to a workspace's default agent. Absent = not registered (the window, doctor mode). */
    readonly agentMcp?: AgentMcpToolDeps;
    /** `pin` (Tynn #1611): what agents pin for the person. Absent = not registered (the window, doctor mode). */
    readonly pin?: PinToolDeps;
    /** `compliance` (Tynn #512): this host's compliance answers. Absent = not registered (the window, doctor mode). */
    readonly compliance?: ComplianceToolDeps;
    /** `deploy` (Tynn #875): this host's deployments. Absent = not registered (the window, doctor mode). */
    readonly deploy?: DeployToolDeps;
    /** `computerLoad` (Tynn #1439): what uses this computer. Absent = not registered (the window, doctor mode). */
    readonly computerLoad?: ComputerLoadToolDeps;
}

export function allGenieTools(deps: AllToolsDeps, catalog: Catalog = genieCatalog()): Registration[] {
    const refs = deps.plugins.plugins.tools();
    // Each plugin's package, once: Genie's own are already in the catalog; an installed one registers here.
    const admitted = new Set<string>();
    const seen = new Set<string>();
    for (const ref of refs) {
        if (seen.has(ref.pluginId)) continue;
        seen.add(ref.pluginId);
        if (ref.official === true) {
            if (catalog.packages().some((p) => p.id === ref.pluginId && p.source === 'builtin')) admitted.add(ref.pluginId);
            continue;
        }
        if (ref.manifest.id === ref.pluginId && catalog.register(pluginPackage(ref.manifest, 'plugin')).ok) admitted.add(ref.pluginId);
    }
    const handlers = new Map<string, Registration>();
    const bind = (registrations: readonly Registration[]) => { for (const r of registrations) handlers.set(r.definition.name, r); };
    bind(genieTools(deps.genie));
    bind(moreGenieTools(deps.more));
    bind(attentionTools(deps.attention));
    bind(hostingTools(deps.hosting));
    bind(processTools(deps.processes));
    bind(flowTools(deps.flows));
    bind(mailTools(deps.mail ?? { resolveCaller: deps.processes.resolveCaller, mail: null }));
    if (deps.agents) bind(agentTools(deps.agents));
    if (deps.workspaceTabs) bind(workspaceTabsTools(deps.workspaceTabs));
    if (deps.pages) bind(pagesTools(deps.pages));
    if (deps.playwright) bind(playwrightTools(deps.playwright));
    if (deps.council) bind(councilTools(deps.council));
    if (deps.pin) bind(pinTools(deps.pin));
    if (deps.compliance) bind(complianceTools(deps.compliance));
    if (deps.deploy) bind(deployTools(deps.deploy));
    if (deps.agentMcp) bind(agentMcpTools(deps.agentMcp));
    if (deps.computerLoad) bind(computerLoadTools(deps.computerLoad));
    bind(pluginTools({ ...deps.plugins, plugins: { ...deps.plugins.plugins, tools: () => refs.filter((ref) => admitted.has(ref.pluginId)) } }));
    return catalog.list('tool').flatMap((d) => {
        const r = handlers.get(String(d.payload.handler));
        return r ? [r] : [];
    });
}
