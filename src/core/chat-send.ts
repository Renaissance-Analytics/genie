import type { Attachment } from './prompt-content.js';

/**
 * WHAT BECAME OF ONE MESSAGE FROM THE CHAT COMPOSER. The message is in the thread from the press on (Tynn #1718, core/send-grace.ts), so the
 * composer is empty at once, and every outcome says where the message now lives, in exactly ONE place:
 *
 * - `sent`: the host took it — delivered, or queued for the current turn or a provider's resume (genie#1143/#1144,
 *   which the thread shows from the host's own record). The window's copy stays until that record is in the thread.
 * - `waiting`: the host has it and it waits there, for this reason. The copy says so.
 * - `kept`: the agent is not running. The window keeps it in the thread as not delivered, with the chat's Restart, which
 *   sends every such message in order (genie#1238).
 * - `failed`: nobody holds it — a refusal with a reason (a file the provider cannot take), an error, a window not
 *   connected to Genie, a Take Over window's mail that failed. The copy stays with the reason, to be sent again or edited.
 *
 * PURE: the host is reached through the ports.
 */
export type ChatSendOutcome = { kind: 'sent' } | { kind: 'waiting'; reason: string } | { kind: 'kept' } | { kind: 'failed'; reason: string; /** Its agent is held and starts by itself (core/start-refused.ts). */ held?: true; /** Its answer was lost: it may have arrived. */ unknown?: true };

/** Where the composer sends (core/chat-view.ts `chatSendFor`). */
export type ChatRoute = { kind: 'prompt' } | { kind: 'inbox'; to: string };

export interface ChatDeliveryPorts {
    /** Prompt the agent's session; `null` = this window is not connected to Genie. */
    prompt: ((text: string, attachments: readonly Attachment[]) => Promise<{ ok: boolean; reason?: string | null; held?: true; lost?: true }>) | null;
    /** Mail a Take Over window's inbox. Rejects when it was not sent. */
    mail: (to: string, text: string) => Promise<unknown>;
    /** Keep the message in the thread as not delivered: the agent is not running (genie#1238). */
    keepUndelivered: () => void;
}

/** The words of an error, without Electron's IPC wrapper ("Error invoking remote method '<channel>': Error: …"). */
export function errorWords(error: unknown): string {
    return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
}

/** Whether this error is a call that went out and whose answer never came (renderer/remote-bridge.ts). */
export const answerLost = (error: unknown): boolean => error instanceof Error && (error as { lost?: unknown }).lost === true;

/** One message, delivered by its route. Never rejects: every failure is an outcome with its reason. */
export async function deliverChat(route: ChatRoute, text: string, attachments: readonly Attachment[], ports: ChatDeliveryPorts): Promise<ChatSendOutcome> {
    if (route.kind === 'inbox') {
        if (attachments.length > 0) return { kind: 'failed', reason: 'Files cannot be sent to a Take Over window from here yet.' };
        try {
            await ports.mail(route.to, text);
            return { kind: 'sent' };
        } catch (error) {
            return { kind: 'failed', reason: errorWords(error), ...(answerLost(error) ? { unknown: true as const } : {}) };
        }
    }
    if (!ports.prompt) return { kind: 'failed', reason: 'Genie is not connected.' };
    try {
        const r = await ports.prompt(text, attachments);
        if (r.ok) return { kind: 'sent' };
        // No reason = the agent is not running (session-host `promptWith`): the thread keeps it, with its Restart.
        if (!r.reason) {
            ports.keepUndelivered();
            return { kind: 'kept' };
        }
        return { kind: 'failed', reason: r.reason, ...(r.held ? { held: true as const } : {}), ...(r.lost ? { unknown: true as const } : {}) };
    } catch (error) {
        // An error is no answer of the host's: whether it has the message is not known.
        return { kind: 'failed', reason: errorWords(error), unknown: true };
    }
}

/**
 * One composer send: read the attachments, send, and — only once the message holds its bytes somewhere — release the
 * draft's stored files (genie#1261). A failure releases nothing: it is sent again, or edited, with its files. A host `onSend` that returns nothing (the doctor window) is taken as sent, as before.
 */
export async function submitFromComposer(steps: {
    read: () => Promise<readonly Attachment[]>;
    send: (attachments: readonly Attachment[]) => void | Promise<ChatSendOutcome>;
    release: () => void;
}): Promise<ChatSendOutcome> {
    let outcome: ChatSendOutcome;
    try {
        const files = await steps.read();
        outcome = (await steps.send(files)) ?? { kind: 'sent' };
    } catch (error) {
        outcome = { kind: 'failed', reason: errorWords(error) };
    }
    if (outcome.kind !== 'failed') steps.release();
    return outcome;
}
