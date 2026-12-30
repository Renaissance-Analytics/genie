import { PathBrowse } from './HostPathPicker.js';
import { useState } from 'react';
import { formKey } from '../../core/form-drafts.js';
import { useKeptFields, useKeptForm } from '../kept-forms.js';
import { ContainerEnvField } from './ContainerEnvField.js';
import { Button, Input } from '@particle-academy/react-fancy';
import { workspaceLabel } from '../../core/workspace-label.js';
import type { KnowledgeForm, Problem, ServiceForm, SiteFormDefaults, SiteMode } from '../../core/forms.js';
import { exactPin, isExactPin, pickPinned, pinWords } from '../../core/php-versions.js';
import type { FeatureAction } from '../features.js';
import { FormRefused, useSentOnce } from '../typed.js';
import { PROCESS_SCHEDULE_PRESETS } from '../../core/scheduled-task.js';
import { CUSTOM_KINDS, DEFAULT_CUSTOM_NAME, parseEnvLines, SERVICE_CATALOG } from '../../core/services.js';

/**
 * THE FORMS — "Add a site" (and a memory, a service). A flow is drawn on the canvas, not filled in (genie#1204).
 *
 * Defaults are prefilled from disk (core/forms.ts decides them), the hint says what Genie will do,
 * and every problem is shown beside its field at once — the person fixes the form in one pass.
 * Submit and Cancel are the only ways out. These are plain controlled-by-default forms rendered
 * server-side in tests, so they read their values from the DOM on submit rather than from state.
 */

function ProblemLine({ field, problems }: { field: string; problems: readonly Problem[] }) {
    const mine = problems.filter((p) => p.field === field);
    if (mine.length === 0) return null;
    return (
        <div data-problem={field} className="mt-1 text-xs text-[var(--danger)]">
            {mine.map((p) => <div key={p.message}>{p.message}</div>)}
        </div>
    );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{label}</span>
            {children}
        </label>
    );
}

export interface AddSiteFormProps {
    readonly defaults: SiteFormDefaults;
    readonly existingHosts: readonly string[];
    readonly problems: readonly Problem[];
    readonly onSubmit: (form: { name: string; mode: SiteMode; command: string; hostPort: number | null; root: string | null; spa: boolean; phpVersion: string | null }) => unknown;
    readonly onCancel: () => void;
    /** The PHP versions Genie manages here (newest first) — a php site may be pinned to one; none = the PHP on your PATH. */
    readonly phpVersions?: readonly string[];
    /** The same form edits a site (`edit-site`, "Save") — one set of fields, one validation, for Add and Edit. */
    readonly formId?: 'add-site' | 'edit-site';
    readonly submitLabel?: string;
    /** The folder the root is relative to (the site's repo) — Browse picks inside it (Tynn #835); absent = typed only. */
    readonly root?: string | undefined;
    /** Whose form it is, for what is typed in it and not sent: its workspace, and the folder or the site it is about. */
    readonly keptAs?: { readonly workspaceId: string; readonly record: string };
}

export function AddSiteForm({ defaults, problems, onSubmit, onCancel, phpVersions = [], formId = 'add-site', submitLabel = 'Add site', root, keptAs }: AddSiteFormProps) {
    const kept = useKeptForm(formKey(keptAs?.workspaceId ?? '', formId, keptAs?.record ?? '')), { start, onChange, sends } = useKeptFields(kept);
    const { busy, refused, submit } = useSentOnce(sends(onSubmit));
    // An Edit opens on the site's pin; a pin to a version not installed here is shown as that, never swapped.
    const pinned = defaults.phpVersion ?? '';
    const runs = pinned === '' ? undefined : pickPinned(phpVersions.map((version) => ({ version, dir: '' })), pinned)?.version;
    return (
        <form
            data-form={formId}
            className="flex flex-col gap-4 p-5"
            onChange={onChange}
            onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const port = String(data.get('hostPort') ?? '').trim();
                submit({
                    name: String(data.get('name') ?? ''),
                    mode: (String(data.get('mode') ?? 'proxy') as SiteMode),
                    command: String(data.get('command') ?? ''),
                    hostPort: port === '' ? null : Number(port),
                    root: String(data.get('root') ?? '') || null,
                    spa: data.get('spa') === 'on',
                    phpVersion: String(data.get('phpVersion') ?? '') || null,
                });
            }}
        >
            <p className="text-sm text-[var(--fg-3)]">{defaults.hint}</p>
            <Row label="Name">
                <Input name="name" defaultValue={start('name', defaults.name)} placeholder="web.acme" />
                <ProblemLine field="name" problems={problems} />
            </Row>
            <Row label="Serve mode">
                <select name="mode" defaultValue={start<string>('mode', defaults.mode)} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
                    <option value="proxy">proxy — the repo’s own dev server, or a port you run</option>
                    <option value="static">static — a built directory</option>
                    <option value="php">php — public/ behind a FastCGI worker</option>
                </select>
            </Row>
            <Row label="Dev server command ({port} is the free port Genie picks)">
                <Input name="command" defaultValue={start('command', defaults.devServer?.command ?? '')} placeholder="npm run dev -- --port {port}" />
            </Row>
            <Row label="Or a port you already run on">
                <Input name="hostPort" type="number" defaultValue={start('hostPort', defaults.hostPort === null ? '' : String(defaults.hostPort))} placeholder="5173" />
                <ProblemLine field="hostPort" problems={problems} />
            </Row>
            <Row label="Root (static: the built directory; php: public)">
                <Input name="root" defaultValue={start('root', defaults.root ?? '')} placeholder="dist" />
                <PathBrowse name="root" root={root ?? null} />
                <ProblemLine field="root" problems={problems} />
            </Row>
            <Row label="PHP version (php sites)">
                <select name="phpVersion" data-php-version-select="" defaultValue={start('phpVersion', pinned)} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
                    <option value="">The PHP on your PATH</option>
                    {phpVersions.map((v) => <option key={v} value={v}>PHP {v} — managed by Genie</option>)}
                    {/* Held to one patch (Tynn #1237): it gets no later security fix, and Genie keeps that patch for it. */}
                    {phpVersions.map((v) => <option key={exactPin(v)} value={exactPin(v)}>{`PHP ${v} — exactly this patch, never updated`}</option>)}
                    {/* A pin to a version that is not installed stays visible as what it is, never silently swapped. */}
                    {/* A LINE pin (`8.4`, Genie 1's shape) runs the newest managed 8.4.x — say so rather than "not installed". */}
                    {pinned && !phpVersions.includes(pinned) && !(isExactPin(pinned) && runs) ? <option value={pinned}>{!runs ? `PHP ${pinWords(pinned)} — not installed` : runs.startsWith(`${pinned}.`) ? `PHP ${pinned} — the newest ${pinned} Genie manages` : `PHP ${pinned} — runs ${runs}`}</option> : null}
                </select>
                {phpVersions.length > 0 ? <span data-php-version-help="" className="text-xs text-[var(--fg-3)]">A version moves to the newer patches of its line when Genie updates it. “Exactly this patch” stays on that one, gets no security fixes, and Genie keeps it for this site.</span> : null}
                <ProblemLine field="phpVersion" problems={problems} />
            </Row>
            <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="spa" defaultChecked={start('spa', defaults.spa)} />
                Single-page app — serve index.html for unknown paths
            </label>
            <FormRefused reason={refused} />
            <div className="flex gap-2">
                <Button size="xs" color="blue" type="submit" loading={busy} disabled={busy} className="rounded-lg px-3 py-1.5 text-sm">{submitLabel}</Button>
                <Button size="xs" type="button" onClick={() => { kept.drop(); onCancel(); }} className="rounded-lg border border-[var(--border-1)] px-3 py-1.5 text-sm">Cancel</Button>
            </div>
        </form>
    );
}

export interface AddServiceFormProps {
    readonly defaults: ServiceForm;
    readonly problems: readonly Problem[];
    /** The driver's answer when the image is not on this machine: the person pulls it, or cancels. */
    readonly consent: { image: string; note: string; form: ServiceForm } | null;
    /** The workspace's name as a person reads it; the id is shown only when no name was given. */
    readonly workspaceName?: string | undefined;
    readonly onSubmit: (form: ServiceForm, consent: boolean) => unknown;
    readonly onCancel: () => void;
}

/**
 * "Add an engine". A pull is a download the person should know about, so when the driver asks for
 * consent the form shows the note, names the image, and the pull is its OWN labelled submit — the
 * plain "Add engine" never pulls.
 */
export function AddServiceForm({ defaults, problems, consent, workspaceName, onSubmit, onCancel }: AddServiceFormProps) {
    const kept = useKeptForm(formKey(defaults.workspaceId, 'add-service')), { start, onChange, sends } = useKeptFields(kept);
    const { busy, refused, submit } = useSentOnce(sends(onSubmit));
    // Which engine is picked decides which fields there are: a custom image has no version, and needs its image and port.
    const [engine, setEngine] = useState(() => start('engine', defaults.engine));
    const custom = engine === 'custom';
    // An engine that is never shared (Redis, the owner's D2): the choice is not offered, and the form says why.
    const onlyDedicated = SERVICE_CATALOG.find((d) => d.engine === engine)?.sharing === 'dedicated-only';
    // An engine that is only ever shared (Mailpit since Genie Mail, WebSockets, S3): "Dedicated" is not offered either.
    const onlyShared = SERVICE_CATALOG.find((d) => d.engine === engine)?.sharing === 'shared-only';
    // An engine with variants (postgres → pgvector) offers them; the engine's own image is the first choice.
    const variants = Object.entries(SERVICE_CATALOG.find((d) => d.engine === engine)?.variants ?? {});
    return (
        <form
            data-form="add-service"
            className="flex flex-col gap-4 p-5"
            onChange={onChange}
            onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const pull = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'pull';
                const picked = String(data.get('engine') ?? '');
                const port = String(data.get('port') ?? '').trim();
                const variant = String(data.get('variant') ?? '').trim();
                const kind = String(data.get('kind') ?? '').trim();
                submit(
                    {
                        workspaceId: defaults.workspaceId,
                        engine: picked,
                        major: String(data.get('major') ?? '').trim(),
                        scope: data.get('scope') === 'shared' ? 'shared' : 'dedicated',
                        ...(picked !== 'custom' && variant !== '' ? { variant } : {}),
                        ...(picked === 'custom'
                            ? {
                                custom: {
                                    name: String(data.get('name') ?? '').trim() || DEFAULT_CUSTOM_NAME,
                                    image: String(data.get('image') ?? '').trim(),
                                    port: port === '' ? null : Number(port),
                                    env: parseEnvLines(String(data.get('env') ?? '')),
                                    ...(kind !== '' ? { kind } : {}),
                                },
                            }
                            : {}),
                    },
                    pull,
                );
            }}
        >
            <p className="text-sm text-[var(--fg-3)]">An engine in a container on this machine, reached over 127.0.0.1 on a port Genie picks. Its credentials go into the workspace’s environment.</p>
            <Row label="Engine">
                <select name="engine" defaultValue={start('engine', defaults.engine)} onChange={(e) => setEngine(e.currentTarget.value)} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
                    {SERVICE_CATALOG.filter((d) => !d.adoptOnly).map((d) => (
                        <option key={d.engine} value={d.engine}>
                            {d.engine} — {d.custom ? 'an image you name, dedicated to this workspace' : d.sharing === 'shared-only' ? 'shared, one per workstation' : `versions ${d.majors.join(', ')}`}
                        </option>
                    ))}
                </select>
                <ProblemLine field="engine" problems={problems} />
            </Row>
            {custom ? (
                <div data-custom-fields className="flex flex-col gap-4">
                    <Row label="Image">
                        <Input name="image" defaultValue={start('image', defaults.custom?.image ?? '')} placeholder="registry.example/team/app:1" />
                        <ProblemLine field="image" problems={problems} />
                    </Row>
                    <Row label="Port it listens on (inside its container)">
                        <Input name="port" type="number" defaultValue={start('port', defaults.custom?.port != null ? String(defaults.custom.port) : '')} placeholder="8080" />
                        <ProblemLine field="port" problems={problems} />
                    </Row>
                    <Row label="Name">
                        <Input name="name" defaultValue={start('name', defaults.custom?.name ?? DEFAULT_CUSTOM_NAME)} />
                        <ProblemLine field="name" problems={problems} />
                    </Row>
                    <Row label="Environment (NAME=value, one per line) — the container gets it, and so does the workspace">
                        <ContainerEnvField env={defaults.custom?.env ?? {}} />
                        <ProblemLine field="env" problems={problems} />
                    </Row>
                    <Row label="It is a… (the workspace then gets that engine’s variables from it, with its live port and the credentials in its environment)">
                        <select name="kind" data-custom-kind defaultValue={start<string>('kind', defaults.custom?.kind ?? '')} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
                            <option value="">something else — only GENIE_SERVICE_CUSTOM_* and its own environment</option>
                            {CUSTOM_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                        </select>
                        <ProblemLine field="kind" problems={problems} />
                    </Row>
                </div>
            ) : (
                <>
                    <Row label="Version (major)">
                        <Input name="major" defaultValue={start('major', defaults.major)} placeholder="17" />
                        <ProblemLine field="major" problems={problems} />
                    </Row>
                    {variants.length > 0 ? (
                        <Row label="Image">
                            <select name="variant" data-service-variant defaultValue={start('variant', defaults.variant ?? '')} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
                                <option value="">{engine} — the official image</option>
                                {variants.map(([name, v]) => <option key={name} value={name}>{name} — {v.summary}</option>)}
                            </select>
                            <ProblemLine field="variant" problems={problems} />
                        </Row>
                    ) : null}
                </>
            )}
            <fieldset className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Scope</span>
                <label className="flex items-center gap-2">
                    <input type="radio" name="scope" value="dedicated" defaultChecked={(defaults.scope === 'dedicated' && !onlyShared) || onlyDedicated} disabled={onlyShared} />
                    Dedicated to {workspaceName ?? defaults.workspaceId} — its own data and port
                </label>
                <label className="flex items-center gap-2">
                    <input type="radio" name="scope" value="shared" defaultChecked={(defaults.scope === 'shared' && !onlyDedicated) || onlyShared} disabled={onlyDedicated} />
                    Shared — one per workstation, every workspace reaches it
                </label>
                {onlyShared ? <span data-shared-only="" className="text-xs text-[var(--fg-3)]">{engine} is shared by every workspace{SERVICE_CATALOG.find((d) => d.engine === engine)?.sharedBecause ? `: ${SERVICE_CATALOG.find((d) => d.engine === engine)?.sharedBecause}` : ''}.</span> : null}
                {onlyDedicated && !custom ? <span data-dedicated-only="" className="text-xs text-[var(--fg-3)]">{engine} is always its own: {SERVICE_CATALOG.find((d) => d.engine === engine)?.dedicatedBecause}.</span> : null}
                <ProblemLine field="scope" problems={problems} />
            </fieldset>
            {consent ? (
                <div data-consent className="rounded-xl border border-[var(--warning)] p-3 text-sm">
                    <p>{consent.note}</p>
                    <Button size="xs" color="blue" type="submit" name="consent" value="pull" loading={busy} disabled={busy} className="mt-2 rounded-lg px-3 py-1.5 text-sm">
                        Pull {consent.image} and add
                    </Button>
                </div>
            ) : null}
            <FormRefused reason={refused} />
            <div className="flex gap-2">
                <Button size="xs" color="blue" type="submit" value="add" loading={busy && !consent} disabled={busy} className="rounded-lg px-3 py-1.5 text-sm">Add engine</Button>
                <Button size="xs" type="button" onClick={() => { kept.drop(); onCancel(); }} className="rounded-lg border border-[var(--border-1)] px-3 py-1.5 text-sm">Cancel</Button>
            </div>
        </form>
    );
}

export interface AddKnowledgeFormProps {
    readonly defaults: KnowledgeForm;
    readonly problems: readonly Problem[];
    /** Where a memory can file besides this machine. */
    readonly workspaces: readonly { id: string; path: string; name?: string | undefined }[];
    readonly onSubmit: (form: KnowledgeForm) => unknown;
    readonly onCancel: () => void;
}

const KNOWLEDGE_CLASSES: ReadonlyArray<{ value: KnowledgeForm['class']; label: string }> = [
    { value: 'knowledge', label: 'knowledge — a fact about the world or the code' },
    { value: 'procedural', label: 'procedural — how to do something here' },
    { value: 'episodic', label: 'episodic — what happened, when' },
    { value: 'profile', label: 'profile — about a person or an agent' },
];

const scopeTag = (s: KnowledgeForm['scope']): string => (s.kind === 'system' ? 'system' : `workspace:${s.id}`);
const scopeOf = (tag: string): KnowledgeForm['scope'] => (tag.startsWith('workspace:') ? { kind: 'workspace', id: tag.slice('workspace:'.length) } : { kind: 'system' });

/** "Add a memory". `[[wikilinks]]` in the body become edges; the surface reports the ones that did not resolve. */
export function AddKnowledgeForm({ defaults, problems, workspaces, onSubmit, onCancel }: AddKnowledgeFormProps) {
    const { busy, refused, submit } = useSentOnce(onSubmit);
    return (
        <form
            data-form="add-memory"
            className="flex flex-col gap-4 p-5"
            onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                submit({
                    title: String(data.get('title') ?? ''),
                    body: String(data.get('body') ?? ''),
                    class: (String(data.get('class') ?? 'knowledge') as KnowledgeForm['class']),
                    scope: scopeOf(String(data.get('scope') ?? 'system')),
                });
            }}
        >
            <p className="text-sm text-[var(--fg-3)]">A memory agents and you can find later. Link other memories with [[their title]].</p>
            <Row label="Title">
                <Input name="title" defaultValue={defaults.title} placeholder="Caddy replace breaks h2 websockets" />
                <ProblemLine field="title" problems={problems} />
            </Row>
            <Row label="Body">
                <textarea name="body" defaultValue={defaults.body} rows={6} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 font-mono text-sm" />
            </Row>
            <Row label="Class">
                <select name="class" defaultValue={defaults.class} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
                    {KNOWLEDGE_CLASSES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
            </Row>
            <Row label="Where it files">
                <select name="scope" defaultValue={scopeTag(defaults.scope)} className="rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm">
                    <option value="system">This machine — every workspace’s agents can find it</option>
                    {workspaces.map((w) => <option key={w.id} value={`workspace:${w.id}`}>{workspaceLabel(workspaces, w.id)} — this workspace only</option>)}
                </select>
            </Row>
            <FormRefused reason={refused} />
            <div className="flex gap-2">
                <Button size="xs" color="blue" type="submit" loading={busy} disabled={busy} className="rounded-lg px-3 py-1.5 text-sm">Add memory</Button>
                <Button size="xs" type="button" onClick={onCancel} className="rounded-lg border border-[var(--border-1)] px-3 py-1.5 text-sm">Cancel</Button>
            </div>
        </form>
    );
}

type CreateProcess = Extract<FeatureAction, { kind: 'hosting.createProcess' }>;

/**
 * "Add process" — a process Genie keeps running, or runs on a schedule (Tynn #708). A form of labelled fields, opened from
 * the Processes tab's Add process button in a modal. It reads its values from the DOM on submit, like the other forms here.
 */
export function AddProcessForm({ workspaces, onSubmit, onCancel, busy = false, refused = null }: {
    readonly workspaces: readonly { id: string; path: string; name?: string | undefined }[];
    readonly onSubmit: (action: CreateProcess) => unknown;
    readonly onCancel: () => void;
    /** The host is asked. */
    readonly busy?: boolean;
    /** Why the host said no. */
    readonly refused?: string | null;
}) {
    const field = 'rounded-md border border-[var(--border-1)] bg-[var(--bg-1)] px-2 py-1 text-sm';
    const kept = useKeptForm(formKey(workspaces.length === 1 ? workspaces[0]!.id : '', 'add-process')), { start, onChange, sends } = useKeptFields(kept);
    return (
        <form
            data-form="add-process"
            className="flex flex-col gap-4"
            onChange={onChange}
            onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const w = workspaces.find((x) => x.id === String(f.get('workspace') ?? '')) ?? workspaces[0];
                if (!w) return;
                const folder = String(f.get('folder') ?? '').trim();
                // A schedule makes it a SCHEDULED TASK (genie#1204, Genie 1's form): a preset, or a typed expression.
                const preset = String(f.get('schedule') ?? '');
                const schedule = (preset === 'custom' ? String(f.get('scheduleCustom') ?? '') : preset).trim();
                void sends(onSubmit)({
                    kind: 'hosting.createProcess',
                    workspaceId: w.id,
                    workspacePath: w.path,
                    name: String(f.get('name') ?? ''),
                    command: String(f.get('command') ?? ''),
                    ...(folder ? { folder } : {}),
                    restart: String(f.get('restart') ?? 'on-failure') as 'never' | 'on-failure' | 'always',
                    ...(schedule ? { schedule } : {}),
                });
            }}
        >
            {workspaces.length === 0 ? (
                <p className="text-sm text-[var(--fg-3)]">Add a workspace first.</p>
            ) : workspaces.length === 1 ? (
                <input type="hidden" name="workspace" value={workspaces[0]!.id} />
            ) : (
                <Row label="Workspace">
                    <select name="workspace" defaultValue={start('workspace', workspaces[0]!.id)} className={field}>
                        {workspaces.map((w) => <option key={w.id} value={w.id}>{workspaceLabel(workspaces, w.id)}</option>)}
                    </select>
                </Row>
            )}
            <Row label="Name"><Input name="name" required defaultValue={start('name', '')} placeholder="queue worker" /></Row>
            <Row label="Command"><Input name="command" required defaultValue={start('command', '')} placeholder="php artisan queue:work" /></Row>
            <Row label="Folder (optional)">
                <span className="flex items-center gap-2">
                    <Input name="folder" defaultValue={start('folder', '')} placeholder="a folder in the workspace" />
                    <PathBrowse name="folder" root={() => { const chosen = (document.querySelector('[data-form="add-process"] [name="workspace"]') as HTMLInputElement | HTMLSelectElement | null)?.value ?? workspaces[0]?.id; return workspaces.find((w) => w.id === chosen)?.path ?? null; }} />
                </span>
            </Row>
            <Row label="Restart">
                <select name="restart" defaultValue={start('restart', 'on-failure')} className={field}>
                    <option value="on-failure">Restart on failure</option>
                    <option value="always">Always restart</option>
                    <option value="never">Never restart</option>
                </select>
            </Row>
            <Row label="Schedule">
                <select name="schedule" defaultValue={start('schedule', '')} className={field}>
                    {PROCESS_SCHEDULE_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
            </Row>
            <Row label="Custom schedule (cron, when Schedule is custom)"><Input name="scheduleCustom" defaultValue={start('scheduleCustom', '')} placeholder="0 3 * * *" /></Row>
            <FormRefused reason={refused} />
            <div className="flex justify-end gap-2">
                <Button type="button" onClick={() => { kept.drop(); onCancel(); }}>Cancel</Button>
                <Button type="submit" color="blue" loading={busy} disabled={busy || workspaces.length === 0}>Add process</Button>
            </div>
        </form>
    );
}
