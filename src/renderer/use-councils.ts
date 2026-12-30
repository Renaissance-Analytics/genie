import { useCallback, useEffect, useRef, useState } from 'react';
import { ASK_FOR_COUNCIL, FINISHED, councilRoute, councilSettingsRoute, type CouncilAction, type CouncilAnswer, type CouncilsView, type MoreFinished, type ProposalView } from '../core/council-page.js';
import type { CouncilsBridge } from './bridge.js';

/**
 * THE HOST'S COUNCILS, AS A CLIENT DRAWS THEM (Tynn #867): what the host last answered, read again when it says that
 * something changed. Nothing is kept or decided here; an action is the host's to take or refuse, in its words.
 */
export interface CouncilsState {
    /** null: not read yet. */
    readonly view: CouncilsView | null;
    /** The proposal asked for. undefined: not read yet; null: the host has none by that name. */
    readonly proposal: ProposalView | null | undefined;
    /** Why it could not be read. */
    readonly failed: string | null;
    /** The action being taken, by its name (`actionKey`). */
    readonly busy: string | null;
    /** What the last action has to say of itself. */
    readonly said: string | null;
    /** Why the last action was not taken. */
    readonly refused: string | null;
    /** Which action that was, by its name. */
    readonly refusedBy: string | null;
    act(action: CouncilAction): Promise<CouncilAnswer>;
    /** Who should vote in a new council of these: a question, so nothing is busy, said or refused by it. */
    fit(members: readonly string[], subjects: readonly string[]): Promise<CouncilAnswer>;
    again(): void;
    /** Older finished proposals of the council that is open: they are being read, and to ask for them. */
    readonly reading: boolean;
    older(): void;
    /** What was refused has been read. */
    forget(): void;
}

export const actionKey = (a: CouncilAction): string => ('member' in a ? `${a.kind}/${a.member}` : a.kind);
const NO_HOST = 'This Genie does not have councils yet. Update it, then open this again.';
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function useCouncils(bridge: CouncilsBridge | undefined, council: string | null, ref: string | null, settings = false): CouncilsState {
    const [view, setView] = useState<CouncilsView | null>(null);
    const [read, setRead] = useState<{ readonly key: string; readonly proposal: ProposalView | null } | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    // Said on the page it is about: another page does not carry it along.
    const [refused, setRefused] = useState<{ readonly page: string; readonly reason: string; readonly by: string } | null>(null);
    // How far back this council is read, until another one is opened.
    const [more, setMore] = useState<MoreFinished | null>(null);
    const finished = more !== null && more.council === council ? more.finished : null;
    const [shownBack, setShownBack] = useState<number | null>(null);
    const page = settings && council !== null ? councilSettingsRoute(council) : councilRoute(council, ref);
    const [said, setSaid] = useState<{ readonly page: string; readonly text: string } | null>(null);
    const key = council !== null && ref !== null ? `${council}/${ref}` : null;
    const reader = useRef<() => Promise<void>>(async () => {});
    useEffect(() => {
        if (!bridge) { setFailed(NO_HOST); return; }
        let live = true;
        // Reads can cross: the answer to an older read never replaces a newer one's.
        let asked = 0, shown = 0;
        const look = async (): Promise<void> => {
            const n = (asked += 1);
            try {
                const [all, one] = await Promise.all([bridge.overview(finished === null ? null : { council: council!, finished }), key === null ? null : bridge.proposal(council!, ref!)]);
                if (!live || n < shown) return;
                shown = n;
                setFailed(all === null ? NO_HOST : null);
                setView(all);
                setShownBack(finished);
                setRead(key === null ? null : { key, proposal: one });
            } catch (error) { if (live && n >= shown) { shown = n; setFailed(words(error)); } }
        };
        reader.current = look;
        // Told once as it binds, which is the first read (bridge.ts).
        const off = bridge.subscribe(() => { void look(); });
        return () => { live = false; off(); };
    }, [bridge, council, ref, key, finished]);
    const act = useCallback(async (action: CouncilAction): Promise<CouncilAnswer> => {
        if (!bridge) return { ok: false, reason: NO_HOST };
        setBusy(actionKey(action));
        setRefused(null);
        setSaid(null);
        let answer: CouncilAnswer;
        try { answer = await bridge.act(action); } catch (error) { answer = { ok: false, reason: words(error) }; }
        // A council that was made though part of it failed is where that is said.
        if (!answer.ok) setRefused({ page: answer.council === undefined ? page : councilRoute(answer.council), reason: answer.reason, by: actionKey(action) });
        else if (answer.said !== undefined) setSaid({ page, text: answer.said });
        await reader.current();
        setBusy(null);
        return answer;
    }, [bridge, page]);
    const fit = useCallback(async (members: readonly string[], subjects: readonly string[]): Promise<CouncilAnswer> => {
        if (!bridge) return { ok: false, reason: NO_HOST };
        try { return await bridge.act({ kind: 'suggest-asks', members, subjects }); } catch (error) { return { ok: false, reason: words(error) }; }
    }, [bridge]);
    return { fit, view, proposal: read !== null && read.key === key ? read.proposal : undefined, failed, busy, said: said?.page === page ? said.text : null, refused: refused?.page === page ? refused.reason : null, refusedBy: refused?.page === page ? refused.by : null, act, again: () => { void reader.current(); },
        reading: finished !== null && finished !== shownBack && failed === null, older: () => { if (council !== null) setMore({ council, finished: (finished ?? FINISHED) + FINISHED }); },
        forget: () => setRefused(null) };
}

/** THE ASK FROM THE PHONE'S COUNCILS PAGE: in that agent's box when it opens, once. Opened again later, its box is its own. */
export function useAskOnce(): { ask(agentId: string): void; draftFor(agentId: string): string | undefined; taken(): void } {
    const [askedFor, setAskedFor] = useState<string | null>(null);
    return { ask: setAskedFor, draftFor: (agentId) => (askedFor === agentId ? ASK_FOR_COUNCIL.text : undefined), taken: () => setAskedFor(null) };
}
