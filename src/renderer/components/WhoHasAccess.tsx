import { Avatar, Button, Card, Icon, Skeleton, Toast, useToast } from '@particle-academy/react-fancy';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { linkEnds, linkTitle, nameOfPerson, personWords, reachWords, type AccessAnswer, type AccessReading, type LinkWithAccess, type PersonWithAccess, type Reach, type WhoHasAccessApi } from '../../core/who-has-access.js';
import { HostButton } from './HostButton.js';
import { NewShareLinkModal, useLinksSaid } from './ShareWorkspaceModal.js';

/**
 * SETTINGS > NETWORK > WHO HAS ACCESS (Tynn #1292; the owner picked this page from the mockups, 2026-12-25). Everybody who may
 * reach the machine this Genie runs on, people and share links together: what each reaches, whether they only look, and taking
 * it away with one confirmation. Only this machine; the person's others are on Tynn. No email invites.
 *
 * It reads when it opens, when the sign-in changes and after each change, never on a timer. When Tynn cannot be reached, what
 * was read before stays, with when that was, and nothing on it can be pressed.
 */
export interface WhoHasAccessProps {
    readonly api: WhoHasAccessApi;
    readonly workspaces: readonly { readonly id: string; readonly name: string }[];
    /** Who is signed in to Tynn here: another one is another list. */
    readonly signedInAs: string | null;
    readonly onSignIn: () => void;
    readonly now?: () => number;
}

type Shown = Extract<AccessReading, { state: 'read' | 'links-only' }>;
const isShown = (r: AccessReading): r is Shown => r.state === 'read' || r.state === 'links-only';
const linksShown = (s: Shown): readonly LinkWithAccess[] => (s.state === 'read' ? s.machine.links : s.links);
const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return 'Tynn'; } };
const listOf = (url: string): string => { try { return `${new URL(url).origin}/workstations`; } catch { return url; } };
const initials = (name: string): string => { const w = name.replace(/@.*/, '').split(/[ ._-]+/).filter(Boolean); return `${w[0]?.[0] ?? '?'}${w.length > 1 ? w.at(-1)![0] : ''}`.toUpperCase(); };
const sentence = (words: string): string => `${words.trim().replace(/[.]+$/, '')}.`;
const SECTION = 'flex flex-col border-b border-[var(--border-1)] px-6 py-4';
const ROW = 'flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border-1)] py-2.5';

export function WhoHasAccess(props: WhoHasAccessProps) {
    return <Toast.Provider position="bottom-end" maxToasts={2}><Page {...props} /></Toast.Provider>;
}

function OnTynn({ url, children }: { url: string; children: ReactNode }) {
    return <Button variant="ghost" size="xs" href={url} target="_blank" rel="noreferrer" data-access-tynn="" className="inline h-auto p-0 align-baseline text-xs text-[var(--primary)] dark:text-[var(--primary)] hover:underline">{children}</Button>;
}

function Page({ api, workspaces, signedInAs, onSignIn, now = Date.now }: WhoHasAccessProps) {
    const { toast } = useToast();
    const [reading, setReading] = useState<AccessReading | null>(null);
    const [kept, setKept] = useState<{ readonly shown: Shown; readonly at: number } | null>(null);
    const [making, setMaking] = useState(false);
    const turn = useRef(0), who = useRef(signedInAs), clock = useRef(now), ask = useRef(api);
    clock.current = now;
    ask.current = api;
    const read = useCallback(async (): Promise<void> => {
        const mine = (turn.current += 1);
        const got = await ask.current.read().catch((error: unknown): AccessReading => ({ state: 'offline', why: error instanceof Error ? error.message : String(error) }));
        // An older read that answers late never replaces a newer one.
        if (mine !== turn.current) return;
        setReading(got);
        if (isShown(got)) setKept({ shown: got, at: clock.current() });
        else if (got.state !== 'offline') setKept(null);
    }, []);
    useEffect(() => {
        // Another account's list is never left on screen while the new one's is read.
        if (who.current !== null && who.current !== signedInAs) { setReading(null); setKept(null); setMaking(false); }
        who.current = signedInAs;
        void read();
        return () => { turn.current += 1; };
    }, [read, signedInAs]);

    const offline = reading?.state === 'offline';
    const shown = reading !== null && isShown(reading) ? reading : offline ? kept?.shown ?? null : null;
    const machine = shown?.state === 'read' ? shown.machine : null;
    // Not while one is being made: a refusal there stays, though the link it could not hand over is in the list.
    useLinksSaid(!making && reading !== null && isShown(reading) ? linksShown(reading) : null);
    const name = machine?.name ?? 'this machine';
    const nameOf = (id: string): string | null => workspaces.find((w) => w.id === id)?.name ?? null;
    /** Do it, say what became of it, and show the list as Tynn has it now, whether it was done or not. */
    const settle = async (asked: Promise<AccessAnswer>, done: string): Promise<AccessAnswer> => {
        const answer = await asked;
        if (answer.ok) toast({ title: done, variant: 'success' });
        await read();
        return answer;
    };
    const again = <HostButton action="access.read" size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="refresh-cw" data-action="access-try-again" run={() => read()}>Try again</HostButton>;

    return (
        <div data-who-has-access={reading?.state ?? 'reading'} className="flex flex-col">
            <section className="flex flex-col gap-3 px-6 pt-0.5">
                <p className="text-xs text-[var(--fg-3)]">{machine ? <>To <strong className="font-semibold text-[var(--fg-2)]">{machine.name}</strong>, the machine this Genie runs on.</> : 'To the machine this Genie runs on.'}</p>
                {reading === null ? <div data-skeleton="" className="flex flex-col gap-2 pb-4">{[70, 62, 54].map((w) => <Skeleton key={w} shape="text" width={`${w}%`} />)}</div> : null}
                {reading?.state === 'signed-out' ? <Notice title="You are signed out of Tynn" text="Tynn knows who has access to this machine. Sign in to see it." action={<Button size="sm" data-action="access-sign-in" onClick={onSignIn}>Sign in to Tynn</Button>} /> : null}
                {reading?.state === 'not-registered' ? <Notice title="This machine is not on Tynn yet" text={sentence(reading.why)} action={again} /> : null}
                {reading?.state === 'not-shown' ? <Notice title="Tynn does not show this machine to this Genie" text={<>It may have been removed there. See <OnTynn url={reading.tynnUrl}>{hostOf(reading.tynnUrl)}</OnTynn>.</>} action={again} /> : null}
                {reading?.state === 'offline' ? <Notice title="Tynn could not be reached" text={`${sentence(reading.why)}${kept ? ` This is what it said at ${new Date(kept.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ''}`} action={again} /> : null}
                {shown?.state === 'links-only' ? <Notice title={`${hostOf(shown.tynnUrl)} cannot show everybody with access here yet`} text={<>These are its share links. See everybody on <OnTynn url={shown.tynnUrl}>{hostOf(shown.tynnUrl)}</OnTynn>.</>} /> : null}
                {machine?.held && shown ? (
                    <Card padding="none" data-access-held={machine.held} style={{ borderColor: 'var(--warning)' }} className="mb-1 flex flex-wrap items-center gap-3 px-3.5 py-3">
                        <Icon name="lock" size="sm" className="text-[var(--warning)]" />
                        <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold">{machine.name} is {machine.held}</p>
                            <p className="text-xs text-[var(--fg-3)]">Nobody can connect to it. You can still take access away here.</p>
                        </div>
                        <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="external-link" href={shown.tynnUrl} target="_blank" rel="noreferrer" data-action="access-unlock">{machine.held === 'locked' ? 'Unlock on' : 'See'} {hostOf(shown.tynnUrl)}</Button>
                    </Card>
                ) : null}
            </section>
            {machine ? (
                <section data-access-people="" className={SECTION}>
                    <h3 className="pb-2 text-sm font-semibold">People</h3>
                    {machine.people.length === 0 ? <p className={`${ROW} text-xs text-[var(--fg-3)]`}>Nobody but you.</p> : null}
                    <ul className="flex flex-col">
                        {machine.people.map((p) => (
                            <AccessRow key={p.id} kind="person" id={p.id} mark={<Avatar size="sm" fallback={initials(nameOfPerson(p))} />} title={nameOfPerson(p)} text={personWords(p, now())} reaches={p} nameOf={nameOf} off={offline}
                                take="Take away" action="access.take-away" loses={`${nameOfPerson(p)} is cut off at once, and can no longer open ${name}.`}
                                run={() => settle(api.takeAway({ id: p.id, by: p.by }), `${nameOfPerson(p)} can no longer open ${name}`)} />
                        ))}
                    </ul>
                </section>
            ) : null}
            {shown ? (
                <section data-access-links="" className={SECTION}>
                    <div className="flex items-center gap-3 pb-2">
                        <div className="min-w-0 flex-1">
                            <h3 className="text-sm font-semibold">Share links</h3>
                            <p className="text-xs text-[var(--fg-3)]">The first person who opens a link can use it.</p>
                        </div>
                        <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="link" data-action="new-share-link" disabled={offline || machine?.held != null} onClick={() => setMaking(true)}>New share link</Button>
                    </div>
                    {linksShown(shown).length === 0 ? <p className={`${ROW} text-xs text-[var(--fg-3)]`}>None.</p> : null}
                    <ul className="flex flex-col">
                        {linksShown(shown).map((l) => (
                            <AccessRow key={l.id} kind="link" id={l.id} mark={<span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-2)] text-[var(--fg-3)]"><Icon name="link" size="xs" /></span>} title={linkTitle(l)} text={linkEnds(l, now())} reaches={l} nameOf={nameOf} off={offline}
                                take="End link" action="access.end-link" loses={l.state === 'unopened' ? 'The link will open nothing.' : `Whoever uses it is cut off at once, and the link no longer opens ${name}.`}
                                run={() => settle(api.endLink(l.id), `The link no longer opens ${name}`)} />
                        ))}
                    </ul>
                </section>
            ) : null}
            {shown ? <p data-access-others="" className="px-6 py-4 text-xs text-[var(--fg-3)]">Your other machines are managed on <OnTynn url={listOf(shown.tynnUrl)}>{hostOf(shown.tynnUrl)}</OnTynn>.</p> : null}
            {making ? <NewShareLinkModal workspaces={workspaces} machineName={machine?.name} onClose={() => setMaking(false)} onMake={async (input) => { const made = await api.newLink(input); await read(); return made; }} /> : null}
        </div>
    );
}

function Notice({ title, text, action }: { title: string; text: ReactNode; action?: ReactNode }) {
    return (
        <Card padding="none" data-access-notice="" className="mb-1 flex flex-wrap items-center gap-3 px-3.5 py-3">
            <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold">{title}</p>
                <p className="text-xs text-[var(--fg-3)]">{text}</p>
            </div>
            {action}
        </Card>
    );
}

/** One of them: who, what they reach, whether they only look, and taking it away with one confirmation, in the row itself. */
function AccessRow({ kind, id, mark, title, text, reaches, nameOf, off, take, action, loses, run }: {
    kind: 'person' | 'link'; id: string; mark: ReactNode; title: string; text: string; reaches: Reach & Pick<PersonWithAccess, 'onlyLooks'>; nameOf: (id: string) => string | null; off: boolean;
    take: string; action: 'access.take-away' | 'access.end-link'; loses: string; run: () => Promise<AccessAnswer>;
}) {
    const [asking, setAsking] = useState(false);
    const looks = reaches.onlyLooks;
    return (
        <li data-access-row={kind} data-access-id={id} className={ROW}>
            {mark}
            <div className="min-w-40 flex-1">
                <p className="text-[13px] font-medium break-words">{title}</p>
                <p className="text-xs break-words text-[var(--fg-3)]">{text}</p>
            </div>
            <span data-access-reach="" className="w-28 text-xs break-words text-[var(--fg-2)]">{reachWords(reaches, nameOf)}</span>
            <span data-access-looks={looks ? 'yes' : 'no'} className={`flex w-28 items-center gap-1.5 text-xs ${looks ? 'text-[var(--fg-2)]' : 'font-medium'}`}><Icon name={looks ? 'eye' : 'hand'} size="xs" />{looks ? 'Only looks' : 'Full control'}</span>
            <Button size="xs" variant="ghost" color="red" data-action={kind === 'person' ? 'take-away' : 'end-link'} aria-label={`${take}: ${title}`} disabled={off || asking} onClick={() => setAsking(true)}>{take}</Button>
            {asking ? (
                <div data-access-confirm="" className="flex basis-full flex-wrap items-center justify-end gap-2 pb-1 text-xs">
                    <span className="min-w-0 text-[var(--fg-2)]">{loses}</span>
                    <Button size="xs" variant="ghost" className="border border-[var(--border-2)]" data-action="access-keep" onClick={() => setAsking(false)}>Keep</Button>
                    <HostButton action={action} of={id} size="xs" color="red" data-action="access-confirm" disabled={off} run={run}>{take}</HostButton>
                </div>
            ) : null}
        </li>
    );
}
