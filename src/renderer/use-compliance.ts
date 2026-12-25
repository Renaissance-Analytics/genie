import { useCallback, useEffect, useRef, useState } from 'react';
import type { YesNo } from '../core/compliance/profile.js';
import type { ComplianceBridge, RecordReply } from '../core/compliance-view.js';
import type { ComplianceScope } from '../core/compliance/scope.js';
import { useInSight } from './kept-tabs.js';

/**
 * ONE WORKSPACE'S COMPLIANCE, FROM ITS HOST (Tynn #518). The page keeps no answer of its own: it asks the host, and after a
 * save it asks again, so what it shows is what the host has. It also asks when the window comes back into view: an agent or a
 * pull may have changed the answers meanwhile. Kept while the person is elsewhere (kept-tabs.tsx) it asks nothing, and asks again when
 * they are back. A review answers too (Tynn #521): while its part of the page is open it asks when one goes on or ends, and else once
 * that part is opened again.
 */
export interface Answering {
    readonly question: { readonly id: string; readonly ask: string };
    /** `null` takes the answer back. */
    readonly answer: YesNo | null;
}

export type ComplianceReading =
    | { readonly state: 'reading' }
    | { readonly state: 'failed'; readonly reason: string }
    /** `you`: what this person's answers are written down as; undefined = the host does not say. */
    | { readonly state: 'ready'; readonly scope: ComplianceScope; readonly you: 'person' | 'guest' | undefined };

/** An answer that is not saved, and why. `held`: it waits for something about the repo, and may go through later. */
export interface Unsaved extends Answering {
    readonly reason: string;
    readonly held: string | null;
}

export interface Compliance {
    readonly reading: ComplianceReading;
    readonly saving: Answering | null;
    readonly unsaved: Unsaved | null;
    readonly answer: (what: Answering) => void;
    readonly putAway: () => void;
    readonly readAgain: () => void;
    /** What was held is held no more: it is not shown as unsaved, and the host is asked what holds now. */
    readonly settled: () => void;
    readonly record: (id: string) => Promise<RecordReply>;
}

export const NOT_THERE = 'Compliance is not here yet. Update Genie on that machine.';
/** An older Genie's own words for a method it does not have (remote-protocol.ts), which name no way forward. */
export const saidOf = (reason: string): string => (/is not a bridge method/.test(reason) ? NOT_THERE : reason);
export const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Whether the answers there are say this by now. */
function isThere({ profile }: ComplianceScope, { question, answer }: Answering): boolean {
    return profile.state !== 'not_known' && (profile.state === 'known' ? profile.answers.find((a) => a.question_id === question.id)?.answer ?? null : null) === answer;
}

/** `open`: whether the part of the page that draws the answers is the one shown. */
export function useCompliance(bridge: ComplianceBridge | undefined, workspaceId: string, open: boolean): Compliance {
    const [reading, setReading] = useState<ComplianceReading>(bridge ? { state: 'reading' } : { state: 'failed', reason: NOT_THERE });
    const [saving, setSaving] = useState<Answering | null>(null);
    const [unsaved, setUnsaved] = useState<Unsaved | null>(null);
    /** What is on screen now. An answer to an older question (another workspace, an earlier read) is dropped. */
    const turn = useRef(0);
    const busy = useRef(false);

    const read = useCallback(async (): Promise<void> => {
        const mine = ++turn.current;
        if (!bridge) { setReading({ state: 'failed', reason: NOT_THERE }); return; }
        const got = await bridge.scope(workspaceId).catch((error: unknown) => ({ ok: false as const, reason: wordsOf(error) }));
        if (turn.current !== mine) return;
        // It may have been saved meanwhile, by a person on another machine or by a later write that took it along.
        if (got.ok) setUnsaved((now) => (now?.held && isThere(got.scope, now) ? null : now));
        setReading(got.ok ? { state: 'ready', scope: got.scope, you: got.you } : { state: 'failed', reason: saidOf(got.reason) });
    }, [bridge, workspaceId]);
    const inSight = useInSight(() => { if (!busy.current) void read(); });

    useEffect(() => {
        setReading({ state: 'reading' });
        setUnsaved(null);
        setSaving(null);
        busy.current = false;
        void read();
        const again = () => { if (inSight.current && !busy.current) void read(); };
        window.addEventListener('focus', again);
        return () => { turn.current += 1; window.removeEventListener('focus', again); };
    }, [read]);

    const drawn = useRef(open);
    useEffect(() => {
        const back = open && !drawn.current;
        drawn.current = open;
        if (back && !busy.current) void read();
    }, [open, read]);
    useEffect(() => bridge?.onRuns((id) => { if (id === workspaceId && drawn.current && inSight.current && !busy.current) void read(); }), [bridge, workspaceId, read, inSight]);

    const answer = useCallback((what: Answering): void => {
        if (!bridge || busy.current) return;
        busy.current = true;
        const mine = ++turn.current;
        setSaving(what);
        void bridge.answer(workspaceId, { [what.question.id]: what.answer })
            .catch((error: unknown) => ({ ok: false as const, reason: wordsOf(error), held: undefined }))
            .then(async (got) => {
                if (turn.current !== mine) return;
                setUnsaved(got.ok ? null : { ...what, reason: got.reason, held: got.held ?? null });
                // Refused or not, the host says what holds now.
                await read();
                if (turn.current !== mine + 1) return;
                busy.current = false;
                setSaving(null);
            });
    }, [bridge, workspaceId, read]);

    const record = useCallback((id: string): Promise<RecordReply> => (bridge
        ? bridge.record(workspaceId, id).catch((error: unknown) => ({ ok: false as const, reason: wordsOf(error) }))
        : Promise.resolve({ ok: false as const, reason: NOT_THERE })), [bridge, workspaceId]);

    return { reading, saving, unsaved, answer, putAway: useCallback(() => setUnsaved(null), []), readAgain: useCallback(() => { if (!busy.current) void read(); }, [read]),
        settled: useCallback(() => { setUnsaved((now) => (now?.held ? null : now)); if (!busy.current) void read(); }, [read]), record };
}
