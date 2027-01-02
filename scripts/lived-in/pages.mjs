import { AGENTS, codexInReview, NOTES, runsSomething, SHOP } from './world.mjs';

/**
 * EVERY PAGE AND STATE THE WALK SHOWS, one entry each (Tynn #1665). A page more, or a state somebody has to see before it ships, is
 * one entry here and nothing else: scripts/lived-in-pages-cdp.mjs takes it at every size, dark and light, on both systems.
 * test/lived-in-pages-1665.test.ts is red when Genie has a page or a section of Settings that is not here.
 *
 *   id      the name of its pictures
 *   route   where it is
 *   ready   what is there once it is drawn
 *   open    what a person does to see it, done again at each size: with the real mouse, by the walk's own kit
 *   close   how it is left; Escape when absent and there is an `open`
 *   only    one system, when it is met on that one alone
 *   see     what has to be in view: it is brought there as a person would scroll to it
 */
const agent = (a, tab = 'stream') => `genie://agent/${a.id}?tab=${tab}`;
const workspace = (view, id = SHOP) => `genie://workspace/${id}${view === '' ? '' : `?view=${view}`}`;
const settings = (section) => ({ id: `settings-${section}`, route: `genie://settings/${section}`, ready: '[data-surface="settings"]' });
const SURFACE = '[data-surface="agent"] [data-top-bar]', WORKSPACE = '[data-surface="workspace"]';

/** In a small window the chat is a strip until it is opened. */
const openChat = async (kit) => { if (await kit.has('[data-chat-strip]')) await kit.press('[data-chat-strip]'); };
const LAST_AGAIN = '[data-chat="pinned"] [data-chat-carried]';
const APPLY = '[data-review="builtin:which-obligations-apply"]';
const TRUST_HERE = '[data-action="trust-workspace-from-files"]', UNTRUST = '[data-action="ws-untrust"]';
const reviewIn = async (kit, answer) => {
    await kit.press('[data-compliance-tab="runs"]');
    if (answer) { answer(); await kit.press(`${APPLY} [data-action="run-review"]`); await kit.until(`${APPLY} [data-review-ended="no_report"]`); }
};

export const PAGES = [
    { id: 'dashboard', route: 'genie://dashboard', ready: '[data-dashboard-table]' },
    { id: 'dashboard-by-status', route: 'genie://dashboard?group=status', ready: '[data-dashboard-table]' },
    { id: 'dashboard-contacts', route: 'genie://dashboard', ready: '[data-surface="dashboard"]', open: (kit) => kit.press('[data-dashboard-tab="contacts"]'), close: (kit) => kit.press('[data-dashboard-tab="agents"]') },
    { id: 'agent-inbox', route: 'genie://dashboard?inbox=', ready: '[data-surface="dashboard"]' },
    { id: 'mail', route: 'genie://mail', ready: '[data-surface="mail"]' },
    { id: 'hosting-sites', route: 'genie://hosting?tab=sites', ready: '[data-surface="hosting"]' },
    { id: 'hosting-processes', route: 'genie://hosting?tab=processes', ready: '[data-surface="hosting"]' },
    { id: 'hosting-services', route: 'genie://hosting?tab=services', ready: '[data-surface="hosting"]' },
    { id: 'councils', route: 'genie://councils', ready: '[data-surface="councils"]' },
    { id: 'knowledge', route: 'genie://knowledge', ready: '[data-surface="knowledge"]' },
    { id: 'flows', route: 'genie://flows', ready: '[data-surface="flows"]' },
    { id: 'browser', route: 'genie://browser', ready: '[data-surface="browser"]' },
    { id: 'genie', route: 'genie://agent/genie?tab=stream', ready: '[data-surface="agent"]' },

    ...['general', 'notifications', 'keyboard', 'appearance', 'tynn', 'github', 'providers', 'workspace-defaults', 'prompts', 'agent-mcp', 'plugins', 'remote', 'access', 'terminals', 'toolchain', 'storage'].map(settings),

    { id: 'workspace', route: workspace(''), ready: WORKSPACE },
    { id: 'workspace-files', route: `genie://workspace/${SHOP}?files=src%2Forders%2Ftotal.ts`, ready: WORKSPACE },
    ...['terminals', 'settings', 'github', 'tynn', 'artboard', 'storage', 'compliance', 'deployment'].map((view) => ({ id: `workspace-${view}`, route: workspace(view), ready: WORKSPACE })),
    { id: 'workspace-own-tab', route: workspace('tab:orders-board'), ready: WORKSPACE },

    // An agent in the middle of its work, with everything it has behind it.
    { id: 'agent-working', route: agent(AGENTS.busy), ready: SURFACE },
    { id: 'agent-working-menu', route: agent(AGENTS.busy), ready: SURFACE, open: (kit) => kit.press('[data-surface="agent"] [data-action="agent-more"]') },
    { id: 'agent-working-tabs', route: agent(AGENTS.busy), ready: SURFACE, open: (kit) => kit.press('[data-surface="agent"] [data-action="more-tabs"]') },
    { id: 'agent-changes', route: agent(AGENTS.busy, 'changes'), ready: SURFACE },
    { id: 'agent-shells', route: agent(AGENTS.busy, 'shells'), ready: SURFACE },
    { id: 'agent-settings', route: agent(AGENTS.busy, 'settings'), ready: SURFACE },
    { id: 'agent-waits-for-a-yes', route: agent(AGENTS.waits), ready: SURFACE },
    { id: 'agent-never-started', route: agent(AGENTS.quiet), ready: SURFACE },
    { id: 'accounts', route: 'genie://dashboard', ready: '[data-account-chip="claude"]', open: (kit) => kit.press('[data-account-chip="claude"]') },

    // Started again after a restart, twice (Tynn #1627): the line closed, and open with a long text.
    { id: 'started-again-closed', route: agent(AGENTS.restarted), ready: SURFACE, open: openChat, see: LAST_AGAIN },
    { id: 'started-again-open', route: agent(AGENTS.restarted), ready: SURFACE, see: LAST_AGAIN, open: async (kit) => { await openChat(kit); if (!(await kit.has(`${LAST_AGAIN}[open]`))) await kit.press(`${LAST_AGAIN} summary`); }, close: async (kit) => { await kit.press(`${LAST_AGAIN} summary`); await kit.escape(); } },

    // Why a review with Codex did not start (Tynn #1586), where the person meets it.
    { id: 'review-codex-too-old', only: 'linux', route: workspace('compliance', NOTES), ready: '[data-compliance-tab="runs"]', see: APPLY, once: (kit) => reviewIn(kit, () => codexInReview('0.163.0')) },
    { id: 'review-codex-not-yet', only: 'linux', route: workspace('compliance', NOTES), ready: '[data-compliance-tab="runs"]', see: APPLY, once: (kit) => reviewIn(kit, () => codexInReview('0.180.0', 'goals')) },
    { id: 'review-nobody-can', only: 'win32', route: workspace('compliance', NOTES), ready: '[data-compliance-tab="runs"]', see: '[data-reviews-cannot]', once: (kit) => reviewIn(kit, null) },

    // The Agent files card (Tynn #1779): a file that is in the way, and the Trust button in the card itself, pressed once for real. Last, for it ends the trust of that workspace.
    { id: 'agent-files-in-the-way', route: workspace('settings'), ready: '[data-ws-agent-files]', see: '[data-agent-file][data-ok="false"] [data-agent-file-path]', once: async (kit) => { await kit.press('[data-action="ws-sync-agent-files"]'); await kit.until('[data-agent-file-path]'); } },
    { id: 'agent-files-not-trusted', route: workspace('settings', NOTES), ready: '[data-ws-agent-files]', see: TRUST_HERE, once: async (kit) => { runsSomething(kit.folders.notes); for (const it of [UNTRUST, TRUST_HERE, UNTRUST]) { await kit.until(it); await kit.press(it); } await kit.until(TRUST_HERE); } },
];

/** Words of an address that show no page of their own, each with the reason. */
export const NO_PAGE = {
    deck: 'it leads to the Dashboard', inbox: 'it opens the AgentInbox over the Dashboard, which is `agent-inbox`', toolchain: 'it leads to Settings, Toolchain',
    compliance: 'it leads to the tab of a workspace', takeover: 'it is a window of its own, with a terminal in it',
};
export const WIDTHS = [[480, 900], [760, 900], [1000, 800], [1440, 900]];
export const LOOKS = ['dark', 'light'];
