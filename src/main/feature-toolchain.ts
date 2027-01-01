import { DEFAULT_LANGS, LANG_LABEL, type DefaultLang } from '../core/toolchain-defaults.js';
import { patchWords, removedWords, type PatchOutcome } from '../core/patch-line.js';
import { COULD_NOT_LOOK, updateTarget, type RepairOutcome, type ToolStatus } from '../core/toolchain.js';
import { updateRisk } from '../core/toolchain-risk.js';
import { DOCKER_DAEMON_WORDS } from '../core/docker-engine.js';
import type { FeatureAction, ToolchainRefusal, ToolchainSection } from '../renderer/features.js';
import type { FeaturePorts, FeatureState } from './feature-ipc.js';
import { sitePins, type HostingFeatureServices } from './feature-hosting.js';
import { TakenBack } from './work-lanes.js';
import type { SitePin } from './php-versions.js';
import { vcRuntimeOutcomeText } from '../core/php-versions.js';
import { shouldCheckUpdates } from '../core/toolchain-indexes.js';
import type { InstallOutcome } from './toolchain-ops.js';
import type { SystemUpdateOffer } from '../core/pacman.js';

/** Existing owners used to restart affected work, without constructing a second supervisor. */
export type ToolchainFeatureServices = Pick<HostingFeatureServices, 'sites' | 'supervisor'>;

/** The Toolchain section: the scan, plus each further fact only when there is one (never an empty placeholder). */
export function toolchainSection(state: FeatureState): ToolchainSection | null {
    if (state.toolStatuses === null) return null;
    return {
        tools: state.toolStatuses,
        checkedAt: state.toolchainCheckedAt ?? null,
        ...(state.toolchainInstalls ? { installs: state.toolchainInstalls } : {}),
        ...(state.toolchainBusy ? { busy: state.toolchainBusy } : {}),
        ...(state.toolchainFindings ? { findings: state.toolchainFindings } : {}),
        ...(typeof state.toolchainRepairedAt === 'number' ? { repairedAt: state.toolchainRepairedAt } : {}),
        ...(state.toolchainWarning ? { warning: state.toolchainWarning } : {}),
        ...(state.toolchainUpdating ? { updating: state.toolchainUpdating } : {}),
        ...(state.toolchainRunning ? { running: state.toolchainRunning } : {}),
        ...(state.toolchainUpdated ? { updated: state.toolchainUpdated } : {}),
        ...(state.toolchainResult ? { result: state.toolchainResult } : {}),
        ...(state.toolchainCheckRun ? { checkRun: state.toolchainCheckRun } : {}),
        ...(state.toolchainRefusals && state.toolchainRefusals.length > 0 ? { refusals: state.toolchainRefusals } : {}),
        ...(state.toolchainKept && Object.keys(state.toolchainKept).length > 0 ? { kept: state.toolchainKept } : {}),
        ...(state.toolchainPatches ? { patches: state.toolchainPatches } : {}),
        ...(state.toolchainPhp ? { php: state.toolchainPhp } : {}),
        ...(state.toolchainNode ? { node: state.toolchainNode } : {}),
        ...(state.toolchainGo ? { go: state.toolchainGo } : {}),
        ...(state.toolchainPython ? { python: state.toolchainPython } : {}),
        ...(state.toolchainDotnet ? { dotnet: state.toolchainDotnet } : {}),
        ...(state.toolchainRust ? { rust: state.toolchainRust } : {}),
        ...(state.toolchainRuby ? { ruby: state.toolchainRuby } : {}),
        ...(state.toolchainJava ? { java: state.toolchainJava } : {}),
        ...(state.toolchainPlaywright ? { playwright: state.toolchainPlaywright } : {}),
        ...(state.toolchainDefaults ? { defaults: state.toolchainDefaults } : {}),
        ...(state.toolchainMachinePath ? { machinePath: state.toolchainMachinePath } : {}),
        ...(state.toolchainComposer ? { composer: state.toolchainComposer } : {}),
    };
}

/** What main keeps of a toolchain action's answer for the next snapshot (the inverse of `toolchainSection`). */
export function toolchainStateFrom(section: ToolchainSection | null): Partial<FeatureState> {
    return {
        toolStatuses: section?.tools ?? null,
        toolchainCheckedAt: section?.checkedAt ?? null,
        toolchainInstalls: section?.installs ?? null,
        toolchainFindings: section?.findings ?? null,
        toolchainRepairedAt: section?.repairedAt ?? null,
        toolchainWarning: section?.warning ?? null,
        toolchainUpdating: null,
        toolchainRunning: null,
        toolchainUpdated: section?.updated ?? null,
        toolchainResult: section?.result ?? null,
        toolchainCheckRun: section?.checkRun ?? null,
        toolchainRefusals: section?.refusals ?? null,
        toolchainKept: section?.kept ?? null,
        toolchainPatches: section?.patches ?? null,
        toolchainPhp: section?.php ?? null,
        toolchainNode: section?.node ?? null,
        toolchainGo: section?.go ?? null,
        toolchainPython: section?.python ?? null,
        toolchainDotnet: section?.dotnet ?? null,
        toolchainRust: section?.rust ?? null,
        toolchainRuby: section?.ruby ?? null,
        toolchainJava: section?.java ?? null,
        toolchainPlaywright: section?.playwright ?? null,
        toolchainDefaults: section?.defaults ?? null,
        toolchainMachinePath: section?.machinePath ?? null,
        toolchainComposer: section?.composer ?? null,
    };
}

type ToolchainPort = NonNullable<FeaturePorts['toolchain']>;

/**
 * THE FIRST PHP ON A MACHINE WITH NONE IS THE DEFAULT (Tynn #1066). A fresh Windows VM: four PHPs installed, and the
 * panel still chose "System · none on this machine" and said sites could not start. When there is no default and no
 * system PHP, the version just installed becomes what `php` means; a person's own PHP on PATH is never taken over.
 */
async function phpDefaultWhenNone(next: FeatureState, tc: ToolchainPort, version: string, scan = false): Promise<void> {
    if (!tc.defaults || next.toolchainPhp?.system !== null) return;
    if ((tc.defaults.list()['php'] ?? null) !== null) return;
    // A scan waits for nobody (Tynn #1369): an install under way sets it itself.
    if (scan && tc.defaults.free?.('php') === false) return;
    const set = await tc.defaults.set('php', version);
    if (set.kind !== 'refused') next.toolchainDefaults = tc.defaults.list();
}

/** Re-probe every tool (the snapshot shows the MEASURED state, never a command's word) and how each missing one would install. */
export async function rescanToolchain(next: FeatureState, tc: ToolchainPort, pins: readonly SitePin[] = []): Promise<void> {
    // Asks npm which Playwright is newest: beside the rest, never before it (Tynn #984).
    const playwright = tc.playwright?.list();
    playwright?.catch(() => undefined);
    // All languages at once: each asks a program of this machine (Tynn #984).
    await Promise.all(DEFAULT_LANGS.map((lang) => readLanguage(next, tc, lang, pins)));
    // Genie's PHPs on disk and no default (a seeded machine, an older Genie's installs): the newest is the default —
    // the first-install rule (Tynn #1066), so a listed PHP is never "not installed" to the sites.
    const newest = tc.php ? next.toolchainPhp?.managed[0]?.version : undefined;
    if (newest) await phpDefaultWhenNone(next, tc, newest, true);
    if (tc.defaults) next.toolchainDefaults = tc.defaults.list();
    if (tc.older) next.toolchainKept = tc.older.kept();
    const patches = lookAtPatches(next, tc, DEFAULT_LANGS);
    if (tc.machinePath) next.toolchainMachinePath = await tc.machinePath.status();
    if (tc.composer) next.toolchainComposer = await tc.composer.view();
    const before = next.toolStatuses ?? [];
    // One that has not answered yet keeps what was known of it.
    const tools = (await tc.probe()).map((t) => { const known = t.checking ? before.find((b) => b.tool === t.tool) : undefined; return known ? { ...known, checking: true as const } : t; });
    if (playwright) next.toolchainPlaywright = await playwright;
    await patches;
    next.toolStatuses = tools;
    next.toolchainCheckedAt = tc.now();
    if (tc.preview) {
        const missing = tools.filter((t) => t.tone === 'not-installed');
        next.toolchainInstalls = Object.fromEntries(await Promise.all(missing.map(async (t) => [t.tool, await tc.preview!(t.tool)] as const)));
    }
}

/** Read one language's list again. */
async function readLanguage(next: FeatureState, tc: ToolchainPort, lang: DefaultLang, pins: readonly SitePin[]): Promise<void> {
    switch (lang) {
        case 'php': if (tc.php) next.toolchainPhp = await tc.php.list(pins); return;
        case 'node': if (tc.node) next.toolchainNode = await tc.node.list(); return;
        case 'go': if (tc.go) next.toolchainGo = await tc.go.list(); return;
        case 'python': if (tc.python) next.toolchainPython = await tc.python.list(); return;
        case 'dotnet': if (tc.dotnet) next.toolchainDotnet = await tc.dotnet.list(); return;
        case 'rust': if (tc.rust) next.toolchainRust = await tc.rust.list(); return;
        case 'ruby': if (tc.ruby) next.toolchainRuby = await tc.ruby.list(); return;
        case 'java': if (tc.java) next.toolchainJava = await tc.java.list(); return;
    }
}

/** Everything the Toolchain shows of these languages, read again: their lists, the defaults, why an older patch is kept. */
export async function readLanguages(next: FeatureState, tc: ToolchainPort, langs: readonly DefaultLang[], pins: readonly SitePin[]): Promise<void> {
    for (const lang of langs) await readLanguage(next, tc, lang, pins);
    if (tc.defaults) next.toolchainDefaults = tc.defaults.list();
    if (tc.older) next.toolchainKept = tc.older.kept();
    await lookAtPatches(next, tc, langs);
}

/** What each of these languages' pages says of its older patches, looked at again (Tynn #1780). */
async function lookAtPatches(next: FeatureState, tc: ToolchainPort, langs: readonly DefaultLang[]): Promise<void> {
    const look = tc.older?.look;
    if (!look) return;
    // A look that fails leaves what was known.
    const read = await Promise.all(langs.map((lang) => look(lang).then((view) => [[lang, view] as const], () => [])));
    next.toolchainPatches = { ...next.toolchainPatches, ...Object.fromEntries(read.flat()) };
}

/** The Remove of one version asks what the button for the older ones asks, right before (Tynn #1780). Held: the reason is said and its row read again. */
async function heldBack(next: FeatureState, tc: ToolchainPort, lang: DefaultLang, { version, anyway }: { readonly version: string; readonly anyway?: true }): Promise<boolean> {
    const why = await tc.older?.holds?.(lang, version, anyway === true) ?? null;
    if (why === null) return false;
    refuse(next, lang, why, version);
    await lookAtPatches(next, tc, [lang]);
    return true;
}

/** The languages an outcome changed something of, or has a reason to show for. */
export const langsOf = (outcomes: readonly PatchOutcome[]): DefaultLang[] => DEFAULT_LANGS.filter((lang) => outcomes.some((o) => o.lang === lang));

/**
 * THE NEW PATCH TAKES THE OLDER ONE'S PLACE (Tynn #1237), said in the action's result; or on the version's row when the new one did
 * not serve and was taken away again. Answers what it came to.
 */
async function takeOlderAway(next: FeatureState, tc: ToolchainPort, lang: DefaultLang, installed: string, replaces: string, pins: () => readonly SitePin[]): Promise<PatchOutcome[]> {
    if (!tc.older) return [];
    const outcomes = await tc.older.replace(lang, installed, replaces);
    const words = patchWords(LANG_LABEL[lang], outcomes);
    if (outcomes.some((o) => o.failed)) {
        next.toolchainResult = null;
        refuse(next, lang, words, installed);
    } else if (words !== '') next.toolchainResult = [next.toolchainResult, words].filter(Boolean).join(' ');
    await readLanguages(next, tc, [lang], pins());
    return outcomes;
}

/**
 * THE ROWS AN ACTION CHANGED THE INSTALLED VERSION OF (Tynn #1130): a version installed or removed beside the others, or
 * another made the default, changes what `<lang>` answers, so its row is read again. Without it the row kept the last full
 * scan: the launcher read "PHP 8.4.28" with 8.4.29 installed and the default moved to it.
 */
const ROWS_OF_LANG: Readonly<Record<string, readonly string[]>> = { php: ['php'], node: ['node', 'npm'], python: ['python'], go: ['go'], rust: ['rustc', 'cargo'] };
export const rowsOfLang = (lang: DefaultLang): readonly string[] => (Object.hasOwn(ROWS_OF_LANG, lang) ? ROWS_OF_LANG[lang]! : []);
function rowsChangedBy(action: FeatureAction): readonly string[] {
    switch (action.kind) {
        case 'toolchain.setDefault': return ROWS_OF_LANG[action.lang] ?? [];
        case 'toolchain.installPhp': case 'toolchain.removePhp': case 'toolchain.installVcRuntime': return ROWS_OF_LANG['php']!;
        case 'toolchain.installNode': case 'toolchain.removeNode': return ROWS_OF_LANG['node']!;
        case 'toolchain.installPython': case 'toolchain.removePython': return ROWS_OF_LANG['python']!;
        case 'toolchain.installGo': case 'toolchain.removeGo': return ROWS_OF_LANG['go']!;
        case 'toolchain.installRust': case 'toolchain.removeRust': return ROWS_OF_LANG['rust']!;
        case 'toolchain.readVersions': return rowsOfLang(action.lang);
        default: return [];
    }
}

/** Read these rows again, one tool at a time (`probeTool`), into the scan the snapshot shows. A row never scanned stays so. */
export async function reprobeRows(next: FeatureState, tc: ToolchainPort | undefined, tools: readonly string[]): Promise<void> {
    if (!tc?.probeTool || next.toolStatuses === null) return;
    for (const tool of tools) {
        if (!next.toolStatuses.some((t) => t.tool === tool)) continue;
        try {
            const fresh = await tc.probeTool(tool);
            next.toolStatuses = next.toolStatuses.map((t) => (t.tool === tool ? fresh : t));
        } catch {
            // That tool's row keeps its last reading; the next scan reads it.
        }
    }
}

/** Which tool, and which version of it, a piece of work is about. `null`: none, or it is over at once. */
export function toolOfAction(action: FeatureAction): { tool: string; version?: string } | null {
    switch (action.kind) {
        case 'toolchain.update': return { tool: action.tool, ...(action.version ? { version: action.version } : {}) };
        case 'toolchain.install': case 'toolchain.repairCli': return { tool: action.tool };
        case 'toolchain.startDocker': return { tool: 'docker' };
        case 'toolchain.installPlaywright': return { tool: 'playwright', version: action.version ?? 'latest' };
        case 'toolchain.installVcRuntime': return { tool: 'php', version: action.version };
        case 'toolchain.removeOlder': return { tool: action.lang };
        default: {
            const lang = /^toolchain\.(?:install|remove)(\w+)$/.exec(action.kind)?.[1];
            return lang !== undefined && 'version' in action && typeof action.version === 'string' ? { tool: lang.toLowerCase(), version: action.version } : null;
        }
    }
}

const sameRow = (r: ToolchainRefusal, tool: string, version: string | undefined): boolean => r.tool === tool && r.version === version;

/** A row's next action starts clean: its old refusal goes; every other row's stays. */
export function clearRefusal(next: FeatureState, tool: string, version?: string): void {
    next.toolchainRefusals = (next.toolchainRefusals ?? []).filter((r) => !sameRow(r, tool, version));
}

/**
 * Say a refused or failed toolchain action ON ITS ROW, verbatim. It used to be thrown, which the renderer could put
 * nowhere but its console: the person clicked Update and nothing happened, with no word of who was busy.
 */
export function refuse(next: FeatureState, tool: string, reason: string, version?: string, retry?: string, systemUpdate?: SystemUpdateOffer): void {
    clearRefusal(next, tool, version);
    next.toolchainRefusals = [...(next.toolchainRefusals ?? []), { tool, reason, ...(version !== undefined ? { version } : {}), ...(retry !== undefined ? { retry } : {}), ...(systemUpdate !== undefined ? { systemUpdate } : {}) }];
}

/** The defaults as they are now: what is refused because of one is refused beside a page that shows it (Tynn #1285). */
function heardDefaults(next: FeatureState, ports: Pick<FeaturePorts, 'toolchain'>): void {
    const defaults = ports.toolchain?.defaults;
    if (defaults) next.toolchainDefaults = defaults.list();
}

const LABELS: Readonly<Record<string, string>> = { php: 'PHP', node: 'Node', python: 'Python', go: 'Go', 'claude-code': 'Claude Code', codex: 'Codex', 'aws-cli': 'AWS CLI', gcloud: 'Google Cloud CLI', 'azure-cli': 'Azure CLI' };
/** The provider whose agents run each agent CLI (Tynn #1067's drain). */
const CLI_PROVIDER: Readonly<Record<string, string>> = { 'claude-code': 'claude', codex: 'codex' };

/**
 * AFTER AN UPDATE (genie#1306; Genie 1 told the person what keeps the old version until it restarts — toolchain-page.ts
 * `defaultChangeNotice`, "restart them to pick this up"): restart what ran on the old version — a site through its OWN
 * restart (its php-cgi re-resolved, its dev server started again), any other process by the supervisor — and say what
 * could not be. Agent sessions are never restarted mid-turn: they are named, and take it up when they next start.
 */
function restartAfterUpdate(services: ToolchainFeatureServices, ids: readonly string[]): { restarted: string[]; failed: string[] } {
    const restarted: string[] = [];
    const failed: string[] = [];
    const sitesDone = new Set<string>();
    for (const id of ids) {
        const site = services.sites.list().find((s) => s.processIds.includes(id));
        try {
            if (site) {
                if (sitesDone.has(site.id)) continue;
                sitesDone.add(site.id);
                services.sites.restart(site.id);
                restarted.push(site.host);
            } else {
                const label = services.supervisor.status(id)?.name ?? id;
                if (services.supervisor.restart(id)) restarted.push(label);
                else failed.push(`${label} (it is gone)`);
            }
        } catch (error) {
            failed.push(`${site?.host ?? id} (${error instanceof Error ? error.message : String(error)})`);
        }
    }
    return { restarted, failed };
}

function describeInstall(tool: string, outcome: Exclude<InstallOutcome, { kind: 'refused' }>): string {
    switch (outcome.kind) {
        case 'installed':
            return `${tool}${outcome.version ? ` ${outcome.version}` : ''} is installed.${outcome.note ? ` (${outcome.note})` : ''}`;
        case 'already-installed':
            return `${tool} was already installed${outcome.version ? ` (${outcome.version})` : ''}; nothing was run.`;
        case 'not-installed':
            return `${tool} was not installed: ${outcome.reason}.`;
    }
}

function describeUpdate(tool: string, outcome: RepairOutcome): string {
    switch (outcome.kind) {
        case 'repaired':
            return `${tool} updated${outcome.from ? ` from ${outcome.from}` : ''} to ${outcome.to}.${outcome.note ? ` (${outcome.note})` : ''}`;
        case 'unchanged':
        case 'unverified':
            return `${tool}: ${outcome.reason}.`;
    }
}

/** The historical dispatcher shares one guard; the host service passes its own process-owned guard. */
const legacyRepairingCli = new Set<string>();

/**
 * THE "CHECK FOR UPDATES" RUN's control (Tynn #714): whether one is going, and whether the person pressed Stop. A Stop is
 * a separate action that arrives while the run's own action is still awaiting a probe, so it can only reach the run through
 * this shared object. The host service passes its own, like `repairingCli`.
 */
export interface ToolchainCheckControl { running: boolean; stop: boolean }
const legacyCheckControl: ToolchainCheckControl = { running: false, stop: false };

type CheckRows = Record<string, NonNullable<ToolchainSection['checkRun']>['rows'][string]>;

/** A tool's row of the check. One whose copy has no source of newer versions has none: nothing was looked for, and nothing failed (Tynn #984). */
function noteCheck(rows: CheckRows, status: ToolStatus): void {
    if (status.noSource) delete rows[status.tool]; else rows[status.tool] = checkStateOf(status);
}

/** What one tool's fresh status says for its row: the five states of the check. */
function checkStateOf(status: ToolStatus): CheckRows[string] {
    if (status.tone === 'up-to-date') return { state: 'up-to-date' };
    if (updateTarget(status) !== null || status.tone === 'update-available' || status.tone === 'security-update') return { state: 'update-available' };
    if (status.unanswered) return { state: 'failed', reason: status.unchecked ? 'it could not be checked' : 'it did not answer in time' };
    if (status.tone === 'broken') return { state: 'failed', reason: status.problem ?? 'it could not run' };
    if (status.tone === 'not-installed') return { state: 'failed', reason: 'it did not answer' };
    return { state: 'failed', reason: COULD_NOT_LOOK };
}

/** One tool of a check. `null`: it takes longer than the check waits for one of them, and its row comes by itself (Tynn #1769). */
const askTool = (tc: ToolchainPort, tool: string): Promise<ToolStatus | null> => (tc.checkTool ? tc.checkTool(tool) : tc.probeTool!(tool));
/** Its row until then: what was known of it, and that it is still being checked. */
const stillAsked = (statuses: readonly ToolStatus[], tool: string): ToolStatus[] => statuses.map((t) => (t.tool === tool ? { ...t, checking: true as const } : t));

/**
 * WHAT WAS NOT THERE IS LOOKED FOR AGAIN, one at a time: it may have been installed since the last scan. The check used to leave
 * these out, so a Claude Code installed meanwhile stayed "not installed" however often it was pressed. One that is still not
 * there, or cannot be asked, keeps the status it had. `only`: that tool alone; `found` is told of each one that is there now; `anew`:
 * also one whose row is still being checked.
 */
async function lookForMissing(statuses: readonly ToolStatus[], tc: ToolchainPort, ask: { readonly only?: string | undefined; readonly anew?: boolean; readonly stopped?: () => boolean; readonly found?: (status: ToolStatus) => void } = {}): Promise<ToolStatus[]> {
    let now = [...statuses];
    for (const { tool } of statuses.filter((t) => t.installed === null && (ask.anew === true || !t.checking) && (ask.only === undefined || t.tool === ask.only))) {
        if (!tc.probeTool || ask.stopped?.()) break;
        const fresh = await askTool(tc, tool).catch(() => undefined);
        if (fresh === undefined) continue;
        if (fresh === null) { now = stillAsked(now, tool); continue; }
        now = now.map((t) => (t.tool === tool ? fresh : t));
        if (fresh.installed !== null) ask.found?.(fresh);
    }
    return now;
}

/** Shared check, install, update, repair, default, PATH and CLI rules. */
export async function applyToolchainCoreFeatureAction(services: ToolchainFeatureServices, action: FeatureAction,
    state: FeatureState, next: FeatureState, ports: Pick<FeaturePorts, 'toolchain'>, repairingCli = legacyRepairingCli, checkControl = legacyCheckControl): Promise<boolean> {
    /** A version this action installed: the older patches of its line go after it (Tynn #1237). */
    let installed: { readonly lang: DefaultLang; readonly version: string } | null = null;
    switch (action.kind) {
        case 'toolchain.login': {
            clearRefusal(next, action.tool);
            // The row's tool is the provider's CLI: claude-code is Claude's, codex is Codex's (Tynn #698).
            const provider = action.tool === 'claude-code' ? 'claude' : action.tool;
            const login = ports.toolchain?.login;
            const opened = login ? await login(provider) : { ok: false as const, reason: 'no login is wired into this Genie' };
            if (!opened.ok) refuse(next, action.tool, opened.reason);
            break;
        }
        case 'toolchain.repairCli': {
            // ONE REPAIR AT A TIME per CLI (PR #1881 review): a second click while one runs does nothing. Two installers
            // writing the same folder race, and the second's end would clear the first's progress off the row.
            if (repairingCli.has(action.tool)) break;
            clearRefusal(next, action.tool);
            const tc = ports.toolchain;
            if (!tc?.repairCli) {
                refuse(next, action.tool, 'no repair is wired into this Genie; nothing was changed');
                break;
            }
            const provider = action.tool === 'claude-code' ? 'claude' : action.tool;
            const row = (step: string) => tc.updating?.({ tool: action.tool, step });
            // Taken in the same synchronous run as the check above, so no second click can slip between them.
            repairingCli.add(action.tool);
            try {
                row('Starting');
                const outcome = await tc.repairCli(provider, (step) => { if (step) row(step); });
                if (outcome.kind === 'repaired') next.toolchainResult = outcome.words;
                else refuse(next, action.tool, outcome.reason);
            } catch (error) {
                if (error instanceof TakenBack) throw error;
                refuse(next, action.tool, `The repair stopped: ${error instanceof Error ? error.message : String(error)}`);
            } finally {
                tc.updating?.(null);
                repairingCli.delete(action.tool);
            }
            // The row shows what the check finds now, never the repair's word for it.
            await rescanToolchain(next, tc, sitePins(services));
            break;
        }

        case 'toolchain.check': {
            const tc = ports.toolchain;
            if (!tc) throw new Error('no toolchain runner is wired into this Genie; the scan cannot run');
            if (shouldCheckUpdates(state.toolchainCheckedAt ?? null, tc.now(), action.force === true)) {
                await rescanToolchain(next, tc, sitePins(services));
            } else if (state.toolStatuses) {
                next.toolStatuses = await lookForMissing(state.toolStatuses, tc);
            }
            break;
        }
        case 'toolchain.removeOlder': {
            const tc = ports.toolchain, { lang, versions } = action;
            for (const version of versions) clearRefusal(next, lang, version);
            if (!tc?.older?.removeOlder) throw new Error('this Genie cannot remove older versions together; nothing was removed');
            const outcome = await tc.older.removeOlder(lang, versions);
            if (outcome.removed.length > 0) next.toolchainResult = removedWords(LANG_LABEL[lang], outcome.removed);
            for (const { version, why } of outcome.kept) refuse(next, lang, why, version);
            await readLanguages(next, tc, [lang], sitePins(services));
            break;
        }
        case 'toolchain.stopCheck': {
            if (checkControl.running) checkControl.stop = true;
            break;
        }
        case 'toolchain.readVersions': {
            const tc = ports.toolchain;
            if (!tc?.languages) throw new Error('no list of versions is wired into this Genie; nothing was read');
            await tc.languages.read([action.lang]);
            await readLanguages(next, tc, [action.lang], sitePins(services));
            break;
        }
        case 'toolchain.checkUpdates': {
            const tc = ports.toolchain;
            if (!tc?.probeTool) throw new Error('no per-tool check is wired into this Genie; the check cannot run');
            // Never read yet: read first. An empty list would say that nothing is installed (Tynn #1540).
            const known = state.toolStatuses ?? (checkControl.running ? [] : await tc.probe());
            if (checkControl.running) break;
            checkControl.running = true;
            checkControl.stop = false;
            const rows: CheckRows = {};
            let statuses = [...known];
            const targets = statuses.filter((t) => t.installed !== null && (action.tool === undefined || t.tool === action.tool)).map((t) => t.tool);
            for (const tool of targets) rows[tool] = { state: 'waiting' };
            const publish = (running: boolean) => {
                next.toolchainCheckRun = { running, rows: { ...rows } };
                tc.checking?.(running ? next.toolchainCheckRun : null);
            };
            let stopped = false;
            // The vendors' lists first (Tynn #984): each row below is compared with them.
            const lists = DEFAULT_LANGS.filter((lang) => tc.languages !== undefined && (action.tool === undefined || rowsOfLang(lang).includes(action.tool)));
            try {
                publish(true);
                if (lists.length > 0) {
                    await tc.languages!.read(lists);
                    await readLanguages(next, tc, lists, sitePins(services));
                }
                for (const tool of targets) {
                    if (checkControl.stop) {
                        stopped = true;
                        for (const rest of targets.slice(targets.indexOf(tool))) delete rows[rest];
                        break;
                    }
                    rows[tool] = { state: 'checking' };
                    publish(true);
                    try {
                        const fresh = await askTool(tc, tool);
                        // Its own card says that it is still being checked; the check goes on without it.
                        if (fresh === null) { statuses = stillAsked(statuses, tool); delete rows[tool]; } else {
                            statuses = statuses.map((t) => (t.tool === tool ? fresh : t));
                            noteCheck(rows, fresh);
                        }
                    } catch (error) {
                        rows[tool] = { state: 'failed', reason: error instanceof Error ? error.message : String(error) };
                    }
                    publish(true);
                }
                if (!stopped) {
                    statuses = await lookForMissing(statuses, tc, {
                        only: action.tool, anew: true, stopped: () => checkControl.stop,
                        found: (status) => { noteCheck(rows, status); publish(true); },
                    });
                    stopped = checkControl.stop;
                }
            } finally {
                checkControl.running = false;
                checkControl.stop = false;
            }
            next.toolStatuses = statuses;
            if (tc.composer) next.toolchainComposer = await tc.composer.view();
            // One row's Check now (Tynn #1241) is not a check of them all.
            if (!stopped && action.tool === undefined) next.toolchainCheckedAt = tc.now();
            // What earlier updates left behind goes at a check too (Tynn #1237).
            if (tc.older && !stopped && action.tool === undefined) {
                const outcomes = await tc.older.tidy();
                const words = langsOf(outcomes).map((lang) => patchWords(LANG_LABEL[lang], outcomes.filter((o) => o.lang === lang))).filter(Boolean).join(' ');
                if (words !== '') next.toolchainResult = words;
                if (outcomes.length > 0) await readLanguages(next, tc, langsOf(outcomes), sitePins(services));
                await reprobeRows(next, tc, langsOf(outcomes).flatMap(rowsOfLang));
            }
            publish(false);
            break;
        }
        case 'toolchain.update': {
            const tc = ports.toolchain;
            if (!tc) throw new Error('no toolchain runner is wired into this Genie; the update cannot run');
            clearRefusal(next, action.tool);
            if (next.toolchainUpdated?.tool === action.tool) next.toolchainUpdated = null;
            // THE UPDATE-RISK GUARD (core/toolchain-risk.ts), read here in main from what is running NOW — never from the
            // renderer, and never optional: a guard that can be left unwired is not one.
            if (!tc.activity) {
                refuse(next, action.tool, 'the update guard is not wired into this Genie, so nothing is updated');
                break;
            }
            const known = (state.toolStatuses ?? []).find((t) => t.tool === action.tool);
            // A security notice with no version to go to is not an update, whoever asks (Tynn #1241); one that is named is.
            if (known && known.tone === 'security-update' && !action.version && action.systemUpdate !== true && updateTarget(known) === null) {
                refuse(next, action.tool, `Genie knows no newer version of ${LABELS[action.tool] ?? action.tool} to install`);
                break;
            }
            const activity = await tc.activity();
            // A row still being checked, or whose tool did not answer, does not say that it is not there: what runs on it counts.
            const risk = updateRisk(action.tool, activity, { installed: known ? known.installed !== null || known.unanswered === true : true });
            // Tynn #1067: agents on this CLI are drained around the update; with no drain wired it is refused, as before.
            const drain = risk.risk === 'drain' ? tc.cliDrain : undefined;
            if (risk.risk === 'blocked' || (risk.risk === 'drain' && !drain)) {
                refuse(next, action.tool, risk.risk === 'drain' ? `${risk.reason.replace(/ Genie asks.*$/, '')} Genie cannot stop agents here: stop ${risk.affected.length === 1 ? 'it' : 'them'} first, then update.` : risk.reason);
                break;
            }
            if (risk.risk === 'warn' && action.confirmed !== true) {
                next.toolchainWarning = { tool: action.tool, ...(action.version ? { version: action.version } : {}), reason: risk.reason, affected: risk.affected };
                break;
            }
            next.toolchainWarning = null;
            // Genie's own version that answers now, if it is one: what an update replaces. The system's copy is not Genie's to remove.
            const lang = DEFAULT_LANGS.find((l) => l === action.tool);
            const ran = lang !== undefined ? tc.older?.runs(lang) ?? null : null;
            // What runs on the old version NOW — the ones a restart would move (sessions are never restarted).
            const onOld = risk.risk === 'warn' ? activity.processes.filter((p) => p.id !== undefined && risk.affected.includes(p.label)) : [];
            const row = (step: string) => tc.updating?.({ tool: action.tool, ...(action.version ? { version: action.version } : {}), step });
            let outcome: Awaited<ReturnType<typeof tc.update>>;
            let drained: { restarted: readonly string[]; notRestarted: readonly { name: string; reason: string }[] } | null = null;
            try {
                row('Starting');
                // Tynn #785: "Update system, then update" carries the person's go-ahead to update the whole system first.
                const runUpdate = () => (action.systemUpdate === true
                    ? tc.update(action.tool, action.version, (step) => { if (step) row(step); }, undefined, { systemUpdate: true })
                    : tc.update(action.tool, action.version, (step) => { if (step) row(step); }));
                if (drain) {
                    const result = await drain(CLI_PROVIDER[action.tool] ?? action.tool, LABELS[action.tool] ?? action.tool, row, runUpdate);
                    if (result.kind === 'refused') {
                        const back = result.restarted.length > 0 ? ` Started again: ${result.restarted.join(', ')}.` : '';
                        const notBack = result.notRestarted.length > 0 ? ` Not started again: ${result.notRestarted.map((n) => `${n.name} (${n.reason})`).join(', ')}.` : '';
                        refuse(next, action.tool, `${result.reason}.${back}${notBack}`);
                        break;
                    }
                    outcome = result.outcome;
                    drained = result;
                } else {
                    outcome = await runUpdate();
                }
                if (outcome.kind === 'repaired' && onOld.length > 0 && action.restart !== false) row('Restarting');
            } finally {
                tc.updating?.(null);
            }
            if (outcome.kind === 'refused') {
                refuse(next, action.tool, outcome.reason, undefined, undefined, 'systemUpdate' in outcome ? outcome.systemUpdate : undefined);
                break;
            }
            next.toolchainResult = describeUpdate(action.tool, outcome);
            // It ran and did not take (the re-probe shows the same version, or nothing): said on the row, with a Retry.
            if (outcome.kind !== 'repaired') refuse(next, action.tool, outcome.reason, undefined, action.version ?? '');
            // Tynn #1237: the older patches of the line go, the sites moved first. "Update only" leaves what runs as it is.
            const from = outcome.kind === 'repaired' && outcome.from !== null && outcome.from === ran ? outcome.from : null;
            const replaced = outcome.kind === 'repaired' && from !== null && lang !== undefined && action.restart !== false ? await takeOlderAway(next, tc, lang, outcome.to, from, () => sitePins(services)) : [];
            if (from !== null && lang !== undefined && action.restart === false) await tc.older?.left(lang, from);
            const patchNote = lang !== undefined ? patchWords(LANG_LABEL[lang], replaced) : '';
            // The person's packages are in the older one, so it is the default again (main/patch-replace.ts).
            const stays = replaced.some((o) => o.kept.some((k) => k.version === from && k.use !== undefined));
            if (outcome.kind === 'repaired' && stays) next.toolchainResult = `${LABELS[action.tool] ?? action.tool} ${outcome.to} is installed. ${patchNote}`;
            else if (outcome.kind === 'repaired' && !replaced.some((o) => o.failed)) {
                next.toolchainUpdated = { tool: action.tool, version: outcome.to };
                const label = LABELS[action.tool] ?? action.tool;
                const sessions = risk.risk === 'warn' ? risk.affected.filter((a) => !onOld.some((p) => p.label === a)) : [];
                const notes: string[] = [];
                if (patchNote !== '') notes.push(patchNote);
                // What the replacing has moved is on it already; when it took nothing away, each is restarted here.
                if (replaced.some((o) => o.moved.length > 0 || o.removed.length > 0)) { /* said in patchNote */ }
                else if (onOld.length > 0 && action.restart !== false) {
                    const { restarted, failed } = restartAfterUpdate(services, onOld.map((p) => p.id!));
                    if (restarted.length > 0) notes.push(`Restarted ${restarted.length}.`);
                    if (failed.length > 0) notes.push(`Not restarted: ${failed.join(', ')}.`);
                } else if (onOld.length > 0) {
                    notes.push(`Restart to use it: ${onOld.map((p) => p.label).join(', ')}.`);
                }
                if (sessions.length > 0) notes.push(`${sessions.join(', ')} ${sessions.length === 1 ? 'picks' : 'pick'} it up when next started.`);
                if (drained && drained.restarted.length > 0) notes.push(`Stopped and started again: ${drained.restarted.join(', ')}.`);
                if (drained && drained.notRestarted.length > 0) notes.push(`Not started again: ${drained.notRestarted.map((n) => `${n.name} (${n.reason})`).join(', ')}.`);
                next.toolchainResult = `${label} ${outcome.from ?? ''}${outcome.from ? ' → ' : ''}${outcome.to}.${notes.length > 0 ? ` ${notes.join(' ')}` : ''}${outcome.note ? ` (${outcome.note})` : ''}`;
            }
            // The snapshot shows the RE-PROBE, never the command's word; and the cache is dropped.
            await rescanToolchain(next, tc, sitePins(services));
            break;
        }
        case 'toolchain.startDocker': {
            // Tynn #970: one elevated batch (enable and start, the group), then the row shows the RE-PROBE.
            clearRefusal(next, 'docker');
            const tc = ports.toolchain;
            if (!tc?.startDocker) {
                refuse(next, 'docker', 'starting Docker is not wired into this Genie; nothing was changed');
                break;
            }
            let outcome: Awaited<ReturnType<NonNullable<typeof tc.startDocker>>>;
            try {
                tc.updating?.({ tool: 'docker', step: 'Starting Docker' });
                outcome = await tc.startDocker();
            } catch (error) {
                if (error instanceof TakenBack) throw error;
                outcome = { kind: 'not-started', reason: `Docker was not started: ${error instanceof Error ? error.message : String(error)}` };
            } finally {
                tc.updating?.(null);
            }
            if (outcome.kind === 'started') next.toolchainResult = 'Docker is running.';
            else if (outcome.kind === 'needs-login') next.toolchainResult = `Docker is running. ${DOCKER_DAEMON_WORDS['needs-login'].why}`;
            else refuse(next, 'docker', outcome.reason);
            await rescanToolchain(next, tc, sitePins(services));
            break;
        }
        case 'toolchain.install': {
            clearRefusal(next, action.tool);
            // Consent first, before anything is asked of the machine: no consent, nothing runs.
            if (action.consent !== true) {
                refuse(next, action.tool, `Genie installs nothing without your go-ahead; ${action.tool} was not installed`);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.install) {
                refuse(next, action.tool, 'no installer is wired into this Genie; nothing was installed');
                break;
            }
            // Tynn #785: "Update system, then install" carries the person's go-ahead to update the whole system first.
            const outcome = action.systemUpdate === true ? await tc.install(action.tool, true, undefined, { systemUpdate: true }) : await tc.install(action.tool, true);
            if (outcome.kind === 'refused') {
                refuse(next, action.tool, outcome.reason, undefined, undefined, outcome.systemUpdate);
                break;
            }
            next.toolchainResult = describeInstall(action.tool, outcome);
            if (outcome.kind === 'not-installed') refuse(next, action.tool, outcome.reason);
            // A prerequisite now present is no longer a finding.
            if (outcome.kind !== 'not-installed' && next.toolchainFindings) {
                next.toolchainFindings = next.toolchainFindings.filter((f) => !(f.result.kind === 'needs-install' && f.result.tool === action.tool));
            }
            await rescanToolchain(next, tc, sitePins(services));
            break;
        }
        case 'toolchain.repair': {
            const tc = ports.toolchain;
            if (!tc?.repair) throw new Error('Check and repair is not wired into this Genie; nothing was checked');
            const report = await tc.repair();
            next.toolchainFindings = report.findings;
            next.toolchainRepairedAt = report.checkedAt;
            const repaired = report.findings.filter((f) => f.result.kind === 'repaired').length;
            next.toolchainResult =
                report.findings.length === 0
                    ? "Nothing to repair: each tool runs its newest copy, PHP has a CA bundle, and nothing PHP needs is missing."
                    : `${report.findings.length} problem${report.findings.length === 1 ? '' : 's'} found, ${repaired} repaired.`;
            await rescanToolchain(next, tc, sitePins(services));
            break;
        }
        case 'toolchain.machinePath': {
            const tc = ports.toolchain;
            clearRefusal(next, 'machine-path');
            if (!tc?.machinePath) {
                refuse(next, 'machine-path', 'no machine-PATH switch is wired into this Genie; nothing was changed');
                break;
            }
            const outcome = action.apply ? await tc.machinePath.apply(action.consent === true) : await tc.machinePath.remove();
            if (outcome.kind === 'refused' || outcome.kind === 'not-applied') refuse(next, 'machine-path', outcome.reason);
            else next.toolchainResult = outcome.kind === 'applied'
                ? `Genie's defaults are on your PATH (${outcome.where.join(', ')}): terminals outside Genie use them once they are opened again.`
                : `Genie's defaults are off your PATH again (${outcome.where.join(', ') || 'nothing to remove'}); it is as it was.`;
            next.toolchainMachinePath = await tc.machinePath.status();
            break;
        }
        case 'toolchain.composerAlias': {
            const tc = ports.toolchain;
            clearRefusal(next, 'composer');
            if (!tc?.composer) {
                refuse(next, 'composer', 'nothing here can change a startup file; nothing was changed');
                break;
            }
            const outcome = await tc.composer.removeAlias(action.file, action.text, action.consent === true);
            if (outcome.kind === 'refused') refuse(next, 'composer', outcome.reason);
            else next.toolchainResult = `The line is out of ${action.file}. The file as it was is ${outcome.copy}. Terminals opened from now on use Genie's Composer.`;
            next.toolchainComposer = await tc.composer.view();
            break;
        }
        case 'toolchain.setDefault': {
            const tc = ports.toolchain;
            const lang = action.lang;
            const label = LANG_LABEL[lang];
            // Said on the row that was pressed: this version's, or the system's.
            const pressed = action.version ?? undefined;
            clearRefusal(next, `${lang}-default`, pressed);
            if (!tc?.defaults) {
                refuse(next, `${lang}-default`, `no default switch is wired into this Genie; ${label}'s default was not changed`, pressed);
                break;
            }
            const outcome = await tc.defaults.set(lang, action.version);
            if (outcome.kind === 'set' && tc.older) {
                await tc.older.chose(lang, outcome.version);
                next.toolchainKept = tc.older.kept();
            }
            // Read last: another version may have been chosen while this one was noted, and then nothing is said of this one.
            const now = tc.defaults.list();
            next.toolchainDefaults = now;
            if (outcome.kind === 'refused') refuse(next, `${lang}-default`, outcome.reason, pressed);
            else if ((now[lang] ?? null) === (outcome.kind === 'set' ? outcome.version : null)) next.toolchainResult = outcome.kind === 'set'
                ? `${label} ${outcome.version} is now the default — what \`${lang}\` means for Genie's terminals, processes and agents.`
                : `${label}'s default is the one on your PATH again.`;
            break;
        }
        case 'toolchain.installNode': {
            clearRefusal(next, 'node', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'node', `Genie installs nothing without your go-ahead; Node ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.node) {
                refuse(next, 'node', 'no Node version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.node.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'node', outcome.reason, action.version);
            if (outcome.kind !== 'refused') {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `Node ${outcome.version} is installed in Genie's toolchain.`
                    : outcome.kind === 'already-installed' ? `Node ${outcome.version} was already installed; nothing was downloaded.`
                    : `Node ${action.version} was not installed: ${outcome.reason}.`;
            }
            if (outcome.kind === 'installed') installed = { lang: 'node', version: outcome.version };
            next.toolchainNode = await tc.node.list();
            break;
        }
        case 'toolchain.removeNode': {
            {
                const current = ports.toolchain?.defaults?.list()['node'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'node', action.version);
                    refuse(next, 'node', `${LANG_LABEL['node']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'node', action.version);
            if (!tc?.node) {
                refuse(next, 'node', 'no Node version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            if (await heldBack(next, tc, 'node', action)) break;
            const outcome = await tc.node.remove(action.version);
            if (outcome.kind === 'refused') refuse(next, 'node', outcome.reason, action.version);
            else next.toolchainResult = `Node ${outcome.version} was removed.`;
            next.toolchainNode = await tc.node.list();
            break;
        }
        case 'toolchain.installGo': {
            clearRefusal(next, 'go', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'go', `Genie installs nothing without your go-ahead; Go ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.go) {
                refuse(next, 'go', 'no Go version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.go.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'go', outcome.reason, action.version);
            if (outcome.kind !== 'refused') {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `Go ${outcome.version} is installed in Genie's toolchain.`
                    : outcome.kind === 'already-installed' ? `Go ${outcome.version} was already installed; nothing was downloaded.`
                    : `Go ${action.version} was not installed: ${outcome.reason}.`;
            }
            if (outcome.kind === 'installed') installed = { lang: 'go', version: outcome.version };
            next.toolchainGo = await tc.go.list();
            break;
        }
        case 'toolchain.removeGo': {
            {
                const current = ports.toolchain?.defaults?.list()['go'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'go', action.version);
                    refuse(next, 'go', `${LANG_LABEL['go']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'go', action.version);
            if (!tc?.go) {
                refuse(next, 'go', 'no Go version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            const outcome = await tc.go.remove(action.version);
            if (outcome.kind === 'refused') refuse(next, 'go', outcome.reason, action.version);
            else next.toolchainResult = `Go ${outcome.version} was removed.`;
            next.toolchainGo = await tc.go.list();
            break;
        }
        case 'toolchain.installPhp': {
            clearRefusal(next, 'php', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'php', `Genie installs nothing without your go-ahead; PHP ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.php) {
                refuse(next, 'php', 'no PHP version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.php.install(action.version, true);
            if (outcome.kind === 'refused') {
                refuse(next, 'php', outcome.reason, action.version);
                break;
            }
            if (outcome.kind === 'not-installed') refuse(next, 'php', outcome.reason, action.version);
            next.toolchainResult =
                outcome.kind === 'installed' ? `PHP ${outcome.version} is installed; a php site can be pinned to it.`
                : outcome.kind === 'already-installed' ? `PHP ${outcome.version} was already installed; nothing was downloaded.`
                : `PHP ${action.version} was not installed: ${outcome.reason}.`;
            if (outcome.kind === 'installed') installed = { lang: 'php', version: outcome.version };
            next.toolchainPhp = await tc.php.list(sitePins(services));
            if (outcome.kind === 'installed') await phpDefaultWhenNone(next, tc, outcome.version);
            break;
        }
        case 'toolchain.installVcRuntime': {
            // Tynn #1066: the refusal's button — the runtime PHP `version` needs (Microsoft's signed redistributable, asks
            // for administrator), then that PHP, so one click ends with it installed.
            clearRefusal(next, 'php', action.version);
            const tc = ports.toolchain;
            if (!tc?.php?.installVcRuntime) {
                refuse(next, 'php', 'Genie cannot install the Microsoft Visual C++ runtime here', action.version);
                break;
            }
            const vc = await tc.php.installVcRuntime(action.version);
            if (!vc.ok) {
                // Every ending is said on the card (Tynn #1066): declined, no answer, failed with why, restart needed.
                refuse(next, 'php', vcRuntimeOutcomeText(action.version, { ok: false, outcome: vc.outcome ?? 'failed', reason: vc.reason }), action.version);
                next.toolchainPhp = await tc.php.list(sitePins(services));
                break;
            }
            const outcome = await tc.php.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'php', outcome.reason, action.version);
            else next.toolchainResult = `The Microsoft Visual C++ runtime is up to date, and PHP ${outcome.version} is installed.`;
            if (outcome.kind === 'installed') installed = { lang: 'php', version: outcome.version };
            next.toolchainPhp = await tc.php.list(sitePins(services));
            if (outcome.kind === 'installed') await phpDefaultWhenNone(next, tc, outcome.version);
            break;
        }
        case 'toolchain.removePhp': {
            {
                const current = ports.toolchain?.defaults?.list()['php'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'php', action.version);
                    refuse(next, 'php', `${LANG_LABEL['php']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'php', action.version);
            if (!tc?.php) {
                refuse(next, 'php', 'no PHP version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            if (await heldBack(next, tc, 'php', action)) break;
            const outcome = await tc.php.remove(action.version, () => sitePins(services));
            if (outcome.kind === 'refused') {
                refuse(next, 'php', outcome.reason, action.version);
                break;
            }
            next.toolchainResult = `PHP ${outcome.version} was removed.`;
            next.toolchainPhp = await tc.php.list(sitePins(services));
            break;
        }
        case 'toolchain.installPython': {
            clearRefusal(next, 'python', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'python', `Genie installs nothing without your go-ahead; Python ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.python) {
                refuse(next, 'python', 'no Python version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.python.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'python', outcome.reason, action.version);
            if (outcome.kind !== 'refused') {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `Python ${outcome.version} is installed in Genie's toolchain.`
                    : outcome.kind === 'already-installed' ? `Python ${outcome.version} was already installed; nothing was downloaded.`
                    : `Python ${action.version} was not installed: ${outcome.reason}.`;
            }
            if (outcome.kind === 'installed') installed = { lang: 'python', version: outcome.version };
            next.toolchainPython = await tc.python.list();
            break;
        }
        case 'toolchain.removePython': {
            {
                const current = ports.toolchain?.defaults?.list()['python'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'python', action.version);
                    refuse(next, 'python', `${LANG_LABEL['python']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'python', action.version);
            if (!tc?.python) {
                refuse(next, 'python', 'no Python version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            if (await heldBack(next, tc, 'python', action)) break;
            const outcome = await tc.python.remove(action.version);
            if (outcome.kind === 'refused') refuse(next, 'python', outcome.reason, action.version);
            else next.toolchainResult = `Python ${outcome.version} was removed.`;
            next.toolchainPython = await tc.python.list();
            break;
        }
        case 'toolchain.installDotnet': {
            clearRefusal(next, 'dotnet', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'dotnet', `Genie installs nothing without your go-ahead; .NET SDK ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.dotnet) {
                refuse(next, 'dotnet', 'no .NET version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.dotnet.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'dotnet', outcome.reason, action.version);
            if (outcome.kind !== 'refused') {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `.NET SDK ${outcome.version} is installed in Genie's toolchain.`
                    : outcome.kind === 'already-installed' ? `.NET SDK ${outcome.version} was already installed; nothing was downloaded.`
                    : `.NET SDK ${action.version} was not installed: ${outcome.reason}.`;
            }
            if (outcome.kind === 'installed') installed = { lang: 'dotnet', version: outcome.version };
            next.toolchainDotnet = await tc.dotnet.list();
            break;
        }
        case 'toolchain.removeDotnet': {
            {
                const current = ports.toolchain?.defaults?.list()['dotnet'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'dotnet', action.version);
                    refuse(next, 'dotnet', `${LANG_LABEL['dotnet']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'dotnet', action.version);
            if (!tc?.dotnet) {
                refuse(next, 'dotnet', 'no .NET version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            const outcome = await tc.dotnet.remove(action.version);
            if (outcome.kind === 'refused') refuse(next, 'dotnet', outcome.reason, action.version);
            else next.toolchainResult = `.NET SDK ${outcome.version} was removed.`;
            next.toolchainDotnet = await tc.dotnet.list();
            break;
        }
        case 'toolchain.installRust': {
            clearRefusal(next, 'rust', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'rust', `Genie installs nothing without your go-ahead; Rust ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.rust) {
                refuse(next, 'rust', 'no Rust version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.rust.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'rust', outcome.reason, action.version);
            if (outcome.kind !== 'refused') {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `Rust ${outcome.version} is installed in Genie's toolchain.`
                    : outcome.kind === 'already-installed' ? `Rust ${outcome.version} was already installed; nothing was downloaded.`
                    : `Rust ${action.version} was not installed: ${outcome.reason}.`;
            }
            if (outcome.kind === 'installed') installed = { lang: 'rust', version: outcome.version };
            next.toolchainRust = await tc.rust.list();
            break;
        }
        case 'toolchain.removeRust': {
            {
                const current = ports.toolchain?.defaults?.list()['rust'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'rust', action.version);
                    refuse(next, 'rust', `${LANG_LABEL['rust']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'rust', action.version);
            if (!tc?.rust) {
                refuse(next, 'rust', 'no Rust version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            const outcome = await tc.rust.remove(action.version);
            if (outcome.kind === 'refused') refuse(next, 'rust', outcome.reason, action.version);
            else next.toolchainResult = `Rust ${outcome.version} was removed.`;
            next.toolchainRust = await tc.rust.list();
            break;
        }
        case 'toolchain.installRuby': {
            clearRefusal(next, 'ruby', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'ruby', `Genie installs nothing without your go-ahead; Ruby ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.ruby) {
                refuse(next, 'ruby', 'no Ruby version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.ruby.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'ruby', outcome.reason, action.version);
            if (outcome.kind !== 'refused') {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `Ruby ${outcome.version} is installed in Genie's toolchain.`
                    : outcome.kind === 'already-installed' ? `Ruby ${outcome.version} was already installed; nothing was downloaded.`
                    : `Ruby ${action.version} was not installed: ${outcome.reason}.`;
            }
            if (outcome.kind === 'installed') installed = { lang: 'ruby', version: outcome.version };
            next.toolchainRuby = await tc.ruby.list();
            break;
        }
        case 'toolchain.removeRuby': {
            {
                const current = ports.toolchain?.defaults?.list()['ruby'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'ruby', action.version);
                    refuse(next, 'ruby', `${LANG_LABEL['ruby']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'ruby', action.version);
            if (!tc?.ruby) {
                refuse(next, 'ruby', 'no Ruby version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            const outcome = await tc.ruby.remove(action.version);
            if (outcome.kind === 'refused') refuse(next, 'ruby', outcome.reason, action.version);
            else next.toolchainResult = `Ruby ${outcome.version} was removed.`;
            next.toolchainRuby = await tc.ruby.list();
            break;
        }
        case 'toolchain.installPlaywright': {
            const key = action.version ?? 'latest';
            clearRefusal(next, 'playwright', key);
            if (action.consent !== true) {
                refuse(next, 'playwright', 'Genie installs nothing without your go-ahead; no Playwright browsers were installed', key);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.playwright) {
                refuse(next, 'playwright', 'no Playwright manager is wired into this Genie; nothing was installed', key);
                break;
            }
            const outcome = await tc.playwright.install(action.version, action.browsers ?? [], true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'playwright', outcome.reason, key);
            else {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `Playwright ${outcome.version}'s browsers (${outcome.browsers.join(', ')}) are installed in Genie's toolchain.`
                    : `Playwright ${outcome.version}'s browsers were already installed; nothing was downloaded.`;
            }
            next.toolchainPlaywright = await tc.playwright.list();
            break;
        }
        case 'toolchain.installJava': {
            clearRefusal(next, 'java', action.version);
            // Consent first: no consent, nothing is downloaded.
            if (action.consent !== true) {
                refuse(next, 'java', `Genie installs nothing without your go-ahead; Java ${action.version} was not installed`, action.version);
                break;
            }
            const tc = ports.toolchain;
            if (!tc?.java) {
                refuse(next, 'java', 'no Java version manager is wired into this Genie; nothing was installed', action.version);
                break;
            }
            const outcome = await tc.java.install(action.version, true);
            if (outcome.kind === 'refused' || outcome.kind === 'not-installed') refuse(next, 'java', outcome.reason, action.version);
            if (outcome.kind !== 'refused') {
                next.toolchainResult =
                    outcome.kind === 'installed' ? `Java ${outcome.version} is installed in Genie's toolchain.`
                    : outcome.kind === 'already-installed' ? `Java ${outcome.version} was already installed; nothing was downloaded.`
                    : `Java ${action.version} was not installed: ${outcome.reason}.`;
            }
            if (outcome.kind === 'installed') installed = { lang: 'java', version: outcome.version };
            next.toolchainJava = await tc.java.list();
            break;
        }
        case 'toolchain.removeJava': {
            {
                const current = ports.toolchain?.defaults?.list()['java'] ?? null;
                if (current !== null && current === action.version) {
                    heardDefaults(next, ports);
                    clearRefusal(next, 'java', action.version);
                    refuse(next, 'java', `${LANG_LABEL['java']} ${action.version} is the default; make another version the default (or use the system's) first, then remove it`, action.version);
                    break;
                }
            }
            const tc = ports.toolchain;
            clearRefusal(next, 'java', action.version);
            if (!tc?.java) {
                refuse(next, 'java', 'no Java version manager is wired into this Genie; nothing was removed', action.version);
                break;
            }
            const outcome = await tc.java.remove(action.version);
            if (outcome.kind === 'refused') refuse(next, 'java', outcome.reason, action.version);
            else next.toolchainResult = `Java ${outcome.version} was removed.`;
            next.toolchainJava = await tc.java.list();
            break;
        }
        default: return false;
    }
    // An install clicked as an update replaces the version it was clicked on; any other is the person's own, beside the rest.
    const update = 'replaces' in action && action.replaces !== undefined ? { version: action.version, replaces: action.replaces, tool: action.kind === 'toolchain.installVcRuntime' ? 'php' : action.kind.replace('toolchain.install', '').toLowerCase() } : null;
    const tc = ports.toolchain;
    if (installed !== null && tc?.older) {
        if (update !== null) await takeOlderAway(next, tc, installed.lang, installed.version, update.replaces, () => sitePins(services));
        else {
            await tc.older.chose(installed.lang, installed.version);
            next.toolchainKept = tc.older.kept();
        }
    }
    // A retry from the refusal is the same update.
    if (update !== null) next.toolchainRefusals = (next.toolchainRefusals ?? []).map((r) => (r.tool === update.tool && r.version === update.version ? { ...r, replaces: update.replaces } : r));
    // What is installed or the default has changed, so what uses each older one may have too.
    const of = action.kind === 'toolchain.setDefault' ? action.lang : DEFAULT_LANGS.find((lang) => new RegExp(`^toolchain[.](install|remove)${lang}$`, 'i').test(action.kind));
    if (tc && of !== undefined) await lookAtPatches(next, tc, [of]);
    const changed = rowsChangedBy(action);
    if (changed.length > 0) await reprobeRows(next, ports.toolchain, changed);
    return true;
}
