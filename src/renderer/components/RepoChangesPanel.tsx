import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Input, Select } from '@particle-academy/react-fancy';
import { goneWithYes, isChecksWait, isFolderWait, liftedByYes, PUSH_WAITS, type GitRunsAt } from '../../core/withheld.js';
import { Flash } from './Flash.js';
import { TrustNow } from './TrustStep.js';
import { CommitComposer, DiffViewer, WorkingTree } from '@particle-academy/fancy-git-ui';
import type { ChangeKind, WorkingTreeStatus } from '@particle-academy/fancy-git';
import type { RepoChangeLabel, RepoStatus } from '../../main/repo-model.js';
import type { GenieBridge } from '../bridge.js';
import { defaultTagFor, type TagOptions } from '../../core/release-tag.js';

/**
 * THE REPOSITORY PANEL (beta.33 item 14; Genie 1 renderer/components/Plugins/RepoChangesPanel.tsx) — the Repository official
 * plugin's panel. Built only from Fancy components: fancy-git-ui's WorkingTree / CommitComposer / DiffViewer and react-fancy's
 * Button / Select / Input. Every action is the person's own click (Tag release included: PM G-4, gated on Tynn's signed
 * release decision in a linked workspace); the git runs on the host that holds the workspace
 * (main/repo-git.ts), and a failure is said in git's own words. Nothing destructive (no force push, no reset) is offered.
 */

/** fancy-git has no `typechange`: a mode change reads as a modification (Genie 1 repo-status-model). */
const kindOf = (label: RepoChangeLabel): ChangeKind => (label === 'typechange' ? 'modified' : label);

export function workingTreeStatusFrom(status: RepoStatus): WorkingTreeStatus {
    return {
        branch: status.branch,
        upstream: status.upstream,
        ahead: status.ahead,
        behind: status.behind,
        clean: status.changes.length === 0,
        files: status.changes.map((c) => ({ path: c.path, index: c.staged ? kindOf(c.label) : null, worktree: c.unstaged ? kindOf(c.label) : null })),
    };
}

export interface RepoChangesActions {
    readonly pickRepo?: (rel: string) => void;
    readonly select?: (paths: string[]) => void;
    readonly stage?: (paths: string[]) => void;
    readonly unstage?: (paths: string[]) => void;
    readonly draft?: (draft: { message: string; description?: string }) => void;
    readonly commit?: () => void;
    readonly push?: () => void;
    readonly pull?: () => void;
    readonly refresh?: () => void;
    /** Whether git made it: its name stays in the field when it did not. */
    readonly branch?: (name: string) => void | Promise<boolean>;
    readonly tagOpen?: () => void;
    readonly tag?: (tag: string, versionId: string | null) => void;
    readonly tagCancel?: () => void;
}

export interface RepoChangesViewProps {
    readonly repos: readonly { rel: string; name: string }[];
    readonly repoRel: string;
    readonly status: RepoStatus | null;
    readonly selected: string[];
    readonly diff: string | null;
    readonly busy: boolean;
    readonly error: string | null;
    readonly notice: string | null;
    readonly draft: { message: string; description?: string };
    /** Tag release's form: undefined = closed, null = open and reading, else what it offers. */
    readonly tagging?: TagOptions | null | undefined;
    /** The button that says yes to the workspace, beside a push that was held back for want of it. */
    readonly yes?: ReactNode;
    /** A commit or a push that was pressed and waits for the yes, in words: said where it is said before the press too. */
    readonly held?: string | null;
    readonly on: RepoChangesActions;
}

/** The panel as drawn — pure, so it is rendered in a test. */
export function RepoChangesView({ repos, repoRel, status, selected, diff, busy, error, notice, draft, tagging, yes, held = null, on }: RepoChangesViewProps) {
    const [newBranch, setNewBranch] = useState('');
    /** Before beside after, or one below the other. */
    const [mode, setMode] = useState<'split' | 'unified'>('split');
    const makeBranch = (): void => { const name = newBranch.trim(); void Promise.resolve(on.branch?.(name)).then((made) => { if (made !== false) setNewBranch((now) => (now.trim() === name ? '' : now)); }); };
    const wt = status ? workingTreeStatusFrom(status) : null;
    const waits = [held ?? status?.waits, status?.skips].filter((s) => s !== undefined), line = useRef<HTMLDivElement>(null);
    // The press may be far from the line: Push stands in the header.
    useEffect(() => { if (held !== null) line.current?.scrollIntoView?.({ block: 'nearest' }); }, [held]);
    return (
        <section data-repo-panel={repoRel} className="flex h-full min-h-0 flex-col text-[13px]">
            <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-1)] px-3 py-1.5">
                {repos.length > 1 ? <Select aria-label="Repository" list={repos.map((r) => ({ value: r.rel, label: r.name }))} value={repoRel} onValueChange={(v) => on.pickRepo?.(v)} /> : null}
                <span data-repo-branch="" className="font-mono text-xs">
                    {status?.detached ? 'detached HEAD' : (status?.branch ?? '—')}
                    {status && status.ahead > 0 ? <span data-ahead={status.ahead} className="ml-1.5 text-[var(--fg-3)]">↑{status.ahead}</span> : null}
                    {status && status.behind > 0 ? <span data-behind={status.behind} className="ml-1 text-[var(--fg-3)]">↓{status.behind}</span> : null}
                    {status?.upstream ? <span className="ml-1.5 text-[var(--fg-4)]">{status.upstream}</span> : null}
                </span>
                <span className="flex-1" />
                <Button size="sm" variant="ghost" data-action="repo-refresh" disabled={busy} onClick={() => on.refresh?.()}>Refresh</Button>
                <Button size="sm" variant="ghost" data-action="repo-pull" disabled={busy} onClick={() => on.pull?.()} title="Pull — fast-forward only, never a merge commit">Pull</Button>
                <Button size="sm" variant="ghost" data-action="repo-push" disabled={busy} onClick={() => on.push?.()} title="Push this branch and set its upstream">Push</Button>
                <Button size="sm" variant="ghost" data-action="repo-tag" disabled={busy || tagging !== undefined} onClick={() => on.tagOpen?.()} title="Tag this commit as a release and push the tag">Tag release</Button>
            </header>
            {tagging !== undefined ? <TagReleaseForm options={tagging} busy={busy} onTag={(tag, versionId) => on.tag?.(tag, versionId)} onCancel={() => on.tagCancel?.()} /> : null}
            <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-1)] px-3 py-1.5">
                <Input size="sm" aria-label="New branch name" placeholder="New branch name…" value={newBranch} onValueChange={setNewBranch} onKeyDown={(e) => { if (e.key === 'Enter' && newBranch.trim()) { makeBranch(); } }} />
                <Button size="sm" variant="ghost" data-action="repo-branch" disabled={busy || !newBranch.trim()} onClick={() => { makeBranch(); }}>Create branch</Button>
            </div>
            {error !== null && liftedByYes(error) ? (
                <div role="alert" data-repo-error="" className="m-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-[var(--border-2)] p-2 text-xs">
                    <p>{error}</p>
                    {yes}
                </div>
            ) : error ? <p role="alert" data-repo-error="" className="m-2 rounded-md border border-[var(--danger)] p-2 font-mono text-xs">{error}</p> : null}
            {/* What an action did is a Flash, never a line that pushes the panel (the owner, 2026-11-16). */}
            <Flash note={notice && !error ? notice : null} />
            {/* Beside each other where the panel is wide enough for both, else the files first and the changes below them, all in one scroll. */}
            <div className="@container flex min-h-0 flex-1 flex-col">
            <div data-repo-body="" className="flex min-h-0 flex-1 flex-col overflow-auto @2xl:flex-row @2xl:overflow-hidden">
                <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--border-1)] p-2 @2xl:w-[320px] @2xl:overflow-auto @2xl:border-r @2xl:border-b-0">
                    {wt ? <WorkingTree value={wt} selectedPaths={selected} onSelectedPathsChange={(p) => on.select?.(p)} onStage={(p) => on.stage?.(p)} onUnstage={(p) => on.unstage?.(p)} pending={busy} /> : <p className="text-xs text-[var(--fg-3)]">{error ? '' : 'Reading the repository…'}</p>}
                    {wt?.clean ? <p className="text-xs text-[var(--fg-3)]">Nothing to commit — the working tree is clean.</p> : null}
                    {waits.length === 0 ? null : (
                        <div ref={line} data-repo-waits="" role={held === null ? undefined : 'alert'} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border p-2 text-xs ${held === null ? 'border-[var(--border-1)] text-[var(--fg-2)]' : 'border-[var(--fg-3)] text-[var(--fg-1)]'}`}>
                            <div className="flex flex-col gap-1">{waits.map((said) => <p key={said}>{said}</p>)}</div>
                            {yes}
                        </div>
                    )}
                    <CommitComposer value={draft} onChange={(d) => on.draft?.(d)} onSubmit={() => on.commit?.()} pending={busy} />
                </div>
                <div className="min-w-0 shrink-0 p-2 @2xl:flex-1 @2xl:shrink @2xl:overflow-auto">
                    {selected.length === 1 && diff !== null ? (
                        <>
                            {/* In place of the viewer's own line, whose button says how it is and not what it does (styles.css hides that one). */}
                            <div data-repo-diff-head="" className="flex flex-wrap items-center justify-between gap-2 pb-2">
                                <strong>Changes</strong>
                                <Button size="sm" type="button" data-action="repo-diff-mode" onClick={() => setMode(mode === 'split' ? 'unified' : 'split')}>{mode === 'split' ? 'Show one below the other' : 'Show side by side'}</Button>
                            </div>
                            <DiffViewer value={diff} mode={mode} />
                        </>
                    ) : <p className="p-1 text-xs text-[var(--fg-3)]">{selected.length === 1 ? 'An untracked file has no diff yet — stage it to review.' : 'Select one changed file to review its diff.'}</p>}
                </div>
            </div>
            </div>
        </section>
    );
}

/**
 * TAG RELEASE (PM G-4, Tynn #937): the tag name, and — in a workspace linked to Tynn — the Tynn version it releases. The
 * host tags HEAD only under a signed release decision for that version at that exact commit, and refuses in Tynn's words
 * otherwise (the panel's alert). An unlinked workspace is just the name. `options` null = still reading.
 */
export function TagReleaseForm({ options, busy, onTag, onCancel }: { options: TagOptions | null; busy: boolean; onTag: (tag: string, versionId: string | null) => void; onCancel: () => void }) {
    const versions = options?.versions ?? [];
    const [versionId, setVersionId] = useState<string | null>(versions[0]?.id ?? null);
    const [tag, setTag] = useState(defaultTagFor(versions[0]?.number ?? null));
    useEffect(() => {
        if (versions.some((v) => v.id === versionId)) return;
        setVersionId(versions[0]?.id ?? null);
        setTag((cur) => cur || defaultTagFor(versions[0]?.number ?? null));
    }, [versions, versionId]);
    const linked = options?.linked === true;
    const version = versions.find((v) => v.id === versionId) ?? null;
    const head = options?.head ? options.head.slice(0, 7) : null;
    const canTag = !busy && options !== null && tag.trim() !== '' && (!linked || version !== null);
    const pick = (id: string) => {
        const was = versions.find((v) => v.id === versionId) ?? null;
        const next = versions.find((v) => v.id === id) ?? null;
        setVersionId(id);
        // The name follows the version while it is still the one offered for the version before.
        if (next && tag === defaultTagFor(was?.number ?? null)) setTag(defaultTagFor(next.number));
    };
    const submit = () => { if (canTag) onTag(tag.trim(), linked ? versionId : null); };
    return (
        <div data-tag-release="" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-1)] px-3 py-1.5">
            {linked && versions.length > 0 ? (
                <span data-tag-version-picker="">
                    <Select aria-label="Tynn version" list={versions.map((v) => ({ value: v.id, label: v.number ? `${v.number} · ${v.title}` : v.title }))} value={versionId ?? ''} onValueChange={pick} />
                </span>
            ) : null}
            <Input size="sm" aria-label="Tag name" placeholder="Tag name, e.g. v1.2.0" value={tag} onValueChange={setTag} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
            {head ? <span data-tag-head={head} title={options?.head ?? undefined} className="font-mono text-xs text-[var(--fg-3)]">at {head}</span> : null}
            <span className="flex-1" />
            <Button size="sm" variant="ghost" data-action="repo-tag-cancel" disabled={busy} onClick={onCancel}>Cancel</Button>
            <Button size="sm" data-action="repo-tag-submit" disabled={!canTag} onClick={submit} title="Make an annotated tag on this commit and push it">Tag and push</Button>
            {options === null ? <p className="basis-full text-xs text-[var(--fg-3)]">Reading the release…</p> : null}
            {linked ? <p data-tag-note="" className="basis-full text-xs text-[var(--fg-3)]">{options?.reason ?? `Tynn checks this version first: where its release rules are on, it needs a signed release decision for ${head ?? 'this commit'}.`}</p> : null}
        </div>
    );
}

type RepoBridge = NonNullable<GenieBridge['repo']>;

/** The panel's wiring: the repo picked, its status, the selection, the diff, and every action through the host. */
export function RepoChangesPanel({ workspaceId, repo, files, pushWaits = false, checksHeld = false, untrusted = false, gitRuns, onTrust }: { untrusted?: boolean | undefined; gitRuns?: readonly GitRunsAt[] | undefined; pushWaits?: boolean | undefined; checksHeld?: boolean | undefined; onTrust?: (() => Promise<unknown>) | undefined; workspaceId: string; repo: RepoBridge | undefined; files?: Pick<GenieBridge['files'], 'subscribe'> | undefined }) {
    const [repos, setRepos] = useState<readonly { rel: string; name: string }[]>([]);
    const [repoRel, setRepoRel] = useState('');
    const [status, setStatus] = useState<RepoStatus | null>(null);
    const [selected, setSelected] = useState<string[]>([]);
    const [diff, setDiff] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Why the last thing asked for was refused: it stays until the next one, whatever the status says when it is read again (Tynn #1287). */
    const [refused, setRefused] = useState<string | null>(null);
    /** The same for a commit or a push that waits for the yes. */
    const [held, setHeld] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [draft, setDraft] = useState<{ message: string; description?: string }>({ message: '' });
    const [tagging, setTagging] = useState<TagOptions | null | undefined>(undefined);

    useEffect(() => {
        if (!repo) return;
        let alive = true;
        void repo.call('list', workspaceId, '').then((r) => {
            if (!alive) return;
            if (!r.ok) { setError(r.error); return; }
            const list = r.value as { rel: string; name: string }[];
            setRepos(list);
            setRepoRel((cur) => (list.some((x) => x.rel === cur) ? cur : (list[0]?.rel ?? '')));
            if (list.length === 0) setError('This workspace is not a git repository, and its project.json names none that are checked out.');
        });
        return () => { alive = false; };
    }, [repo, workspaceId]);

    const refresh = useCallback(async () => {
        if (!repo) return;
        // The window can lose its host while it asks, and nobody waits for this.
        const r = await repo.call('status', workspaceId, repoRel).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : String(error) }));
        if (r.ok) { setStatus(r.value as RepoStatus); setError(null); } else { setStatus(null); setError(r.error); }
    }, [repo, workspaceId, repoRel]);
    useEffect(() => { if (repos.length > 0) void refresh(); }, [refresh, repos.length]);
    // Live: the host's watcher pushes every change on disk (an agent's write, a commit elsewhere), never a poll — and with
    // it THIS repo's status, read once per batch on the host however many views want it (the host split, P2.2). The panel
    // holds its subscription while it is shown; the first status above stays a call.
    useEffect(() => {
        if (!files?.subscribe || repos.length === 0) return;
        return files.subscribe(workspaceId, { repos: [repoRel] }, (event) => {
            const r = event.git?.repos?.[repoRel];
            if (!r) return;
            if (r.ok) { setStatus(r.value as RepoStatus); setError(null); } else { setStatus(null); setError(r.error); }
        });
    }, [files, workspaceId, repoRel, repos.length]);

    // Trusted elsewhere, by the line at the top or in another window: what was refused for want of it is no longer so, and the repository is read again.
    const before = useRef({ pushWaits, checksHeld, untrusted });
    useEffect(() => {
        const was = before.current, yes = was.untrusted && !untrusted, folder = was.pushWaits && !pushWaits, checks = was.checksHeld && !checksHeld;
        before.current = { pushWaits, checksHeld, untrusted };
        setRefused((now) => (now !== null && ((yes && goneWithYes(now)) || (folder && isFolderWait(now)) || (checks && isChecksWait(now))) ? null : now));
        if (yes || checks) { setHeld(null); void refresh(); }
    }, [pushWaits, checksHeld, untrusted, refresh]);

    const changes = useMemo(() => new Map((status?.changes ?? []).map((c) => [c.path, c])), [status]);
    useEffect(() => {
        const path = selected.length === 1 ? selected[0]! : null;
        if (!repo || !path) { setDiff(null); return; }
        const c = changes.get(path);
        let alive = true;
        // Only-staged content shows its staged diff; otherwise the working tree's is the one that matters.
        void repo.call('diff', workspaceId, repoRel, path, !!c && c.staged && !c.unstaged).then((r) => { if (alive) setDiff(r.ok ? (r.value as { patch: string }).patch || null : null); });
        return () => { alive = false; };
    }, [repo, workspaceId, repoRel, selected, changes]);

    const run = async (label: string, op: () => Promise<{ ok: true; value: unknown } | { ok: false; error: string }>): Promise<boolean> => {
        setBusy(true); setRefused(null); setHeld(null); setNotice(null);
        let done = false;
        try { const r = await op(); done = r.ok; if (r.ok) setNotice(label); else if (isChecksWait(r.error) && (label === 'Committed' || label === 'Pushed')) setHeld(r.error); else setRefused(r.error); } finally { setBusy(false); await refresh(); }
        return done;
    };

    if (!repo) return <p className="p-4 text-[13px] text-[var(--fg-3)]">This window has no repository host — the repository lives on the machine that holds the workspace.</p>;
    return (
        <RepoChangesView
            repos={repos} repoRel={repoRel} status={status} selected={selected} diff={diff} busy={busy} error={refused ?? error} notice={notice} draft={draft} tagging={tagging} held={held}
            yes={onTrust ? <TrustNow onTrust={onTrust} gitRuns={gitRuns} after={() => { setNotice(refused === PUSH_WAITS ? 'Trusted. You can push now.' : 'Trusted. You can go on now.'); setRefused(null); setHeld(null); void refresh(); }} /> : null}
            on={{
                pickRepo: (rel) => { setRefused(null); setHeld(null); setRepoRel(rel); setSelected([]); setTagging(undefined); },
                select: setSelected,
                stage: (paths) => void run('Staged', () => repo.call('stage', workspaceId, repoRel, paths)),
                unstage: (paths) => void run('Unstaged', () => repo.call('unstage', workspaceId, repoRel, paths)),
                draft: setDraft,
                commit: () => {
                    const message = draft.message.trim();
                    if (!message) { setRefused('A commit message is required.'); return; }
                    const full = draft.description?.trim() ? `${message}\n\n${draft.description.trim()}` : message;
                    void run('Committed', () => repo.call('commit', workspaceId, repoRel, full)).then((done) => { if (done) setDraft((now) => (now === draft ? { message: '' } : now)); });
                },
                push: () => void run('Pushed', () => repo.call('push', workspaceId, repoRel)),
                pull: () => void run('Pulled', () => repo.call('pull', workspaceId, repoRel)),
                refresh: () => { setRefused(null); setHeld(null); void refresh(); },
                branch: (name) => run(`Switched to ${name}`, () => repo.call('branch', workspaceId, repoRel, name)),
                tagOpen: () => {
                    setTagging(null); setRefused(null);
                    void repo.call('tagOptions', workspaceId, repoRel).then((r) => {
                        if (r.ok) setTagging(r.value as TagOptions); else { setTagging(undefined); setRefused(r.error); }
                    });
                },
                // Refused (Tynn's reason, in the alert): the form stays, so the person can pick another version or fix the name.
                tag: (tag, versionId) => void run(`Tagged ${tag} and pushed it`, () => repo.call('tag', workspaceId, repoRel, tag, versionId)).then((done) => { if (done) setTagging(undefined); }),
                tagCancel: () => setTagging(undefined),
            }}
        />
    );
}
