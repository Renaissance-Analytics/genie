import { DOTNET_RELEASES_INDEX } from './dotnet-versions.js';
import { GO_CURRENT_INDEX, goArchiveName, goShaFromIndex } from './go-versions.js';
import { JAVA_ID, JAVA_LINES, javaDownloadUrl, javaIdOf, javaLatestUrl, type JavaOs } from './java-versions.js';
import { NODE_INDEX, NODE_SCHEDULE, nodeIndexFile } from './node-versions.js';
import { newestFirst } from './patch-line.js';
import { PYTHON_CYCLE, PYTHON_RELEASES, PYTHON_WIN_INDEX, pythonShaFromIndex } from './python-versions.js';
import { RUBYINSTALLER_DOWNLOADS, RUBY_BRANCHES, RUBY_INDEX, rubyInstallerPackages, rubyShaFromIndex } from './ruby-versions.js';
import { RUST_STABLE_CHANNEL, rustStable, rustTriple } from './rust-versions.js';

/**
 * THE VERSIONS OF A LANGUAGE COME FROM WHO MAKES IT (Tynn #984; the owner, 2026-11-20: "We should not have to manually build in and
 * update for new versions of libraries like php, python, node, etc."). The pure half: what each vendor's own lists say, read into
 * one shape, and which of those the page offers. main/language-release-feed.ts fetches them and keeps the last good answer; PHP has
 * its own (core/php-releases.ts).
 *
 * Nothing of an answer is trusted beyond numbers: a version is `x.y.z` (Java's `25.0.5+8`), and every address is built here from it.
 */

export const FEED_LANGS = ['node', 'python', 'go', 'ruby', 'java', 'dotnet', 'rust'] as const;
export type FeedLang = (typeof FEED_LANGS)[number];
export const isFeedLang = (lang: string): lang is FeedLang => (FEED_LANGS as readonly string[]).includes(lang);

export interface FeedMachine { readonly platform: 'win32' | 'linux' | 'darwin'; readonly arch: 'x64' | 'arm64' }

export interface LanguageOffer {
    readonly version: string;
    /** `24`, `25`; `3.15`, `10.0`, `1.27`. */
    readonly line: string;
    /** The day (or month) its vendor stopped fixing this line. */
    readonly ended?: string;
    /** The line's newest, when its vendor makes no build of that for this machine: `version` is the last there is. */
    readonly ahead?: string;
    /** python.org's number of the release, which its list of files is asked by. */
    readonly release?: number;
    /** RubyInstaller's own number of the package: `4.0.10-1`. */
    readonly pkg?: number;
}

export interface LanguageList {
    /** When it was read (ms since epoch). */
    readonly at: number;
    /** The lines still fixed, newest first; then those that are not, newest first. */
    readonly offers: readonly LanguageOffer[];
}

/** Who a language's list comes from, as the page names it. */
export const VENDOR: Readonly<Record<FeedLang, string>> = { node: 'nodejs.org', python: 'python.org', go: 'go.dev', ruby: 'ruby-lang.org', java: 'Adoptium', dotnet: 'Microsoft', rust: 'rust-lang.org' };

/**
 * EVERY HOST A LANGUAGE'S LISTS AND FILES MAY COME FROM, each redirect included (main/feature-download.ts refuses any other). go.dev
 * sends its files to dl.google.com, GitHub its releases to release-assets.
 */
const GITHUB_FILES = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'];
export const VENDOR_HOSTS: Readonly<Record<FeedLang, readonly string[]>> = {
    node: ['nodejs.org', 'raw.githubusercontent.com'],
    python: ['www.python.org', 'peps.python.org'],
    go: ['go.dev', 'dl.google.com'],
    ruby: ['cache.ruby-lang.org', 'raw.githubusercontent.com', 'rubyinstaller.org', ...GITHUB_FILES],
    java: ['api.adoptium.net', ...GITHUB_FILES],
    dotnet: ['builds.dotnet.microsoft.com'],
    rust: ['static.rust-lang.org'],
};

/** Whether Genie installs this language here at all: nothing is read for one it does not. */
export function readsVersions(lang: FeedLang, { platform, arch }: FeedMachine): boolean {
    if (lang === 'python' || lang === 'ruby' || lang === 'java') return platform !== 'darwin';
    return !(lang === 'rust' && platform === 'win32' && arch === 'arm64');
}

const PLAIN = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const DAY = /^\d{4}-\d{2}(?:-\d{2})?$/;

export function offerLine(lang: FeedLang, version: string): string {
    const parts = version.split(/[.+]/);
    return lang === 'node' || lang === 'java' ? parts[0]! : parts.slice(0, 2).join('.');
}

export const versionShape = (lang: FeedLang, version: string): boolean => (lang === 'java' ? version.length <= 40 && JAVA_ID.test(version) : PLAIN.test(version));

/** A list that could not be read: which host, and whether it gave no answer or one that is not that list. */
export class ListUnread extends Error {
    readonly host: string;
    readonly why: 'unread' | 'odd';
    constructor(host: string, why: 'unread' | 'odd', detail: string) {
        super(`${host}: ${detail}`);
        this.host = host;
        this.why = why;
    }
}

/** The body, or `null` for a 404. Throws ListUnread when there is no answer. */
export type AskVendor = (url: string) => Promise<string | null>;

export const vendorHost = (url: string): string => new URL(url).hostname.replace(/^www[.]/, '');
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const records = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : []);

async function textOf(ask: AskVendor, url: string): Promise<string> {
    const body = await ask(url);
    if (body === null) throw new ListUnread(vendorHost(url), 'unread', 'HTTP 404');
    return body;
}

function parsed(url: string, body: string): unknown {
    try { return JSON.parse(body) as unknown; } catch { throw new ListUnread(vendorHost(url), 'odd', 'its answer is not JSON'); }
}

async function recordOf(ask: AskVendor, url: string): Promise<Record<string, unknown>> {
    const found = parsed(url, await textOf(ask, url));
    if (!isRecord(found)) throw new ListUnread(vendorHost(url), 'odd', 'its answer is not that list');
    return found;
}

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** Lines that ended this long ago or less are still offered: a project may need one, and Genie does not decide that. */
const ENDED_MONTHS = 24;
export function endedLately(ended: string, now: number): boolean {
    const from = new Date(now);
    from.setUTCMonth(from.getUTCMonth() - ENDED_MONTHS);
    return (ended.length === 7 ? `${ended}-31` : ended) >= from.toISOString().slice(0, 10);
}

/** The newest of each line among `versions`. */
function newestByLine(lang: FeedLang, versions: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const v of versions) {
        if (!versionShape(lang, v)) continue;
        const line = offerLine(lang, v), have = out.get(line);
        if (have === undefined || newestFirst(v, have) < 0) out.set(line, v);
    }
    return out;
}

const comesLast = (o: LanguageOffer): number => (o.ended !== undefined || o.ahead !== undefined ? 1 : 0);
const inOrder = (offers: readonly LanguageOffer[]): LanguageOffer[] => [...offers].sort((a, b) => comesLast(a) - comesLast(b) || newestFirst(a.version, b.version));
const aheadOf = (top: string | undefined, version: string): { ahead?: string } => (top !== undefined && newestFirst(top, version) < 0 ? { ahead: top } : {});

async function readNode(ask: AskVendor, m: FeedMachine, now: number): Promise<LanguageOffer[]> {
    const index = records(parsed(NODE_INDEX, await textOf(ask, NODE_INDEX)));
    const schedule = await recordOf(ask, NODE_SCHEDULE);
    const file = nodeIndexFile(m.platform, m.arch);
    const lts = index.filter((e) => str(e['lts']) !== '' && Array.isArray(e['files']) && e['files'].includes(file)).map((e) => str(e['version']).replace(/^v/, ''));
    return [...newestByLine('node', lts)].flatMap(([line, version]) => {
        const plan = schedule[`v${line}`];
        const end = isRecord(plan) ? str(plan['end']) : '';
        return DAY.test(end) ? [{ version, line, ...(end <= dayOf(now) ? { ended: end } : {}) }] : [];
    });
}

async function readPython(ask: AskVendor, m: FeedMachine): Promise<LanguageOffer[]> {
    const windows = m.platform === 'win32';
    const releases = new Map<string, number>();
    for (const r of records(parsed(PYTHON_RELEASES, await textOf(ask, PYTHON_RELEASES)))) {
        const version = /^Python (\S+)$/.exec(str(r['name']))?.[1] ?? '';
        const release = /^https:\/\/www\.python\.org\/api\/v2\/downloads\/release\/(\d{1,9})\/$/.exec(str(r['resource_uri']))?.[1];
        if (PLAIN.test(version) && r['pre_release'] !== true && release !== undefined) releases.set(version, Number(release));
    }
    const cycle = await recordOf(ask, PYTHON_CYCLE);
    const source = newestByLine('python', [...releases.keys()]);
    if (source.size === 0) throw new ListUnread('python.org', 'odd', 'its releases are not in it');
    let builds = source;
    if (windows) {
        const body = await textOf(ask, PYTHON_WIN_INDEX);
        const index = parsed(PYTHON_WIN_INDEX, body);
        const named = new Set(records(isRecord(index) ? index['versions'] : null).map((v) => str(v['sort-version'])));
        builds = newestByLine('python', [...named].filter((v) => PLAIN.test(v) && pythonShaFromIndex(body, v, m.arch) !== null));
    }
    return [...builds].flatMap(([line, version]) => {
        const c = cycle[line];
        const status = isRecord(c) ? str(c['status']) : '', end = isRecord(c) ? str(c['end_of_life']) : '';
        const over = status === 'end-of-life' && DAY.test(end);
        if (status !== 'bugfix' && status !== 'security' && !over) return [];
        return [{ version, line, ...(over ? { ended: end } : {}), ...aheadOf(source.get(line), version), ...(windows ? {} : { release: releases.get(version)! }) }];
    });
}

async function readGo(ask: AskVendor, m: FeedMachine): Promise<LanguageOffer[]> {
    const body = await textOf(ask, GO_CURRENT_INDEX);
    const stable = records(parsed(GO_CURRENT_INDEX, body)).filter((r) => r['stable'] === true).map((r) => str(r['version']).replace(/^go/, ''))
        .filter((v) => PLAIN.test(v) && goShaFromIndex(body, goArchiveName(v, m.platform, m.arch)) !== null);
    return [...newestByLine('go', stable)].map(([line, version]) => ({ version, line }));
}

/** ruby-lang.org's list of its branches: `name`, `status` and, once it has ended, `eol_date` of each. */
function rubyBranches(yml: string): Map<string, { readonly status: string; readonly ended: string }> {
    const out = new Map<string, { status: string; ended: string }>();
    for (const block of yml.split(/^- /m).slice(1)) {
        const field = (name: string): string => new RegExp(`^\\s*${name}:[ \\t]*['"]?([^'"\\r\\n#]*)`, 'm').exec(block)?.[1]?.trim() ?? '';
        if (/^\d+\.\d+$/.test(field('name'))) out.set(field('name'), { status: field('status'), ended: field('eol_date') });
    }
    return out;
}

async function readRuby(ask: AskVendor, m: FeedMachine): Promise<LanguageOffer[]> {
    const index = await textOf(ask, RUBY_INDEX);
    const named = new Set(index.split(/\r?\n/).map((l) => /^ruby-(\d+\.\d+\.\d+)\t/.exec(l)?.[1] ?? ''));
    // The checksum of the newest of each line alone: the list is long, and looked through for each.
    const source = newestByLine('ruby', [...named]);
    for (const [line, version] of [...source]) if (rubyShaFromIndex(index, version) === null) source.delete(line);
    if (source.size === 0) throw new ListUnread(vendorHost(RUBY_INDEX), 'odd', 'its list names no Ruby');
    const branches = rubyBranches(await textOf(ask, RUBY_BRANCHES));
    if (branches.size === 0) throw new ListUnread(vendorHost(RUBY_BRANCHES), 'odd', "Ruby's branches are not in it");
    const page = m.platform === 'win32' ? await textOf(ask, RUBYINSTALLER_DOWNLOADS) : null;
    const packages = new Map(page === null ? [] : rubyInstallerPackages(page, m.arch).map((p) => [p.version, p.pkg] as const));
    return [...(page === null ? source : newestByLine('ruby', [...packages.keys()]))].flatMap(([line, version]) => {
        const b = branches.get(line);
        const over = b?.status === 'eol' && DAY.test(b.ended);
        if (b === undefined || !(over || /maintenance$/.test(b.status))) return [];
        const pkg = packages.get(version);
        return [{ version, line, ...(over ? { ended: b.ended } : {}), ...aheadOf(source.get(line), version), ...(pkg !== undefined ? { pkg } : {}) }];
    });
}

async function readJava(ask: AskVendor, m: FeedMachine): Promise<LanguageOffer[]> {
    const os = m.platform as JavaOs;
    const lines = (await recordOf(ask, JAVA_LINES))['available_lts_releases'];
    const out: LanguageOffer[] = [];
    for (const line of Array.isArray(lines) ? lines : []) {
        if (!Number.isSafeInteger(line) || line < 1 || line > 999) continue;
        const url = javaLatestUrl(line, os, m.arch);
        const body = await ask(url);
        if (body === null) continue;
        // Only one whose archive is the one Genie would download. Java 8 counts its versions another way and is none.
        const ids = records(parsed(url, body)).flatMap((r) => {
            const release = str(r['release_name']), id = javaIdOf(release);
            const file = isRecord(r['binary']) && isRecord(r['binary']['package']) ? r['binary']['package'] : {};
            return release === `jdk-${id}` && versionShape('java', id) && offerLine('java', id) === String(line) && file['link'] === javaDownloadUrl(line, release, os, m.arch) ? [id] : [];
        });
        const version = ids.sort(newestFirst)[0];
        if (version !== undefined) out.push({ version, line: String(line) });
    }
    return out;
}

async function readDotnet(ask: AskVendor, _m: FeedMachine, now: number): Promise<LanguageOffer[]> {
    return records((await recordOf(ask, DOTNET_RELEASES_INDEX))['releases-index']).flatMap((c) => {
        const line = str(c['channel-version']), version = str(c['latest-sdk']), phase = str(c['support-phase']), end = str(c['eol-date']);
        const over = DAY.test(end) && (phase === 'eol' || end <= dayOf(now));
        if (!PLAIN.test(version) || offerLine('dotnet', version) !== line || !(over || phase === 'active' || phase === 'maintenance')) return [];
        return [{ version, line, ...(over ? { ended: end } : {}) }];
    });
}

async function readRust(ask: AskVendor, m: FeedMachine): Promise<LanguageOffer[]> {
    const version = rustStable(await textOf(ask, RUST_STABLE_CHANNEL), rustTriple(m.platform, m.arch));
    return version === null ? [] : [{ version, line: offerLine('rust', version) }];
}

const READ: Readonly<Record<FeedLang, (ask: AskVendor, m: FeedMachine, now: number) => Promise<LanguageOffer[]>>> = {
    node: readNode, python: readPython, go: readGo, ruby: readRuby, java: readJava, dotnet: readDotnet, rust: readRust,
};

/**
 * What the vendor has for this machine now: the newest of every line, the ended ones too (which are offered is {@link offeredVersions}'
 * to say). Throws ListUnread: no answer, or one that names no line still fixed.
 */
export async function readOffers(lang: FeedLang, ask: AskVendor, machine: FeedMachine, now: number): Promise<LanguageOffer[]> {
    const offers = inOrder((await READ[lang](ask, machine, now)).filter((o) => versionShape(lang, o.version)));
    if (offers.every((o) => o.ended !== undefined)) throw new ListUnread(VENDOR[lang], 'odd', 'its answer names nothing to install here');
    return offers;
}

/**
 * Whether an answer goes back on what was known: a line's newest is lower than before, or a line is gone that neither ended nor made
 * way for a newer one. A vendor that took a version back does this, and so does a stale mirror: it counts once it is said twice.
 */
export function goesBack(before: readonly LanguageOffer[], after: readonly LanguageOffer[], now: number): boolean {
    const top = (list: readonly LanguageOffer[]): string | undefined => list.map((o) => o.version).sort(newestFirst)[0];
    const was = top(before), is = top(after);
    const grew = was !== undefined && is !== undefined && newestFirst(is, was) < 0;
    return before.some((o) => {
        const same = after.find((a) => a.line === o.line);
        if (same !== undefined) return newestFirst(o.version, same.version) < 0;
        return !grew && !(o.ended !== undefined && !endedLately(o.ended, now));
    });
}

function storedOffer(lang: FeedLang, o: unknown): LanguageOffer | null {
    if (!isRecord(o)) return null;
    const { ended, ahead, release, pkg } = o;
    const version = str(o['version']), line = str(o['line']);
    if (!versionShape(lang, version) || offerLine(lang, version) !== line) return null;
    if (ended !== undefined && !DAY.test(str(ended))) return null;
    if (ahead !== undefined && !(PLAIN.test(str(ahead)) && offerLine(lang, str(ahead)) === line)) return null;
    for (const n of [release, pkg]) if (n !== undefined && !(Number.isSafeInteger(n) && (n as number) > 0 && (n as number) < 1e9)) return null;
    return {
        version, line,
        ...(ended !== undefined ? { ended: str(ended) } : {}), ...(ahead !== undefined ? { ahead: str(ahead) } : {}),
        ...(release !== undefined ? { release: release as number } : {}), ...(pkg !== undefined ? { pkg: pkg as number } : {}),
    };
}

/** What is stored of the lists between runs. It is a file: each part is checked as an answer is, and a wrong one was never read. */
export function parseStoredLists(stored: string | null): Partial<Record<FeedLang, LanguageList>> {
    let all: unknown;
    try { all = JSON.parse(stored ?? ''); } catch { return {}; }
    const out: Partial<Record<FeedLang, LanguageList>> = {};
    for (const lang of isRecord(all) ? FEED_LANGS : []) {
        const list = (all as Record<string, unknown>)[lang];
        if (!isRecord(list) || typeof list['at'] !== 'number' || !Number.isFinite(list['at']) || list['at'] < 0 || !Array.isArray(list['offers'])) continue;
        const offers = list['offers'].map((o) => storedOffer(lang, o));
        if (offers.length > 0 && offers.length <= 100 && offers.every((o): o is LanguageOffer => o !== null)) out[lang] = { at: list['at'], offers: inOrder(offers) };
    }
    return out;
}

/**
 * THE LISTS THIS PROCESS USES, one each, set by the feed (as PHP's catalog is): the page, the card's newest version and the
 * installer read the same one.
 *
 * A version that was offered stays installable until Genie restarts: a list read again between the look and the press must not turn
 * "Update to 3.15.3" into something else. Its checksum is asked for at the press all the same.
 */
const lists = new Map<FeedLang, LanguageList>();
const shown = new Map<string, LanguageOffer>();

/** `null`: never read. */
export const languageList = (lang: FeedLang): LanguageList | null => lists.get(lang) ?? null;
export function setLanguageList(lang: FeedLang, list: LanguageList | null): void {
    if (list === null) {
        lists.delete(lang);
        for (const key of [...shown.keys()]) if (key.startsWith(`${lang}:`)) shown.delete(key);
        return;
    }
    lists.set(lang, list);
    for (const o of list.offers) shown.set(`${lang}:${o.version}`, o);
}
/** The newest of every line its vendor names, for an update that stays in one. */
export const newestOfLines = (lang: FeedLang): readonly LanguageOffer[] => lists.get(lang)?.offers ?? [];
/** What is offered to install: each line, unless it ended long ago. One that did is offered its last patch where it is installed. */
export function offeredVersions(lang: FeedLang, installed: ReadonlySet<string> = new Set()): readonly LanguageOffer[] {
    const at = lists.get(lang)?.at ?? 0;
    const here = new Set([...installed].map((v) => offerLine(lang, v)));
    return newestOfLines(lang).filter((o) => o.ended === undefined || endedLately(o.ended, at) || here.has(o.line));
}
export const offerOf = (lang: FeedLang, version: string): LanguageOffer | null => shown.get(`${lang}:${version}`) ?? null;

/** Why a version that is in no list is not installed. */
export function notOffered(lang: FeedLang, name: string, version: string): string {
    const have = offeredVersions(lang).map((o) => o.version);
    return `Genie has no installer for ${name} ${version}; ${have.length > 0 ? `${VENDOR[lang]} offers ${have.join(', ')}` : `the versions of ${VENDOR[lang]} have not been read yet`}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** `2026-11-10` → "on 10 November 2026"; `2026-10` → "in October 2026". */
function dayWords(day: string): string {
    const [y, m, d] = day.split('-');
    const month = `${MONTHS[Number(m) - 1] ?? m} ${y}`;
    return d === undefined ? `in ${month}` : `on ${Number(d)} ${month}`;
}

/** What the person reads beside a version of a line that ended, or that is not the newest of its line. */
export function offerNote(lang: FeedLang, o: LanguageOffer): string | null {
    const words = [
        ...(o.ended !== undefined ? [`Ended ${dayWords(o.ended)}. Gets no more fixes.`] : []),
        ...(o.ahead !== undefined ? [`${lang === 'ruby' ? 'RubyInstaller' : VENDOR[lang]} makes no Windows build of ${o.ahead}. This is ${o.version}.`] : []),
    ];
    return words.length > 0 ? words.join(' ') : null;
}

export interface AvailableVersion {
    readonly version: string;
    readonly installed: boolean;
    /** Java's: its lines go by number. */
    readonly line?: number;
    /** Its line ended, or its vendor makes no current build here: said beside it, and never the main button (Tynn #984). */
    readonly note?: string;
}

/** What the page lists to install. */
export function availableFrom(lang: FeedLang, installed: ReadonlySet<string>): AvailableVersion[] {
    return offeredVersions(lang, installed).map((o) => {
        const note = offerNote(lang, o);
        return { version: o.version, ...(lang === 'java' ? { line: Number(o.line) } : {}), installed: installed.has(o.version), ...(note !== null ? { note } : {}) };
    });
}

/** Whether a version is the very first of its line, for a language whose lines begin at `.0`. */
const firstOfLine = (lang: string, version: string): boolean => (lang === 'python' || lang === 'ruby' || lang === 'go' ? /\.0$/.test(version) : lang === 'dotnet' && /\.0\.100$/.test(version));

/**
 * THE ONE THE MAIN BUTTON INSTALLS on a machine that has none: the newest line that is still fixed and has had its first patch. A
 * line that ended, or that has no current build here, only when there is nothing else.
 */
export function mainOffer<T extends { readonly version: string; readonly note?: string }>(lang: string, offers: readonly T[]): T | undefined {
    const current = offers.filter((o) => o.note === undefined);
    if (lang === 'java') current.sort((a, b) => newestFirst(a.version, b.version));
    return current.find((o) => !firstOfLine(lang, o.version)) ?? current[0] ?? offers[0];
}

/** How the list on the page stands. */
export interface ListState {
    /** Who it comes from. */
    readonly from: string;
    /** When it was read; `null`: never. */
    readonly at: number | null;
    /** The last try came to nothing: no answer, one that is not that list, or one with older versions than before. */
    readonly problem?: { readonly why: 'unread' | 'odd' | 'older'; readonly host: string };
    /** Never read, and Genie has one of its own (PHP): the one it came with. */
    readonly baked?: true;
}

function ageWords(ms: number): string {
    const hours = Math.floor(Math.max(0, ms) / 3_600_000), days = Math.floor(hours / 24);
    return days >= 1 ? `${days} day${days === 1 ? '' : 's'} old` : hours >= 1 ? `${hours} hour${hours === 1 ? '' : 's'} old` : 'less than an hour old';
}

/** Said wherever "up to date" would claim more than Genie knows; `at`: when it last could look, `null` where that is not known. */
export function notLookedWords(at: number | null, now: number): string {
    return `Could not look for newer versions.${at === null ? '' : ` Last looked ${ageWords(now - at).replace(/old$/, 'ago')}.`}`;
}

/** What the page says of the list; `null`: nothing is wrong with it. */
export function listWords(state: ListState | undefined, now: number): string | null {
    if (state === undefined || (state.problem === undefined && state.at !== null)) return null;
    if (state.problem === undefined) return `The versions have not been read from ${state.from} yet.`;
    const { why, host } = state.problem;
    const what = why === 'unread' ? `${host} could not be read.` : why === 'odd' ? `${host} answered with something Genie cannot use.` : `${host} names older versions than before. Genie keeps its list until that is certain.`;
    if (state.at === null && state.baked) return `${what} This list came with this Genie.`;
    return state.at === null ? `${what} Genie does not know which versions there are.` : `${what} This list is ${ageWords(now - state.at)}.`;
}
