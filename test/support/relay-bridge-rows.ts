import type { RemoteMethod } from '../../src/core/remote-protocol.js';

/**
 * EVERY BRIDGE METHOD ANOTHER MACHINE CAN NAME, by family, with arguments that stay inside the shared workspace (`tynn`) and
 * arguments that reach outside it. One table for the two tests that hold a caller to it: share-scope-688 (a link to one
 * workspace) and control-is-full-control (a link to the whole workstation).
 */

export const A = 'agent_a'; // in `tynn`, the shared workspace
export const B = 'agent_b'; // in `fancy`, which is not shared
export const STAGED = Symbol('a file staged on this connection');

type Guest = 'allow' | 'refuse' | 'answer' | 'host-only';
export interface Row { readonly method: RemoteMethod; readonly in: readonly unknown[]; readonly out?: readonly (readonly unknown[])[]; readonly guest: Guest }

const row = (method: RemoteMethod, guest: Guest, args: readonly unknown[] = [], out?: readonly (readonly unknown[])[]): Row => ({ method, guest, in: args, ...(out ? { out } : {}) });

/** Every non-local bridge method, by family. */
export const FAMILIES: Record<string, readonly Row[]> = {
    'the estate snapshot': [row('snapshot', 'allow')],
    agents: [
        row('agentDetail', 'allow', [A], [[B]]),
        row('openAgent', 'allow', [A], [[B]]),
        row('stopAgent', 'allow', [A], [[B]]),
        row('cancelTurn', 'allow', [A, 'stop'], [[B, 'stop']]),
        // Stop this call (Tynn #855): the shared workspace's agent's call; another workspace's is not this link's.
        row('stopToolCall', 'allow', [A, 't1'], [[B, 't1']]),
        row('resumeLimit', 'allow', [A], [[B]]),
        // The provider's own login (Tynn #896): the host owner's; a share-link guest is refused.
        row('providerLogin', 'refuse', [A]),
        row('prompt', 'allow', [A, 'hi'], [[B, 'hi']]),
        row('resolvePrompt', 'allow', [A, 'd1', 'send'], [[B, 'd1', 'send']]),
        row('addAgent', 'allow', ['tynn', { name: 'x' }], [['fancy', { name: 'x' }]]),
        row('answerApproval', 'allow', [A, 'opt'], [[B, 'opt']]),
        row('agents.restart', 'allow', [A, 'graceful'], [[B, 'graceful']]),
        row('agents.previewDelete', 'allow', [A, 'unmount'], [[B, 'unmount']]),
        row('agents.delete', 'allow', [A, 'unmount'], [[B, 'unmount']]),
        row('agents.switchDriver', 'allow', [A, 'codex'], [[B, 'codex']]),
        row('agents.setBudget', 'allow', [A, 1], [[B, 1]]),
        row('agents.setMode', 'allow', [A, 'manual'], [[B, 'manual']]),
        row('agents.setAccessScope', 'allow', [A, 'self'], [[B, 'self']]),
        // Who may message it: another workspace's agent is not this link's to name.
        row('agents.setAccessAgents', 'allow', [A, [A]], [[B, []], [A, [B]], [A, [A, B]]]),
        row('agents.setAutoApprove', 'allow', [A, true], [[B, true]]),
        row('agents.setManageTabs', 'allow', [A, true], [[B, true]]),
        row('agents.setDrivePages', 'allow', [A, true], [[B, true]]),
        // The app wake cap (Tynn #1053) is the host owner's to set: a share-link guest is refused, the owner reaches the host.
        row('agents.setAppWakeCap', 'refuse', [A, 12]),
        // A new Tynn key (Tynn #1289) is made with the host's own pairing: full control of the workstation, not one workspace's link.
        row('agents.renewTynnKey', 'refuse', [A]),
        // So is a choice about a shared agent's setting (Tynn #1005): it can widen what the agent does on this machine.
        row('agents.settleTynnSync', 'refuse', [A, 'tynn', 'access_scope', 'every workspace']),
        // Claude Code's own settings file is of the whole machine (Tynn #1226).
        row('agents.repairClaudeConfig', 'refuse', [A, null]),
        // A file Codex takes its orders from (Tynn #1246).
        row('agents.switchOffCodexEntry', 'refuse', [A, null]),
        row('agents.putBackCodexEntry', 'refuse', [A, 'entry']),
        row('agents.setMcpServer', 'allow', [A, 'genie', false], [[B, 'genie', false]]),
        row('agents.setAppMcp', 'allow', [A, { remove: 'shop' }], [[B, { remove: 'shop' }]]),
        row('agents.appMcp', 'allow', [A], [[B]]),
        row('agents.setSkill', 'allow', [A, 'deploy', false], [[B, 'deploy', false]]),
        row('agents.setIssueWatch', 'allow', [A, {}], [[B, {}]]),
        row('agents.setPermissions', 'allow', [A, 'ask'], [[B, 'ask']]),
        row('agents.setModel', 'allow', [A, null], [[B, null]]),
        row('agents.models', 'allow', [A], [[B]]),
        row('agents.diagnose', 'allow', [A], [[B]]),
        row('agents.toolOutput', 'allow', [A, 't1'], [[B, 't1']]),
        row('agents.gone', 'allow', [A], [[B]]),
        row('agents.attachment', 'allow', [A, 'i1'], [[B, 'i1']]),
        row('agents.olderMessages', 'allow', [A, { before: 9 }], [[B, { before: 9 }]]),
        row('agents.typing', 'allow', [A, 'hello', 'w1'], [[B, 'hello', 'w1']]),
        row('activity', 'allow', ['tynn'], [['fancy']]),
        row('takeOver', 'refuse', [A]),
    ],
    'adding to the host (the workstation’s roster)': [
        row('workspaces.previewAdd', 'refuse', ['/w/tynn']),
        row('workspaces.confirmAdd', 'refuse', ['/w/tynn']),
        row('workspaces.create', 'refuse', ['x', '/w']),
        row('workspaces.previewAddFromGit', 'refuse', ['u', '/w']),
        row('workspaces.confirmAddFromGit', 'refuse', ['u', '/w']),
        row('workspaces.readSource', 'refuse', ['/w/tynn']),
        row('workspaces.stageFromGit', 'refuse', ['u']),
        row('workspaces.registerExisting', 'refuse', ['/w/tynn']),
        row('workspaces.buildEnvelope', 'refuse', [{}, {}]),
        row('workspaces.discardStaged', 'refuse', ['/s']),
        row('workspaces.githubRepos', 'refuse'),
        row('workspaces.tynnProjects', 'refuse'),
        row('workspaces.tynnOwnerOptions', 'refuse'),
        row('workspaces.createTynnProject', 'refuse', [{}]),
        row('workspaces.importedAgents', 'refuse', ['tynn']),
        row('workspaces.adoptAgent', 'refuse', ['tynn', 'x']),
        row('workspaces.restoreAgent', 'refuse', ['tynn', 'x']),
        row('workspaces.settleLeaving', 'refuse', ['tynn', 'x', 'keep']),
        row('workspaces.previewAddFromTynn', 'refuse', ['p', '/w']),
        row('workspaces.confirmAddFromTynn', 'refuse', ['/w', 'p']),
        // Hibernating, waking or removing a workspace changes the workstation's roster: its own workspace included.
        row('workspaces.hibernate', 'refuse', ['tynn']),
        row('workspaces.wake', 'refuse', ['tynn']),
        row('workspaces.remove', 'refuse', ['tynn']),
        // A workspace that governs others reaches them: never set from a link to one workspace.
        row('workspaces.setGoverns', 'refuse', ['tynn', []]),
        // Save to repo writes the owner's repo and runs the owner's git: never from a link to one workspace (Tynn #756).
        row('workspaces.savePreview', 'refuse', ['tynn']),
        row('workspaces.save', 'refuse', ['tynn', {}]),
        // The offers a clone's repo brings are the owner's to see and apply: never from a link to one workspace (Tynn #756).
        row('workspaces.cloneOffers', 'refuse', ['tynn']),
        row('workspaces.applyOffer', 'refuse', ['tynn', 'flow:.flows/a.json']),
        // Where a workspace's folder is (host split P7): it points the workspace at any folder of the host's disk, so it is
        // the owner's alone. Never from a link to one workspace, its own included.
        row('workspaces.relocate', 'refuse', ['tynn', '/w/elsewhere']),
        // Moving a workspace copies its folder across the host's disk and trashes the original (Tynn #1133): the owner's
        // alone, even its preview (it reads the host's free space) and its progress.
        row('workspaces.movePreview', 'refuse', ['tynn', '/w/elsewhere']),
        row('workspaces.move', 'refuse', ['tynn', '/w/elsewhere']),
        row('workspaces.moveStatus', 'refuse', ['tynn']),
        // Cancelling one (Tynn #1140) rolls it back across the same disk: the owner's alone too.
        row('workspaces.moveCancel', 'refuse', ['tynn']),
    ],
    'the shared workspace itself': [
        row('workspaces.listRepos', 'allow', ['tynn'], [['fancy']]),
        row('workspaces.addRepo', 'allow', ['tynn', { name: 'r', path: 'r' }], [['fancy', { name: 'r', path: 'r' }]]),
        row('workspaces.removeRepo', 'allow', ['tynn', 'r'], [['fancy', 'r']]),
        row('workspaces.removeRepoLock', 'allow', ['tynn', 'r'], [['fancy', 'r']]),
        row('workspaces.locateRepo', 'allow', ['tynn', 'r', '/w/tynn/r'], [['fancy', 'r', '/w/fancy/r']]),
        row('workspaces.commitsSince', 'allow', ['tynn', 0], [['fancy', 0]]),
        row('workspaces.settings', 'allow', ['tynn'], [['fancy']]),
        row('workspaces.setSetting', 'allow', ['tynn', 'agent_cap', '2'], [['fancy', 'agent_cap', '2']]),
        row('workspaces.resetSetting', 'allow', ['tynn', 'agent_cap'], [['fancy', 'agent_cap']]),
        row('workspaces.setDefaultAgent', 'allow', ['tynn', A], [['fancy', A], ['tynn', B]]),
        row('workspaces.setColor', 'allow', ['tynn', '#fff'], [['fancy', '#fff']]),
        row('workspaces.setMcpServer', 'allow', ['tynn', 'genie', false], [['fancy', 'genie', false]]),
    ],
    'tynn (the host owner’s Tynn pairing)': [
        row('workspaces.tynnBoard', 'refuse', ['tynn', {}]),
        row('workspaces.tynnBoardAction', 'refuse', ['tynn', {}]),
        row('workspaces.tynnPage', 'refuse', ['tynn', 'home', {}]),
        row('workspaces.tynnIssues', 'refuse', ['tynn', {}]),
        row('workspaces.tynnIssueAction', 'refuse', ['tynn', {}]),
        row('workspaces.tynnPageAction', 'refuse', ['tynn', {}]),
        row('workspaces.tynnBoardChanges', 'refuse', ['tynn', {}, 'c', []]),
        row('workspaces.tynnIssueChanges', 'refuse', ['tynn', {}, 'c', []]),
        row('tynnNetwork.shares.list', 'refuse', [null]),
        row('tynnNetwork.shares.mint', 'refuse', [{ workspaceId: 'tynn' }]),
        row('tynnNetwork.shares.revoke', 'refuse', ['l1']),
        // The host owner's provider accounts (Tynn #895): every client of the owner's gets them; a guest is refused.
        row('accounts.list', 'refuse'),
        row('accounts.act', 'refuse', [{ kind: 'rename', id: 'acct_1', label: 'Work' }]),
        row('accounts.dismissOffer', 'refuse', ['offer_1']),
        row('accounts.keepKey', 'refuse', [{ kind: 'add', label: 'Work key' }, 'made-up-key-1452']),
        // The design sign-in an older Genie asks for (Tynn #1381), and a switch of account (Tynn #896): the host owner's.
        row('logins.design', 'refuse'),
        row('accounts.switch', 'refuse', ['claude']),
        // The tray's Log in by provider (Tynn #896, 2b-2b): the host owner's too.
        row('logins.provider', 'refuse', ['claude']),
        // The crash report (Tynn #897, 2c-2): the host owner's.
        row('crashReport.draft', 'refuse'),
        row('crashReport.send', 'refuse', ['the report', 'my notes']),
        // A provider's program (Tynn #897, 2c-3): the host owner's.
        row('providers.chooseProgram', 'refuse', ['claude', 'C:\\fixture\\claude.exe']),
    ],
    terminals: [
        row('terminals.open', 'allow', ['tynn', {}], [['fancy', {}]]),
        row('terminals.list', 'allow', ['tynn'], [['fancy']]),
        // The throwaway shell (Tynn #897, 2c-4): the shared workspace's; another's, or Genie's own (null), is not this link's.
        row('terminals.scratch', 'allow', ['tynn'], [['fancy'], [null]]),
        row('terminals.attach', 'allow', ['tynn', 'term_t'], [['fancy', 'term_f']]),
        // By terminal id: another workspace's terminal, or one the host cannot place, is not this link's.
        row('terminals.write', 'allow', ['term_t', 'ls'], [['term_f', 'ls'], ['term_unknown', 'ls']]),
        row('terminals.resize', 'allow', ['term_t', 80, 24], [['term_f', 80, 24], ['term_unknown', 80, 24]]),
        row('terminals.close', 'allow', ['term_t'], [['term_f'], ['term_unknown']]),
    ],
    'files and the host’s disk': [
        row('files.children', 'allow', ['tynn', ''], [['fancy', '']]),
        row('files.open', 'allow', ['tynn', 'a.txt'], [['fancy', 'a.txt']]),
        row('files.readMedia', 'allow', ['tynn', 'a.png'], [['fancy', 'a.png']]),
        row('files.upload', 'allow', ['tynn', '', STAGED], [['fancy', '', STAGED]]),
        // Opened on the host's own screen (Tynn #912, 2f-1): the owner's; a guest never puts anything on it.
        row('files.openExternal', 'refuse', ['tynn', 'a.txt']),
        row('files.reveal', 'refuse', ['tynn', 'a.txt']),
        // A question's named files and visuals (Tynn #912, 2f-1): read by the host from its own Deck, where the question's
        // workspace is checked against the guest's (host-question-reads.ts; split-2f-question-window.test.ts).
        row('questions.files', 'allow', ['q_1', ['a.md']]),
        row('questions.file', 'allow', ['q_1', 'a.md']),
        row('questions.visuals', 'allow', ['q_1']),
        row('questions.visualPart', 'allow', ['q_1', 'a', 'src', 0]),
        row('host.listDir', 'allow', ['/w/tynn'], [['/w/fancy'], ['/w'], ['/w/tynn/../fancy']]),
        row('host.home', 'answer'),
        row('host.mkdir', 'refuse', ['/w/tynn', 'x']),
    ],
    'the workstation’s features (settings, processes, sites, services, flows, hosting, toolchain)': [
        row('features.snapshot', 'refuse'),
        row('features.act', 'refuse', [{ kind: 'settings.set', key: 'theme', value: 'dark' }]),
        row('features.setBrowserBounds', 'host-only', [{}]),
        // Tynn #973: the password prompt is the host owner's; a share-link guest's answer is refused at the door.
        row('elevation.answer', 'refuse', ['p1', null]),
    ],
    updates: [
        row('updates.state', 'refuse'),
        row('updates.check', 'refuse'),
        row('updates.download', 'refuse'),
        row('updates.install', 'refuse'),
        row('updates.forceDrain', 'refuse'),
    ],
    // The activity history (Tynn #1139): genie-host answers a guest only its workspace's rows and keeps its seen apart
    // (core/activity-log.ts logCuesFor / logSee with the caller's scope; activity-log-protocol-1139.test.ts).
    'the activity history': [
        row('activityLog.list', 'allow'),
        row('activityLog.see', 'allow', [{ all: true }]),
        row('activityLog.clear', 'allow', [{ ids: ['cue_1'] }]),
    ],
    // The councils (Tynn #867) hold what agents of other workspaces proposed and voted.
    'the councils': [
        row('councils.overview', 'refuse'),
        row('councils.proposal', 'refuse', ['ui-kit', 'UI-0001']),
        row('councils.act', 'refuse', [{ kind: 'check' }]),
    ],
    // The pins (Tynn #1611) are the person's own, from the agents of every workspace.
    'the pins': [
        row('pins.list', 'refuse'),
        row('pins.act', 'refuse', [{ kind: 'off', id: 'pin_1' }]),
    ],
    // The model servers (Tynn #1610) are the host's owner's.
    'the model servers': [
        row('modelServers.list', 'refuse'),
        row('modelServers.save', 'refuse', [{ name: 'Studio machine', address: 'http://192.168.1.20:11434' }]),
        row('modelServers.try', 'refuse', [{ address: 'http://192.168.1.20:11434' }]),
        row('modelServers.act', 'refuse', [{ kind: 'look', id: 'srv_1' }]),
    ],
    // Compliance (Tynn #510): the shared workspace's own, read and answered; never another's.
    compliance: [
        row('compliance.scope', 'allow', ['tynn'], [['fancy']]),
        row('compliance.record', 'allow', ['tynn', 'OBL-SOC2'], [['fancy', 'OBL-SOC2']]),
        row('compliance.answer', 'allow', ['tynn', { 'Q-SOC2-ASKED': 'yes' }], [['fancy', { 'Q-SOC2-ASKED': 'yes' }]]),
        row('compliance.reviews', 'allow', ['tynn'], [['fancy']]),
        row('compliance.report', 'allow', ['tynn', '2026-12-23-gap-review'], [['fancy', '2026-12-23-gap-review']]),
        row('compliance.guides', 'allow', ['tynn'], [['fancy']]),
        row('compliance.run', 'allow', ['tynn', 'builtin:gap-review'], [['fancy', 'builtin:gap-review']]),
        row('compliance.stop', 'allow', ['tynn', 'run-1'], [['fancy', 'run-1']]),
    ],
    // Deployment (Tynn #883): how the shared workspace's places are; never what they cost, their logs, or a change.
    deployment: [
        row('deploy.page', 'allow', ['tynn'], [['fancy']]),
        row('deploy.place', 'allow', ['tynn', 'place-1'], [['fancy', 'place-1']]),
        row('deploy.costs', 'refuse', ['tynn', 'acc-1']),
        row('deploy.logs', 'refuse', ['tynn', 'place-1', null, null]),
        row('deploy.record', 'refuse', ['tynn']),
        row('deploy.ask', 'refuse', ['tynn', { ask: 'services', accountId: 'acc-1' }]),
        row('deploy.act', 'refuse', ['tynn', { do: 'reject', planId: 'plan-1' }]),
    ],
    inbox: [
        // A file to one of ITS agents, by id; another workspace's agent, or a name the host would resolve anywhere, is not.
        row('inbox.sendFile', 'allow', [A, 'hi', 'a.txt', 'aGk='], [[B, 'hi', 'a.txt', 'aGk='], ['bolt@fancy', 'hi', 'a.txt', 'aGk='], ['bolt', 'hi', 'a.txt', 'aGk=']]),
    ],
};

export const ROWS = Object.values(FAMILIES).flat();
