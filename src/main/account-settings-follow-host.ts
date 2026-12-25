import type { AccountRecord } from '../core/accounts.js';
import {
    ACCOUNT_PLUGIN_SERVERS_SETTING, ACCOUNT_SETTINGS_FOLLOW_SETTING, ACCOUNT_SETTINGS_LEFT_SETTING, followChoiceOf, followProvider, foundWords, leftBehind, leftSeen, missingStops, ownKept, pluginServerId,
    pluginServersOn, stayedBehind, uncheckedWords, withFollowChoice, withLeftSeen, withPluginServer,
    type AccountSettingsFollowView, type FollowFound, type FollowMode, type FollowOwn, type FollowPartId,
} from '../core/account-settings-follow.js';
import { applyClaudeFollow, findClaudeSettings, ownInClaudeFolder } from './claude-settings-follow.js';
import { applyCodexFollow, findCodexSettings } from './codex-settings-follow.js';

/**
 * THE PERSON'S SETTINGS, FOLLOWING A SWITCH (Tynn #1182): the choice kept, the accounts' folders made to match it, and what the
 * windows show. A folder is made ready just before each launch in it, so a change in the main one reaches the next agent start.
 *
 * ONE FOLLOWER PER PROVIDER: what its parts are on disk. A provider without one has no choice and nothing passed on; another is
 * added here and in core/account-settings-follow.ts, and nothing else changes.
 */
export interface SettingsFollower {
    readonly apply: (input: { readonly main: string; readonly dir: string; readonly parts: readonly FollowPartId[]; /** The plugins' MCP servers the person turned on. */ readonly servers: readonly string[] }) => { problems: string[] };
    readonly find: (main: string) => FollowFound;
    /** What the account in `dir` has its own of, so that the main one's does not follow there. */
    readonly own: (main: string, dir: string) => FollowOwn;
}
export const SETTINGS_FOLLOWERS: Readonly<Record<string, SettingsFollower>> = {
    claude: { apply: applyClaudeFollow, find: findClaudeSettings, own: ownInClaudeFolder },
    // No hook and no status line follows on Codex, so an account's own never stand in the way of any.
    codex: { apply: applyCodexFollow, find: findCodexSettings, own: () => ({ hooks: false, statusLine: false }) },
};

export interface SettingsFollowPorts {
    readonly followers?: Readonly<Record<string, SettingsFollower>>;
    /** The folder the provider's CLI was first set up in. */
    readonly main: (provider: string) => string | null;
    readonly accounts: () => readonly AccountRecord[];
    readonly activeId: (provider: string) => string;
    readonly setting: (key: string) => unknown;
    readonly save: (key: string, value: string) => Promise<void>;
    readonly log: (line: string) => void;
    readonly now?: () => number;
}

const FOUND_MS = 10_000;

export class SettingsFollow {
    readonly #p: SettingsFollowPorts;
    readonly #followers: Readonly<Record<string, SettingsFollower>>;
    readonly #found = new Map<string, { at: number; found: FollowFound; own: ReadonlyMap<string, FollowOwn> }>();
    readonly #said = new Map<string, string>();

    constructor(ports: SettingsFollowPorts) { this.#p = ports; this.#followers = ports.followers ?? SETTINGS_FOLLOWERS; }

    #of(provider: string): { follower: SettingsFollower; main: string } | null {
        const follower = Object.hasOwn(this.#followers, provider) ? this.#followers[provider]! : null;
        const main = follower && followProvider(provider) ? this.#p.main(provider) : null;
        return follower && main !== null ? { follower, main } : null;
    }

    /** The account's folder made to match the choice. Never throws. The main folder is never touched. */
    prepare(account: AccountRecord): void {
        const it = account.configDir !== undefined ? this.#of(account.provider) : null;
        if (it === null) return;
        try {
            const { problems } = it.follower.apply({ main: it.main, dir: account.configDir!, parts: followChoiceOf(this.#p.setting(ACCOUNT_SETTINGS_FOLLOW_SETTING), account.provider).parts, servers: pluginServersOn(this.#p.setting(ACCOUNT_PLUGIN_SERVERS_SETTING), account.provider) });
            // Said once for each account until it changes: a launch asks every time.
            const words = problems.join('; ');
            if (words !== (this.#said.get(account.id) ?? '')) { this.#said.set(account.id, words); if (words) this.#p.log(`[accounts] settings that follow ${account.id}: ${words}`); }
        } catch (error) {
            this.#p.log(`[accounts] settings that follow ${account.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    /** Every account's folder, at the host's start and when the choice changes. */
    prepareAll(provider?: string): void {
        for (const account of this.#p.accounts()) if (provider === undefined || account.provider === provider) this.prepare(account);
    }

    async choose(provider: string, mode: FollowMode, parts?: readonly FollowPartId[]): Promise<void> {
        await this.#p.save(ACCOUNT_SETTINGS_FOLLOW_SETTING, withFollowChoice(this.#p.setting(ACCOUNT_SETTINGS_FOLLOW_SETTING), provider, { mode, parts }));
        this.prepareAll(provider);
    }

    /** An MCP server that comes with a plugin, on or off on every account but the main one (Tynn #1187). */
    async pluginServer(provider: string, id: string, on: boolean): Promise<void> {
        await this.#p.save(ACCOUNT_PLUGIN_SERVERS_SETTING, withPluginServer(this.#p.setting(ACCOUNT_PLUGIN_SERVERS_SETTING), provider, id, on));
        this.prepareAll(provider);
    }

    async dismiss(provider: string, key: string): Promise<void> {
        await this.#p.save(ACCOUNT_SETTINGS_LEFT_SETTING, withLeftSeen(this.#p.setting(ACCOUNT_SETTINGS_LEFT_SETTING), provider, key));
    }

    /** What the windows draw, or `null`: a provider with no choice, or with no account in a folder of its own to follow to. */
    view(provider: string): AccountSettingsFollowView | null {
        const it = this.#of(provider), known = followProvider(provider);
        const accounts = this.#p.accounts().filter((a) => a.provider === provider);
        if (it === null || known === null || !accounts.some((a) => a.configDir !== undefined)) return null;
        const choice = followChoiceOf(this.#p.setting(ACCOUNT_SETTINGS_FOLLOW_SETTING), provider);
        const { found, own } = this.#look(provider, it);
        const home = accounts.find((a) => a.configDir === undefined && a.identity.email !== null);
        const main = home?.label ?? 'the first account';
        const active = accounts.find((a) => a.id === this.#p.activeId(provider));
        const left = active?.configDir !== undefined ? leftBehind({ choice, found, main, on: active.label }) : null;
        const others = { choice, found, main, on: 'your other accounts' };
        const missing = missingStops(others), stayed = [stayedBehind(others), uncheckedWords({ choice, found, main })].filter((x) => x !== null).join(' ');
        const kept = ownKept({ choice, main, accounts: accounts.flatMap((a) => { const has = own.get(a.id); return has ? [{ label: a.label, ...has }] : []; }) });
        const on = pluginServersOn(this.#p.setting(ACCOUNT_PLUGIN_SERVERS_SETTING), provider);
        const servers = choice.parts.includes('plugins') ? (found.servers ?? []).map((s) => ({ id: pluginServerId(s.plugin, s.server), ...s, on: on.includes(pluginServerId(s.plugin, s.server)) })) : [];
        return {
            mode: choice.mode, main, ...(missing !== null ? { missing } : {}), ...(stayed !== '' ? { stayed } : {}), ...(kept !== null ? { own: kept } : {}), ...(servers.length > 0 ? { servers } : {}),
            parts: known.parts.map((p) => ({ id: p.id, on: choice.parts.includes(p.id), found: foundWords(p.id, found) })),
            ...(left !== null && left.key !== leftSeen(this.#p.setting(ACCOUNT_SETTINGS_LEFT_SETTING), provider) ? { left } : {}),
        };
    }

    /** Read at most every ten seconds: a window asks for its accounts often. */
    #look(provider: string, it: { follower: SettingsFollower; main: string }): { readonly found: FollowFound; readonly own: ReadonlyMap<string, FollowOwn> } {
        const now = (this.#p.now ?? Date.now)(), last = this.#found.get(provider);
        if (last && now - last.at < FOUND_MS) return last;
        const own = new Map(this.#p.accounts().flatMap((a) => (a.provider === provider && a.configDir !== undefined ? [[a.id, it.follower.own(it.main, a.configDir)] as const] : [])));
        const look = { at: now, found: it.follower.find(it.main), own };
        this.#found.set(provider, look);
        return look;
    }
}
