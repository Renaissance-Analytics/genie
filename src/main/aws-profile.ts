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
 * What is written is the form Amazon renews by itself: a sign-in section (`sso-session`) that belongs to this profile alone, and the profile
 * that names it. `aws configure set --sso-session` writes such a section since AWS CLI 2.34.22; an older one says it does not know the
 * option, which is found out by looking, before anything is written. It is renewed for as long as the company lets a sign-in last; after
 * that the person signs in again.
 */
type Name = 'sso_region' | 'sso_registration_scopes' | 'sso_start_url' | 'sso_session' | 'sso_account_id' | 'sso_role_name';
type Values = Partial<Record<Name, string>>;
/** By profile, everything Genie has begun to write under each name, in its sign-in section and in the profile itself: no name is in both. */
type Note = Record<string, Partial<Record<Name, readonly string[]>>>;
/** One section of the person's file, by the option that names it. */
type Section = readonly ['--sso-session' | '--profile', string];
interface ToWrite { readonly section: Section; readonly name: Name; readonly value: string }
/** Without this one Amazon's program is given nothing to renew the sign-in with. */
const RENEWS = 'sso:account:access';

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
        const before = this.#noted(), mine = before[profile], look = () => this.#left(place, names, mine, signal);
        const first = await look();
        if (first === 'there') return 'there';
        const noted: Partial<Record<Name, readonly string[]>> = { ...mine };
        for (const { name, value } of first) noted[name] = [...new Set([...(noted[name] ?? []), value])];
        try { this.#p.note.write(JSON.stringify({ ...before, [profile]: noted })); } catch { throw new Error('Genie could not keep a note of what it sets up, so it set up nothing. Look whether the disk is full, then try again.'); }
        // Again, right before it is written: somebody may have made one meanwhile. It is held against what was noted before.
        let now: 'there' | readonly ToWrite[];
        try {
            now = await look();
            // More is missing than was noted: Genie would not know its own writing again.
            if (now !== 'there' && now.some((w) => !first.some((x) => x.name === w.name))) throw new Error('The AWS profiles on this machine changed meanwhile, so Genie changed nothing. Try again.');
        } catch (error) { this.#p.note.write(JSON.stringify(before)); throw error; }
        if (now === 'there') { this.#p.note.write(JSON.stringify(before)); return 'there'; }
        for (const one of now) await this.#write(place, one, signal);
        this.#p.note.write(JSON.stringify({ ...before, [profile]: { ...mine, ...Object.fromEntries(now.map(({ name, value }) => [name, [value]])) } }));
        return 'written';
    }

    /** What is still to be written, the sign-in before the profile that names it; `there`: the profile is, with these names. Throws when either is somebody else's. */
    async #left(place: BedrockPlace, names: AwsSetUp, mine: Note[string] | undefined, signal: AbortSignal): Promise<'there' | readonly ToWrite[]> {
        const { profile } = place, session = `genie-${profile.replace(/[ =]/g, '-')}`;
        const signIn: Section = ['--sso-session', session], itself: Section = ['--profile', profile];
        const own = await this.#read(place, signIn, ['sso_region', 'sso_registration_scopes', 'sso_start_url'], signal);
        const list = await this.#ask(place, ['list-profiles'], signal);
        if (list.exitCode !== 0) throw this.#unreadable();
        const found = list.said.split(/\r?\n/).includes(profile) ? await this.#read(place, itself, ['sso_session', 'sso_account_id', 'sso_role_name', 'sso_region', 'sso_start_url'], signal) : null;
        // In the order they are written.
        const inSignIn: Values = { sso_region: names.startRegion, sso_registration_scopes: RENEWS, sso_start_url: names.startUrl };
        const inProfile: Values = { sso_session: session, sso_account_id: names.accountId, sso_role_name: names.role };
        const leadsThere = (values: Values | null) => values?.sso_region === names.startRegion && values.sso_start_url === names.startUrl;
        const toWrite = (section: Section, want: Values, has: Values | null): ToWrite[] => (Object.entries(want) as [Name, string][]).filter(([name, value]) => has?.[name] !== value).map(([name, value]) => ({ section, name, value }));
        /** The first name is there from Genie's first writing on, and none says anything Genie did not write. */
        const begunHere = (want: Values, has: Values) => (Object.keys(want) as Name[]).every((name, at) => { const value = has[name]; return value === undefined ? at > 0 : mine?.[name]?.includes(value) === true; });
        if (found !== null) {
            const { sso_session: named, sso_region, sso_start_url } = found;
            if (found.sso_account_id === names.accountId && found.sso_role_name === names.role) {
                // Its sign-in is in the profile itself (the older form), or in the section it names, whoever made that.
                const leads = named === undefined ? found : named === session ? own : await this.#named(place, named, signal);
                if (leadsThere(leads)) return 'there';
            }
            if (sso_region !== undefined || sso_start_url !== undefined || !begunHere(inProfile, found)) throw failing('profile-taken', `This machine already has an AWS profile named ${profile}, and it does not say what you typed. Genie does not change it. Use it as it is, or add the account again with another profile name.`);
        }
        // Somebody's sign-in that leads to the same place is used as it is, and is not noted as Genie's.
        const leftOfSignIn = leadsThere(own) ? [] : toWrite(signIn, inSignIn, own);
        if (own !== null && leftOfSignIn.length > 0 && !begunHere(inSignIn, own)) throw new Error(`This machine already has an AWS sign-in named ${session}, and it does not say what you typed. Genie does not change it. Add the account again with another profile name.`);
        return [...leftOfSignIn, ...toWrite(itself, inProfile, found)];
    }

    /** The sign-in section somebody's profile names; none, when its name could be taken for an option. */
    #named(place: BedrockPlace, name: string, signal: AbortSignal): Promise<Values | null> {
        return /^[A-Za-z0-9_]/.test(name) ? this.#read(place, ['--sso-session', name], ['sso_region', 'sso_start_url'], signal) : Promise.resolve(null);
    }

    /** What a section says under these names; `null` when there is no such sign-in. Anything else it holds is not asked for. */
    async #read(place: BedrockPlace, section: Section, names: readonly Name[], signal: AbortSignal): Promise<Values | null> {
        const found: Values = {};
        for (const name of names) {
            const { exitCode, said, stderr } = await this.#ask(place, ['get', name, ...section], signal);
            // Not there: it ends with 1 and says nothing at all.
            if (exitCode === 1 && said === '' && stderr === '') continue;
            if (section[0] === '--sso-session' && exitCode !== 0) {
                if (/sub-section .* could not be found/i.test(stderr)) return null;
                if (/unknown options/i.test(stderr)) throw failing('missing', 'The AWS CLI on this machine is too old to set up a profile. Install the newest one, then sign in.');
            }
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

    async #write(place: BedrockPlace, { section, name, value }: ToWrite, signal: AbortSignal): Promise<void> {
        if (signal.aborted) throw failing('cancelled', 'It was cancelled');
        const unfinished = new Error(`The AWS CLI did not set up all of the AWS profile ${place.profile}. Try again, and Genie finishes it.`);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const { ended } = this.#start(place, ['set', name, value, ...section]);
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
