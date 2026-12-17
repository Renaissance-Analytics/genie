/**
 * WHAT'S NEW, ONCE PER VERSION (Tynn #762; Genie 1's `whats_new_seen_version`). The words are the release's own
 * (docs/releases/v<version>.md), its "What's new" section ONLY: the migration and build notes there are for the people
 * shipping it, not the person using it (the owner: no migration or dev notes in the product).
 */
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
