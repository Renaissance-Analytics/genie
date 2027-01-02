import { CROSS_STATION_METHODS } from './cross-station.js';
import { GUEST_MAIL_METHODS } from './guest-mail.js';
import { BLOB_METHODS } from './local-blobs.js';
import { webPage } from './machine-lock.js';
import { SHOW_TERMINAL_OPTION } from './terminal-surface.js';
import { LOCAL_TERMINAL_METHODS, type LocalTerminalMethod } from './local-terminals.js';
import { LOCAL_CONTENT_METHODS } from './local-content.js';
import { FILES_WATCH_METHODS } from './local-files-watch.js';
import { TYNN_WATCH_METHODS } from './local-tynn-watch.js';
import { LOCAL_FILES_METHODS, type LocalFilesMethod } from './local-files.js';
import { LOCAL_DRAFT_METHODS, type LocalDraftMethod } from './local-drafts.js';
import { LOCAL_ARTBOARD_METHODS, type LocalArtboardMethod } from './local-artboard.js';
import { MARKETPLACE_METHODS, type MarketplaceMethod } from './marketplace.js';
import { GAPP_METHODS, type GAppMethod } from './gapps.js';

/**
 * THE REMOTE WIRE (§6.8) — the pure half of driving another machine's Genie.
 *
 * One message shape both ways: `hello` → `welcome` | `refused`, then `call` → `result`, with
 * `event` pushed host → client. Parsed defensively: a bad frame is a refusal with a reason, never a
 * throw. ONE table says what every bridge method is — a READ (never gated on the baton), a WRITE
 * (gated on the baton), an UPGRADE (gated on ownership of the host), or HOST-ONLY (a window or a
 * picker on the host, refused remotely with where to do it), or LOCAL (only the admitted window door).
 * Everything else derives from it.
 */

/**
 * The remote wire's number from before schemas (P10.1e), still said in `welcome` for clients that read it (beta.64 and
 * older check it is at least 1). 2 = this side also says a schema. Compatibility is judged on the SCHEMA, never on this.
 */
export const REMOTE_PROTOCOL = 2;

/**
 * THE WIRE'S SCHEMA (Tynn #894; the owner, 2026-11-18): the protocol's version, a date. Every track's build carries it
 * (`<schema>-<release>[.<hotfix>]`), and each side accepts the other within the FIXED support window
 * (core/protocol-version.ts `SUPPORT_WINDOW_DAYS`). Moved to the day of a change an older side cannot read; a field an
 * older side ignores, or a feature it may lack (a capability), is not one.
 */
export const REMOTE_SCHEMA = '2026.11.18';

/**
 * THE ACCOUNT CHIPS (client/host split step 2a, Tynn #895): every known provider account and the standing switch offers,
 * renaming or forgetting one, and Not now on an offer. The host's account book, for every client (main/accounts-protocol.ts).
 */
export const ACCOUNTS_METHODS = ['accounts.list', 'accounts.act', 'accounts.dismissOffer', 'accounts.keepKey'] as const;
export type AccountsMethod = (typeof ACCOUNTS_METHODS)[number];

/**
 * THE ACTIVITY HISTORY (Tynn #1139): genie-host's one log of what sounded, for every client. `list` is what this caller
 * has (its seen state is its person's own); `see` marks some rows, all, a route's or an agent's seen, for that person
 * only, so it is a read like `list` (it changes nothing of the host but what this person has looked at, and a view-only
 * or read-only person may clear their own history). `probe` is the test VMs' door (GENIE_PAGE_PROBE): local only.
 */
export const ACTIVITY_LOG_METHODS = ['activityLog.list', 'activityLog.see', 'activityLog.clear', 'activityLog.probe'] as const;
export type ActivityLogMethod = (typeof ACTIVITY_LOG_METHODS)[number];

/**
 * THE COUNCILS PAGE (Tynn #867): what the host's councils are, one of their proposals, and the owner's decisions. The reads
 * are for the owner's clients and a guest of the whole host; a guest of one workspace is refused all three, since a council
 * holds what agents of other workspaces said. `act` is the owner's alone, and main/council-page.ts checks it again.
 */
/** What is pinned for the person on this host (Tynn #1611, core/pins.ts): read by whoever may see the host, changed with full control of it. */
export const PINS_METHODS = ['pins.list', 'pins.act'] as const;
export type PinsMethod = (typeof PINS_METHODS)[number];
/** The model servers a person added on this host (Tynn #1610, main/model-servers-host.ts): seen with full control of it, changed by its owner alone. */
export const MODEL_SERVERS_METHODS = ['modelServers.list', 'modelServers.save', 'modelServers.try', 'modelServers.act'] as const;
export const COUNCILS_METHODS = ['councils.overview', 'councils.proposal', 'councils.act'] as const;
export type CouncilsMethod = (typeof COUNCILS_METHODS)[number];

/**
 * COMPLIANCE (Tynn #510): what concerns one workspace, one record of it, and answering its questions; its reviews, a report
 * and the guides, and running and stopping a review (Tynn #520). The host reads and
 * writes the workspace's own profile (main/compliance-protocol.ts).
 */
export const COMPLIANCE_METHODS = ['compliance.scope', 'compliance.record', 'compliance.answer', 'compliance.reviews', 'compliance.report', 'compliance.guides', 'compliance.run', 'compliance.stop'] as const;
export type ComplianceMethod = (typeof COMPLIANCE_METHODS)[number];

/**
 * DEPLOYMENT (Tynn #883): a workspace's places and how each is; what they cost, their logs and the record, for who may see the whole host;
 * what a provider is asked before there is a plan, and what the person does, with full control of the host (main/deploy-protocol.ts).
 */
export const DEPLOY_METHODS = ['deploy.page', 'deploy.place', 'deploy.costs', 'deploy.logs', 'deploy.record', 'deploy.ask', 'deploy.act'] as const;
export type DeployMethod = (typeof DEPLOY_METHODS)[number];

/**
 * WHO HAS ACCESS TO THIS MACHINE (Tynn #1292): Settings > Network > Who has access, and nothing else, asks these. Every one is
 * `local`: this machine's own window. No other machine's window, phone or guest has them, whatever control it has, and no agent
 * tool does; Tynn takes the machine from this Genie's pairing, so none of them names one (main/who-has-access.ts).
 */
export const ACCESS_METHODS = ['access.read', 'access.newLink', 'access.endLink', 'access.takeAway',
    // Lock it, take it off Tynn and put it back (Tynn #1293). There is no unlock: that is Tynn's.
    'access.lockMachine', 'access.remove', 'access.addAgain', 'access.cancelAddAgain'] as const;
export type AccessMethod = (typeof ACCESS_METHODS)[number];

/**
 * THE CONTACTS PAGE (Tynn #1555): the other people this machine is in contact with, inviting and accepting. `local`, as `access.*`
 * is: this machine's own window, no other machine's, no phone, no guest and no agent tool (main/contacts-page.ts).
 */
export const CONTACTS_METHODS = ['contacts.read', 'contacts.invite', 'contacts.withdraw', 'contacts.open', 'contacts.accept', 'contacts.decline', 'contacts.change', 'contacts.show', 'contacts.cut'] as const;
export type ContactsMethod = (typeof CONTACTS_METHODS)[number];

export const REMOTE_METHODS = [
    'snapshot',
    'agentDetail',
    'openAgent',
    'stopAgent',
    'cancelTurn',
    // Stop this call (Tynn #855): one hung tool call ends, the turn goes on.
    'stopToolCall',
    'resumeLimit',
    'providerLogin',
    // Only an older Genie asks for it, for a window this one no longer opens (Tynn #1381): answered in words.
    'logins.design',
    // A switch of account (Tynn #896): the provider's own login, like providerLogin.
    'accounts.switch',
    // The tray's Log in, by provider (Tynn #896, 2b-2b): the provider's own login, like the others.
    'logins.provider',
    'prompt',
    'resolvePrompt',
    'addAgent',
    'answerApproval',
    'agents.restart',
    'agents.repairClaudeConfig',
    'agents.switchOffCodexEntry',
    'agents.putBackCodexEntry',
    'agents.previewDelete',
    'agents.delete',
    'agents.switchDriver',
    'agents.setBudget',
    'agents.setAppWakeCap',
    'agents.setMode',
    'agents.setAccessScope',
    'agents.setAccessAgents',
    'agents.setAutoApprove',
    'agents.setManageTabs',
    'agents.setDrivePages',
    'agents.setMcpServer',
    'agents.setAppMcp',
    'agents.appMcp',
    'agents.setSkill',
    'activity',
    'accountRetry',
    'headroom',
    'agents.setIssueWatch',
    'agents.setPermissions',
    'agents.setModel',
    'agents.models',
    // A new Tynn key for an agent whose key on this host no longer works (Tynn #1289): a write, for whoever has full control of the host.
    'agents.renewTynnKey',
    // Whose value of a shared agent's setting it is, this host's or Tynn's (Tynn #1005): a write, for the same.
    'agents.settleTynnSync',
    'agents.diagnose',
    // A tool row's whole output, read when a person opens the row (Tynn story #386).
    'agents.toolOutput',
    'agents.attachment',
    // Whether an agent was deleted for good (Tynn #1718): what a window has unsent to it goes then, and only then.
    'agents.gone',
    // A page of an agent's messages from before its ledger, when the chat scrolls back (Tynn #1252).
    'agents.olderMessages',
    // What a composer holds now, relayed to the other windows on the agent (Tynn #730): a write, on the baton like a send.
    'agents.typing',
    'workspaces.previewAdd',
    'workspaces.confirmAdd',
    'workspaces.create',
    'workspaces.previewAddFromGit',
    'workspaces.confirmAddFromGit',
    'workspaces.readSource',
    'workspaces.stageFromGit',
    'workspaces.registerExisting',
    'workspaces.buildEnvelope',
    'workspaces.discardStaged',
    'workspaces.githubRepos',
    'workspaces.tynnProjects',
    'workspaces.tynnOwnerOptions',
    'workspaces.createTynnProject',
    'workspaces.importedAgents',
    'workspaces.adoptAgent',
    // An agent archived in Tynn brought back, and one deleted here that is not archived yet (Tynn #1275).
    'workspaces.restoreAgent',
    'workspaces.settleLeaving',
    'workspaces.previewAddFromTynn',
    'workspaces.confirmAddFromTynn',
    'workspaces.hibernate',
    'workspaces.wake',
    'workspaces.remove',
    'workspaces.listRepos',
    'workspaces.tynnBoard',
    'workspaces.tynnBoardAction',
    'workspaces.tynnPage',
    'workspaces.tynnIssues',
    'workspaces.tynnIssueAction',
    'workspaces.tynnPageAction',
    // P4 family 12 (Tynn #561): what changed on the board or the issue queue since a cursor — the live tab's reads.
    'workspaces.tynnBoardChanges',
    'workspaces.tynnIssueChanges',
    'workspaces.addRepo',
    'workspaces.removeRepo',
    'workspaces.removeRepoLock',
    'workspaces.locateRepo',
    // "Locate folder" on a workspace whose recorded folder is not there (host split P7): the registry is told where it is.
    'workspaces.relocate',
    // Move workspace (Tynn #1133): the whole folder copied to another folder or disk of the host, its agents resumed there.
    'workspaces.movePreview',
    'workspaces.move',
    'workspaces.moveStatus',
    // Cancel a running move (Tynn #1140): it rolls back as a failure does.
    'workspaces.moveCancel',
    'workspaces.commitsSince',
    'workspaces.settings',
    'workspaces.setSetting',
    'workspaces.resetSetting',
    'workspaces.setGoverns',
    'workspaces.setDefaultAgent',
    'workspaces.setColor',
    'workspaces.savePreview',
    'workspaces.save',
    'workspaces.cloneOffers',
    'workspaces.applyOffer',
    'workspaces.setMcpServer',
    'takeOver',
    'terminals.open',
    // The throwaway shell (Tynn #378, #761; #897 2c-4): a workspace's, or Genie's own (null, the owner's), in its own window.
    'terminals.scratch',
    'terminals.write',
    'terminals.resize',
    'terminals.close',
    'terminals.attach',
    'terminals.list',
    'features.snapshot',
    // P4 family 11 (Tynn #560): a custom alert sound's data, read by this machine's own window.
    'features.soundData',
    // Tynn #560: the host's own file picker says what it picked; only this machine's window counts (CallContext).
    'features.picked',
    'features.act',
    // Tynn #973: the client's answer to the host's password prompt (core/elevation.ts), from the asked connection only.
    'elevation.answer',
    'features.setBrowserBounds',
    'updates.state',
    'host.listDir',
    'host.mkdir',
    'host.home',
    'updates.check',
    'updates.download',
    'updates.install',
    'updates.forceDrain',
    'updates.notes',
    'updates.openLauncher',
    'appInbox.state',
    'appInbox.createKey',
    'appInbox.revokeKey',
    'appInbox.source',
    'deviceLink.hosts',
    'deviceLink.forget',
    'deviceLink.adopt',
    'tynnNetwork.workstations',
    // The banner's crash report (Tynn #386 part 4; #897 2c-2): the draft, and the send the person chose. The owner's.
    'crashReport.draft',
    'crashReport.send',
    // A provider's program (Tynn #577; #897 2c-3): the .exe the owner picked on the host's disk for a batch-wrapped provider.
    'providers.chooseProgram',
    // "Open a share link…" (Tynn #896, 2b-4): what a pasted link is, against the host's Tynn account.
    'tynnNetwork.classifyLink',
    'tynnNetwork.shares.list',
    'tynnNetwork.shares.mint',
    'tynnNetwork.shares.revoke',
    /** A phone's upload (§6.8): bytes over the socket → the inbox's byte copy; never a path from the device. */
    'inbox.sendFile',
    /*
     * THE PHONE'S FILE BROWSER (genie#1346): one folder, a text file, a media file's bytes — through the files host the panel
     * uses, confined to the workspace — and an upload into a folder of it, from bytes staged on the connection.
     */
    'files.children',
    'files.open',
    'files.readMedia',
    'files.upload',
    // Open with the host's app / Show in its file manager, on the HOST's own screen, for a client on another machine (Tynn #912, 2f-1).
    'files.openExternal',
    'files.reveal',
    // A question's named files and its ArtBoard visuals (the question window's drawer and gallery), read by the host from
    // its own Deck and the question's workspace (Tynn #912, 2f-1).
    'questions.files',
    'questions.file',
    'questions.visuals',
    // One slice of a visual too large for another machine's frame (Tynn #796).
    'questions.visualPart',
    // A remote window's transport to ANOTHER machine (Tynn #941, 2f-2): genie-host's device link, owned by the calling
    // connection; its frames, closes and steps come back as LOCAL_EVENTS.device to that connection alone, a frame in
    // pieces (core/device-frames.ts). openBrowser: this machine's browser on the caller's relay channel's workstation.
    'deviceLink.open',
    'deviceLink.openRelay',
    'deviceLink.send',
    'deviceLink.close',
    // The person disconnected from the machine at that address: its sites' logins here end (Tynn #1078).
    'deviceLink.leave',
    'deviceLink.openBrowser',
    // The sites of the machine that channel reaches, for the browser's workstation picker (Tynn #1078).
    'deviceLink.browserSites',
    // Which of this computer's agents may write to those of the machine that channel visits (Tynn #1268).
    'deviceLink.agentMail',
    // WHAT AN OLDER GENIE SEALED (Tynn #959, 2g-3b): main's one-time unsealer hands each old copy to genie-host, which keeps
    // it in its own keychain (`phase: 'adopt'`), and is told which old copies main then deleted (`phase: 'removed'`).
    'keychain.adoptLegacy',
    // A window-run tool's approval, asked of genie-host's one queue (Tynn #1006, 2g-4b2): main's own client only.
    'approvals.gate',
    // Whether the person is at this machine, said by main's own client (Tynn #1044, 2g-4d B): all genie-host cannot find itself.
    'window.view',
    // A write to genie-host's registry, by main's window registry (Tynn #1007, 2g-4e): main's own client only.
    'registry.write',
    // What a window's own passes put into a project.json, written by genie-host (Tynn #1370): main's own client only.
    'projectJson.write',
    // genie-host asks Tynn again whether it is signed in: the machine woke, or an agent found IssueWatch signed out (Tynn #959).
    'tynn.recheck',
    ...LOCAL_FILES_METHODS,
    ...LOCAL_DRAFT_METHODS,
    ...LOCAL_ARTBOARD_METHODS,
    ...LOCAL_TERMINAL_METHODS,
    ...MARKETPLACE_METHODS,
    ...GAPP_METHODS,
    ...ACCOUNTS_METHODS,
    ...ACTIVITY_LOG_METHODS,
    ...COUNCILS_METHODS,
    ...PINS_METHODS,
    ...MODEL_SERVERS_METHODS,
    ...COMPLIANCE_METHODS,
    ...DEPLOY_METHODS,
    ...ACCESS_METHODS,
    ...CONTACTS_METHODS,
] as const;
export type RemoteMethod = (typeof REMOTE_METHODS)[number];

/** Protocol-level calls that are not bridge methods: the baton and the owner's lock. */
/*
 * `agent.watch` / `agent.unwatch` (genie#1346): a phone's window on ONE agent's ledger, then patches (core/mobile-wire.ts).
 * `upload.begin` / `upload.chunk` / `upload.abort`: bytes staged on the connection under the 1 MiB frame cap, taken by
 * `files.upload` or a prompt's attachments.
 * `blob.*`, `localUpload.*`, `page.*`: connection-owned local content resources, gated before any source is opened.
 */
/**
 * `xstation.roster`, `xstation.deliver`, `xstation.read` (P9, core/cross-station.ts): mail between the owner's own
 * workstations, said by one host to another. Taken only from the owner's own workstation (the grant's `src_ws`), never
 * on the baton.
 */
/** `guestmail.*` (Tynn #1268, core/guest-mail.ts): mail from the agents of a share link's guest, said by their Genie. */
/** `sites.shared` (Tynn #1261): the sites of what a share link shares, for its guest's window (core/shared-sites.ts). A read. */
/**
 * `host.version` and `host.update` (Tynn #894): the host's version and window, read at any time, and the client's request
 * that the host update. The two calls a connection outside the support window may still make; neither takes the baton.
 */
/** `answer.part` (Tynn #1260): one part of an answer to THIS connection that was larger than a frame (core/answer-parts.ts). */
export const CONTROL_METHODS = ['baton.take', 'baton.release', 'baton.status', 'baton.watch', 'deck.watch', 'summary.watch', 'remote.watch', 'settings.watch', 'registry.watch', 'registry.read', 'frontdoor.watch', 'host.lock', 'host.unlock', 'host.version', 'host.update', 'sites.shared', ...GUEST_MAIL_METHODS, 'agent.watch', 'agent.unwatch', 'answer.part', 'activity.watch', 'activity.unwatch', 'upload.begin', 'upload.chunk', 'upload.abort', ...BLOB_METHODS, ...LOCAL_CONTENT_METHODS, ...FILES_WATCH_METHODS, ...TYNN_WATCH_METHODS, ...CROSS_STATION_METHODS] as const;
export type ControlMethod = (typeof CONTROL_METHODS)[number];

/** Moved native pushes have separate local channels; existing remote subscriptions keep their channels. */
/**
 * Who drives, pushed to a remote window that asked (`baton.watch`, Tynn #529) whenever it changes by something that window
 * did not do itself: another window took control, the driver released it or left, the owner locked the host. `by`: who
 * took it (`null` when it was released or lost). `mine`: whether this window holds it.
 */
export const BATON_EVENT = 'remote-baton';
/** A Take Over window's connection is told when its ticket stops letting it type, and why (Tynn #529 part A). */
export const COMPANION_EVENT = 'remote-companion';
export interface CompanionEvent { readonly revoked: string }
/** `viewOnly` (Tynn #732): the person at the host set this window's person to watch only; absent = full control. */
export interface BatonEvent { readonly driver: string | null; readonly mine: boolean; readonly locked: boolean; readonly by: string | null; readonly viewOnly?: true }

export const LOCAL_EVENTS = { updates: 'local-updates', activity: 'local-activity', headroom: 'local-headroom', files: 'local-files', tynn: 'local-tynn', features: 'local-features', gapps: 'local-gapps', agent: 'local-agent', snapshot: 'local-snapshot', typing: 'local-typing',
    // A window's channels to another machine (Tynn #941, 2f-2): sent to the owning connection alone (RemoteHost eventTo).
    device: 'local-device',
    // The host's Deck, to a connection that said deck.watch (main's question window and tray, Tynn #941), when it changes.
    deck: 'local-deck',
    // What genie-host runs (core/host-summary.ts), to a connection that said summary.watch (main's tray and quit, Tynn #953).
    summary: 'local-summary',
    // Who is at this machine (core/remote-watch.ts), to a connection that said remote.watch: main's own client, for its
    // desktop notifications (Tynn #997, 2g-4a).
    remote: 'local-remote',
    // genie-host's settings (main/settings-watch.ts), to a connection that said settings.watch: main's own client, for the
    // settings it reads (Tynn #998, 2g-4b1).
    settings: 'local-settings',
    // That genie-host's registry was written (main/registry-protocol.ts), to a connection that said registry.watch: main's
    // own client, whose window registry reads it again (Tynn #1007, 2g-4e).
    registry: 'local-registry',
    // genie-host's front door (core/front-door-watch.ts), to a connection that said frontdoor.watch: main's own client, for
    // its browser sessions, site panels, cookie bridge and GApp windows (Tynn #1046, 2g-4d-D1).
    frontdoor: 'local-frontdoor',
    // That genie-host's activity log changed (Tynn #1139): every window of this machine reads it again.
    activityLog: 'local-activity-log',
    // That something of the councils changed (Tynn #867): every window of this machine reads them again.
    councils: 'local-councils',
    // That something was pinned, changed or taken off (Tynn #1611): every window of this machine reads the pins again.
    pins: 'local-pins',
    // That a model server changed, or what is seen of it (Tynn #1610): every window reads them again.
    modelServers: 'local-model-servers',
    // That a review of a workspace started, went on or ended (Tynn #520): the window that shows it reads it again.
    compliance: 'local-compliance',
    // That something of a workspace's deployments changed (Tynn #883): the window that shows them reads them again.
    deploy: 'local-deploy',
    // That the contacts of this machine changed (Tynn #1555): its own window reads them again.
    contacts: 'local-contacts' } as const;

/** That genie-host's activity log changed (Tynn #1139), to another machine's window: it reads it again. A signal, no rows. */
export const ACTIVITY_LOG_EVENT = 'activity-log';

/** That something of the councils changed (Tynn #867), to another machine's window or a phone: it reads them again. A signal, no rows. */
export const COUNCILS_EVENT = 'councils';
/** That the pins changed (Tynn #1611), to another machine's window: it reads them again. A signal, no rows. */
export const PINS_EVENT = 'pins';
/** The same of the model servers (Tynn #1610). */
export const MODEL_SERVERS_EVENT = 'model-servers';

/** That the accounts of this host changed (Tynn #1285), to another machine's window that may read them now: it reads them again. A counter, and nothing of any account. */
export const ACCOUNTS_EVENT = 'accounts';

/** That a review of `workspaceId` started, went on or ended (Tynn #520), to another machine's window or a phone. A signal: what is so now is read. */
export const COMPLIANCE_EVENT = 'compliance';
export interface ComplianceEvent { readonly workspaceId: string }

/** A signal of what the Tynn tab shows (Tynn #1832), to the window of another computer that follows that kind and workspace; this machine's windows hear LOCAL_EVENTS.tynn. */
export const TYNN_EVENT = 'tynn';
/** That something of `workspaceId`'s deployments changed (Tynn #883), to another machine's window or a phone. A signal: what is so now is read. */
export const DEPLOY_EVENT = 'deploy';
export interface DeployEvent { readonly workspaceId: string }

/** What another window on an agent is typing (Tynn #730), to a remote connection; this machine's windows hear LOCAL_EVENTS.typing. */
export const TYPING_EVENT = 'agent-typing';

export type RemoteCapability = 'read' | 'write' | 'upgrade' | 'host-only' | 'local';

const CAPABILITIES: Readonly<Record<RemoteMethod, RemoteCapability>> = {
    snapshot: 'read',
    agentDetail: 'read',
    'terminals.list': 'read',
    'terminals.attach': 'read',
    'features.snapshot': 'read',
    'features.soundData': 'local',
    'features.picked': 'local',
    'updates.state': 'read',
    openAgent: 'write',
    stopAgent: 'write',
    // `Stop this turn`: the current turn ends, the agent keeps running. A write like stopAgent, agent-scoped like it.
    cancelTurn: 'write',
    // `Stop this call` (Tynn #855): one running call's processes end; a write like cancelTurn, agent-scoped like it.
    stopToolCall: 'write',
    // `Resume now` while a provider's login is held for its rate limit (Tynn #794): a write, agent-scoped.
    resumeLimit: 'write',
    prompt: 'write',
    resolvePrompt: 'write',
    addAgent: 'write',
    answerApproval: 'write',
    'agents.restart': 'write',
    // Claude Code's damaged .claude.json put right, after a yes (Tynn #1226): a write, agent-scoped, with full control of the host (remote-host.ts FULL_CONTROL_ONLY).
    'agents.repairClaudeConfig': 'write',
    // An entry of the workspace's .codex/config.toml (Tynn #1246), off after a yes and put back: the same.
    'agents.switchOffCodexEntry': 'write',
    'agents.putBackCodexEntry': 'write',
    'agents.previewDelete': 'read',
    'agents.delete': 'write',
    'agents.switchDriver': 'write',
    'agents.setBudget': 'write',
    // An agent's app wake cap (Tynn #1053): a write, agent-scoped, and the host owner's (remote-host.ts OWNER_ONLY).
    'agents.setAppWakeCap': 'write',
    'agents.setMode': 'write',
    'agents.setAccessScope': 'write',
    'agents.setAccessAgents': 'write',
    // Autonomy (Tynn #801): what an agent may do without asking — a write, agent-scoped like the other settings.
    'agents.setAutoApprove': 'write',
    'agents.setManageTabs': 'write',
    'agents.setDrivePages': 'write',
    // One MCP server switched on or off for one agent (Tynn #628): a write, agent-scoped; it applies at its next session start.
    'agents.setMcpServer': 'write',
    // An app's MCP server given to one agent or taken away (Tynn #1033), and what the apps of its workspace serve now.
    'agents.setAppMcp': 'write',
    'agents.appMcp': 'read',
    'agents.setSkill': 'write',
    // The Dashboard's lanes (beta.33 item 10): every agent's activity feed in one workspace — a read, workspace-scoped.
    activity: 'read',
    accountRetry: 'local',
    headroom: 'local',
    'agents.setIssueWatch': 'write',
    'agents.setPermissions': 'write',
    'agents.setModel': 'write',
    'agents.renewTynnKey': 'write',
    'agents.settleTynnSync': 'write',
    // The provider's own model list for an agent's picker (the owner, 2026-10-21): a read, agent-scoped.
    'agents.models': 'read',
    'agents.diagnose': 'read',
    'agents.toolOutput': 'read',
    // One image a thread kept, for a sent message's pill (Tynn #642): a read, agent-scoped.
    'agents.attachment': 'read',
    'agents.gone': 'read',
    'agents.olderMessages': 'read',
    'agents.typing': 'write',
    // Tynn #835: the folder is picked IN THE WINDOW (a FileBrowser over the host's own disk); the preview reads a path.
    'workspaces.previewAdd': 'read',
    // One folder of the host, for every file and folder picker (main/host-fs.ts); a guest only inside its workspace(s).
    'host.listDir': 'read',
    // The folder picker's New folder (2026-10-22): a folder made on the host's disk — a write, and owner-only on a host.
    'host.mkdir': 'write',
    // The host's home folder, where a picker opens when nothing better is known (Tynn #527): a read; a guest is answered
    // the folder it was given (main/remote-host.ts).
    'host.home': 'read',
    'workspaces.confirmAdd': 'write',
    'workspaces.create': 'write',
    'workspaces.previewAddFromGit': 'read',
    'workspaces.confirmAddFromGit': 'write',
    // The Open existing / Import from Git wizard (Add workspace parity item 7): reading a folder is a read; the staging
    // clone, the build, the registration and dropping a staging clone all write on the host.
    'workspaces.readSource': 'read',
    'workspaces.stageFromGit': 'write',
    'workspaces.registerExisting': 'write',
    'workspaces.buildEnvelope': 'write',
    'workspaces.discardStaged': 'write',
    // Import from Git's browser (Add workspace parity item 8): the repositories the HOST's GitHub sign-in reaches.
    'workspaces.githubRepos': 'read',
    // The signed-in person's projects lead to the host's folder picker: the whole From Tynn is done on the host.
    'workspaces.tynnProjects': 'read',
    // The optional link's "New project" (Add workspace parity item 5): who may own it is a read; creating it writes on Tynn.
    'workspaces.tynnOwnerOptions': 'read',
    'workspaces.createTynnProject': 'write',
    // "It came with agents" (Add workspace parity item 6): the unregistered `.agents/*` is a read; adopting one registers it.
    'workspaces.importedAgents': 'read',
    'workspaces.adoptAgent': 'write',
    'workspaces.restoreAgent': 'write',
    'workspaces.settleLeaving': 'write',
    'workspaces.previewAddFromTynn': 'read',
    'workspaces.confirmAddFromTynn': 'write',
    'workspaces.hibernate': 'write',
    'workspaces.wake': 'write',
    'workspaces.remove': 'write',
    'workspaces.listRepos': 'read',
    // The Tynn tab (genie#1295): reading the workspace's Tynn board is a read; a step, drag or delete writes on Tynn.
    'workspaces.tynnBoard': 'read',
    'workspaces.tynnBoardAction': 'write',
    'workspaces.tynnPage': 'read',
    // The Tynn tab's Issues (genie#1295 I1): reading the queue is a read; filing, editing, converting or closing writes.
    'workspaces.tynnIssues': 'read',
    'workspaces.tynnIssueAction': 'write',
    // The Home's Details save (genie#1295 H1) writes on Tynn.
    'workspaces.tynnPageAction': 'write',
    'workspaces.tynnBoardChanges': 'read',
    'workspaces.tynnIssueChanges': 'read',
    'workspaces.addRepo': 'write',
    'workspaces.removeRepo': 'write',
    'workspaces.removeRepoLock': 'write',
    // The folder picker is the host's; a remote window is told to do it there.
    'workspaces.locateRepo': 'write',
    // Where a workspace's folder IS (host split P7): a write to the host's registry, its owner's only (remote-host.ts OWNER_ONLY).
    'workspaces.relocate': 'write',
    // Move workspace (Tynn #1133): its preview reads the host's disk, the move writes it; the owner's only (remote-host.ts OWNER_ONLY).
    'workspaces.movePreview': 'read',
    'workspaces.move': 'write',
    'workspaces.moveStatus': 'read',
    'workspaces.moveCancel': 'write',
    'workspaces.commitsSince': 'read',
    'workspaces.settings': 'read',
    'workspaces.setSetting': 'write',
    'workspaces.resetSetting': 'write',
    'workspaces.setGoverns': 'write',
    'workspaces.setDefaultAgent': 'write',
    // A workspace's colour (genie#1300): written to its project.json, like the Settings beside it.
    'workspaces.setColor': 'write',
    // Save to repo (Tynn #756): the preview (a fetch, then a diff) is a read; the save writes the workspace's repo files.
    'workspaces.savePreview': 'read',
    'workspaces.save': 'write',
    'workspaces.cloneOffers': 'read',
    'workspaces.applyOffer': 'write',
    // One MCP server on or off as a workspace's default for its agents (Tynn #628): a write, workspace-scoped.
    'workspaces.setMcpServer': 'write',
    'terminals.open': 'write',
    'terminals.scratch': 'write',
    'terminals.write': 'write',
    'terminals.resize': 'write',
    'terminals.close': 'write',
    'features.act': 'write',
    // Tynn #973: a write; the broker also takes it only from the connection it asked, for that prompt, once.
    'elevation.answer': 'write',
    // The whole upgrade is the OWNER acting on the host (Tynn #845): no baton, never a guest.
    'updates.check': 'upgrade',
    'updates.download': 'upgrade',
    'updates.install': 'upgrade',
    'updates.forceDrain': 'upgrade',
    'updates.notes': 'local',
    'updates.openLauncher': 'local',
    'appInbox.state': 'local',
    'appInbox.createKey': 'local',
    'appInbox.revokeKey': 'local',
    'appInbox.source': 'local',
    'deviceLink.hosts': 'local',
    'deviceLink.forget': 'local',
    'deviceLink.adopt': 'local',
    'tynnNetwork.workstations': 'local',
    'crashReport.draft': 'read',
    'crashReport.send': 'write',
    'providers.chooseProgram': 'write',
    'tynnNetwork.classifyLink': 'local',
    // Tynn #587: the host being shared makes its own links. Its owner only (OWNER_ONLY, remote-host.ts); making or revoking takes the baton.
    'tynnNetwork.shares.list': 'read',
    'tynnNetwork.shares.mint': 'write',
    'tynnNetwork.shares.revoke': 'write',
    // Abandoning a drain changes nothing on the host but the wait, so a writer may; an upgrade needs ownership, a cancel does not.
    'inbox.sendFile': 'write',
    // The phone's files (genie#1346): reading a workspace's files is a read; an upload writes into it.
    'files.children': 'read',
    'files.open': 'read',
    'files.readMedia': 'read',
    'files.upload': 'write',
    'files.openExternal': 'write',
    'files.reveal': 'write',
    'questions.files': 'read',
    'questions.file': 'read',
    'questions.visuals': 'read',
    'questions.visualPart': 'read',
    'deviceLink.open': 'local',
    'deviceLink.openRelay': 'local',
    'deviceLink.send': 'local',
    'deviceLink.close': 'local',
    'deviceLink.leave': 'local',
    'deviceLink.openBrowser': 'local',
    'deviceLink.browserSites': 'local',
    'deviceLink.agentMail': 'local',
    'keychain.adoptLegacy': 'local',
    'approvals.gate': 'local',
    'window.view': 'local',
    'registry.write': 'local',
    'projectJson.write': 'local',
    'tynn.recheck': 'local',
    ...Object.fromEntries(LOCAL_FILES_METHODS.map(method => [method, 'local'])) as Record<LocalFilesMethod, 'local'>,
    ...Object.fromEntries(LOCAL_DRAFT_METHODS.map(method => [method, 'local'])) as Record<LocalDraftMethod, 'local'>,
    ...Object.fromEntries(LOCAL_ARTBOARD_METHODS.map(method => [method, 'local'])) as Record<LocalArtboardMethod, 'local'>,
    ...Object.fromEntries(LOCAL_TERMINAL_METHODS.map(method => [method, 'local'])) as Record<LocalTerminalMethod, 'local'>,
    ...Object.fromEntries(MARKETPLACE_METHODS.map(method => [method, 'local'])) as Record<MarketplaceMethod, 'local'>,
    ...Object.fromEntries(GAPP_METHODS.map(method => [method, 'local'])) as Record<GAppMethod, 'local'>,
    // Tynn #529 part A: from another machine, the TUI starts here and its window opens THERE — a write, on the baton.
    takeOver: 'write',
    // SIGN-INS (Tynn #896, the coordinator's ruling 2026-11-19): the host starts the provider's own login; the client that
    // asked opens its window, as for Take Over. Writes, for the host's owner only (remote-host.ts #signInRefusal).
    providerLogin: 'write',
    'logins.design': 'write',
    'accounts.switch': 'write',
    'logins.provider': 'write',
    'features.setBrowserBounds': 'host-only',
    // The host's account book (Tynn #895): reading it is a read; renaming, forgetting and Not now change it. Every client
    // gets them; a share-link guest is refused (remote-host.ts OWNER_ONLY).
    'accounts.list': 'read',
    'accounts.act': 'write',
    'accounts.dismissOffer': 'write',
    // An API key for an account (Tynn #1452), in a call of its own: for the host's owner alone (remote-host.ts HOST_OWNER_ONLY).
    'accounts.keepKey': 'write',
    // The activity history (Tynn #1139): reading it and marking what this person saw are reads; the probe is local.
    'councils.overview': 'read',
    'councils.proposal': 'read',
    'councils.act': 'write',
    'pins.list': 'read',
    'pins.act': 'write',
    // What agents on such a server read and write goes to its address (Tynn #1610): for the host's owner alone (remote-host.ts HOST_OWNER_ONLY).
    'modelServers.list': 'read',
    'modelServers.save': 'write',
    'modelServers.try': 'write',
    'modelServers.act': 'write',
    'activityLog.list': 'read',
    'activityLog.see': 'read',
    'activityLog.clear': 'read',
    'activityLog.probe': 'local',
    // Compliance (Tynn #510): reading what concerns a workspace is a read, answering its questions a write; workspace-scoped.
    'compliance.scope': 'read',
    'compliance.record': 'read',
    'compliance.answer': 'write',
    // Its reviews (Tynn #520): what ran and what it found is a read, starting and stopping one a write.
    'compliance.reviews': 'read',
    'compliance.report': 'read',
    'compliance.guides': 'read',
    'compliance.run': 'write',
    'compliance.stop': 'write',
    // Deployment (Tynn #883): how it is, is a read; asking a provider with the person's sign-in, and all that is done, a write with full control.
    'deploy.page': 'read',
    'deploy.place': 'read',
    'deploy.costs': 'read',
    'deploy.logs': 'read',
    'deploy.record': 'read',
    'deploy.ask': 'write',
    'deploy.act': 'write',
    ...Object.fromEntries(CONTACTS_METHODS.map(method => [method, 'local'])) as Record<ContactsMethod, 'local'>,
    'access.read': 'local',
    'access.newLink': 'local',
    'access.endLink': 'local',
    'access.takeAway': 'local',
    'access.lockMachine': 'local',
    'access.remove': 'local',
    'access.addAgain': 'local',
    'access.cancelAddAgain': 'local',
};

/**
 * THE SIGN-INS, NAMED ONCE (Tynn #896): an agent's provider login, a switch of account and a login by provider (the
 * tray's Log in, 2b-2b); and the design sign-in, which only an older Genie asks for (Tynn #1381).
 * Each starts the PROVIDER'S OWN login on the host; Genie never reads, writes or relays a credential. They are the host
 * owner's, and RemoteHost checks them in one place (#signInRefusal), where step 3 adds a step-up check (2FA from a
 * paired device) without re-plumbing.
 */
export const SIGN_IN_METHODS = ['providerLogin', 'logins.design', 'accounts.switch', 'logins.provider'] as const satisfies readonly RemoteMethod[];

export function capabilityOf(method: RemoteMethod): RemoteCapability {
    return CAPABILITIES[method];
}

/** Methods whose FIRST argument is an agent id — what a guest's workspace scope is checked against. */
export const AGENT_SCOPED_METHODS: readonly RemoteMethod[] = ['agentDetail', 'openAgent', 'stopAgent', 'cancelTurn', 'stopToolCall', 'resumeLimit', 'providerLogin', 'prompt', 'resolvePrompt', 'answerApproval', 'takeOver', 'agents.toolOutput', 'agents.attachment', 'agents.gone', 'agents.olderMessages', 'agents.typing', 'agents.restart', 'agents.repairClaudeConfig', 'agents.switchOffCodexEntry', 'agents.putBackCodexEntry', 'agents.previewDelete', 'agents.delete', 'agents.switchDriver', 'agents.setBudget', 'agents.setAppWakeCap', 'agents.setMode', 'agents.setAccessScope', 'agents.setAccessAgents', 'agents.setAutoApprove', 'agents.setManageTabs', 'agents.setDrivePages', 'agents.setMcpServer', 'agents.setAppMcp', 'agents.appMcp', 'agents.setSkill', 'agents.setIssueWatch', 'agents.setPermissions', 'agents.setModel', 'agents.models', 'agents.renewTynnKey', 'agents.settleTynnSync', 'agents.diagnose'];
/** Methods whose FIRST argument is a workspace id. */
export const WORKSPACE_SCOPED_METHODS: readonly RemoteMethod[] = [...COMPLIANCE_METHODS, 'deploy.page', 'deploy.place', 'workspaces.savePreview', 'workspaces.save', 'workspaces.cloneOffers', 'workspaces.applyOffer', 'workspaces.setMcpServer', 'addAgent', 'activity', 'terminals.open', 'terminals.scratch', 'terminals.attach', 'terminals.list', 'workspaces.hibernate', 'workspaces.wake', 'workspaces.remove', 'workspaces.listRepos', 'workspaces.addRepo', 'workspaces.removeRepo', 'workspaces.removeRepoLock', 'workspaces.settings', 'workspaces.setSetting', 'workspaces.resetSetting', 'workspaces.setGoverns', 'workspaces.setDefaultAgent', 'workspaces.setColor', 'workspaces.commitsSince', 'workspaces.locateRepo', 'workspaces.relocate', 'workspaces.movePreview', 'workspaces.move', 'workspaces.moveStatus', 'workspaces.moveCancel', 'workspaces.tynnBoard', 'workspaces.tynnBoardAction', 'workspaces.tynnIssues', 'workspaces.tynnIssueAction', 'workspaces.tynnPage', 'workspaces.tynnPageAction', 'workspaces.tynnBoardChanges', 'workspaces.tynnIssueChanges', 'files.children', 'files.open', 'files.readMedia', 'files.upload', 'files.openExternal', 'files.reveal'];

export type AuthRequest =
    | { kind: 'pin'; code: string; label?: string }
    | { kind: 'token'; token: string; label?: string }
    /** Only the local window door may supply the corresponding transport proof. Never a device credential. */
    | { kind: 'local'; label?: string }
    /** Already authenticated by the TRANSPORT (the Tynn relay checked a grant and its key, Tynn #838): refused on any
     *  connection that carries no {@link PreAuth}, so a tailnet socket cannot claim it. */
    | { kind: 'relay'; label?: string }
    /** Only between a desktop window and its own host, which writes the token in (main/device-link-service.ts). Never reaches another machine. */
    | { kind: 'saved'; label?: string };

/** Who the admitting transport proved a connection to be: a relay grant or this host's own window door. */
export interface PreAuth {
    /** Omitted by existing relay transports. Only the local window door issues `local`. */
    readonly kind?: 'relay' | 'local';
    readonly label: string;
    /**
     * MAIN'S OWN PROTOCOL CLIENT, never a page (Tynn #959, the security review of #2120). Set only by genie-host's tunnel for a
     * door main opened as its own (window-tunnel.ts `own`), or by that client itself in-process. A label is display words any
     * door can say; this is not one.
     */
    readonly own?: true;
    readonly isOwner: boolean;
    /** The one workspace a guest may reach; `null` = the whole host. */
    readonly workspaceId: string | null;
    /** Reads only: every change is refused. */
    readonly readonly: boolean;
    /**
     * WHICH OF THE OWNER'S WORKSTATIONS this is (P9): the grant's `src_ws`, Tynn's word from its device binding, set only on
     * the owner's own grant. What a host takes agent mail by (core/cross-station.ts `deliveryAdmission`), and what lets their
     * registered computers in without asking (core/pair-confirm.ts `waitsForAllow`). Absent otherwise.
     */
    readonly station?: string;
    /** A mail grant (Tynn #426): the connection carries agent mail from `station` and nothing else, whatever its hello says. Never with `isOwner`. */
    readonly mail?: true;
    /** Only with `mail`: the relationship with another person it was made for (Tynn #1556). Absent = the owner's own workstations. */
    readonly relationship?: string;
    /** WHICH PERSON a guest is (Tynn #1268): `guest-<hash>` of the account their grant names. Absent for the owner. */
    readonly guest?: string;
    /**
     * The key an own device that is no registered computer proved (the grant's `cnf.jkt`), by which a connection that was lost for a
     * moment is known again (Tynn #1117). Made for the connection, so it says nothing of the device later. Absent for everyone else.
     */
    readonly key?: string;
    /** A guest who was given access, not one who holds a share link (Tynn #1117): what the card that asks about them says. */
    readonly given?: true;
    /** Only with `kind: 'local'`: which window the door admitted. Absent = not known to be this machine's own (Tynn #578). */
    readonly window?: 'main' | 'remote';
}

/**
 * WHO A HOST CALL CAME FROM (host split P4, Tynn #578). Built by RemoteHost from what it admitted, never from anything
 * the caller says, and the only thing an origin-dependent rule may read.
 */
export interface CallContext {
    readonly connectionId: string;
    /** `local-window` is this machine's own window; a window driving another machine is `remote-window`, though it holds the door. */
    readonly origin: 'local-window' | 'remote-window' | 'device' | 'relay';
    readonly profile: 'mobile' | 'desktop';
    readonly isOwner: boolean;
    /** The one workspace this caller may reach; `null` = the whole host. */
    readonly workspaceId: string | null;
    readonly readonly: boolean;
    readonly label: string;
    /** This machine's own Genie client itself (PreAuth `own`), never a page in its window; absent for everyone else. */
    readonly own?: true;
    /** The person at the host has set them to watch only (Tynn #732); absent = they have what the link gives. */
    readonly viewOnly?: true;
}

/** A call nobody vouched for: no owner, reads only, and a workspace id no workspace has (`null` would be the whole host). */
export const RESTRICTED_CALL_CONTEXT: CallContext = Object.freeze({ connectionId: '', origin: 'relay', profile: 'mobile', isOwner: false, workspaceId: '', readonly: true, label: 'an unidentified caller' });

/** What the owner of this computer decided, done by genie-host itself (an agent they approved on a card): as by their own hand. */
export const OWNERS_ACT: CallContext = Object.freeze({ connectionId: '', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'the owner of this computer' });
/** What an agent asked for, whoever said yes to it: never the owner's own hand (Tynn #1832). */
export const agentsAct = (workspaceId: string): CallContext => ({ ...RESTRICTED_CALL_CONTEXT, workspaceId, label: 'an agent' });

/**
 * A context that crossed from genie-host to a window. Only a remote caller is ever forwarded, so one claiming this
 * machine's window, or that is not exactly a context, is treated as nobody's.
 */
export function forwardedCallContext(value: unknown): CallContext {
    if (value === null || typeof value !== 'object') return RESTRICTED_CALL_CONTEXT;
    const v = value as Record<string, unknown>;
    const keys = ['connectionId', 'origin', 'profile', 'isOwner', 'workspaceId', 'readonly', 'label'];
    const viewOnly = 'viewOnly' in v;
    if (Object.keys(v).length !== keys.length + (viewOnly ? 1 : 0) || !keys.every((k) => k in v)) return RESTRICTED_CALL_CONTEXT;
    if (viewOnly && v.viewOnly !== true) return RESTRICTED_CALL_CONTEXT;
    if (v.origin !== 'remote-window' && v.origin !== 'device' && v.origin !== 'relay') return RESTRICTED_CALL_CONTEXT;
    if (v.profile !== 'mobile' && v.profile !== 'desktop') return RESTRICTED_CALL_CONTEXT;
    if (typeof v.connectionId !== 'string' || typeof v.label !== 'string' || typeof v.isOwner !== 'boolean' || typeof v.readonly !== 'boolean') return RESTRICTED_CALL_CONTEXT;
    if (v.workspaceId !== null && typeof v.workspaceId !== 'string') return RESTRICTED_CALL_CONTEXT;
    return { connectionId: v.connectionId, origin: v.origin, profile: v.profile, isOwner: v.isOwner, workspaceId: v.workspaceId as string | null, readonly: v.readonly, label: v.label, ...(viewOnly ? { viewOnly: true as const } : {}) };
}

/**
 * What kind of screen says hello (genie#1346). `mobile` is a phone: it receives the snapshot and the agents it watches,
 * never terminal bytes, and is refused terminals. Absent = another Genie's window, which hears everything, as before.
 */
export type ClientProfile = 'mobile';

export type WireMessage =
    /**
     * `companion` (Tynn #529 part A): the ticket a driving window's Take over was answered with — this connection is that
     * window's Take Over window, for that one terminal. Beside `auth`, never in it: a saved hello's auth is rewritten.
     */
    /** `track`, `build`, `schema`, `minSchema`, `capabilities` (Tynn #894): the client's offer; absent from an older client. */
    | { kind: 'hello'; auth: AuthRequest; label?: string; profile?: ClientProfile; companion?: string; track?: string; build?: string | null; schema?: string; minSchema?: string; capabilities?: readonly string[] }
    /** `readonly` (Tynn #688): the host's word that this connection may only read; absent from an older host. */
    /** `viewOnly` (Tynn #732): the person at the host has set this person to watch only; absent = full control. */
    /**
     * `track`, `schema`, `minSchema`, `capabilities` (Tynn #894): the host's offer beside its `protocol` and `build`; absent
     * from an older host. `compatible: false` (with `code` and `reason`): outside the support window, this connection is
     * UPDATE-ONLY: `host.version` and `host.update` answer, every other call is refused with `code: 'version'`.
     */
    | { kind: 'welcome'; connectionId: string; host: string; isOwner: boolean; workspaceId: string | null; readonly?: boolean; viewOnly?: true; mail?: true; token?: string; protocol?: number; build?: string; track?: string; schema?: string; minSchema?: string; capabilities?: readonly string[]; compatible?: false; code?: RefusalCode; reason?: string }
    /** `code: 'version'` (Tynn #894): refused for the protocol floor, either side's. */
    /** `locked` (Tynn #1351): the machine lets no paired device in until it is unlocked at `unlockAt`; the pairing stays. */
    | { kind: 'refused'; reason: string; code?: RefusalCode; unlockAt?: string }
    /**
     * The PIN was right; the host's own screen is asking "Pair this device?" until `expiresAt` (q_8c07b142). `guest`: a
     * guest, or an own device that is not a registered computer, waits to be let in instead (Tynn #731, #1117). `nobodyThere`:
     * a cloud workstation, and nobody who could answer is connected to it now.
     */
    | { kind: 'pairing'; host: string; expiresAt: number; guest?: true; nobodyThere?: true }
    | { kind: 'call'; id: number; method: RemoteMethod | ControlMethod; args: unknown[] }
    | { kind: 'result'; id: number; ok: true; value: unknown }
    /**
     * `code` (Tynn #894): `unsupported`, the other side does not know the method (the call settles, nothing hangs);
     * `version`, the connection is outside the support window and may only read the version and ask for the update.
     * `no-address`, `scope` (P9, core/cross-station.ts `DefiniteRefusal`): another workstation's mail was refused for good,
     * for nobody at that address or for the recipient's scope. `later` (`NotNow`): that one message is not taken now, others may
     * be. A refusal with no code is not definite, nor is one with a code its reader does not know: it is left out.
     */
    | { kind: 'result'; id: number; ok: false; reason: string; code?: ResultCode }
    | { kind: 'event'; channel: string; payload: unknown };

export type RefusalCode = 'version' | 'locked';
export type ResultCode = 'unsupported' | 'version' | 'no-address' | 'scope' | 'later';
const RESULT_CODES: readonly ResultCode[] = ['unsupported', 'version', 'no-address', 'scope', 'later'];

/** Why a frame was not parsed. A CALL to a method this side does not know keeps its `id`, so the answer can carry it. */
export type FrameRefusal = { ok: false; reason: string; id?: number; method?: string; code?: 'unsupported' };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMethod = (m: unknown): m is RemoteMethod | ControlMethod =>
    typeof m === 'string' && ((REMOTE_METHODS as readonly string[]).includes(m) || (CONTROL_METHODS as readonly string[]).includes(m));

export function parseMessage(text: string): { ok: true; message: WireMessage } | FrameRefusal {
    return parseFrame(text, isMethod);
}

/** One frame of the envelope over a method table `M`. `WireMessage` is `Frame` over the remote bridge's table. */
export type Frame<M extends string> =
    | Exclude<WireMessage, { kind: 'call' }>
    | { kind: 'call'; id: number; method: M; args: unknown[] };

/**
 * THE FRAME PARSER, for any method table (the host split, 2026-10-31): the remote bridge's table above, and the local
 * host's `engine.*` table (core/engine-protocol.ts). One envelope — hello, welcome, call, result, event — so the window's
 * link to its own host and a remote window's link to another Genie are the same protocol, validated the same way.
 */
export function parseFrame<M extends string>(text: string, isMethodOf: (m: unknown) => m is M): { ok: true; message: Frame<M> } | FrameRefusal {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return { ok: false, reason: 'not JSON' };
    }
    if (!isRecord(raw)) return { ok: false, reason: 'not a message object' };
    const kind = raw.kind;
    switch (kind) {
        case 'hello': {
            const auth = raw.auth;
            if (!isRecord(auth)) return { ok: false, reason: 'hello needs an auth object' };
            const okAuth =
                (auth.kind === 'pin' && typeof auth.code === 'string') ||
                (auth.kind === 'token' && typeof auth.token === 'string') ||
                auth.kind === 'relay' || auth.kind === 'local';
            if (!okAuth) return { ok: false, reason: 'hello auth must be a pin {code}, a token {token}, relay or local' };
            if (raw.label !== undefined && typeof raw.label !== 'string') return { ok: false, reason: 'hello label must be a string' };
            if (raw.profile !== undefined && raw.profile !== 'mobile') return { ok: false, reason: 'hello profile must be "mobile" when given' };
            if (raw.companion !== undefined && typeof raw.companion !== 'string') return { ok: false, reason: 'hello companion must be a string when given' };
            return { ok: true, message: raw as unknown as Frame<M> };
        }
        case 'call': {
            if (typeof raw.id !== 'number' || typeof raw.method !== 'string' || !Array.isArray(raw.args)) {
                return { ok: false, reason: 'a call needs a numeric id, a method and an args array' };
            }
            // Kept with its id (Tynn #894): the receiver answers this call, so the caller's promise settles.
            if (!isMethodOf(raw.method)) return { ok: false, reason: `"${raw.method}" is not a bridge method`, id: raw.id, method: raw.method, code: 'unsupported' };
            return { ok: true, message: { kind: 'call', id: raw.id, method: raw.method, args: raw.args } };
        }
        case 'result': {
            if (typeof raw.id !== 'number' || typeof raw.ok !== 'boolean') return { ok: false, reason: 'a result needs a numeric id and ok' };
            if (raw.ok) return { ok: true, message: { kind: 'result', id: raw.id, ok: true, value: raw.value } };
            return { ok: true, message: { kind: 'result', id: raw.id, ok: false, reason: typeof raw.reason === 'string' ? raw.reason : 'refused', ...((RESULT_CODES as readonly unknown[]).includes(raw.code) ? { code: raw.code as ResultCode } : {}) } };
        }
        case 'event':
            if (typeof raw.channel !== 'string') return { ok: false, reason: 'an event needs a channel' };
            return { ok: true, message: { kind: 'event', channel: raw.channel, payload: raw.payload } };
        case 'welcome':
            if (typeof raw.connectionId !== 'string' || typeof raw.host !== 'string' || typeof raw.isOwner !== 'boolean') return { ok: false, reason: 'a welcome needs connectionId, host and isOwner' };
            return { ok: true, message: raw as unknown as Frame<M> };
        case 'refused':
            return { ok: true, message: { kind: 'refused', reason: typeof raw.reason === 'string' ? raw.reason : 'refused', ...(raw.code === 'version' ? { code: 'version' as const } : raw.code === 'locked' ? { code: 'locked' as const, ...(webPage(raw.unlockAt) === null ? {} : { unlockAt: webPage(raw.unlockAt)! }) } : {}) } };
        case 'pairing':
            if (typeof raw.host !== 'string' || typeof raw.expiresAt !== 'number') return { ok: false, reason: 'a pairing frame needs host and expiresAt' };
            return { ok: true, message: { kind: 'pairing', host: raw.host, expiresAt: raw.expiresAt, ...(raw.guest === true ? { guest: true as const } : {}), ...(raw.nobodyThere === true ? { nobodyThere: true as const } : {}) } };
        default:
            return { ok: false, reason: `unknown message kind "${String(kind)}"` };
    }
}

/** Loud, and names the host (§6.8). */
export function remoteBadge(host: string): string {
    return `● REMOTE — ${host}`;
}

/** What the workstation's signal strip reads to a guest of one workspace: nothing of the workstation's (Tynn #688). */
const QUIET_SIGNALS = Object.freeze({ flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false });

/** A guest answers their agents' questions only (main/remote-host.ts): a terminal that waits is shown, and its Done is not offered (Tynn #1821). */
function forGuest<D extends object>(item: D): D {
    const { terminal, answer } = item as { terminal?: unknown; answer?: { kind?: unknown; options?: readonly { id: string }[] } };
    return terminal === undefined || answer?.kind !== 'inline' ? item : { ...item, answer: { ...answer, options: answer.options?.filter((o) => o.id === SHOW_TERMINAL_OPTION) } };
}

/**
 * What a guest with a share link to one workspace sees of the estate. ALLOW-LIST (Tynn #688): its workspace's agents,
 * workspace, hibernated row and Deck items, a quiet signal strip and the workstation's name — never the Genie OS agent,
 * the workstation's own counts (every workspace's flows and mail, its GitHub), or the host's safe-mode and crash notices.
 * A field added to the snapshot later is not sent to a guest until it is placed here.
 */
export function filterSnapshotForWorkspace<T extends { agents?: readonly { workspaceId: string }[]; workspaces?: readonly { id: string }[] | null; hibernatedWorkspaces?: readonly { id: string }[]; deckItems?: readonly { workspaceId: string | null }[] | null }>(snapshot: T, workspaceId: string): T {
    const s = snapshot as T & { signals?: unknown; workstation?: unknown };
    return {
        ...(s.agents ? { agents: s.agents.filter((a) => a.workspaceId === workspaceId) } : {}),
        ...(s.workspaces !== undefined ? { workspaces: s.workspaces === null ? null : s.workspaces.filter((w) => w.id === workspaceId) } : {}),
        ...(s.hibernatedWorkspaces ? {
            // Not where it stands among them all: that counts the others.
            hibernatedWorkspaces: s.hibernatedWorkspaces.filter((w) => w.id === workspaceId).map((w) => Object.fromEntries(Object.entries(w).filter(([key]) => key !== 'place'))),
        } : {}),
        ...(s.deckItems !== undefined ? { deckItems: s.deckItems === null ? null : s.deckItems.filter((d) => d.workspaceId === workspaceId).map(forGuest) } : {}),
        ...(s.signals !== undefined ? { signals: { ...QUIET_SIGNALS } } : {}),
        ...(s.workstation !== undefined ? { workstation: s.workstation } : {}),
    } as unknown as T;
}

/** One end of a connection: text frames out, text frames in, a close that fires once on the peer. */
export interface ClientTransport {
    send(text: string): void;
    onMessage(listener: (text: string) => void): () => void;
    onClose(listener: () => void): () => void;
    close(): void;
}

export interface ServerConnection extends ClientTransport {
    /** `ended`: its way in was taken back or refused, where nothing said means it was lost, or its own side left (Tynn #1117). */
    onClose(listener: (ended?: true) => void): () => void;
    readonly remoteAddress: string;
    /** Set by the admitting transport. A local proof accepts only `local`; a relay proof accepts only `relay`. */
    readonly preAuth?: PreAuth;
    /**
     * ASK AGAIN whether what admitted this connection still holds (Tynn #1268): null = it does, else why not, and the
     * connection has ended, or could not be confirmed now and goes on for a moment (Tynn #1587). Absent = this transport cannot ask, so what needs it is refused.
     */
    readonly recheck?: () => Promise<string | null>;
    /** The most one frame's text may be, when this transport takes less than REMOTE_FRAME_MAX_BYTES (the Tynn relay, sealed). */
    readonly maxFrameBytes?: number;
}

/** Where connections come from — fancy-ws on a real socket, or the in-memory pair in tests. */
export interface ServerTransport {
    onConnection(listener: (connection: ServerConnection) => void): () => void;
    /** Where this transport listens, for the device to type; absent or `null` while nothing listens. */
    address?(): string | null;
    /** Why nothing listens, in words a person can act on; `null` while something does. */
    unavailable?(): string | null;
}

/**
 * ONE TRANSPORT FROM SEVERAL (Tynn #838): RemoteHost hears the tailnet listener (the primary — its address and its
 * reason for not listening are what Settings shows) and any transport added while it lives, such as the Tynn relay.
 */
export function transportHub(primary: ServerTransport): ServerTransport & { add(transport: ServerTransport): () => void } {
    const listeners = new Set<(connection: ServerConnection) => void>();
    const fan = (connection: ServerConnection) => { for (const l of listeners) l(connection); };
    primary.onConnection(fan);
    return {
        onConnection: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        // Only what the primary has: RemoteHost words a missing reason itself.
        ...(primary.address ? { address: () => primary.address!() } : {}),
        ...(primary.unavailable ? { unavailable: () => primary.unavailable!() } : {}),
        add: (transport) => transport.onConnection(fan),
    };
}

/** Two ends wired to each other in memory. Frames are delivered on the microtask queue, in order. */
export function inMemoryPair(): { client: ClientTransport; server: ServerConnection } {
    const make = () => {
        const messages = new Set<(text: string) => void>();
        const closes = new Set<() => void>();
        return { messages, closes, closed: false };
    };
    const a = make();
    const b = make();
    const end = (mine: typeof a, peer: typeof b): ClientTransport => ({
        send: (text) => {
            if (mine.closed) return;
            queueMicrotask(() => { for (const l of peer.messages) l(text); });
        },
        onMessage: (l) => { mine.messages.add(l); return () => { mine.messages.delete(l); }; },
        onClose: (l) => { mine.closes.add(l); return () => { mine.closes.delete(l); }; },
        close: () => {
            if (mine.closed) return;
            mine.closed = true;
            peer.closed = true;
            queueMicrotask(() => { for (const l of peer.closes) l(); for (const l of mine.closes) l(); });
        },
    });
    return { client: end(a, b), server: { ...end(b, a), remoteAddress: 'memory' } };
}
