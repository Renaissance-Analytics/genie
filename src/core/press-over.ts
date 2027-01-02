import { askedOf } from './account-settings.js';
import { turnStopOffered } from './agent-view.js';
import { onlyItsTurn } from './dashboard-view.js';
import { workspacePress } from './feature-press.js';
import type { AtWork } from './at-work.js';
import type { HostActionName } from './host-actions.js';
import type { LiveSession } from './roster.js';

/** What the host says now, as much of it as ends a press. Anything not there is not known, and ends nothing. */
export interface HostSays {
    /** The agents on screen, by id. */
    readonly sessions?: ReadonlyMap<string, LiveSession | null> | undefined;
    /** Every agent's row: what holds it. */
    readonly rows?: readonly { readonly id: string; readonly name?: string | undefined; readonly provider?: string | undefined; readonly workspaceId?: string | undefined; readonly state?: string | undefined; readonly runSince?: number | undefined; readonly stoppedByYou?: true | undefined; readonly coming?: unknown; readonly ending?: unknown; readonly limit?: { readonly state: string } | null | undefined; readonly waitsForUpdate?: true | undefined; readonly accountPaused?: unknown }[] | undefined;
    /** The runs under way: when each started tells one from the next. `null` = not known. */
    readonly flows?: readonly { readonly flowId: string; readonly at: string }[] | null | undefined;
    /** Every workspace, the hibernated ones too. */
    readonly workspaces?: readonly { readonly id: string; readonly asleep?: boolean | undefined }[] | undefined;
    /** The switch offers standing. `null` = not known. */
    readonly offers?: readonly { readonly id: string }[] | null | undefined;
    /** The accounts known. A press on one being added is named by `askedOf` (account-settings.ts): it has no id yet. */
    readonly accounts?: readonly { readonly id: string; readonly label: string; readonly active: boolean; readonly usage?: { readonly state: string } | undefined; readonly test?: { readonly state: string } | undefined }[] | undefined;
    /** Why Genie's own tools do not serve. `null` = they do; absent = not known. */
    readonly mcp?: { readonly trying: boolean } | null | undefined;
    /** The share links listed, and where: a workspace's own list is not the machine's. */
    readonly links?: { readonly of: string; readonly ids: readonly string[] } | undefined;
    /** Where a workspace deploys to, and the plans of each that wait. */
    readonly places?: { readonly of: string; readonly list: readonly { readonly id: string; readonly working: boolean; readonly plans: readonly string[] }[] } | undefined;
    /** The invitations that wait, and on which machine. */
    readonly invitations?: { readonly of: string; readonly ids: readonly string[] } | undefined;
    /** What it is doing with the accounts now, asked here or anywhere else (core/at-work.ts). */
    readonly atWork?: readonly AtWork[] | undefined;
    /** ...and with everything FeatureAction asks for. */
    readonly featuresAtWork?: readonly AtWork[] | undefined;
    readonly update?: { readonly phase: string; readonly installing?: { readonly step: string } | undefined } | null | undefined;
}

/** `null`: this action is safe to repeat, and ends with its answer. */
function outcome(action: HostActionName, of: string, now: HostSays): boolean | null {
    const session = now.sessions?.get(of), row = now.rows?.find((r) => r.id === of), update = now.update;
    switch (action) {
        // Named by its workspace and its name: it has no id until it is on the list.
        case 'agent.mount': return now.rows !== undefined && now.rows.some((r) => `${r.workspaceId}/${r.name}` === of);
        case 'agent.unmount': case 'agent.delete': return now.rows !== undefined && row === undefined;
        case 'agent.start': case 'agent.start-fix': case 'queue.send-all': return session?.running === true;
        // Its row says it first; one that is off the list runs no more.
        case 'agent.stop': return row !== undefined ? row.state === 'stopped' && !onlyItsTurn(row) : now.rows !== undefined ? true : session !== undefined && session?.running !== true;
        case 'agent.stop-turn': return session !== undefined && !turnStopOffered(session);
        case 'agent.resume-limit': return row !== undefined && (row.limit == null || row.limit.state === 'open');
        case 'agent.account-retry': return row !== undefined && row.accountPaused == null;
        case 'accounts.dismiss-offer': return now.offers != null && !now.offers.some((o) => o.id === of);
        case 'accounts.switch': return now.accounts !== undefined && now.accounts.some((a) => (a.id === of ? a.active : askedOf({ kind: 'use-another', method: 'console', label: a.label }) === of));
        case 'accounts.keep-key': return now.accounts !== undefined && now.accounts.some((a) => askedOf({ kind: 'use-another', method: 'console', label: a.label }) === of);
        case 'accounts.read-usage': return now.accounts !== undefined && now.accounts.some((a) => a.id === of && a.usage?.state === 'reading');
        case 'workspace.hibernate': return now.workspaces !== undefined && now.workspaces.some((w) => w.asleep === true && workspacePress(action, w.id).of === of);
        case 'workspace.remove': return now.workspaces !== undefined && !now.workspaces.some((w) => workspacePress(action, w.id).of === of);
        case 'accounts.test': return now.accounts !== undefined && now.accounts.some((a) => a.id === of && a.test?.state === 'running');
        case 'mcp.retry': return now.mcp === null;
        case 'update.download': return update != null && update.phase !== 'available';
        case 'update.install': return update != null && update.phase === 'installing';
        case 'update.force': return update != null && update.installing?.step !== 'waiting';
        default: return null;
    }
}

/**
 * WHAT ENDS A PRESS WITHOUT ITS ANSWER (Tynn #1285): the host shows the outcome, and did not when it last spoke. For everything
 * that is not safe to repeat (core/host-actions.ts), so no button stays held by a press whose work is over.
 */
export function pressOver(action: HostActionName, of: string, before: HostSays | null, now: HostSays): boolean {
    // A try that began has ended, or the run that was stopped is not the one there now.
    if (action === 'mcp.retry' && before?.mcp?.trying === true && now.mcp?.trying === false) return true;
    if (action === 'flow.stop') {
        const was = before?.flows?.find((f) => f.flowId === of);
        return was !== undefined && now.flows != null && !now.flows.some((f) => f.flowId === of && f.at === was.at);
    }
    // Nothing is moved while Genie waits to update (Tynn #1542): why it was refused goes with that wait.
    if (action === 'accounts.move-now') return now.rows !== undefined && before?.rows?.some((r) => r.waitsForUpdate === true) === true && !now.rows.some((r) => r.waitsForUpdate === true);
    // The run it had is over: another one is coming up, or up.
    if (action === 'agent.restart') {
        // On the Dashboard only its row is known: broken when it was asked, and no longer.
        const row = now.rows?.find((r) => r.id === of);
        if (row !== undefined && row.state !== 'broken' && before?.rows?.find((r) => r.id === of)?.state === 'broken') return true;
        const was = before?.sessions?.get(of), is = now.sessions?.get(of);
        return is != null && was !== undefined && ((is.starting === true && was?.starting !== true) || (is.running && is.startedAt !== (was?.startedAt ?? null)));
    }
    if (action === 'agent.switch-provider') {
        const was = before?.rows?.find((r) => r.id === of), is = now.rows?.find((r) => r.id === of);
        return was !== undefined && is !== undefined && was.provider !== is.provider;
    }
    // The link that was asked for is in the list it was asked from.
    if (action === 'access.new-link' || action === 'contacts.invite') {
        const list = action === 'access.new-link' ? 'links' : 'invitations', was = before?.[list], is = now[list];
        return was?.of === of && is?.of === of && is.ids.some((id) => !was.ids.includes(id));
    }
    // Its plan waits there now, or is carried out: the rules let some go without asking. One taken off the list is not on it.
    if (action === 'deploy.plan' || action === 'deploy.forget') {
        if (before?.places === undefined || now.places?.of !== before.places.of) return false;
        const was = before.places.list.find((p) => p.id === of), is = now.places.list.find((p) => p.id === of);
        if (action === 'deploy.forget') return was !== undefined && is === undefined;
        return is !== undefined && ((is.working && was?.working !== true) || is.plans.some((id) => was?.plans.includes(id) !== true));
    }
    return outcome(action, of, now) === true && (before === null || outcome(action, of, before) !== true);
}

type Known = readonly { readonly id: string; readonly asleep?: boolean | undefined }[] | null | undefined;
/** Every workspace of a snapshot: the hibernated ones are listed apart there, and have not gone. `undefined`: not known yet. */
export function everyWorkspace({ workspaces, hibernatedWorkspaces }: { readonly workspaces: Known; readonly hibernatedWorkspaces?: Known }): HostSays['workspaces'] {
    return workspaces ? [...workspaces, ...(hibernatedWorkspaces ?? []).map(({ id }) => ({ id, asleep: true }))] : undefined;
}
