import { followProvider, isFollowMode, knownParts, type FollowMode, type FollowPartId } from './account-settings-follow.js';
import type { PerUseQuestion } from './account-payment.js';
import type { AccountView } from './accounts-view.js';
import { markOf } from './at-work.js';
import { awsSetUpOf, cloudPlaceOf, type AwsSetUp, type CloudPlace } from './cloud-accounts.js';
import type { HostActionName } from './host-actions.js';

/** A switch pressed on the way back (Tynn #1428): no agent is cut for it. Absent: a switch like any other. */
export type SwitchWay = 'back';

/**
 * SETTINGS → PROVIDERS → ACCOUNTS (Tynn #484, Accounts S11). The person renames a known account and forgets one they no longer
 * use. Forgetting the account signed in on the host is refused, and says so: every agent of the provider uses it (Tynn #751),
 * so it is switched away from first (S9). Neither touches a credential: the book only ever held a name and what the provider
 * reported about who is signed in.
 */
export type AccountsAction =
    | { readonly kind: 'rename'; readonly id: string; readonly label: string }
    | { readonly kind: 'forget'; readonly id: string }
    /** Tynn #1011: make it the provider's active account; every agent draws on it from its next turn, on the same thread. */
    | { readonly kind: 'set-active'; readonly id: string; /** The person said yes to who is billed (Tynn #1205). */ readonly perUse?: true }
    /**
     * Switch to THIS account, by its id (the review of #2139): the host makes it active when Claude Code says it is signed in,
     * and signs it in in the browser (active once it is) only when it is not.
     */
    | { readonly kind: 'switch'; readonly id: string; readonly perUse?: true; readonly way?: SwitchWay }
    /** Tynn #1011: sign in in the browser (prism-acp login()); never a terminal. */
    | { readonly kind: 'sign-in'; readonly id: string }
    /** The page of a cloud account's sign-in (Tynn #752), opened in the browser of the window that pressed. */
    | { readonly kind: 'open-sign-in'; readonly id: string }
    /** Stop it, or put away one that already failed (Tynn #1160). */
    | { readonly kind: 'cancel-sign-in'; readonly id: string }
    /** The code the CLI asked for, straight back to it; Genie keeps it nowhere. */
    | { readonly kind: 'submit-code'; readonly requestId: string; readonly code: string }
    /** Tynn #1011: prism-acp logout() for that folder, then the account and its folder go. */
    | { readonly kind: 'sign-out'; readonly id: string }
    /**
     * Tynn #1011: a new account, signed in in the browser. Add account (Tynn #1181) names it (`label`), and leaves the active
     * account as it is with `activate: false`; without that it becomes the active one once it is signed in.
     */
    | { readonly kind: 'use-another'; readonly method: 'subscription' | 'console'; /** Absent: Claude (Tynn #1190). */ readonly provider?: 'codex'; readonly label?: string; readonly activate?: false; readonly perUse?: true }
    /** Tynn #752: a Claude account on somebody's cloud, by the names of the place alone; signed in by that provider's own program. */
    | { readonly kind: 'add-cloud'; readonly label: string; readonly place: CloudPlace; /** Its AWS profile is set up first (Tynn #1462). */ readonly setUp?: AwsSetUp; readonly activate?: false; readonly perUse?: true }
    /** Tynn #1462: the AWS profile a sign-in did not find, set up from these names; the sign-in goes on after. By that failure's key. */
    | { readonly kind: 'set-up-profile'; readonly key: string; readonly setUp: AwsSetUp }
    /** Tynn #752: the program a sign-in did not find, through the Toolchain; the sign-in goes on once it is there. By that failure's key. */
    | { readonly kind: 'install-program'; readonly key: string }
    /** Tynn #752: one small paid turn on a cloud account, or on one with an API key (Tynn #1452), to see that it works. */
    | { readonly kind: 'test-account'; readonly id: string }
    /** Tynn #1452: ask the keychain again whether that account's key can be read. The key itself has a call of its own (account-key.ts). */
    | { readonly kind: 'check-key'; readonly id: string }
    /** Tynn #1643: the agents an account's limit holds go on now, as its usage was read again and has room. */
    | { readonly kind: 'resume-limit'; readonly id: string }
    /**
     * Tynn #1084: read the provider's accounts' usage. From the panel opening (and every 5 min while open): each account under
     * the probe's 15-min rules. With an id and `manual` ("Check usage now"): that account, at once.
     */
    | { readonly kind: 'read-usage'; readonly provider: string; readonly id?: string; readonly manual?: true }
    /** Tynn #1084: "Restart on <active> now": the provider's agents still on another account move now (one, by `agentId`). */
    | { readonly kind: 'move-now'; readonly provider: string; readonly agentId?: string; readonly fresh?: true }
    /** Tynn #1182: which of the person's settings follow a switch, for every account of the provider; `parts` with `choose`. */
    | { readonly kind: 'follow'; readonly provider: string; readonly mode: FollowMode; readonly parts?: readonly FollowPartId[] }
    /** Tynn #1187: an MCP server that comes with a plugin, on or off on the provider's other accounts (`pluginServerId`). */
    | { readonly kind: 'plugin-server'; readonly provider: string; readonly id: string; readonly on: boolean }
    /** Tynn #1182: the notice about what stayed behind, put away until something else stays. */
    | { readonly kind: 'dismiss-left'; readonly provider: string; readonly key: string };

/** `confirm` (Tynn #1205): not done yet. The account is paid per use, so the person is asked first; the same action with `perUse` is their yes. */
export type AccountsActResult = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly confirm?: PerUseQuestion };

/** The same action, with the person's yes to who is billed (Tynn #1205). */
export function confirmedAction(action: AccountsAction): AccountsAction {
    return action.kind === 'switch' || action.kind === 'set-active' || action.kind === 'use-another' || action.kind === 'add-cloud' ? { ...action, perUse: true } : action;
}

/** Which account an action is about: its id, or a mark of the name of the one it adds (never the name: the host lists it). */
export function askedOf(action: AccountsAction): string {
    return 'id' in action && action.id !== undefined ? action.id : `add ${markOf('label' in action ? action.label ?? '' : '')}`;
}
/** Which press an action is, by its name on the list and what it is about: the same one, wherever its button is (Tynn #1285). */
export function pressOf(action: AccountsAction): { readonly action: HostActionName; readonly of: string } {
    switch (action.kind) {
        case 'switch': case 'set-active': case 'use-another': case 'add-cloud': return { action: 'accounts.switch', of: askedOf(action) };
        case 'sign-in': return { action: 'accounts.sign-in', of: action.id };
        case 'open-sign-in': return { action: 'accounts.open-sign-in', of: action.id };
        // The key of what failed has the account's name in it.
        case 'install-program': return { action: 'accounts.install-program', of: markOf(action.key) };
        case 'set-up-profile': return { action: 'accounts.set-up-profile', of: markOf(action.key) };
        case 'check-key': return { action: 'accounts.check-key', of: action.id };
        case 'resume-limit': return { action: 'accounts.resume-limit', of: action.id };
        case 'cancel-sign-in': return { action: 'accounts.cancel-sign-in', of: action.id };
        // Which question the code answers; never the code.
        case 'submit-code': return { action: 'accounts.send-code', of: action.requestId };
        case 'rename': return { action: 'accounts.rename', of: action.id };
        case 'forget': case 'sign-out': return { action: 'accounts.remove', of: action.id };
        case 'read-usage': return { action: 'accounts.read-usage', of: action.id ?? action.provider };
        case 'test-account': return { action: 'accounts.test', of: action.id };
        case 'move-now': return { action: 'accounts.move-now', of: action.agentId ?? action.provider };
        case 'follow': return { action: 'accounts.setting', of: `follow ${action.provider}` };
        case 'plugin-server': return { action: 'accounts.setting', of: `server ${action.id}` };
        case 'dismiss-left': return { action: 'accounts.dismiss-left', of: action.provider };
    }
}
/** Whether an action is the person's yes, and to `asked` when that is given (Tynn #1205). */
export function isYes(action: AccountsAction, asked?: AccountsAction): boolean {
    return 'perUse' in action && action.perUse === true && (asked === undefined || askedOf(asked) === askedOf(action));
}

/** The offer-window choice (`switch_offer_windows`, S8), as the MultiSwitch shows it. */
export const SWITCH_OFFER_WINDOW_CHOICES: ReadonlyArray<{ value: '5h' | 'weekly' | 'both'; label: string }> = [
    { value: '5h', label: '5\u00a0h' },
    { value: 'weekly', label: 'Weekly' },
    { value: 'both', label: 'Both' },
];

/** Why an account cannot be forgotten now, or `null` when it can. The host says the same words when it refuses. */
export function forgetRefusal(account: Pick<AccountView, 'active' | 'label' | 'method'>): string | null {
    if (account.active && account.method === 'key') return `Your agents use ${account.label}. Switch to another account first, then remove it.`;
    return account.active ? `${account.label} is signed in. Switch to another account first, then forget it.` : null;
}

/** An action as a window sent it, checked before the host acts on it; `null` for anything else. */
export function accountsActionOf(value: unknown): AccountsAction | null {
    if (typeof value !== 'object' || value === null) return null;
    const v = value as Record<string, unknown>;
    const yes = v['perUse'] === true ? { perUse: true as const } : {};
    if (v['kind'] === 'use-another') {
        // Only these fields are kept: anything else a window sent (a key, a token) never reaches the host.
        const label = typeof v['label'] === 'string' ? v['label'].trim() : '';
        return { kind: 'use-another', method: v['method'] === 'console' ? 'console' : 'subscription', ...(v['provider'] === 'codex' ? { provider: 'codex' as const } : {}), ...(label !== '' ? { label } : {}), ...(v['activate'] === false ? { activate: false as const } : {}), ...yes };
    }
    if (v['kind'] === 'add-cloud') {
        const label = typeof v['label'] === 'string' ? v['label'].trim() : '', place = cloudPlaceOf(v['place']);
        const setUp = v['setUp'] === undefined ? undefined : awsSetUpOf(v['setUp']);
        if (setUp === null || (setUp !== undefined && place?.kind !== 'bedrock')) return null;
        return label === '' || place === null ? null : { kind: 'add-cloud', label, place, ...(setUp ? { setUp } : {}), ...(v['activate'] === false ? { activate: false as const } : {}), ...yes };
    }
    if (v['kind'] === 'install-program') return typeof v['key'] === 'string' && v['key'] !== '' ? { kind: 'install-program', key: v['key'] } : null;
    if (v['kind'] === 'set-up-profile') {
        const setUp = awsSetUpOf(v['setUp']);
        return typeof v['key'] === 'string' && v['key'] !== '' && setUp !== null ? { kind: 'set-up-profile', key: v['key'], setUp } : null;
    }
    if (v['kind'] === 'submit-code') {
        // A code is one short line: anything else is not a code, and is never handed on.
        const code = typeof v['code'] === 'string' ? v['code'].trim() : '';
        if (typeof v['requestId'] !== 'string' || v['requestId'] === '' || code === '' || code.length > 512 || /[\x00-\x1f\x7f]/.test(code)) return null;
        return { kind: 'submit-code', requestId: v['requestId'], code };
    }
    // Tynn #1182: only for a provider whose settings Genie passes on, and only its parts.
    if (v['kind'] === 'follow' || v['kind'] === 'dismiss-left') {
        const provider = v['provider'];
        if (typeof provider !== 'string' || followProvider(provider) === null) return null;
        if (v['kind'] === 'dismiss-left') return typeof v['key'] === 'string' && v['key'] !== '' && v['key'].length <= 300 ? { kind: 'dismiss-left', provider, key: v['key'] } : null;
        const mode = v['mode'];
        if (!isFollowMode(mode)) return null;
        return mode === 'choose' ? { kind: 'follow', provider, mode, parts: knownParts(provider, v['parts']) } : { kind: 'follow', provider, mode };
    }
    if (v['kind'] === 'plugin-server') {
        const { provider, id, on } = v;
        return typeof provider === 'string' && followProvider(provider) !== null && typeof id === 'string' && id.includes('/') && id.length <= 400 && typeof on === 'boolean' ? { kind: 'plugin-server', provider, id, on } : null;
    }
    // Tynn #1084: only these fields are kept.
    if (v['kind'] === 'read-usage' || v['kind'] === 'move-now') {
        if (typeof v['provider'] !== 'string' || v['provider'] === '') return null;
        // `fresh` (an agent that cannot move starts a NEW conversation on the active account) only when it is exactly true.
        if (v['kind'] === 'move-now') return { kind: 'move-now', provider: v['provider'], ...(typeof v['agentId'] === 'string' && v['agentId'] !== '' ? { agentId: v['agentId'] } : {}), ...(v['fresh'] === true ? { fresh: true as const } : {}) };
        const id = typeof v['id'] === 'string' && v['id'] !== '' ? { id: v['id'] } : {};
        return { kind: 'read-usage', provider: v['provider'], ...id, ...('id' in id && v['manual'] === true ? { manual: true as const } : {}) };
    }
    if (typeof v['id'] !== 'string' || v['id'] === '') return null;
    if (v['kind'] === 'sign-in' || v['kind'] === 'open-sign-in' || v['kind'] === 'cancel-sign-in' || v['kind'] === 'sign-out' || v['kind'] === 'test-account' || v['kind'] === 'check-key' || v['kind'] === 'resume-limit') return { kind: v['kind'], id: v['id'] };
    if (v['kind'] === 'set-active') return { kind: 'set-active', id: v['id'], ...yes };
    if (v['kind'] === 'switch') return { kind: 'switch', id: v['id'], ...yes, ...(v['way'] === 'back' ? { way: 'back' as const } : {}) };
    if (v['kind'] === 'forget') return { kind: 'forget', id: v['id'] };
    if (v['kind'] === 'rename' && typeof v['label'] === 'string') return { kind: 'rename', id: v['id'], label: v['label'] };
    return null;
}
