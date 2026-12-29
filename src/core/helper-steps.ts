import type { TimedEvent } from './stream-view.js';

/**
 * ONE HELPER'S OWN WORK, OUT OF ITS AGENT'S LEDGER (Tynn #1426): several work at once and their steps lie mixed, so opening one
 * shows its own alone, with the whole of what it reported.
 */
export interface HelperWork {
    readonly on: string;
    /** The whole of its last report, as it wrote it; `null` = none in this ledger. */
    readonly report: string | null;
    /** `null` = it is at work, or nobody said. */
    readonly outcome: 'finished' | 'failed' | 'stopped' | null;
    /** Something of it is in this ledger. */
    readonly known: boolean;
    /** Every call under those that started it. Not those themselves: such a row only says again what it is about. */
    readonly steps: ReadonlySet<string>;
}

/** Where one is opened: its agent's Stream, on that helper alone. */
export function helperRoute(agentId: string, helperId: string): string {
    return `genie://agent/${encodeURIComponent(agentId)}?tab=stream&helper=${encodeURIComponent(helperId)}`;
}

/** `known`: what the chat already says of it, for a ledger that no longer holds its start. */
export function helperWork(rows: readonly TimedEvent[], id: string, known: { readonly call: string | null; readonly on: string } | null): HelperWork {
    const steps = new Set<string>(), calls = new Set<string>(known?.call == null ? [] : [known.call]);
    // Said at its end, after its steps: read first, for a ledger that begins in the middle of them.
    for (const { event: e } of rows) if (e.kind === 'notice' && e.helper?.id === id && e.helper.call !== null) calls.add(e.helper.call);
    let on = known?.on ?? '', report: string | null = null, outcome: HelperWork['outcome'] = null;
    for (const { event: e } of rows) {
        if (e.kind === 'tool') {
            if (e.parentToolCallId !== undefined && calls.has(e.parentToolCallId) && !calls.has(e.toolCallId)) { calls.add(e.toolCallId); steps.add(e.toolCallId); }
            continue;
        }
        if (e.kind !== 'notice') continue;
        if (e.helper?.id === id) {
            if (on === '') on = e.helper.on;
            report ??= e.helper.report === '' ? null : e.helper.report;
        }
        const t = e.task;
        if (!t || t.taskId !== id) continue;
        if (on === '') on = t.description ?? '';
        if (t.event === 'started') {
            if (t.toolUseId !== null) calls.add(t.toolUseId);
            outcome = null;
        } else if (t.event !== 'progress') {
            if (t.status === 'completed') outcome = 'finished';
            else if (t.status === 'failed') outcome = 'failed';
            else if (t.status === 'stopped' || t.status === 'killed') outcome = 'stopped';
            if (t.summary !== null && t.summary.trim() !== '') report = t.summary;
        }
    }
    return { on, report, outcome, known: calls.size > 0 || report !== null, steps };
}
