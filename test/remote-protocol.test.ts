import { describe, expect, it } from 'vitest';
import { LOCAL_TERMINAL_METHODS } from '../src/core/local-terminals.js';
import { AGENT_SCOPED_METHODS, capabilityOf, inMemoryPair, parseMessage, REMOTE_METHODS, remoteBadge, WORKSPACE_SCOPED_METHODS, type WireMessage } from '../src/core/remote-protocol.js';

/**
 * THE REMOTE WIRE (§6.8) — the pure half of driving another machine's Genie. One message shape both
 * ways (hello/welcome/refused, call/result, event), parsed defensively (a bad frame is a refusal, not
 * a crash), and ONE table saying what each bridge method is: a READ (never gated on the baton), a
 * WRITE (gated), an UPGRADE (gated on ownership), or HOST-ONLY (a window or a picker on the host —
 * refused remotely with where to do it instead). Derived from the table, never a second list.
 */

describe('messages', () => {
    it('parses the three shapes and refuses anything else with a reason — never a throw', () => {
        expect(parseMessage(JSON.stringify({ kind: 'hello', auth: { kind: 'token', token: 't' }, label: 'phone' }))).toEqual({ ok: true, message: { kind: 'hello', auth: { kind: 'token', token: 't' }, label: 'phone' } });
        expect(parseMessage(JSON.stringify({ kind: 'call', id: 7, method: 'snapshot', args: [] }))).toEqual({ ok: true, message: { kind: 'call', id: 7, method: 'snapshot', args: [] } });
        expect(parseMessage(JSON.stringify({ kind: 'event', channel: 'snapshot', payload: { agents: [] } }))).toMatchObject({ ok: true });
        expect(parseMessage('not json')).toEqual({ ok: false, reason: 'not JSON' });
        expect(parseMessage(JSON.stringify({ kind: 'dance' }))).toEqual({ ok: false, reason: 'unknown message kind "dance"' });
        expect(parseMessage(JSON.stringify({ kind: 'call', id: 'x', method: 'snapshot', args: [] }))).toEqual({ ok: false, reason: 'a call needs a numeric id, a method and an args array' });
        // Tynn #894: refused, and kept with its id so the receiver answers that call instead of leaving it to hang.
        expect(parseMessage(JSON.stringify({ kind: 'call', id: 1, method: 'eval', args: [] }))).toEqual({ ok: false, reason: '"eval" is not a bridge method', id: 1, method: 'eval', code: 'unsupported' });
    });
});

describe('the capability table', () => {
    it('every bridge method is classified exactly once; reads are never gated, upgrade is ownership, host-only names the host', () => {
        expect(capabilityOf('snapshot')).toBe('read');
        expect(capabilityOf('agentDetail')).toBe('read');
        expect(capabilityOf('terminals.list')).toBe('read');
        expect(capabilityOf('features.snapshot')).toBe('read');
        expect(capabilityOf('updates.state')).toBe('read');
        expect(capabilityOf('openAgent')).toBe('write');
        expect(capabilityOf('prompt')).toBe('write');
        expect(capabilityOf('features.act')).toBe('write');
        expect(capabilityOf('terminals.write')).toBe('write');
        // Tynn #845: the upgrade is the owner's, all of it — no baton.
        expect(capabilityOf('updates.check')).toBe('upgrade');
        expect(capabilityOf('updates.download')).toBe('upgrade');
        expect(capabilityOf('updates.install')).toBe('upgrade');
        // The old addWorkspace only refused; every client adds through workspaces.previewAdd / confirmAdd (Tynn #897, 2c-1).
        expect(REMOTE_METHODS as readonly string[]).not.toContain('addWorkspace');
        // Tynn #529 part A: Take over from another machine is a write — it needs the baton — and its window opens THERE.
        expect(capabilityOf('takeOver')).toBe('write');
        // Sign-ins (Tynn #896): the provider's own login, started on the host for the owner's client, which opens its window.
        expect(capabilityOf('providerLogin')).toBe('write');
        expect(capabilityOf('logins.design')).toBe('write');
        expect(capabilityOf('accounts.switch')).toBe('write');
        expect(capabilityOf('logins.provider')).toBe('write');
        expect(capabilityOf('features.setBrowserBounds')).toBe('host-only');
        // COUNTED: the table covers the whole bridge surface and nothing twice.
        expect(new Set(REMOTE_METHODS).size).toBe(REMOTE_METHODS.length);
        // 46 since `inbox.sendFile` (§6.8): a phone's upload rides the socket as bytes.
        // 47 since `terminals.attach` (§6.5): a second surface JOINS a running terminal instead of opening one.
        // 49 since the Tynn source (§6.1): preview on the host, confirm as a write.
        // 50 since `workspaces.removeRepoLock` (the board's "Remove stale lock" on a red repo chip): a write, workspace-scoped.
        // 51 since `workspaces.locateRepo` (the board's "Locate repo" on a Dashboard group fault): host-only — the picker is the host's.
        // 52 since `workspaces.commitsSince` (an observed agent's index): a read, workspace-scoped.
        // 51 since `updates.cancel` left with the upgrade drain (no agent is asked for a handoff any more).
        // 52 since `agents.setPermissions` (a Claude agent's tools, chosen on its Agent view): a write, agent-scoped.
        // 53 since `agents.setModel` (an agent's model, chosen on its Agent view): a write, agent-scoped.
        // 54 since `cancelTurn` (`Stop this turn` — the current turn ends, the agent keeps running): a write, agent-scoped.
        // 55 since `resumeLimit` (`Resume now` while a provider's login is held for its rate limit, Tynn #794): a write, agent-scoped.
        // 56 since `agents.setAutoApprove` (an agent's autonomy, Tynn #801): a write, agent-scoped.
        // 57 since `agents.setIssueWatch` (what an agent hears from IssueWatch, Tynn #806): a write, agent-scoped.
        // 58 since `providerLogin` (Log in to <provider>, 2026-10-18): host-only like takeOver — it opens a window on the host.
        // 59 since `workspaces.tynnProjects` (From Tynn picks from the signed-in person's projects, 2026-10-19): host-only
        // like the preview it leads to — the folder picker after it is the host's.
        // 60 since `workspaces.setDefaultAgent` (Genie 1's default agent, 2026-10-19): a write, workspace-scoped like setGoverns.
        // 61 since `host.listDir` (Tynn #835: every file and folder picker reads the HOST's disk): a read; a guest only inside its workspace(s).
        // 62 since `workspaces.create` (Genie 1's New workspace, 2026-10-21): a write — Genie makes the folder on the host.
        // 63 since `agents.setManageTabs` (May manage workspace tabs, beta.35 item 36): a write, agent-scoped.
        // 64 since `activity` (beta.33 item 10: the Dashboard's lanes read every agent's activity feed): a read, workspace-scoped.
        // 65 since `agents.setDrivePages` (May drive pages, browser rebuild step 7): a write, agent-scoped.
        // 66 since `agents.models` (the provider's own model list for an agent's picker, 2026-10-21): a read, agent-scoped.
        // 71 since the Open existing / Import from Git wizard (Add workspace parity item 7, 2026-10-21): `workspaces.readSource`
        // (a read) and `stageFromGit`, `registerExisting`, `buildEnvelope`, `discardStaged` (writes) — all owner-only on a host.
        // 73 since the optional Tynn link's "New project" (Add workspace parity item 5): `workspaces.tynnOwnerOptions` (a read)
        // and `workspaces.createTynnProject` (a write) — owner-only on a host.
        // 75 since "It came with agents" (Add workspace parity item 6): `workspaces.importedAgents` (a read) and
        // `workspaces.adoptAgent` (a write) — owner-only on a host.
        // 76 since `workspaces.githubRepos` (Import from Git's browser, Add workspace parity item 8): a read of what the
        // HOST's GitHub sign-in reaches — owner-only, like the import it feeds.
        // 77 since `host.mkdir` (the folder picker's New folder, 2026-10-22): a write on the host's disk — owner-only.
        // 78 since queued input's Send/Discard: a write scoped to that agent, including workspace guests.
        // 79 since `workspaces.setColor` (a workspace's colour from its Settings, genie#1300): a write, workspace-scoped.
        // 81 since the Tynn tab (genie#1295): `workspaces.tynnBoard` (a read) and `workspaces.tynnBoardAction` (a write) —
        // owner-only on a host (they act as the host's Tynn person), scoped to their workspace.
        // 85 since the phone's files (genie#1346): `files.children`, `files.open`, `files.readMedia` (reads) and `files.upload`
        // (a write) — workspace-scoped, through the panel's confined files host.
        expect(capabilityOf('workspaces.tynnPage')).toBe('read');
        expect(WORKSPACE_SCOPED_METHODS).toContain('workspaces.tynnPage');
        // 88 with P4's local-only notes, headroom and account retry; activity interests are connection controls.
        // 100 with family5's twelve owner operations; every one starts local.
        // 115 with local Files; 120 with drafts; 122 with the two explicitly local ArtBoard operations;
        // 123 with agents.toolOutput, a tool row's whole output when a person opens it (Tynn story #386).
        // 136 with family8B's six native-local aliases and seven owner-scoped stream controls.
        // 137 with the Tynn tab's other pages (genie#1295 W1): a read, owner-only and workspace-scoped.
        // 140 with agents.setAccessAgents (Tynn #526): chosen agents who may message one, a write, agent-scoped.
        // 141 with the Home's Details save (genie#1295 H1): a write, owner-only and workspace-scoped.
        // 142 with host.home, where a picker opens on the host this window drives (Tynn #527): a read.
        // 144 with the Tynn tab's two changes reads, local (P4 family 12, Tynn #561).
        // 150 with family 11's local features.soundData and features.picked, and C4's four connection-owned Marketplace operations.
        // 155 with GApps v2 V7's five local store actions. 156 with opening an app's window (Tynn #595).
        // 158 with a preview's run and its network (V8, Tynn #573).
        // 159 with `agents.setMcpServer` (one MCP server on or off for one agent, Tynn #628): a write, agent-scoped.
        // 160 with `workspaces.setMcpServer` (a workspace's default for its agents' MCP servers, Tynn #628): a write, workspace-scoped.
        // 159 without `restartWithHandoff` (Tynn #658: a handoff is for agents; the person's Restart with handoff is gone).
        // 160 with `agents.attachment` (one image a thread kept, read when a sent pill asks, Tynn #642): a read, agent-scoped.
        // 161 with `updates.forceDrain` (Tynn #616's graceful upgrade, its drain forced): the owner's, as every upgrade.
        expect(capabilityOf('updates.forceDrain')).toBe('upgrade');
        // 163 with `workspaces.savePreview` (a read) and `workspaces.save` (a write): Save to repo (Tynn #756), the owner's, workspace-scoped.
        // 165 with `workspaces.cloneOffers` (a read) and `workspaces.applyOffer` (a write): the offers a clone's repo brings (Tynn #756), the owner's, workspace-scoped.
        // 166 with `agents.typing` (what a composer holds, relayed to the other windows on the agent, Tynn #730): a write, agent-scoped.
        // 169 with `accounts.list` (a read), `accounts.act` and `accounts.dismissOffer` (writes): the account chips on the one
        // protocol, for every client of the owner's (client/host split step 2a, Tynn #895).
        // 171 since `logins.design` and `accounts.switch` (Tynn #896): the design sign-in and a switch of account, writes.
        // 172 with `logins.provider` (Tynn #896, 2b-2b): the tray's Log in by provider, a write, the owner's.
        // 173 with `tynnNetwork.classifyLink` (Tynn #896, 2b-4): a pasted share link, decided by the host; local, like workstations.
        // 172 again without the old `addWorkspace` (Tynn #897, 2c-1): it only ever refused.
        // 174 with `crashReport.draft` (a read) and `crashReport.send` (a write), the owner's (Tynn #897, 2c-2).
        // 175 with `providers.chooseProgram` (a write, the owner's): a provider's .exe, picked on the host's disk (Tynn #897, 2c-3).
        // 176 with `terminals.scratch` (a write, workspace-scoped; the home one the owner's): the throwaway shell (Tynn #897, 2c-4).
        // 177 with `stopToolCall` (a write, agent-scoped): Stop this call, one hung tool call ends (Tynn #855).
        // 182 with `questions.files` / `questions.file` / `questions.visuals` (reads: a question's named files and ArtBoard
        // visuals, from the host's own Deck) and `files.openExternal` / `files.reveal` (writes, workspace-scoped, the owner's:
        // opened on the host's own screen for a client on another machine) (Tynn #912, 2f-1).
        // 187 with `deviceLink.open` / `openRelay` / `send` / `close` / `openBrowser` (local): a window's transport to another
        // machine, owned by its own connection (Tynn #941, 2f-2).
        // 189 with `keychain.adoptLegacy` (local, main's own client only: what an older Genie sealed, into genie-host's keychain)
        // and `tynn.recheck` (local: genie-host asks Tynn again) (Tynn #959, 2g-3b).
        // 190 with `approvals.gate` (local, main's own client only: a window-run tool's approval, from genie-host's queue) (Tynn #1006, 2g-4b2).
        // 191 with `window.view` (local, main's own client only: whether the person is active; genie-host names its workspaces itself) (Tynn #1044, 2g-4d B).
        // 192 with `registry.write` (local, main's own client only: a write to genie-host's registry) (Tynn #1007, 2g-4e).
        // 193 with `workspaces.relocate` ("Locate folder" on a workspace whose folder is not there: a write, workspace-scoped,
        // the host owner's only) (host split P7).
        // 194 with `agents.setAppWakeCap` (a write, agent-scoped, the owner's): an agent's app wake cap (Tynn #1053).
        // 195 with `elevation.answer` (a write: the client's answer to the host's password prompt, from the asked connection only) (Tynn #973).
        // 196 with `updates.openLauncher` (local: a local window's "Updates (N)" asks the host to open the launcher's Updates
        // window) (Tynn #1058 L6).
        // 196: 197 with `questions.visualPart` (Tynn #796), less `tynnNetwork.setRole` (Genie no longer changes a workstation's role, Tynn #893).
        // 197 with `agents.setSkill` (one skill on or off for one agent, Tynn #1114): a write, agent-scoped.
        // 200 with Move workspace (Tynn #1133): `workspaces.movePreview` and `workspaces.moveStatus` (reads) and
        // `workspaces.move` (a write), workspace-scoped and the host owner's only: they copy the folder across the host's disk.
        // 203 with the activity history (Tynn #1139): `activityLog.list` and `activityLog.see` (reads: a person's own seen
        // state) and `activityLog.probe` (local: the test VMs' door into genie-host's recorder).
        expect(capabilityOf('activityLog.list')).toBe('read');
        expect(capabilityOf('activityLog.see')).toBe('read');
        expect(capabilityOf('activityLog.probe')).toBe('local');
        // 204 with `workspaces.moveCancel` (Tynn #1140): a write, workspace-scoped, the host owner's only, like the move it stops.
        // 210 with the councils (Tynn #867): `councils.overview` and `councils.proposal` (reads) and `councils.act` (a write).
        // 211 with `agents.olderMessages` (a page of an agent's messages from before its ledger, Tynn #1252): a read, agent-scoped.
        // 212 with `deviceLink.browserSites` (a connected machine's sites, for THIS computer's browser picker, Tynn #1078): local.
        // 213 with `deviceLink.agentMail` (which of THIS computer's agents may write to a visited machine's, Tynn #1268): local.
        expect(capabilityOf('deviceLink.agentMail')).toBe('local');
        expect(capabilityOf('deviceLink.browserSites')).toBe('local');
        expect(capabilityOf('agents.olderMessages')).toBe('read');
        expect(AGENT_SCOPED_METHODS).toContain('agents.olderMessages');
        expect((['councils.overview', 'councils.proposal', 'councils.act'] as const).map((m) => capabilityOf(m))).toEqual(['read', 'read', 'write']);
        // 207 before them, with Compliance (Tynn #510): `compliance.scope` and `compliance.record` (reads) and `compliance.answer` (a
        // write), workspace-scoped: a share-link guest reaches its own workspace's, as its files and settings.
        // 218 with its reviews (Tynn #520): `compliance.reviews`, `.report` and `.guides` (reads), `.run` and `.stop` (writes).
        // 219 with `deviceLink.leave` (the person disconnected from a machine: its sites' logins here end, Tynn #1078): local.
        expect(capabilityOf('deviceLink.leave')).toBe('local');
        // 220 with `agents.renewTynnKey` (a new Tynn key for an agent whose key no longer works, Tynn #1289): a write, agent-scoped.
        expect(capabilityOf('agents.renewTynnKey')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.renewTynnKey');
        // 221 with `agents.repairClaudeConfig` (Tynn #1226): a write, agent-scoped, with full control of the host.
        expect(capabilityOf('agents.repairClaudeConfig')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.repairClaudeConfig');
        // 222 with `agents.settleTynnSync` (this host's value of a setting or Tynn's, Tynn #1005): a write, agent-scoped, with full control.
        expect(capabilityOf('agents.settleTynnSync')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.settleTynnSync');
        // 228 with who has access to this machine (Tynn #1292): `access.read`, `.newLink`, `.endLink` and `.takeAway`, all local.
        expect((['access.read', 'access.newLink', 'access.endLink', 'access.takeAway'] as const).map((m) => capabilityOf(m))).toEqual(['local', 'local', 'local', 'local']);
        // 232 with locking it, narrowing whom it lets in, taking it off Tynn and adding it again (Tynn #1293), all local; nothing unlocks or widens.
        expect((['access.lockMachine', 'access.remove', 'access.addAgain', 'access.cancelAddAgain'] as const).map((m) => capabilityOf(m))).toEqual(['local', 'local', 'local', 'local']);
        expect(REMOTE_METHODS.filter((m) => m.startsWith('access.'))).toHaveLength(8);
        // 234 with an entry of a workspace's .codex/config.toml switched off and put back (Tynn #1246): writes, agent-scoped, with full control.
        for (const method of ['agents.switchOffCodexEntry', 'agents.putBackCodexEntry'] as const) { expect(capabilityOf(method)).toBe('write'); expect(AGENT_SCOPED_METHODS).toContain(method); }
        // 235 with `projectJson.write` (local, main's own client only: what a window's passes put into a project.json, Tynn #1370).
        expect(capabilityOf('projectJson.write')).toBe('local');
        // 236 with `activityLog.clear` (rows off a person's own Activity list, Tynn #1481): a read, as `activityLog.see` is.
        expect(capabilityOf('activityLog.clear')).toBe('read');
        // 237 with an API key for an account (Tynn #1452): a write, for the host's owner alone.
        expect(capabilityOf('accounts.keepKey')).toBe('write');
        // 239 with what is pinned for the person (Tynn #1611): `pins.list` (a read) and `pins.act` (a write).
        // 243 with the model servers a person added (Tynn #1610): the list is a read; saving, trying and the presses are writes.
        for (const [m, is] of [['modelServers.list', 'read'], ['modelServers.save', 'write'], ['modelServers.try', 'write'], ['modelServers.act', 'write']] as const) expect(capabilityOf(m)).toBe(is);
        // 259 with Deployment (Tynn #883): how it is and what it costs are reads, asking a provider and acting are writes.
        for (const [m, is, ofWorkspace] of [['deploy.page', 'read', true], ['deploy.place', 'read', true], ['deploy.costs', 'read', false], ['deploy.logs', 'read', false], ['deploy.record', 'read', false], ['deploy.ask', 'write', false], ['deploy.act', 'write', false]] as const) expect([m, capabilityOf(m), WORKSPACE_SCOPED_METHODS.includes(m)]).toEqual([m, is, ofWorkspace]);
        // 252 with the contacts of this workstation (Tynn #1555): reading, inviting, answering, changing and cutting, all local.
        // 251 since `access.letIn` is gone (Tynn #1117): who gets in is the list of who has access, on Tynn.
        expect(REMOTE_METHODS.filter((m) => m.startsWith('contacts.')).map((m) => capabilityOf(m))).toEqual(Array(9).fill('local'));
        // 253 with the MCP servers of a workspace's apps (Tynn #1033): giving one to an agent or taking it away, a write; looking, a read.
        for (const [m, is] of [['agents.setAppMcp', 'write'], ['agents.appMcp', 'read']] as const) { expect(capabilityOf(m)).toBe(is); expect(AGENT_SCOPED_METHODS).toContain(m); }
        // 254 with `agents.gone` (Tynn #1718: whether an agent was deleted for good, asked by a window that has something unsent to it): a read, agent-scoped.
        // 255 with `access.cancelAddAgain` (adding this machine again is given up while it waits for the sign-in, Tynn #1790), local.
        expect(REMOTE_METHODS.length).toBe(262);
        for (const [m, is] of [['compliance.scope', 'read'], ['compliance.record', 'read'], ['compliance.answer', 'write'], ['compliance.reviews', 'read'], ['compliance.report', 'read'], ['compliance.guides', 'read'], ['compliance.run', 'write'], ['compliance.stop', 'write']] as const) {
            expect(capabilityOf(m)).toBe(is);
            expect(WORKSPACE_SCOPED_METHODS).toContain(m);
        }
        expect(capabilityOf('workspaces.moveCancel')).toBe('write');
        expect(WORKSPACE_SCOPED_METHODS).toContain('workspaces.moveCancel');
        expect(capabilityOf('workspaces.movePreview')).toBe('read');
        expect(capabilityOf('workspaces.moveStatus')).toBe('read');
        expect(capabilityOf('workspaces.move')).toBe('write');
        for (const m of ['workspaces.movePreview', 'workspaces.move', 'workspaces.moveStatus'] as const) expect(WORKSPACE_SCOPED_METHODS).toContain(m);
        expect(capabilityOf('questions.visualPart')).toBe('read');
        expect(capabilityOf('agents.setSkill')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.setSkill');
        expect(capabilityOf('updates.openLauncher')).toBe('local');
        expect(capabilityOf('elevation.answer')).toBe('write');
        expect(capabilityOf('agents.setAppWakeCap')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.setAppWakeCap');
        expect(capabilityOf('registry.write')).toBe('local');
        expect(capabilityOf('accounts.list')).toBe('read');
        expect(capabilityOf('accounts.act')).toBe('write');
        expect(capabilityOf('agents.typing')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.typing');
        expect(capabilityOf('agents.attachment')).toBe('read');
        expect(AGENT_SCOPED_METHODS).toContain('agents.attachment');
        for (const method of ['marketplace.search', 'marketplace.prepare', 'marketplace.install', 'marketplace.discard'] as const) expect(capabilityOf(method)).toBe('local');
        expect(capabilityOf('features.soundData')).toBe('local');
        expect(capabilityOf('features.picked')).toBe('local');
        for (const method of LOCAL_TERMINAL_METHODS) expect(capabilityOf(method)).toBe('local');
        for (const method of ['artboard.read', 'artboard.review'] as const) expect(capabilityOf(method)).toBe('local');
        for (const method of ['chatDrafts.load', 'chatDrafts.save', 'chatDrafts.putFile', 'chatDrafts.readFile', 'chatDrafts.release'] as const) expect(capabilityOf(method)).toBe('local');
        // Two Issues methods: owner-only, scoped to the workspace, read/write respectively (genie#1295 I1).
        expect(capabilityOf('workspaces.tynnIssues')).toBe('read');
        expect(capabilityOf('workspaces.tynnIssueAction')).toBe('write');
        expect(WORKSPACE_SCOPED_METHODS).toContain('workspaces.tynnIssues');
        expect(WORKSPACE_SCOPED_METHODS).toContain('workspaces.tynnIssueAction');
        expect(capabilityOf('resolvePrompt')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('resolvePrompt');
        expect(capabilityOf('host.mkdir')).toBe('write');
        expect(capabilityOf('workspaces.githubRepos')).toBe('read');
        expect(capabilityOf('workspaces.tynnOwnerOptions')).toBe('read');
        expect(capabilityOf('workspaces.createTynnProject')).toBe('write');
        expect(capabilityOf('workspaces.importedAgents')).toBe('read');
        expect(capabilityOf('workspaces.adoptAgent')).toBe('write');
        // An archived agent brought back, and one that is not archived yet settled (Tynn #1275).
        expect(capabilityOf('workspaces.restoreAgent')).toBe('write');
        expect(capabilityOf('workspaces.settleLeaving')).toBe('write');
        expect(capabilityOf('workspaces.readSource')).toBe('read');
        for (const m of ['workspaces.stageFromGit', 'workspaces.registerExisting', 'workspaces.buildEnvelope', 'workspaces.discardStaged'] as const) expect(capabilityOf(m)).toBe('write');
        expect(capabilityOf('agents.setDrivePages')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.setDrivePages');
        expect(capabilityOf('activity')).toBe('read');
        expect(WORKSPACE_SCOPED_METHODS).toContain('activity');
        expect(capabilityOf('agents.setManageTabs')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('agents.setManageTabs');
        expect(capabilityOf('workspaces.setDefaultAgent')).toBe('write');
        expect(WORKSPACE_SCOPED_METHODS).toContain('workspaces.setDefaultAgent');
        // Tynn #835: the parent folder is picked IN THE WINDOW over the host's disk, so these are reads now (owner-only:
        // they add to the host itself), and Locate repo is a write in its workspace.
        expect(capabilityOf('workspaces.tynnProjects')).toBe('read');
        expect(capabilityOf('cancelTurn')).toBe('write');
        expect(AGENT_SCOPED_METHODS).toContain('cancelTurn');
        expect(capabilityOf('workspaces.commitsSince')).toBe('read');
        expect(capabilityOf('workspaces.locateRepo')).toBe('write');
        expect(WORKSPACE_SCOPED_METHODS).toContain('workspaces.locateRepo');
        expect(capabilityOf('workspaces.relocate')).toBe('write');
        expect(WORKSPACE_SCOPED_METHODS).toContain('workspaces.relocate');
        expect(capabilityOf('workspaces.previewAddFromGit')).toBe('read');
        expect(capabilityOf('workspaces.removeRepoLock')).toBe('write');
        expect(capabilityOf('workspaces.previewAddFromTynn')).toBe('read');
        expect(capabilityOf('workspaces.confirmAddFromTynn')).toBe('write');
        expect(capabilityOf('inbox.sendFile')).toBe('write');
        // Tynn #835: the folder is picked in the window (FileBrowser over the host's own disk), so the preview reads a path.
        expect(capabilityOf('workspaces.previewAdd')).toBe('read');
        expect(capabilityOf('host.listDir')).toBe('read');
        expect(capabilityOf('workspaces.hibernate')).toBe('write');
        expect(capabilityOf('agents.restart')).toBe('write');
        expect(capabilityOf('agents.diagnose')).toBe('read');
        expect(capabilityOf('agents.previewDelete')).toBe('read');
    });
});

describe('the badge and the pair', () => {
    it('the REMOTE badge is loud and names the host', () => {
        expect(remoteBadge('studio')).toBe('● REMOTE — studio');
    });

    it('an in-memory pair delivers each side’s frames to the other, in order, and a close reaches the peer once', async () => {
        const { client, server } = inMemoryPair();
        const got: WireMessage[] = [];
        server.onMessage((text) => { const r = parseMessage(text); if (r.ok) got.push(r.message); });
        client.send(JSON.stringify({ kind: 'call', id: 1, method: 'snapshot', args: [] }));
        client.send(JSON.stringify({ kind: 'call', id: 2, method: 'snapshot', args: [] }));
        await Promise.resolve();
        expect(got.map((m) => (m.kind === 'call' ? m.id : -1))).toEqual([1, 2]);
        let closes = 0;
        server.onClose(() => { closes += 1; });
        client.close();
        client.close();
        await Promise.resolve();
        expect(closes).toBe(1);
    });
});
