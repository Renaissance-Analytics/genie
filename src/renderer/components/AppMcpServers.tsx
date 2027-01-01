import { Input, Switch } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import { mcpOffFor, type McpChoices } from '../../core/agent-mcp.js';
import { APP_MCP_WORDS as W, type AppMcpChange, type AppMcpFound, type AppMcpState, type AppMcpView } from '../../core/app-mcp.js';
import { HostButton, whyNot } from './HostButton.js';
import { HostChoice } from './HostChoice.js';

type Done = { ok: true } | { ok: false; reason: string };
export interface AppMcpProps {
    readonly agentId: string;
    readonly agentName: string;
    /** Its app servers, by name, with the address as it is kept. */
    readonly servers: readonly { readonly name: string; readonly address: string }[];
    readonly choices: McpChoices;
    readonly workspaceOff?: readonly string[];
    /** Asks the apps of the workspace what they serve now. */
    readonly look: () => Promise<AppMcpView | { ok: false; reason: string }>;
    readonly onChange: (change: AppMcpChange) => Promise<Done>;
    readonly onSwitch: (name: string, on: boolean) => Promise<Done>;
    /** What was seen before this page opened (a drawing of it). */
    readonly seen?: AppMcpView | undefined;
}

const TONE: Record<AppMcpState, string> = { answers: 'bg-[var(--success)]', locked: 'bg-[var(--warning)]', silent: 'bg-[var(--fg-4)]', 'not-running': 'bg-[var(--fg-4)]', 'site-gone': 'bg-[var(--danger)]', invalid: 'bg-[var(--danger)]', 'not-asked': 'bg-[var(--fg-4)]' };
const State = ({ of }: { of: AppMcpState }) => (
    <span data-app-mcp-state={of} className="inline-flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--fg-3)]"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${TONE[of]}`} />{W.state[of]}</span>
);
const ROW = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border-1)]/50 py-1.5 text-[12px]';

/**
 * AN AGENT'S SETTINGS → MCP SERVERS → FROM APPS IN THIS WORKSPACE (Tynn #1033; core/app-mcp.ts). What it has, each with its switch
 * and Remove; what the running sites and processes serve that it has not, each with Add; and a field for an address. Genie looks when
 * this is opened, after a change, and on Look again.
 */
export function AppMcpServers({ agentId, agentName, servers, choices, workspaceOff = [], look, onChange, onSwitch, seen }: AppMcpProps) {
    const [view, setView] = useState<AppMcpView | null>(seen ?? null), [why, setWhy] = useState<string | null>(null), [saved, setSaved] = useState(false);
    const [address, setAddress] = useState(''), last = useRef(0), asks = useRef(look);
    asks.current = look;
    const again = async (): Promise<Done> => {
        // Only the last look counts: one from before a change knows nothing of it.
        const mine = (last.current += 1);
        const now = await asks.current().catch((error: unknown) => ({ ok: false as const, reason: whyNot(error) }));
        if (mine === last.current) { if ('ok' in now) setWhy(now.reason); else { setView(now); setWhy(null); } }
        return 'ok' in now ? now : { ok: true };
    };
    const have = servers.map((s) => `${s.name} ${s.address}`).join('|');
    useEffect(() => { void again(); return () => { last.current += 1; }; }, [agentId, have]);
    const change = (what: AppMcpChange, then?: () => void) => onChange(what).then((r) => { setSaved(r.ok); if (r.ok) then?.(); return r; });
    const off = new Set(mcpOffFor(choices, workspaceOff)), found: readonly AppMcpFound[] = (view?.found ?? []).filter((f) => !servers.some((s) => s.name === f.add.name));

    return (
        <section data-rail="app-mcp" data-app-mcp-looked={view !== null || why !== null ? '' : undefined} className="mb-5 min-w-0">
            <div className="mb-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <h3 className="text-[11px] font-semibold uppercase tracking-[.04em] text-[var(--fg-4)]">{W.title}</h3>
                <HostButton action="agent.look-mcp" of={agentId} type="button" size="xs" variant="ghost" icon="refresh-cw" data-action="app-mcp-look" className="ml-auto" run={again}>{W.look}</HostButton>
            </div>
            <p data-app-mcp-note="" className="mb-2 max-w-[80ch] text-[11px] leading-normal text-[var(--fg-3)]">{W.note(agentName)}</p>
            {view?.trusted === false ? <p data-app-mcp-untrusted="" className="mb-2 text-[12px] text-[var(--warning)]">{W.untrusted}</p> : null}
            {servers.length > 0 ? (
                <ul data-app-mcp-servers={servers.length} className="flex flex-col">
                    {servers.map((s) => {
                        const on = !off.has(s.name), state = view?.servers.find((v) => v.name === s.name)?.state;
                        return (
                            <li key={s.name} data-app-mcp={s.name} data-mcp-state={on ? 'on' : 'off'} className={ROW}>
                                <span className="min-w-0 break-all font-mono text-[var(--fg-1)]">{s.name}</span>
                                <HostChoice action="agent.setting" of={`${agentId} app-mcp ${s.name}`} value={on} run={(next) => onSwitch(s.name, next).then((r) => { setSaved(r.ok); return r; })}>{({ change: flip, busy }) => <Switch checked={on} disabled={busy} onCheckedChange={flip} aria-label={`${s.name}, on for ${agentName}`} />}</HostChoice>
                                {state ? <State of={state} /> : null}
                                <HostButton action="agent.app-mcp" of={`${agentId} remove ${s.name}`} type="button" size="xs" data-action="app-mcp-remove" className="ml-auto" aria-label={`${W.remove} ${s.name}`} run={() => change({ remove: s.name })}>{W.remove}</HostButton>
                                <span className="min-w-0 basis-full break-all font-mono text-[11px] text-[var(--fg-3)]">{s.address}</span>
                                {/* On the page, not in a title: a keyboard and a screen reader reach it. What runs needs no more words, and the line above says all of "not trusted". */}
                                {state && state !== 'answers' && state !== 'not-asked' ? <span data-app-mcp-about="" className="basis-full text-[11px] text-[var(--fg-3)]">{W.about[state]}</span> : null}
                            </li>
                        );
                    })}
                </ul>
            ) : null}
            {view === null && why === null ? <p data-app-mcp-looking="" role="status" className="py-1.5 text-[12px] text-[var(--fg-3)]">{W.looking}</p> : null}
            {why !== null ? <p data-app-mcp-why="" role="alert" className="py-1.5 text-[12px] text-[var(--danger)]">{why}</p> : null}
            {found.length > 0 ? (
                <>
                    <h4 className="mt-3 text-[11px] font-semibold text-[var(--fg-3)]">{W.found}</h4>
                    <ul data-app-mcp-found={found.length} className="flex flex-col">
                        {found.map((f) => (
                            <li key={f.url} data-app-mcp-offer={f.add.name} data-app-mcp-kind={f.kind} className={ROW}>
                                <span className="min-w-0 break-words text-[var(--fg-1)]">{f.label}</span>
                                <State of={f.state} />
                                {f.state === 'answers'
                                    ? <HostButton action="agent.app-mcp" of={`${agentId} add ${f.url}`} type="button" size="xs" icon="plus" data-action="app-mcp-add" className="ml-auto" aria-label={`${W.add} ${f.label}`} run={() => change({ add: f.add })}>{W.add}</HostButton>
                                    : <span data-app-mcp-locked="" className="basis-full text-[11px] text-[var(--fg-3)]">{W.about.locked}</span>}
                                <span className="min-w-0 basis-full break-all font-mono text-[11px] text-[var(--fg-3)]">{f.url}</span>
                            </li>
                        ))}
                    </ul>
                </>
            ) : null}
            {view?.trusted && found.length === 0 && view.silent.length === 0 ? <p data-app-mcp-none="" className="mt-2 text-[11px] text-[var(--fg-3)]">{W.nothingRuns}</p> : null}
            {view !== null && view.silent.length > 0 ? <p data-app-mcp-silent={view.silent.length} className="mt-2 max-w-[80ch] break-words text-[11px] leading-normal text-[var(--fg-3)]">{W.silentHere(view.silent)}</p> : null}
            <form className="mt-2 flex min-w-0 flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); }}>
                <div className="min-w-0 max-w-[26rem] flex-1 basis-60"><Input data-field="app-mcp-url" size="sm" aria-label={W.urlLabel} title={W.urlLabel} value={address} placeholder={W.urlPlaceholder} onChange={(event) => setAddress(event.target.value)} className="w-full font-mono text-[12px]" /></div>
                <HostButton action="agent.app-mcp" of={`${agentId} add-address`} type="submit" size="xs" icon="plus" data-action="app-mcp-add-address" disabled={address.trim() === ''} run={() => change({ add: { url: address.trim() } }, () => setAddress((now) => (now === address ? '' : now)))}>{W.add}</HostButton>
            </form>
            {saved ? <p data-app-mcp-saved="" role="status" className="mt-2 text-[11px] text-[var(--fg-2)]">{W.saved(agentName)}</p> : null}
        </section>
    );
}
