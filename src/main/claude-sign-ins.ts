import { randomUUID } from 'node:crypto';
import { claudeAccounts, claudeSignInUrl, type ClaudeAccountOptions } from '@particle-academy/prism-acp';
import { KEY_NOTES, type AccountKeyState } from '../core/account-key.js';
import type { AccountIdentity, AccountRecord } from '../core/accounts.js';
import { forgetRefusal } from '../core/account-settings.js';
import type { AccountsAction, AccountsActResult } from '../core/account-settings.js';
import { cloudInstall, cloudToolOf, CLOUD_NAMES, type AwsSetUp, type BedrockPlace, type CloudInstall, type CloudPlace, type CloudTool } from '../core/cloud-accounts.js';
import { perUseWords, type AccountPayment, type PerUseQuestion } from '../core/account-payment.js';
import { isCodexSignInUrl } from '../core/codex-accounts.js';
import { claudeEmailHint, isClaudeLoginMethod, isClaudeSignInUrl, type ClaudeSignInFailure, type ClaudeSignInView } from '../core/claude-accounts.js';
import { claudePlanName, type ClaudePlanFacts } from '../core/plan-name.js';
import type { CallContext } from '../core/remote-protocol.js';
import { signedInNotice } from '../core/signed-in-notice.js';
import type { CloudPage, CloudSignInHow, CloudSignInState } from './cloud-sign-in.js';
import { withPlanDisplay } from './claude-plan-display.js';
import { afterSignedIn } from './login-host.js';

/**
 * EVERY CLAUDE SIGN-IN IN THE BROWSER, NEVER A TERMINAL (Tynn #1011; the owner: "I should not see any terminals nor do we
 * store login keys"). prism-acp's `claudeAccounts.login(configDir, { method, email, onUrl, onCodeRequested, signal })` runs
 * Claude Code's own sign-in as a hidden process for one account folder; Genie opens the page it names in the person's browser
 * (only an https URL on Anthropic's sign-in hosts), shows a code field ONLY if the CLI asks for a pasted code, and hands that
 * code straight back, keeping it nowhere. Sign out is prism-acp's `logout(configDir)`.
 *
 * prism-acp's login() refuses the CLI's default folder, so every sign-in Genie runs is in a folder Genie made: an account of
 * its own is signed in where it is; a default-home account, or "Use another account", gets a new folder first (the email
 * prefilled when known), and becomes the active account once signed in.
 *
 * ONE SIGN-IN PER INTENT (the review of #2139): "sign this account in" and "use another account" are each one thing in
 * flight, reserved before anything is awaited, so a second click joins it instead of adding a second account, folder, CLI
 * and browser tab. An account ADDED for a sign-in that does not end signed in is taken away again with its folder.
 * `busy(dir)` tells the launcher to launch nothing in a folder while its sign-in runs; when it ends, however it ends,
 * `ended(dir)` lets what waited on it go. AN ACCOUNT PAID PER USE (Tynn #1205), or one that may be, becomes the active one only with the
 * person's yes to who is billed: every way to it here asks, and the switch Genie makes by itself never takes it. macOS is not supported by prism-acp's login.
 */
export interface ClaudeLoginOptions {
    readonly method?: 'subscription' | 'console';
    readonly email?: string;
    readonly onUrl: (url: string) => void;
    readonly onCodeRequested?: (signal: AbortSignal) => Promise<string>;
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
}

/** A folder removed, or why not. `partial`: the removal was started and did not finish, so the same step can finish it later. */
export type RemovedDir = { ok: true } | { ok: false; reason: string; partial?: boolean };

/** WHAT DIFFERS BETWEEN THE PROVIDERS (Tynn #1190): a Codex account signs in by the same steps and the same words, in Codex's way. */
export interface SignInProvider {
    readonly provider: 'claude' | 'codex';
    readonly name: string;
    /** The provider's own sign-in page: nothing else is ever opened. */
    readonly opens: (url: string) => boolean;
    readonly emailHint: (email: string | null | undefined) => string | undefined;
    /** Codex waits for the browser on one fixed port, so a second sign-in would answer the first. */
    readonly oneAtATime: boolean;
}
export const CLAUDE_SIGN_IN: SignInProvider = { provider: 'claude', name: 'Claude Code', opens: (url) => claudeSignInUrl(url) !== null && isClaudeSignInUrl(url), emailHint: claudeEmailHint, oneAtATime: false };
export const CODEX_SIGN_IN: SignInProvider = { provider: 'codex', name: 'Codex', opens: isCodexSignInUrl, emailHint: () => undefined, oneAtATime: true };

export interface ClaudeSignInPorts {
    /** Claude Code when absent. For Codex `addClaude` adds a Codex account (its method means nothing there). */
    readonly cli?: SignInProvider;
    readonly get: (id: string) => AccountRecord | null;
    readonly activeId: () => string;
    readonly addClaude: (input: { method: 'subscription' | 'console'; label?: string }) => Promise<AccountRecord>;
    /** An account on somebody's cloud (Tynn #752), by the names of the place. */
    readonly addCloud?: (input: { label: string; place: CloudPlace }) => Promise<AccountRecord>;
    /** The program its sign-in needs, through the Toolchain. */
    readonly installProgram?: (tool: CloudTool) => Promise<AccountsActResult>;
    /** Why Genie cannot install that program on this machine (Tynn #1460); `null`: it can. */
    readonly programNotHere?: (tool: CloudTool) => Promise<string | null>;
    readonly setActive: (id: string) => Promise<void>;
    /** An account became the active one: the agents move to it and are told their new room. */
    readonly activated: (provider: string, id: string) => void;
    readonly recordIdentity: (id: string, identity: AccountIdentity) => Promise<void>;
    readonly forget: (id: string) => Promise<void>;
    readonly removeDir: (configDir: string) => RemovedDir | Promise<RemovedDir>;
    /** Open a URL in the person's browser, on the machine of the window that asked (or this machine's). */
    readonly open: (url: string, context: CallContext | undefined) => Promise<void>;
    readonly changed: () => void;
    /** Say how one came out; `retry` when it failed: the same thing again (Tynn #1160). */
    /** `card`: only what its card asks for helps, so the notice leads there (Tynn #1452). */
    readonly tell: (words: string, retry?: AccountsAction, about?: string, card?: boolean) => void;
    readonly platform: NodeJS.Platform;
    readonly login: (configDir: string, options: ClaudeLoginOptions) => Promise<{ readonly signedIn: boolean; readonly email?: string } & ClaudePlanFacts>;
    /** An account on somebody's cloud (Tynn #752): its provider's own program signs it in, never Claude Code. Throws, in words. */
    readonly cloudLogin?: (place: CloudPlace, label: string, how: CloudSignInHow) => Promise<{ readonly signedIn: boolean }>;
    /** The AWS profile of one on Bedrock, set up first (Tynn #1462). Throws, in words. */
    readonly cloudSetUp?: (place: BedrockPlace, names: AwsSetUp, signal: AbortSignal) => Promise<'written' | 'there'>;
    /** A sign-in with that profile worked. */
    readonly cloudWorks?: (place: BedrockPlace) => void;
    /** Whether that provider says it is signed in, or why it could not be asked, in words. */
    readonly cloudState?: (account: AccountRecord) => Promise<CloudSignInState>;
    /** Why the agents may not be moved to it now: settings of one of their workspaces that would change who pays. `null`: they may. */
    readonly cloudRefusal?: (account: AccountRecord) => string | null;
    /** What a switch to it changes for the agents that run, a sentence each. */
    readonly cloudNotes?: (place: CloudPlace, label: string) => readonly string[];
    /** What is known of the key of an account that works with one (Tynn #1452), the keychain asked now. */
    readonly keyState?: (account: AccountRecord) => Promise<AccountKeyState>;
    /** That key deleted from the keychain, or why not, in words. */
    readonly dropKey?: (id: string) => Promise<Result>;
    readonly logout: (configDir: string, options?: { signal?: AbortSignal }) => Promise<void>;
    readonly describe: (configDir: string) => Promise<{ readonly signedIn: boolean }>;
    /** The test turn on that account, which costs money, ended with its process (Tynn #752). False: it is still in the folder. */
    readonly endTest?: (id: string) => Promise<boolean>;
    /** How many agent runs are in that folder now (one still stopping included): a folder is never removed under one. */
    readonly inUse: (configDir: string) => number;
    /** The agents that do nothing in that folder move to the active account first (Tynn #1480): who works there, and who could not leave. */
    readonly moveOut?: (configDir: string) => Promise<{ readonly working: number; readonly stuck: readonly { readonly name: string; readonly why: string }[] }>;
    /** Take Over windows open in that folder (Tynn #1183). */
    readonly takeOversIn?: (configDir: string) => number;
    /** Whether Claude Code says that account is signed in now; `null` when it could not be asked. */
    readonly signedInNow: (account: AccountRecord) => Promise<boolean | null>;
    /** How an account is paid (Tynn #1205) and who is billed; `fresh`: its provider is asked again first. */
    readonly payment: (id: string, fresh: boolean) => Promise<{ readonly payment: AccountPayment; readonly billedTo: string | null }>;
    /** The provider's agents running now: the ones a switch puts on the account. */
    readonly agents: () => number;
    /** Make the folder ready again (its history the shared one) before a sign-in runs in it. Throws, in words, when it cannot. */
    readonly prepare: (configDir: string) => void;
    /** A sign-in in that folder is over, however it ended, and the folder is free: what waited on it may go. */
    readonly ended: (configDir: string) => void;
    /** The ACTIVE account has just been signed in: health and attribution are read again, its signed-out agents come back. */
    readonly signedInActive: (provider: string, id: string) => void;
    /** ANY account has just been signed in, its folder free again: its usage is read again (Tynn #1181). */
    readonly signedIn: (id: string) => void;
}

interface Running {
    readonly accountId: string;
    readonly label: string;
    readonly configDir: string;
    readonly abort: AbortController;
    readonly intent: string;
    /** Whether it becomes the active account once signed in. A later click that asks for it turns it on. */
    activate: boolean;
    /** The person said yes to who is billed (Tynn #1205): it may become the active one though it is paid per use. */
    perUse: boolean;
    /** Set when the sign-in ended with the ACTIVE account signed in: told once the folder is free again. */
    signedInActive: boolean;
    /** Set when the sign-in ended with the account signed in, active or not. */
    signedIn: boolean;
    /** Who signs a cloud account in (Tynn #752), and its page once it named one. */
    readonly by?: string;
    page?: CloudPage;
    /** The AWS profile being set up for it now. */
    settingUp?: string | undefined;
    code: { requestId: string; resolve: (code: string) => void; reject: (e: unknown) => void } | null;
}

interface How {
    readonly activate: boolean;
    readonly perUse?: boolean | undefined;
    readonly intent: string;
    readonly email?: string | undefined;
    /** The default-home entry this account takes the place of, once signed in. */
    readonly replaces?: string;
    /** The account was added for this sign-in: if it does not end signed in, it goes again with its folder. */
    readonly created?: boolean;
    /** What its AWS profile is set up from, before it is signed in (Tynn #1462). */
    readonly setUp?: AwsSetUp | undefined;
    /** The same thing again, when it fails (Tynn #1160). */
    readonly retry: AccountsAction;
}

type Result = AccountsActResult;
const MACOS = 'Signing in from Genie is not supported on macOS yet.';
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Who could not leave an account that is to be removed, and why. */
export const stuckWords = (label: string, stuck: readonly { readonly name: string; readonly why: string }[]): string =>
    `${label} was not removed: ${stuck.map((s) => `${s.name} could not move off it, because ${s.why}`).join('; ')}.`;

/** How many agents are in an account's folder, in the words Sign out and remove refuses with. */
export function inUseWords(count: number): string {
    return count === 1
        ? '1 agent is still using this account; it can be removed when it finishes its turn.'
        : `${count} agents are still using this account; it can be removed when they finish their turn.`;
}

/**
 * THE ACCOUNT SOME WORDS NAME (its email, else its label), for a caller that has no id. One match is that account;
 * `'several'` when more than one answers to them (two accounts may share an email: the default-home one and one with a
 * folder of its own), which is said, never resolved to whichever comes first; `null` for none.
 */
export function claudeAccountNamed(accounts: readonly AccountRecord[], named: string, provider: 'claude' | 'codex' = 'claude'): AccountRecord | 'several' | null {
    const wanted = named.toLowerCase();
    const matches = accounts.filter((a) => a.provider === provider && (a.identity.email?.toLowerCase() === wanted || a.label === named));
    return matches.length === 0 ? null : matches.length === 1 ? matches[0]! : 'several';
}

/**
 * THE ACTIVE CLAUDE ACCOUNT HAS JUST BEEN SIGNED IN, IN THE BROWSER (the review of #2139). What the terminal login did when
 * it ended signed in: whose readings they are is read again, the provider's health is read again, and the agents the
 * provider had signed out are started again with that account's limit hold opened (`afterSignedIn`), so no agent sits
 * waiting on the person once the cause is gone. Only those agents: one stopped for another reason is not in that list.
 */
export function claudeSignedInActive(deps: {
    readonly attribution: (provider: string) => void;
    readonly refreshHealth: (provider: string) => void;
    readonly refreshLive: () => void;
    readonly signedOutAgents: (provider: string, accountId?: string) => readonly string[];
    readonly restart: (id: string) => void;
    readonly resumeLimit: (provider: string, accountId?: string) => void;
}): (provider: string, id: string) => void {
    return (provider, id) => {
        deps.attribution(provider);
        deps.refreshHealth(provider);
        deps.refreshLive();
        afterSignedIn(provider, deps, id);
    };
}

export class ClaudeSignIns {
    readonly #p: ClaudeSignInPorts;
    readonly #cli: SignInProvider;
    readonly #running = new Map<string, Running>();
    /** Each intent being started or running, by its key: the answer every click on it gets. */
    readonly #intents = new Map<string, Promise<Result>>();
    /** The sign-ins that did not finish, by intent (Tynn #1160): until tried again, or put away. */
    readonly #failures = new Map<string, ClaudeSignInFailure>();
    /** Each program being installed for a sign-in (Tynn #752): two that wait for the same one share it. */
    readonly #installs = new Map<CloudTool, Promise<Result>>();
    /** The account each intent under way is for, as a person knows it. */
    readonly #labels = new Map<string, string>();
    /** The folders being removed (Tynn #1240: that takes a while, and the host goes on meanwhile). */
    readonly #going = new Set<string>();

    constructor(ports: ClaudeSignInPorts) { this.#p = ports; this.#cli = ports.cli ?? CLAUDE_SIGN_IN; }

    /** What windows show: each sign-in in the browser, and whether the CLI asked for a code. Never the code. */
    view(): ClaudeSignInView[] {
        return [...this.#running.values()].map((r) => ({ accountId: r.accountId, label: r.label, ...this.#whose(), state: r.code ? 'code' : 'browser', ...(r.code ? { requestId: r.code.requestId } : {}), ...(r.by !== undefined ? { by: r.by } : {}), ...(r.settingUp !== undefined ? { settingUp: r.settingUp } : {}), ...(r.page ? { page: r.page } : {}) }));
    }

    /** Windows show both providers' sign-ins from one list, by this: absent is Claude's. */
    #whose(): { readonly provider?: 'codex' } { return this.#cli.provider === 'codex' ? { provider: 'codex' } : {}; }

    /** The sign-ins that did not finish, each with its reason and its Retry (Tynn #1160). */
    failures(): ClaudeSignInFailure[] {
        return [...this.#failures.values()];
    }

    /** Why that folder may not be taken away now, or `null`: agents running in it, or a Take Over window. */
    #stillUsed(configDir: string): string | null {
        const agents = this.#p.inUse(configDir);
        if (agents > 0) return inUseWords(agents);
        return (this.#p.takeOversIn?.(configDir) ?? 0) > 0 ? 'A Take Over window is open on this account. Close it first.' : null;
    }

    /** A folder a sign-in is running in, or that is being removed: nothing is launched there meanwhile. */
    busy(configDir: string): boolean {
        return this.#going.has(configDir) || [...this.#running.values()].some((r) => r.configDir === configDir);
    }

    /**
     * Sign an account in. An account of its own signs in where it is; one in the default home is signed in in a new folder of
     * its own (its email prefilled) and, once in, takes that entry's place and becomes active.
     */
    async signIn(id: string, context?: CallContext, how: { readonly activate?: boolean; readonly perUse?: boolean; readonly setUp?: AwsSetUp } = {}): Promise<Result> {
        if (this.#p.platform === 'darwin') return { ok: false, reason: MACOS };
        const account = this.#p.get(id);
        if (!account || account.provider !== this.#cli.provider) return { ok: false, reason: 'Genie does not know that account.' };
        if (this.#leaving(account)) return { ok: false, reason: `${account.label} is being removed.` };
        // Nobody signs in to one with an API key (Tynn #1452): another key is what it takes.
        if (account.method === 'key') return { ok: false, reason: `${account.label} works with an API key, so there is no sign-in. Use Replace key in Settings, Providers.` };
        // A click that asks for it to become active, on one already signing in, is heard.
        const flying = this.#running.get(id);
        if (flying && how.activate === true) { flying.activate = true; flying.perUse ||= how.perUse === true; }
        const yes = how.perUse === true ? { perUse: true as const } : {};
        const retry: AccountsAction = how.activate === true ? { kind: 'switch', id, ...yes } : { kind: 'sign-in', id };
        return this.#once(`account:${id}`, account.label, async (intent) => {
            if (account.configDir !== undefined) return this.#start(account, context, { activate: how.activate === true, perUse: how.perUse, intent, setUp: how.setUp, retry });
            // Codex's main home may still hold its sign-in (Tynn #1190): one that is signed in there is not replaced by a new folder.
            const there = this.#cli.provider === 'codex' ? await this.#signedInNow(account) : false;
            if (there === null) return { ok: false, reason: this.#cannotAsk(account) };
            if (there) return { ok: false, reason: `${account.label} is signed in already.` };
            const fresh = await this.#p.addClaude({ method: 'subscription', label: account.label });
            return this.#start(fresh, context, { activate: true, perUse: how.perUse, intent, email: account.identity.email ?? undefined, replaces: account.id, created: true, retry });
        });
    }

    /**
     * A NEW ACCOUNT: a new folder, signed in in the browser, active once it is. Add account (Tynn #1181) names it, so it has that
     * name while it signs in and after a Retry, and may leave the active account as it is. Each name is an intent of its own.
     */
    async useAnother(method: 'subscription' | 'console', context?: CallContext, how: { readonly label?: string | undefined; readonly activate?: boolean | undefined; readonly perUse?: boolean | undefined } = {}): Promise<Result> {
        if (this.#p.platform === 'darwin') return { ok: false, reason: MACOS };
        const named = how.label !== undefined ? { label: how.label } : {};
        const activate = how.activate !== false;
        const codex = this.#whose();
        // Known before it is added: a Console account is paid per use.
        if (activate && how.perUse !== true && method === 'console') return this.#question({ label: how.label ?? 'Another account', known: true, billedTo: null, afterSignIn: true });
        const yes = how.perUse === true ? { perUse: true as const } : {};
        return this.#once(`another:${'provider' in codex ? 'codex' : method}${how.label !== undefined ? `:${how.label}` : ''}`, how.label ?? 'Another account', async (intent) => {
            const fresh = await this.#p.addClaude({ method, ...named });
            return this.#start(fresh, context, { activate, perUse: how.perUse, intent, created: true, retry: { kind: 'use-another', method, ...codex, ...named, ...(activate ? {} : { activate: false as const }), ...yes } });
        });
    }

    /** A NEW ACCOUNT ON SOMEBODY'S CLOUD (Tynn #752): as above, but signed in by its provider's own program, and not again where it is already. */
    async addCloud(label: string, place: CloudPlace, context?: CallContext, how: { readonly activate?: boolean | undefined; readonly perUse?: boolean | undefined; readonly setUp?: AwsSetUp | undefined } = {}): Promise<Result> {
        const { addCloud } = this.#p, activate = how.activate !== false;
        if (this.#p.platform === 'darwin') return { ok: false, reason: MACOS };
        if (!addCloud) return { ok: false, reason: 'Genie cannot add such an account here.' };
        if (activate && how.perUse !== true) return this.#question({ label, known: true, billedTo: null, afterSignIn: true, notes: this.#p.cloudNotes?.(place, label) });
        return this.#once(`cloud:${label}`, label, async (intent) => this.#start(await addCloud({ label, place }), context, { activate, perUse: how.perUse, intent, created: true, setUp: how.setUp,
            retry: { kind: 'add-cloud', label, place, ...(how.setUp ? { setUp: how.setUp } : {}), ...(activate ? {} : { activate: false as const }), ...(how.perUse === true ? { perUse: true as const } : {}) } }));
    }

    /** THE PROGRAM A SIGN-IN DID NOT FIND (Tynn #752), installed; then that sign-in goes on, unless it was put away meanwhile. Answered at once. */
    async install(key: string, context?: CallContext): Promise<Result> {
        const failed = this.#failures.get(key), { installProgram } = this.#p;
        if (failed?.install === undefined || !('tool' in failed.install) || !installProgram) return { ok: false, reason: 'There is nothing to install for that any more.' };
        if (failed.installing) return { ok: true };
        const { install, ...signIn } = failed, { tool, name } = install as Extract<CloudInstall, { tool: CloudTool }>;
        const waits: ClaudeSignInFailure = { ...failed, installing: true };
        const show = (card: ClaudeSignInFailure) => { this.#failures.set(card.key, card); this.#quietly(() => this.#p.changed()); };
        show(waits);
        void (async () => {
            const done = await this.#installed(tool, installProgram);
            if (done.ok) this.#nowThere(tool, name);
            if (this.#failures.get(key) !== waits) return;
            if (!done.ok) { show({ ...failed, reason: done.reason }); return; }
            this.#failures.delete(key);
            // The program is there: whatever stops the sign-in now, by a refusal or by breaking, is a card with Retry again.
            let goesOn: Result;
            try { goesOn = await this.#again(signIn.retry, context); } catch (error) { goesOn = { ok: false, reason: words(error) }; }
            if (goesOn.ok) this.#quietly(() => this.#p.changed()); else show({ ...signIn, reason: goesOn.reason });
        })();
        return { ok: true };
    }

    /** THE AWS PROFILE A SIGN-IN DID NOT FIND (Tynn #1462), set up from the four names; then that sign-in goes on. */
    async setUpProfile(key: string, setUp: AwsSetUp, context?: CallContext): Promise<Result> {
        const failed = this.#failures.get(key), retry = failed?.retry;
        if (failed?.setUp?.state !== 'names' || retry === undefined) return { ok: false, reason: 'There is no profile to set up for that any more.' };
        const goesOn = retry.kind === 'add-cloud' ? await this.addCloud(retry.label, retry.place, context, { ...retry, setUp })
            : retry.kind === 'switch' || retry.kind === 'sign-in' ? await this.signIn(retry.id, context, { activate: retry.kind === 'switch', perUse: 'perUse' in retry && retry.perUse === true, setUp })
            : { ok: false as const, reason: 'There is no profile to set up for that any more.' };
        // It did not begin: what it is about stands there again.
        if (!goesOn.ok && !this.#failures.has(key)) { this.#failures.set(key, failed); this.#quietly(() => this.#p.changed()); }
        return goesOn;
    }

    #installed(tool: CloudTool, install: (tool: CloudTool) => Promise<Result>): Promise<Result> {
        const flying = this.#installs.get(tool);
        if (flying) return flying;
        const run = (async (): Promise<Result> => { try { return await install(tool); } catch (error) { return { ok: false, reason: words(error) }; } finally { this.#installs.delete(tool); } })();
        this.#installs.set(tool, run);
        return run;
    }

    /** The others that missed it and were not pressed: no page opens that nobody asked for, and what is left for them is Retry. */
    #nowThere(tool: CloudTool, name: string): void {
        for (const [key, failure] of this.#failures) {
            const { install, ...rest } = failure;
            if (install === undefined || !('tool' in install) || install.tool !== tool || failure.installing) continue;
            this.#failures.set(key, { ...rest, reason: `The ${name} is on this machine now. Press Retry to sign ${failure.label} in.` });
        }
        this.#quietly(() => this.#p.changed());
    }

    #again(retry: AccountsAction, context: CallContext | undefined): Promise<Result> {
        if (retry.kind === 'add-cloud') return this.addCloud(retry.label, retry.place, context, retry);
        if (retry.kind === 'switch') return this.switchTo(retry.id, context, { perUse: retry.perUse === true });
        return retry.kind === 'sign-in' ? this.signIn(retry.id, context) : Promise.resolve({ ok: true });
    }

    /**
     * SWITCH TO AN ACCOUNT, BY ITS ID (the review of #2139). Claude Code is asked whether THAT account is signed in: one that
     * is becomes the active account, with no login and no new folder; one that is not is signed in in the browser and is
     * active once it is. When Claude Code cannot be asked nothing is guessed: it is said, and nothing changes.
     *
     * `signIn: false` is the switch Genie makes by itself (Tynn #1160): a signed-out account is refused with that reason. It
     * opens no page nobody asked for, and joins no sign-in the person is in the middle of. Nor does it take an account paid per use, or
     * one that may be (Tynn #1205), whatever is passed with it.
     */
    async switchTo(id: string, context?: CallContext, how: { readonly signIn?: false; readonly perUse?: boolean } = {}): Promise<Result> {
        if (this.#p.platform === 'darwin') return { ok: false, reason: MACOS };
        const account = this.#p.get(id);
        if (!account || account.provider !== this.#cli.provider) return { ok: false, reason: 'Genie does not know that account.' };
        if (this.#p.activeId() === id) return { ok: true };
        if (this.#leaving(account)) return { ok: false, reason: `${account.label} is being removed.` };
        // Already signing in: this click joins it, and it is active once it is in.
        const signingIn = this.#running.has(id) || this.#intents.has(`account:${id}`);
        if (signingIn && how.signIn === false) return { ok: false, reason: `${account.label} is still being signed in.` };
        const refused = this.#p.cloudRefusal?.(account) ?? null;
        if (refused !== null) return { ok: false, reason: refused };
        const perUse = how.perUse === true;
        if (signingIn) return await this.#ask(account, perUse, true) ?? this.signIn(id, context, { activate: true, perUse });
        const cloud = account.cloud === undefined ? undefined : await this.#p.cloudState?.(account);
        // Its program is not there: the sign-in says so, with the way to get it.
        if (cloud?.state === 'unknown' || (cloud?.state === 'missing' && how.signIn === false)) return { ok: false, reason: cloud.reason };
        // Nor is one whose key cannot be read (Tynn #1452). One that was refused may be good again: its Test says so.
        const key = account.method !== 'key' ? undefined : await this.#p.keyState?.(account) ?? { state: 'locked' as const, reason: `Genie cannot read the key of ${account.label} here.` };
        if (key?.state === 'locked' || key?.state === 'missing') return { ok: false, reason: key.reason };
        const signedIn = key ? true : cloud ? cloud.state === 'ready' : await this.#signedInNow(account);
        if (signedIn === null) return { ok: false, reason: this.#cannotAsk(account) };
        if (!signedIn && how.signIn === false) return { ok: false, reason: `${account.label} is not signed in.` };
        if (how.signIn === false) {
            const { payment } = await this.#payment(id, true);
            if (payment === 'perUse') return { ok: false, reason: `${account.label} is paid per use, so Genie does not switch to it by itself.` };
            if (payment !== 'subscription') return { ok: false, reason: `Genie does not know how ${account.label} is paid, so it does not switch to it by itself.` };
        }
        const asked = await this.#ask(account, perUse, !signedIn);
        if (asked) return asked;
        if (!signedIn) return this.signIn(id, context, { activate: true, perUse });
        try { await this.#p.setActive(id); } catch (error) { return { ok: false, reason: words(error) }; }
        this.#p.activated(this.#cli.provider, id);
        return { ok: true };
    }

    /** Whether the person is asked before this account becomes the active one; `null`: it may. */
    async perUseAsked(id: string, confirmed: boolean): Promise<Extract<Result, { ok: false }> | null> {
        const account = this.#p.get(id);
        return !account || this.#p.activeId() === id ? null : this.#ask(account, confirmed, false);
    }

    /** One still to be signed in is asked about only when it is known to be paid per use: what is not known now is known after. */
    async #ask(account: AccountRecord, confirmed: boolean, afterSignIn: boolean): Promise<Extract<Result, { ok: false }> | null> {
        if (confirmed) return null;
        const { payment, billedTo } = await this.#payment(account.id, false);
        if (payment === 'subscription' || (afterSignIn && payment === 'unknown')) return null;
        return this.#question({ label: account.label, known: payment === 'perUse', billedTo, ...(afterSignIn ? { afterSignIn: true as const } : {}), ...(account.cloud ? { notes: this.#p.cloudNotes?.(account.cloud, account.label) } : account.method === 'key' ? { notes: KEY_NOTES } : {}) });
    }

    #question(about: Pick<PerUseQuestion, 'label' | 'known' | 'billedTo' | 'afterSignIn' | 'notes'>): Extract<Result, { ok: false }> {
        const confirm: PerUseQuestion = { provider: this.#cli.provider, agents: this.#p.agents(), ...about };
        return { ok: false, reason: perUseWords(confirm), confirm };
    }

    /** One that cannot be read is not known. */
    async #payment(id: string, fresh: boolean): Promise<{ readonly payment: AccountPayment; readonly billedTo: string | null }> {
        try { return await this.#p.payment(id, fresh); } catch { return { payment: 'unknown', billedTo: null }; }
    }

    #leaving(account: AccountRecord): boolean { return account.configDir !== undefined && this.#going.has(account.configDir); }
    /** The folder removed; until that has ended nothing may start or sign in in it. */
    async #takeAway(configDir: string): Promise<RemovedDir> {
        this.#going.add(configDir);
        try { return await this.#p.removeDir(configDir); } finally { this.#going.delete(configDir); }
    }

    async #signedInNow(account: AccountRecord): Promise<boolean | null> { try { return await this.#p.signedInNow(account); } catch { return null; } }
    #cannotAsk(account: AccountRecord): string { return `Genie could not ask ${this.#cli.name} whether ${account.label} is signed in. Try again in a moment.`; }

    cancel(id: string): boolean {
        const r = this.#running.get(id);
        if (!r) {
            // Not running: one that failed is put away.
            const failed = [...this.#failures].filter(([, f]) => f.accountId === id);
            for (const [intent] of failed) this.#failures.delete(intent);
            if (failed.length > 0) this.#p.changed();
            return failed.length > 0;
        }
        r.abort.abort();
        r.code?.reject(new Error('cancelled'));
        return true;
    }

    /** Genie goes: the providers' programs that sign somebody in are ended with all they started (Tynn #752). One that does not go keeps nobody. */
    async quit(withinMs = 5_000): Promise<void> {
        const until = Date.now() + withinMs, left = () => [...this.#running.values()].filter((r) => r.by !== undefined);
        for (const { accountId } of left()) this.cancel(accountId);
        while (left().length > 0 && Date.now() < until) await new Promise<void>((go) => { setTimeout(go, 20); });
    }

    /** The page of a cloud account's sign-in, in the browser of the window that asks now: it may be at another computer than this one. */
    async openPage(id: string, context?: CallContext): Promise<Result> {
        const r = this.#running.get(id);
        if (!r?.page) return { ok: false, reason: 'That sign-in has no page to open any more.' };
        try { await this.#p.open(r.page.url, context); return { ok: true }; } catch { return { ok: false, reason: `Genie could not open your browser for ${r.label}. Try again.` }; }
    }

    /** The code the CLI asked for, straight to it. `false`: nothing asked for one under that id (or it was already sent). */
    submitCode(requestId: string, code: string): boolean {
        for (const r of this.#running.values()) {
            if (r.code?.requestId !== requestId) continue;
            const { resolve } = r.code;
            r.code = null;
            this.#p.changed();
            resolve(code);
            return true;
        }
        return false;
    }

    /**
     * ONE OF EACH INTENT AT A TIME. The key is taken BEFORE anything is awaited (an account is added with an await), so two
     * clicks in the same moment are one sign-in; it is given back when the sign-in ends, or at once when it could not start.
     */
    #once(intent: string, label: string, run: (intent: string) => Promise<Result>): Promise<Result> {
        const flying = this.#intents.get(intent);
        if (flying) return flying;
        const other = this.#cli.oneAtATime ? [...this.#intents.keys()][0] : undefined;
        if (other !== undefined) return Promise.resolve({ ok: false, reason: `${this.#labels.get(other)!} is being signed in right now. Finish or cancel that first.` });
        this.#labels.set(intent, label);
        this.#failures.delete(intent);
        const started = (async (): Promise<Result> => {
            let result: Result;
            try { result = await run(intent); } catch (error) { result = { ok: false, reason: words(error) }; }
            if (!result.ok) this.#intents.delete(intent);
            return result;
        })();
        this.#intents.set(intent, started);
        return started;
    }

    #start(account: AccountRecord, context: CallContext | undefined, how: How): Result {
        if (account.configDir === undefined) return { ok: false, reason: 'That account has no folder of its own.' };
        const flying = this.#running.get(account.id);
        if (flying) { if (how.activate) flying.activate = true; return { ok: true }; }
        const configDir = account.configDir;
        // Its history is made the shared one again first: a removal that stopped half-way may have left the folder without it.
        try { this.#p.prepare(configDir); } catch (error) {
            if (how.created) void this.#discard(account);
            return { ok: false, reason: words(error) };
        }
        const running: Running = { accountId: account.id, label: account.label, configDir, abort: new AbortController(), intent: how.intent, activate: how.activate, perUse: how.perUse === true, signedInActive: false, signedIn: false, code: null, ...(account.cloud ? { by: CLOUD_NAMES[account.cloud.kind] } : {}) };
        this.#running.set(account.id, running);
        this.#p.changed();
        // Only an email prism-acp will take as the hint; any other and the sign-in runs without one.
        const email = this.#cli.emailHint(how.email ?? account.identity.email);
        const options: ClaudeLoginOptions = {
            ...(isClaudeLoginMethod(account.method) ? { method: account.method } : {}),
            ...(email !== undefined ? { email } : {}),
            signal: running.abort.signal,
            onUrl: (url) => {
                // Only the provider's own sign-in page; nothing else is ever opened.
                if (!this.#cli.opens(url)) return;
                void this.#p.open(url, context).catch(() => { this.#p.tell(`Genie could not open your browser for ${account.label}. Cancel and try again.`); });
            },
            onCodeRequested: (signal) => new Promise<string>((resolve, reject) => {
                const requestId = randomUUID();
                running.code = { requestId, resolve, reject };
                signal.addEventListener('abort', () => { if (running.code?.requestId === requestId) { running.code = null; reject(new Error('cancelled')); } }, { once: true });
                this.#p.changed();
            }),
        };
        const { cloud } = account, { cloudLogin, cloudState } = this.#p;
        const isIn = () => how.created && cloudState ? cloudState(account).then((now) => now.state === 'ready') : Promise.resolve(false);
        const signingIn = cloud === undefined ? this.#p.login(configDir, options)
            : cloudLogin ? (how.setUp ? this.#profileFirst(running, cloud, how.setUp).then(isIn) : isIn()).then((already) => already ? { signedIn: true } : cloudLogin(cloud, account.label, { signal: running.abort.signal, onPage: (page) => { running.page = page; this.#p.changed(); }, onCodeRequested: options.onCodeRequested! })) : Promise.reject(new Error(`Genie cannot sign ${account.label} in here.`));
        void signingIn
            .then((status) => this.#finished(running, account, how, status), (error: unknown) => this.#failed(running, account, how, error))
            // Nothing after a sign-in may end as a silent rejection: whatever went wrong is said.
            .catch((error: unknown) => { this.#say(`Signing in to ${account.label} ended, but Genie could not finish what follows it: ${words(error)}`); })
            .finally(() => {
                this.#running.delete(account.id);
                this.#intents.delete(how.intent);
                this.#quietly(() => this.#p.changed());
                // The folder is free now: a launch this sign-in refused, or a move that waited on it, goes.
                this.#quietly(() => this.#p.ended(configDir));
                // Only now, with the folder free: the agents it had signed out start in it, and a start is refused while it is busy.
                if (running.signedInActive) this.#quietly(() => this.#p.signedInActive(this.#cli.provider, account.id));
                if (running.signedIn) this.#quietly(() => this.#p.signedIn(account.id));
            });
        return { ok: true };
    }

    /** Its AWS profile, set up when the person typed what from (Tynn #1462). */
    async #profileFirst(running: Running, place: CloudPlace, names: AwsSetUp): Promise<void> {
        const { cloudSetUp } = this.#p;
        if (!cloudSetUp || place.kind !== 'bedrock') throw new Error('Genie cannot set up an AWS profile here.');
        running.settingUp = place.profile;
        this.#p.changed();
        const done = await cloudSetUp(place, names, running.abort.signal);
        running.settingUp = undefined;
        this.#p.changed();
        if (done === 'there') this.#say(`This machine already has the AWS profile ${place.profile} with these names. Genie uses it and changed nothing.`);
    }

    async #finished(running: Running, account: AccountRecord, how: How, status: { readonly signedIn: boolean; readonly email?: string } & ClaudePlanFacts): Promise<void> {
        if (!status.signedIn) {
            const kept = how.created ? await this.#discard(account) : null;
            this.#sayFailed(running, how, `${account.label} is not signed in. Sign in again when you are ready.${kept ? ` ${kept}` : ''}`);
            return;
        }
        running.signedIn = true;
        const { cloud } = account;
        if (cloud?.kind === 'bedrock') this.#quietly(() => this.#p.cloudWorks?.(cloud));
        // Who it is. A book that cannot be written now does not undo the sign-in: the next read of its state records it.
        if (status.email) await this.#p.recordIdentity(account.id, { name: null, email: status.email, plan: this.#cli.provider === 'claude' ? claudePlanName(status) : status.subscriptionType ?? null }).catch(() => undefined);
        // It was to become the active one, and is not a subscription after all: signed in, and left for the person to choose.
        const payment = running.activate && !running.perUse && this.#p.activeId() !== account.id ? (await this.#payment(account.id, true)).payment : 'subscription';
        // (A yes may have come while its provider was asked.)
        if (payment !== 'subscription' && !running.perUse) {
            this.#say(`${account.label} is signed in. ${payment === 'perUse' ? 'It is paid per use, so Genie' : 'Genie does not know how it is paid, so it'} has not switched to it. Switch to it from the account menu.`, signedInNotice(account.id));
            return;
        }
        if (running.activate) {
            // Read again: a workspace's settings may have changed while the person signed in.
            const refused = this.#p.cloudRefusal?.(account) ?? null;
            if (refused !== null) { this.#say(`${account.label} is signed in. ${refused}`, signedInNotice(account.id)); return; }
            try { await this.#p.setActive(account.id); } catch (error) {
                // Signed in and in the book, the active account unchanged: consistent, and said.
                this.#say(`${account.label} is signed in, but Genie could not make it the active account: ${words(error)}. Switch to it from the account menu.`, signedInNotice(account.id));
                return;
            }
            if (how.replaces) await this.#p.forget(how.replaces).catch(() => undefined);
            this.#quietly(() => this.#p.activated(this.#cli.provider, account.id));
        }
        // The account every agent runs on is signed in now, whether it was switched to or signed ITSELF in again.
        if (this.#p.activeId() === account.id) running.signedInActive = true;
        this.#say(`${account.label} is signed in.`, signedInNotice(account.id));
    }

    async #failed(running: Running, account: AccountRecord, how: How, error: unknown): Promise<void> {
        const code = (error as { code?: unknown } | null)?.code;
        const kept = how.created ? await this.#discard(account) : null;
        // The person's own Cancel is no failure: said, with nothing to retry.
        if (code === 'aborted' || code === 'cancelled' || running.abort.signal.aborted) { this.#say(`Signing in to ${account.label} was cancelled.${kept ? ` ${kept}` : ''}`); return; }
        const said = code === 'missing' || code === 'no-profile' || code === 'profile-taken' ? words(error) : code === 'timeout' ? `Signing in to ${account.label} took too long and was stopped. Sign in again when you are ready.`
            : `Signing in to ${account.label} did not finish: ${words(error)}`;
        const kind = code === 'missing' ? account.cloud?.kind : undefined;
        const install = kind && cloudInstall(kind, this.#p.platform, await this.#p.programNotHere?.(cloudToolOf(kind)) ?? null);
        this.#sayFailed(running, how, `${said}${kept ? ` ${kept}` : ''}`, install, this.#profileOf(account, how, code));
    }

    /** What can be done about its AWS profile (Tynn #1462): set it up, put a name right, or, where another is there, use that one. */
    #profileOf(account: AccountRecord, how: How, code: unknown): ClaudeSignInFailure['setUp'] | undefined {
        if (account.cloud?.kind !== 'bedrock' || !this.#p.cloudSetUp || code === 'missing') return undefined;
        const { profile } = account.cloud;
        if (code === 'profile-taken') return { profile, state: 'other' };
        return code === 'no-profile' || how.setUp ? { profile, state: 'names', ...(how.setUp ? { typed: how.setUp } : {}) } : undefined;
    }

    /**
     * An account added for a sign-in that did not end signed in goes again: its folder first, and the account only once the
     * folder is gone, so one that will not go is still in the book where "Sign out and remove" can finish it. Returns what to
     * say when something was kept, `null` when all of it went.
     */
    async #discard(account: AccountRecord): Promise<string | null> {
        if (account.configDir === undefined) return null;
        let removed: RemovedDir;
        try { removed = await this.#takeAway(account.configDir); } catch (error) { removed = { ok: false, reason: words(error), partial: true }; }
        if (!removed.ok) return `The account made for it is still listed: ${removed.reason}`;
        try { await this.#p.forget(account.id); } catch (error) { return `The account made for it is still listed: ${words(error)}`; }
        return null;
    }

    /** Said, and kept for the Accounts popover with its Retry (Tynn #1160). */
    #sayFailed(running: Running, how: How, reason: string, install?: CloudInstall, setUp?: ClaudeSignInFailure['setUp'] | undefined): void {
        // A click that joined it asked for more than the one that started it: Retry is what was asked for in the end.
        const again: AccountsAction = running.activate && how.retry.kind === 'sign-in' ? { kind: 'switch', id: how.retry.id, ...(running.perUse ? { perUse: true as const } : {}) } : how.retry;
        // Another profile is there: again means with that one, as it is.
        const other = setUp?.state === 'other';
        const retry = other && again.kind === 'add-cloud' ? (({ setUp: _names, ...asItIs }) => asItIs)(again) : again;
        this.#failures.set(how.intent, { key: how.intent, ...this.#whose(), accountId: running.accountId, label: running.label, reason, retry, ...(install ? { install } : {}), ...(setUp ? { setUp } : {}) });
        // Where the program or the profile is missing, the same again could only fail again until the card has what it asks for; and where
        // another profile is there, a notice's Retry would not say what it does.
        const card = install !== undefined || (setUp !== undefined && setUp.typed === undefined);
        this.#quietly(() => this.#p.tell(reason, other ? undefined : retry, how.intent, card));
    }

    #say(text: string, about?: string): void { this.#quietly(() => (about === undefined ? this.#p.tell(text) : this.#p.tell(text, undefined, about))); }
    #quietly(run: () => void): void { try { run(); } catch { /* a listener's own failure never undoes a sign-in */ } }

    /**
     * SIGN OUT AND REMOVE: prism-acp logout() for that folder; then, only if Claude Code says it is signed out, its folder goes,
     * and only once the folder is gone is the account forgotten. Never under a running agent: after a switch an agent is still
     * mid-turn in the old account's folder until its turn ends, so the folder is refused while any run is in it. ONE WITH AN API KEY (Tynn
     * #1452) has its key deleted instead, and Claude Code is not asked. When the keychain does not answer the account stays.
     */
    async signOut(id: string): Promise<Result> {
        if (this.#p.platform === 'darwin') return { ok: false, reason: MACOS };
        const account = this.#p.get(id);
        if (!account || account.provider !== this.#cli.provider) return { ok: false, reason: 'Genie does not know that account.' };
        if (account.configDir === undefined) return { ok: false, reason: `${account.label} has no folder of its own. Forget it here; sign it out in ${this.#cli.name}.` };
        const configDir = account.configDir;
        const keyed = account.method === 'key';
        const refusedNow = (): string | null => forgetRefusal({ label: account.label, active: this.#p.activeId() === id, ...(account.method ? { method: account.method } : {}) })
            ?? (this.#leaving(account) ? `${account.label} is being removed.` : this.busy(configDir) ? `${account.label} is signing in right now. Cancel that first.` : null);
        const refused = refusedNow();
        if (refused) return { ok: false, reason: refused };
        if (this.#p.moveOut && (this.#p.takeOversIn?.(configDir) ?? 0) === 0 && this.#p.inUse(configDir) > 0) {
            const left = await this.#p.moveOut(configDir);
            if (left.working > 0) return { ok: false, reason: inUseWords(left.working) };
            if (left.stuck.length > 0) return { ok: false, reason: stuckWords(account.label, left.stuck) };
            // That can take a while: it may be the active one again, or in use for a sign-in.
            const since = refusedNow();
            if (since) return { ok: false, reason: since };
        }
        const using = this.#stillUsed(configDir);
        if (using !== null) return { ok: false, reason: using };
        const testing: Result = { ok: false, reason: `The test turn on ${account.label} is still ending. Try again in a moment.` };
        if ((await this.#p.endTest?.(id)) === false) return testing;
        let gone = keyed;
        if (keyed) {
            const dropped = await this.#p.dropKey?.(id) ?? { ok: false as const, reason: 'Genie cannot delete a key here.' };
            if (!dropped.ok) return dropped;
            // Its row says so from here on, should what follows not finish.
            this.#p.changed();
        } else try { await this.#p.logout(configDir); } catch (error) {
            // A folder that is not there holds no sign-in: what is left is to forget the account (a removal finished elsewhere).
            if ((error as { code?: unknown } | null)?.code === 'missingDirectory') gone = true;
            else return { ok: false, reason: `Signing ${account.label} out did not finish: ${words(error)}` };
        }
        if (!gone) {
            let signedIn: boolean;
            try { signedIn = (await this.#p.describe(configDir)).signedIn; } catch {
                this.#p.tell(`${account.label} was signed out, but Genie could not confirm it with ${this.#cli.name}, so it is kept for now. Use Sign out and remove again to finish.`);
                return { ok: true };
            }
            if (signedIn) { this.#p.tell(`${account.label} is still signed in, so Genie kept it.`); return { ok: true }; }
        }
        if ((await this.#p.endTest?.(id)) === false) return testing;
        // Asked again after the waits above: a run that came into the folder meanwhile keeps it.
        const now = this.#stillUsed(configDir);
        if (now !== null) return { ok: false, reason: now };
        const removed = await this.#takeAway(configDir);
        if (!removed.ok && removed.partial === true) {
            this.#p.changed();
            this.#p.tell(keyed ? `The key of ${account.label} is deleted, but its folder is not gone yet. ${removed.reason} Use Remove again to finish.` : `${account.label} is signed out, but its folder is not gone yet. ${removed.reason} Use Sign out and remove again to finish.`);
            return { ok: true };
        }
        await this.#p.forget(id);
        this.#p.changed();
        if (keyed) this.#p.tell(`${account.label} is removed, and its key is deleted from this computer\u2019s keychain. Your conversations are kept.${removed.ok ? '' : ` ${removed.reason}`}`);
        else this.#p.tell(removed.ok ? `${account.label} is signed out and removed. Your conversations are kept.` : `${account.label} is signed out and removed from Genie. ${removed.reason}`);
        return { ok: true };
    }
}

/** The CLI a sign-in runs: the one Genie launches for Claude (a configured binary included), as `describe` uses it. */
export type ClaudeCliOptions = Pick<ClaudeAccountOptions, 'binary' | 'binaryArgs' | 'parentEnv' | 'allowEnv'>;

/** prism-acp 0.47.0's `claudeAccounts.login()` / `logout()`: Claude Code's own sign-in and sign-out, hidden, no terminal. */
export function realClaudeLogin(cli: () => ClaudeCliOptions): Pick<ClaudeSignInPorts, 'login' | 'logout'> {
    return {
        login: async (configDir, options) => withPlanDisplay(await claudeAccounts.login(configDir, { ...cli(), ...options }), configDir, { home: configDir }),
        logout: async (configDir, options) => { await claudeAccounts.logout(configDir, { ...cli(), ...(options?.signal ? { signal: options.signal } : {}) }); },
    };
}

/** What a sign-in and a sign-out need of the folder they run in. */
export interface SignInFolder {
    /** It resolves once the reading there has left, or was given long enough. */
    readonly clear: (configDir: string) => Promise<void>;
    /** A turn there; it fails, in words, when none came. */
    readonly turn: (configDir: string, work: () => Promise<void>) => Promise<void>;
    /** Who is signed in there changes. */
    readonly changes: () => void;
}

/**
 * THE CLI'S SIGN-IN AND SIGN-OUT, NOT BESIDE A READING (Tynn #1378): one that is still there may save the old sign-in over the new one, or
 * back after the sign-out. A sign-in waits as an agent does, then begins (Cancel ends the wait at once); a sign-out that gets no turn is refused.
 */
export function inItsFolder(cli: Pick<ClaudeSignInPorts, 'login' | 'logout'>, folder: SignInFolder): Pick<ClaudeSignInPorts, 'login' | 'logout'> {
    return {
        login: async (configDir, options) => {
            const { signal } = options;
            let off = (): void => {};
            const cancelled = new Promise<never>((_go, stop) => {
                const now = (): void => { stop(Object.assign(new Error('cancelled'), { code: 'cancelled' })); };
                if (signal?.aborted) now();
                signal?.addEventListener('abort', now);
                off = () => { signal?.removeEventListener('abort', now); };
            });
            try { await Promise.race([folder.clear(configDir), cancelled]); } finally { off(); }
            folder.changes();
            try { return await cli.login(configDir, options); } finally { folder.changes(); }
        },
        logout: (configDir, options) => folder.turn(configDir, async () => {
            folder.changes();
            try { await cli.logout(configDir, options); } finally { folder.changes(); }
        }),
    };
}
