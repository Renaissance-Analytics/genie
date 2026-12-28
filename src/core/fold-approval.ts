import { visibleApprovalText, type ApprovalTextPart } from './approval-text.js';

/**
 * A LONG APPROVAL, FOLDED (Tynn #1255): its first lines, how much there is, and one press for all of it. Never cut in silence:
 * whatever Genie names in the part that is folded away (`visibleApprovalText`) is said beside it, so nobody approves something
 * hidden without being told that it is there; and a line that is itself a warning is never folded away.
 *
 * How many lines a text takes is worked out from the width of a card, not measured: a card that is a line longer or shorter
 * than thought is still a short one.
 */
export interface ApprovalBlock {
    /** Genie's words before it, in bold. */
    readonly label?: string | undefined;
    readonly text: string;
    /** How many characters of it fit on a line. */
    readonly columns: number;
    /** It is as tall as so many lines whatever it says (a link that must be tall enough to press). */
    readonly tall?: number | undefined;
    /** Genie's own warning: drawn whole wherever the fold is. */
    readonly keep?: boolean | undefined;
}
export interface FoldedApproval {
    /** What is drawn of each block, in their order; null: it is folded away whole. */
    readonly shown: readonly (readonly ApprovalTextPart[] | null)[];
    /** What Genie names in the rest, and how often. */
    readonly named: readonly { readonly text: string; readonly count: number }[];
    /** How long all of it is, in words. */
    readonly size: string;
}

/** Whether the block at `at` is drawn whole. */
export function drawnWhole(folded: FoldedApproval, blocks: readonly ApprovalBlock[], at: number): boolean {
    const text = (parts: readonly ApprovalTextPart[]): string => parts.map((p) => p.text).join('');
    const shown = folded.shown[at];
    return shown != null && text(shown) === text(visibleApprovalText(blocks[at]!.text));
}

/** Up to so many lines are drawn whole; a longer one is folded to the second number. */
export const WHOLE_LINES = 9;
export const FOLDED_LINES = 7;

/** Where `room` lines of these parts end: what is before it, what is after it, and the lines used. */
function cut(parts: readonly ApprovalTextPart[], columns: number, room: number, from: number): { before: ApprovalTextPart[]; after: ApprovalTextPart[]; lines: number } {
    const before: ApprovalTextPart[] = [];
    let line = 1, column = from;
    while (column > columns) { line += 1; column -= columns; }
    for (const [i, part] of parts.entries()) {
        const chars = [...part.text];
        for (const [n, ch] of chars.entries()) {
            if (ch === '\n') { line += 1; column = 0; } else if (column === columns) { line += 1; column = 1; } else column += 1;
            // A line break that ends the last line is not a line of its own yet.
            if (line <= room || (ch === '\n' && line === room + 1 && n === chars.length - 1 && i === parts.length - 1)) continue;
            // What Genie names is said whole or not at all.
            const kept = part.named ? '' : chars.slice(0, n).join('');
            if (kept) before.push({ text: kept, named: false });
            return { before, after: [part.named ? part : { text: chars.slice(n).join(''), named: false }, ...parts.slice(i + 1)], lines: room };
        }
        before.push(part);
    }
    return { before, after: [], lines: Math.min(line, room) };
}

/** Folded, or null when all of it is short enough to be drawn as it is. */
export function foldApproval(blocks: readonly ApprovalBlock[]): FoldedApproval | null {
    const run = (limit: number): { shown: (ApprovalTextPart[] | null)[]; rest: ApprovalTextPart[] } => {
        const shown: (ApprovalTextPart[] | null)[] = [], rest: ApprovalTextPart[] = [];
        let left = limit;
        for (const block of blocks) {
            const parts = visibleApprovalText(block.text), tall = block.tall ?? 0;
            if (block.keep) { shown.push(parts); left -= cut(parts, block.columns, Infinity, [...(block.label ?? '')].length + 2).lines; continue; }
            if (rest.length > 0 || left <= 0 || tall > left) { shown.push(null); rest.push(...visibleApprovalText(block.label ?? ''), ...parts); continue; }
            const { before, after, lines } = cut(parts, block.columns, left, block.label ? [...block.label].length + 2 : 0);
            shown.push(before);
            rest.push(...after);
            left -= Math.max(lines, tall);
        }
        return { shown, rest };
    };
    if (run(WHOLE_LINES).rest.length === 0) return null;
    const { shown, rest } = run(FOLDED_LINES);
    const counts = new Map<string, number>();
    for (const part of rest) if (part.named) counts.set(part.text, (counts.get(part.text) ?? 0) + 1);
    const breaks = blocks.reduce((n, b) => n + (b.text.match(/\n/g)?.length ?? 0), 0);
    const size = breaks > 0 ? `${breaks + blocks.length} lines` : `${blocks.reduce((n, b) => n + [...b.text].length, 0).toLocaleString('en-US')} characters`;
    return { shown, named: [...counts].map(([text, count]) => ({ text, count })), size };
}
