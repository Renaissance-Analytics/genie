/**
 * WHAT'S NEW, ONCE PER VERSION (Tynn #762; Genie 1's `whats_new_seen_version`). The words are the release's own
 * (docs/releases/v<version>.md), its "What's new" section ONLY: the migration and build notes there are for the people
 * shipping it, not the person using it (the owner: no migration or dev notes in the product).
 */
import { compareTrackBuilds, parseTrackBuild } from './protocol-version.js';
import { compareGenieVersions } from './update-notes.js';

/** The "## What's new" section of a release's notes, without its heading; `null` when it has none. */
export function whatsNewSection(markdown: string): string | null {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const start = lines.findIndex((l) => /^##\s+What[’']s new\s*$/i.test(l.trim()));
    if (start === -1) return null;
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => /^##?\s/.test(l));
    const section = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
    return section.length > 0 ? section : null;
}

/** Where main sends the window to open What's new over the page (Help → What's new) — not a page of its own. */
export const WHATS_NEW_ROUTE = 'genie://whats-new';

/** Genie's documentation: the Genie pages of the Tynn docs site, on the Tynn this Genie uses (Tynn #762). */
export function genieDocsUrl(tynnHost: string): string {
    return `${tynnHost.replace(/\/+$/, '')}/docs/genie-getting-started`;
}

/**
 * What to show for the running version: its section, unless already seen or there is none to show. `shown` — the
 * person asked for it (Help → What's new, or "Genie" and the build number in the title bar, Tynn #1075) — shows it
 * although seen, and for a build with no notes of its own shows the latest update's: the newest notes at or below the
 * running version, never a newer build's. Not asked for, a build with no notes shows nothing.
 */
export function whatsNewFor(
    version: string,
    seen: string,
    notes: Readonly<Record<string, string>>,
    shown = false,
): { version: string; notes: string } | null {
    if (seen === version && !shown) return null;
    const raw = notes[version];
    const section = raw === undefined ? null : whatsNewSection(raw);
    if (section !== null) return { version, notes: section };
    if (!shown) return null;
    const latest = Object.keys(notes)
        .filter((v) => compareGenieVersions(v, version) <= 0)
        .sort((a, b) => compareGenieVersions(b, a))
        .map((v) => ({ version: v, notes: whatsNewSection(notes[v]!) }))
        .find((n): n is { version: string; notes: string } => n.notes !== null);
    return latest ?? null;
}

/** The parts of Genie with notes of their own under the launcher, in the order they are shown (Tynn #1075). */
export const NOTED_PARTS = ['host', 'client', 'browser'] as const;
export type NotedPart = (typeof NOTED_PARTS)[number];
export type PartBuilds = Readonly<Partial<Record<NotedPart, string>>>;

export interface PartNotes {
    readonly part: NotedPart;
    readonly build: string;
    /** `null`: there are none here for this build. */
    readonly notes: string | null;
}

export interface WhatsNew {
    readonly version: string;
    /** Every part's in one text, for a window that knows no parts. */
    readonly notes: string;
    /** Under the launcher: each part installed. Absent = the single app, whose notes are `notes`. */
    readonly parts?: readonly PartNotes[];
    /** With `parts`: the newest build of each whose What's New was closed; a part that is not in it was never seen. */
    readonly seen?: PartBuilds;
    /** The person asked for it: shown even where a build has no notes. */
    readonly asked?: boolean;
}

/** What a part's heading says, as in the Updates window: "Genie host 2026.12.29-1". */
export const partTitle = (part: NotedPart, build: string): string => `Genie ${part} ${build}`;

/** That build's own "What's new", by its release's tag (`host-v<build>`); never another build's. */
export function partNotes(part: NotedPart, build: string, book: Readonly<Record<string, string>>): PartNotes {
    const raw = book[`${part}-v${build}`];
    return { part, build, notes: raw === undefined ? null : whatsNewSection(raw) };
}

/**
 * WHAT WAS SEEN, PART BY PART (Tynn #1075): `whats_new_seen_version` holds their releases' tags, "host-v2026.12.29-1 client-v2026.12.30-1". The
 * parts are updated one after the other, so one build for all would hide the notes of the later one. A plain build, as it was kept before,
 * is every part's; any other value is none. An older Genie finds no version of its own in the tags, as in any version it does not know.
 */
export function seenOfParts(value: string): PartBuilds {
    if (parseTrackBuild(value) !== null) return Object.fromEntries(NOTED_PARTS.map((part) => [part, value]));
    return Object.fromEntries([...value.matchAll(/(?:^| )(host|client|browser)-v([^ ]+)/g)].flatMap(([, part, build]) => (parseTrackBuild(build!) === null ? [] : [[part!, build!]])));
}

/** That part at that build was not seen yet. One that went back to an earlier build is not new. */
export const partIsNew = (part: NotedPart, build: string, seen: PartBuilds): boolean => seen[part] === undefined || compareTrackBuilds(build, seen[part]) > 0;

/** What is kept once these were shown and closed: for each part the newest build there was. */
export function seenWith(value: string, shown: PartBuilds): string {
    const seen = seenOfParts(value);
    return NOTED_PARTS.flatMap((part) => {
        const build = shown[part], now = typeof build === 'string' && parseTrackBuild(build) !== null && partIsNew(part, build, seen) ? build : seen[part];
        return now === undefined ? [] : [`${part}-v${now}`];
    }).join(' ');
}

/**
 * WHAT'S NEW UNDER THE LAUNCHER (Tynn #1075): each part installed, with its build and its own notes, when one of them is new against what
 * was seen of it (`seenOfParts`). Its `version` is the newest build among them.
 */
export function whatsNewOfParts(builds: PartBuilds, seenValue: string, book: Readonly<Record<string, string>>, shown = false): WhatsNew | null {
    const seen = seenOfParts(seenValue);
    const parts = NOTED_PARTS.flatMap((part) => { const build = builds[part]; return build === undefined ? [] : [partNotes(part, build, book)]; });
    const version = parts.map((p) => p.build).sort(compareTrackBuilds).at(-1);
    if (version === undefined || (!shown && !parts.some((p) => partIsNew(p.part, p.build, seen)))) return null;
    const notes = parts.flatMap((p) => p.notes === null ? [] : [`### ${partTitle(p.part, p.build)}\n\n${p.notes}`]).join('\n\n');
    return { version, notes, parts, seen, ...(shown ? { asked: true } : {}) };
}
