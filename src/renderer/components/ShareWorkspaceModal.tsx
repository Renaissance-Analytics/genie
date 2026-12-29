import { Button, Icon, Modal, Select } from '@particle-academy/react-fancy';
import { useEffect, useState } from 'react';
import type { ConnectProgress } from '../../core/connect-machine.js';
import type { ShareLink } from '../../main/tynn-share-links.js';
import { dayWords, linkTitle, reachWords, type NewLinkAnswer, type NewLinkInput } from '../../core/who-has-access.js';
import { CopyAnnounce, copyWords, useCopyText } from './CopyText.js';
import { useShownComputer } from '../shown-computer.js';
import { HostButton, hostSays } from './HostButton.js';
import { LookOff, OnlyLookLine } from '../only-look.js';

/**
 * SHARE THIS WORKSPACE THROUGH TYNN (Tynn #839; Genie 1's ShareWorkspaceModal, v1 inventory rows 111-116). Control or
 * read-only, for how long, this workspace or the whole workstation; Create link answers with the link — shown ONCE, with
 * Copy — and the links that already reach this workspace are listed, each revocable.
 *
 * A LINK WORKS UNTIL IT EXPIRES OR IS CANCELLED (the owner, 2026-12-25; Tynn #1319, #1320): the row says who has it, and Cancel ends
 * it, whoever is using it included. A Tynn from before says no `state` of a link: there one that was opened is good for one
 * visit, live until they leave or it expires, and the row says that. Either way every press shows where it stands: its step
 * while Tynn is asked, then what it did, or why it failed with Retry.
 */

const EXPIRY = [1, 7, 14, 30] as const;
const button = 'rounded-md border border-[var(--border-1)] px-2 py-1 text-xs hover:bg-[var(--bg-2)] disabled:opacity-50';

export interface ShareWorkspaceModalProps {
    readonly workspaceName: string;
    /** Opened on the whole workstation (Tynn #587): there is no workspace to choose. */
    readonly workstation?: boolean | undefined;
    /** Links that reach this workspace; `null` = not read yet. */
    readonly links: readonly ShareLink[] | null;
    /** The link just made — its URL is served this once. */
    readonly minted: ShareLink | null;
    readonly problem: string | null;
    readonly busy: boolean;
    readonly onMint: (input: { capability: 'control' | 'readonly'; expiresInDays: number; whole: boolean }) => unknown;
    /** Revoke one link; the answer is shown on its row (working, then done, or failed with Retry). */
    readonly onRevoke: (link: ShareLink) => Promise<{ ok: true } | { ok: false; reason: string }>;
    readonly onClose: () => void;
}

function linkWords(l: ShareLink): string {
    const reach = l.whole ? 'the whole workstation' : 'this workspace';
    const until = l.expiresAt ? ` until ${new Date(l.expiresAt).toLocaleDateString()}` : '';
    return `${l.capability === 'readonly' ? 'Read-only' : l.whole ? 'Full control' : 'Control'} · ${reach}${until}`;
}

/** The dialog: Fancy's Modal around the form, then around the link it made. */
export function ShareWorkspaceModal(props: ShareWorkspaceModalProps) {
    const made = props.minted?.url ? props.minted : null;
    return (
        <Modal open onClose={props.onClose} size={made ? 'md' : 'lg'}>
            <Modal.Header>{made ? <MadeTitle /> : `Share ${props.workspaceName} through Tynn`}</Modal.Header>
            <Modal.Body>
                <OnlyLookLine className="mb-3" />
                <LookOff><ShareWorkspaceForm {...props} /></LookOff>
            </Modal.Body>
            {made ? <Modal.Footer><Button type="button" size="sm" variant="ghost" className="border border-[var(--border-2)]" data-action="share-link-done" onClick={props.onClose}>Done</Button></Modal.Footer> : null}
        </Modal>
    );
}

const MadeTitle = () => <span className="flex items-center gap-2"><Icon name="link" size="sm" />Your share link</span>;

/**
 * NEW SHARE LINK FROM "WHO HAS ACCESS" (Tynn #1292): the same fields and the same result as a workspace's Share, with the
 * workspace chosen here. The first workspace is what is chosen at first, never the whole machine; with no workspace on this
 * machine the whole of it is all there is to share, and the form says what that means.
 */
export function NewShareLinkModal({ workspaces, machineName, onMake, onClose }: {
    readonly workspaces: readonly { readonly id: string; readonly name: string }[];
    readonly machineName?: string | undefined;
    readonly onMake: (input: NewLinkInput) => Promise<NewLinkAnswer>;
    readonly onClose: () => void;
}) {
    const [made, setMade] = useState<Extract<NewLinkAnswer, { ok: true }> | null>(null);
    return (
        <Modal open onClose={onClose} size="md">
            <Modal.Header>{made ? <MadeTitle /> : 'New share link'}</Modal.Header>
            <Modal.Body>
                {made ? (
                    <MadeLink url={made.url} opens={made.link.whole ? null : reachWords(made.link, (id) => workspaces.find((w) => w.id === id)?.name ?? null)} machineName={machineName} onlyLooks={made.link.onlyLooks} endsAt={made.link.endsAt} />
                ) : (
                    <div data-new-share-link="" className="flex flex-col gap-4 text-sm">
                        <LinkFields of={THIS_MACHINE} opens={workspaces} onCreate={async (input) => { const answer = await onMake(input); if (answer.ok) setMade(answer); return answer; }} />
                    </div>
                )}
            </Modal.Body>
            <Modal.Footer><Button type="button" size="sm" variant="ghost" className="border border-[var(--border-2)]" data-action="share-link-done" onClick={onClose}>{made ? 'Done' : 'Cancel'}</Button></Modal.Footer>
        </Modal>
    );
}

/** What a link gives: how much, for how long, and what it opens. `opens` empty: the whole machine is all there is to share. */
function LinkFields({ of, opens, only = false, disabled = false, onCreate }: {
    /** The list the new link will be in. */
    of: string;
    opens: readonly { readonly id: string; readonly name: string }[];
    /** One workspace's own Share: it is named as "only" this one. */
    only?: boolean;
    disabled?: boolean;
    onCreate: (input: NewLinkInput) => unknown;
}) {
    const [capability, setCapability] = useState<'control' | 'readonly'>('control');
    const [days, setDays] = useState<number>(7);
    const [reach, setReach] = useState<string>(opens[0]?.id ?? WHOLE);
    const whole = reach === WHOLE;
    return (
        <>
            <p className="text-[var(--fg-3)]">Whoever opens the link signs in to Tynn and reaches this machine over the Tynn relay — only what the link allows.</p>
            <div className="flex flex-wrap items-end gap-3">
                <label data-share-capability="" className="flex flex-col gap-1">
                    <span className="font-medium">Access</span>
                    <Select aria-label="Access" list={[{ value: 'control', label: 'Control — can drive agents' }, { value: 'readonly', label: 'Read-only — can watch' }]} value={capability} onValueChange={(v) => setCapability(v === 'readonly' ? 'readonly' : 'control')} />
                </label>
                <label data-share-expiry="" className="flex flex-col gap-1">
                    <span className="font-medium">Expires after</span>
                    <Select aria-label="Expires after" list={EXPIRY.map((d) => ({ value: String(d), label: d === 1 ? '1 day' : `${d} days` }))} value={String(days)} onValueChange={(v) => setDays(Number(v))} />
                </label>
                {opens.length === 0 ? null : (
                <label data-share-reach="" className="flex flex-col gap-1">
                    <span className="font-medium">Reaches</span>
                    <Select aria-label="Reaches" list={[...opens.map((w) => ({ value: w.id, label: only ? `${w.name} only` : w.name })), { value: WHOLE, label: 'The whole workstation' }]} value={reach} onValueChange={(v) => setReach(v)} />
                </label>
                )}
                <HostButton action="access.new-link" of={of} size="xs" type="button" data-action="mint-share-link" disabled={disabled} run={() => onCreate({ workspaceId: whole ? null : reach, capability, expiresInDays: days })} className={button}>Create link</HostButton>
            </div>
            {whole && capability === 'control' ? (
                <p data-share-full-control="" className="text-xs text-[var(--fg-2)]">Control of the whole workstation is full control of this computer: every workspace and agent, its settings, files, terminals and accounts. Give it only to someone you would let sit at it.</p>
            ) : null}
        </>
    );
}
/** No workspace id: they never have a star in them. */
const WHOLE = '*whole*';
const THIS_MACHINE = '*this machine*';

/** A list of links was read: a link asked for from it that is there now ends its press (core/press-over.ts). */
export function useLinksSaid(links: readonly { readonly id: string }[] | null, of: string = THIS_MACHINE): void {
    const at = useShownComputer();
    useEffect(() => { if (links !== null) hostSays({ links: { of, ids: links.map((l) => l.id) } }, at); }, [links, of, at]);
}

/** The link itself, shown this once, with what it gives in one sentence. */
function MadeLink({ url, opens, machineName, onlyLooks, endsAt }: { url: string; opens: string | null; machineName?: string | undefined; onlyLooks: boolean; endsAt: string | null }) {
    // Copied through main's clipboard, and it says whether it landed (CopyText).
    const linkCopy = useCopyText();
    const machine = machineName ?? 'this machine', day = dayWords(endsAt, Date.now());
    return (
        <div data-share-minted="" className="flex flex-col gap-2.5 text-[13px]">
            <div className="flex items-center gap-2.5">
                <code className="min-w-0 flex-1 truncate rounded-md border border-[var(--border-2)] bg-[var(--bg-0)] px-2.5 py-2 font-mono text-xs select-all">{url}</code>
                <Button size="sm" color="blue" icon="copy" type="button" data-action="copy-share-link" data-copy-state={linkCopy.state} onClick={() => { void linkCopy.copy(url); }}>{copyWords(linkCopy.state, 'Copy')}</Button>
                <CopyAnnounce state={linkCopy.state} />
            </div>
            <p>Opens {opens === null ? `everything on ${machine}` : <><strong className="font-semibold">{opens}</strong> on {machine}</>}, {onlyLooks ? 'only to look' : opens === null ? 'with full control of it' : 'with control'}.{day === null ? '' : ` It ends on ${day}.`}</p>
            <p className="text-xs text-[var(--fg-3)]">Copy it now: it is shown this once.</p>
        </div>
    );
}

export function ShareWorkspaceForm({ workspaceName, workstation = false, links, minted, problem, busy, onMint, onRevoke }: ShareWorkspaceModalProps) {
    const list = workstation ? WHOLE : workspaceName;
    useLinksSaid(links, list);
    // Where each row's Revoke stands, and what the last one that worked did.
    const [revoking, setRevoking] = useState<Readonly<Record<string, ConnectProgress>>>({});
    const [revoked, setRevoked] = useState<string | null>(null);
    const revoke = (l: ShareLink) => {
        if (revoking[l.id]?.kind === 'working') return;
        setRevoked(null);
        setRevoking((now) => ({ ...now, [l.id]: { kind: 'working', step: l.lasts ? 'Cancelling…' : l.claimed ? 'Revoking: ending the guest’s session…' : 'Revoking…' } }));
        const settle = (r: { ok: true } | { ok: false; reason: string }) => {
            setRevoking((now) => {
                const next = { ...now };
                if (r.ok) delete next[l.id];
                else next[l.id] = { kind: 'failed', reason: r.reason };
                return next;
            });
            if (r.ok) setRevoked(l.lasts ? 'Cancelled: the link no longer opens, and whoever used it is cut off.' : l.claimed ? 'Revoked: the guest’s session was ended.' : 'Revoked: the link no longer opens.');
        };
        onRevoke(l).then(settle, (error: unknown) => settle({ ok: false, reason: error instanceof Error ? error.message : String(error) }));
    };
    return (
                <div data-share-form="" className="flex flex-col gap-4 text-sm">
                    {minted?.url ? <MadeLink url={minted.url} opens={minted.whole ? null : workspaceName} onlyLooks={minted.capability === 'readonly'} endsAt={minted.expiresAt} />
                        : <LinkFields of={list} opens={workstation ? [] : [{ id: 'workspace', name: workspaceName }]} only disabled={busy} onCreate={(i) => onMint({ capability: i.capability, expiresInDays: i.expiresInDays, whole: i.workspaceId === null })} />}
                    {problem ? <p data-problem="share" className="text-xs text-[var(--danger)]">{problem}</p> : null}
                    <div className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-[var(--fg-3)]">Links that reach {workspaceName}</span>
                        {revoked ? <span data-share-revoked="" role="status" className="flex items-center gap-1.5 text-xs text-[var(--fg-2)]"><Icon name="check" size="xs" />{revoked}</span> : null}
                        {links === null ? (
                            <span className="text-xs text-[var(--fg-4)]">{problem ? 'Not loaded.' : 'Asking Tynn…'}</span>
                        ) : links.length === 0 ? (
                            <span className="text-xs text-[var(--fg-4)]">None.</span>
                        ) : (
                            <ul className="flex flex-col gap-1">
                                {links.map((l) => {
                                    const state = revoking[l.id] ?? { kind: 'idle' as const };
                                    return (
                                        <li key={l.id} data-share-link-row={l.id} {...(l.claimed ? { 'data-share-claimed': '' } : {})} className="flex flex-col gap-1 rounded-lg border border-[var(--border-1)] px-3 py-2 text-[13px]">
                                            <div className="flex items-center gap-2">
                                                <span>{linkWords(l)}</span>
                                                {l.lasts ? (l.claimed ? <span data-share-holder="" className="inline-flex items-center gap-1 rounded-full bg-[var(--primary)]/10 px-1.5 py-px text-[11px] font-medium text-[var(--primary)]"><Icon name="user-check" size="xs" />{linkTitle({ state: l.lasts.inUse ? 'in-use' : 'opened', holder: l.lasts.holder })}</span> : null) : l.claimed ? <span title="Someone opened this link: their one session is live until they leave or it expires" className="inline-flex items-center gap-1 rounded-full bg-[var(--primary)]/10 px-1.5 py-px text-[11px] font-medium text-[var(--primary)]"><Icon name="user-check" size="xs" />Claimed</span> : null}
                                                <Button type="button" size="sm" color="red" variant="ghost" icon="x" data-action="revoke-share-link" disabled={busy || state.kind === 'working'} onClick={() => revoke(l)} className="ml-auto" title={l.lasts ? 'Cancel the link: whoever uses it is cut off at once' : l.claimed ? 'Revoke the link and end the guest’s session' : 'Revoke the link'}>{l.lasts ? 'Cancel' : 'Revoke'}</Button>
                                            </div>
                                            {state.kind === 'working' ? (
                                                <span data-share-revoke-step="" className="flex items-center gap-1.5 text-xs text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />{state.step}</span>
                                            ) : state.kind === 'failed' ? (
                                                <span data-problem="share-revoke" className="flex flex-wrap items-center gap-2 text-xs text-[var(--danger)]">
                                                    <span>{state.reason}</span>
                                                    <Button type="button" size="xs" icon="refresh-cw" data-action="retry-revoke-share-link" onClick={() => revoke(l)}>Retry</Button>
                                                </span>
                                            ) : null}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </div>
    );
}
