import { MANAGED_BROWSERS, PLAYWRIGHT_STABLE } from '../core/playwright-managed.js';
import { DEFAULT_LANGS, LANG_LABEL, type DefaultLang } from '../core/toolchain-defaults.js';
import { genieUpdates } from '../core/toolchain-update.js';
import type { Platform } from '../core/toolchain.js';
import type { FeaturePorts } from './feature-ipc.js';
import type { WorkLanes } from './work-lanes.js';

type Toolchain = NonNullable<FeaturePorts['toolchain']>;
type Managed = 'node' | 'go' | 'python' | 'dotnet' | 'rust' | 'ruby' | 'java';

/** One language's versions and its default. */
export const langLane = (lang: DefaultLang): string => `lang ${lang}`;
/** The system's package managers, and its installers that ask for the administrator: they lock the whole system themselves. */
export const PACKAGES = 'packages';
const NAMES: Readonly<Record<string, string>> = { 'claude-code': 'Claude Code', codex: 'Codex', docker: 'Docker', git: 'Git', gh: 'GitHub CLI', npm: 'npm', composer: 'Composer', vcredist: 'the Visual C++ runtime' };
export const named = (tool: string): string => NAMES[tool] ?? (LANG_LABEL as Readonly<Record<string, string>>)[tool] ?? tool;
const CLI_TOOL: Readonly<Record<string, string>> = { claude: 'claude-code' };

/** A tool that brings its own updater touches itself, or the language it comes with; any other goes through the system's package manager. */
function lanesOf(tool: string, platform: Platform): readonly string[] {
    if (tool === 'claude-code' || tool === 'codex') return [`tool ${tool}`];
    if (tool === 'rustc' || tool === 'cargo') return [langLane('rust')];
    if (tool === 'npm') return [langLane('node')];
    // Genie downloads Composer itself, except on macOS (Tynn #1396).
    if (tool === 'composer' && platform !== 'darwin') return ['tool composer'];
    return [PACKAGES, `tool ${tool}`];
}

/**
 * THE TOOLCHAIN'S LANES (Tynn #1369), taken where every door to it meets: a window's button, an agent's ask, and what Genie does by
 * itself. Two languages install side by side; two things that would write the same one, or that both need the system's package manager,
 * go one after the other. The same install asked for twice is one install with two answers. A scan and a look for updates take none:
 * they only read.
 */
export function laneToolchain(tc: Toolchain, lanes: WorkLanes, platform: Platform): Toolchain {
    const change = <T>(lane: string, says: string, run: () => T | Promise<T>, same?: string): Promise<T> => lanes.run({ lanes: [lane], says, run, same });
    const managed = <K extends Managed>(lang: K): Partial<Pick<Toolchain, K>> => {
        const own = tc[lang];
        if (own === undefined) return {};
        const at = langLane(lang), label = LANG_LABEL[lang];
        const install = own.install as (version: string, consent: boolean) => Promise<never>, remove = own.remove as (version: string) => Promise<never>;
        return { [lang]: {
            ...own,
            // Without the person's yes nothing is done, so nothing is waited for.
            install: (version: string, consent: boolean) => (consent !== true ? install(version, consent) : lanes.run({ lanes: [at], says: `the ${label} install`, same: `install ${lang} ${version}`, endable: true, run: (signal) => unlessStopped(signal, `${label} ${version}`, () => install(version, consent)) })),
            remove: (version: string) => change(at, `the ${label} removal`, () => (tc.defaults?.list()[lang] === version ? isDefault(lang, version) : remove(version))),
        } } as unknown as Partial<Pick<Toolchain, K>>;
    };
    return {
        ...tc,
        update: (tool, version, progress, elevate, options) => {
            const run = () => tc.update(tool, version, progress, elevate, options), same = `update ${tool} ${version ?? ''} ${options?.systemUpdate === true}`;
            if (genieUpdates(tool, platform)) return lanes.run({ lanes: [langLane(tool)], says: `the ${LANG_LABEL[tool]} update`, same, endable: true, run });
            return lanes.run({ lanes: lanesOf(tool, platform), says: `the update of ${named(tool)}`, same, run });
        },
        ...(tc.repairCli ? { repairCli: (provider, progress) => { const tool = CLI_TOOL[provider] ?? provider; return change(`tool ${tool}`, `the repair of ${named(tool)}`, () => tc.repairCli!(provider, progress), `repair ${tool}`); } } : {}),
        ...(tc.install ? { install: (tool, consent, elevate, options) => {
            const run = () => tc.install!(tool, consent, elevate, options);
            if (consent !== true) return run();
            return lanes.run({ lanes: lanesOf(tool, platform), says: `the install of ${named(tool)}`, same: `install ${tool} ${options?.systemUpdate === true}`, run });
        } } : {}),
        // It reads what is there, and takes a language's lane only for what it changes (toolchain-ops.ts `turn`): two presses are one check.
        ...(tc.repair ? { repair: () => lanes.run({ lanes: [], says: 'the repair', same: 'repair', run: () => tc.repair!() }) } : {}),
        ...(tc.startDocker ? { startDocker: (elevate) => change('tool docker', 'Docker starting', () => tc.startDocker!(elevate), 'start docker') } : {}),
        ...(tc.php ? { php: {
            ...tc.php,
            install: (version, consent) => (consent !== true ? tc.php!.install(version, consent) : lanes.run({ lanes: [langLane('php')], says: 'the PHP install', same: `install php ${version}`, endable: true, run: (signal) => unlessStopped(signal, `PHP ${version}`, () => tc.php!.install(version, consent)) })),
            // The sites that hold it are read when its turn comes: one may have been set to it meanwhile.
            remove: (version, pins) => change(langLane('php'), 'the PHP removal', () => (tc.defaults?.list().php === version ? isDefault('php', version) : tc.php!.remove(version, typeof pins === 'function' ? pins() : pins))),
            ...(tc.php.installVcRuntime ? { installVcRuntime: (version: string) => change(PACKAGES, 'the install of the Visual C++ runtime', () => tc.php!.installVcRuntime!(version), `vc ${version}`) } : {}),
        } } : {}),
        ...managed('node'), ...managed('go'), ...managed('python'), ...managed('dotnet'), ...managed('rust'), ...managed('ruby'), ...managed('java'),
        ...(tc.playwright ? { playwright: {
            ...tc.playwright,
            install: (version, browsers, consent) => {
                const run = () => tc.playwright!.install(version, browsers, consent);
                return consent !== true ? run() : lanes.run({ lanes: ['playwright'], says: 'the install of Playwright’s browsers', same: `playwright ${version ?? PLAYWRIGHT_STABLE} ${[...new Set(browsers.length > 0 ? browsers : MANAGED_BROWSERS)].sort().join(' ')}`, endable: true, run: (signal) => unlessStopped(signal, `Playwright ${version ?? PLAYWRIGHT_STABLE}`, run) });
            },
        } } : {}),
        ...(tc.defaults ? { defaults: { ...tc.defaults, free: (lang) => lanes.free(langLane(lang)), set: (lang, version) => lanes.run({ lanes: [langLane(lang)], says: `the change of ${LANG_LABEL[lang]}’s default`, same: `default ${lang} ${JSON.stringify(version)}`, last: true, run: () => tc.defaults!.set(lang, version) }) } } : {}),
        ...(tc.older ? { older: {
            ...tc.older,
            replace: (lang, installed, replaces) => change(langLane(lang), `the older ${LANG_LABEL[lang]} being replaced`, () => tc.older!.replace(lang, installed, replaces)),
            chose: (lang, version) => change(langLane(lang), `the change of ${LANG_LABEL[lang]}’s default`, () => tc.older!.chose(lang, version)),
            left: (lang, version) => change(langLane(lang), `the ${LANG_LABEL[lang]} update`, () => tc.older!.left(lang, version)),
            ...(tc.older.removeOlder ? { removeOlder: (lang: DefaultLang, versions: readonly string[]) => change(langLane(lang), `the older ${LANG_LABEL[lang]} being removed`, () => tc.older!.removeOlder!(lang, versions)) } : {}),
        } } : {}),
        ...(tc.machinePath ? { machinePath: {
            ...tc.machinePath,
            apply: (consent) => change('path', 'the change of your PATH', () => tc.machinePath!.apply(consent)),
            remove: () => change('path', 'the change of your PATH', () => tc.machinePath!.remove()),
        } } : {}),
        ...(tc.composer ? { composer: {
            ...tc.composer,
            // The line stands in a startup file the PATH's own lines stand in too: the two never write one at once.
            removeAlias: (file, text, consent) => (consent !== true ? tc.composer!.removeAlias(file, text, consent) : change('path', 'the old Composer line being taken out', () => tc.composer!.removeAlias(file, text, consent))),
            ...(tc.composer.pass ? { pass: () => change('tool composer', 'Genie’s own look for a newer Composer', () => tc.composer!.pass!()) } : {}),
        } } : {}),
    };
}

/** An install that was ended says so in these words, whatever its last command said of it. What it had come to is taken away where it was made. */
async function unlessStopped<T extends { readonly kind: string }>(signal: AbortSignal, what: string, run: () => T | Promise<T>): Promise<T> {
    const stopped = () => ({ kind: 'not-installed', reason: `${what} was stopped. Nothing was installed` }) as unknown as T;
    try {
        const outcome = await run();
        return signal.aborted && outcome.kind === 'not-installed' ? stopped() : outcome;
    } catch (error) {
        if (signal.aborted) return stopped();
        throw error;
    }
}

const isDefault = (lang: DefaultLang, version: string) => ({ kind: 'refused' as const, reason: `${LANG_LABEL[lang]} ${version} is the default; make another version the default (or use the system's) first, then remove it` });

/** One language at a time, for what goes through them all: a language nobody works on is never waited for by the others. */
export async function eachLanguage<T>(lanes: WorkLanes | undefined, run: (lang: DefaultLang) => Promise<readonly T[]>): Promise<T[]> {
    const all: T[] = [];
    for (const lang of DEFAULT_LANGS) all.push(...await (lanes ? lanes.run({ lanes: [langLane(lang)], says: `the older ${LANG_LABEL[lang]} being taken away`, run: () => run(lang) }) : run(lang)));
    return all;
}
