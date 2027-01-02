import { Button, Checkbox, Popover } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import type { VisitMail } from '../../core/guest-mail.js';

/** Asks this Genie (`deviceLink.agentMail`): how it stands, after `change` when there is one. Null = this connection has none. */
export type AskAgentMail = (change?: { agentId: string; on: boolean } | { none: true }) => Promise<VisitMail | null>;

/**
 * WHICH OF YOUR AGENTS MAY MESSAGE THE MACHINE YOU VISIT (Tynn #1268), in the remote badge beside Disconnect: a tick each,
 * none to begin with, and below them who is there. Not shown where there is no agent mail to have: the person's own
 * machine, a device paired by PIN. It stands there, and opens, before the first answer: one that came later pushed its neighbours
 * aside (Tynn #1737). Asked again whenever it opens, so what the other person changed is what it shows.
 */
export function AgentMailButton({ host, ask, className }: { readonly host: string; /** `null`: the connection is so new that it cannot be asked yet. */ readonly ask: AskAgentMail | null; readonly className: string }) {
    /** `undefined`: no answer yet. */
    const [mail, setMail] = useState<VisitMail | null | undefined>(undefined);
    const [open, setOpen] = useState(false);
    /** What is being asked now: an agent's id, `all` for Stop all, `read` for a plain look. */
    const [busy, setBusy] = useState<string | null>(null);
    const [failed, setFailed] = useState<string | null>(null);
    // Only the newest question's answer is shown, and none of a connection that is not this one any more.
    const asked = useRef(0);
    const put = (what: string, change?: Parameters<AskAgentMail>[0]) => {
        if (ask === null) return;
        const mine = ++asked.current;
        setBusy(what);
        setFailed(null);
        void ask(change).then((next) => { if (mine === asked.current) setMail(next); }, (error: unknown) => { if (mine === asked.current) setFailed(error instanceof Error ? error.message : String(error)); })
            .finally(() => { if (mine === asked.current) setBusy(null); });
    };
    useEffect(() => {
        setMail(undefined);
        put('read');
        return () => { asked.current += 1; };
    }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
    if (mail === null) return null;
    const on = mail?.mine.filter((a) => a.on).length ?? 0;
    return (
        <Popover placement="bottom-end" open={open} onOpenChange={(next) => { setOpen(next); if (next) put('read'); }}>
            <Popover.Trigger>
                <Button size="xs" type="button" data-action="agent-mail" aria-label={`Your agents and ${host}${on > 0 ? `: ${on} may message it` : ''}`} className={className}>
                    {on > 0 ? `Agents ${on}` : 'Agents'}
                </Button>
            </Popover.Trigger>
            <Popover.Content className="[-webkit-app-region:no-drag]">
                <div data-agent-mail={host} className="flex max-h-[70vh] w-80 flex-col gap-2 overflow-y-auto p-2 font-sans text-[12px] text-[var(--fg-1)]">
                    {mail === undefined ? (failed === null ? <span role="status" className="text-[var(--fg-3)]">Reading…</span> : null) : mail.refusal !== null ? <span className="text-[var(--fg-2)]">{mail.refusal}</span> : (
                        <>
                            <div className="flex items-center gap-2">
                                <span className="flex-1 font-semibold">{`Which of your agents may message ${host}?`}</span>
                                {on > 0 ? <Button size="xs" type="button" data-action="agent-mail-stop" loading={busy === 'all'} disabled={busy !== null && busy !== 'read'} onClick={() => put('all', { none: true })}>Stop all</Button> : null}
                            </div>
                            {mail.mine.length === 0 ? <span className="text-[var(--fg-3)]">You have no agents here.</span> : null}
                            {mail.mine.map((a) => (
                                <div key={a.id} data-agent-mail-mine={a.id} data-closed={a.closed !== null ? 'true' : 'false'} data-busy={busy === a.id ? 'true' : 'false'}
                                    className={`flex items-center gap-2 ${a.closed !== null ? 'opacity-50' : ''}`}>
                                    <Checkbox checked={a.on} disabled={a.closed !== null || (busy !== null && busy !== 'read')} label={a.name} onCheckedChange={(checked) => put(a.id, { agentId: a.id, on: checked })} />
                                    <span className="min-w-0 flex-1 truncate text-right text-[var(--fg-3)]">{busy === a.id ? 'Saving…' : a.closed ?? a.workspace}</span>
                                </div>
                            ))}
                            <span className="mt-1 border-t border-[var(--border-1)] pt-2 font-semibold">{`On ${host}`}</span>
                            {mail.theirs === null || mail.theirs.length === 0 ? <span className="text-[var(--fg-3)]">No agents to message.</span> : mail.theirs.map((a) => (
                                <div key={`${a.name}@${a.workspace}`} data-agent-mail-theirs={`${a.name}@${a.workspace}`} data-closed={a.closed !== null ? 'true' : 'false'} className={`flex items-center gap-2 ${a.closed !== null ? 'opacity-50' : ''}`}>
                                    <span className="truncate">{a.name}</span>
                                    <span className="min-w-0 flex-1 truncate text-right text-[var(--fg-3)]" title={a.closed ?? a.workspace}>{a.closed ?? a.workspace}</span>
                                </div>
                            ))}
                        </>
                    )}
                    {failed !== null ? <span role="alert" className="text-[var(--danger)]">{failed}</span> : null}
                </div>
            </Popover.Content>
        </Popover>
    );
}
