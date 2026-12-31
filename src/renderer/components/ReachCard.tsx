import { Button, Icon } from '@particle-academy/react-fancy';
import { ToastFold } from '../toast-fold.js';
import { ActButton, type AskFeature } from './ActButton.js';
import { REACH_CARD, type Reach, type ReachCardState } from '../use-reach.js';

const SIGNED_OUT = 'Signed out of Tynn: your other workstations and their agents cannot open it until you sign in again.';

/** The offer to turn remote access on, and how that goes (Tynn #1550; use-reach.ts decides), among the bottom-left cards. */
export function ReachCard({ card, reach, onSignIn, onAction, barSignsIn }: { card: ReachCardState; reach: Reach; /** Goes where the sign-in to Tynn is. */ onSignIn?: (() => void) | undefined; onAction: AskFeature;
    /** The bar at the top says that the sign-in ended and has Sign in (Tynn #1654), so there is no second one here. */ barSignsIn: boolean }) {
    const { host } = reach;
    const title = card.kind === 'offer' ? 'Remote access is off' : card.kind === 'working' ? 'Turning on remote access' : card.kind === 'reachable' ? `${host} is reachable` : `${host} is not reachable`;
    const bad = card.kind === 'offer' || card.kind === 'failed';
    const turnOn = <Button size="xs" color="blue" icon="check" type="button" data-action="reach-turn-on" onClick={reach.turnOn}>Turn on</Button>;
    return (
        <ToastFold id={REACH_CARD} needs={bad} title={title}>
            <div data-reach-card={card.kind} role="status" aria-live="polite" className="flex items-start gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2.5 text-[13px] shadow-lg">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="flex items-center gap-1.5 font-medium">
                        <span className={`flex shrink-0 ${bad ? 'text-[var(--warning)]' : card.kind === 'reachable' ? 'text-[var(--success)]' : 'text-[var(--fg-3)]'}`}>
                            <Icon name={card.kind === 'working' ? 'loader' : card.kind === 'reachable' ? 'circle-check' : 'monitor'} size="xs" className={card.kind === 'working' ? 'animate-spin' : ''} />
                        </span>
                        <span className="min-w-0 break-words">{title}</span>
                    </p>
                    {card.kind === 'offer' ? (
                        <>
                            <p className="font-medium break-words">{`Reach ${host} from your other workstations?`}</p>
                            <p className="break-words text-[var(--fg-3)]">{`You are signed in to Tynn. Your workstations and their agents can then open ${host} and write to its agents.`}</p>
                            {card.refusal !== null ? <p data-reach-refusal="" className="break-words text-[var(--danger)]">{card.refusal}</p> : null}
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                                {turnOn}
                                <Button size="xs" type="button" data-action="reach-not-now" loading={card.busy} onClick={reach.notNow}>Not now</Button>
                            </div>
                        </>
                    ) : card.kind === 'working' ? (
                        <p className="break-words text-[var(--fg-3)]">{`Connecting ${host} to Tynn…`}</p>
                    ) : card.kind === 'reachable' ? (
                        <p className="break-words text-[var(--fg-3)]">Your other workstations and their agents can now open it and write to its agents.</p>
                    ) : (
                        <>
                            <p data-reach-reason="" className="break-words text-[var(--fg-2)]">{card.signIn && barSignsIn ? SIGNED_OUT : card.reason}</p>
                            {card.retries ? <p data-reach-next="" className="break-words text-[var(--fg-3)]">Genie tries again by itself.</p> : null}
                            {card.signIn && !barSignsIn ? <div className="mt-1"><ActButton size="xs" color="blue" type="button" data-action="reach-sign-in" ask={{ kind: 'integrations.tynnSignIn' }} onAction={(ask) => { onSignIn?.(); return onAction(ask); }}>Sign in to Tynn</ActButton></div> : null}
                            {card.again ? <div className="mt-1">{turnOn}</div> : null}
                        </>
                    )}
                </div>
                {card.kind === 'working' ? null : <Button size="xs" type="button" data-action="reach-close" aria-label="Close" className="shrink-0 text-[var(--fg-4)] hover:text-[var(--fg-2)]" onClick={reach.close}>×</Button>}
            </div>
        </ToastFold>
    );
}
