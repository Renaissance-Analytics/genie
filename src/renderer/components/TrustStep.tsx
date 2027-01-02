import { Button } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { withheldWords, type GitRunsAt, type Withheld } from '../../core/withheld.js';
import type { ActOutcome, TrustStepView } from '../features.js';

/**
 * THE TRUST STEP (the owner: "A workspace is untrusted until the person says so. Trusting it shows what would run. Changes
 * ask again."). Everything the workspace's own files say would run, whole, and the person's yes. Words kept to what is needed.
 */
export type TrustPhase = { kind: 'idle' } | { kind: 'pending' } | { kind: 'failed'; reason: string };

function Group({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div data-trust-group={label}>
            <div className="text-xs font-medium text-[var(--fg-3)]">{label}</div>
            <ul className="mt-1 space-y-1">{children}</ul>
        </div>
    );
}

const Code = ({ children }: { children: ReactNode }) => <code className="break-all font-mono text-[var(--fg-1)]">{children}</code>;

/** What the yes lets git run, one line for each repository. */
function GitRuns({ runs }: { runs: readonly GitRunsAt[] }) {
    return runs.map(({ folder, hooks, settings, unread }) => (
        <li key={folder} data-git-runs-at={folder}>
            <span className="text-[var(--fg-3)]">{folder === '.' ? 'This workspace' : folder}</span>
            {hooks.length > 0 ? <> hooks <Code>{hooks.join(', ')}</Code></> : null}
            {settings.map(({ key, value }) => <span key={`${key}\n${value}`}> <Code>{key}</Code> <Code>{value}</Code></span>)}
            {unread ? ' Genie could not read its git settings.' : null}
        </li>
    ));
}
/** The same, folded, where the yes stands beside one sentence. */
const WhatRuns = ({ runs }: { runs: readonly GitRunsAt[] }) => (runs.length === 0 ? null : (
    <details data-git-runs="" className="basis-full text-xs text-[var(--fg-3)]">
        <summary className="cursor-pointer">What git runs once you trust it</summary>
        <ul className="mt-1 max-h-40 space-y-1 overflow-auto"><GitRuns runs={runs} /></ul>
    </details>
));

/** Said and pressed: the button, its progress, and why it did not work. */
function TrustButton({ phase, onTrust, size }: { phase: TrustPhase; onTrust: () => void; size: 'xs' | 'sm' }) {
    const busy = phase.kind === 'pending';
    return phase.kind === 'failed' ? (
        <div role="alert" className="flex items-center gap-2 text-[var(--danger)]">
            <span>{phase.reason}</span>
            <Button type="button" size="xs" icon="rotate-ccw" data-action="trust-workspace-retry" onClick={onTrust}>Retry</Button>
        </div>
    ) : (
        <div className="flex items-center gap-2">
            <Button type="button" size={size} icon="shield-check" data-action="trust-workspace" loading={busy} disabled={busy} onClick={onTrust}>Trust this workspace</Button>
            {busy ? <span data-trust-busy className="text-[var(--fg-3)]">Trusting…</span> : null}
        </div>
    );
}

export function TrustStepBody({ step, phase, withheld = [], gitRuns = [], onTrust }: { step: TrustStepView; phase: TrustPhase; withheld?: readonly Withheld[] | undefined; gitRuns?: readonly GitRunsAt[] | undefined; onTrust: () => void }) {
    const { sites, hooks, servers, gitKeys, approvals } = step.list;
    const flows = step.list.flows ?? [];
    const processes = step.list.processes ?? [];
    const unread = step.list.unread ?? [];
    // A setting the list above it has is not said twice.
    const known = new Set(gitKeys.map(({ key, value }) => `${key}\n${value}`));
    const more = gitRuns.map((at) => ({ ...at, settings: at.settings.filter(({ key, value }) => !known.has(`${key}\n${value}`)) })).filter((at) => at.hooks.length + at.settings.length > 0 || (at.unread === true && !unread.includes(at.folder)));
    const nothing = more.length + sites.length + hooks.length + servers.length + gitKeys.length + approvals.length + flows.length + processes.length + unread.length === 0;
    return (
        <section data-trust-step={step.workspaceId} className="flex max-h-[45vh] shrink-0 flex-col gap-2 overflow-auto border-b border-[var(--border-1)] px-4 py-3 text-sm">
            {/* Asked once (Tynn #618): trust stays until you take it back, so nothing is ever "changed since you trusted it". */}
            <p data-trust-first>Not trusted yet. Nothing here runs until you trust it. Once you do, it stays trusted, whatever it adds or changes, until you untrust it.</p>
            {nothing ? <p data-trust-nothing-listed className="text-[var(--fg-3)]">Its files name nothing to run.</p> : null}
            {sites.length > 0 ? (
                <Group label="Sites">
                    {sites.map((site) => (
                        <li key={site.key}>
                            <Code>{site.runs}</Code> in <Code>{site.folder}</Code>
                            {site.npmScript !== null ? <> runs <Code>{site.npmScript}</Code></> : null}
                        </li>
                    ))}
                </Group>
            ) : null}
            {sites.some((site) => site.npmScript !== null) ? <p data-trust-npm-note className="text-xs text-[var(--fg-3)]">Only the npm script is shown, not what it calls.</p> : null}
            {hooks.length > 0 ? <Group label="Hooks and settings">{hooks.map((hook) => <li key={`${hook.file}\n${hook.event}\n${hook.command}`}><span className="text-[var(--fg-3)]">{hook.file} · {hook.event}</span> <Code>{hook.command}</Code></li>)}</Group> : null}
            {servers.length > 0 ? <Group label="Servers">{servers.map((server) => <li key={`${server.file}\n${server.name}`}><span className="text-[var(--fg-3)]">{server.file} · {server.name}</span> <Code>{server.command}</Code></li>)}</Group> : null}
            {gitKeys.length + unread.length > 0 ? (
                <Group label="Git settings">
                    {gitKeys.map((entry) => <li key={`${entry.key}\n${entry.value}`}><Code>{entry.key}</Code> <Code>{entry.value}</Code></li>)}
                    {unread.map((folder) => <li key={`unread ${folder}`} data-trust-unread={folder}>Genie could not read those of {folder === '.' ? 'the workspace itself' : <Code>{folder}</Code>}, so it does not know what they would run.</li>)}
                </Group>
            ) : null}
            {more.length > 0 ? <Group label="What git runs in its repositories"><GitRuns runs={more} /></Group> : null}
            {flows.length > 0 ? <Group label="Flows">{flows.map((flow) => <li key={flow.file}><span className="text-[var(--fg-3)]">{flow.file}</span>{flow.commands.map((command) => <span key={command}> <Code>{command}</Code></span>)}</li>)}</Group> : null}
            {processes.length > 0 ? <Group label="Processes">{processes.map((process) => <li key={process.file}><span className="text-[var(--fg-3)]">{process.file}</span>{process.commands.map((command) => <span key={command}> <Code>{command}</Code></span>)}</li>)}</Group> : null}
            {flows.length + processes.length > 0 ? <p data-trust-clone-note className="text-xs text-[var(--fg-3)]">After you trust it, these come in disarmed and stopped: a flow is not armed and a process is not running until you do it yourself.</p> : null}
            {approvals.length > 0 ? <Group label="Commands already approved here">{approvals.map((approval) => <li key={approval}><Code>{approval}</Code></li>)}</Group> : null}
            <p data-trust-agents-note className="text-xs text-[var(--fg-3)]">Until then, agents here don't load its instructions or their personas.</p>
            {withheldWords(withheld) !== null ? <p data-leaves-out className="text-xs text-[var(--fg-3)]">{withheldWords(withheld)}</p> : null}
            <TrustButton phase={phase} onTrust={onTrust} size="sm" />
        </section>
    );
}

/** Asks for the yes, and says what the button shows then. */
const trusted = (onTrust: () => Promise<ActOutcome | unknown>): Promise<TrustPhase> => Promise.resolve().then(onTrust).then(
    (outcome): TrustPhase => (typeof outcome === 'object' && outcome !== null && 'ok' in outcome && outcome.ok === false && 'reason' in outcome ? { kind: 'failed', reason: String(outcome.reason) } : { kind: 'idle' }),
    (error: unknown): TrustPhase => ({ kind: 'failed', reason: error instanceof Error ? error.message : String(error) }),
);

export interface TrustPress { readonly phase: TrustPhase; readonly press: () => void }

/**
 * TRUSTING THE WORKSPACE ON THE PAGE, held by the page (Tynn #1779): the step at its top and the button on its Agent files card are one
 * press, and both show it. `null` = there is nothing to trust, or this window may not. What was said of one workspace is not said of another.
 * Success is the step going away: the next snapshot no longer has it.
 */
export function useTrust(step: TrustStepView | null | undefined, onTrust: (() => Promise<ActOutcome | unknown>) | undefined): TrustPress | null {
    const id = step?.workspaceId ?? null;
    const [phases, setPhases] = useState<Readonly<Record<string, TrustPhase>>>({});
    // Two presses before anything is drawn are one.
    const under = useRef(new Set<string>());
    // The step went (trusted, or another page): what was refused then is not said later. One still under way goes on being shown.
    useEffect(() => () => { if (id !== null) setPhases((all) => (all[id]?.kind === 'failed' ? { ...all, [id]: { kind: 'idle' } } : all)); }, [id]);
    if (id === null || onTrust === undefined) return null;
    const phase = phases[id] ?? { kind: 'idle' };
    const setPhase = (next: TrustPhase): void => { setPhases((all) => ({ ...all, [id]: next })); };
    const press = (): void => {
        if (under.current.has(id)) return;
        under.current.add(id);
        setPhase({ kind: 'pending' });
        void trusted(onTrust).finally(() => { under.current.delete(id); }).then(setPhase);
    };
    return { phase, press };
}

export function TrustStep({ step, trust, withheld, gitRuns }: { step: TrustStepView; trust: TrustPress; withheld?: readonly Withheld[] | undefined; gitRuns?: readonly GitRunsAt[] | undefined }) {
    return <TrustStepBody step={step} phase={trust.phase} withheld={withheld} gitRuns={gitRuns} onTrust={trust.press} />;
}

/** The same for a yes that stands beside what was held back. Success is what is on screen going away: the next snapshot no longer has it. */
function usePressedTrust(onTrust: () => Promise<ActOutcome | unknown>, after?: () => void): readonly [TrustPhase, () => void] {
    const [phase, setPhase] = useState<TrustPhase>({ kind: 'idle' });
    const under = useRef(false);
    const press = (): void => {
        if (under.current) return;
        under.current = true;
        setPhase({ kind: 'pending' });
        void trusted(onTrust).finally(() => { under.current = false; }).then((next) => { setPhase(next); if (next.kind === 'idle') after?.(); });
    };
    return [phase, press];
}

const NO_TRUST = (): Promise<unknown> => Promise.resolve();

/** The yes beside what was held back. It trusts the workspace and does nothing else: what was held back is pressed again. */
export function TrustNow({ onTrust, after, gitRuns = [] }: { onTrust: () => Promise<ActOutcome | unknown>; after: () => void; gitRuns?: readonly GitRunsAt[] | undefined }) {
    const [phase, press] = usePressedTrust(onTrust, after);
    return <><TrustButton phase={phase} onTrust={press} size="xs" /><WhatRuns runs={gitRuns} /></>;
}

/** The same sentence where there is no trust step: nothing here would run, so nothing was asked. `onTrust` absent = only told. */
export function WithheldLine({ workspaceId, what, gitRuns = [], onTrust }: { workspaceId: string; what: readonly Withheld[]; gitRuns?: readonly GitRunsAt[] | undefined; onTrust?: (() => Promise<ActOutcome | unknown>) | undefined }) {
    const [phase, press] = usePressedTrust(onTrust ?? NO_TRUST);
    return (
        <section data-leaves-out={workspaceId} className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-1)] px-4 py-2 text-xs text-[var(--fg-3)]">
            <p>{withheldWords(what)}</p>
            {onTrust ? <TrustButton phase={phase} onTrust={press} size="xs" /> : null}
            <WhatRuns runs={gitRuns} />
        </section>
    );
}
