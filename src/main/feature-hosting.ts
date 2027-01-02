import type { EngineStatusView } from '../core/engine-reconcile.js';
import { serviceFormDefaults } from '../core/forms.js';
import type { FeatureAction, FeatureData, HostedSite, ServiceAdding } from '../renderer/features.js';
import type { FeaturePorts, FeatureState } from './feature-ipc.js';
import type { HostingApi } from './hosting-host.js';
import type { HostedProcess } from './process-book.js';
import { ROW_LOG_LINES } from '../core/output-tail.js';
import { pageOnSite } from '../core/site-reach.js';
import type { SitePin } from './php-versions.js';
import { readySiteForYourBrowser, runReachSetup } from './site-reach-open.js';
import {
    createService, createSite, detachService, openSite, removeService, removeSite, restartSite, serviceLogs,
    setActiveService, siteDefaultsIn, siteEditTarget, siteLogs, startService, startSite, stopService, stopSite,
    updateService, updateSite, useService, type HostingServices,
} from './hosting-actions.js';

/** The hosting business surface genie-host's features read and act on (HostFeatures, over its own hosting stack). */
export interface HostingFeatureServices extends HostingServices, Pick<HostingApi,
    'dockerView' | 'externalFrontDoor' | 'hostingProblems' | 'trustCertificate' | 'syncHosts' | 'retryFrontDoor'> {
    trustSteps(): NonNullable<FeatureData['trust']>;
    leavingOut?(): NonNullable<FeatureData['leavingOut']>;
    workspaceVisible(workspaceId: string): boolean;
}

export type HostingFeaturePorts = Pick<FeaturePorts, 'processes' | 'processScheduler' | 'openInBrowser'
    | 'engineStatusWaitMs' | 'onEngineStatusesLate'> & {
    readonly toolchain?: Pick<NonNullable<FeaturePorts['toolchain']>, 'php'>;
    /** The person's normal browser, in the window that asked (Tynn #1103): "Open in your browser" ends there. */
    readonly openExternal?: (url: string) => Promise<void>;
};

/** How much of a process's log rides each snapshot: the end of it (core/output-tail.ts). All of it is the Log button's. */
export { ROW_LOG_LINES } from '../core/output-tail.js';

/** Each site with the end of its processes' output — the same read as the agents' `sites logs` (hosting-actions.ts). */
function sitesWithLogs(services: HostingFeatureServices): HostedSite[] {
    return services.sites.list().map((site) => {
        const logs = siteLogs(services, site.id, ROW_LOG_LINES).filter((l) => l.lines > 0);
        return logs.length > 0 ? { ...site, logs } : site;
    });
}

function withLogTails(services: HostingFeatureServices, rows: readonly HostedProcess[]): HostedProcess[] {
    return rows.map((row) => {
        // A row this Genie never ran keeps what the book put on it: the output earlier Genies kept (Tynn #860).
        const log = services.supervisor.readLog(row.id, ROW_LOG_LINES);
        return log && log.lines > 0 ? { ...row, log } : row;
    });
}

/** The process log the person opened (Tynn #860): read whole from the host at every snapshot, so it follows the output. */
async function openProcessLog(state: FeatureState, ports: HostingFeaturePorts): Promise<Record<string, never> | { processLog: NonNullable<NonNullable<FeatureData['hosting']>['processLog']> }> {
    const id = state.processLogOpen ?? null;
    if (id === null || !ports.processes) return {};
    const log = await ports.processes.log(id);
    return { processLog: { processId: id, ...(log ?? { text: '', lines: 0, dropped: 0 }) } };
}

/**
 * A SNAPSHOT NEVER WAITS ON A SLOW DOCKER FOR LONG (genie#1393). Every snapshot (a click's answer, every push) read the
 * engines' statuses from Docker first: `docker version`, then one `docker container inspect` per engine, each allowed
 * 20 s. So the Hosting tab's state, built before that read, reached the window only when Docker answered, slowest exactly
 * when Genie has just started a dozen sites and every supervisor transition asked for another snapshot. Now: one read at
 * a time (a snapshot asked for while one is in flight joins it), and a snapshot waits at most this long for it before it
 * goes out with the LAST read Docker gave; when the read lands, `onEngineStatusesLate` asks for a fresh push.
 *
 * A quarter of a second (Tynn #1629). It was one and a half, and on a machine whose Docker takes one to two seconds for each answer nearly
 * every picture waited that long: of 5,238 that took over a second in two days, 4,815 took between 1 and 2 s.
 */
export const ENGINE_STATUS_WAIT_MS = 250;

/** One look at Docker, and what Genie knew when it began. */
interface EngineRead {
    readonly nth: number;
    /** Each engine's change mark then (service-registry.ts `changeMark`): what is said of it counts while the mark is the same. */
    readonly marks: ReadonlyMap<string, number | null>;
    /** Docker was down then, or still when it landed: that it does not run says nothing any more once it has started. */
    down: boolean;
    views: ReadonlyMap<string, EngineStatusView>;
    /** It is through, and `views` are what it said. */
    readonly landed: Promise<void>;
}
const engineReads = new WeakMap<object, { nth: number; newest?: EngineRead; last?: EngineRead }>();

const DOCKER_READING = 'Docker has started. Genie is reading this service’s state.';
const STATE_READING = 'Genie is reading this service’s state.';

/**
 * WHAT THE ROWS SAY NOW (Tynn #1629): the registry's own engines, each with what Docker said last of it. An engine that Genie is
 * changing, or has changed since that look began, or that is new since, is being read; one that was removed has no row, whatever the look says.
 */
function engineRows(services: HostingFeatureServices, last: EngineRead): EngineStatusView[] {
    const started = last.down && services.dockerView() === null;
    return services.engines.list().map((instance): EngineStatusView => {
        const said = last.views.get(instance.id);
        if (said === undefined) return { instance, status: 'reading', note: STATE_READING };
        if (said.status === 'docker-not-running') return started ? { instance, status: 'reading', note: DOCKER_READING } : { ...said, instance };
        const mark = services.engines.changeMark(instance.id);
        if (mark === null || mark !== last.marks.get(instance.id)) return { instance, status: 'reading', note: STATE_READING, before: said.status };
        return { ...said, instance };
    });
}

/** Whether a picture may wait for this look: nothing it was asked about has changed, or come, since it began. */
function stillCounts(services: HostingFeatureServices, read: EngineRead): boolean {
    if (read.down && services.dockerView() === null) return false;
    return services.engines.list().every((i) => {
        const mark = services.engines.changeMark(i.id);
        // Being changed at this moment: no look says how that ends. The change's end asks for one (`onChanging`).
        return mark === null ? read.marks.has(i.id) : read.marks.get(i.id) === mark;
    });
}

async function engineStatusesWithin(services: HostingFeatureServices, ports: HostingFeaturePorts): Promise<EngineStatusView[]> {
    let entry = engineReads.get(services);
    if (!entry) { entry = { nth: 0 }; engineReads.set(services, entry); }
    const e = entry;
    const look = (): EngineRead => {
        e.nth += 1;
        const marks = new Map(services.engines.list().map((i) => [i.id, services.engines.changeMark(i.id)] as const)), down = services.dockerView() !== null;
        const read: EngineRead = { nth: e.nth, marks, down, views: new Map(), landed: services.engineStatuses().then((views) => {
            // Of one that was being changed when the look began it says something halfway: what it was before stands.
            read.views = new Map(views.map((v) => [v.instance.id, (marks.get(v.instance.id) === null ? e.last?.views.get(v.instance.id) : undefined) ?? v]));
            read.down = down || services.dockerView() !== null;
            if (e.last === undefined || e.last.nth < read.nth) e.last = read;
        }).finally(() => { if (e.newest === read) delete e.newest; }) };
        return read;
    };
    const read = e.newest && stillCounts(services, e.newest) ? e.newest : (e.newest = look());
    if (e.last === undefined) { await read.landed; return engineRows(services, e.last ?? read); }
    const late = Symbol('late');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = await Promise.race([read.landed.catch(() => late), new Promise<typeof late>((r) => { timer = setTimeout(() => r(late), ports.engineStatusWaitMs ?? ENGINE_STATUS_WAIT_MS); })]);
    clearTimeout(timer);
    const shown = engineRows(services, e.last);
    // Only when Docker's answer CHANGES what was shown: a push builds a snapshot, which reads Docker again, so a Docker
    // that is merely slow would otherwise push forever.
    if (first === late) read.landed.then(() => { if (JSON.stringify(engineRows(services, e.last!)) !== JSON.stringify(shown)) ports.onEngineStatusesLate?.(); }, () => {});
    return shown;
}

/** Every site's PHP pin — what the PHP versions list shows as "used by" and a removal is refused against. */
export function sitePins(services: Pick<HostingFeatureServices, 'sites'>): SitePin[] {
    return services.sites.list().flatMap((s) => (s.serve?.mode === 'php' && s.serve.version ? [{ host: s.host, pin: s.serve.version }] : []));
}

/** The Add-a-site form's PHP version choices: the versions Genie manages, newest first (none wired = no choices, the PATH PHP). */
async function phpChoices(services: HostingFeatureServices, ports: HostingFeaturePorts): Promise<{ phpVersions?: string[] }> {
    const php = ports.toolchain?.php;
    if (!php) return {};
    return { phpVersions: (await php.list(sitePins(services))).managed.map((m) => m.version) };
}

/** Owned hosting facts plus the requesting view's forms and log selection. No extra store or OS graph. */
export async function hostingFeatureSnapshot(services: HostingFeatureServices, state: FeatureState, ports: HostingFeaturePorts = {},
    timed: <T>(part: string, work: () => Promise<T>) => Promise<T> = (_part, work) => work(),
): Promise<Pick<FeatureData, 'trust' | 'leavingOut' | 'hosting' | 'services' | 'browser'>> {
    return {
        trust: services.trustSteps(),
        leavingOut: services.leavingOut?.() ?? [],
        // Stopped kept processes remain listed, with the supervisor's bounded output tail.
        hosting: { sites: sitesWithLogs(services), processes: withLogTails(services, ports.processes ? ports.processes.list().filter((p) => services.workspaceVisible(p.workspaceId)) : []), adding: state.siteAdding ?? null, editing: state.siteEditing ?? null, frontDoor: services.externalFrontDoor, problems: services.hostingProblems(), ...(await openProcessLog(state, ports)) },
        // The first status read is real; a later slow read uses the last answer until its change invalidates it.
        services: { instances: await timed('engines', () => engineStatusesWithin(services, ports)), ...(services.dockerView() !== null ? { docker: services.dockerView() } : {}), adding: state.serviceAdding ?? null, logs: state.serviceLogs ?? null, ...(state.serviceUpdating !== undefined ? { updating: state.serviceUpdating } : {}) },
        browser: { url: state.browserUrl ?? null, routes: services.routes(), canGoBack: state.browserCanGoBack ?? false, canGoForward: state.browserCanGoForward ?? false, ...(state.browserHandedOff ? { handedOff: state.browserHandedOff } : {}) },
    };
}

/** Apply this group through the existing hosting actions, as the person; unknown families are left to their owner. */
export async function applyHostingFeatureAction(services: HostingFeatureServices, action: FeatureAction, state: FeatureState, next: FeatureState, ports: HostingFeaturePorts = {}): Promise<boolean> {
    switch (action.kind) {
        case 'hosting.addSite':
            // Named Genie 1's way, `<folder>.<workspace>` — the agents' `sites add` and `detect` get the same defaults.
            next.siteAdding = { workspaceId: action.workspaceId, repoPath: action.repoPath, defaults: await siteDefaultsIn(services, action.workspaceId, action.repoPath), problems: [], ...(await phpChoices(services, ports)) };
            next.siteEditing = null;
            break;
        case 'hosting.cancelForm':
            next.siteAdding = null;
            next.siteEditing = null;
            break;
        case 'hosting.editSite': {
            // The form opens on the site as it is declared now; a site that cannot be edited says why (thrown).
            const target = siteEditTarget(services, action.siteId);
            // The PHP version choices Add offers, so the form shows the site's pin and saving it never drops it.
            next.siteEditing = { siteId: action.siteId, host: target.site.host, defaults: target.form, problems: [], ...(await phpChoices(services, ports)) };
            next.siteAdding = null;
            break;
        }
        case 'hosting.updateSite': {
            // The same call an agent's `sites update` makes (hosting-actions.ts): the Add form's validation, one envelope write.
            const r = await updateSite(services, { siteId: action.siteId, form: action.form, person: true });
            if (r.kind === 'problems') {
                const open = state.siteEditing ?? { siteId: action.siteId, host: services.sites.get(action.siteId)?.host ?? action.siteId, defaults: action.form, problems: [], ...(await phpChoices(services, ports)) };
                next.siteEditing = { ...open, defaults: action.form, problems: r.problems };
                break;
            }
            next.siteEditing = null;
            break;
        }
        case 'hosting.restartSite':
            // The same call an agent's `sites restart` makes: stopped and started again, and a remembered Stop lifted.
            await restartSite(services, action.siteId, { person: true });
            break;
        case 'hosting.openSite': {
            // The same call an agent's `sites open` makes: checked against the front door's routes, then shown in Genie's browser.
            if (!ports.openInBrowser) throw new Error('this Genie has no browser to open a site in');
            next.browserUrl = (await openSite(services, action.siteId, ports.openInBrowser)).url;
            break;
        }
        case 'hosting.openInYourBrowser': {
            // Tynn #1103: the #743 setup when one is due (one prompt, also after a Not now), then the person's own browser.
            // Refused before anything is asked when there is no window here to open it in.
            if (!ports.openExternal) throw new Error('opening a site in your browser needs Genie’s window on this machine: open Genie there');
            const host = 'siteId' in action ? services.sites.get(action.siteId)?.host : action.host;
            if (host === undefined) throw new Error(`no site ${'siteId' in action ? action.siteId : ''}`);
            const url = await readySiteForYourBrowser({
                hosts: () => services.sites.list().map((s) => s.host),
                frontDoor: () => services.externalFrontDoor,
                trustCertificate: () => services.trustCertificate(),
                syncHosts: () => services.syncHosts(),
            }, host);
            await ports.openExternal(pageOnSite(url, action.page));
            break;
        }
        case 'hosting.createSite': {
            // The same call an agent's `sites add` makes (hosting-actions.ts): one validation, one env, one envelope write.
            const r = await createSite(services, { workspaceId: action.workspaceId, repoPath: action.repoPath, form: action.form });
            if (r.kind === 'problems') {
                // A refused submit is DATA for the form: shown beside the fields, where it was caused.
                const open = state.siteAdding ?? { workspaceId: action.workspaceId, repoPath: action.repoPath, defaults: await siteDefaultsIn(services, action.workspaceId, action.repoPath), problems: [] };
                next.siteAdding = { ...open, problems: r.problems };
                break;
            }
            next.siteAdding = null;
            break;
        }
        case 'hosting.trustCertificate': {
            const r = await services.trustCertificate();
            if (!r.ok) throw new Error(r.reason);
            break;
        }
        case 'hosting.syncHosts':
            await services.syncHosts();
            break;
        case 'hosting.setUpReach':
            // Hosting's notice (Tynn #1103): the same one prompt as Open in your browser; a decline is a refusal with why.
            await runReachSetup({ trustCertificate: () => services.trustCertificate(), syncHosts: () => services.syncHosts() });
            break;
        case 'hosting.retryFrontDoor':
            // The person's Try again on a front door whose port another process held: asked again; started when free.
            await services.retryFrontDoor();
            break;
        case 'hosting.startSite':
            // The person's Start: serves a listed site that is not running, and lifts a remembered Stop.
            await startSite(services, action.siteId, { person: true });
            break;
        case 'hosting.stopSite':
            // The person's Stop, remembered on this machine: the next launch leaves it down.
            await stopSite(services, action.siteId);
            break;
        case 'hosting.removeSite':
            // Removed from the workspace's envelope too, so it does not come back on the next launch.
            await removeSite(services, action.siteId);
            break;
        // A process the person keeps goes through the book, so their start/stop is written down and
        // holds through a restart; a site's or the front door's process is the supervisor's alone.
        case 'hosting.restartProcess':
            if (ports.processes?.owns(action.processId)) await ports.processes.restart(action.processId);
            else if (!services.supervisor.restart(action.processId)) throw new Error(`no process ${action.processId}`);
            break;
        case 'hosting.stopProcess':
            if (ports.processes?.owns(action.processId)) await ports.processes.stop(action.processId);
            else if (!services.supervisor.stop(action.processId)) throw new Error(`no process ${action.processId}`);
            break;
        case 'hosting.createProcess': {
            const book = ports.processes;
            if (!book) throw new Error('no process book is wired into this Genie; a background process cannot be kept');
            // With a schedule it is a SCHEDULED TASK (genie#1204, Genie 1's form): kept, enabled, fired by its schedule.
            const cron = action.schedule?.trim();
            await book.create({ workspaceId: action.workspaceId, workspacePath: action.workspacePath, name: action.name, command: action.command, folder: action.folder, restart: action.restart, ...(cron ? { schedule: { cron, kind: 'command' as const }, enabled: true } : {}) });
            break;
        }
        case 'hosting.runScheduledNow': {
            if (!ports.processes?.owns(action.processId)) throw new Error(`no scheduled task ${action.processId} that you keep`);
            if (!ports.processScheduler) throw new Error('this Genie runs no scheduled tasks');
            await ports.processScheduler.runNow(action.processId);
            break;
        }
        case 'hosting.enableSchedule':
            if (!ports.processes?.owns(action.processId)) throw new Error(`no scheduled task ${action.processId} that you keep`);
            await ports.processes.enableSchedule(action.processId);
            break;
        case 'hosting.pauseSchedule':
            if (!ports.processes?.owns(action.processId)) throw new Error(`no scheduled task ${action.processId} that you keep`);
            await ports.processes.pauseSchedule(action.processId);
            break;
        case 'hosting.startProcess':
            if (!ports.processes?.owns(action.processId)) throw new Error(`no background process ${action.processId} that you keep`);
            await ports.processes.start(action.processId);
            break;
        case 'hosting.openProcessLog':
            // Tynn #860: any process in the list, kept or a site's; its whole log rides the snapshot until it is closed.
            next.processLogOpen = action.processId;
            break;
        case 'hosting.closeProcessLog':
            next.processLogOpen = null;
            break;
        case 'hosting.removeProcess':
            if (state.processLogOpen === action.processId) next.processLogOpen = null;
            // A site's process goes with its site; only one the person keeps is removed here.
            if (!ports.processes?.owns(action.processId)) throw new Error(`no background process ${action.processId} that you keep; a site's process is removed with its site`);
            await ports.processes.remove(action.processId);
            break;
        case 'services.add':
            next.serviceAdding = { workspaceId: action.workspaceId, defaults: serviceFormDefaults({ workspaceId: action.workspaceId }), problems: [], consent: null };
            break;
        case 'services.cancelForm':
            next.serviceAdding = null;
            break;
        case 'services.create': {
            const open: ServiceAdding = state.serviceAdding ?? { workspaceId: action.form.workspaceId, defaults: action.form, problems: [], consent: null };
            // The same call an agent's `services add` makes (hosting-actions.ts); for an agent, the person's approval is the consent.
            const r = await createService(services, action.form, action.consent);
            if (r.kind === 'problems') {
                next.serviceAdding = { ...open, problems: r.problems, consent: null };
                break;
            }
            if (r.kind === 'needs-consent') {
                // The pull is a download the person should know about: the form stays open, ASKING, with the image named.
                next.serviceAdding = { ...open, problems: [], consent: { image: r.image, note: r.note, form: action.form } };
                break;
            }
            next.serviceAdding = null;
            break;
        }
        case 'services.setActive':
            await setActiveService(services, action.workspaceId, action.engine, action.version);
            break;
        case 'services.use':
            // The PERSON's choice, from the Services tab: no approval (an agent's `use` waits for this person's).
            await useService(services, action.workspaceId, action.serviceId);
            break;
        case 'services.detach':
            await detachService(services, action.workspaceId, action.serviceId);
            break;
        case 'services.startDocker':
            // Minutes, on a cold machine: it runs on, and the tab shows it (`services.docker`).
            void services.startDocker().catch(() => undefined);
            break;
        case 'services.start':
            await startService(services, action.serviceId);
            break;
        case 'services.stop':
            await stopService(services, action.serviceId);
            break;
        case 'services.update': {
            const previous = state.serviceUpdating?.serviceId === action.serviceId ? state.serviceUpdating : null;
            const r = await updateService(services, action.serviceId, { ...action, ...(previous ? { expectedImage: previous.image, approvedDependents: previous.dependents } : {}) });
            next.serviceUpdating = r.kind === 'needs-consent' ? r : null;
            break;
        }
        case 'services.cancelUpdate':
            next.serviceUpdating = null;
            break;
        case 'services.remove':
            // A delete-data acts for `workspaceId` (the Services tab sends the engine's sole data holder, core/service-tenancy.ts);
            // refused, with the other holders named, while anyone else keeps data in it.
            await removeService(services, action.serviceId, { deleteData: action.deleteData, ...(action.workspaceId ? { workspaceId: action.workspaceId } : {}) });
            if (state.serviceLogs?.serviceId === action.serviceId) next.serviceLogs = null;
            break;
        case 'services.logs':
            // Read when asked — never on every snapshot: `docker logs` is a call per engine, and a log is looked at, not watched.
            next.serviceLogs = { serviceId: action.serviceId, ...(await serviceLogs(services, action.serviceId, action.tail)) };
            break;
        case 'services.hideLogs':
            next.serviceLogs = null;
            break;
        default: return false;
    }
    return true;
}
