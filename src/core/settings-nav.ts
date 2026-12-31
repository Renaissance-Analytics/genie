import { isAlertSoundKey } from './alerts.js';

/**
 * WORKSTATION SETTINGS — GENIE 1'S SIDEBAR (the owner, 2026-10-19: "the whole workstation settings view is stupid, ugly
 * hard to use and not even remotely correct"; plan .ai/plans/genie-2-settings-redesign.md, approved FTQ q_3e5257af).
 *
 * The navigation model, pure — as Genie 1's renderer/lib/settings-nav.ts was — so where every setting lives is decided
 * and tested without a DOM. Grouped sections, one page each. EVERY registry key has exactly one page or is deliberately
 * not drawn: internal bookkeeping and one workspace's own layout (changed where its terminals are).
 */

export type SectionId =
    | 'general' | 'notifications' | 'keyboard' | 'appearance'
    | 'tynn' | 'github'
    | 'providers' | 'workspace-defaults' | 'prompts' | 'agent-mcp' | 'plugins'
    | 'remote' | 'access'
    | 'terminals' | 'toolchain' | 'storage';

export interface NavItem {
    readonly id: SectionId;
    readonly label: string;
    /** A Fancy (lucide) icon name, registered in renderer/icons.ts. */
    readonly icon: string;
}

export interface NavGroup {
    readonly label: string;
    readonly items: readonly NavItem[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
    {
        label: 'Genie',
        items: [
            { id: 'general', label: 'General', icon: 'settings' },
            { id: 'notifications', label: 'Notifications & sounds', icon: 'bell' },
            { id: 'keyboard', label: 'Keyboard', icon: 'keyboard' },
            { id: 'appearance', label: 'Appearance', icon: 'palette' },
        ],
    },
    {
        label: 'Accounts',
        items: [
            { id: 'tynn', label: 'Tynn', icon: 'cloud' },
            { id: 'github', label: 'GitHub', icon: 'github' },
        ],
    },
    {
        label: 'Agents',
        items: [
            { id: 'providers', label: 'Providers', icon: 'square-terminal' },
            { id: 'workspace-defaults', label: 'Defaults for workspaces', icon: 'layout-grid' },
            { id: 'prompts', label: 'Saved prompts', icon: 'message-square' },
            { id: 'agent-mcp', label: 'Agent MCP', icon: 'plug' },
            { id: 'plugins', label: 'Plugins', icon: 'puzzle' },
        ],
    },
    {
        label: 'Network',
        items: [
            { id: 'remote', label: 'Remote access', icon: 'smartphone' },
            // Of the machine this Genie runs on, so only in its own window (Tynn #1292).
            { id: 'access', label: 'Who has access', icon: 'users' },
        ],
    },
    {
        label: 'System',
        items: [
            { id: 'terminals', label: 'Terminals', icon: 'square-terminal' },
            { id: 'toolchain', label: 'Toolchain', icon: 'wrench' },
            // What is kept beside the agents' chats, on the machine Genie runs on (Tynn #1526). A workspace's own folders: its Storage tab.
            { id: 'storage', label: 'Storage', icon: 'hard-drive' },
        ],
    },
];

const SECTIONS: readonly SectionId[] = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));

/** The menu as this window has it: Who has access only with this machine's own answers (Tynn #1292), never while it shows another one. */
export const navGroupsFor = (own: boolean): readonly NavGroup[] => (own ? NAV_GROUPS : NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== 'access') })));

/** Settings that did nothing (Tynn #1635): on no page any more. Still in the registry, so what is stored of them is left alone. */
export const RETIRED: readonly string[] = ['approval_gates', 'sidebar_width'];

/** Kept, never drawn: bookkeeping and one workspace's own layout. (GitHub is no setting: its card reads GitHub itself.) */
export const NOT_DRAWN: readonly string[] = [
    'whats_new_seen_version', 'tray_notice_shown',
    'panel_layout', 'panel_splits', 'workspace_tabs',
    // Drawn as Remote access's own switch, at the top of that section (Tynn #820) — not as a settings row.
    'remote_access',
    // That it was offered (Tynn #1550): bookkeeping.
    'remote_access_asked',
    // What the person put away in the Accounts popover (Tynn #1182): bookkeeping.
    'account_settings_left_seen',
    ...RETIRED,
];

/** General's settings drawn in its "Defaults for new projects" block (beside Primary workspace), not among its other rows. */
export const NEW_PROJECT_DEFAULTS: readonly string[] = ['default_env_file'];

const PLACE: Readonly<Record<string, SectionId>> = {
    update_channel: 'general', launch_at_login: 'general', start_minimized: 'general', rate_limit_refresh: 'general',
    do_not_disturb: 'general', dnd_reply: 'general', dnd_question_sound: 'general',
    // How much finished history genie-host keeps (Tynn #549): the owner changes the three numbers here.
    finished_kept_per_agent: 'general', finished_seen_days: 'general', mail_kept_days: 'general', handoff_kept_kb: 'general', turn_stall_minutes: 'general', tool_call_timeout_minutes: 'general', stalled_auto_restart: 'general',
    notification_sounds: 'notifications', rate_limit_alerts: 'notifications',
    command_window_hotkey: 'keyboard', ftq_nudge_hotkey: 'keyboard', send_key: 'keyboard',
    // Drawn as its own row (a folder + Browse) on General, not a generic one.
    primary_workspace: 'general',
    // Drawn beside Primary workspace in "Defaults for new projects" (NEW_PROJECT_DEFAULTS), still found by search.
    default_env_file: 'general',
    theme: 'appearance',

    default_agent: 'workspace-defaults', agent_cap: 'workspace-defaults',
    app_inbox: 'workspace-defaults', playwright_server: 'workspace-defaults',
    limit_terminals: 'workspace-defaults', limit_processes: 'workspace-defaults',
    saved_prompts: 'prompts',
    mcp_sync_claude: 'agent-mcp', mcp_sync_cursor: 'agent-mcp', mcp_sync_codex: 'agent-mcp', mcp_sync_hooks: 'agent-mcp',
    publisher_checks_off: 'plugins',
    track_cwd: 'terminals',
    // Drawn in Providers' Accounts block (Tynn #484), not as a generic row.
    switch_offer_windows: 'providers',
    // Beside it (Tynn #1089).
    when_active_account_out: 'providers', tell_agents_to_save: 'providers',
    // Under a provider's accounts (Tynn #1182).
    account_settings_follow: 'providers', account_plugin_servers: 'providers',
};

/** The page a setting is on, or `null` when it is not drawn. Every alert sound (and its custom file) is under Notifications. */
export function sectionOf(key: string): SectionId | null {
    if (NOT_DRAWN.includes(key)) return null;
    if (isAlertSoundKey(key) || /^sound_.+_custom$/.test(key)) return 'notifications';
    return PLACE[key] ?? null;
}

/**
 * NO EFFECT ON A CLOUD WORKSTATION (Tynn #1635), so not shown for one, each with why. The sounds, the theme and the keys are the
 * window's own; the rest is read by its genie-host as on a desktop. That something reads each at all: test/settings-are-read-1635.
 */
export const NO_EFFECT_ON_CLOUD: Readonly<Record<string, string>> = {
    update_channel: 'Its Genie comes with the workstation and is updated on Tynn, so no channel is followed there.',
    start_minimized: 'It has no window and no tray: Genie there is started by what keeps the workstation.',
    launch_at_login: 'Nobody signs in to it as to a computer; Genie there runs as long as the workstation does.',
};
/** Whether a setting does anything on the machine a window shows. */
export const hasEffect = (key: string, cloud: boolean): boolean => !cloud || !(key in NO_EFFECT_ON_CLOUD);

/** Where an older link lands: the four tab groups and the sub-routes lines and signals point at. */
const ALIASES: Readonly<Record<string, SectionId>> = {
    agents: 'workspace-defaults',
    workstation: 'agent-mcp',
    mcp: 'agent-mcp',
    updates: 'general',
};

/** The page for `genie://settings/<x>` (or an older `?group=<x>`): a section, an alias, or General. */
export function sectionFromRoute(raw: string | null): SectionId {
    if (raw === null) return 'general';
    if ((SECTIONS as readonly string[]).includes(raw)) return raw as SectionId;
    return ALIASES[raw] ?? 'general';
}
