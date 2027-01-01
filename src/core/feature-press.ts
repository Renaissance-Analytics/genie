import type { FeatureAction } from '../renderer/features.js';
import { markOf, type AtWork } from './at-work.js';
import type { HostActionName } from './host-actions.js';

type Kind = FeatureAction['kind'];
type Of<K extends Kind> = Extract<FeatureAction, { kind: K }>;

/** How a press of one kind is known, by the same words in every window and at the host. */
interface Press<K extends Kind> {
    /** May not run twice: a second press is refused until the first is over. Anything else can be asked again. */
    readonly once?: true;
    /** Not listed for the other windows: it changes this window's own view, or only reads. */
    readonly quiet?: true;
    /** A stop or a cancel: it never waits for what the same window asked before (features-host.ts). */
    readonly now?: true;
    /** An install, a download, a build: minutes. */
    readonly long?: true;
    /** What kind of thing its first id names: what follows a Stop of the same one waits for it. */
    readonly thing?: 'flow' | 'site' | 'proc' | 'service';
    /** It starts the thing: a Stop pressed while it still waits its turn takes it back. */
    readonly starts?: true;
    /**
     * WHAT IT WAITS FOR (Tynn #1369): the lanes it takes, and only what was asked before it in one of them holds it up. Written for every
     * kind: `NONE` for what disturbs nothing. The Toolchain's own work takes its lanes where every door to it meets
     * (main/toolchain-lanes.ts), so here it takes none.
     */
    readonly lanes: Lanes<K>;
    /** Which one it is about. Only ids: never a value, a path, a text, a code or a form. What is said of them is a mark (markOf). */
    readonly ids?: (action: Of<K>) => readonly (string | number | null | undefined)[];
}

type Lanes<K extends Kind> = readonly string[] | ((action: Of<K>) => readonly string[]);
/** Beside anything. */
const NONE: readonly string[] = [];
/** The Toolchain takes its own. */
const TOOLS = NONE;
const on = (...lanes: readonly string[]) => lanes;
/** This window's own, and no other's (features-host.ts). */
const OWN = 'own ';
const own = (lane: string) => [`${OWN}${lane}`];

const quiet = { quiet: true } as const;
const once = { once: true } as const;
const workspace = { ids: (a: { workspaceId: string }) => [a.workspaceId] };
const flow = { thing: 'flow' as const, ids: (a: { flowId: string }) => [a.flowId] };
const site = { thing: 'site' as const, ids: (a: { siteId: string }) => [a.siteId] };
const proc = { thing: 'proc' as const, ids: (a: { processId: string }) => [a.processId] };
const service = { thing: 'service' as const, ids: (a: { serviceId: string }) => [a.serviceId] };
const tool = { ids: (a: { tool: string }) => [a.tool] };
const version = { ids: (a: { version: string | null }) => [a.version] };
/** With the version it takes the place of: an Update is not the plain install of the same one. */
const installs = { ...once, long: true as const, ids: (a: { version: string; replaces?: string }) => [a.version, a.replaces] };
const removes = { ...once, ...version };

/**
 * WHAT EACH FEATURE ACTION IS, AS A PRESS (Tynn #1285): one row for every kind, written here and never read off the action. A new
 * kind without a row does not compile.
 */
export const FEATURE_PRESSES = {
    // What waits is taken back, and what runs is ended, by whoever may change things here: never by waiting.
    'work.takeBack': { ...quiet, now: true, lanes: NONE },
    'work.end': { ...quiet, now: true, lanes: NONE },
    'mail.list': { ...quiet, lanes: NONE },
    'mail.read': { ...quiet, lanes: NONE },
    'mail.pictures': { ...quiet, lanes: NONE },
    'mail.source': { ...quiet, lanes: NONE },
    'mail.file': { ...quiet, lanes: NONE },
    'mail.setUp': { long: true, lanes: on('genie-mail') },
    'mail.whose': { ...quiet, lanes: NONE },
    // In whatever order they were picked.
    'mail.delete': { ids: (a) => [...a.ids].sort(), lanes: on('genie-mail') },
    'mail.readAll': { ids: (a) => [a.show], lanes: on('genie-mail') },
    'issueWatch.refresh': { ...workspace, lanes: (a) => [`issues ${a.workspaceId}`] },
    'storage.measure': { ...workspace, lanes: (a) => [`storage ${a.workspaceId}`] },
    'storage.trash': { ids: (a) => [a.workspaceId, a.itemId], lanes: (a) => [`storage ${a.workspaceId}`] },
    'storage.restore': { ids: (a) => [a.workspaceId, a.trashId], lanes: (a) => [`storage ${a.workspaceId}`] },
    'storage.cleanUp': { ...workspace, long: true, lanes: (a) => [`storage ${a.workspaceId}`] },
    'kept.measure': { lanes: on('kept') },
    'kept.plan': { lanes: on('kept') },
    'kept.forget': { ...quiet, lanes: NONE },
    'kept.confirm': { ...once, ids: (a) => [a.planId], lanes: on('kept') },
    'kept.everything': { lanes: NONE },
    'storage.emptyTrash': { ...once, ...workspace, long: true, lanes: (a) => [`storage ${a.workspaceId}`] },
    'issueWatch.setRepo': { ids: (a) => [a.workspaceId, a.owner, a.repo], lanes: (a) => [`issues ${a.workspaceId}`] },
    'whatsNew.show': { ...quiet, lanes: own('news') },
    'safeMode.leave': { lanes: on('notices') },
    'hangNotice.dismiss': { lanes: on('notices') },
    'rendererNotice.dismiss': { lanes: own('notice') },
    'hangNotice.stopAll': { lanes: on('notices') },
    'whatsNew.close': { lanes: own('news') },
    'knowledge.search': { ...quiet, lanes: own('knowledge') },
    'knowledge.openAdd': { ...quiet, lanes: own('knowledge') },
    'knowledge.cancelForm': { ...quiet, lanes: own('knowledge') },
    'knowledge.create': { ...once, lanes: on('knowledge') },
    'flows.arm': { ...flow, lanes: (a) => [`flow ${a.flowId}`] },
    'flows.disarm': { ...flow, lanes: (a) => [`flow ${a.flowId}`] },
    'flows.remove': { ...flow, lanes: (a) => [`flow ${a.flowId}`] },
    'flows.runNow': { ...once, ...flow, starts: true, lanes: (a) => [`flow ${a.flowId}`] },
    // The run's own pill shows it in every window (FlowPills.tsx).
    'flows.stop': { ...flow, quiet: true, now: true, lanes: (a) => [`flow ${a.flowId}`] },
    'flows.resumeLimit': { ...flow, lanes: (a) => [`flow ${a.flowId}`] },
    'flows.add': { ...quiet, lanes: own('flow form') },
    'flows.cancelForm': { ...quiet, lanes: own('flow form') },
    'flows.create': { ...once, lanes: on('flows') },
    'flows.edit': { ...flow, quiet: true, lanes: own('flow form') },
    'flows.save': { ...flow, lanes: (a) => [`flow ${a.flowId}`] },
    'flows.openEditor': { ids: (a) => [a.flowId, a.run], quiet: true, lanes: own('flow editor') },
    'flows.newFlow': { ...workspace, quiet: true, lanes: own('flow editor') },
    'flows.saveGraph': { ...once, ids: (a) => [a.workspaceId, a.flowId], lanes: (a) => [a.flowId === undefined ? 'flows' : `flow ${a.flowId}`] },
    'hosting.addSite': { ...workspace, quiet: true, lanes: own('site form') },
    'hosting.cancelForm': { ...quiet, lanes: own('site form') },
    'hosting.createSite': { ...once, ...workspace, lanes: on('sites') },
    'hosting.trustCertificate': { lanes: on('certificate') },
    'hosting.syncHosts': { lanes: on('certificate') },
    'hosting.setUpReach': { lanes: on('certificate') },
    'hosting.retryFrontDoor': { lanes: on('certificate') },
    'hosting.startSite': { ...site, starts: true, lanes: (a) => [`site ${a.siteId}`] },
    'hosting.stopSite': { ...site, now: true, lanes: (a) => [`site ${a.siteId}`] },
    'hosting.removeSite': { ...site, lanes: (a) => ['sites', `site ${a.siteId}`] },
    'hosting.restartSite': { ...once, ...site, starts: true, lanes: (a) => [`site ${a.siteId}`] },
    'hosting.openSite': { ...site, quiet: true, lanes: own('browser') },
    'hosting.openInYourBrowser': { ids: (a) => ['siteId' in a ? a.siteId : a.host], lanes: NONE },
    'hosting.editSite': { ...site, quiet: true, lanes: own('site form') },
    'hosting.updateSite': { ...site, lanes: (a) => ['sites', `site ${a.siteId}`] },
    'hosting.restartProcess': { ...once, ...proc, starts: true, lanes: (a) => [`proc ${a.processId}`] },
    'hosting.stopProcess': { ...proc, now: true, lanes: (a) => [`proc ${a.processId}`] },
    'hosting.createProcess': { ...once, ...workspace, lanes: on('procs') },
    'hosting.runScheduledNow': { ...once, ...proc, starts: true, lanes: (a) => [`proc ${a.processId}`] },
    'hosting.enableSchedule': { ...proc, lanes: (a) => [`proc ${a.processId}`] },
    'hosting.pauseSchedule': { ...proc, lanes: (a) => [`proc ${a.processId}`] },
    'hosting.startProcess': { ...proc, starts: true, lanes: (a) => [`proc ${a.processId}`] },
    'hosting.removeProcess': { ...proc, lanes: (a) => [`proc ${a.processId}`] },
    'hosting.openProcessLog': { ...proc, quiet: true, lanes: own('process log') },
    'hosting.closeProcessLog': { ...quiet, lanes: own('process log') },
    'services.add': { ...workspace, quiet: true, lanes: own('service form') },
    'services.cancelForm': { ...quiet, lanes: own('service form') },
    'services.create': { ...once, long: true, lanes: (a) => [`engines ${a.form.workspaceId}`] },
    'services.setActive': { ids: (a) => [a.workspaceId, a.engine, a.version], lanes: (a) => [`engines ${a.workspaceId}`] },
    'services.use': { ids: (a) => [a.workspaceId, a.serviceId], lanes: (a) => [`engines ${a.workspaceId}`, `service ${a.serviceId}`] },
    'services.detach': { ids: (a) => [a.workspaceId, a.serviceId], lanes: (a) => [`engines ${a.workspaceId}`, `service ${a.serviceId}`] },
    'services.start': { ...service, long: true, starts: true, lanes: (a) => [`service ${a.serviceId}`] },
    'services.startDocker': { lanes: on('docker') },
    'services.stop': { ...service, now: true, lanes: (a) => [`service ${a.serviceId}`] },
    'services.update': { ...once, ...service, long: true, lanes: (a) => [`service ${a.serviceId}`] },
    'services.cancelUpdate': { ...quiet, lanes: own('service form') },
    'services.remove': { ...once, ...service, lanes: (a) => [`service ${a.serviceId}`] },
    'services.logs': { ...service, quiet: true, lanes: own('service log') },
    'services.hideLogs': { ...quiet, lanes: own('service log') },
    'toolchain.check': { long: true, lanes: on('scan') },
    'toolchain.checkUpdates': { ids: (a) => [a.tool], long: true, lanes: NONE },
    'toolchain.stopCheck': { now: true, lanes: NONE },
    'toolchain.readVersions': { ids: (a) => [a.lang], long: true, lanes: (a) => [`versions ${a.lang}`] },
    'toolchain.update': { ...once, ids: (a) => [a.tool, a.version], long: true, lanes: TOOLS },
    'toolchain.install': { ...once, ...tool, long: true, lanes: TOOLS },
    // The line itself says which one it is: a file can hold two. It writes a shell's startup file, as machinePath does.
    'toolchain.composerAlias': { ids: (a) => [a.file, a.text], lanes: TOOLS },
    'toolchain.login': { ...tool, lanes: NONE },
    'toolchain.startDocker': { long: true, lanes: TOOLS },
    'toolchain.repairCli': { ...once, ...tool, long: true, lanes: TOOLS },
    'toolchain.repair': { ...once, long: true, lanes: TOOLS },
    'toolchain.installPhp': { ...installs, lanes: TOOLS },
    'toolchain.installVcRuntime': { ...installs, lanes: TOOLS },
    'toolchain.removePhp': { ...removes, lanes: TOOLS },
    'toolchain.removeOlder': { ...once, ids: (a) => [a.lang, ...a.versions], lanes: TOOLS },
    'toolchain.installNode': { ...installs, lanes: TOOLS },
    'toolchain.removeNode': { ...removes, lanes: TOOLS },
    'toolchain.installGo': { ...installs, lanes: TOOLS },
    'toolchain.removeGo': { ...removes, lanes: TOOLS },
    'toolchain.installPython': { ...installs, lanes: TOOLS },
    'toolchain.removePython': { ...removes, lanes: TOOLS },
    'toolchain.installDotnet': { ...installs, lanes: TOOLS },
    'toolchain.removeDotnet': { ...removes, lanes: TOOLS },
    'toolchain.installRust': { ...installs, lanes: TOOLS },
    'toolchain.removeRust': { ...removes, lanes: TOOLS },
    'toolchain.installRuby': { ...installs, lanes: TOOLS },
    'toolchain.removeRuby': { ...removes, lanes: TOOLS },
    'toolchain.installJava': { ...installs, lanes: TOOLS },
    // Another browser of the same version is another install.
    'toolchain.installPlaywright': { ...once, long: true, ids: (a) => [a.version, ...(a.browsers ?? [])], lanes: TOOLS },
    'toolchain.removeJava': { ...removes, lanes: TOOLS },
    // The system's own is one of the choices: never the same as a version, nor as a press without one.
    'toolchain.setDefault': { ids: (a) => (a.version === null ? [a.lang, 'the system', 'its own'] : a.version === undefined ? [a.lang] : [a.lang, a.version]), lanes: TOOLS },
    'toolchain.machinePath': { ids: (a) => [a.apply ? 'on' : 'off'], lanes: TOOLS },
    'deck.answer': { ids: (a) => [a.item.id], lanes: (a) => [`question ${a.item.id}`] },
    'deck.answerForm': { ids: (a) => [a.item.id], lanes: (a) => [`question ${a.item.id}`] },
    'deck.dismiss': { ids: (a) => [a.item.id], lanes: (a) => [`question ${a.item.id}`] },
    'deck.dismissStale': { lanes: on('questions') },
    'deck.dismissOlder': { lanes: on('questions') },
    'knowledge.add': { ...once, lanes: on('knowledge') },
    'inbox.send': { ...once, ids: (a) => [a.to], lanes: (a) => [`mail ${a.to}`] },
    'inbox.markRead': { ids: (a) => [a.messageId], quiet: true, lanes: NONE },
    'inbox.thread': { ...quiet, lanes: NONE },
    'inbox.search': { ...quiet, lanes: NONE },
    'inbox.question': { ...quiet, lanes: NONE },
    'inbox.markAllRead': { lanes: on('inbox') },
    'inbox.attachment': { ids: (a) => [a.attachmentId], quiet: true, lanes: NONE },
    'inbox.deleteThread': { ids: (a) => [a.key], lanes: on('inbox') },
    'settings.set': { ids: (a) => [a.key], lanes: (a) => [`setting ${a.key}`] },
    'settings.setSoundFile': { ids: (a) => [a.key], lanes: (a) => [`setting ${a.key}`] },
    'settings.reset': { ids: (a) => [a.key], lanes: (a) => [`setting ${a.key}`] },
    // The Genie Browser is this window's own.
    'browser.navigate': { ...quiet, lanes: own('browser') },
    'browser.back': { ...quiet, lanes: own('browser') },
    'browser.forward': { ...quiet, lanes: own('browser') },
    'browser.reload': { ...quiet, lanes: own('browser') },
    'remote.issuePin': { ...once, ids: (a) => [a.replaces], lanes: on('remote') },
    'remote.answerPair': { ids: (a) => [a.id], lanes: (a) => [`pairing ${a.id}`] },
    'remote.revokeDevice': { ids: (a) => [a.deviceId], lanes: on('remote') },
    'remote.readDevices': { ...once, lanes: on('remote') },
    'remote.lock': { now: true, lanes: on('remote') },
    'remote.setMode': { ids: (a) => [a.label], lanes: (a) => [`driver ${a.label}`] },
    'remote.setAgentMail': { ids: (a) => [a.id], lanes: (a) => [`contact ${a.id}`] },
    'remote.unlock': { lanes: on('remote') },
    // Tynn is asked whether the machine is still locked, as the window comes back: a question, beside anything.
    'remote.askLock': { ...quiet, lanes: NONE },
    'remote.restart': { ...once, lanes: on('remote') },
    'remote.allowFirewall': { lanes: on('firewall') },
    'remote.removeFirewall': { lanes: on('firewall') },
    'remote.readFirewall': { ...quiet, lanes: NONE },
    'tailscale.up': { lanes: on('tailscale') },
    'tailscale.install': { ...once, long: true, lanes: on('tailscale') },
    'tailscale.refresh': { ...quiet, lanes: NONE },
    'integrations.tynnSignIn': { lanes: on('tynn') },
    'integrations.tynnCode': { lanes: on('tynn') },
    'keyring.fix': { long: true, lanes: on('keyring') },
    'keyring.cancel': { now: true, lanes: on('keyring') },
    'integrations.tynnSignOut': { lanes: on('tynn') },
    'integrations.githubSignIn': { lanes: on('github') },
    'integrations.githubCancelSignIn': { now: true, lanes: on('github') },
    'integrations.githubRefresh': { lanes: on('github') },
    'integrations.githubOpen': { ids: (a) => [a.target.page, 'installationId' in a.target ? a.target.installationId : null], quiet: true, lanes: NONE },
    'integrations.githubSignOut': { lanes: on('github') },
    'integrations.mcpRetry': { lanes: on('own tools') },
    'workspace.syncAgentFiles': { ...workspace, lanes: (a) => [`workspace ${a.workspaceId}`] },
    'workspace.trust': { ...workspace, lanes: (a) => [`workspace ${a.workspaceId}`] },
    'workspace.untrust': { ...workspace, lanes: (a) => [`workspace ${a.workspaceId}`] },
    'plugins.setEnabled': { ids: (a) => [a.id], lanes: (a) => [`plugin ${a.id}`] },
    'plugins.setNetworkAllowed': { ids: (a) => [a.id], lanes: (a) => [`plugin ${a.id}`] },
} as const satisfies { readonly [K in Kind]: Press<K> };

type AnyPress = { readonly thing?: string; readonly starts?: true; readonly once?: true; readonly quiet?: true; readonly now?: true; readonly long?: true; readonly lanes: Lanes<Kind>; readonly ids?: (action: FeatureAction) => readonly unknown[] };
const rowOf = (action: FeatureAction): AnyPress | null => (Object.hasOwn(FEATURE_PRESSES, action.kind) ? (FEATURE_PRESSES as unknown as Readonly<Record<string, AnyPress>>)[action.kind]! : null);
/** The longest an install, a download or a build stays listed. */
const LONG_MS = 60 * 60_000;

/** A setting, by its key: Save, Reset and a sound's file are the same work on it. */
export const pressOfSetting = (key: string): AtWork => ({ action: 'setting.save', of: markOf(key) });

/** A package of the Marketplace, downloaded for its review or installed: one piece of work, wherever its button is. */
export const marketplacePress = (packageId: string): AtWork => ({ action: 'marketplace.install', of: markOf(packageId) });

/** Something done to a workspace, and to which part of it: a setting by its key, a repo by its name. */
export const workspacePress = (action: Extract<HostActionName, `workspace.${string}`>, workspaceId: string, ...part: readonly string[]): AtWork => ({ action, of: markOf(workspaceId, ...part) });

/** A workspace being added, which has no id yet: by where it will be, or by what it is made from. */
export const addPress = {
    made: (parent: string, name: string): AtWork => workspacePress('workspace.add', 'new', parent, name),
    built: (source: string): AtWork => workspacePress('workspace.add', 'built', source),
    listed: (folder: string): AtWork => workspacePress('workspace.add', 'listed', folder),
    cloned: (url: string, parent: string): AtWork => workspacePress('workspace.add', 'cloned', url, parent),
};

/** Which press a feature action is, by its name on the list and what it is about: the same one, wherever its button is. */
export function pressOfFeature(action: FeatureAction): AtWork {
    if (action.kind === 'settings.set' || action.kind === 'settings.reset' || action.kind === 'settings.setSoundFile') return pressOfSetting(String(action.key));
    const row = rowOf(action);
    return { action: row?.once ? 'feature.once' : 'feature.act', of: row?.ids ? `${action.kind} ${markOf(...row.ids(action).map((id) => (id === null || id === undefined ? '' : String(id))))}` : action.kind };
}

/** The site `host` in the person's own browser, as an action: one piece of work with its row's in Hosting, which knows it by its id. */
export function openYours(sites: readonly { readonly id: string; readonly host: string }[], host: string): Extract<FeatureAction, { kind: 'hosting.openInYourBrowser' }> {
    const site = sites.find((s) => s.host.toLowerCase() === host.toLowerCase());
    return site ? { kind: 'hosting.openInYourBrowser', siteId: site.id } : { kind: 'hosting.openInYourBrowser', host };
}
/** Of these sites, those that `work` lists as being opened in the person's own browser. */
export function openedYours(sites: readonly { readonly id: string; readonly host: string }[], work: readonly AtWork[]): string[] {
    const named = new Set(work.map((w) => `${w.action} ${w.of}`));
    // By its id, and by its name as a window from before this asks.
    return sites.filter((site) => [openYours([site], site.host), openYours([], site.host.toLowerCase())].some((action) => { const press = pressOfFeature(action); return named.has(`${press.action} ${press.of}`); })).map((site) => site.host.toLowerCase());
}

/** What the host lists as under way, and for how long at most. `null`: nothing for the other windows, or not an action it knows. */
export function listedFeature(action: FeatureAction): { readonly work: AtWork; readonly most: number | undefined; readonly stays: boolean } | null {
    const row = rowOf(action);
    if (row === null || row.quiet) return null;
    // One that lacks what it is about is refused by whoever does it, in its own words.
    try { return { work: pressOfFeature(action), most: row.long ? LONG_MS : undefined, stays: row.long === true }; } catch { return null; }
}

/** Whether it installs, updates, repairs, removes or otherwise changes a tool of this machine: none begins during an update (Tynn #1535). */
export const changesTools = (action: FeatureAction): boolean => /^(?:toolchain[.](?:install|remove|update$|repair|startDocker$|composerAlias$|setDefault$|machinePath$)|tailscale[.]install$)/.test(action.kind);

/** A stop or a cancel, which waits for nothing asked before it. */
export const goesFirst = (action: FeatureAction): boolean => rowOf(action)?.now === true;

/** What it stops, or what it asks something of: the same for both, so the second can wait for the first. `null`: neither, or it only looks. */
export function thingOf(action: FeatureAction): string | null {
    const row = rowOf(action);
    return row?.thing === undefined || (row.quiet && !row.now) ? null : `${row.thing} ${String(row.ids?.(action)[0])}`;
}

/** Whether it starts what it is about. */
export const isStart = (action: FeatureAction): boolean => rowOf(action)?.starts === true;

/** What it waits for: the lanes it takes, those of `window` alone named by it. One that lacks what it is about takes none, and is refused by whoever does it. */
export function lanesOf(action: FeatureAction, window: string): readonly string[] {
    const lanes = rowOf(action)?.lanes ?? NONE;
    try { return (typeof lanes === 'function' ? lanes(action as never) : lanes).map((lane) => (lane.startsWith(OWN) ? `${window} ${lane}` : lane)); } catch { return NONE; }
}

/**
 * The same long work on this machine's tools, asked for again, is that work: every one who asked gets its answer, and what follows it is
 * done once. `null`: each press is its own.
 */
export function sameFeature(action: FeatureAction): string | undefined {
    return action.kind === 'toolchain.check' || (action.kind.startsWith('toolchain.') && rowOf(action)?.once === true) ? JSON.stringify(Object.entries(action).sort(([a], [b]) => (a < b ? -1 : 1))) : undefined;
}

const LANE_WORDS: Readonly<Record<string, string>> = {
    sites: 'the last change of a site', site: 'this site’s last action', proc: 'this process’s last action', procs: 'the last new process', service: 'this engine’s last action', engines: 'the last change of the workspace’s engines',
    flow: 'this flow’s last action', flows: 'the last new flow', setting: 'this setting’s last change', storage: 'the workspace’s last clean-up', kept: 'the last look at what is kept', scan: 'the tool scan', versions: 'the last look for its versions', 'genie-mail': 'the last change of Genie Mail', certificate: 'the certificate work', question: 'your last answer',
    tynn: 'the Tynn sign-in', github: 'the GitHub sign-in', tailscale: 'Tailscale', firewall: 'the firewall change', remote: 'the last remote access change', plugin: 'this plugin’s last change', keyring: 'the keyring',
};
/** What it is, for whoever waits for it in that lane. */
export const waitWords = (action: FeatureAction) => (lane: string): string => (goesFirst(action) && thingOf(action) !== null ? 'its Stop' : LANE_WORDS[lane.split(' ')[0]!] ?? 'your last action');
