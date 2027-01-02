import type { FeatureAction } from '../renderer/features.js';
import { approvalNoteText } from '../core/approval-note.js';
import type { DeckItem } from '../core/deck.js';
import { DECK_ITEM_GONE, deckAnswerNotes, deckNoteRefusal } from '../core/deck-answer-wire.js';
import { resolveDeckAnswer, resolveDeckForm } from '../core/deck-resolve.js';
import { questionImagesOf } from '../core/question-images.js';
import { HUMAN } from '../core/inbox.js';
import { questionsAt, type AttentionStore } from './attention-store.js';
import type { HostsSyncResult } from './hosts-file.js';
import type { InboxStore } from './inbox-store.js';
import type { ComplianceFiles } from './compliance-files.js';
import type { TynnApprovals } from './tynn-approvals.js';
import type { CouncilNotices } from './council-notices.js';
import type { DeployDeck } from './deploy-deck.js';
import { TYNN_APPROVE } from '../core/tynn-approvals.js';
import { runReachSetup } from './site-reach-open.js';

/**
 * THE DECK'S ANSWER (Tynn #551, host split P5d.2): a question answered, an approval resolved (its note delivered), a list
 * item done, mail read, a finished agent seen. One function for the window's feature action and for genie-host, which
 * answers a phone's Deck with every window closed. What only a window can do (an elevation, the main process's error
 * record) is refused where it is not wired, with what to do.
 */
export type DeckAnswerAction = Extract<FeatureAction, { kind: 'deck.answer' | 'deck.answerForm' }>;

export interface DeckAnswerPorts {
    /**
     * THE HOST'S OWN DECK (Tynn #861): what an answer is resolved against. An answer names an item by id; its title, its
     * agent, its options and whether it was forwarded are read here, never from the copy a client sent.
     */
    deckItems(): readonly DeckItem[];
    readonly attention: Pick<AttentionStore, 'answer' | 'pending'> & { readonly lists: Pick<AttentionStore['lists'], 'done'> };
    /** As the window's approvals API types it (a replica may answer later); read exactly as the feature action always did. */
    readonly approvals: { resolve(id: string, choice: 'allow' | 'deny'): boolean | Promise<boolean>; dismissExpired?(id: string): boolean | Promise<boolean> };
    /** What agents asked Tynn for (Tynn #1184). Absent or undefined = this caller may not decide one. */
    readonly tynnApprovals?: Pick<TynnApprovals, 'answer' | 'isWaiting'> | undefined;
    /** Compliance files git would commit (Tynn #511). Absent or undefined = this caller may not answer for them. */
    readonly complianceDoor?: Pick<ComplianceFiles, 'answer'> | undefined;
    /** This caller is a guest, by the host's word. Absent: the owner. */
    readonly guest?: boolean;
    /** What a council asks its owner (Tynn #866). Absent or undefined = this caller may not decide one. */
    readonly councilNotices?: (Pick<CouncilNotices, 'answer'> & Partial<Pick<CouncilNotices, 'changed'>>) | undefined;
    /** The deployment plans that wait (Tynn #874). Absent or undefined = this caller may not decide one. */
    readonly deployments?: Pick<DeployDeck, 'answer'> | undefined;
    readonly inbox: Pick<InboxStore, 'unread' | 'receive'>;
    readonly deliverToAgent?: ((agentId: string, text: string) => boolean | Promise<boolean>) | undefined;
    readonly trustCertificate?: () => Promise<{ ok: true } | { ok: false; reason: string }>;
    readonly deferTrustCertificate?: () => void;
    readonly syncHosts?: () => Promise<HostsSyncResult>;
    /** The hosts-file ask's Not now (Tynn #753). */
    readonly deferHosts?: () => void;
    /** The notice of a nearly full disk was answered (Tynn #1526). */
    readonly deferDiskNotice?: () => Promise<void>;
    /** The person's normal browser, in the window that answered: "Open <name> in your browser" ends there (Tynn #743). */
    readonly openExternal?: (url: string) => Promise<void>;
    /** `retryHostCopy`, `openLog` (Tynn #693): the window's. `openLog` answers why it could not open, or `null`. */
    /** A rate-limit alert's kept notice (Tynn #748): Dismiss forgets it. */
    readonly limitNotices?: { dismiss(id: string): boolean };
    /** The agents that stay after a switch that did not take (Tynn #1248): Dismiss puts the card away. */
    readonly accountStays?: { dismiss(id: string): boolean };
    /** A Playwright install Genie could not finish (Tynn #846): Retry installs it again, Dismiss puts it away. */
    readonly playwrightNotices?: { retry(id: string): Promise<boolean>; dismiss(id: string): boolean };
    /** A PHP security patch Genie installed by itself, or could not (Tynn #1066): Dismiss puts it away; its other button installs the runtime it needs (Tynn #1437). */
    readonly phpPatchNotices?: { dismiss(id: string): boolean; installRuntime?(id: string): Promise<boolean> };
    /** What is wrong with a deployment (Tynn #883): Dismiss and Open put it away. */
    readonly deployNotices?: { dismiss(id: string): boolean };
    /** What was not started because Genie stopped (Tynn #1535). */
    readonly notStarted?: { dismiss(id: string): boolean };
    readonly cutMoves?: Pick<import('./workspace-move-host.js').WorkspaceMoves, 'answerCut' | 'dismissTold'>;
    /** A security alert Genie raised (Tynn #1118): Dismiss puts it away. Its Open uses `openExternal`. */
    readonly securityNotices?: { dismiss(id: string): boolean };
    /** What this host could not restore (Tynn #419; attach-host.ts): the item's action or Dismiss; a refusal is thrown in words. */
    readonly attach?: { answer(id: string, optionId: string): Promise<void> };
    /** The notice of a damaged mail database (Tynn #1684): the name of the old file while it is there, and putting the notice away. */
    readonly mailLost?: { kept(): string | null; dismiss(): Promise<boolean> };
    /** A terminal that waits for the person (Tynn #1821): they say that it is done. */
    readonly terminalAsks?: { done(id: string): boolean };
    /** The list of paired devices (Tynn #1733): read again, a refusal thrown in words; and the notice that it was damaged put away. */
    readonly pairedDevices?: { readAgain(): Promise<void>; dismissLost(): Promise<boolean> };
    /** Open the agents' mail now, or an empty one in place of a damaged file (Tynn #1257); a refusal is thrown in words. */
    readonly openMail?: (empty: boolean) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
    /** The person's word on what somebody else let an agent do (Tynn #1277); a refusal is thrown in words. Absent or undefined = this caller may not say it. */
    readonly agentWider?: ((agentId: string, choice: 'allow' | 'keep', token: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>) | undefined;
    /** Save now a chat that is not being saved (Tynn #1251); a refusal is thrown in words. */
    readonly saveChat?: (agentId: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
    /** A turn Genie ended as stalled (Tynn #855): Stop or Restart the agent, or Dismiss; `false` when there is no such item. */
    readonly stalledTurns?: { act(agentId: string, action: 'stop' | 'restart' | 'dismiss'): Promise<boolean> };
    /** What genie-host survived (Tynn #1362), as this caller is shown it; absent or undefined = this caller has none and may dismiss none. */
    readonly hostErrors?: { items(): readonly DeckItem[]; dismiss(id: string): boolean } | undefined;
    /** `deckItems`: the window's own record of them, the items an answer to one is resolved against (Tynn #861). */
    readonly mainErrors?: { deckItems?(): readonly DeckItem[] | Promise<readonly DeckItem[]>; dismiss(id: string): boolean | Promise<boolean>; retryHostCopy?(id: string): Promise<{ ok: true } | { ok: false; reason: string }>; openLog?(id?: string): Promise<string | null>; report?(id: string): Promise<string | null>; openUpdates?(id: string): Promise<string | null>; showKeptMail?(name: string): Promise<string | null> };
}

const NEEDS_WINDOW = (what: string): string => `${what} needs Genie’s window on this machine: open Genie there`;

/** No longer on this host's Deck (core/deck-answer-wire.ts, where the window reads it too). */
export { DECK_ITEM_GONE };

/** The item this answer names, as THIS host holds it; `null` when it holds none by that id. */
async function ownItem(ports: DeckAnswerPorts, id: unknown): Promise<DeckItem | null> {
    if (typeof id !== 'string' || id === '') return null;
    const own = ports.deckItems().find((i) => i.id === id);
    if (own) return own;
    const hosts = ports.hostErrors?.items().find((i) => i.id === id);
    if (hosts) return hosts;
    // Genie's own record of an error its window's process caught (main-errors.ts) is that process's, asked of it.
    const errors = ports.mainErrors?.deckItems ? await ports.mainErrors.deckItems() : [];
    return (Array.isArray(errors) ? errors : []).find((i) => i.id === id) ?? null;
}

/** An agent's question as the person read it: the earlier version their answer names, when this host keeps it; else as it is now. */
function asRead(item: DeckItem, action: DeckAnswerAction, ports: DeckAnswerPorts): DeckItem {
    if (action.kind !== 'deck.answerForm' || item.answer.kind !== 'form') return item;
    const revision = (action.item as { revision?: unknown }).revision ?? 0;
    if (typeof revision !== 'number' || revision === (item.revision ?? 0)) return item;
    const current = ports.attention.pending().find((q) => q.id === item.id);
    const questions = current ? questionsAt(current, revision) : null;
    return questions ? { ...item, answer: { kind: 'form', fields: questions.length, questions } } : item;
}

/** Under which question each image was sent. Whether it is one is checked before anything is answered (`questionImagesOf`). */
const imagesSaid = (raw: unknown): Array<{ question: number }> => (Array.isArray(raw) ? raw : []).flatMap((x: unknown) => {
    const question = (x as { question?: unknown } | null | undefined)?.question;
    return typeof question === 'number' ? [{ question }] : [];
});

export async function answerDeck(action: DeckAnswerAction, ports: DeckAnswerPorts): Promise<void> {
    // THE ANSWER ONLY (Tynn #861): the id, the option or the picks, the notes. A note over the cap is refused, never cut.
    const refusal = deckNoteRefusal(deckAnswerNotes(action));
    if (refusal) throw new Error(refusal);
    const named = (action.item as { id?: unknown } | null | undefined)?.id;
    const held = await ownItem(ports, named);
    // Still asked, and not as the person read it: said so, rather than that it is gone (Tynn #1394).
    if (!held) throw new Error((typeof named === 'string' ? ports.councilNotices?.changed?.(named) : null) ?? DECK_ITEM_GONE);
    const item = asRead(held, action, ports);
    const command = action.kind === 'deck.answer'
        ? resolveDeckAnswer(item, String(action.optionId), typeof action.note === 'string' ? action.note : '')
        : resolveDeckForm(item, Array.isArray(action.selections) ? action.selections : [], Array.isArray(action.notes) ? action.notes : [], typeof action.note === 'string' ? action.note : '', imagesSaid((action as { images?: unknown }).images));
    // Images go only with an agent's question (Tynn #1105): on anything else they would be dropped without a word.
    const sent = (action as { images?: unknown }).images;
    if (command.kind !== 'answer-question' && command.kind !== 'refused' && sent !== undefined && sent !== null && (!Array.isArray(sent) || sent.length > 0)) {
        throw new Error('Images can be sent only with the answer to an agent’s question. Nothing was sent.');
    }
    switch (command.kind) {
        case 'refused':
            throw new Error(command.reason);
        case 'answer-question': {
            // IMAGES IN THE NOTES (Tynn #1105): checked before anything is answered — bytes only, images by their bytes,
            // within the caps, each under one of the host's own questions — so a refusal leaves the question asked.
            const questionCount = item.answer.kind === 'form' ? (item.answer.questions?.length ?? 0) : 0;
            const images = questionImagesOf((action as { images?: unknown }).images, questionCount);
            // THE COPY THE PERSON ANSWERED (Tynn #600, #1250): its agent may have rewritten the question since (`update`), or it
            // may have left. An answer to an earlier version this host keeps is an answer to that version, checked against
            // ITS options (`asRead`) and told to the agent as that. One to a version it does not keep would record labels
            // nobody can check; it is refused in words, and the person keeps what they wrote.
            const current = ports.attention.pending().find((q) => q.id === command.questionId);
            if (!current) throw new Error('This question is no longer waiting: it was answered, dismissed or withdrawn. Nothing was sent.');
            // The revision the person answered is the one fact of the item an answer brings: it is checked, never trusted.
            const older = (current.revision ?? 0) !== (action.item.revision ?? 0) ? action.item.revision ?? 0 : null;
            if (older !== null && !questionsAt(current, older)) {
                throw new Error(`This question was changed since you opened it (it is on version ${(current.revision ?? 0) + 1} now). Nothing was sent: read it again and answer the current one.`);
            }
            await ports.attention.answer(command.questionId, { selections: command.selections, notes: command.notes, note: command.note, ...(images.length > 0 ? { images } : {}), ...(older !== null ? { revision: older } : {}), ...(ports.guest ? { by: 'guest' as const } : {}) });
            break;
        }
        case 'resolve-approval': {
            // THE NOTE REACHES THE AGENT (beta.33 item 16): the tool call gets its verdict; the note follows as your
            // message. Checked BEFORE the answer, so a note that could not be delivered never leaves a silent verdict.
            // The title quoted and the agent told are the host's own (Tynn #861): a client cannot redirect a note.
            const text = action.kind === 'deck.answer' && item.agentId
                ? approvalNoteText({ what: `“${item.title}”`, outcome: command.choice === 'allow' ? 'allowed' : 'denied', option: command.choice, note: command.note })
                : null;
            if (text !== null && !ports.deliverToAgent) throw new Error('your note cannot reach the agent from here; answer without it, or from its own window');
            // A GROUPED ASK answers the list the person read (Tynn #742): one that grew since is refused, so Sign all never
            // signs a claim that joined after the person looked. Its revision is the one fact of the item an answer brings.
            if (typeof item.revision === 'number' && item.revision !== (action.item.revision ?? 0)) {
                throw new Error('This request changed since you opened it: more were added to its list. Nothing was answered: read it again and answer the current list.');
            }
            if (!ports.approvals.resolve(command.approvalId, command.choice)) throw new Error(`no pending approval ${command.approvalId}`);
            if (text !== null && !(await ports.deliverToAgent!(item.agentId!, text))) throw new Error(`answered — but ${item.agentName ?? 'the agent'} is not running, so your note was not delivered`);
            break;
        }
        case 'answer-tynn-approval': {
            // THE PERSON DECIDES IT IN TYNN FROM HERE (Tynn #1184), and this is the only way Genie does.
            if (!ports.tynnApprovals) throw new Error('only someone with full control of this Genie, signed in to Tynn here, can answer this');
            const approve = command.optionId === TYNN_APPROVE;
            const text = ports.tynnApprovals.isWaiting(command.id) && item.agentId
                ? approvalNoteText({ what: `“${item.title}”`, outcome: approve ? 'allowed' : 'denied', option: command.optionId, note: command.note }) : null;
            // Tynn keeps a decline's reason; a note with an approval has only the agent to go to.
            if (approve && command.note !== '' && (text === null || !ports.deliverToAgent)) throw new Error('the agent that asked is not here, so a note cannot reach it; approve without one');
            await ports.tynnApprovals.answer(command.id, command.optionId, command.note);
            if (text !== null && !(await ports.deliverToAgent?.(item.agentId!, text)) && approve) throw new Error(`approved — but ${item.agentName ?? 'the agent'} is not running, so your note was not delivered`);
            break;
        }
        // THE PERSON DECIDES WHAT A COUNCIL COULD NOT, from here (Tynn #866), and this is the only way Genie does.
        case 'answer-council':
            if (!ports.councilNotices) throw new Error('only someone with full control of this Genie can answer this');
            await ports.councilNotices.answer(command.id, command.optionId, command.note);
            break;
        // THE PERSON APPROVES A DEPLOYMENT PLAN (Tynn #874), and this is the only way one is approved from the Deck.
        case 'answer-deploy': {
            if (!ports.deployments) throw new Error('only someone with full control of this Genie can answer this');
            const { typed } = action.item as { typed?: unknown };
            await ports.deployments.answer(command.id, command.optionId, Array.isArray(typed) ? typed.filter((name): name is string => typeof name === 'string') : []);
            break;
        }
        // An approval nobody answered in time (Tynn #1006): its notice goes; there is no verdict to give any more.
        case 'dismiss-expired-approval': {
            if (!ports.approvals.dismissExpired || !(await ports.approvals.dismissExpired(command.approvalId))) throw new Error(DECK_ITEM_GONE);
            break;
        }
        case 'list-done':
            // The PERSON's Done: the store mails the agent that put the item on their list (attention-store.ts).
            if (!(await ports.attention.lists.done({ workspaceId: command.workspaceId, id: command.itemId, by: HUMAN }))) throw new Error(`no list item ${command.itemId}`);
            break;
        case 'mark-read': {
            const unread = ports.inbox.unread(HUMAN);
            const target = unread.find((m) => m.id === command.messageId);
            if (!target) throw new Error(`no unread message ${command.messageId}`);
            await ports.inbox.receive({ participant: HUMAN, limit: unread.filter((m) => m.seq < target.seq).length + 1 });
            break;
        }
        case 'trust-certificate': {
            // The same Trust as Hosting's line: one elevation, and a failure comes back with its reason.
            if (!ports.trustCertificate) throw new Error(NEEDS_WINDOW('trusting Genie’s certificate'));
            const r = await ports.trustCertificate();
            if (!r.ok) throw new Error(r.reason);
            break;
        }
        case 'defer-trust-certificate':
            if (!ports.deferTrustCertificate) throw new Error(NEEDS_WINDOW('putting the certificate off'));
            ports.deferTrustCertificate();
            break;
        case 'sync-hosts': {
            // What genie-host held for a window: the person approves it here, so the prompt is raised by this window.
            if (!ports.syncHosts) throw new Error(NEEDS_WINDOW('the hosts file'));
            const r = await ports.syncHosts();
            if ('error' in r) throw new Error(r.error);
            break;
        }
        case 'dismiss-deployment':
            if (!ports.deployNotices?.dismiss(command.id)) throw new Error(`no such item ${command.id}`);
            break;
        case 'defer-disk-notice':
            if (!ports.deferDiskNotice) throw new Error('this Genie cannot put that away from here; nothing was done');
            await ports.deferDiskNotice();
            break;
        case 'defer-hosts':
            if (!ports.deferHosts) throw new Error(NEEDS_WINDOW('putting the hosts file off'));
            ports.deferHosts();
            break;
        case 'open-site': {
            // OPEN <NAME> IN YOUR BROWSER (Tynn #743). The Trust first: when the certificate is untrusted it is the ONE
            // prompt, and a due hosts write rides in it (HostsSync.joinElevation); when trusted it answers at once with no
            // prompt. Then the hosts sync: a write the Trust carried has landed and asks nothing; otherwise it is the one
            // prompt. A decline stops here with its reason and nothing opens.
            if (!ports.trustCertificate || !ports.syncHosts) throw new Error(NEEDS_WINDOW('opening a site in your browser'));
            // The one setup a site row's and the browser bar's "Open in your browser" run too (site-reach-open.ts, Tynn #1103).
            await runReachSetup({ trustCertificate: ports.trustCertificate, syncHosts: ports.syncHosts });
            // The person's own browser, from the window they clicked in. A Genie with no window to open it from has still
            // done the work: the site is reachable, and the row is gone.
            await ports.openExternal?.(command.url);
            break;
        }
        case 'defer-open-site':
            if (!ports.deferTrustCertificate || !ports.deferHosts) throw new Error(NEEDS_WINDOW('putting this off'));
            ports.deferTrustCertificate();
            ports.deferHosts();
            break;
        case 'playwright-install':
            // A Playwright install Genie could not finish (Tynn #846). Retry runs it again: when it fails again the item stays, with why.
            if (!ports.playwrightNotices) throw new Error('Genie’s Playwright installer is not running here; nothing was done');
            if (command.retry ? !(await ports.playwrightNotices.retry(command.id)) : !ports.playwrightNotices.dismiss(command.id)) throw new Error(`no Playwright install item ${command.id}`);
            break;
        case 'open-security-alert':
            // Its GitHub page, in the person's browser, from the window they clicked in; the alert stays until dealt with.
            if (!ports.openExternal) throw new Error(NEEDS_WINDOW('opening the alert on GitHub'));
            await ports.openExternal(command.url);
            break;
        case 'dismiss-security-alert':
            // Dismiss all puts away the list the person read (Tynn #1195), never an alert that joined it since.
            if (typeof item.revision === 'number' && item.revision !== (action.item.revision ?? 0)) throw new Error('This list changed since you opened it. Nothing was dismissed: read it again.');
            if (!ports.securityNotices?.dismiss(command.id)) throw new Error(`no security alert ${command.id}`);
            break;
        case 'dismiss-php-patch':
            if (!ports.phpPatchNotices?.dismiss(command.id)) throw new Error(`no PHP update item ${command.id}`);
            break;
        case 'cut-move': {
            if (!ports.cutMoves) throw new Error('Genie cannot move workspaces here; nothing was done');
            const said = await ports.cutMoves.answerCut(command.workspaceId, command.answer);
            if (!said.ok) throw new Error(said.reason);
            break;
        }
        case 'dismiss-move-told':
            if (!ports.cutMoves?.dismissTold(command.workspaceId)) throw new Error('That notice is gone already.');
            break;
        case 'dismiss-not-started':
            if (!ports.notStarted?.dismiss(command.id)) throw new Error(`no such item ${command.id}`);
            break;
        case 'php-patch-runtime':
            // What it came to is on the item: the release is installed, or why the runtime is not.
            if (!(await ports.phpPatchNotices?.installRuntime?.(command.id))) throw new Error(`no PHP update item ${command.id} waits for the runtime`);
            break;
        case 'answer-compliance':
            if (!ports.complianceDoor) throw new Error('only someone with full control of this Genie can answer this');
            await ports.complianceDoor.answer(command.id, command.optionId);
            break;
        case 'attach':
            if (!ports.attach) throw new Error('this Genie keeps no record of what it could not restore; nothing was done');
            await ports.attach.answer(command.id, command.optionId);
            break;
        case 'agent-wider': {
            if (!ports.agentWider) throw new Error('only someone with full control of this Genie can answer this');
            const said = await ports.agentWider(command.agentId, command.choice, command.token);
            if (!said.ok) throw new Error(said.reason);
            break;
        }
        case 'save-chat': {
            if (!ports.saveChat) throw new Error('this Genie cannot save that chat from here; nothing was done');
            const saved = await ports.saveChat(command.agentId);
            if (!saved.ok) throw new Error(saved.reason);
            break;
        }
        case 'open-mail': {
            if (!ports.openMail) throw new Error('this Genie cannot open the mail from here; nothing was done');
            const opened = await ports.openMail(command.empty);
            if (!opened.ok) throw new Error(opened.reason);
            break;
        }
        case 'show-kept-mail': {
            if (!ports.mailLost || !ports.mainErrors?.showKeptMail) throw new Error('The old file is on the computer Genie runs on. Open Genie there to see it.');
            const kept = ports.mailLost.kept();
            if (kept === null) throw new Error(DECK_ITEM_GONE);
            const failed = await ports.mainErrors.showKeptMail(kept);
            if (failed !== null) throw new Error(failed);
            break;
        }
        case 'dismiss-mail-lost':
            if (!ports.mailLost) throw new Error(NEEDS_WINDOW('putting this away'));
            if (!(await ports.mailLost.dismiss())) throw new Error(DECK_ITEM_GONE);
            break;
        case 'read-devices':
            if (!ports.pairedDevices) throw new Error(NEEDS_WINDOW('reading the list again'));
            await ports.pairedDevices.readAgain();
            break;
        case 'dismiss-devices-lost':
            if (!ports.pairedDevices) throw new Error(NEEDS_WINDOW('putting this away'));
            if (!(await ports.pairedDevices.dismissLost())) throw new Error(DECK_ITEM_GONE);
            break;
        case 'terminal-done':
            if (!ports.terminalAsks) throw new Error(NEEDS_WINDOW('putting this away'));
            if (!ports.terminalAsks.done(command.id)) throw new Error(DECK_ITEM_GONE);
            break;
        case 'stalled-turn':
            // A turn Genie ended as stalled (Tynn #855): the agent is stopped or restarted on its conversation here, on its host.
            if (!ports.stalledTurns) throw new Error('this Genie does not keep stalled turns; nothing was done');
            if (!(await ports.stalledTurns.act(command.agentId, command.action))) throw new Error(`no stalled turn for ${command.agentId}`);
            break;
        case 'dismiss-limit-alert':
            if (!ports.limitNotices) throw new Error(NEEDS_WINDOW('dismissing a rate-limit alert'));
            if (!ports.limitNotices.dismiss(command.id)) throw new Error(`no rate-limit notice ${command.id}`);
            break;
        case 'dismiss-account-stays':
            if (!ports.accountStays) throw new Error(NEEDS_WINDOW('dismissing the note about a switch'));
            if (!ports.accountStays.dismiss(command.id)) throw new Error(`no note about a switch ${command.id}`);
            break;
        case 'dismiss-main-error':
            // Read, and put aside. Refused with its reason when nothing is wired or the item is already gone.
            if (!ports.mainErrors) throw new Error('the main process’s error record is not wired into this Genie; nothing was dismissed');
            if (!await ports.mainErrors.dismiss(command.id)) throw new Error(`no recorded error ${command.id}`);
            break;
        case 'dismiss-host-error':
            // The host's own record, put away for everyone who sees it (Tynn #1362).
            if (!ports.hostErrors?.dismiss(command.id)) throw new Error(DECK_ITEM_GONE);
            break;
        case 'open-host-log': {
            if (!ports.mainErrors?.openLog) throw new Error(NEEDS_WINDOW('opening the log'));
            const failed = await ports.mainErrors.openLog(command.id);
            if (failed !== null) throw new Error(`Genie could not open the log: ${failed}`);
            break;
        }
        case 'report-host-error':
            // The draft, in the person's browser, from the window they clicked in. On another machine that window opens it itself (renderer/opened-here.ts).
            if (!ports.openExternal) throw new Error(NEEDS_WINDOW('opening an issue draft'));
            await ports.openExternal(command.url);
            break;
        case 'retry-host-copy': {
            // The copy is made by the window that starts the host; its failure comes back in words (Tynn #693).
            if (!ports.mainErrors?.retryHostCopy) throw new Error(NEEDS_WINDOW('making the host’s copy'));
            const r = await ports.mainErrors.retryHostCopy(command.id);
            if (!r.ok) throw new Error(r.reason);
            break;
        }
        case 'open-lifecycle-log': {
            if (!ports.mainErrors?.openLog) throw new Error(NEEDS_WINDOW('opening the log'));
            const failed = await (command.id ? ports.mainErrors.openLog(command.id) : ports.mainErrors.openLog());
            if (failed !== null) throw new Error(`Genie could not open the log: ${failed}`);
            break;
        }
        case 'open-launcher-updates': {
            if (!ports.mainErrors?.openUpdates) throw new Error(NEEDS_WINDOW('opening the Updates window'));
            const failed = await ports.mainErrors.openUpdates(command.id);
            if (failed !== null) throw new Error(failed);
            break;
        }
        case 'report-main-error': {
            if (!ports.mainErrors?.report) throw new Error(NEEDS_WINDOW('opening an issue draft'));
            const failed = await ports.mainErrors.report(command.id);
            if (failed !== null) throw new Error(`Genie could not open the issue draft: ${failed}`);
            break;
        }
        case 'answer-provider-approval':
            // A session-layer concern: main.ts routes it to the session host.
            throw new Error(`${command.kind} is handled by the session host, not the feature IPC`);
    }
}
