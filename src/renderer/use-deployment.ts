import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AccountCosts, Acted, DeployAct, DeployBridge, DeployPage, PlaceNow } from '../core/deploy-page.js';
import { hostSays } from './components/HostButton.js';
import { useInSight } from './kept-tabs.js';
import { useShownComputer } from './shown-computer.js';

/**
 * ONE WORKSPACE'S DEPLOYMENT, FROM ITS HOST (Tynn #883). The page itself comes at once; how each place is and what each account costs come
 * after it, each by itself, so one provider that does not answer leaves only its own rows not known. It asks again when the host says that
 * something changed, when the window comes back into view, and now and then while it is looked at; out of sight it asks nothing.
 */
export type Reading<T> = { readonly state: 'reading' } | { readonly state: 'failed'; readonly reason: string } | { readonly state: 'ready'; readonly is: T };
export interface Deployment {
    readonly reading: Reading<{ readonly page: DeployPage; readonly here: boolean; readonly guest: boolean; readonly owner: boolean }>;
    /** By place. Absent: not asked yet. A reason: its provider did not say. */
    readonly now: ReadonlyMap<string, PlaceNow | string>;
    /** By account. */
    readonly costs: ReadonlyMap<string, AccountCosts | string>;
    readonly act: (act: DeployAct) => Promise<Acted>;
    readonly again: () => void;
}

export const NOT_THERE = 'Deployment is not here yet. Update Genie on that machine.';
/** An older Genie's own words for a method it does not have, which name no way forward. */
const saidOf = (reason: string): string => (/is not a bridge method/.test(reason) ? NOT_THERE : reason);
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** How often it looks again while the page is in sight: a person who waits for a deploy sees it end. */
const LOOK_EVERY_MS = 20_000;

export function useDeployment(bridge: DeployBridge | undefined, workspaceId: string): Deployment {
    const [reading, setReading] = useState<Deployment['reading']>(bridge ? { state: 'reading' } : { state: 'failed', reason: NOT_THERE });
    const [now, setNow] = useState<Deployment['now']>(new Map()), [costs, setCosts] = useState<Deployment['costs']>(new Map());
    /** An answer to an older question is dropped. */
    const turn = useRef(0);

    const at = useShownComputer();
    const read = useCallback(async (): Promise<void> => {
        const mine = ++turn.current, live = (): boolean => turn.current === mine;
        if (!bridge) { setReading({ state: 'failed', reason: NOT_THERE }); return; }
        const got = await bridge.page(workspaceId).catch((error: unknown) => ({ ok: false as const, reason: wordsOf(error) }));
        if (!live()) return;
        if (!got.ok) { setReading({ state: 'failed', reason: saidOf(got.reason) }); return; }
        const { page, here, guest, owner } = got;
        setReading({ state: 'ready', is: { page, here, guest, owner } });
        // A press that never got its answer is over once the list shows what it asked for (core/press-over.ts).
        hostSays({ places: { of: workspaceId, list: page.places.map(({ id, working }) => ({ id, working, plans: page.plans.flatMap((p) => (p.placeId === id ? [p.id] : [])) })) } }, at);
        const put = <T,>(set: (to: (was: ReadonlyMap<string, T | string>) => ReadonlyMap<string, T | string>) => void, id: string, value: T | string): void => { if (live()) set((was) => new Map(was).set(id, value)); };
        for (const place of page.places) void bridge.place(workspaceId, place.id).then((r) => put<PlaceNow>(setNow, place.id, r.ok ? r.now : r.reason), (error: unknown) => put<PlaceNow>(setNow, place.id, wordsOf(error)));
        // One that has numbers already keeps them while a newer question fails: they say of when they are.
        for (const account of page.accounts) if (account.costs) void bridge.costs(workspaceId, account.id).catch((error: unknown) => ({ ok: false as const, reason: wordsOf(error) }))
            .then((r) => { if (live()) setCosts((was) => (r.ok || typeof (was.get(account.id) ?? '') === 'string' ? new Map(was).set(account.id, r.ok ? r.costs : r.reason) : was)); });
    }, [bridge, workspaceId, at]);
    const inSight = useInSight(() => { void read(); });

    useEffect(() => {
        setReading(bridge ? { state: 'reading' } : { state: 'failed', reason: NOT_THERE }); setNow(new Map()); setCosts(new Map());
        void read();
        const again = (): void => { if (inSight.current && document.visibilityState !== 'hidden') void read(); };
        const timer = setInterval(again, LOOK_EVERY_MS);
        window.addEventListener('focus', again);
        return () => { turn.current += 1; clearInterval(timer); window.removeEventListener('focus', again); };
    }, [bridge, read, inSight]);
    useEffect(() => bridge?.onChange((id) => { if (id === workspaceId && inSight.current) void read(); }), [bridge, workspaceId, read, inSight]);

    const act = useCallback(async (what: DeployAct): Promise<Acted> => {
        if (!bridge) return { ok: false, reason: NOT_THERE };
        const done = await bridge.act(workspaceId, what).catch((error: unknown) => ({ ok: false as const, reason: wordsOf(error) }));
        await read();
        return done;
    }, [bridge, workspaceId, read]);
    return useMemo(() => ({ reading, now, costs, act, again: () => { void read(); } }), [reading, now, costs, act, read]);
}

/** One press: which is under way, and what the host said no to. A second press waits for the first. */
export interface Pressing {
    readonly busy: string | null;
    readonly refused: { readonly key: string; readonly reason: string } | null;
    /** What the person has to know of what was done. */
    readonly says: { readonly text: string; readonly pageUrl: string | null } | null;
    /** The plan it made, which waits for them now. */
    readonly plan: string | null;
    readonly press: (key: string, act: DeployAct) => Promise<Acted | null>;
    /** The same, for a control that draws its work and its refusal itself. */
    readonly run: (act: DeployAct) => Promise<Acted>;
    readonly putAway: () => void;
}
export function usePressing(act: Deployment['act']): Pressing {
    const [busy, setBusy] = useState<string | null>(null), [refused, setRefused] = useState<Pressing['refused']>(null), [says, setSays] = useState<Pressing['says']>(null), [plan, setPlan] = useState<string | null>(null), under = useRef(false);
    const run = useCallback(async (what: DeployAct): Promise<Acted> => {
        setSays(null);
        const done = await act(what);
        if (done.ok) { if (done.says !== undefined) setSays({ text: done.says, pageUrl: done.pageUrl ?? null }); if (done.planId !== undefined) setPlan(done.planId); }
        return done;
    }, [act]);
    const press = useCallback(async (key: string, what: DeployAct): Promise<Acted | null> => {
        if (under.current) return null;
        under.current = true; setBusy(key); setRefused(null);
        const done = await run(what);
        under.current = false; setBusy(null);
        if (!done.ok) setRefused({ key, reason: done.reason });
        return done;
    }, [run]);
    return { busy, refused, says, plan, press, run, putAway: useCallback(() => { setRefused(null); setSays(null); }, []) };
}
