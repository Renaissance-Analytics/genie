import { useEffect, useRef, useState } from 'react';
import type { AskFeature } from './components/ActButton.js';
import type { ActOutcome, FeatureAction, FeatureData } from './features.js';
import { refusalReason } from './site-actions.js';

/** The Genie of the computer this window is on, as far as its sign-in goes. */
export interface OwnGenie {
    readonly features?: { snapshot(): Promise<FeatureData>; subscribe(listener: (data: FeatureData) => void): () => void; act(action: FeatureAction): Promise<FeatureData> } | undefined;
    readonly tynnNetwork?: { workstations(): Promise<{ readonly ok: boolean; readonly reason?: string }> } | undefined;
}
export interface OwnTynnSignIn {
    readonly onAction: AskFeature;
    /** Tynn's sign-in page once it was asked for, until they are signed in. */
    readonly url: string | null;
    readonly message: string | null;
}
type Tynn = NonNullable<FeatureData['integrations']>['tynn'];

/**
 * THIS COMPUTER'S SIGN-IN, FROM A WINDOW THAT SHOWS ANOTHER MACHINE (Tynn #1654). Its Genie opens a browser only for its main
 * window, so this window opens the page itself. `wanted`: the page offers it now; otherwise this Genie is asked nothing.
 */
export function useOwnTynnSignIn(own: OwnGenie | undefined, wanted: boolean, { open, connect }: { readonly open: (url: string) => void; /** They are signed in already: dial again. */ readonly connect: () => void }): OwnTynnSignIn | null {
    const [tynn, setTynn] = useState<Tynn | null>(null);
    const features = own?.features, here = useRef({ own, open, connect });
    here.current = { own, open, connect };
    const on = wanted && features !== undefined;
    useEffect(() => {
        if (!on || !features) return;
        let gone = false;
        const see = (data: FeatureData): void => { if (!gone && data.integrations) setTynn(data.integrations.tynn); };
        const off = features.subscribe(see);
        void features.snapshot().then(see, () => {});
        return () => { gone = true; off(); };
    }, [on]); // eslint-disable-line react-hooks/exhaustive-deps
    if (!on || !features) return null;
    const act = async (action: FeatureAction): Promise<Tynn | null> => {
        const said = (await features.act(action)).integrations?.tynn ?? null;
        if (said) setTynn(said);
        return said;
    };
    const signIn = async (action: FeatureAction): Promise<ActOutcome> => {
        // This Genie may not know yet that Tynn ended its sign-in: a question to Tynn tells it, and only then is there one to start.
        const list = await here.current.own?.tynnNetwork?.workstations();
        if (list?.ok) { here.current.connect(); return { ok: true }; }
        const said = await act(action);
        if (said?.signInUrl) { here.current.open(said.signInUrl); return { ok: true }; }
        if (said?.tooOld) return { ok: false, reason: said.tooOld.reason };
        return { ok: false, reason: said?.user && list?.reason ? list.reason : 'It could not be started from here. Sign in in Genie’s main window, under Settings, Tynn.' };
    };
    return {
        url: tynn?.signInUrl ?? null, message: tynn?.message ?? null,
        onAction: async (action) => {
            try {
                if (action.kind === 'integrations.tynnSignIn') return await signIn(action);
                await act(action);
                return { ok: true };
            } catch (error) { return { ok: false, reason: refusalReason(error) }; }
        },
    };
}
