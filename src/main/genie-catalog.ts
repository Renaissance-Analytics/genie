import { Catalog, type ElementDefinition, type ElementSource } from '../core/catalog.js';
import { OFFICIAL_PLUGINS } from '../core/official-plugins.js';
import { parseManifest, type PluginManifest } from '../core/plugins.js';
import { builtinFlowPackage } from '../core/builtin-flow-nodes.js';
import type { BuiltinTool } from './builtin-tool.js';
import { AGENT_TOOLS } from './mcp-tools-agents.js';
import { ATTENTION_TOOLS } from './mcp-tools-attention.js';
import { DEPLOYS } from '../core/deploy-on.js';
import { DEPLOY_TOOLS } from './mcp-tools-deploy.js';
import { COMPLIANCE_TOOLS } from './mcp-tools-compliance.js';
import { COMPUTER_LOAD_TOOLS } from './mcp-tools-computer-load.js';
import { COUNCIL_TOOLS } from './mcp-tools-council.js';
import { FLOWS_TOOLS } from './mcp-tools-flows.js';
import { HOSTING_TOOLS } from './mcp-tools-hosting.js';
import { MAIL_TOOLS } from './mcp-tools-mail.js';
import { MORE_TOOLS } from './mcp-tools-more.js';
import { PAGES_TOOLS } from './mcp-tools-pages.js';
import { pluginToolOffer } from './mcp-tools-plugins.js';
import { PIN_TOOLS } from './mcp-tools-pin.js';
import { PROCESS_TOOLS } from './mcp-tools-processes.js';
import { WORKSPACE_TABS_TOOLS } from './mcp-tools-workspace-tabs.js';
import { AGENT_MCP_TOOLS } from './mcp-tools-agent-mcp.js';
import { PLAYWRIGHT_TOOLS } from './mcp-tools-playwright.js';
import { GENIE_TOOLS } from './mcp-tools.js';
import { PERSON_ONLY_TOOLS } from '../core/gapp-grants.js';

/**
 * GENIE'S OWN ELEMENTS IN THE CATALOG (ADF A2, Tynn #446; spec .ai/plans/specs/adf-sdk.md). Builtins go through the SAME
 * path as anyone's: the 18 builtin MCP tools (each module's compiled declarations) are one package, `ai.genie.core`, and
 * each of the five official plugins is its own package, normalized from its manifest exactly as an installed plugin's
 * is — and every one of them passes A1's validator (core/catalog.ts) or the catalog does not start. `allGenieTools`
 * (main/mcp-registrations.ts) offers what this catalog holds.
 */

export const BUILTIN_PACKAGE_ID = 'ai.genie.core';
const BUILTIN_VERSION = '2.0.0';

/** The builtin tools, in the order agents have always been offered them (`playwright`, Tynn #846, then `council`, Tynn #865, then `compliance`, Tynn #512, then `computerLoad`, Tynn #1439, then `pin`, Tynn #1611, then `agentMcp`, Tynn #1033, then `deploy`, Tynn #875, last, while this Genie can deploy to a provider). */
export const BUILTIN_TOOLS: readonly BuiltinTool[] = [
    ...GENIE_TOOLS, ...MORE_TOOLS, ...ATTENTION_TOOLS, ...HOSTING_TOOLS, ...PROCESS_TOOLS, ...FLOWS_TOOLS, ...MAIL_TOOLS,
    ...AGENT_TOOLS, ...WORKSPACE_TABS_TOOLS, ...PAGES_TOOLS, ...PLAYWRIGHT_TOOLS, ...COUNCIL_TOOLS, ...COMPLIANCE_TOOLS, ...COMPUTER_LOAD_TOOLS, ...PIN_TOOLS, ...AGENT_MCP_TOOLS, ...(DEPLOYS ? DEPLOY_TOOLS : []),
];

/** A package as it is handed to `Catalog.register`: plain data, validated there. */
export interface PackageDeclaration {
    readonly id: string;
    readonly version: string;
    readonly source: ElementSource;
    readonly contributions: readonly ElementDefinition[];
}

/** An MCP tool runs on the host, for an agent of this machine. */
const TOOL_REACH: ElementDefinition['reach'] = { scopes: ['workspace'], side: 'host', requiresWindow: false, remote: 'local' };
/**
 * An editor or panel is drawn by a window, which may be another machine's. Where its vetted adapter works on the host's
 * data, it runs on BOTH sides, over these host calls (the owner's ruling q_d71981d6); a panel that only draws its props
 * is the client's alone.
 */
const ADAPTER_LINKS: Readonly<Record<string, readonly string[]>> = {
    Editor: ['files.readBytes', 'files.writeBytes'],
    SheetWorkbook: ['files.readBytes', 'files.writeBytes'],
    DeckEditor: ['files.readBytes', 'files.writeBytes'],
    RepoChangesPanel: ['repo.call'],
    ArtBoardPanel: ['artboard.read', 'artboard.review'],
};
function viewReach(adapter: string): ElementDefinition['reach'] {
    const calls = ADAPTER_LINKS[adapter];
    return calls
        ? { scopes: ['workspace'], side: 'both', requiresWindow: true, remote: 'allowed', link: { calls, events: [] } }
        : { scopes: ['workspace'], side: 'client', requiresWindow: true, remote: 'allowed' };
}

/**
 * REMOTE ACCESS (Tynn #409, host split P5d.1; the owner: the host split is built on ADF). A host-service on BOTH sides:
 * genie-host runs the tailnet listener, the remote host, the paired devices, the PIN, the baton and the lock, window or
 * not (remote-access-host.ts); this machine's own window draws Settings → Workstation's remote section and drives it. The
 * engine link's `engine.remoteAccess` call and `remoteAccess.event` event are the only channel between them.
 */
export const REMOTE_ACCESS_ELEMENT: ElementDefinition = {
    id: 'genie.remote-access',
    kind: 'host-service',
    version: BUILTIN_VERSION,
    packageId: BUILTIN_PACKAGE_ID,
    source: 'builtin',
    docs: { name: 'Remote access', description: 'A paired phone (over the tailnet) or another of your machines (over the Tynn relay) reaches this machine, with every Genie window closed. One baton, one switch that blocks changes, one list of paired devices.' },
    reach: { scopes: ['workstation'], side: 'both', requiresWindow: false, remote: 'local', link: { calls: ['engine.remoteAccess'], events: ['remoteAccess.event'] } },
    permissions: { capabilities: [], network: [] },
    payload: { start: 'remoteAccess.start', stop: 'remoteAccess.stop', health: 'remoteAccess.health', settingsSection: 'workstation' },
};

/**
 * A CLIENT'S CONNECTION TO ANOTHER WORKSTATION (Tynn #552, host split P5d.4; audit M-e). A host-service on BOTH sides:
 * genie-host mints the Tynn grant with its own account, holds the proof key, opens the relay member and the browser's door
 * to that workstation's sites; the window that asked speaks the remote protocol on a channel, through the engine link's
 * device link, which is the only channel between the two sides. The grant never crosses to the window.
 */
export const RELAY_MEMBER_ELEMENT: ElementDefinition = {
    id: 'genie.relay-member',
    kind: 'host-service',
    version: BUILTIN_VERSION,
    packageId: BUILTIN_PACKAGE_ID,
    source: 'builtin',
    docs: { name: 'Connect to a workstation', description: 'This machine connects to another of the person\'s Tynn workstations over the Tynn relay, and its window drives that workstation; the Tynn grant and the proof key stay in Genie\'s host.' },
    reach: { scopes: ['workstation'], side: 'both', requiresWindow: false, remote: 'local', link: { calls: ['deviceLink.open', 'deviceLink.openRelay', 'deviceLink.send', 'deviceLink.close', 'deviceLink.leave', 'deviceLink.openBrowser', 'deviceLink.browserSites', 'deviceLink.agentMail'], events: ['local-device'] } },
    permissions: { capabilities: [], network: [] },
    payload: { start: 'deviceLink.openRelay', stop: 'deviceLink.close', health: 'deviceLink.relayHealth', settingsSection: 'workstation' },
};

/**
 * THIS MACHINE ON THE TYNN RELAY, AS A HOST (Tynn #410, host split P5d.3). A host-service on BOTH sides: genie-host registers
 * the machine with Tynn, reads its role and runs the relay link, window or not; this machine's window shows them in
 * Settings → Workstation and hands over Genie 1's record. The window follows it through the host summary (summary.watch: its role and Tynn account) and Settings draws it
 * from genie-host's features: the engine link carries none of it (Tynn #961).
 */
export const RELAY_HOST_ELEMENT: ElementDefinition = {
    id: 'genie.relay-host',
    kind: 'host-service',
    version: BUILTIN_VERSION,
    packageId: BUILTIN_PACKAGE_ID,
    source: 'builtin',
    docs: { name: 'Reachable through Tynn', description: 'While remote access is on, this machine stays reachable over the Tynn relay for its owner\'s other workstations and for share links, with every Genie window closed.' },
    reach: { scopes: ['workstation'], side: 'both', requiresWindow: false, remote: 'local', link: { calls: ['summary.watch'], events: ['local-summary'] } },
    permissions: { capabilities: [], network: [] },
    payload: { start: 'relayHost.start', stop: 'relayHost.stop', health: 'relayHost.health', settingsSection: 'workstation' },
};

/** The existing Tynn tab, not a second UI: its local window draws the page and the host answers its calls (Tynn #561). */
export const TYNN_PAGE_ELEMENT: ElementDefinition = {
    id: 'genie.tynn',
    kind: 'page',
    version: BUILTIN_VERSION,
    packageId: BUILTIN_PACKAGE_ID,
    source: 'builtin',
    docs: { name: 'Tynn', description: 'The workspace\'s Tynn board, pages and issues, with live signals only for the views this window follows.' },
    reach: {
        scopes: ['workspace'], side: 'both', requiresWindow: true, remote: 'local',
        link: {
            calls: [
                'workspaces.tynnBoard', 'workspaces.tynnBoardAction', 'workspaces.tynnPage', 'workspaces.tynnPageAction',
                'workspaces.tynnBoardChanges', 'workspaces.tynnIssues', 'workspaces.tynnIssueAction', 'workspaces.tynnIssueChanges',
                'tynn.watch', 'tynn.unwatch',
            ],
            events: ['local-tynn'],
        },
    },
    permissions: { capabilities: [], network: [] },
    payload: {},
};

/**
 * THE UPDATER (Tynn #413, host split P5b and P6). A host-service on BOTH sides: genie-host checks, downloads and applies
 * updates, window or not (updates-host.ts, through its updater helper); this machine's window shows the offer and sends the
 * person's check, download, install and channel. `engine.updates` and `updates.event` are the only channel between them.
 */
export const UPDATER_ELEMENT: ElementDefinition = {
    id: 'genie.updater',
    kind: 'host-service',
    version: BUILTIN_VERSION,
    packageId: BUILTIN_PACKAGE_ID,
    source: 'builtin',
    docs: { name: 'Updates', description: 'Genie checks for updates and downloads them with every window closed; an update is installed when the person asks. One that changes only the window leaves genie-host and every agent running.' },
    reach: { scopes: ['workstation'], side: 'both', requiresWindow: false, remote: 'local', link: { calls: ['engine.updates'], events: ['updates.event'] } },
    permissions: { capabilities: [], network: [] },
    payload: { start: 'updates.start', stop: 'updates.stop', health: 'updates.state', settingsSection: 'updates' },
};

export function builtinToolPackage(tools: readonly BuiltinTool[]): PackageDeclaration {
    return {
        id: BUILTIN_PACKAGE_ID,
        version: BUILTIN_VERSION,
        source: 'builtin',
        contributions: tools.map((t) => ({
            id: t.name,
            kind: 'tool',
            version: BUILTIN_VERSION,
            packageId: BUILTIN_PACKAGE_ID,
            source: 'builtin',
            docs: { name: t.title, description: t.description },
            reach: TOOL_REACH,
            permissions: { capabilities: [], network: [] },
            payload: {
                handler: t.name, inputSchema: t.inputSchema, ...(t.annotations === undefined ? {} : { annotations: t.annotations }),
                // GApps v2 decision 3: a tool that acts as the person, or waits on their approval, is never granted to an app.
                ...(PERSON_ONLY_TOOLS.has(t.name) ? { grantable: false } : {}),
            },
        } as ElementDefinition)).concat([REMOTE_ACCESS_ELEMENT, RELAY_MEMBER_ELEMENT, RELAY_HOST_ELEMENT, TYNN_PAGE_ELEMENT, UPDATER_ELEMENT]),
    };
}

/**
 * A parsed plugin manifest as a package: its tools, editors and panels. The official plugins come through here too,
 * with source `builtin` (they are compiled into the signed app); an installed one, with `plugin`.
 */
export function pluginPackage(manifest: PluginManifest, source: ElementSource): PackageDeclaration {
    const base = { version: manifest.version, packageId: manifest.id, source };
    const permissions = {
        capabilities: [...manifest.capabilities.genieApi, ...(manifest.capabilities.fs ? ['fs:workspace'] : [])],
        network: [...manifest.capabilities.network.hosts],
    };
    const tools: ElementDefinition[] = manifest.mcpTools.map((tool) => {
        const offer = pluginToolOffer(manifest.id, manifest, tool);
        return {
            ...base, id: offer.name, kind: 'tool', reach: TOOL_REACH, permissions,
            docs: { name: offer.title, description: offer.description },
            payload: { handler: offer.name, inputSchema: offer.inputSchema, process: tool.process, gated: tool.gated },
        };
    });
    const editors: ElementDefinition[] = (manifest.editors ?? []).map((e) => ({
        ...base, id: `${manifest.id}.${e.id}`, kind: 'editor', reach: viewReach(e.fancyEditor.export), permissions,
        docs: { name: e.title, description: `${manifest.name}: opens ${e.extensions.join(', ')} in ${e.title}.` },
        payload: { title: e.title, extensions: [...e.extensions], fancyEditor: e.fancyEditor.export, pluginName: manifest.name },
    }));
    const panels: ElementDefinition[] = manifest.panels.map((p) => ({
        ...base, id: `${manifest.id}.${p.id}`, kind: 'panel', reach: viewReach(p.fancyComponent.export), permissions,
        docs: { name: p.title, description: `${manifest.name}: the ${p.title} panel.` },
        payload: { title: p.title, fancyComponent: p.fancyComponent.export, props: { ...p.props }, pluginName: manifest.name },
    }));
    return { id: manifest.id, version: manifest.version, source, contributions: [...tools, ...editors, ...panels] };
}

/**
 * Genie's catalog: the builtin tools, then the official plugins in their order. A builtin that does not validate is a
 * build fault, said loudly here — never quietly left out.
 */
export function genieCatalog(opts: { builtins?: readonly BuiltinTool[] } = {}): Catalog {
    const catalog = new Catalog();
    const packages: PackageDeclaration[] = [builtinToolPackage(opts.builtins ?? BUILTIN_TOOLS), builtinFlowPackage()];
    for (const official of OFFICIAL_PLUGINS) {
        const parsed = parseManifest(official.manifest);
        if (!parsed.ok) throw new Error(`official plugin ${String(official.manifest.id)} does not parse: ${parsed.reason}`);
        packages.push(pluginPackage(parsed.manifest, 'builtin'));
    }
    for (const pkg of packages) {
        const r = catalog.register(pkg);
        if (!r.ok) throw new Error(`builtin package ${pkg.id} was refused by the catalog: ${r.problems.join('; ')}`);
    }
    return catalog;
}

/**
 * THE HOST'S CATALOG NOW (ADF A4): Genie's own, then every ENABLED installed plugin as its own package. One that does not
 * register (it does not validate, or it poses as a package already there) is left out, as allGenieTools leaves it out.
 */
export function hostCatalog(plugins: { tools(): readonly { pluginId: string; manifest: PluginManifest; official?: boolean }[]; manifests?(): Readonly<Record<string, PluginManifest>>; list?(): readonly { id: string; state: string }[] }, gapps?: { packages(): readonly PackageDeclaration[] }): Catalog {
    const catalog = genieCatalog();
    const enabled = new Map<string, PluginManifest>();
    for (const ref of plugins.tools()) if (ref.official !== true) enabled.set(ref.pluginId, ref.manifest);
    // A plugin with editors or panels but no tools is in the catalog too.
    const manifests = plugins.manifests?.() ?? {};
    for (const entry of plugins.list?.() ?? []) {
        const m = manifests[entry.id];
        if (entry.state === 'enabled' && m && !catalog.packages().some((p) => p.id === entry.id)) enabled.set(entry.id, m);
    }
    for (const manifest of enabled.values()) catalog.register(pluginPackage(manifest, 'plugin'));
    // A DISABLED package is out of the catalog, Genie's own included: its editor, panel, tools and flow steps go together (A5).
    for (const entry of plugins.list?.() ?? []) if (entry.state === 'disabled' && catalog.packages().some((p) => p.id === entry.id)) catalog.unregister(entry.id);
    // GApps v2 V3: every installed, turned-on app's package (main/gapps-host.ts). One that no longer fits (an id another
    // package took since) is left out: its entry stays in the book, and the store says it offers nothing until reinstalled.
    for (const pkg of gapps?.packages() ?? []) catalog.register(pkg);
    return catalog;
}
