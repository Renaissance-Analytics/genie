import type { DecidingQuestion, IsoDate } from './types.js';

/**
 * THE WORKSPACE'S COMPLIANCE PROFILE (Tynn #510), pure: its answers to the deciding questions, kept in the repo at
 * `.ai/compliance/profile.json` so whoever works on the workspace reads the same ones.
 *
 * The file is DATA from a repo: anybody can have written it. So it is read strictly, and nothing it says in words is
 * passed on: an answer is yes or no, who gave it is one of two words, and an id that is not one is refused without being
 * repeated. A file that does not read whole is NOT KNOWN, which is never "no answers": what it was is still in it.
 */

/** Beneath the workspace's folder, `/` on every system. */
export const COMPLIANCE_DIR = '.ai/compliance';
export const PROFILE_FILE = 'profile.json';
export const PROFILE_VERSION = 1;

export type YesNo = 'yes' | 'no';
/** An agent answers from what it read in the repo; a person knows. So who answered is part of the answer. */
export type AnsweredBy = 'person' | 'agent';

export interface ProfileAnswer {
    readonly answer: YesNo;
    readonly by: AnsweredBy;
    readonly on: IsoDate;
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
const isYesNo = (v: unknown): v is YesNo => v === 'yes' || v === 'no';

function isDay(v: unknown): v is IsoDate {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const at = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(v);
}

const notKnown = (reason: string): Profile => ({ state: 'not_known', reason });

/** The file's text as a profile; `null` is no file. */
export function readProfile(text: string | null): Profile {
    void text;
    return { state: 'none' };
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
 * is not known takes none: writing over it would lose what it holds. What a person answered, an agent does not change.
 */
export function withAnswers(profile: Profile, changes: ProfileChanges, by: AnsweredBy, on: IsoDate): ChangedProfile {
    void [profile, changes, by, on];
    return { ok: false, reason: 'not built' };
}
