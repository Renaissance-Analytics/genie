import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { profileSetUpRefusal, type AwsSetUp, type BedrockPlace } from '../core/cloud-accounts.js';
import { asTheAgents, endOf, isMissing, missing, type CloudProgram } from './cloud-sign-in.js';

/**
 * THE AWS PROFILE A BEDROCK ACCOUNT NEEDS (Tynn #1462), set up from four names a person typed. Amazon's own program reads and writes the
 * person's AWS files (`aws configure list-profiles`, `get`, `set`; Genie never opens them), and every value is an argument of its own. A
 * profile that is there already is never changed. So that one cut off half-way can be finished, Genie notes in its own folder which
 * profile it is making and what it writes there; a profile that says anything else than the note is somebody else's. The note goes once
 * a sign-in with the profile has worked: until then a name that was typed wrong can be put right.
 *
 * What is written is the form with all four names in the profile itself: it needs one section and works with every version 2. Amazon does
 * not renew such a sign-in by itself, so a person signs in again when it has run out.
 */
const NAMES = [['sso_region', 'startRegion'], ['sso_account_id', 'accountId'], ['sso_role_name', 'role'], ['sso_start_url', 'startUrl']] as const;
type Name = (typeof NAMES)[number][0];
/** Not written by Genie: with it the four names are read from somewhere else. */
const SHARED = 'sso_session';
/** By profile, everything Genie has begun to write under each name. */
type Note = Record<string, Partial<Record<Name, readonly string[]>>>;
type Values = Partial<Record<Name | typeof SHARED, string>>;

export interface AwsProfilePorts {
    readonly run: CloudProgram;
    readonly parent?: Readonly<Record<string, string | undefined>>;
    readonly note: { readonly read: () => string | null; readonly write: (text: string) => void };
    readonly ms?: number;
}

const failing = (code: string, message: string): Error => Object.assign(new Error(message), { code });

export class AwsProfiles {
    readonly #p: AwsProfilePorts;
    /** One at a time: two could each find nothing there, and both write. */
    #turn: Promise<unknown> = Promise.resolve();
    /** A writing that did not end in time. It is left to end, since it may be rewriting the person's file, and nothing is written beside it. */
    #writing: Promise<unknown> | null = null;

    constructor(ports: AwsProfilePorts) { this.#p = ports; }

    /** `there`: it was there with these names, and nothing was written. Throws in words; `code` is `missing`, `profile-taken` or `cancelled`. */
    setUp(place: BedrockPlace, names: AwsSetUp, signal: AbortSignal): Promise<'written' | 'there'> {
        const mine = this.#turn.then(() => this.#setUp(place, names, signal));
        this.#turn = mine.catch(() => {});
        return mine;
    }

    /** A sign-in with it worked: from now on it is as anybody's, and never changed. */
    worked(profile: string): void {
        const { [profile]: mine, ...others } = this.#noted();
        if (mine !== undefined) this.#p.note.write(JSON.stringify(others));
    }

    async #setUp(place: BedrockPlace, names: AwsSetUp, signal: AbortSignal): Promise<'written' | 'there'> {
        const { profile } = place, refusal = profileSetUpRefusal(profile);
        if (refusal !== null) throw new Error(refusal);
        if (this.#writing !== null) throw new Error('The AWS CLI is still writing from the last try. Try again in a moment.');
        const wanted = NAMES.map(([name, field]) => [name, names[field]] as const), before = this.#noted(), mine = before[profile];
        const look = async () => this.#standing(await this.#read(place, signal), wanted, mine, profile);
        if (await look() === 'there') return 'there';
        const noted = Object.fromEntries(wanted.map(([name, value]) => [name, [...new Set([...(mine?.[name] ?? []), value])]]));
        try { this.#p.note.write(JSON.stringify({ ...before, [profile]: noted })); } catch { throw new Error('Genie could not keep a note of what it sets up, so it set up nothing. Look whether the disk is full, then try again.'); }
        // Again, right before it is written: somebody may have made one meanwhile. It is held against what was noted before.
        let now: 'there' | 'to write';
        try { now = await look(); } catch (error) { this.#p.note.write(JSON.stringify(before)); throw error; }
        if (now === 'there') { this.#p.note.write(JSON.stringify(before)); return 'there'; }
        for (const [name, value] of wanted) await this.#write(place, name, value, signal);
        this.#p.note.write(JSON.stringify({ ...before, [profile]: Object.fromEntries(wanted.map(([name, value]) => [name, [value]])) }));
        return 'written';
    }

    #standing(found: Values | null, wanted: readonly (readonly [Name, string])[], mine: Note[string] | undefined, profile: string): 'there' | 'to write' {
        if (found === null) return 'to write';
        if (found[SHARED] === undefined && wanted.every(([name, value]) => found[name] === value)) return 'there';
        // The first name is there from Genie's first writing on.
        const ours = (name: Name) => { const value = found[name]; return value === undefined || mine?.[name]?.includes(value) === true; };
        const begunHere = found[SHARED] === undefined && found[NAMES[0][0]] !== undefined && NAMES.every(([name]) => ours(name));
        if (begunHere) return 'to write';
        throw failing('profile-taken', `This machine already has an AWS profile named ${profile}, and it does not say what you typed. Genie does not change it. Use it as it is, or add the account again with another profile name.`);
    }

    /** What the profile says under Genie's names; `null` when there is none of that name. Anything else it holds is not asked for. */
    async #read(place: BedrockPlace, signal: AbortSignal): Promise<Values | null> {
        const list = await this.#ask(place, ['list-profiles'], signal);
        if (list.exitCode !== 0) throw this.#unreadable();
        if (!list.said.split(/\r?\n/).includes(place.profile)) return null;
        const found: Values = {};
        for (const name of [...NAMES.map(([n]) => n), SHARED] as const) {
            const { exitCode, said, stderr } = await this.#ask(place, ['get', name, '--profile', place.profile], signal);
            // Not there: it ends with 1 and says nothing at all.
            if (exitCode === 1 && said === '' && stderr === '') continue;
            if (exitCode !== 0) throw this.#unreadable();
            found[name] = said.replace(/\r?\n$/, '');
        }
        return found;
    }

    #unreadable(): Error { return new Error('The AWS CLI could not read which AWS profiles this machine has, so Genie changed nothing. Try again in a moment.'); }
    #start(place: BedrockPlace, args: readonly string[], onOut?: (text: string) => void) {
        // The profile is named where it is needed: in the environment, one that is not there yet would stop even the list.
        const { AWS_PROFILE: _named, ...env } = asTheAgents(place, this.#p.parent ?? process.env);
        return this.#p.run('aws', ['configure', ...args], { env: { ...env, AWS_CLI_AUTO_PROMPT: 'off' }, ...(onOut ? { onOut } : {}) });
    }

    async #ask(place: BedrockPlace, args: readonly string[], signal: AbortSignal): Promise<{ exitCode: number; stderr: string; said: string }> {
        let said = '';
        try {
            const end = await endOf(this.#start(place, args, (text) => { said += text; }), this.#p.ms ?? 60_000, signal);
            if (end !== 'cut') return { ...end, said };
        } catch (error) { throw isMissing(error) ? failing('missing', missing(place)) : this.#unreadable(); }
        throw signal.aborted ? failing('cancelled', 'It was cancelled') : this.#unreadable();
    }

    async #write(place: BedrockPlace, name: Name, value: string, signal: AbortSignal): Promise<void> {
        if (signal.aborted) throw failing('cancelled', 'It was cancelled');
        const unfinished = new Error(`The AWS CLI did not set up all of the AWS profile ${place.profile}. Try again, and Genie finishes it.`);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const { ended } = this.#start(place, ['set', name, value, '--profile', place.profile]);
            const end = await Promise.race([ended, new Promise<null>((late) => { timer = setTimeout(() => late(null), this.#p.ms ?? 60_000); })]);
            if (end === null) {
                const over = () => { this.#writing = null; };
                this.#writing = ended.then(over, over);
            }
            if (end?.exitCode !== 0) throw unfinished;
        } catch (error) { throw isMissing(error) ? failing('missing', missing(place)) : unfinished; } finally { clearTimeout(timer); }
        // Said only now, with that one name whole.
        if (signal.aborted) throw failing('cancelled', 'It was cancelled');
    }

    /** One that cannot be read is none: then a half-made profile is taken for somebody else's, and left alone. */
    #noted(): Note {
        try {
            const kept: unknown = JSON.parse(this.#p.note.read() ?? '{}');
            return typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? kept as Note : {};
        } catch { return {}; }
    }
}

/** The note, in a file of Genie's own. */
export const awsProfileNote = (file: string): AwsProfilePorts['note'] => ({
    read: () => { try { return readFileSync(file, 'utf8'); } catch { return null; } },
    write: (text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(`${file}.part`, text, { mode: 0o600 }); renameOverSync(`${file}.part`, file); },
});
