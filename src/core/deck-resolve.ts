import { COPY_DETAIL_OPTION, deckCopyText, type DeckItem } from './deck.js';
import { TRUST_DECK_ID } from './gen-ca.js';
import { ELEVATION_WAITING_DECK_ID } from './elevation-waiting.js';
import { DEPLOY_NOTICE_PREFIX } from './deploy-notices.js';
import { KEPT_DISK_DECK_ID } from './kept-files.js';
import { HOSTS_APPROVAL_DECK_ID, HOSTS_APPROVE_OPTION, HOSTS_LATER_OPTION } from './hosts-approval.js';
import { MAIN_ERROR_DECK_PREFIX, OPEN_UPDATE_LOG_OPTION, OPEN_UPDATES_OPTION } from './main-errors.js';
import { HOST_ERROR_DECK_PREFIX } from './host-errors.js';
import { SITE_REACH_DECK_PREFIX, SITE_REACH_LATER_OPTION, SITE_REACH_OPEN_OPTION, siteReachUrl } from './site-reach.js';
import { ATTACH_DECK_PREFIX } from './attach-report.js';
import { LIMIT_NOTICE_DECK_PREFIX } from './limit-alerts.js';
import { ACCOUNT_STAYS_DECK_PREFIX } from './account-stays.js';
import { AGENT_WIDER_DECK_PREFIX, widerIn } from './agent-arrivals.js';
import { PLAYWRIGHT_NOTICE_DECK_PREFIX } from './playwright-managed.js';
import { CUT_MOVE_DECK_PREFIX, cutMoveAnswerOf, MOVE_TOLD_DECK_PREFIX, type CutMoveAnswer } from './workspace-move.js';
import { NOT_STARTED_DECK_ID } from './not-started.js';
import { PHP_PATCH_DECK_PREFIX, PHP_PATCH_RUNTIME_OPTION } from './php-releases.js';
import { COMPLIANCE_DECK_PREFIX } from './compliance/consent.js';
import { TYNN_APPROVAL_DECK_PREFIX } from './tynn-approvals.js';
import { DEPLOY_DECK_PREFIX } from './deploy-view.js';
import { COUNCIL_DECK_PREFIX, COUNCILS_STOPPED_ID, isCouncilChange } from './council-deck.js';
import { STALLED_DECK_PREFIX } from './hung-call.js';
import { MAIL_CLOSED_DECK_ID, MAIL_EMPTY_OPTION } from './mail-closed.js';
import { MAIL_LOST_DECK_ID, MAIL_LOST_SHOW_OPTION } from './mail-lost.js';
import { DEVICES_LOST_DECK_ID, DEVICES_OPEN_OPTION, DEVICES_UNREAD_DECK_ID } from './paired-devices-notice.js';
import { NOT_SAVED_DECK_PREFIX, SAVE_CHAT_OPTION } from './not-saved.js';
import { SHOW_TERMINAL_OPTION, TERMINAL_ASK_DECK_PREFIX } from './terminal-surface.js';
import { isAlertUrl, SECURITY_DECK_PREFIX, SECURITY_DISMISS_OPTION, SECURITY_OPEN_OPTION } from './security-notices.js';

/** The Deck id of the one item that stands for every request of a grouped action (main/approval-queue.ts). */
export const APPROVAL_GROUP_PREFIX = 'appr_group_';
export const approvalGroupId = (action: string): string => `${APPROVAL_GROUP_PREFIX}${action}`;

/**
 * RESOLVING A DECK ITEM IN PLACE (§4.5) — what pressing an option on each kind MEANS, as a plain
 * command the main process executes. Pure: every branch is here, and the dispatcher in main is a
 * switch with no judgement in it. An answer that makes no sense for its source is refused, never
 * guessed into the nearest thing — a Deck that "helpfully" marked a question done because the user
 * pressed the only button is a Deck that lost a decision.
 *
 * The item id's prefix is the item's ORIGIN, decided by whoever minted it: `q_` the attention
 * store's questions, `appr_` the approval queue, `tynnreq_` what an agent asked Tynn for, `council_` what a council asks its owner, `approval:<agent>` a provider's permission request
 * (the session layer), `li_` list items, `msg_` mail, `genie:` Genie's own asks. (A finish is no Deck item: Tynn #658.)
 */

export type DeckCommand =
    | { kind: 'answer-question'; questionId: string; selections: string[][]; notes: string[]; note: string }
    /** `note`: the person's words with the answer (beta.33 item 16), delivered to the asking agent; '' = none. */
    | { kind: 'resolve-approval'; approvalId: string; choice: 'allow' | 'deny'; note: string }
    /** What an agent asked Tynn for (`tynnreq_`, core/tynn-approvals.ts): the person's answer, which Genie sends to Tynn. */
    | { kind: 'answer-tynn-approval'; id: string; optionId: string; note: string }
    /** What a council asks its owner (`council_`, core/council-deck.ts): the person's decision. */
    | { kind: 'answer-council'; id: string; optionId: string; note: string }
    /** A deployment plan that waits (`deploy_`, core/deploy-view.ts). */
    | { kind: 'answer-deploy'; id: string; optionId: string }
    /** An approval nobody answered in time (`apprx_`, Tynn #1006): the person dismisses its notice. */
    | { kind: 'dismiss-expired-approval'; approvalId: string }
    | { kind: 'answer-provider-approval'; agentId: string; optionId: string; note: string }
    | { kind: 'list-done'; workspaceId: string; itemId: string }
    | { kind: 'mark-read'; messageId: string }
    | { kind: 'trust-certificate' }
    | { kind: 'defer-trust-certificate' }
    /** An elevation genie-host held for a window (core/elevation-waiting.ts): the person approves it — the hosts sync, from here. */
    | { kind: 'sync-hosts' }
    /** The hosts-file ask's Not now (core/hosts-approval.ts): put away until the names change. */
    | { kind: 'defer-hosts' }
    /** The disk of the agents' chats is nearly full (core/kept-files.ts, Tynn #1526): said, and not again for a day. */
    | { kind: 'defer-disk-notice' }
    /** What is wrong with a deployment (core/deploy-notices.ts, Tynn #883): put away. Open is this too, and the window opens the tab. */
    | { kind: 'dismiss-deployment'; id: string }
    /** "Open <name> in your browser" (core/site-reach.ts, Tynn #743): everything due in one prompt, then the normal browser opens `url`. */
    | { kind: 'open-site'; url: string }
    /** Its Not now: the certificate and the hosts write are both put away. */
    | { kind: 'defer-open-site' }
    /** Genie's own record of an error the main process caught and survived (core/main-errors.ts): the person has read it. */
    | { kind: 'dismiss-main-error'; id: string }
    /** A rate-limit alert's kept notice (core/limit-alerts.ts): the person has read it. */
    | { kind: 'dismiss-limit-alert'; id: string }
    /** The agents that stay after a switch that did not take (core/account-stays.ts, Tynn #1248): the person has read it. */
    | { kind: 'dismiss-account-stays'; id: string }
    /** A Playwright install Genie could not finish (main/playwright-auto.ts, Tynn #846): Retry installs it again, Dismiss puts it away. */
    | { kind: 'playwright-install'; id: string; retry: boolean }
    /** A PHP security patch Genie installed by itself, or could not (main/php-patch-keeper.ts, Tynn #1066): the person has read it. */
    | { kind: 'dismiss-php-patch'; id: string }
    | { kind: 'dismiss-not-started'; id: string }
    /** A workspace move that was cut off and left an unfinished copy (Tynn #1778): what the person wants done with it. */
    | { kind: 'cut-move'; workspaceId: string; answer: CutMoveAnswer }
    | { kind: 'dismiss-move-told'; workspaceId: string }
    /** One that waits for a newer Visual C++ runtime (Tynn #1437): install it, then the release. */
    | { kind: 'php-patch-runtime'; id: string }
    /** A security alert (core/security-notices.ts, Tynn #1118): Open on GitHub opens its page and keeps it; Dismiss puts it away. */
    | { kind: 'open-security-alert'; id: string; url: string }
    | { kind: 'dismiss-security-alert'; id: string }
    /** Compliance files git would commit (core/compliance/consent.ts, Tynn #511): the person's answer, which the door acts on. */
    | { kind: 'answer-compliance'; id: string; optionId: string }
    /** Something a host could not restore on a rebuilt machine (core/attach-report.ts, Tynn #419): its action, or Dismiss. */
    | { kind: 'attach'; id: string; optionId: string }
    /** Somebody else let an agent do more (core/agent-arrivals.ts, Tynn #1277): it may here, or keeps what it has here. */
    | { kind: 'agent-wider'; agentId: string; token: string; choice: 'allow' | 'keep' }
    /** A chat that is not being saved (core/not-saved.ts, Tynn #1251): save it now. */
    | { kind: 'save-chat'; agentId: string }
    /** The agents' mail cannot be opened (core/mail-closed.ts, Tynn #1257): try it now, or start with an empty mailbox. */
    | { kind: 'open-mail'; empty: boolean }
    /** The agents' mail was damaged (core/mail-lost.ts, Tynn #1684): the old file in its folder, or read and put away. */
    | { kind: 'show-kept-mail' }
    | { kind: 'dismiss-mail-lost' }
    /** The list of paired devices (core/paired-devices-notice.ts, Tynn #1733): read it again, or the notice that it was damaged is put away. */
    | { kind: 'read-devices' }
    | { kind: 'dismiss-devices-lost' }
    /** A terminal that waits for the person (core/terminal-surface.ts, Tynn #1821): they say that it is done. */
    | { kind: 'terminal-done'; id: string }
    /** A turn Genie ended as stalled (core/hung-call.ts, Tynn #855): Stop the agent, Restart it, or put the item away. */
    | { kind: 'stalled-turn'; agentId: string; action: 'stop' | 'restart' | 'dismiss' }
    /** Open an editable issue draft for an internal error; the diagnostic log stays local (#636). */
    | { kind: 'report-main-error'; id: string }
    /** An error genie-host survived (core/host-errors.ts, Tynn #1362): its log, an issue draft at `url`, or put away for everyone. */
    | { kind: 'open-host-log'; id: string }
    | { kind: 'report-host-error'; url: string }
    | { kind: 'dismiss-host-error'; id: string }
    /** Try again on the item for a host copy that could not be made (Tynn #693): the copy is made now. */
    | { kind: 'retry-host-copy'; id: string }
    /** Open the item's log: an internal error ID selects the window log; other items use lifecycle.log. */
    | { kind: 'open-lifecycle-log'; id?: string }
    /** Open the launcher's Updates window, for its update that failed (Tynn #1363). */
    | { kind: 'open-launcher-updates'; id: string }
    | { kind: 'refused'; reason: string };

const refuse = (reason: string): DeckCommand => ({ kind: 'refused', reason });

/**
 * HOW MANY QUESTIONS STILL NEED AN ANSWER — Genie 1's rule (genie renderer/lib/ask-state.ts `isDraftReady`), carried over
 * because the owner asked for it back (2026-10-14: "I should have a note section for every question asked"): a question is
 * answered by at least one option OR a non-blank note of its own, or an image under it (Tynn #1763). One rule, used by the form (its Answer button and the
 * count beside it) and by `resolveDeckForm` (the refusal), so the two can never disagree about what "ready" means.
 */
/**
 * ONE CLICK ON AN OPTION — Genie 1's toggle (v1 renderer/lib/ask-state.ts `toggleDraftOption`; the owner, 2026-10-19:
 * "I should be able to unselect a choice"). Single-select: the option, or nothing when it was already the one picked.
 * Multi-select: that one added or removed, the others kept.
 */
export function toggleChoice(current: readonly string[], label: string, multi: boolean): string[] {
    if (multi) return current.includes(label) ? current.filter((l) => l !== label) : [...current, label];
    return current[0] === label ? [] : [label];
}

export function unansweredCount(questionCount: number, selections: readonly (readonly string[])[], notes: readonly string[], images: ReadonlyArray<{ readonly question: number }> = []): number {
    let missing = 0;
    for (let i = 0; i < questionCount; i++) {
        const picked = (selections[i] ?? []).length > 0;
        const noted = (notes[i] ?? '').trim() !== '';
        if (!picked && !noted && !images.some((x) => x.question === i)) missing++;
    }
    return missing;
}

/**
 * THE FORM, filled in place (§4.5): one array of chosen labels per question, in order, and one note per question (the
 * form offers a note under every question, as Genie 1's did). Checked here, not guessed: a question is answered by at
 * least one of its options, a non-blank note or an image under it; a single-select takes at most one label; every label must be one of that
 * question's options; a forwarded question is never answered here. `note` is the overall note a caller other than the
 * form may still send (the form itself no longer shows one).
 */
export function resolveDeckForm(item: DeckItem, selections: readonly (readonly string[])[], notes: readonly string[], note = '', images: ReadonlyArray<{ readonly question: number }> = []): DeckCommand {
    if (item.forwardedFrom !== null || item.answer.kind === 'elsewhere') {
        const host = item.answer.kind === 'elsewhere' ? item.answer.host : item.forwardedFrom;
        return refuse(`this question was raised on ${host} and must be answered there`);
    }
    if (item.answer.kind !== 'form') return refuse('this item is not a form; answer it with one of its options');
    if (!item.id.startsWith('q_')) return refuse(`${item.id} is not a question Genie knows how to answer`);
    const questions = item.answer.questions;
    if (!questions) return refuse('this item did not carry its questions; open the agent to answer it');
    if (selections.length !== questions.length) return refuse(`${questions.length} questions, ${selections.length} answers`);
    if (notes.length > questions.length) return refuse(`${questions.length} questions, ${notes.length} notes`);
    for (let i = 0; i < questions.length; i++) {
        const q = questions[i]!;
        const picked = selections[i] ?? [];
        const labels = q.options.map((o) => o.label);
        const stray = picked.find((p) => !labels.includes(p));
        if (stray !== undefined) return refuse(`"${stray}" is not one of the options for ${q.header}`);
        if (q.multiSelect !== true && picked.length > 1) return refuse(`${q.header} takes one answer`);
        if (unansweredCount(1, [picked], [notes[i] ?? ''], images.some((x) => x.question === i) ? [{ question: 0 }] : []) > 0) return refuse(`${q.header} needs an option, a note or an image`);
    }
    return {
        kind: 'answer-question',
        questionId: item.id,
        selections: selections.map((s) => [...s]),
        notes: questions.map((_, i) => (notes[i] ?? '').trim()),
        note,
    };
}

/**
 * Which channel an answer travels: a PROVIDER approval (`approval:<agent>`) goes back through the
 * session layer with the provider's own option id; everything else is a feature action the main
 * process resolves against the stores. Decided here so the renderer has no judgement in it.
 */
export function deckAnswerChannel(item: DeckItem): { kind: 'provider'; agentId: string } | { kind: 'feature' } | { kind: 'refused'; reason: string } {
    if (!item.id.startsWith('approval:')) return { kind: 'feature' };
    if (!item.agentId) return { kind: 'refused', reason: 'this approval names no agent' };
    return { kind: 'provider', agentId: item.agentId };
}

export type DeckAnswerRoute =
    /** `request`: the one this item is about, which the answer names (Tynn #1332). */
    | { kind: 'provider'; agentId: string; optionId: string; note: string; request?: string | undefined }
    | { kind: 'feature' }
    /** Copy the item's detail in this window (COPY_DETAIL_OPTION, Tynn #753): nothing is answered. */
    | { kind: 'copy'; text: string }
    | { kind: 'refused'; reason: string };

/**
 * WHERE an answer goes — the renderer's one decision: a provider approval back through the session
 * layer; Open is a navigation the window does itself; Restart-with-this is a session command with
 * its own bridge call; everything else is a feature action main resolves against the stores.
 */
export function deckAnswerRoute(item: DeckItem, optionId: string, note = ''): DeckAnswerRoute {
    const copy = deckCopyText(item, optionId);
    if (copy !== null) return { kind: 'copy', text: copy };
    const channel = deckAnswerChannel(item);
    if (channel.kind === 'refused') return channel;
    if (channel.kind === 'provider') return { kind: 'provider', agentId: channel.agentId, optionId, note, ...(item.request ? { request: item.request } : {}) };
    const command = resolveDeckAnswer(item, optionId, note);
    switch (command.kind) {
        case 'refused':
            return command;
        default:
            return { kind: 'feature' };
    }
}

export function resolveDeckAnswer(item: DeckItem, optionId: string, note = ''): DeckCommand {
    if (item.forwardedFrom !== null || item.answer.kind === 'elsewhere') {
        const host = item.answer.kind === 'elsewhere' ? item.answer.host : item.forwardedFrom;
        return refuse(`this question was raised on ${host} and must be answered there`);
    }
    if (item.answer.kind === 'form') return refuse('this question needs the full form; there is no one-click answer');
    if (!item.answer.options.some((o) => o.id === optionId)) return refuse((isCouncilChange(item.id) ? item.why : undefined) ?? `${optionId} is not one of this item’s options`);

    switch (item.source) {
        case 'agent-question':
            if (item.id.startsWith('q_')) return { kind: 'answer-question', questionId: item.id, selections: [[optionId]], notes: [''], note: note.trim() };
            if (item.id.startsWith(TYNN_APPROVAL_DECK_PREFIX)) return { kind: 'answer-tynn-approval', id: item.id, optionId, note: note.trim() };
            if (item.id.startsWith(COUNCIL_DECK_PREFIX)) return { kind: 'answer-council', id: item.id, optionId, note: note.trim() };
            if (item.id.startsWith(DEPLOY_DECK_PREFIX)) return { kind: 'answer-deploy', id: item.id, optionId };
            if (item.id.startsWith('apprx_')) return { kind: 'dismiss-expired-approval', approvalId: item.id };
            if (item.id.startsWith('appr_')) return { kind: 'resolve-approval', approvalId: item.id, choice: optionId === 'allow' ? 'allow' : 'deny', note: note.trim() };
            if (item.id.startsWith('approval:') && item.agentId) return { kind: 'answer-provider-approval', agentId: item.agentId, optionId, note: note.trim() };
            return refuse(`${item.id} is not an item Genie knows how to answer`);
        case 'user-list':
            if (item.workspaceId === null) return refuse('this item names no workspace; it cannot be marked done from here');
            return { kind: 'list-done', workspaceId: item.workspaceId, itemId: item.id };
        case 'unread-dm':
            return { kind: 'mark-read', messageId: item.id };
        case 'genie':
            // Genie's own asks, by id; one it does not know is refused, never guessed.
            if (item.id === TRUST_DECK_ID) return optionId === 'trust' ? { kind: 'trust-certificate' } : { kind: 'defer-trust-certificate' };
            // Open Storage is this too: the window that was pressed in opens the page.
            if (item.id.startsWith(DEPLOY_NOTICE_PREFIX)) return { kind: 'dismiss-deployment', id: item.id };
            if (item.id === KEPT_DISK_DECK_ID) return { kind: 'defer-disk-notice' };
            if (item.id === ELEVATION_WAITING_DECK_ID) return { kind: 'sync-hosts' };
            // THE HOSTS FILE ASKS FIRST (Tynn #753): Approve is the person's click, and only it raises the OS prompt.
            if (item.id === HOSTS_APPROVAL_DECK_ID) {
                if (optionId === HOSTS_APPROVE_OPTION) return { kind: 'sync-hosts' };
                if (optionId === HOSTS_LATER_OPTION) return { kind: 'defer-hosts' };
                if (optionId === COPY_DETAIL_OPTION) return refuse('the block is copied in the window that shows it; nothing was answered');
            }
            // OPEN <NAME> IN YOUR BROWSER (Tynn #743): one answer for the certificate and the hosts file, then the site opens.
            if (item.id.startsWith(SITE_REACH_DECK_PREFIX)) {
                const url = siteReachUrl(item.id);
                if (url === null) return refuse(`${item.id} names no site Genie can open`);
                if (optionId === SITE_REACH_OPEN_OPTION) return { kind: 'open-site', url };
                if (optionId === SITE_REACH_LATER_OPTION) return { kind: 'defer-open-site' };
                if (optionId === COPY_DETAIL_OPTION) return refuse('the block is copied in the window that shows it; nothing was answered');
            }
            if (item.id.startsWith(LIMIT_NOTICE_DECK_PREFIX)) return { kind: 'dismiss-limit-alert', id: item.id };
            if (item.id.startsWith(ACCOUNT_STAYS_DECK_PREFIX)) return { kind: 'dismiss-account-stays', id: item.id };
            if (item.id.startsWith(COMPLIANCE_DECK_PREFIX)) return { kind: 'answer-compliance', id: item.id, optionId };
            if (item.id.startsWith(AGENT_WIDER_DECK_PREFIX)) {
                const wider = widerIn(item.id);
                if (wider && (optionId === 'allow' || optionId === 'keep')) return { kind: 'agent-wider', ...wider, choice: optionId };
            }
            if (item.id.startsWith(ATTACH_DECK_PREFIX)) return { kind: 'attach', id: item.id, optionId };
            if (item.id.startsWith(STALLED_DECK_PREFIX)) {
                const agentId = item.id.slice(STALLED_DECK_PREFIX.length);
                if (agentId === '') return refuse(`${item.id} names no agent`);
                return { kind: 'stalled-turn', agentId, action: optionId === 'stop' ? 'stop' : optionId === 'restart' ? 'restart' : 'dismiss' };
            }
            // A CHAT THAT IS NOT BEING SAVED (Tynn #1251): its one button, here and in the chat.
            if (item.id.startsWith(NOT_SAVED_DECK_PREFIX) && optionId === SAVE_CHAT_OPTION) return { kind: 'save-chat', agentId: item.id.slice(NOT_SAVED_DECK_PREFIX.length) };
            if (item.id === MAIL_CLOSED_DECK_ID) return { kind: 'open-mail', empty: optionId === MAIL_EMPTY_OPTION };
            if (item.id === MAIL_LOST_DECK_ID) return { kind: optionId === MAIL_LOST_SHOW_OPTION ? 'show-kept-mail' : 'dismiss-mail-lost' };
            if (item.id.startsWith(TERMINAL_ASK_DECK_PREFIX)) return optionId === SHOW_TERMINAL_OPTION ? refuse('Open this workspace’s Terminals on a computer with Genie.') : { kind: 'terminal-done', id: item.id };
            if (item.id === DEVICES_UNREAD_DECK_ID) return { kind: 'read-devices' };
            if (item.id === DEVICES_LOST_DECK_ID) return optionId === DEVICES_OPEN_OPTION ? refuse('Open Settings > Remote access on a computer with Genie.') : { kind: 'dismiss-devices-lost' };
            if (item.id.startsWith(PLAYWRIGHT_NOTICE_DECK_PREFIX)) return { kind: 'playwright-install', id: item.id, retry: optionId === 'retry' };
            if (item.id === COUNCILS_STOPPED_ID) return { kind: 'answer-council', id: item.id, optionId, note: '' };
            if (item.id.startsWith(CUT_MOVE_DECK_PREFIX)) {
                const answer = cutMoveAnswerOf(optionId);
                return answer === null ? refuse(`${optionId} is no answer to a move that was cut off`) : { kind: 'cut-move', workspaceId: item.id.slice(CUT_MOVE_DECK_PREFIX.length), answer };
            }
            if (item.id.startsWith(MOVE_TOLD_DECK_PREFIX)) return { kind: 'dismiss-move-told', workspaceId: item.id.slice(MOVE_TOLD_DECK_PREFIX.length) };
            if (item.id === NOT_STARTED_DECK_ID) return { kind: 'dismiss-not-started', id: item.id };
            if (item.id.startsWith(PHP_PATCH_DECK_PREFIX)) return { kind: optionId === PHP_PATCH_RUNTIME_OPTION ? 'php-patch-runtime' : 'dismiss-php-patch', id: item.id };
            if (item.id.startsWith(SECURITY_DECK_PREFIX)) {
                if (optionId === SECURITY_OPEN_OPTION) return isAlertUrl(item.link) ? { kind: 'open-security-alert', id: item.id, url: item.link } : refuse('this alert carries no GitHub page to open');
                if (optionId === SECURITY_DISMISS_OPTION) return { kind: 'dismiss-security-alert', id: item.id };
            }
            if (item.id.startsWith(HOST_ERROR_DECK_PREFIX)) {
                if (optionId === 'open-log') return { kind: 'open-host-log', id: item.id };
                if (optionId !== 'report') return { kind: 'dismiss-host-error', id: item.id };
                const link = item.answer.kind === 'inline' ? item.answer.options.find((o) => o.id === optionId)?.link : undefined;
                return isAlertUrl(link) ? { kind: 'report-host-error', url: link } : refuse('this item carries no issue draft to open');
            }
            if (item.id.startsWith(MAIN_ERROR_DECK_PREFIX)) {
                // An action that does something (Tynn #693), beside Dismiss.
                if (optionId === 'retry') return { kind: 'retry-host-copy', id: item.id };
                if (optionId === 'report') return { kind: 'report-main-error', id: item.id };
                if (optionId === OPEN_UPDATES_OPTION) return { kind: 'open-launcher-updates', id: item.id };
                if (optionId === OPEN_UPDATE_LOG_OPTION) return { kind: 'open-lifecycle-log', id: item.id };
                if (optionId === 'open-log') return { kind: 'open-lifecycle-log', ...(item.answer.kind === 'inline' && item.answer.options.some((o) => o.id === 'report') ? { id: item.id } : {}) };
                return { kind: 'dismiss-main-error', id: item.id };
            }
            return refuse(`${item.id} is not an item Genie knows how to answer`);
    }
}
