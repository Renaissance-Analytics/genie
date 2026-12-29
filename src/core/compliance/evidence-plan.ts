import { CONTROLS } from './content/controls.js';
import { answersBy, leftOut, placesOf, UNREAD, type Answer } from './gap-review.js';
import type { AnsweredBy } from './profile.js';
import { oneLine, resultWord } from './report.js';
import { NOT_LOOKED_UP, type LookUp, type ReviewStep } from './review-steps.js';
import { withPlace, type TableInput, type TableRow } from './tables.js';
import type { Control } from './types.js';

/**
 * AN EVIDENCE PLAN (Tynn #517), pure: for each control somebody chose, who has it in hand, what would show it and how often. The last
 * two come from the control's own record; the session only looks where the repo already makes or keeps such evidence.
 *
 * AN OWNER IS WHO A PERSON NAMED IN THIS RUN. Nobody is guessed: not from git, not from a file, not from an earlier plan, which
 * anybody can have edited, and not from an agent.
 */
export const EVIDENCE_PLAN = 'evidence-plan';
const PER_STEP = 10;
const LONGEST_NAME = 80;
export interface Chosen {
    readonly control: Control;
    readonly owner: string | null;
}

type Refused = { readonly ok: false; readonly reason: string };
const refuse = (reason: string): Refused => ({ ok: false, reason });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What a caller chose, checked, in the order of the records. `by` is the host's word for who that is. */
export function chosenOf(given: unknown, by: AnsweredBy, all: readonly Control[] = CONTROLS): { readonly ok: true; readonly chosen: readonly Chosen[] } | Refused {
    const list = isRecord(given) ? given.controls : undefined;
    if (!Array.isArray(list) || list.length === 0) return refuse(by === 'agent' ? 'Give the ids of the controls to plan for in `controls`; `applies` has them.' : 'Choose at least one control.');
    const chosen = new Map<string, Chosen>();
    for (const one of list as unknown[]) {
        const control = isRecord(one) ? all.find((c) => c.id === one.id) : undefined;
        if (!isRecord(one) || control === undefined) return refuse('One of the controls is one that Genie does not have.');
        if (chosen.has(control.id)) return refuse(`${control.id} is chosen twice.`);
        if (one.owner !== undefined && by === 'agent') return refuse('Only a person says who owns a control. Leave the owner out.');
        if (one.owner !== undefined && typeof one.owner !== 'string') return refuse(`The owner of ${control.id} is no name.`);
        const owner = oneLine(one.owner ?? ''), word = resultWord(owner);
        if (owner.length > LONGEST_NAME) return refuse(`The owner of ${control.id} is longer than ${LONGEST_NAME} characters.`);
        if (word !== null) return refuse(`The owner of ${control.id} has "${word}" in it, which reads as a result. Name them another way.`);
        chosen.set(control.id, { control, owner: owner === '' ? null : owner });
    }
    return { ok: true, chosen: all.flatMap((c) => chosen.get(c.id) ?? []) };
}

const RULES = `Somebody plans what evidence to collect for the controls below. Find where this repo already makes or keeps some of it: tests, checks in CI, logs, exports, scripts, settings.

For each control give:
- "id": its id.
- "seen": places in the repo that make or keep evidence of the kind named below.

Each of "seen" is one place:
- "text": one short sentence in your own words about what is in that place. Never about a company or its people: a repo does not show what they do elsewhere.
- "where": the file with its line, like src/file.ts:12.
- "line": some words copied exactly from that line. Genie looks them up, and leaves out a place where they are not. Never take a key, a password or a person's data: take other words of the line.
- "quotes": only for what a comment or a text claims, in its own words.

At most 15 places for one control, those that matter most. When you find nothing, leave the list empty. Do not guess, do not name an owner, and collect or run nothing.

${NOT_LOOKED_UP}

Answer with JSON and nothing else:
{"controls": [{"id": "CTRL-ID", "seen": [{"text": "What is there", "where": "src/file.ts:12", "line": "words of line 12"}]}]}

## The controls`;

const asked = ({ control: c }: Chosen): string => `### ${c.id}: ${c.title}\n\nWhat would show it: ${c.evidence}`;
const stepAt = (i: number): string => `controls-${Math.floor(i / PER_STEP) + 1}`;
export const planSteps = (chosen: readonly Chosen[]): readonly ReviewStep[] => [...new Set(chosen.map((_, i) => stepAt(i)))].map((id) => ({ id, prompt: [RULES, ...chosen.filter((_, i) => stepAt(i) === id).map(asked)].join('\n\n') }));

async function rowOf({ control: c, owner }: Chosen, given: Answer | null, by: AnsweredBy, look: LookUp): Promise<TableRow> {
    const found = await placesOf('seen', given?.get(c.id)?.seen, c.id, look);
    const repo = [...[...found.real, ...found.claims].map(withPlace), ...leftOut(found.unused)];
    return {
        key: c.id, subject: c.title,
        lists: {
            owner: [owner === null ? 'Not named yet. A person has to say who.' : by === 'guest' ? `${owner} (named by a guest)` : owner],
            evidence: [c.evidence, ...c.not_in_a_repo.map((text) => `Outside the repo: ${text}`)],
            cadence: [c.cadence],
            repo: repo.length > 0 ? repo : [given === null ? UNREAD : 'The review named nothing. It can be there under another name, or be kept elsewhere.'],
        },
    };
}

/** The plan, out of what each step answered. Throws when no step's answer can be read. */
export async function planReport(chosen: readonly Chosen[], by: AnsweredBy, outputs: Readonly<Record<string, unknown>>, look: LookUp): Promise<TableInput> {
    const answers = new Map(planSteps(chosen).map(({ id }) => [id, answersBy(outputs[id], 'controls', 'id')]));
    if ([...answers.values()].every((a) => a === null)) throw new Error('no answer can be read');
    const rows: TableRow[] = [];
    for (const [i, one] of chosen.entries()) rows.push(await rowOf(one, answers.get(stepAt(i)) ?? null, by, look));
    return { flow: EVIDENCE_PLAN, rows };
}
