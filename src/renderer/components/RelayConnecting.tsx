import { Button, Icon } from '@particle-academy/react-fancy';
import { asksSignIn, relayConnectView, type RelayConnect } from '../../core/relay-connect.js';
import type { OwnTynnSignIn } from '../own-tynn-sign-in.js';
import { ActButton } from './ActButton.js';
import { TynnSignInByHand, WAITS_FOR_BROWSER } from './TynnSignInByHand.js';

const STEP_ICON = { done: 'check', working: 'loader', failed: 'circle-alert', waiting: 'circle' } as const;
const STEP_TONE = { done: 'text-[var(--fg-2)]', working: 'text-[var(--fg-1)]', failed: 'text-[var(--danger)]', waiting: 'text-[var(--fg-4)]' } as const;

/**
 * A TYNN WORKSTATION'S WINDOW WHILE IT CONNECTS (core/relay-connect.ts): the machine's name, the three steps with where
 * each stands, and — on a failure — the sentence and a real Retry. No host field, no PIN, no ids: this window is bound
 * to one machine through Tynn, and the tailnet form is a different way in (Settings → Remote access).
 */
export function RelayConnecting({ name, state, onRetry, onMachines, signIn = null }: { name: string | null; state: RelayConnect; onRetry: () => void; /** The person's other machines, when this way in is gone for good (Tynn #1293). */ onMachines?: (() => void) | undefined; /** This computer's own sign-in, where that is what is missing (Tynn #1654). */ signIn?: OwnTynnSignIn | null }) {
    const view = relayConnectView(name, state);
    // A share link that is over opens nothing however often it is tried (Tynn #1293): the machines instead.
    const away = state.kind === 'failed' && state.over === true && onMachines !== undefined;
    const signs = !away && asksSignIn(state) ? signIn : null;
    return (
        <div data-relay-connecting={state.kind} className="flex w-full max-w-sm flex-col items-center gap-5">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-[var(--bg-2)] text-[var(--fg-2)]"><Icon name="monitor" size="md" /></span>
            <h1 className="max-w-full text-center text-base font-semibold [overflow-wrap:anywhere]">{view.title}</h1>
            {view.steps.length > 0 ? <ol className="flex w-full flex-col gap-2">
                {view.steps.map((s) => (
                    <li key={s.step} data-relay-step={s.step} data-status={s.status} className={`flex items-center gap-2.5 text-sm ${STEP_TONE[s.status]}`}>
                        <Icon name={STEP_ICON[s.status]} size="sm" className={s.status === 'working' ? 'animate-spin' : ''} />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{s.label}</span>
                    </li>
                ))}
            </ol> : null}
            {view.notice !== null ? <p data-notice="reconnecting" className="text-center text-sm text-[var(--fg-2)]">{view.notice}</p> : null}
            {state.kind === 'failed' && state.left === true ? (
                <Button size="xs" color="blue" labelClassName="contents" type="button" data-action="retry-connect" autoFocus onClick={onRetry} className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium">
                    <Icon name="monitor" size="sm" />Connect again
                </Button>
            ) : null}
            {view.problem !== null ? (
                <div data-problem="connect" className="flex w-full flex-col items-center gap-3 rounded-xl bg-[var(--bg-2)] px-4 py-3 text-center">
                    <p className="max-w-full text-sm [overflow-wrap:anywhere] text-[var(--fg-1)]">{view.problem}</p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                        {signs !== null ? <ActButton type="button" size="xs" color="blue" data-action="relay-sign-in" className="rounded-lg px-3.5 py-1.5 text-sm font-medium" ask={{ kind: 'integrations.tynnSignIn' }} onAction={signs.onAction}>{signs.url === null ? 'Sign in' : 'Open Tynn again'}</ActButton> : null}
                        <Button size="xs" {...(signs !== null ? { variant: 'ghost' as const } : { color: 'blue' as const })} labelClassName="contents"
                            type="button"
                            data-action={away ? 'your-machines' : 'retry-connect'}
                            onClick={away ? onMachines : onRetry}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
                        >
                            <Icon name={away ? 'monitor' : 'refresh-cw'} size="sm" />{away ? 'Your machines' : 'Retry'}
                        </Button>
                    </div>
                    {signs !== null && signs.url !== null ? (
                        <div data-relay-signing-in="" className="flex w-full min-w-0 flex-col gap-2 text-left">
                            <p role="status" className="text-center text-sm text-[var(--fg-2)]">{WAITS_FOR_BROWSER}. This window connects by itself after that.</p>
                            <TynnSignInByHand url={signs.url} onAction={signs.onAction} />
                            {signs.message !== null ? <span data-tynn-message="" className="text-xs text-[var(--danger)]">{signs.message}</span> : null}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
