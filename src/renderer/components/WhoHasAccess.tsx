import { Avatar, Button, Card, Icon, Input, Modal, Skeleton, Toast, useToast } from '@particle-academy/react-fancy';
import { TYNN_ROLE_PRIMARY, TYNN_ROLE_RESTRICTED } from '../../core/tynn-role.js';
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { authenticatorUrl, linkEnds, linkTitle, nameOfPerson, personWords, reachWords, type AccessAnswer, type AccessReading, type LinkWithAccess, type PersonWithAccess, type Reach, type WhoHasAccessApi } from '../../core/who-has-access.js';
import { momentDay } from '../day.js';
import { HostButton } from './HostButton.js';
import { LockAskLine } from './LockAskLine.js';
import { NewShareLinkModal, useLinksSaid } from './ShareWorkspaceModal.js';
import { TynnTooOldContext, TynnTooOldNotice } from './TynnTooOldNotice.js';

/**
 * SETTINGS > NETWORK > WHO HAS ACCESS (Tynn #1292; the owner picked this page from the mockups, 2026-12-25). Everybody who may
 * reach the machine this Genie runs on, people and share links together: what each reaches, whether they only look, and taking
 * it away with one confirmation. Only this machine; the person's others are on Tynn. No email invites.
 *
 * It reads when it opens, when the sign-in changes and after each change, never on a timer. When Tynn cannot be reached, what
 * was read before stays, with when that was, and nothing on it can be pressed.
 *
 * Under them this machine itself (Tynn #1293): whom it lets in, locking it, and taking it off Tynn. What undoes a lock or lets more
 * people in is a link to Tynn, never a button of Genie's. A machine Tynn runs has neither Lock nor Remove here.
 */
export interface WhoHasAccessProps {
    readonly api: WhoHasAccessApi;
    readonly workspaces: readonly { readonly id: string; readonly name: string }[];
    /** Who is signed in to Tynn here: another one is another list. */
    readonly signedInAs: string | null;
    readonly onSignIn: () => void;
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
const SECTION = 'flex flex-col border-b border-[var(--border-1)] px-6 py-4';
const ROW = 'flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border-1)] py-2.5';

export function WhoHasAccess(props: WhoHasAccessProps) {
    return <Toast.Provider position="bottom-end" maxToasts={2}><Page {...props} /></Toast.Provider>;
}

function OnTynn({ url, children }: { url: string; children: ReactNode }) {
    return <Button variant="ghost" size="xs" href={url} target="_blank" rel="noreferrer" data-access-tynn="" className="inline h-auto p-0 align-baseline text-xs text-[var(--primary)] dark:text-[var(--primary)] hover:underline">{children}</Button>;
}

function Page({ api, workspaces, signedInAs, onSignIn, pairedDevices, now = Date.now }: WhoHasAccessProps) {
    const { toast } = useToast();
    const [reading, setReading] = useState<AccessReading | null>(null);
    const [kept, setKept] = useState<{ readonly shown: Shown; readonly at: number } | null>(null);
    const [making, setMaking] = useState(false);
    const [asking, setAsking] = useState<'let-in' | 'lock' | 'remove' | null>(null);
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
        if (who.current !== null && who.current !== signedInAs) { setReading(null); setKept(null); setMaking(false); setAsking(null); }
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
    // It is unlocked on Tynn's page: whoever comes back from there sees the list as it is now (Tynn #1355).
    const held = machine?.held === 'locked';
    useEffect(() => {
        if (!held) return;
        const onFocus = (): void => { void read(); };
        window.addEventListener('focus', onFocus);
        return () => { window.removeEventListener('focus', onFocus); };
    }, [held, read]);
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
        <div data-who-has-access={reading?.state ?? 'reading'} className="flex flex-col">
            <section className="flex flex-col gap-3 px-6 pt-0.5">
                <p className="text-xs text-[var(--fg-3)]">{machine ? <>To <strong className="font-semibold text-[var(--fg-2)]">{machine.name}</strong>, the machine this Genie runs on.</> : 'To the machine this Genie runs on.'}</p>
                {reading === null ? <div data-skeleton="" className="flex flex-col gap-2 pb-4">{[70, 62, 54].map((w) => <Skeleton key={w} shape="text" width={`${w}%`} />)}</div> : null}
                {reading?.state === 'signed-out' ? <Notice title="You are signed out of Tynn" text="Tynn knows who has access to this machine. Sign in to see it." action={<Button size="sm" data-action="access-sign-in" onClick={onSignIn}>Sign in to Tynn</Button>} /> : null}
                {reading?.state === 'not-registered' ? <Notice title="This machine is not on Tynn yet" text={sentence(reading.why)} action={again} /> : null}
                {reading?.state === 'not-shown' ? <Notice title="Tynn does not show this machine to this Genie" text={<>It may have been removed there. See <OnTynn url={reading.tynnUrl}>{hostOf(reading.tynnUrl)}</OnTynn>.</>} action={again} /> : null}
                {reading?.state === 'removed' ? <Notice title="This computer is not on Tynn" text="Nobody can reach it through Tynn, nor can you from your other machines. Genie, your workspaces and files are all here. Added again, it starts with nobody else having access."
                    action={<HostButton action="access.add-again" size="sm" color="blue" data-action="access-add-again" run={() => settle(api.addAgain(), 'This computer is on Tynn again')}>Add it again</HostButton>} /> : null}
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
                    {/* Tynn still lists them, and does not say who of them came by a share link. */}
                    {machine.role === TYNN_ROLE_RESTRICTED && machine.people.length > 0 && shown ? (
                        <p data-access-not-let-in="" className="flex items-start gap-1.5 pb-2.5 text-xs text-[var(--fg-2)]"><Icon name="circle-alert" size="xs" className="mt-px shrink-0 text-[var(--warning)]" />
                            <span>Nobody in this list is let in now, unless they also have a share link.{machine.cloud === false ? ` Their access counts again if you let more people in on ${hostOf(shown.tynnUrl)}.` : ''}</span></p>
                    ) : null}
                    {machine.people.length === 0 ? <p className={`${ROW} text-xs text-[var(--fg-3)]`}>Nobody but you.</p> : null}
                    <ul className="flex flex-col">
                        {machine.people.map((p) => (
                            <AccessRow key={p.id} kind="person" id={p.id} mark={<Avatar size="sm" fallback={initials(nameOfPerson(p))} />} title={nameOfPerson(p)} text={personWords(p, momentDay(p.since, { now: new Date(now()) }))} reaches={p} nameOf={nameOf} off={offline}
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
            {machine && shown && (machine.role === TYNN_ROLE_PRIMARY || machine.role === TYNN_ROLE_RESTRICTED) ? (
                <section data-access-let-in="" className={`${SECTION} flex-row flex-wrap items-center gap-3`}>
                    <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-semibold">Who it lets in</h3>
                        <p className="text-xs text-[var(--fg-3)]">{machine.role === TYNN_ROLE_RESTRICTED ? 'You, from your own machines only, and people with a share link.' : 'You, from anywhere, and everybody listed here.'}</p>
                    </div>
                    {machine.role === TYNN_ROLE_PRIMARY && machine.cloud === false ? <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" data-action="let-in-change" disabled={offline || machine.held !== null} onClick={() => setAsking('let-in')}>Change</Button> : null}
                    {/* Only a machine of one's own can be opened up again, and only there. */}
                    {machine.role === TYNN_ROLE_RESTRICTED && machine.cloud === false ? <Button size="sm" variant="ghost" className="border border-[var(--border-2)]" icon="external-link" href={shown.tynnUrl} target="_blank" rel="noreferrer" data-action="let-in-on-tynn">Change on {hostOf(shown.tynnUrl)}</Button> : null}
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
            {asking === 'let-in' && machine && shown ? (
                <LetInDialog name={machine.name} tynn={hostOf(shown.tynnUrl)} setUp={authenticatorUrl(shown.tynnUrl)} authenticator={machine.authenticator} pairedDevices={pairedDevices} onClose={() => setAsking(null)}
                    onLook={async () => { const got = await read(); return got.state === 'read' ? got.machine.authenticator !== false : null; }}
                    run={(code) => settle(api.letFewerIn(code), `${machine.name} lets fewer people in now`).then(closeWhenDone)} />
            ) : null}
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

/** Only fewer (Tynn #1293): letting more in again is done on Tynn. A refused code stays in the field, with why under it. */
function LetInDialog({ name, tynn, setUp, authenticator, pairedDevices, onClose, onLook, run }: {
    name: string; tynn: string; setUp: string; authenticator: boolean | null; pairedDevices: (() => void) | undefined; onClose: () => void;
    /** Asks Tynn again: `false` when it says there is still none, `null` when it could not be asked. */
    onLook: () => Promise<boolean | null>; run: (code: string) => Promise<AccessAnswer>;
}) {
    const [code, setCode] = useState('');
    const [wrong, setWrong] = useState<string | null>(null);
    const [without, setWithout] = useState(authenticator === false);
    const digits = code.replace(/\s+/g, '');
    const send = async (): Promise<AccessAnswer | null> => {
        setWrong(null);
        const answer = await run(digits);
        if (answer.ok || answer.at === undefined) return answer;
        // Said where it is about, not at the button.
        if (answer.at === 'code') setWrong(answer.reason); else setWithout(true);
        return null;
    };
    const look = async (): Promise<AccessAnswer> => {
        const has = await onLook();
        if (has) setWithout(false);
        return has ? { ok: true } : { ok: false, reason: has === null ? 'Tynn could not be asked. Try again.' : 'Your Tynn account has none yet. Finish it there first.' };
    };
    return (
        <MachineDialog icon="users" title={`Let fewer people into ${name}?`} mark={{ 'data-let-in': without ? 'no-authenticator' : 'code' }} onClose={onClose} confirm={without
            ? <Button size="sm" color="blue" icon="external-link" href={setUp} target="_blank" rel="noreferrer" data-action="authenticator-set-up">Set it up on {tynn}</Button>
            : <HostButton action="access.let-in" size="sm" color="blue" data-action="let-in-confirm" disabled={!/^\d{6}$/.test(digits)} run={send}>Let fewer in</HostButton>}>
            <div><p className="font-semibold">Still let in</p><p className="text-xs text-[var(--fg-3)]">You, from your own machines, and people with a share link.</p></div>
            <div><p className="font-semibold">No longer let in</p><p className="text-xs text-[var(--fg-3)]">People who have access without a share link, and you from a phone or a browser. Whoever of them is connected now is cut off.</p></div>
            <p>You can let more people in again only on {tynn}, not here.</p>
            <ByPin open={pairedDevices} />
            {without ? (
                <div data-access-no-authenticator="" className="flex flex-col items-start gap-2">
                    <p className="font-semibold">This needs a code from an authenticator app, and your Tynn account has none set up.</p>
                    <HostButton action="access.read" of="authenticator" size="xs" variant="ghost" className="border border-[var(--border-2)]" icon="refresh-cw" data-action="authenticator-look" run={look}>I have set it up</HostButton>
                </div>
            ) : (
                <Input size="sm" className="w-36" label="Code from your authenticator app" placeholder="6 digits" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onValueChange={setCode} {...(wrong === null ? {} : { error: wrong })} data-let-in-code="" />
            )}
        </MachineDialog>
    );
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
