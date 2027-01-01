import { Avatar, Button, Card, Icon, Input, Modal, Skeleton, Toast, useToast } from '@particle-academy/react-fancy';
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { linkEnds, linkTitle, nameOfPerson, personWords, reachWords, severalWords, waitingWords, type AccessAnswer, type AccessReading, type LinkWithAccess, type PersonWithAccess, type Reach, type WhoHasAccessApi } from '../../core/who-has-access.js';
import { momentDay } from '../day.js';
import type { AskFeature } from './ActButton.js';
import { HostButton } from './HostButton.js';
import { LockAskLine } from './LockAskLine.js';
import { NewShareLinkModal, useLinksSaid } from './ShareWorkspaceModal.js';
import { TynnSignInByHand } from './TynnSignInByHand.js';
import { TynnTooOldContext, TynnTooOldNotice } from './TynnTooOldNotice.js';

/**
 * SETTINGS > NETWORK > WHO HAS ACCESS (Tynn #1292; the owner picked this page from the mockups, 2026-12-25). Everybody who may
 * reach the machine this Genie runs on, people and share links together: what each reaches, whether they only look, and taking
 * it away with one confirmation. Only this machine; the person's others are on Tynn. No email invites.
 *
 * It reads when it opens, when the sign-in changes and after each change, never on a timer. When Tynn cannot be reached, what
 * was read before stays, with when that was, and nothing on it can be pressed.
 *
 * Whoever on the list is not let in yet is said to be (Tynn #1117). Under them this machine itself (Tynn #1293): locking it, and
 * taking it off Tynn. What undoes a lock or lets somebody in is a link to Tynn, never a button of Genie's. A machine Tynn runs has neither Lock nor Remove here.
 */
export interface WhoHasAccessProps {
    readonly api: WhoHasAccessApi;
    readonly workspaces: readonly { readonly id: string; readonly name: string }[];
    /** Who is signed in to Tynn here: another one is another list. */
    readonly signedInAs: string | null;
    readonly onSignIn: () => void;
    /** Whether this machine is on Tynn, and what adding it again is at: the list is read again when it changes (Tynn #1790). */
    readonly onTynn?: string | undefined;
    /** For a sign-in where no browser opens or comes back: what sends its code, and why the last one was not taken. */
    readonly byHand?: { readonly onAction: AskFeature } | undefined;
    /** Opens Remote access, when a device is paired with this machine by PIN; without one, nothing is said about those. */
    readonly pairedDevices?: (() => void) | undefined;
    readonly now?: () => number;
}

type Shown = Extract<AccessReading, { state: 'read' | 'links-only' }>;
const isShown = (r: AccessReading): r is Shown => r.state === 'read' || r.state === 'links-only';
const linksShown = (s: Shown): readonly LinkWithAccess[] => (s.state === 'read' ? s.machine.links : s.links);
const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return 'Tynn'; } };
const listOf = (url: string): string => { try { return `${new URL(url).origin}/workstations`; } catch { return url; } };
const initials = (name: string): string => { const w = name.replace(/@.*/, '').split(/[ ._-]+/).filter(Boolean); return `${w[0]?.[0] ?? '?'}${w.length > 1 ? w.at(-1)![0] : ''}`.toUpperCase(); };
const sentence = (words: string): string => `${words.trim().replace(/[.]+$/, '')}.`;
const many = (n: number, one: string, more: string): string | null => (n === 0 ? null : `${n} ${n === 1 ? one : more}`);
const ADDED = 'This computer is on Tynn again';
const SECTION = 'flex flex-col border-b border-[var(--border-1)] px-6 py-4';
const ROW = 'flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border-1)] py-2.5';

export function WhoHasAccess(props: WhoHasAccessProps) {
    return <Toast.Provider position="bottom-end" maxToasts={2}><Page {...props} /></Toast.Provider>;
}

function OnTynn({ url, children }: { url: string; children: ReactNode }) {
    return <Button variant="ghost" size="xs" href={url} target="_blank" rel="noreferrer" data-access-tynn="" className="inline h-auto p-0 align-baseline text-xs text-[var(--primary)] dark:text-[var(--primary)] hover:underline">{children}</Button>;
}

function Page({ api, workspaces, signedInAs, onSignIn, onTynn = '', byHand, pairedDevices, now = Date.now }: WhoHasAccessProps) {
    const { toast } = useToast();
    const [reading, setReading] = useState<AccessReading | null>(null);
    const [kept, setKept] = useState<{ readonly shown: Shown; readonly at: number } | null>(null);
    const [making, setMaking] = useState(false);
    const [asking, setAsking] = useState<'lock' | 'remove' | null>(null);
    const tooOld = useContext(TynnTooOldContext);
    const turn = useRef(0), who = useRef(signedInAs), clock = useRef(now), ask = useRef(api);
    clock.current = now;
    ask.current = api;
    const read = useCallback(async (): Promise<AccessReading> => {
        const mine = (turn.current += 1);
        const got = await ask.current.read().catch((error: unknown): AccessReading => ({ state: 'offline', why: error instanceof Error ? error.message : String(error) }));
        // An older read that answers late never replaces a newer one.
        if (mine !== turn.current) return got;
        setReading(got);
        if (isShown(got)) setKept({ shown: got, at: clock.current() });
        else if (got.state !== 'offline') setKept(null);
        return got;
    }, []);
    useEffect(() => {
        // Another account's list is never left on screen while the new one's is read.
        if (who.current !== null && who.current !== signedInAs) { setReading((r) => (r?.state === 'removed' ? r : null)); setKept(null); setMaking(false); setAsking(null); }
        who.current = signedInAs;
        void read();
        return () => { turn.current += 1; };
    }, [read, signedInAs]);

    // It was removed, or added again after a sign-in in the browser: the host says so, and the list is read again.
    const was = useRef(onTynn), me = useRef(signedInAs);
    me.current = signedInAs;
    /** Whose it is now: the sign-in may have been another person's. */
    const added = () => `${ADDED}${me.current ? `, as ${me.current}` : ''}`;
    useEffect(() => {
        const before = was.current;
        was.current = onTynn;
        if (before === onTynn) return;
        void read().then((now) => { if (/^(now|browser)/.test(before) && (now.state === 'read' || now.state === 'links-only')) toast({ title: added(), variant: 'success' }); });
    }, [read, onTynn]);

    // The notice and what was pressed on it are gone: the focus stays on the page.
    const page = useRef<HTMLDivElement | null>(null), notice = useRef(false), state = reading?.state;
    useEffect(() => {
        if (notice.current && (state === 'read' || state === 'links-only') && document.activeElement === document.body) page.current?.focus({ preventScroll: true });
        if (state !== undefined) notice.current = state === 'removed';
    }, [state]);

    const offline = reading?.state === 'offline';
    const shown = reading !== null && isShown(reading) ? reading : offline ? kept?.shown ?? null : null;
    const machine = shown?.state === 'read' ? shown.machine : null;
    // Not while one is being made: a refusal there stays, though the link it could not hand over is in the list.
    useLinksSaid(!making && reading !== null && isShown(reading) ? linksShown(reading) : null);
    const name = machine?.name ?? 'this machine';
    // It is unlocked, and people are let in, on Tynn's page: whoever comes back from there sees the list as it is now (Tynn #1355).
    const held = machine?.held === 'locked', waiting = machine ? waitingWords(machine.people) : null, looksAgain = held || waiting !== null;
    useEffect(() => {
        if (!looksAgain) return;
        const onFocus = (): void => { void read(); };
        window.addEventListener('focus', onFocus);
        return () => { window.removeEventListener('focus', onFocus); };
    }, [looksAgain, read]);
    const nameOf = (id: string): string | null => workspaces.find((w) => w.id === id)?.name ?? null;
    /** Do it, say what became of it, and show the list as Tynn has it now, whether it was done or not. */
    const settle = async (asked: Promise<AccessAnswer>, done: string): Promise<AccessAnswer> => {
        const answer = await asked;
        if (answer.ok) toast({ title: done, variant: 'success' });
        await read();
        return answer;
    };
    const closeWhenDone = (answer: AccessAnswer): AccessAnswer => { if (answer.ok) setAsking(null); return answer; };
    const again = <HostButton action="access.read" size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="refresh-cw" data-action="access-try-again" run={async () => { await read(); }}>Try again</HostButton>;

    return (
        <div ref={page} tabIndex={-1} data-who-has-access={reading?.state ?? 'reading'} className="flex flex-col outline-none">
            <section className="flex flex-col gap-3 px-6 pt-0.5">
                <p className="text-xs text-[var(--fg-3)]">{machine ? <>To <strong className="font-semibold text-[var(--fg-2)]">{machine.name}</strong>, the machine this Genie runs on.</> : 'To the machine this Genie runs on.'}</p>
                {reading === null ? <div data-skeleton="" className="flex flex-col gap-2 pb-4">{[70, 62, 54].map((w) => <Skeleton key={w} shape="text" width={`${w}%`} />)}</div> : null}
                {reading?.state === 'signed-out' ? <Notice title="You are signed out of Tynn" text="Tynn knows who has access to this machine. Sign in to see it." action={<Button size="sm" data-action="access-sign-in" onClick={onSignIn}>Sign in to Tynn</Button>} /> : null}
                {reading?.state === 'not-registered' ? <Notice title="This machine is not on Tynn yet" text={sentence(reading.why)} action={again} /> : null}
                {reading?.state === 'not-shown' ? <Notice title="Tynn does not show this machine to this Genie" text={<>It may have been removed there. See <OnTynn url={reading.tynnUrl}>{hostOf(reading.tynnUrl)}</OnTynn>.</>} action={again} /> : null}
                {reading?.state === 'removed' ? <Removed reading={reading} byHand={byHand} onAdd={async () => { const answer = await api.addAgain(); const now = await read(); if (answer.ok && isShown(now)) toast({ title: added(), variant: 'success' }); return answer; }} onOpen={() => api.openSignIn()} onCancel={async () => { const answer = await api.cancelAddAgain(); await read(); return answer; }} /> : null}
                {/* Tynn was reached: it no longer answers this Genie. */}
                {reading?.state === 'offline' && reading.tooOld ? (tooOld.tooOld ? <div className="pb-1"><TynnTooOldNotice tooOld={tooOld.tooOld} updates={tooOld.updates} compact /></div> : <Notice title="Genie needs an update" text={sentence(reading.why)} action={again} />) : null}
                {reading?.state === 'offline' && !reading.tooOld ? <Notice title="Tynn could not be reached" text={`${sentence(reading.why)}${kept ? ` This is what it said at ${new Date(kept.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ''}`} action={again} /> : null}
                {shown?.state === 'links-only' ? <Notice title={`${hostOf(shown.tynnUrl)} cannot show everybody with access here yet`} text={<>These are its share links. See everybody on <OnTynn url={shown.tynnUrl}>{hostOf(shown.tynnUrl)}</OnTynn>.</>} /> : null}
                {machine?.held && shown ? (
                    <Card padding="none" data-access-held={machine.held} style={{ borderColor: 'var(--warning)' }} className="mb-1 flex flex-wrap items-center gap-3 px-3.5 py-3">
                        <Icon name="lock" size="sm" className="text-[var(--warning)]" />
                        <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold">{machine.name} is {machine.held}</p>
                            <p className="text-xs text-[var(--fg-3)]">Nobody can connect to it{machine.held === 'locked' ? '' : ' through Tynn'}. You can still take access away here.{machine.held === 'locked' ? ' The rest waits until it is unlocked.' : ''}</p>
                            {held ? <LockAskLine tynn={hostOf(shown.tynnUrl)} /> : null}
                        </div>
                        <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="external-link" href={shown.tynnUrl} target="_blank" rel="noreferrer" data-action="access-unlock">{machine.held === 'locked' ? 'Unlock on' : 'See'} {hostOf(shown.tynnUrl)}</Button>
                    </Card>
                ) : null}
            </section>
            {machine ? (
                <section data-access-people="" className={SECTION}>
                    <h3 className="pb-2 text-sm font-semibold">People</h3>
                    {waiting !== null && shown ? (
                        <div data-access-waiting="" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-2.5 text-xs text-[var(--fg-2)]">
                            <span className="flex min-w-0 flex-[1_1_14rem] items-start gap-1.5"><Icon name="circle-alert" size="xs" className="mt-px shrink-0 text-[var(--warning)]" />
                                <span data-access-waiting-words="">{waiting.words}</span></span>
                            <Button size="xs" variant="ghost" className="border border-[var(--border-2)]" icon="external-link" href={shown.tynnUrl} target="_blank" rel="noreferrer" data-action="let-in-on-tynn">{waiting.canLetIn ? 'Let in on' : 'See on'} {hostOf(shown.tynnUrl)}</Button>
                        </div>
                    ) : null}
                    {machine.people.length === 0 ? <p className={`${ROW} text-xs text-[var(--fg-3)]`}>Nobody but you.</p> : null}
                    <ul className="flex flex-col">
                        {machine.people.map((p) => (
                            <AccessRow key={p.id} kind="person" id={p.id} mark={<Avatar size="sm" fallback={initials(nameOfPerson(p))} />} title={nameOfPerson(p)} text={personWords(p, momentDay(p.since, { now: new Date(now()) }))} reaches={p} nameOf={nameOf} off={offline} notLetIn={p.notLetIn} warning={p.several && shown ? severalWords(hostOf(shown.tynnUrl)) : null}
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
                            <AccessRow key={l.id} kind="link" id={l.id} mark={<span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-2)] text-[var(--fg-3)]"><Icon name="link" size="xs" /></span>} title={linkTitle(l)} text={linkEnds(momentDay(l.endsAt, { now: new Date(now()) }))} reaches={l} nameOf={nameOf} off={offline}
                                take="End link" action="access.end-link" loses={l.state === 'unopened' ? 'The link will open nothing.' : `Whoever uses it is cut off at once, and the link no longer opens ${name}.`}
                                run={() => settle(api.endLink(l.id), `The link no longer opens ${name}`)} />
                        ))}
                    </ul>
                </section>
            ) : null}
            {machine && shown && machine.cloud !== null ? (
                <section data-access-machine="" className={SECTION}>
                    {machine.cloud ? null : (
                        <MachineRow title="Lock this machine" text={`Cuts off everybody connected from somewhere else, devices paired with a PIN too, and nobody can connect. You unlock it on ${hostOf(shown.tynnUrl)}.`}>
                            <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" {...(machine.held === 'locked' ? {} : { icon: 'lock' })} data-action="lock-machine" disabled={offline || machine.held !== null} onClick={() => setAsking('lock')}>{machine.held === 'locked' ? 'Locked' : 'Lock'}</Button>
                        </MachineRow>
                    )}
                    <MachineRow title="Remove this machine from Tynn" text={machine.cloud ? 'Tynn runs this machine, so removing it also removes what is on it. That is done there.' : 'Ends all access to it through Tynn. Genie, your workspaces and files stay on this computer.'}>
                        {machine.cloud ? <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="external-link" href={shown.tynnUrl} target="_blank" rel="noreferrer" data-action="remove-on-tynn">Remove on {hostOf(shown.tynnUrl)}</Button>
                            : <Button size="sm" variant="ghost" color="red" icon="trash-2" data-action="remove-machine" disabled={offline || machine.held !== null} onClick={() => setAsking('remove')}>Remove</Button>}
                    </MachineRow>
                </section>
            ) : null}
            {shown ? <p data-access-others="" className="px-6 py-4 text-xs text-[var(--fg-3)]">Your other machines are managed on <OnTynn url={listOf(shown.tynnUrl)}>{hostOf(shown.tynnUrl)}</OnTynn>.</p> : null}
            {asking === 'lock' && machine && shown ? (
                <LockDialog name={machine.name} tynn={hostOf(shown.tynnUrl)} paired={pairedDevices !== undefined} onClose={() => setAsking(null)} run={() => settle(api.lock(), `${machine.name} is locked`).then(closeWhenDone)} />
            ) : null}
            {asking === 'remove' && machine ? (
                <RemoveDialog name={machine.name} people={machine.people.length} links={machine.links.length} pairedDevices={pairedDevices} onClose={() => setAsking(null)} run={() => settle(api.remove(), `${machine.name} is not on Tynn any more`).then(closeWhenDone)} />
            ) : null}
            {making ? <NewShareLinkModal workspaces={workspaces} machineName={machine?.name} onClose={() => setMaking(false)} onMake={async (input) => { const made = await api.newLink(input); await read(); return made; }} /> : null}
        </div>
    );
}

function MachineRow({ title, text, children }: { title: string; text: string; children: ReactNode }) {
    return (
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-1)] py-2.5 first:pt-0 last:border-b-0 last:pb-0">
            <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold">{title}</h3>
                <p className="text-xs text-[var(--fg-3)]">{text}</p>
            </div>
            {children}
        </div>
    );
}

/** What is done to this machine is asked first, with what it does; it stays until Tynn has done it, or says why not. */
function MachineDialog({ icon, title, mark, onClose, confirm, children }: { icon: string; title: string; mark: Readonly<Record<string, string>>; onClose: () => void; confirm: ReactNode; children: ReactNode }) {
    return (
        <Modal open onClose={onClose} size="md">
            <Modal.Header><span className="flex items-center gap-2"><Icon name={icon} size="sm" />{title}</span></Modal.Header>
            <Modal.Body><div {...mark} className="flex flex-col gap-2.5 text-sm">{children}</div></Modal.Body>
            <Modal.Footer>
                <Button size="sm" type="button" variant="ghost" className="border border-[var(--border-2)]" data-action="dialog-cancel" onClick={onClose}>Cancel</Button>
                {confirm}
            </Modal.Footer>
        </Modal>
    );
}

/** Those come in over the person's own network, which Tynn has no part in: said only to somebody who has one. */
function ByPin({ open }: { open: (() => void) | undefined }) {
    return open ? <p data-access-by-pin="" className="text-xs text-[var(--fg-3)]">Devices paired with a PIN are not affected. <Button variant="ghost" size="xs" className="inline h-auto p-0 align-baseline text-xs text-[var(--primary)] dark:text-[var(--primary)] hover:underline" data-action="see-remote-access" onClick={open}>See Remote access</Button></p> : null;
}

function LockDialog({ name, tynn, paired, onClose, run }: { name: string; tynn: string; paired: boolean; onClose: () => void; run: () => Promise<AccessAnswer> }) {
    return (
        <MachineDialog icon="lock" title={`Lock ${name}?`} mark={{ 'data-lock-machine': '' }} onClose={onClose} confirm={<HostButton action="access.lockMachine" size="sm" color="red" data-action="lock-confirm" run={run}>Lock it</HostButton>}>
            <p>Everybody connected from somewhere else is cut off now, you included. Nobody can connect until you unlock it.</p>
            {paired ? <p data-lock-paired="">Devices paired with a PIN are cut off too. After the unlock they connect again, without pairing again.</p> : null}
            <p className="text-xs text-[var(--fg-3)]">You unlock it on {tynn}, not here. Genie on this computer goes on working.</p>
        </MachineDialog>
    );
}

function RemoveDialog({ name, people, links, pairedDevices, onClose, run }: { name: string; people: number; links: number; pairedDevices: (() => void) | undefined; onClose: () => void; run: () => Promise<AccessAnswer> }) {
    const [typed, setTyped] = useState('');
    const ends = [many(people, 'person', 'people'), many(links, 'share link', 'share links')].filter((x) => x !== null).join(' and ');
    return (
        <MachineDialog icon="trash-2" title={`Remove ${name} from Tynn?`} mark={{ 'data-remove-machine': '' }} onClose={onClose} confirm={<HostButton action="access.remove" size="sm" color="red" data-action="remove-confirm" disabled={typed.trim() !== name} run={run}>Remove it</HostButton>}>
            <div><p className="font-semibold">Ends</p><p className="text-xs text-[var(--fg-3)]">{ends === '' ? '' : `Access of ${ends}. `}You can no longer reach this computer through Tynn.</p></div>
            <div><p className="font-semibold">Stays</p><p className="text-xs text-[var(--fg-3)]">Genie on this computer, with its workspaces, agents and files. Your projects in Tynn.</p></div>
            <ByPin open={pairedDevices} />
            <Input size="sm" label={`Type ${name} to remove it`} value={typed} onValueChange={setTyped} autoComplete="off" autoFocus data-remove-name="" />
        </MachineDialog>
    );
}

/** Taken off Tynn (Tynn #1293). One press adds it again, and signs in first where that is needed (Tynn #1790). */
function Removed({ reading, byHand, onAdd, onOpen, onCancel }: { reading: Extract<AccessReading, { state: 'removed' }>; byHand: WhoHasAccessProps['byHand']; onAdd: () => Promise<AccessAnswer>; onOpen: () => Promise<AccessAnswer>; onCancel: () => Promise<AccessAnswer> }) {
    const waits = reading.adding?.step === 'browser' ? reading.adding.url : null;
    // What was pressed while it waited is gone with the wait: the focus goes back to the button it began at.
    const add = useRef<HTMLButtonElement | null>(null), waited = useRef(false), step = reading.adding?.step;
    useEffect(() => {
        if (step !== undefined) { waited.current = true; return; }
        if (waited.current && document.activeElement === document.body) add.current?.focus({ preventScroll: true });
        waited.current = false;
    }, [step]);
    return (
        <Card padding="none" data-access-notice="" data-access-adding={reading.adding?.step ?? ''} className="mb-1 flex flex-col gap-3 px-3.5 py-3">
            <div>
                <p className="text-[13px] font-semibold">This computer was removed from Tynn</p>
                <p className="text-xs text-[var(--fg-3)]">Nobody can reach it through Tynn, nor can you from your other machines. Genie, your workspaces and files are all here.</p>
                <p className="text-xs text-[var(--fg-3)]">You sign in to Tynn in your browser if that is needed, and this computer is added. Nobody else has access until you give it.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <HostButton ref={add} action="access.add-again" size="sm" color="blue" data-action="access-add-again" underWay={reading.adding !== undefined} busyWords={waits !== null ? 'Waiting for your sign-in' : 'Adding it again'} run={onAdd}>Add it again</HostButton>
                {waits !== null ? <HostButton action="access.open-sign-in" size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="external-link" data-action="access-open-sign-in" run={onOpen}>Open Tynn again</HostButton> : null}
                {waits !== null ? <HostButton action="access.cancel-add-again" size="sm" variant="ghost" className="border border-[var(--border-2)]" data-action="access-cancel-add-again" run={onCancel}>Cancel</HostButton> : null}
            </div>
            {/* In the page before it has words, or they are not read out. */}
            <div role="status" className={waits !== null ? 'text-xs text-[var(--fg-2)]' : 'sr-only'}>{waits !== null ? 'Finish in the browser. This computer is added when you have signed in.' : null}</div>
            {waits !== null && reading.said !== undefined ? <p role="alert" data-access-sign-in-said="" className="text-xs text-[var(--danger)]">{sentence(reading.said)}</p> : null}
            {reading.why !== undefined ? <p role="alert" data-access-not-added="" className="text-xs text-[var(--danger)]">You are signed in, but this computer was not added. {sentence(reading.why)}</p> : null}
            {waits !== null && byHand ? <div data-access-by-hand="" className="flex flex-col gap-2"><TynnSignInByHand url={waits} onAction={byHand.onAction} /></div> : null}
        </Card>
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
function AccessRow({ kind, id, mark, title, text, reaches, nameOf, off, notLetIn = false, warning = null, take, action, loses, run }: {
    kind: 'person' | 'link'; id: string; mark: ReactNode; title: string; text: string; reaches: Reach & Pick<PersonWithAccess, 'onlyLooks'>; nameOf: (id: string) => string | null; off: boolean; notLetIn?: boolean; warning?: string | null;
    take: string; action: 'access.take-away' | 'access.end-link'; loses: string; run: () => Promise<AccessAnswer>;
}) {
    const [asking, setAsking] = useState(false);
    const looks = reaches.onlyLooks;
    return (
        <li data-access-row={kind} data-access-id={id} className={ROW}>
            {mark}
            <div className="min-w-40 flex-1">
                <p className="text-[13px] font-medium break-words">{title}{notLetIn ? <span data-access-not-let-in="" className="ml-2 whitespace-nowrap rounded-sm bg-[var(--warning)]/15 px-1.5 py-px text-[11px] text-[var(--warning-text)]">Not let in</span> : null}</p>
                <p className="text-xs break-words text-[var(--fg-3)]">{text}</p>
                {warning !== null ? <p data-access-several="" className="pt-0.5 text-xs text-[var(--warning-text)]">{warning}</p> : null}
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
