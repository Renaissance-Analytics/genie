import { Avatar, Badge, Button, Card, Checkbox, Icon, Input, Modal, RadioGroup, Skeleton, Switch, Toast, useToast } from '@particle-academy/react-fancy';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MIRROR, ROLE_WORD, usedWords, type ContactsAnswer, type ContactsBridge, type ContactsTrouble, type ContactsView, type InvitedAs, type Offer, type OpenInvitation, type OwnAgentHere } from '../../core/contacts-page.js';
import { ENDED_BY_GAP, overWith, type Contact, type ContactKnock } from '../../core/contacts.js';
import { CopyAnnounce, copyWords, useCopyText } from './CopyText.js';
import { HostButton, hostSays, useAskedAnew } from './HostButton.js';
import { HostChoice } from './HostChoice.js';
import { TynnTooOldContext, TynnTooOldNotice } from './TynnTooOldNotice.js';
import { momentDay } from '../day.js';
import { useShownComputer } from '../shown-computer.js';

/**
 * CONTACTS, A TAB OF THE DASHBOARD (Tynn #1555; the owner picked these pages from the pictures, 2026-12-30): the people this
 * workstation is in contact with and their agents, inviting somebody, answering an invitation, and one relationship. Only the
 * machine this Genie runs on; the person's others are on Tynn. No email invites.
 *
 * What an invitation gives is said before it is accepted, every right of it. It is read when the tab is opened and when this
 * machine says that something changed, never on a timer.
 * No room is kept for what comes later: an agent's name has the width until its button is there.
 */
export interface ContactsProps {
    readonly api: ContactsBridge;
    /** The agent the person has open: picked at first where they choose which of theirs a contact may write to. */
    readonly agentOpen: string | null;
    readonly onSignIn: () => void;
}
type Workspaces = readonly { readonly id: string; readonly name: string }[];

const TONE = 'text-xs text-[var(--fg-3)]';
const OUTLINE = 'border border-[var(--border-2)]';
const RULE = 'border-b border-[var(--border-1)]';
/** Never cut short: it goes on on the next line. */
const WHOLE = '[overflow-wrap:anywhere]';
/** A box or a dot stands in the middle of the first line of its words, which is 20 px high; long words go on below. */
const LINED = '[&_input]:mt-[3px] [&_input]:shrink-0 [&_label]:[overflow-wrap:anywhere]';
const initials = (name: string): string => { const w = name.replace(/@.*/, '').split(/[ ._-]+/).filter(Boolean); return `${w[0]?.[0] ?? '?'}${w.length > 1 ? w.at(-1)![0] : ''}`.toUpperCase(); };
const sentence = (words: string): string => `${words.trim().replace(/[.]+$/, '')}.`;
const nameOf = (c: Contact): string => c.person || c.email || 'Somebody Tynn does not name';
const firstName = (name: string): string => name.split(' ')[0] || name;
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** An invitation is named by a number of this window's, never by its secret. */
let count = 0;
const next = (): string => String(count += 1);
/** Whether what asked is on screen still: an answer that comes late closes nothing that was opened since. */
function useStillHere(): { readonly current: boolean } {
    const here = useRef(true);
    useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
    return here;
}

/** What the tab, its two buttons and its dialogs share; null in a window without contacts of its own. */
export function useContacts(props: ContactsProps | undefined, shown: boolean, here: { /** Which workspaces and agents there are: with another one, more can be chosen. */ readonly mark: string; readonly addWorkspace: (() => void) | undefined }) {
    const api = props?.api;
    const [view, setView] = useState<ContactsView | null>(null);
    const [dialog, setDialog] = useState<'invite' | 'answer' | null>(null);
    const [opened, setOpened] = useState<string | null>(null);
    const [said, setSaid] = useState<{ readonly text: string; readonly bad: boolean } | null>(null);
    const turn = useRef(0), ask = useRef(api);
    /** How far down the list the person was: they are there again when they come back from a contact. */
    const place = useRef(0);
    ask.current = api;
    const read = useCallback(async (fresh: boolean): Promise<void> => {
        const mine = (turn.current += 1), from = ask.current;
        if (!from) return;
        const got = await from.read(fresh).catch((error: unknown) => ({ kind: 'offline', why: words(error) }) as const);
        // An older read that answers late never replaces a newer one.
        if (mine !== turn.current) return;
        setView((was) => ('kind' in got ? { machine: 'this machine', contacts: null, unsaved: [], invitations: [], agents: null, ...was, trouble: got } : got));
    }, []);
    const there = api !== undefined;
    // The window shows another machine now: what was read of the one before is not its.
    const of = useRef(api);
    useLayoutEffect(() => {
        if (of.current === api) return;
        of.current = api;
        turn.current += 1;
        place.current = 0;
        setView(null); setOpened(null); setDialog(null);
    }, [api]);
    useEffect(() => {
        if (!there) return;
        void read(shown);
        return () => { turn.current += 1; };
    }, [api, there, shown, read]);
    useEffect(() => (there ? ask.current?.subscribe(() => { void read(false); }) : undefined), [api, there, read]);
    const mark = useRef(here.mark);
    useEffect(() => { if (mark.current === here.mark) return; mark.current = here.mark; if (there) void read(false); }, [here.mark, there, read]);
    const contact = view?.contacts?.find((c) => c.id === opened) ?? null;
    // It ended, here or on the other side: whoever looked at it is back at the list.
    useEffect(() => { if (opened !== null && view?.contacts && !contact) setOpened(null); }, [opened, view, contact]);
    if (!props) return null;
    return { ...props, addWorkspace: here.addWorkspace, view, read, dialog, setDialog, contact: shown ? contact : null, open: setOpened, left: (id: string) => setOpened((now) => (now === id ? null : now)), place, said, say: (text: string, bad = false) => setSaid({ text, bad }), heard: () => setSaid(null) };
}
export type ContactsState = NonNullable<ReturnType<typeof useContacts>>;

/** The two ways to a new contact, in the Dashboard's header. Off while Tynn could not do either: the page says why. */
export function ContactsControls({ state }: { state: ContactsState }) {
    const off = state.view === null || (state.view.trouble !== null && state.view.trouble.kind !== 'offline');
    return (
        <span className="ml-auto flex shrink-0 items-center gap-2">
            <Button type="button" size="xs" icon="mail-open" data-action="contacts-answer" disabled={off} onClick={() => state.setDialog('answer')}>I have an invitation</Button>
            <Button type="button" size="xs" icon="user-plus" data-action="contacts-invite" disabled={off} onClick={() => state.setDialog('invite')}>Invite</Button>
        </span>
    );
}

/** What is over the page: the dialog that is open, and what became of the last thing that was done. */
export function ContactsOver({ state, workspaces }: { state: ContactsState; workspaces: Workspaces }) {
    return (
        <Toast.Provider position="bottom-end" maxToasts={2}>
            <Says said={state.said} heard={state.heard} />
            {state.view && state.dialog === 'invite' ? <InviteDialog state={state} view={state.view} workspaces={workspaces} /> : null}
            {state.view && state.dialog === 'answer' ? <AnswerDialog state={state} view={state.view} workspaces={workspaces} /> : null}
        </Toast.Provider>
    );
}
/** Said once: the page it is on comes and goes with the tab. */
function Says({ said, heard }: Pick<ContactsState, 'said' | 'heard'>) {
    const { toast } = useToast(), now = useRef({ toast, heard });
    now.current = { toast, heard };
    useEffect(() => { if (!said) return; now.current.toast({ title: said.text, variant: said.bad ? 'error' : 'success' }); now.current.heard(); }, [said]);
    return null;
}

/* ---------------------------------------------------------------- the list */

export function ContactsTab({ state }: { state: ContactsState }) {
    const { view, place } = state;
    const list = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => { if (list.current) list.current.scrollTop = place.current; }, [place]);
    // It scrolls by itself: inviting somebody and the tabs stay in view, however many there are.
    return (
        <div ref={list} onScroll={(e) => { place.current = e.currentTarget.scrollTop; }} data-contacts={view === null ? 'reading' : view.trouble?.kind ?? 'read'} className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
            {view === null ? <div data-skeleton="" className="flex flex-col gap-3 px-5 py-4">{[60, 45, 52].map((w) => <Skeleton key={w} shape="text" width={`${w}%`} />)}</div> : null}
            {view?.trouble ? <Trouble state={state} trouble={view.trouble} known={view.contacts !== null} /> : null}
            {view?.contacts?.length === 0 && view.invitations.length === 0 ? (
                <div className="px-5 py-5"><p className="text-[13px] font-semibold">No contacts yet</p><p className={TONE}>Invite somebody, or open the invitation you were sent. Your own workstations need none.</p></div>
            ) : null}
            {view?.contacts && view.contacts.length > 0 ? <ul>{view.contacts.map((c) => <ContactRow key={c.id} contact={c} unsaved={view.unsaved.includes(c.id)} onOpen={() => state.open(c.id)} />)}</ul> : null}
            {view && view.invitations.length > 0 ? <Waiting state={state} invitations={view.invitations} /> : null}
        </div>
    );
}

function Person({ name, email, workstation }: { name: string; email: string; workstation: string }) {
    return (
        <div className="min-w-0 flex-1">
            <h1 className={`${WHOLE} text-base leading-5 font-semibold tracking-tight`}>{name}</h1>
            <p className={`${TONE} ${WHOLE}`}>{[email, workstation].filter(Boolean).join(' · ')}</p>
        </div>
    );
}
/** The same inside a button, which may hold no block of its own: the kit's Avatar is one, so its look is drawn here. */
function PersonInButton({ name, email, workstation }: { name: string; email: string; workstation: string }) {
    return <>
        <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-3)] text-xs font-medium text-[var(--fg-2)] select-none">{initials(name)}</span>
        <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13px] leading-[18px] font-semibold" title={name}>{name}</span>
            <span className={`${TONE} flex min-w-0 flex-col @min-[560px]:flex-row`}>
                <span className="truncate" title={email}>{email}</span>
                {workstation && email ? <span aria-hidden="true" className="hidden whitespace-pre @min-[560px]:inline"> · </span> : null}
                <span className="truncate" title={workstation}>{workstation}</span>
            </span>
        </span>
    </>;
}
const RoleBadge = ({ role }: { role: Contact['role'] }) => <Badge data-role={role} variant="outline" size="sm" className="shrink-0 rounded-full whitespace-nowrap">{ROLE_WORD[role]}</Badge>;

/** In words, and with which agent here. The other person's own words are not among them. */
const overWords = (k: ContactKnock): string => (k.state === 'unreachable' ? `${ENDED_BY_GAP} It was with ${k.ours.name}.`
    : k.sent ? `Not answered. ${k.ours.name} knocked, and nobody answered in time.` : `Not answered. It knocked on ${k.ours.name}, and nobody here answered in time.`);

const NOT_SAVED = 'Cut here, but not saved yet. Cut it again.';

function ContactRow({ contact, unsaved, onOpen }: { contact: Contact; unsaved: boolean; onOpen: () => void }) {
    const name = nameOf(contact);
    return (
        <li data-contact={contact.id} className={`${RULE} px-5 pt-2.5 pb-1.5`}>
            <Button type="button" variant="ghost" size="xs" labelClassName="contents" data-contact-head="" data-action="contacts-open" title={`The relationship with ${name}`} onClick={onOpen}
                className="-mx-2 flex h-auto w-[calc(100%+1rem)] items-center justify-start gap-2.5 rounded-md px-2 py-0 text-left font-normal hover:bg-[var(--bg-1)]">
                <PersonInButton name={name} email={contact.person ? contact.email : ''} workstation={contact.workstation} />
                <RoleBadge role={contact.role} />
                <span className="flex size-7 shrink-0 items-center justify-center text-[var(--fg-3)]"><Icon name="chevron-right" size="xs" /></span>
            </Button>
            {unsaved ? <p data-contact-unsaved="" className="pt-1 pb-0.5 pl-[42px] text-xs text-[var(--warning-text)]">{NOT_SAVED}</p> : null}
            <ul className="pl-[38px]">
                {contact.theirs.length === 0 ? <li className={`${TONE} py-2`}>You see none of their agents.</li> : null}
                {contact.theirs.map((a) => {
                    const over = overWith(contact, a);
                    return <li key={a.id} data-contact-agent={a.id} className="border-b border-[var(--border-1)] text-[13px] last:border-b-0">
                        <span className="flex min-h-[37px] items-center gap-2 py-1"><Icon name="bot" size="xs" className="shrink-0 text-[var(--fg-3)]" /><span className="flex min-w-0 flex-col @min-[560px]:flex-row @min-[560px]:items-center @min-[560px]:gap-2"><span data-agent-called="" className={`min-w-0 ${WHOLE} ${over ? 'text-[var(--fg-3)]' : ''}`}>{a.name}</span>{a.workspace ? <span data-agent-at="" className={`${TONE} min-w-0 ${WHOLE}`}>{a.workspace}</span> : null}</span></span>
                        {over ? <p data-contact-over={over.state} className={`${TONE} ${WHOLE} -mt-1.5 pb-2 pl-[21px]`}>{overWords(over)}</p> : null}
                    </li>;
                })}
            </ul>
        </li>
    );
}

function Waiting({ state, invitations }: { state: ContactsState; invitations: readonly OpenInvitation[] }) {
    return (
        <section data-contacts-waiting="" className="px-5 pt-4 pb-3">
            <h2 className="pb-1 text-sm font-semibold">Invitations nobody has answered yet</h2>
            <ul>
                {invitations.map((i) => {
                    const day = momentDay(i.expiresAt);
                    return (
                        <li key={i.id} data-invitation={i.id} className={`flex items-center gap-3 py-2 ${RULE} last:border-b-0`}>
                            <div className="min-w-0 flex-1">
                                <p className="text-[13px] font-medium">For a {ROLE_WORD[i.role]}</p>
                                <p className={`${TONE} break-words`}>{i.role === 'client' ? (i.whole ? 'To work on their whole workstation, or on what they give of it' : 'To work on their workstation') : `To ${i.role === 'team' ? 'look at' : 'use'} ${usedWords(i, state.view?.machine ?? 'this machine')}`}{day ? `, until ${day}` : ''}</p>
                            </div>
                            <HostButton action="contacts.withdraw" of={i.id} size="xs" className={OUTLINE} variant="ghost" data-action="contacts-withdraw" run={async () => {
                                const answer = await state.api.withdraw(i.id);
                                if (answer.ok) state.say('The invitation is taken back');
                                await state.read(false);
                                return answer;
                            }}>Take back</HostButton>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/** Why what is shown may be old, or cannot be changed now, and the one thing to do about it. */
function Trouble({ state, trouble, known }: { state: ContactsState; trouble: ContactsTrouble; known: boolean }) {
    const tooOld = useContext(TynnTooOldContext);
    if (trouble.kind === 'offline' && trouble.tooOld && tooOld.tooOld) return <div className="px-5 pt-3 pb-1"><TynnTooOldNotice tooOld={tooOld.tooOld} updates={tooOld.updates} compact /></div>;
    const again = <HostButton action="contacts.read" size="sm" variant="ghost" className={OUTLINE} icon="refresh-cw" data-action="contacts-try-again" run={() => state.read(true)}>Try again</HostButton>;
    const [title, text, action]: [string, string, ReactNode] =
        trouble.kind === 'signed-out' ? ['You are signed out of Tynn', `${known ? 'Your contacts stay. ' : ''}To invite somebody or answer an invitation, sign in.`, <Button key="in" size="sm" data-action="contacts-sign-in" onClick={state.onSignIn}>Sign in to Tynn</Button>]
            : trouble.kind === 'not-registered' ? ['This machine is not on Tynn yet', sentence(trouble.why), again]
                : trouble.kind === 'removed' ? ['This computer is not on Tynn', 'It has no contacts while it is not. You add it again in Settings, Network, Who has access.', again]
                    : trouble.kind === 'not-yet' ? ['Tynn cannot do contacts yet', 'There is nothing for you to do. It comes with an update of Tynn.', again]
                        : [trouble.tooOld ? 'Genie needs an update' : 'Tynn could not be reached', `${sentence(trouble.why)}${known ? ' These are the contacts it knew last.' : ''}`, again];
    return (
        <div className="px-5 pt-3 pb-1">
            <Card padding="none" data-contacts-trouble={trouble.kind} role="status" className="flex flex-wrap items-center gap-3 px-3.5 py-3">
                <div className="min-w-0 flex-1"><p className="text-[13px] font-semibold">{title}</p><p className={TONE}>{text}</p></div>
                {action}
            </Card>
        </div>
    );
}

/* ---------------------------------------------------------------- what is chosen, in both dialogs and on the relationship's page */

const Heading = ({ children }: { children: ReactNode }) => <h3 className="text-xs font-semibold text-[var(--fg-2)]">{children}</h3>;

/** What somebody may use here: the whole workstation, or the workspaces that are ticked. */
interface Use { readonly whole: boolean; readonly workspaces: readonly string[] }
const usable = (use: Use): boolean => use.whole || use.workspaces.length > 0;
function firstUse(view: ContactsView, agentOpen: string | null, workspaces: Workspaces): Use {
    const at = view.agents?.find((a) => a.id === agentOpen)?.workspaceIds ?? [];
    // Never everything by itself, also where there is nothing smaller to choose.
    return { whole: false, workspaces: workspaces.filter((w) => at.includes(w.id)).map((w) => w.id) };
}
function MayUse({ machine, workspaces, use, wholeToo = true, onUse }: { machine: string; workspaces: Workspaces; use: Use; /** Whether all of it can be given: not where nobody asked for that. */ wholeToo?: boolean; onUse: (use: Use) => void }) {
    const under = wholeToo ? ' pl-6' : '', none = wholeToo ? 'There is no workspace here yet: pick the whole, or add a workspace and give only that.' : 'There is no workspace here yet: add one, and give that.';
    const tick = (id: string, on: boolean): void => onUse({ whole: false, workspaces: workspaces.map((w) => w.id).filter((w) => (w === id ? on : use.workspaces.includes(w))) });
    return (
        <div data-may-use="" className="flex flex-col gap-2">
            {wholeToo ? <RadioGroup size="xs" label="What they may use" labelHidden className={`gap-2 ${LINED}`} value={use.whole ? 'whole' : workspaces.length > 0 ? 'some' : ''} onValueChange={(v: string) => onUse({ ...use, whole: v === 'whole' })}
                list={[{ value: 'whole', label: `The whole of ${machine}` }, ...(workspaces.length > 0 ? [{ value: 'some', label: 'Only these workspaces' }] : [])]} /> : null}
            {!use.whole && workspaces.length > 0 ? <div className={`flex max-h-40 flex-wrap gap-x-4 gap-y-2 overflow-y-auto${under}`}>{workspaces.map((w) => <Checkbox key={w.id} size="xs" className={LINED} label={w.name} checked={use.workspaces.includes(w.id)} onCheckedChange={(on) => tick(w.id, on)} />)}</div> : null}
            {!usable(use) ? <p className={workspaces.length > 0 ? `${TONE}${under}` : TONE}>{workspaces.length > 0 ? 'Tick at least one workspace.' : none}</p> : null}
        </div>
    );
}

const AskSwitch = ({ on, off = false, onChange }: { on: boolean; off?: boolean; onChange: (on: boolean) => void }) => <Switch size="sm" checked={on} disabled={off} aria-label="Ask me every time" onCheckedChange={onChange} />;
function AskEveryTime({ children }: { children: ReactNode }) {
    return (
        <div data-ask-every-time="" className="flex items-center gap-3">
            <div className="min-w-0 flex-1"><p className="text-[13px] font-semibold">Ask me every time</p><p className={TONE}>Each visit waits for your Allow.</p></div>
            {children}
        </div>
    );
}

/** Nobody here to write to: they are accepted all the same, and with no workspace yet the first step to an agent is one press away. */
function NoAgents({ unread, workspaces, add }: { unread: boolean; workspaces: Workspaces; add: (() => void) | undefined }) {
    const none = workspaces.length === 0 ? 'You have no agents yet, so they see none of your agents. You can add them later.' : 'No agent here can be written to, so they see none of your agents.';
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p data-agents-none="" className={`${TONE} min-w-48 flex-1`}>{unread ? 'Genie cannot read your agents right now. Try again in a moment.' : none}</p>
            {add && !unread && workspaces.length === 0 ? <Button type="button" size="xs" icon="plus" data-action="contacts-add-workspace" onClick={add}>Add a workspace</Button> : null}
        </div>
    );
}

/** Two agents of one name are told apart by where they are: on this side only, never to the other person. */
const calledHere = (a: { readonly id: string; readonly name: string }, agents: readonly OwnAgentHere[], workspaces: Workspaces): string => {
    if (!agents.some((b) => b.id !== a.id && b.name === a.name)) return a.name;
    const at = agents.find((b) => b.id === a.id)?.workspaceIds ?? [];
    return `${a.name}, ${workspaces.find((w) => at.includes(w.id))?.name ?? 'elsewhere'}`;
};
/** More than this many stand in columns, in a box that scrolls by itself. */
const FEW = 8, BOXED = 'grid max-h-52 grid-cols-1 gap-x-4 gap-y-2 overflow-y-auto rounded-md border border-[var(--border-1)] p-2.5 sm:grid-cols-2';

/** AGENTS THEY CAN WRITE TO: the same short list wherever this person visits the other's workstation. */
function AgentPick({ agents: known, picked, unlisted = false, workspaces, add, off = false, onPick }: { agents: readonly OwnAgentHere[] | null; picked: readonly string[]; /** They see one that cannot be found here right now. */ unlisted?: boolean; workspaces: Workspaces; add: (() => void) | undefined; off?: boolean; onPick: (ids: string[]) => void }) {
    // What was picked when it opened stands first, so that it is seen; ticking one moves none.
    const [first] = useState(picked);
    const agents = [...known ?? []].sort((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)));
    const on = agents.filter((a) => picked.includes(a.id)), many = agents.length > FEW;
    return (
        <div data-agents-they-write-to="" className="flex min-w-0 flex-col gap-2">
            <div className="flex items-baseline justify-between gap-3"><Heading>Agents they can write to</Heading>{many ? <span className={TONE}>{on.length} of {agents.length} picked</span> : null}</div>
            {agents.length > 0 ? <div data-agents-list="" className={many ? BOXED : 'flex flex-wrap gap-x-4 gap-y-2'}>
                {agents.map((a) => <Checkbox key={a.id} size="xs" className={`min-w-0 ${LINED}`} label={calledHere(a, agents, workspaces)} checked={picked.includes(a.id)} disabled={off} onCheckedChange={(tick) => onPick(agents.map((x) => x.id).filter((id) => (id === a.id ? tick : picked.includes(id))))} />)}
            </div> : null}
            {agents.length === 0 ? <NoAgents unread={known === null} workspaces={workspaces} add={add} /> : on.length === 0 && !unlisted ? <p data-agents-none="" className={TONE}>They see none of your agents.</p> : null}
        </div>
    );
}
const firstPicked = (view: ContactsView, agentOpen: string | null): string[] => (view.agents ?? []).filter((a) => a.id === agentOpen).map((a) => a.id);

/** What is agreed here is used later: this Genie opens no visit and carries no mail between the agents of two people. */
const Later = () => <p data-contacts-later="" className={TONE}>Visits, and mail between your agents, begin to work with a later Genie.</p>;

/* ---------------------------------------------------------------- inviting somebody */

/** Each choice is a card, and all of it can be pressed: its label reaches over the whole. */
const CARDS = 'gap-2 [&>div]:relative [&>div]:rounded-lg [&>div]:border [&>div]:border-[var(--border-2)] [&>div]:px-3 [&>div]:py-2.5 [&>div:has(input:checked)]:border-[var(--primary)] [&_label]:font-semibold [&_label]:after:absolute [&_label]:after:inset-0 [&_label]:after:content-[\'\']';

function InviteDialog({ state, view, workspaces }: { state: ContactsState; view: ContactsView; workspaces: Workspaces }) {
    const [role, setRole] = useState<InvitedAs>('service');
    const [use, setUse] = useState<Use>(() => firstUse(view, state.agentOpen, workspaces));
    const [ask, setAsk] = useState(false);
    const [picked, setPicked] = useState(() => firstPicked(view, state.agentOpen));
    const [made, setMade] = useState<{ readonly url: string; readonly role: InvitedAs } | null>(null);
    const link = useCopyText(), stillHere = useStillHere(), copied = useRef(false);
    /** Somebody would have closed it without the link, which is shown this once: it stays, and says so. */
    const [kept, setKept] = useState(false);
    const at = useShownComputer(), visitsHere = role !== 'client', url = made?.url ?? null, close = () => state.setDialog(null);
    useEffect(() => { hostSays({ invitations: { of: view.machine, ids: view.invitations.map((i) => i.id) } }, at); }, [view.machine, view.invitations, at]);
    useAskedAnew({ action: 'contacts.invite', of: view.machine });
    const make = async () => {
        const answer = await state.api.invite(visitsHere ? { role, ...use, workspaces: use.whole ? [] : use.workspaces, askEachVisit: ask, agents: [] } : { role, whole: true, workspaces: [], askEachVisit: false, agents: picked });
        if (answer.ok && stillHere.current) setMade({ url: answer.url, role });
        else if (answer.ok) state.say('The invitation was made, but you closed it before its link was there. Take it back in the list, then make another.', true);
        return answer;
    };
    return (
        <Modal open onClose={() => { if (made === null || copied.current) close(); else setKept(true); }} size="lg">
            <Modal.Header>{url === null ? 'Invite somebody' : 'Your invitation'}</Modal.Header>
            <Modal.Body>
                {url === null ? (
                    <div data-invite="" className="flex flex-col gap-4 text-[13px]">
                        <RadioGroup size="xs" label="Who they will be" labelHidden className={`${CARDS} ${LINED}`} value={role} onValueChange={(v: string) => setRole(v as InvitedAs)} list={[
                            { value: 'team', label: 'Team Member', description: 'Looks at what you choose.' },
                            { value: 'service', label: 'Service Member', description: `Works on ${view.machine} for you, almost as you can.` },
                            { value: 'client', label: 'Client', description: 'You work on their workstation for them. They choose what you may use.' },
                        ]} />
                        <Later />
                        {visitsHere ? <>
                            <div className="flex flex-col gap-2.5"><Heading>What they may use</Heading><MayUse machine={view.machine} workspaces={workspaces} use={use} onUse={setUse} /></div>
                            <div className="border-t border-[var(--border-1)] pt-3"><AskEveryTime><AskSwitch on={ask} onChange={setAsk} /></AskEveryTime></div>
                        </> : <>
                            <p data-client-asks="">You ask for their whole workstation. They can give you less.</p>
                            <AgentPick agents={view.agents} picked={picked} workspaces={workspaces} add={state.addWorkspace} onPick={setPicked} />
                        </>}
                        <p className={TONE}>The link works once, for 7 days. You send it yourself.</p>
                    </div>
                ) : (
                    <div data-invitation-link="" className="flex flex-col gap-2.5 text-[13px]">
                        <div className="flex items-center gap-2.5">
                            <code className="min-w-0 flex-1 truncate rounded-md border border-[var(--border-2)] bg-[var(--bg-0)] px-2.5 py-2 font-mono text-xs select-all">{url}</code>
                            <Button size="sm" color="blue" icon="copy" type="button" data-action="contacts-copy-link" data-copy-state={link.state} onClick={() => { void link.copy(url).then((ok) => { copied.current ||= ok; }); }}>{copyWords(link.state, 'Copy')}</Button>
                            <CopyAnnounce state={link.state} />
                        </div>
                        <p>Send it yourself to the person who is to be your {ROLE_WORD[made?.role ?? role]}. It works once, for 7 days.</p>
                        <p role="status" className={kept ? 'text-xs text-[var(--warning-text)]' : TONE}>{kept ? 'It is shown this once. Copy it first, or press Done if you do not need it.' : 'Copy it now: it is shown this once.'}</p>
                    </div>
                )}
            </Modal.Body>
            <Modal.Footer className="[&>*]:flex-1 sm:[&>*]:flex-none">
                <Button size="sm" type="button" variant="ghost" className={OUTLINE} data-action="contacts-invite-close" onClick={close}>{url === null ? 'Cancel' : 'Done'}</Button>
                {url === null ? <HostButton action="contacts.invite" of={view.machine} size="sm" color="blue" icon="share-2" data-action="contacts-make-link" disabled={visitsHere && !usable(use)} run={make}>Make the link</HostButton> : null}
            </Modal.Footer>
        </Modal>
    );
}

/* ---------------------------------------------------------------- answering an invitation */

function AnswerDialog({ state, view, workspaces }: { state: ContactsState; view: ContactsView; workspaces: Workspaces }) {
    const [typed, setTyped] = useState('');
    const [wrong, setWrong] = useState<string | null>(null);
    /** What was opened and with which link: the field may say another one by the time the answer is there. */
    const [opened, setOpened] = useState<{ readonly link: string; readonly offer: Offer } | null>(null);
    const [use, setUse] = useState<Use>(() => firstUse(view, state.agentOpen, workspaces));
    const [ask, setAsk] = useState(false);
    const [picked, setPicked] = useState(() => firstPicked(view, state.agentOpen));
    const close = () => state.setDialog(null);
    /** Which link is in the field, and which invitation is shown: what one of them waits for, or was refused, is never another's. */
    const [nth, setNth] = useState(next);
    const now = useRef(nth), asked = useRef(''), stillHere = useStillHere();
    now.current = nth;
    const look = async () => {
        setWrong(null);
        asked.current = nth;
        const link = typed, answer = await state.api.open(link);
        // Another one was asked for since: this one is not what the person waits for.
        if (asked.current !== nth) return null;
        if (!answer.ok) { if (now.current === nth) setWrong(answer.reason); return null; }
        setAsk(answer.offer.on === 'yours' && answer.offer.askEachVisit);
        setOpened({ link, offer: answer.offer });
        return answer;
    };
    if (opened === null) return (
        <Modal open onClose={close} size="md">
            <Modal.Header>I have an invitation</Modal.Header>
            <Modal.Body>
                <div data-invitation-typed="" className="flex flex-col gap-2">
                    <Input size="sm" label="The link you were sent, or only its code" autoFocus autoComplete="off" value={typed} onValueChange={(v) => { setTyped(v); setNth(next()); setWrong(null); }} {...(wrong === null ? {} : { error: wrong })} />
                    <p className={TONE}>You see everything it gives before you accept it.</p>
                </div>
            </Modal.Body>
            <Modal.Footer className="[&>*]:flex-1 sm:[&>*]:flex-none">
                <Button size="sm" type="button" variant="ghost" className={OUTLINE} onClick={close}>Cancel</Button>
                <HostButton action="contacts.open" of={nth} size="sm" color="blue" data-action="contacts-open-invitation" disabled={typed.trim() === ''} run={look}>Open it</HostButton>
            </Modal.Footer>
        </Modal>
    );
    const { link, offer } = opened, { person } = offer, first = firstName(person), here = offer.on === 'yours';
    const settle = (asked: Promise<ContactsAnswer>, done: string) => asked.then(async (answer) => {
        if (answer.ok) state.say(done);
        else if (!stillHere.current) state.say(`The invitation of ${person}: ${answer.reason}`, true);
        if (answer.ok && stillHere.current) close();
        await state.read(false);
        return answer;
    });
    const accept = () => settle(state.api.accept(here
        ? { link, on: 'yours', whole: use.whole, workspaces: use.whole ? [] : use.workspaces, askEachVisit: ask, agents: [] }
        : { link, on: 'theirs', whole: offer.whole, workspaces: offer.workspaces.map((w) => w.id), askEachVisit: false, agents: picked }), `${person} is your contact now`);
    const machine = here ? view.machine : offer.workstation;
    const what = here ? 'what you tick below' : usedWords(offer, offer.workstation);
    return (
        <Modal open onClose={close} size="lg">
            <Modal.Header>You are invited</Modal.Header>
            <Modal.Body>
                <div data-invitation-offer="" className="flex flex-col gap-3.5 text-[13px]">
                    <div className="flex items-center gap-2.5 rounded-lg bg-[var(--bg-1)] px-3 py-2.5">
                        <Avatar size="sm" fallback={initials(person)} className="shrink-0" />
                        <div className="min-w-0">
                            <p><strong className="font-semibold">{person}</strong> invites you to be their <strong className="font-semibold">{ROLE_WORD[offer.youBecome]}</strong></p>
                            <WhoInvites email={offer.email} />
                            <p className={TONE}>{first} {offer.theyBecome === 'owner' ? 'stays the Owner' : `becomes your ${ROLE_WORD[offer.theyBecome]}`}. From {offer.workstation}.</p>
                        </div>
                    </div>
                    <h2 className="text-sm font-semibold">If you accept, {here ? first : 'you'} can, on {machine}:</h2>
                    <ul className="flex flex-col gap-2">
                        <Right>{offer.control ? 'open and change' : 'look at'} {what}</Right>
                        {offer.control ? <Right>start and stop agents and terminals there</Right> : null}
                        <Right>{here ? (ask ? <>come in when you allow it, <strong className="font-semibold">each time</strong></> : <>come in <strong className="font-semibold">without asking you each time</strong></>)
                            : offer.askEachVisit ? `come in when ${first} allows it, each time` : 'come in without being asked each time'}</Right>
                        <Right>see {here ? 'your' : 'their'} agents there</Right>
                        <Right not>{offer.control ? '' : 'change anything there, '}see who else has access, lock or remove {machine}, or add account keys</Right>
                    </ul>
                    <Later />
                    {here ? <>
                        <Heading>{offer.whole ? `${first} asks for the whole workstation. You can give less.` : offer.workspaces.length > 0 ? `${first} asks for ${usedWords(offer, machine)}. You can give less.` : `${first} names nothing. You choose what to give.`}</Heading>
                        <MayUse machine={machine} workspaces={workspaces} use={use} wholeToo={offer.whole} onUse={setUse} />
                        {(view.agents ?? []).length === 0 ? <NoAgents unread={view.agents === null} workspaces={workspaces} add={state.addWorkspace} /> : null}
                        <div className="border-t border-[var(--border-1)] pt-3"><AskEveryTime><AskSwitch on={ask} onChange={setAsk} /></AskEveryTime></div>
                    </> : <AgentPick agents={view.agents} picked={picked} workspaces={workspaces} add={state.addWorkspace} onPick={setPicked} />}
                </div>
            </Modal.Body>
            <Modal.Footer className="[&>*]:flex-1 sm:[&>*]:flex-none">
                <Button size="sm" type="button" variant="ghost" className={OUTLINE} data-action="contacts-not-now" onClick={close}>Not now</Button>
                <HostButton action="contacts.decline" of={nth} size="sm" type="button" variant="ghost" className={OUTLINE} data-action="contacts-decline" run={() => settle(state.api.decline(link), `Declined. ${person} is not your contact`)}>Decline</HostButton>
                <HostButton action="contacts.accept" of={nth} size="sm" color="blue" icon="check" data-action="contacts-accept" disabled={here && !usable(use)} run={accept}>Accept</HostButton>
            </Modal.Footer>
        </Modal>
    );
}

/** A name can be anybody's: the address says who it is, and where it cannot be said, that is. */
function WhoInvites({ email }: { email: string | null | undefined }) {
    const ask = 'Ask them whether they sent you this before you accept.';
    return <p data-invitation-from="" className={typeof email === 'string' ? WHOLE : 'text-xs text-[var(--warning-text)]'}>{typeof email === 'string' ? email : `${email === null ? 'Their email address is not confirmed.' : 'Tynn does not say their email address yet.'} ${ask}`}</p>;
}

function Right({ not = false, children }: { not?: boolean; children: ReactNode }) {
    return <li className={`relative flex items-start gap-2.5 ${not ? 'text-[var(--fg-3)]' : ''}`}><Icon name={not ? 'x' : 'check'} size="xs" className={`mt-0.5 shrink-0 ${not ? '' : 'text-[var(--success)]'}`} /><span className="min-w-0">{not ? <span className="sr-only">Not allowed: </span> : null}{children}</span></li>;
}

/* ---------------------------------------------------------------- one relationship, in the Dashboard's place */

const SECTION = `${RULE} px-5 py-4`;

export function RelationshipPage({ state, contact, workspaces }: { state: ContactsState; contact: Contact; workspaces: Workspaces }) {
    const [cutting, setCutting] = useState(false);
    const name = nameOf(contact), first = firstName(name), view = state.view!, here = contact.rights.on === 'yours';
    const many = contact.ours.length > FEW, unsaved = view.unsaved.includes(contact.id);
    const verb = contact.rights.control ? 'open and change' : 'look at';
    const cut = async () => {
        const answer = await state.api.cut(contact.id);
        if (!answer.ok) return answer;
        state.say(`The relationship with ${name} is over${answer.told ? '' : ' here. Genie tells Tynn again until it has heard it'}`);
        state.left(contact.id);
        await state.read(false);
        return answer;
    };
    const mine = (view.agents ?? []).filter((a) => contact.ours.some((o) => o.id === a.id)).map((a) => a.id);
    return (
        <div data-surface="dashboard" data-relationship={contact.id} className="@container flex min-h-0 flex-col">
            <header className={`flex items-center gap-2 px-5 py-3 ${RULE}`}>
                <Button type="button" size="xs" variant="ghost" icon="chevron-left" data-action="contacts-back" aria-label="Back to Contacts" title="Back to Contacts" onClick={() => state.open(null)} />
                <Avatar size="sm" fallback={initials(name)} className="shrink-0" />
                <Person name={name} email={contact.person ? contact.email : ''} workstation={contact.workstation} />
                <RoleBadge role={contact.role} />
            </header>
            <section className={`${SECTION} flex items-center gap-3`}>
                <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold">You are the {ROLE_WORD[MIRROR[contact.role]]}</h2>
                    <p className={TONE}>{here
                        ? `${first} can ${verb} ${usedWords(contact.rights, contact.rights.whole ? view.machine : '')}${contact.rights.whole ? '' : ` on ${view.machine}`}${contact.askedEachVisit ? ', and asks you each time' : ', without asking you each time'}.`
                        : `You can ${verb} ${usedWords(contact.rights, contact.workstation)}${contact.rights.whole ? '' : ` on ${contact.workstation}`}${contact.askedEachVisit ? `, when ${first} allows it each time` : ', without being asked each time'}.`}</p>
                    <Later />
                </div>
            </section>
            {here ? (
                <section className={SECTION}><AskEveryTime>
                    <HostChoice action="contacts.setting" of={`${contact.id} ask`} value={contact.askedEachVisit} run={(on) => state.api.change(contact.id, { askEachVisit: on })}>{({ change, busy }) => <AskSwitch on={contact.askedEachVisit} off={busy || unsaved} onChange={change} />}</HostChoice>
                </AskEveryTime></section>
            ) : null}
            <section className={SECTION}>
                {here ? <>
                    <div className={`flex items-baseline justify-between gap-3 ${many ? 'pb-2' : 'pb-1'}`}><h2 className="text-sm font-semibold">Your agents they see</h2>{many ? <span className={TONE}>{contact.ours.length}</span> : null}</div>
                    <ul data-own-agents="" className={many ? BOXED : ''} {...(many ? { tabIndex: 0, 'aria-label': 'Your agents they see' } : {})}>{contact.ours.map((a) => <li key={a.id} data-own-agent={a.id} className={`flex items-center gap-2 text-[13px] ${many ? 'min-w-0' : `min-h-[38px] ${RULE} last:border-b-0`}`}><Icon name="bot" size="xs" className="shrink-0 text-[var(--fg-3)]" /><span className={`min-w-0 ${WHOLE}`}>{calledHere(a, view.agents ?? [], workspaces)}</span></li>)}</ul>
                    {contact.ours.length === 0 ? <p className={TONE}>None. There is no agent in what they may use.</p> : null}
                </> : (
                    <HostChoice<string[]> action="contacts.setting" of={`${contact.id} agents`} className="w-full" value={mine} run={(ids) => state.api.show(contact.id, ids, mine.filter((id) => !ids.includes(id)))}>
                        {({ change, busy }) => <AgentPick agents={view.agents} picked={mine} unlisted={contact.ours.length > mine.length} workspaces={workspaces} add={state.addWorkspace} off={busy || unsaved} onPick={change} />}
                    </HostChoice>
                )}
            </section>
            <section className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 flex-1">
                        <h2 className="text-[13px] font-semibold">Cut the relationship</h2>
                        {unsaved ? <p data-contact-unsaved="" className="text-xs text-[var(--warning-text)]">{NOT_SAVED}</p> : <p className={TONE}>{cutting ? `This cannot be undone. It is over for you and ${first} at once; a new one needs a new invitation.` : 'Over for both of you at once. A new one needs a new invitation.'}</p>}
                    </div>
                    {cutting ? <>
                        {unsaved ? null : <Button type="button" size="sm" variant="ghost" className={OUTLINE} data-action="contacts-cut-keep" onClick={() => setCutting(false)}>Keep it</Button>}
                        <HostButton action="contacts.cut" of={contact.id} size="sm" color="red" data-action="contacts-cut-confirm" run={cut}>Cut it</HostButton>
                    </> : <Button type="button" size="sm" variant="ghost" color="red" icon="x" data-action="contacts-cut" onClick={() => setCutting(true)}>Cut</Button>}
                </div>
            </section>
        </div>
    );
}
