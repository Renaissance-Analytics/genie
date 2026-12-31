/**
 * SETTINGS AND ONBOARDING (§6.9) — the pure half.
 *
 * Four groups with search. Every setting declares its SCOPE, and the §6.8 three-way split (what a
 * remote client keeps locally, what it takes from the host, what never leaves the host) is derived
 * from that declaration — so a new setting is placed by what it is, not by a list someone has to
 * remember to extend.
 *
 * v1 settings carry over by an explicit mapping. What still exists comes across typed; what does
 * not is REPORTED with the reason — the agent launch line above all, because agents are sessions
 * now and a carried-over `agent_command` is how every agent would end up on a pty again.
 *
 * Onboarding is two steps: pick a folder, meet an agent. Everything else is a line with a route to
 * fix it, never a gate — Genie is fully usable signed out of Tynn and without GitHub.
 */

export type SettingGroup = 'general' | 'agents' | 'workstation' | 'appearance';
export type SettingScope = 'device' | 'workspace' | 'host';

import { alertSoundFileSettings, alertSoundSettings, legacySoundChoice } from './alerts.js';
import { providerLogin } from './provider-login.js';
import { LEGACY_CHANNEL_NAMES } from './update-channel.js';

/** INTERNAL settings are remembered, never drawn and never found by search — state the UI writes, not a choice a person makes. */
export type SettingDef =
    | { key: string; group: SettingGroup; scope: SettingScope; label: string; description: string; type: 'boolean'; default: boolean; hidden?: true }
    | { key: string; group: SettingGroup; scope: SettingScope; label: string; description: string; type: 'string'; default: string; hidden?: true }
    | { key: string; group: SettingGroup; scope: SettingScope; label: string; description: string; type: 'enum'; options: readonly string[]; optionLabels?: Readonly<Record<string, string>>; default: string; hidden?: true };

export const SETTINGS: readonly SettingDef[] = [
    { key: 'update_channel', group: 'general', scope: 'host', label: 'Update channel', description: 'stable: full releases only. dev: every build, including prereleases.', type: 'enum', options: ['stable', 'dev'], default: 'dev' },
    { key: 'do_not_disturb', group: 'general', scope: 'host', label: 'Do not disturb', description: 'An agent that asks is told your reply at once; its question still waits for you.', type: 'boolean', default: false },
    // Do not disturb silences every sound; this is Genie 1's one exception, carried over (`ftq_dnd_sound`).
    { key: 'dnd_question_sound', group: 'general', scope: 'host', label: 'Still chime for questions in Do not disturb', description: 'While Do not disturb is on, every alert is silent — except an agent asking you something, when this is on.', type: 'boolean', default: false },
    { key: 'dnd_reply', group: 'general', scope: 'host', label: 'Do-not-disturb reply', description: 'What an agent is told when it asks while you are away.', type: 'string', default: 'Away from the desk — I will answer when I am back.' },
    { key: 'notification_sounds', group: 'general', scope: 'device', label: 'Notification sounds', description: 'Play a sound for each alert kind.', type: 'boolean', default: true },
    // RATE-LIMIT ALERTS (Tynn #748): the person's own thresholds, each with its own sound, as JSON (core/limit-alerts.ts). Host
    // scope: genie-host fires them. Hidden: Settings → Notifications and sounds draws it as a list. None by default.
    { key: 'rate_limit_alerts', group: 'general', scope: 'host', label: 'Rate-limit alerts', description: 'Alerts you add at the thresholds you choose, each with its own sound.', type: 'string', default: '[]', hidden: true },
    // TRAY-RESIDENT (core/tray-resident.ts): closing the window hides Genie; these two decide how it comes up.
    { key: 'start_minimized', group: 'general', scope: 'host', label: 'Start minimized to tray', description: 'Genie starts without opening its window; open it from the tray icon.', type: 'boolean', default: false },
    { key: 'launch_at_login', group: 'general', scope: 'host', label: 'Launch at sign-in', description: 'Start Genie when you sign in to this computer.', type: 'boolean', default: false },
    // GENIE'S REMAPPABLE KEYS (Tynn #759; Genie 1's): empty = Genie's default (Ctrl/⌘+K, F5). Hidden: Settings → General
    // draws them as recorders (core/hotkeys.ts reads them; a malformed one disables its binding).
    // THE COMPOSER'S SEND KEY (Tynn issue #697): an accelerator; empty = Enter. Kept per person on this machine. Drawn in
    // Settings → Keyboard as a key the person presses, never typed: hidden from the rows.
    { key: 'send_key', group: 'general', scope: 'device', label: 'Send message key', description: 'The key that sends what you wrote to an agent. Empty: Enter, with Shift+Enter for a new line.', type: 'string', default: '', hidden: true },
    { key: 'command_window_hotkey', group: 'general', scope: 'host', label: 'Command Window key', description: 'Opens the Command Window. Empty: Ctrl+K (⌘K on macOS).', type: 'string', default: '', hidden: true },
    { key: 'ftq_nudge_hotkey', group: 'general', scope: 'host', label: 'ForceTheQuestion nudge key', description: 'Tells the agent in front of you to ask its question through ForceTheQuestion. Empty: F5.', type: 'string', default: '', hidden: true },
    // WHAT'S NEW (Tynn #762; Genie 1's): the version whose What's New the person has closed — shown once per version.
    { key: 'whats_new_seen_version', group: 'general', scope: 'host', label: 'What’s new seen', description: 'The version whose What’s new was last closed.', type: 'string', default: '', hidden: true },
    // THE FINISHED HISTORY, BOUNDED (Tynn #549, the owner's numbers): what genie-host keeps of agents' handoffs, for
    // agents (Tynn #658: never read by the person). Each agent's newest is always kept; a cut handoff's whole text is
    // the agent's handoff file. The key `finished_seen_days` keeps its name so a chosen value carries over.
    { key: 'finished_kept_per_agent', group: 'general', scope: 'host', label: 'Finished handoffs kept per agent', description: 'How many of an agent’s finished handoffs Genie keeps for its next run. Its newest is always kept.', type: 'enum', options: ['5', '10', '20', '50', '100'], default: '20' },
    { key: 'finished_seen_days', group: 'general', scope: 'host', label: 'Keep handoffs for', description: 'Days an agent’s handoff is kept. Its newest is always kept.', type: 'enum', options: ['3', '7', '14', '30', '90'], optionLabels: { 3: '3 days', 7: '7 days', 14: '14 days', 30: '30 days', 90: '90 days' }, default: '14' },
    // GENIE MAIL (Tynn #1431; core/genie-mail-keep.ts). The default is what holds until somebody chose: nothing goes by age. The host sets
    // 30 days for a Genie Mail that starts empty, and the Inbox asks about one that does not. The 500 are Mailpit's own.
    { key: 'mail_kept_days', group: 'general', scope: 'host', label: 'Keep Genie Mail for', description: 'Older mail is deleted for good. Genie Mail holds at most 500 mails in all; past that the oldest go first.', type: 'enum', options: ['7', '30', '90', 'none'], optionLabels: { 7: '7 days', 30: '30 days', 90: '90 days', none: 'No time limit' }, default: 'none' },
    { key: 'handoff_kept_kb', group: 'general', scope: 'host', label: 'Handoff text kept', description: 'How much of each handoff Genie keeps with it. The whole text is in the agent’s handoff file.', type: 'enum', options: ['2', '4', '8', '16', '32'], optionLabels: { 2: '2 KB', 4: '4 KB', 8: '8 KB', 16: '16 KB', 32: '32 KB' }, default: '8' },
    // A TURN GONE SILENT (Tynn #754; core/turn-stall.ts): how long a turn may produce nothing before Genie says so (and prompts an automated agent).
    { key: 'turn_stall_minutes', group: 'general', scope: 'host', label: 'Silent turn warning', description: 'How long an agent’s turn may produce no output before Genie flags it in the chat. An automated agent is also prompted once.', type: 'enum', options: ['0', '5', '10', '20', '30', '60'], optionLabels: { 0: 'Never', 5: '5 minutes', 10: '10 minutes', 20: '20 minutes', 30: '30 minutes', 60: '1 hour' }, default: '20' },
    // A HUNG TOOL CALL (Tynn #855; core/hung-call.ts): a foreground call that has produced nothing this long is ended, and the agent told.
    { key: 'tool_call_timeout_minutes', group: 'general', scope: 'host', label: 'Hung tool call timeout', description: 'A tool call an agent is waiting on (a command, a push, a login) that produces no output for this long is ended, and the agent is told so it can carry on.', type: 'enum', options: ['0', '5', '10', '15', '20', '30', '60'], optionLabels: { 0: 'Never', 5: '5 minutes', 10: '10 minutes', 15: '15 minutes', 20: '20 minutes', 30: '30 minutes', 60: '1 hour' }, default: '15' },
    // A STALLED TURN (Tynn #855): its provider exited or stopped answering mid-turn. On: Genie restarts the agent on the same conversation.
    { key: 'stalled_auto_restart', group: 'general', scope: 'host', label: 'Restart a stalled agent', description: 'When an agent’s provider stops answering in the middle of a turn, Genie ends the turn as stalled. On: it also restarts the agent on the same conversation.', type: 'boolean', default: false },
    { key: 'tray_notice_shown', group: 'general', scope: 'host', label: 'Tray notice shown', description: 'The one-time “Genie is still running in the tray” notice has been shown.', type: 'boolean', default: false, hidden: true },
    // APPS AND SCRIPTS REPORT TO AGENTS (genie#1345; the owner's D2: on by default): this workspace's sites, background
    // processes and script keys may post into its own agents' AgentInbox. Off: none of them holds a key.
    { key: 'app_inbox', group: 'agents', scope: 'workspace', label: 'Apps and scripts may message agents here', description: 'This workspace’s sites, background processes and script keys may report to its own agents, marked as an app’s message. Off: none of them gets a key.', type: 'boolean', default: true },
    // GENIE'S PLAYWRIGHT SERVER (Tynn #604): agents and terminals here are handed the endpoint of Genie's local Playwright server
    // (PW_TEST_CONNECT_WS_ENDPOINT) when the project's @playwright/test version matches it. Off: they use the managed browsers directly.
    { key: 'playwright_server', group: 'agents', scope: 'workspace', label: 'Use Genie’s Playwright server', description: 'Agents and terminals here are given the address of Genie’s local Playwright browser server, so browser tests run without launching their own browsers. Only when the project’s Playwright version matches the server’s.', type: 'boolean', default: true },
    // SAVED PROMPTS (Tynn #758; Genie 1's `saved_prompts`): the Command Window's library and each prompt's hotkey, as JSON
    // (core/prompt-library.ts reads it forgivingly). Hidden: Settings → Agents draws it as a list, not a JSON box.
    { key: 'saved_prompts', group: 'agents', scope: 'host', label: 'Saved prompts', description: 'Prompts you send from the Command Window or with their own hotkey.', type: 'string', default: '[]', hidden: true },
    { key: 'agent_cap', group: 'agents', scope: 'workspace', label: 'Running agents cap', description: 'How many agents may run at once in a workspace. A start past the cap is refused and says so; nothing queues.', type: 'enum', options: ['1', '2', '4', '8', '16'], default: '8' },
    // A SHELLS LIMITER, PER WORKSPACE (beta.33; the owner: "we have too many running shells. we need to include a shells
    // limiter"; FTQ q_98d1c350): SEPARATE limits, counted per workspace, the one past it refused and told why — terminals
    // and background processes now; an agent's own shells once they are measured (core/shell-limits.ts).
    { key: 'limit_terminals', group: 'agents', scope: 'workspace', label: 'Terminals per workspace', description: 'How many terminals may be open at once in a workspace — yours and the ones agents open. One more is refused and says why.', type: 'enum', options: ['1', '2', '3', '4', '6', '8', '12', '16', '24'], default: '8' },
    { key: 'limit_processes', group: 'agents', scope: 'workspace', label: 'Background processes per workspace', description: 'How many background processes (queue workers, watchers, servers) may run at once in a workspace. One more is refused and says why.', type: 'enum', options: ['1', '2', '3', '4', '6', '8', '12', '16', '24'], default: '8' },
    { key: 'default_agent', group: 'agents', scope: 'workspace', label: 'Provider for new agents', description: 'The provider a new agent in this workspace uses unless told otherwise.', type: 'enum', options: ['claude', 'codex'], optionLabels: { claude: providerLogin('claude')!.name, codex: providerLogin('codex')!.name }, default: 'claude' },
    // Retired, as `sidebar_width` is (settings-nav.ts RETIRED): kept known here so that what is stored of it stays stored.
    { key: 'approval_gates', group: 'agents', scope: 'workspace', label: 'Approval gates', description: 'Which tool calls park for your approval.', type: 'enum', options: ['all', 'writes', 'none'], default: 'writes', hidden: true },
    // PRIMARY WORKSPACE (Genie 1's `primary_workspace`, Settings → General): where a new workspace lands, and where a folder
    // picker opened from the workstation starts (core/add-workspace.ts). Drawn as a folder with Browse, not a text box.
    { key: 'primary_workspace', group: 'general', scope: 'host', label: 'Primary workspace', description: 'Default destination for NEW projects created from Genie. Existing projects can live anywhere — this is a default, not a constraint.', type: 'string', default: '', hidden: true },
    // ENV FILE NAME (Genie 1's `default_env_file`, Settings → General; Add workspace parity 2b): stamped on each new workspace
    // at register (main/workspace-ops-host.ts), and the file its sites' service connection is written to (main/dotenv-sync.ts).
    // Drawn beside Primary workspace in "Defaults for new projects", not under Startup and focus.
    { key: 'default_env_file', group: 'general', scope: 'host', label: 'Env file name', description: 'Default environment file name for new workspaces — the file in each site’s folder Genie keeps the service connection in.', type: 'string', default: '.env' },
    // THIS MACHINE AS A HOST (Tynn #820; the owner: remote access "Off by default", as Genie 1 had it). Drawn in Settings →
    // Remote access as its switch, not as a row.
    { key: 'remote_access', group: 'workstation', scope: 'host', label: 'Remote access', description: 'Let your other machines reach this Genie through Tynn, and devices on your tailnet.', type: 'boolean', default: false, hidden: true },
    // Whether the person decided about it (Tynn #1550): a Genie signed in to Tynn offers it once. "Not now", and any use of the switch, is an answer.
    { key: 'remote_access_asked', group: 'workstation', scope: 'host', label: 'Remote access, asked', description: 'Whether Genie has offered to turn on remote access here.', type: 'boolean', default: false, hidden: true },
    { key: 'mcp_sync_claude', group: 'workstation', scope: 'host', label: 'Sync Genie into Claude Code (.mcp.json)', description: 'Config sync writes Genie’s MCP endpoint into the workspace’s .mcp.json.', type: 'boolean', default: true },
    { key: 'mcp_sync_cursor', group: 'workstation', scope: 'host', label: 'Sync Genie into Cursor (.cursor/mcp.json)', description: 'Config sync writes Genie’s MCP endpoint into the workspace’s .cursor/mcp.json.', type: 'boolean', default: true },
    { key: 'mcp_sync_codex', group: 'workstation', scope: 'host', label: 'Sync Genie into Codex (.codex/config.toml)', description: 'Config sync writes Genie’s MCP server block into the workspace’s Codex config.', type: 'boolean', default: true },
    { key: 'mcp_sync_hooks', group: 'workstation', scope: 'host', label: 'Tell Genie when Claude Code ends a turn (.claude/settings.local.json)', description: 'Config sync adds a Stop hook: when Claude Code ends a turn in a Take Over window, Genie counts it as a reply.', type: 'boolean', default: true },
    // ADF B5 (Tynn #455; the owner: "signed packages only, with a user toggle to turn publisher checks off at their own
    // risk"). Drawn on Settings → Plugins as its own switch, which asks before it turns checks off: hidden from the rows.
    { key: 'publisher_checks_off', group: 'workstation', scope: 'host', label: 'Turn off publisher checks', description: 'Run plugins that are unsigned or signed by a publisher Genie does not know, labelled Unverified, each with no network until you allow it. Unsigned or unknown publishers can run code on this machine. You accept that risk.', type: 'boolean', default: false, hidden: true },
    { key: 'panel_splits', group: 'workstation', scope: 'workspace', label: 'Pane split sizes', description: 'Where the splits between panes sit, per layout — written by dragging, remembered per workspace.', type: 'string', default: '', hidden: true },
    // WORKSPACE TABS YOU DESIGN (Tynn #282): the tabs between Agents and Settings, their grids and panels, as JSON
    // (core/workspace-tabs.ts reads it forgivingly). Hidden: it is edited on the Workspace view, not in Settings.
    { key: 'workspace_tabs', group: 'workstation', scope: 'workspace', label: 'Workspace tabs', description: 'The tabs you designed in this workspace: their grids and panels.', type: 'string', default: '{"tabs":[]}', hidden: true },
    { key: 'panel_layout', group: 'workstation', scope: 'workspace', label: 'Terminal layout', description: 'How this workspace’s terminals are laid out: one at a time, two columns, two rows, or a 2×2 grid. Remembered per workspace.', type: 'enum', options: ['single', 'columns', 'rows', 'grid'], optionLabels: { single: 'One at a time', columns: 'Two columns', rows: 'Two rows', grid: '2×2 grid' }, default: 'single' },
    { key: 'track_cwd', group: 'workstation', scope: 'host', label: 'Track terminal directory', description: 'Let terminals report their working directory so a new one opens where the last was.', type: 'boolean', default: true },
    // SWITCH OFFERS (Tynn #481; core/switch-offer.ts): which of the ACTIVE account's windows, near its limit, make genie-host offer a switch to
    // another known account. Only the offer: holds the provider enforces are untouched. Drawn on Settings → Providers (S11).
    { key: 'switch_offer_windows', group: 'agents', scope: 'host', label: 'Offer a switch when', description: 'Which limit window, nearly used up on the signed-in account, makes Genie offer you another account with room.', type: 'enum', options: ['5h', 'weekly', 'both'], optionLabels: { '5h': '5-hour window', weekly: 'Weekly window', both: 'Either window' }, default: 'both' },
    // WHEN THE ACTIVE ACCOUNT RUNS OUT (Tynn #1089; core/active-out.ts): an agent is held on the spent active account and another
    // has room. Ask me (the default): said where it is held and on the Accounts chip, one click to switch. Switch: Genie makes the
    // normal switch itself, once per reset, and says so. Never a silent switch.
    { key: 'when_active_account_out', group: 'agents', scope: 'host', label: 'When the active account runs out', description: 'An agent is waiting on the active account’s limit and another account has room. Ask me: Genie says so where the agent waits, with one click to switch, and to switch back once the limit has reset. Switch: Genie switches to the account with the most room itself, goes back once the limit has reset, and says so. An account paid per use is never chosen.', type: 'enum', options: ['ask', 'switch'], optionLabels: { ask: 'Ask me', switch: 'Switch to the account with the most room' }, default: 'ask' },
    // THE NOTE THAT TELLS AN AGENT TO SAVE ITS LIMIT (Tynn #1441; core/save-note.ts), with 10% or less of its account left.
    { key: 'tell_agents_to_save', group: 'agents', scope: 'host', label: 'Tell agents to save when the limit is nearly used', description: 'With 10% or less left, Genie asks an agent to work in smaller steps. Another account counts only while Genie switches to it by itself.', type: 'enum', options: ['no-room', 'always', 'never'], optionLabels: { 'no-room': 'Only when no other account has room', always: 'Always', never: 'Never' }, default: 'no-room' },
    // WHAT FOLLOWS A SWITCH (Tynn #1182; core/account-settings-follow.ts): one choice per provider, as JSON, and what stayed behind
    // that the person has put away. Hidden: drawn under the provider's accounts in Settings → Providers.
    { key: 'account_settings_follow', group: 'agents', scope: 'host', label: 'Settings that follow a switch', description: 'Which of your own settings agents keep when you switch accounts.', type: 'string', default: '{}', hidden: true },
    { key: 'account_plugin_servers', group: 'agents', scope: 'host', label: 'MCP servers of plugins on other accounts', description: 'Which MCP servers that come with a plugin run on your other accounts.', type: 'string', default: '{}', hidden: true },
    { key: 'account_settings_left_seen', group: 'agents', scope: 'host', label: 'What stayed behind, seen', description: 'The notice about deny and ask rules that stay with the main account, once put away.', type: 'string', default: '{}', hidden: true },
    { key: 'rate_limit_refresh', group: 'workstation', scope: 'host', label: 'Rate-limit refresh on the Dashboard', description: 'How often each provider’s rate-limit reading in the Dashboard header may change, in seconds. A reading that arrives sooner is ignored, so many agents reporting at once do not churn the window.', type: 'enum', options: ['30', '60', '120', '300'], default: '60' },
    { key: 'theme', group: 'appearance', scope: 'device', label: 'Theme', description: 'Dark, light, or follow the system.', type: 'enum', options: ['dark', 'light', 'system'], default: 'system' },
    { key: 'sidebar_width', group: 'appearance', scope: 'device', label: 'Sidebar width', description: 'Pixels.', type: 'string', default: '208', hidden: true },
    // One row per alert kind, DERIVED from the registry — never a hand-kept list.
    ...alertSoundSettings(),
    ...alertSoundFileSettings(),
];

export function settingGroups(): readonly SettingGroup[] {
    return ['general', 'agents', 'workstation', 'appearance'];
}

export function searchSettings(query: string): Array<SettingDef & { group: SettingGroup }> {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return SETTINGS.filter((s) => !s.hidden);
    return SETTINGS.filter((s) => !s.hidden && (s.key.toLowerCase().includes(q) || s.label.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)));
}

/** v1 key → genie2 key. A v1 key with no entry here does not carry over, and says why. */
const V1_MAP: Readonly<Record<string, string>> = {
    theme: 'theme',
    update_channel: 'update_channel',
    track_cwd: 'track_cwd',
    // Genie 1's master sound switch is `notify_sound` ('on' / 'off'; genie main/db.ts). This map named
    // `notification_sounds`, which Genie 1 never had, so nobody's sound settings carried over (Tynn #766).
    notify_sound: 'notification_sounds',
    // Genie 1's per-alert choice, for the kinds Genie 2 has (genie main/notify-sound-kinds.ts). A choice Genie 2
    // cannot play yet — its synthesized chime, a custom file — is reported, not guessed.
    sound_forcequestion: 'sound_question',
    sound_imdone: 'sound_finished',
    sound_failure: 'sound_broken',
    // ...and the file each played when set to Custom file (Genie 1's `<setting>_custom`).
    sound_forcequestion_custom: 'sound_question_custom',
    sound_imdone_custom: 'sound_finished_custom',
    sound_failure_custom: 'sound_broken_custom',
    dnd_reply: 'dnd_reply',
    // Genie 1's question inbox's "still chime" while DND is on ('on' / 'off').
    ftq_dnd_sound: 'dnd_question_sound',
    // Genie 1 stored it as 'on' / 'off' (genie main/db.ts). Its "launch at sign-in" lived in the OS, not here: read from the OS at boot (core/tray-resident.ts).
    start_minimized: 'start_minimized',
    // Genie 1's prompt library, as written: the reader is forgiving, so a row Genie 2 cannot use is dropped where it is read.
    saved_prompts: 'saved_prompts',
    // Genie 1's two remappable keys (Tynn #759), as written: a malformed one disables its binding where it is read.
    command_window_hotkey: 'command_window_hotkey',
    ftq_nudge_hotkey: 'ftq_nudge_hotkey',
    // Genie 1's default destination for new projects (the owner, 2026-10-21: "like it was for genie 1").
    primary_workspace: 'primary_workspace',
    // Genie 1's default env file for new workspaces (main/db.ts:3700, default `.env`).
    default_env_file: 'default_env_file',
};

const V1_DROP_REASONS: Readonly<Record<string, string>> = {
    // genie-host owns the terminals and keeps them past a window's quit (Tynn #416).
    detached_terminals: 'genie-host keeps the terminals past a window closing; there is no setting',
    // Genie 2 has no restore switch (the owner, 2026-10-20): every agent that was running always comes back.
    restore_agents_on_launch: 'Genie 2 always starts again the agents that were running; there is no setting',
    agent_command: 'agents are sessions in Genie 2; there is no launch line to carry',
    // Genie 1's global key opened its Feedback window. Genie 2 has none (the owner, 2026-10-18: "drop the feedback feature.
    // It's only issue watch tracked via github issues").
    global_hotkey: 'Genie 2 has no Feedback window; feedback is GitHub issues, which IssueWatch tracks',
};

/**
 * Genie 1's GitHub login (`github_token_enc`, `github_user` and their bookkeeping) is not a setting: the GitHub sign-in
 * carries it over itself, decrypted with this Genie's key and kept encrypted (main/github-account.ts, beta.33 item 25).
 */
const GITHUB_V1_REASON = 'Genie 1’s GitHub sign-in is carried over by the GitHub sign-in itself, encrypted (Settings → GitHub), not as a setting';

export interface CarryOver {
    readonly applied: Record<string, boolean | string>;
    readonly dropped: Array<{ key: string; reason: string }>;
}

/**
 * A value a setting has since RENAMED, read as its new name — a migration, never a rejection.
 * The one place it happens: the store's read of settings.json and the v1 carry-over both pass
 * through here. Today: `update_channel` `beta` → `dev` (the owner, 2026-10-12: "stable and dev
 * update channels"; `src/core/update-channel.ts`).
 */
export function migrateLegacyValue(key: string, value: boolean | string): boolean | string {
    if (key === 'update_channel' && typeof value === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_CHANNEL_NAMES, value)) return LEGACY_CHANNEL_NAMES[value]!;
    // An alert's sound was an on/off box before it was a choice (Tynn #766): on is the kind's own sound, off is None.
    return legacySoundChoice(key, value);
}

function coerce(def: SettingDef, raw: string): boolean | string | null {
    if (def.type === 'boolean') {
        const v = raw.trim().toLowerCase();
        if (['true', '1', 'on', 'yes'].includes(v)) return true;
        if (['false', '0', 'off', 'no'].includes(v)) return false;
        return null;
    }
    if (def.type === 'enum') {
        const value = migrateLegacyValue(def.key, raw) as string;
        return def.options.includes(value) ? value : null;
    }
    return raw;
}

export function carryOverV1(v1: Readonly<Record<string, string>>): CarryOver {
    const applied: Record<string, boolean | string> = {};
    const dropped: Array<{ key: string; reason: string }> = [];
    for (const [key, raw] of Object.entries(v1)) {
        const target = V1_MAP[key];
        if (target === undefined) {
            dropped.push({ key, reason: V1_DROP_REASONS[key] ?? (key.startsWith('github_') ? GITHUB_V1_REASON : `no Genie 2 setting corresponds to v1's ${key}`) });
            continue;
        }
        const def = SETTINGS.find((s) => s.key === target)!;
        const value = coerce(def, raw);
        if (value === null) {
            dropped.push({ key, reason: `${JSON.stringify(raw)} is not a valid value for ${target} (${def.type === 'enum' ? def.options.join(' | ') : def.type})` });
            continue;
        }
        applied[target] = value;
    }
    return { applied, dropped };
}

export interface OnboardingState {
    readonly workspaces: number;
    readonly agents: number;
    /** `null` = not looked yet. A line is drawn only for a MEASURED absence (§5). */
    readonly providers: readonly string[] | null;
    readonly githubConnected: boolean | null;
    readonly tynnSignedIn: boolean | null;
}

export interface OnboardingPlan {
    /** The gates. At most two, ever. */
    readonly steps: Array<{ id: 'pick-folder' | 'meet-agent'; label: string; required: true }>;
    /** Reported, never gating: each with the route that fixes it. */
    readonly lines: Array<{ id: 'no-provider' | 'github' | 'tynn'; label: string; route: string }>;
    readonly done: boolean;
}

export function onboardingPlan(state: OnboardingState): OnboardingPlan {
    const steps: OnboardingPlan['steps'] = [];
    if (state.workspaces === 0) steps.push({ id: 'pick-folder', label: 'Pick a folder to work in', required: true });
    if (state.agents === 0) steps.push({ id: 'meet-agent', label: 'Meet your first agent', required: true });
    const lines: OnboardingPlan['lines'] = [];
    if (state.providers !== null && state.providers.length === 0) lines.push({ id: 'no-provider', label: 'No agent provider is installed yet', route: 'genie://settings/agents' });
    if (state.githubConnected === false) lines.push({ id: 'github', label: 'GitHub is not connected', route: 'genie://settings/github' });
    if (state.tynnSignedIn === false) lines.push({ id: 'tynn', label: 'Not signed in to Tynn (optional)', route: 'genie://settings/tynn' });
    return { steps, lines, done: steps.length === 0 };
}
