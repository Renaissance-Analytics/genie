import type { FeatureAction } from '../renderer/features.js';
import { markOf, type AtWork } from './at-work.js';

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
    /** Which one it is about. Only ids: never a value, a path, a text, a code or a form. What is said of them is a mark (markOf). */
    readonly ids?: (action: Of<K>) => readonly (string | number | null | undefined)[];
}

const quiet = { quiet: true } as const;
const once = { once: true } as const;
const workspace = { ids: (a: { workspaceId: string }) => [a.workspaceId] };
const flow = { thing: 'flow' as const, ids: (a: { flowId: string }) => [a.flowId] };
const site = { thing: 'site' as const, ids: (a: { siteId: string }) => [a.siteId] };
const proc = { thing: 'proc' as const, ids: (a: { processId: string }) => [a.processId] };
const service = { thing: 'service' as const, ids: (a: { serviceId: string }) => [a.serviceId] };
const tool = { ids: (a: { tool: string }) => [a.tool] };
const version = { ids: (a: { version: string | null }) => [a.version] };
const installs = { ...once, long: true as const, ...version };
const removes = { ...once, ...version };

/**
 * WHAT EACH FEATURE ACTION IS, AS A PRESS (Tynn #1285): one row for every kind, written here and never read off the action. A new
 * kind without a row does not compile.
 */
export const FEATURE_PRESSES = {
    'mail.list': quiet,
    'mail.read': quiet,
    'mail.pictures': quiet,
    'mail.source': quiet,
    'mail.file': quiet,
    'mail.setUp': { long: true },
    'mail.whose': quiet,
    // In whatever order they were picked.
    'mail.delete': { ids: (a) => [...a.ids].sort() },
    'mail.readAll': {},
    'issueWatch.refresh': workspace,
    'storage.measure': workspace,
    'storage.trash': { ids: (a) => [a.workspaceId, a.itemId] },
    'storage.restore': { ids: (a) => [a.workspaceId, a.trashId] },
    'storage.cleanUp': { ...workspace, long: true },
    'storage.emptyTrash': { ...once, ...workspace, long: true },
    'issueWatch.setRepo': { ids: (a) => [a.workspaceId, a.owner, a.repo] },
    'whatsNew.show': quiet,
    'safeMode.leave': {},
    'hangNotice.dismiss': {},
    'rendererNotice.dismiss': {},
    'hangNotice.stopAll': {},
    'whatsNew.close': {},
    'knowledge.search': quiet,
    'knowledge.openAdd': quiet,
    'knowledge.cancelForm': quiet,
    'knowledge.create': once,
    'flows.arm': flow,
    'flows.disarm': flow,
    'flows.remove': flow,
    'flows.runNow': { ...once, ...flow, starts: true },
    // The run's own pill shows it in every window (FlowPills.tsx).
    'flows.stop': { ...flow, quiet: true, now: true },
    'flows.resumeLimit': flow,
    'flows.add': quiet,
    'flows.cancelForm': quiet,
    'flows.create': once,
    'flows.edit': { ...flow, quiet: true },
    'flows.save': flow,
    'flows.openEditor': { ids: (a) => [a.flowId, a.run], quiet: true },
    'flows.newFlow': { ...workspace, quiet: true },
    'flows.saveGraph': { ...once, ids: (a) => [a.workspaceId, a.flowId] },
    'hosting.addSite': { ...workspace, quiet: true },
    'hosting.cancelForm': quiet,
    'hosting.createSite': { ...once, ...workspace },
    'hosting.trustCertificate': {},
    'hosting.syncHosts': {},
    'hosting.setUpReach': {},
    'hosting.retryFrontDoor': {},
    'hosting.startSite': { ...site, starts: true },
    'hosting.stopSite': { ...site, now: true },
    'hosting.removeSite': site,
    'hosting.restartSite': { ...once, ...site, starts: true },
    'hosting.openSite': { ...site, quiet: true },
    'hosting.openInYourBrowser': { ids: (a) => ['siteId' in a ? a.siteId : a.host] },
    'hosting.editSite': { ...site, quiet: true },
    'hosting.updateSite': site,
    'hosting.restartProcess': { ...once, ...proc, starts: true },
    'hosting.stopProcess': { ...proc, now: true },
    'hosting.createProcess': { ...once, ...workspace },
    'hosting.runScheduledNow': { ...once, ...proc, starts: true },
    'hosting.enableSchedule': proc,
    'hosting.pauseSchedule': proc,
    'hosting.startProcess': { ...proc, starts: true },
    'hosting.removeProcess': proc,
    'hosting.openProcessLog': { ...proc, quiet: true },
    'hosting.closeProcessLog': quiet,
    'services.add': { ...workspace, quiet: true },
    'services.cancelForm': quiet,
    'services.create': { ...once, long: true },
    'services.setActive': { ids: (a) => [a.workspaceId, a.engine, a.version] },
    'services.use': { ids: (a) => [a.workspaceId, a.serviceId] },
    'services.detach': { ids: (a) => [a.workspaceId, a.serviceId] },
    'services.start': { ...service, long: true, starts: true },
    'services.startDocker': {},
    'services.stop': { ...service, now: true },
    'services.update': { ...once, ...service, long: true },
    'services.cancelUpdate': quiet,
    'services.remove': { ...once, ...service },
    'services.logs': { ...service, quiet: true },
    'services.hideLogs': quiet,
    'toolchain.check': { long: true },
    'toolchain.checkUpdates': { ids: (a) => [a.tool], long: true },
    'toolchain.stopCheck': { now: true },
    'toolchain.readVersions': { ids: (a) => [a.lang], long: true },
    'toolchain.update': { ...once, ids: (a) => [a.tool, a.version], long: true },
    'toolchain.install': { ...once, ...tool, long: true },
    // The line itself says which one it is: a file can hold two.
    'toolchain.composerAlias': { ids: (a) => [a.file, a.text] },
    'toolchain.login': tool,
    'toolchain.startDocker': { long: true },
    'toolchain.repairCli': { ...once, ...tool, long: true },
    'toolchain.repair': { ...once, long: true },
    'toolchain.installPhp': installs,
    'toolchain.installVcRuntime': installs,
    'toolchain.removePhp': removes,
    'toolchain.installNode': installs,
    'toolchain.removeNode': removes,
    'toolchain.installGo': installs,
    'toolchain.removeGo': removes,
    'toolchain.installPython': installs,
    'toolchain.removePython': removes,
    'toolchain.installDotnet': installs,
    'toolchain.removeDotnet': removes,
    'toolchain.installRust': installs,
    'toolchain.removeRust': removes,
    'toolchain.installRuby': installs,
    'toolchain.removeRuby': removes,
    'toolchain.installJava': installs,
    // Another browser of the same version is another install.
    'toolchain.installPlaywright': { ...once, long: true, ids: (a) => [a.version, ...(a.browsers ?? [])] },
    'toolchain.removeJava': removes,
    'toolchain.setDefault': { ids: (a) => [a.lang] },
    'toolchain.machinePath': {},
    'deck.answer': { ids: (a) => [a.item.id] },
    'deck.answerForm': { ids: (a) => [a.item.id] },
    'deck.dismiss': { ids: (a) => [a.item.id] },
    'deck.dismissStale': {},
    'deck.dismissOlder': {},
    'knowledge.add': once,
    'inbox.send': { ...once, ids: (a) => [a.to] },
    'inbox.markRead': { ids: (a) => [a.messageId], quiet: true },
    'inbox.thread': quiet,
    'inbox.search': quiet,
    'inbox.question': quiet,
    'inbox.markAllRead': {},
    'inbox.attachment': { ids: (a) => [a.attachmentId], quiet: true },
    'inbox.deleteThread': { ids: (a) => [a.key] },
    'settings.set': { ids: (a) => [a.key] },
    'settings.setSoundFile': { ids: (a) => [a.key] },
    'settings.reset': { ids: (a) => [a.key] },
    // The Genie Browser is this window's own.
    'browser.navigate': quiet,
    'browser.back': quiet,
    'browser.forward': quiet,
    'browser.reload': quiet,
    'remote.issuePin': { ...once, ids: (a) => [a.replaces] },
    'remote.answerPair': { ids: (a) => [a.id] },
    'remote.revokeDevice': { ids: (a) => [a.deviceId] },
    'remote.lock': { now: true },
    'remote.setMode': { ids: (a) => [a.label] },
    'remote.setAgentMail': { ids: (a) => [a.id] },
    'remote.unlock': {},
    'remote.askLock': quiet,
    'remote.restart': once,
    'remote.allowFirewall': {},
    'remote.removeFirewall': {},
    'remote.readFirewall': quiet,
    'tailscale.up': {},
    'tailscale.install': { ...once, long: true },
    'tailscale.refresh': quiet,
    'integrations.tynnSignIn': {},
    'integrations.tynnCode': {},
    'keyring.fix': { long: true },
    'keyring.cancel': { now: true },
    'integrations.tynnSignOut': {},
    'integrations.githubSignIn': {},
    'integrations.githubCancelSignIn': { now: true },
    'integrations.githubRefresh': {},
    'integrations.githubOpen': { ids: (a) => [a.target.page, 'installationId' in a.target ? a.target.installationId : null], quiet: true },
    'integrations.githubSignOut': {},
    'integrations.mcpRetry': {},
    'workspace.syncAgentFiles': workspace,
    'workspace.trust': workspace,
    'workspace.untrust': workspace,
    'plugins.setEnabled': { ids: (a) => [a.id] },
    'plugins.setNetworkAllowed': { ids: (a) => [a.id] },
} as const satisfies { readonly [K in Kind]: Press<K> };

type AnyPress = { readonly thing?: string; readonly starts?: true; readonly once?: true; readonly quiet?: true; readonly now?: true; readonly long?: true; readonly ids?: (action: FeatureAction) => readonly unknown[] };
const rowOf = (action: FeatureAction): AnyPress | null => (Object.hasOwn(FEATURE_PRESSES, action.kind) ? (FEATURE_PRESSES as unknown as Readonly<Record<string, AnyPress>>)[action.kind]! : null);
/** The longest an install, a download or a build stays listed. */
const LONG_MS = 60 * 60_000;

/** A setting, by its key: Save, Reset and a sound's file are the same work on it. */
export const pressOfSetting = (key: string): AtWork => ({ action: 'setting.save', of: markOf(key) });

/** Which press a feature action is, by its name on the list and what it is about: the same one, wherever its button is. */
export function pressOfFeature(action: FeatureAction): AtWork {
    if (action.kind === 'settings.set' || action.kind === 'settings.reset' || action.kind === 'settings.setSoundFile') return pressOfSetting(String(action.key));
    const row = rowOf(action);
    return { action: row?.once ? 'feature.once' : 'feature.act', of: row?.ids ? `${action.kind} ${markOf(...row.ids(action).map((id) => (id === null || id === undefined ? '' : String(id))))}` : action.kind };
}

/** What the host lists as under way, and for how long at most. `null`: nothing for the other windows, or not an action it knows. */
export function listedFeature(action: FeatureAction): { readonly work: AtWork; readonly most: number | undefined } | null {
    const row = rowOf(action);
    if (row === null || row.quiet) return null;
    // One that lacks what it is about is refused by whoever does it, in its own words.
    try { return { work: pressOfFeature(action), most: row.long ? LONG_MS : undefined }; } catch { return null; }
}

/** A stop or a cancel, which waits for nothing asked before it. */
export const goesFirst = (action: FeatureAction): boolean => rowOf(action)?.now === true;

/** What it stops, or what it asks something of: the same for both, so the second can wait for the first. `null`: neither, or it only looks. */
export function thingOf(action: FeatureAction): string | null {
    const row = rowOf(action);
    return row?.thing === undefined || (row.quiet && !row.now) ? null : `${row.thing} ${String(row.ids?.(action)[0])}`;
}

/** Whether it starts what it is about. */
export const isStart = (action: FeatureAction): boolean => rowOf(action)?.starts === true;
