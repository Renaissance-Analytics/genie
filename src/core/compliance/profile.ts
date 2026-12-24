import { claimsIn } from './claims.js';
import type { DecidingQuestion, IsoDate } from './types.js';
import { realDay } from './validate.js';

/**
 * THE WORKSPACE'S COMPLIANCE PROFILE (Tynn #510), pure: its answers to the deciding questions, kept in the repo at
 * `.ai/compliance/profile.json` so whoever works on the workspace reads the same ones.
 *
 * The file is DATA from a repo: anybody can have written it. So it is read strictly, and nothing it says in words is
 * passed on: an answer is yes or no, who gave it is one of three words, and an id that is not one is refused without being
 * repeated. A file that does not read whole is NOT KNOWN, which is never "no answers": what it was is still in it.
 */

/** Beneath the workspace's folder, `/` on every system. */
export const COMPLIANCE_DIR = '.ai/compliance';
export const PROFILE_FILE = 'profile.json';
/** The profile as a person finds it in the workspace. */
export const PROFILE_PATH = `${COMPLIANCE_DIR}/${PROFILE_FILE}`;
export const PROFILE_VERSION = 1;
/** Where one of its files is, as a person reads it. */
export const complianceFile = (name: string): string => `${COMPLIANCE_DIR}/${name}`;

export type YesNo = 'yes' | 'no';
/**
 * An agent answers from what it read in the repo; a person knows, and a guest is somebody the person let in (Tynn #1198).
 * It is what was WRITTEN DOWN, never proof of who answered: whoever can edit the file can write it. A guest is no more
 * than that word: the file is committed, so it holds no name and no account.
 */
export type AnsweredBy = 'person' | 'guest' | 'agent';

/** Whose answer replaces whose: a higher or the same one's. Nobody but the person changes what the person answered. */
const RANK: Readonly<Record<AnsweredBy, number>> = { agent: 0, guest: 1, person: 2 };
export const isAnsweredBy = (v: unknown): v is AnsweredBy => typeof v === 'string' && Object.hasOwn(RANK, v);

export interface ProfileAnswer {
    readonly answer: YesNo;
    readonly by: AnsweredBy;
    readonly on: IsoDate;
    /** The files an agent's answer rests on, with their lines. */
    readonly seen_in?: readonly string[];
}

export type Profile =
    /** Nobody answered anything yet: there is no file. */
    | { readonly state: 'none' }
    /** `raw` is the file as it is, so that a write keeps what this Genie does not read. */
    | { readonly state: 'known'; readonly answers: ReadonlyMap<string, ProfileAnswer>; readonly raw: Readonly<Record<string, unknown>> }
    /** There is a file and it cannot be read: why. */
    | { readonly state: 'not_known'; readonly reason: string };

/** Answers to give; `null` takes one back, and its question is open again. */
export type ProfileChanges = ReadonlyMap<string, YesNo | null>;

const QUESTION_ID = /^Q-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const isQuestionId = (id: string): boolean => id.length <= 80 && QUESTION_ID.test(id);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A place in the repo, and never a sentence: this is passed on, and anybody can have written the file. */
export const isPlace = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_@.()[\]+~/-]{1,200}(?::\d{1,7}){0,2}$/.test(v) && claimsIn(v.replace(/[^A-Za-z]+/g, ' ')).length === 0;
const placesOf = (v: unknown): readonly string[] => (Array.isArray(v) ? v.filter(isPlace).slice(0, 5) : []);
const isYesNo = (v: unknown): v is YesNo => v === 'yes' || v === 'no';

const NOT_WHOLE = 'The profile is not whole JSON. It may be half written, or hold a merge conflict.';
const NEWER = 'A newer Genie wrote this profile. Update Genie to read it.';
/** Said by the door to the folder (main/compliance-files.ts). */
export const FOLDER_AWAY = 'the workspace\'s folder is not there';

/**
 * What helps with a profile that is not known, from why it is not: `conflict` and `mend` are the file's own fault. With
 * `none` there is nothing in it to mend: the reason says what to do, and an agent sent to mend it would break it.
 */
export function helpFor(reason: string): 'conflict' | 'mend' | 'none' {
    if (reason.startsWith(NOT_WHOLE)) return 'conflict';
    return reason.startsWith(NEWER) || reason.includes(FOLDER_AWAY) ? 'none' : 'mend';
}

const notKnown = (reason: string): Profile => ({ state: 'not_known', reason });

/** The file's text as a profile; `null` is no file. */
export function readProfile(text: string | null): Profile {
    if (text === null) return { state: 'none' };
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return notKnown(NOT_WHOLE);
    }
    if (!isRecord(raw)) return notKnown('The profile is not a JSON object.');
    if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) return notKnown('The profile does not say its version.');
    if (raw.version > PROFILE_VERSION) return notKnown(NEWER);
    if (!isRecord(raw.answers)) return notKnown('The profile has no list of answers.');
    const answers = new Map<string, ProfileAnswer>();
    for (const [id, given] of Object.entries(raw.answers)) {
        if (!isQuestionId(id)) return notKnown('The profile answers something that is not a question.');
        if (!isRecord(given) || !isYesNo(given.answer)) return notKnown(`The profile's answer to ${id} is neither yes nor no.`);
        if (!isAnsweredBy(given.by)) return notKnown(`The profile does not say who answered ${id}.`);
        if (!realDay(given.on)) return notKnown(`The profile does not say when ${id} was answered.`);
        const seen_in = given.by === 'agent' ? placesOf(given.seen_in) : [];
        answers.set(id, { answer: given.answer, by: given.by, on: given.on, ...(seen_in.length > 0 ? { seen_in } : {}) });
    }
    return { state: 'known', answers, raw };
}

/** What a caller sent as answers, checked against the questions there are. */
export function profileChangesOf(given: unknown, questions: ReadonlyMap<string, DecidingQuestion>): ProfileChanges | null {
    if (!isRecord(given)) return null;
    const entries = Object.entries(given);
    if (entries.length === 0 || !entries.every(([id, v]) => questions.has(id) && (v === null || isYesNo(v)))) return null;
    return new Map(entries as [string, YesNo | null][]);
}

export type ChangedProfile = { readonly ok: true; readonly value: Readonly<Record<string, unknown>>; readonly changed: boolean } | { readonly ok: false; readonly reason: string };

/**
 * The profile with these answers in it, as the file is to be written. Everything else in the file stays. A profile that
 * is not known takes none: writing over it would lose what it holds. What a person answered, neither a guest nor an agent changes,
 * and what a guest answered, no agent does. `seen_in`: the files that show an agent's answer, by question.
 */
export function withAnswers(profile: Profile, changes: ProfileChanges, by: AnsweredBy, on: IsoDate, seen_in: ReadonlyMap<string, readonly string[]> = new Map()): ChangedProfile {
    if (profile.state === 'not_known') return { ok: false, reason: `${profile.reason} Nothing was saved, and the file was left as it is.` };
    const known = profile.state === 'known' ? profile.answers : new Map<string, ProfileAnswer>();
    const raw = profile.state === 'known' ? profile.raw : { version: PROFILE_VERSION };
    const answers: Record<string, unknown> = { ...(isRecord(raw.answers) ? raw.answers : {}) };
    let changed = false;
    for (const [id, answer] of changes) {
        const had = known.get(id);
        if (had !== undefined && RANK[had.by] > RANK[by]) {
            if (had.answer === answer) continue;
            const what = by === 'agent' ? 'an agent does not change it: only a person does. Tell them what you found.' : 'a guest does not change it: only the owner does.';
            return { ok: false, reason: `A ${had.by} answered ${id}, so ${what} Nothing was saved.` };
        }
        if (answer === null) {
            if (had === undefined) continue;
            delete answers[id];
        } else {
            if (had?.answer === answer && had.by === by) continue;
            // Where the last answer was seen says nothing about this one.
            const was = answers[id], { seen_in: _, ...before }: Record<string, unknown> = isRecord(was) ? was : {}, places = placesOf(seen_in.get(id));
            answers[id] = { ...before, answer, by, on, ...(places.length > 0 ? { seen_in: places } : {}) };
        }
        changed = true;
    }
    return { ok: true, value: { ...raw, answers }, changed };
}
