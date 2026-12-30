import { Button, Callout, Card, Icon, Input, Select } from '@particle-academy/react-fancy';
import { useEffect, useState, type ReactNode } from 'react';
import { folderWords, repoWords, runsHere, type DeployBridge, type DeployPage, type DeployQuestion, type DeployAnswer, type FoundService, type PageAccount, type PagePlace, type PageChoice, type PageField, type ServiceKind } from '../../core/deploy-page.js';
import { CLOUD_NAMES } from '../../core/deploy-view.js';
import { formKey } from '../../core/form-drafts.js';
import { useKeptForm } from '../kept-forms.js';
import { usePressing, type Deployment } from '../use-deployment.js';
import { CloudMark } from './CloudMark.js';
import { Env } from './deploy-parts.js';
import { DeployVariables, type Setting } from './DeployVariables.js';

/**
 * DEPLOYING A REPOSITORY (Tynn #883; the pictures f2, f2b): what, where, and as which service. It makes a plan and nothing else; the person
 * sees each step with its price before anything is done.
 *
 * WHAT CAN BE PICKED COMES FROM THE PROVIDER: its services, its fields and their choices. What it has no list of is typed. What is typed
 * stays when the form is left (kept-forms.tsx), but for the settings of the service, which hold passwords.
 */
const MUTED = 'text-xs text-[var(--fg-3)]', NEW = 'new', OTHER = 'other', NOTHING: Readonly<Record<string, string>> = {};
const KINDS: readonly { readonly kind: ServiceKind; readonly icon: string; readonly says: string }[] = [{ kind: 'web', icon: 'globe', says: 'Site or API' }, { kind: 'worker', icon: 'cog', says: 'Background worker' }, { kind: 'static', icon: 'file-text', says: 'Files only' }];
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="flex flex-col gap-2"><h3 className="text-sm font-medium">{title}</h3>{children}</section>;
function Pick({ on, wide = false, touch, onPick, children, ...marks }: { on: boolean; wide?: boolean; touch: boolean; onPick: () => void; children: ReactNode; [mark: `data-${string}`]: string }) {
    return <Button type="button" size="sm" aria-pressed={on} labelClassName="contents" onClick={onPick} {...marks} className={`h-auto justify-start gap-2.5 px-3 py-1.5 text-left ${touch ? 'min-h-12' : 'min-h-10'} ${wide ? 'w-full' : ''} ${on ? 'border-[var(--accent)]! ring-1 ring-[var(--accent)]' : ''}`}>{children}{wide ? <Icon name="check" size="sm" className={`ml-auto shrink-0 ${on ? 'text-[var(--accent)]' : 'invisible'}`} /> : null}</Button>;
}

type Asked<T> = { readonly state: 'asking' } | { readonly state: 'no'; readonly reason: string } | { readonly state: 'is'; readonly is: T };
/** One question to the provider. `question` null: there is none. An answer to an older one is dropped. */
function useAnswer<T>(bridge: DeployBridge, workspaceId: string, question: DeployQuestion | null, read: (answer: Extract<DeployAnswer, { ok: true }>) => T | undefined): Asked<T> & { again: () => void } {
    const [asked, setAsked] = useState<Asked<T>>({ state: 'asking' }), [turn, setTurn] = useState(0), key = question === null ? null : JSON.stringify(question);
    useEffect(() => {
        let live = true;
        setAsked({ state: 'asking' });
        if (key !== null) void bridge.ask(workspaceId, JSON.parse(key) as DeployQuestion).catch((error: unknown) => ({ ok: false as const, reason: error instanceof Error ? error.message : String(error) })).then((answer) => {
            if (!live) return;
            const is = answer.ok ? read(answer) : undefined;
            setAsked(is !== undefined ? { state: 'is', is } : { state: 'no', reason: answer.ok ? 'The provider did not say.' : answer.reason });
        });
        return () => { live = false; };
        // `read` only takes the answer apart.
    }, [bridge, workspaceId, key, turn]);
    return { ...asked, again: () => setTurn((n) => n + 1) };
}

export interface DeployAddProps { /** One that is there, to change what it is set to. Absent: a repository is deployed. */ change?: PagePlace | undefined; page: DeployPage; bridge: DeployBridge; workspaceId: string; act: Deployment['act']; touch: boolean; onConnect: () => void; onClose: () => void }
export function DeployAdd({ change, page, bridge, workspaceId, act, touch, onConnect, onClose }: DeployAddProps) {
    const form = useKeptForm(formKey(workspaceId, change ? 'deploy-change' : 'deploy-add', change?.id ?? '')), press = usePressing(act), size = touch ? 'md' : 'sm';
    const reachable = page.repos.filter((r) => r.url !== null), accounts = page.accounts.filter((a) => a.status === 'ok');
    const [repoName, setRepo] = form.field('repo', reachable[0]?.name ?? ''), repo = reachable.find((r) => r.name === repoName) ?? reachable[0];
    const [folder, setFolder] = form.field('folder', ''), [branch, setBranch] = form.field('branch', repo?.branch ?? '');
    const [accountId, setAccount] = form.field('account', accounts[0]?.id ?? ''), account = accounts.find((a) => a.id === (change?.accountId ?? accountId)) ?? (change ? undefined : accounts[0]);
    const [as, setAs] = form.field<string>('as', NEW), [other, setOther] = form.field('other', '');
    const [name, setName] = form.field('name', folderWords(folder).split('/').at(-1) || repo?.name || ''), [environment, setEnvironment] = form.field('environment', 'production');
    const [kind, setKind] = form.field<ServiceKind>('kind', change?.kind ?? 'web'), [fields, setFields] = form.field('fields', NOTHING), [build, setBuild] = form.field('build', ''), [start, setStart] = form.field('start', '');
    // Never kept: they hold passwords.
    const [settings, setSettings] = useState<readonly Setting[]>([]), [more, setMore] = useState(change !== undefined);
    const services = useAnswer(bridge, workspaceId, account && !change ? { ask: 'services', accountId: account.id } : null, (a) => ('services' in a ? a.services : undefined));
    const found = services.state === 'is' ? services.is : [], here = repo ? found.filter((s) => runsHere(s, repo.url!, folder)) : [], others = found.filter((s) => !here.includes(s));
    const service: FoundService | null = as === NEW ? null : (as === OTHER ? others.find((s) => s.id === other) : here.find((s) => s.id === as)) ?? null, isNew = !change && (as === NEW || (as !== OTHER && service === null)), at = account ? CLOUD_NAMES[account.provider] : '';
    // The fields stay while the next answer comes, so nothing is redrawn under the cursor.
    const [known, setKnown] = useState<readonly PageField[]>([]);
    // Only what is picked changes what else there is to pick; a typed number asks nothing anew.
    const picks = Object.fromEntries(known.flatMap((f): [string, string][] => ((f.kind === 'choice' || f.kind === 'yes-no') && fields[f.field] ? [[f.field, fields[f.field]!]] : [])));
    // One that runs this folder already is only deployed: there is nothing to set.
    const sets = change !== undefined || isNew || as === OTHER, asked = useAnswer(bridge, workspaceId, account && sets ? { ask: 'fields', accountId: account.id, kind, picked: picks } : null, (a) => ('fields' in a ? a.fields : undefined));
    useEffect(() => { if (asked.state === 'is') setKnown(asked.is); else if (asked.state === 'no') setKnown([]); }, [asked.state === 'is' ? asked.is : asked.state]);
    useEffect(() => setKnown([]), [account?.id, kind]);
    const needed = isNew ? known.filter((f) => f.needed) : [], extra = known.filter((f) => !needed.includes(f)), startNeeded = kind === 'worker' && !change;
    const nothing = change !== undefined && settings.every(([n]) => n.trim() === '') && build.trim() === '' && start.trim() === '' && known.every((f) => (fields[f.field] ?? '') === '');
    const missing = change ? (settings.some(([n, v]) => n.trim() === '' && v !== '') ? ['Name of a setting'] : []) : [...(repo ? [] : ['Repository']), ...(branch.trim() === '' ? ['Branch'] : []), ...(account ? [] : ['Account']), ...(as === OTHER && service === null ? ['Service'] : []), ...(isNew && name.trim() === '' ? ['Name'] : []), ...(isNew && environment.trim() === '' ? ['Environment'] : []),
        ...needed.filter((f) => (fields[f.field] ?? '').trim() === '').map((f) => f.label), ...(sets && startNeeded && start.trim() === '' ? ['Start command'] : []), ...(settings.some(([n, v]) => n.trim() === '' && v !== '') ? ['Name of a setting'] : [])];
    const put = (field: string, value: string): void => setFields((now) => { const { [field]: _was, ...rest } = now; return value === '' ? rest : { ...rest, [field]: value }; });
    const send = async (): Promise<void> => {
        if (!account) return;
        const what = {
            kind, fields: sets ? Object.fromEntries(known.flatMap((f): [string, string][] => { const v = (fields[f.field] ?? '').trim(); return v === '' ? [] : [[f.field, v]]; })) : {},
            build: sets ? build.trim() || null : null, start: sets ? start.trim() || null : null, variables: sets ? Object.fromEntries(settings.filter(([n]) => n.trim() !== '').map(([n, v]) => [n.trim(), v])) : {},
        };
        if (!change && !repo) return;
        const done = await press.press('add', change ? { do: 'change', placeId: change.id, change: what } : { do: 'add', place: { ...what,
            accountId: account.id, repo: repo!.url!, branch: branch.trim(), folder: folderWords(folder) || null, serviceId: service?.id ?? null, name: service?.name ?? name.trim(), environment: service?.environment ?? (environment.trim() || 'production'),
        } });
        if (!done?.ok) return;
        form.drop(); setSettings([]);
        if (done.says === undefined) onClose();
    };
    const input = (f: PageField) => <Asked key={f.field} field={f} value={fields[f.field] ?? ''} picked={picks} account={account!} bridge={bridge} workspaceId={workspaceId} size={size} onValue={(v) => put(f.field, v)} />;
    return (
        <Card className="max-w-2xl"><div data-deploy-add="" className="flex flex-col gap-5">
            <div className="flex items-center gap-3"><h2 className="text-[15px] font-medium">{change ? `Change ${change.name}${change.environment === null ? '' : `, ${change.environment}`}` : 'Deploy a repository'}</h2><Button type="button" size={touch ? 'md' : 'xs'} variant="ghost" icon="x" aria-label="Close" data-action="close" className="ml-auto" onClick={onClose} /></div>
            {change ? null : <><Part title="What">
                {repo ? (
                    <div className="grid grid-cols-3 gap-3 @max-[680px]:grid-cols-1">
                        <Select size={size} label="Repository" list={reachable.map((r) => ({ value: r.name, label: r.name }))} value={repo.name} onValueChange={setRepo} />
                        <Input size={size} label="Folder" placeholder="The whole repository" value={folder} onValueChange={setFolder} /><Input size={size} label="Branch" value={branch} onValueChange={setBranch} />
                    </div>
                ) : null}
                {reachable.length === page.repos.length ? null : <p className={MUTED}>{page.repos.filter((r) => r.url === null).map((r) => r.name).join(', ')}: no address a provider could reach.</p>}
            </Part>
            <Part title="Where"><div className="flex flex-wrap gap-2">
                {accounts.map((a) => <Pick key={a.id} on={a === account} touch={touch} data-account={a.id} onPick={() => { setAccount(a.id); setAs(NEW); setFields(NOTHING); }}><CloudMark of={a.provider} /><span className="flex min-w-0 flex-col"><span className="text-[13px] font-medium">{CLOUD_NAMES[a.provider]}</span><span className={`[overflow-wrap:anywhere] ${MUTED}`}>{a.label}</span></span></Pick>)}
                <Button type="button" size="sm" variant="ghost" icon="plus" className={touch ? 'min-h-12' : 'min-h-10'} data-action="connect" onClick={onConnect}>{accounts.length === 0 ? 'Connect an account' : 'Connect another'}</Button>
            </div></Part></>}
            {change && !account ? <p role="alert" className="text-[13px]">Sign in to its account again first.</p> : null}
            {account ? <Part title={change ? `At ${at}` : `Service at ${at}`}>
                {change ? null : <div className="flex flex-col gap-1.5">
                    {here.map((s) => <Pick key={s.id} wide on={as === s.id} touch={touch} data-service={s.id} onPick={() => setAs(s.id)}><span className="flex min-w-0 flex-col gap-1"><span className="font-medium [overflow-wrap:anywhere]">{s.name}</span><span className="flex flex-wrap items-center gap-2">{s.environment === null ? null : <Env of={s.environment} />}<span className={MUTED}>Runs this folder now</span></span></span></Pick>)}
                    <Pick wide on={isNew} touch={touch} data-service={NEW} onPick={() => setAs(NEW)}><Icon name="plus" size="sm" /><span className="font-medium">A new one</span></Pick>
                    {services.state === 'asking' ? <p role="status" className={`flex min-h-8 items-center gap-2 ${MUTED}`}><Icon name="loader-circle" size="xs" className="animate-spin" />Looking at what runs there</p>
                        : services.state === 'no' ? <p className="flex flex-wrap items-center gap-2 text-[13px]"><Icon name="circle-help" size="sm" /><span className="min-w-40 flex-1 [overflow-wrap:anywhere]">Genie does not know what runs there. {services.reason}</span><Button type="button" size={size} variant="ghost" icon="refresh-cw" onClick={services.again}>Ask again</Button></p>
                        : others.length === 0 ? null : as === OTHER ? null : <span><Button type="button" size={size} variant="ghost" icon="ellipsis" data-action="other-service" onClick={() => setAs(OTHER)}>Another service</Button></span>}
                </div>}
                {change || as !== OTHER ? null : <>
                    <Select size={size} label="Another service" list={[{ value: '', label: 'Pick one' }, ...others.map((s) => ({ value: s.id, label: s.environment === null ? s.name : `${s.name}, ${s.environment}` }))]} value={service?.id ?? ''} onValueChange={setOther} />
                    {service && repo ? <Callout color="red" icon={<Icon name="triangle-alert" size="sm" />} data-deploy-replaces={service.id}><p className="text-[13px] [overflow-wrap:anywhere]"><span className="font-medium">This replaces {service.name}{service.environment === null ? '' : ` in ${service.environment}`}.</span> {service.live ? 'It is live there now. ' : ''}After the deploy, {repoWords({ name: repo.name, url: repo.url!, branch, folder: folderWords(folder) || null })} runs in its place.</p></Callout> : null}
                </>}
                {isNew ? <div className="grid grid-cols-2 gap-3 @max-[680px]:grid-cols-1"><Input size={size} label="Name" value={name} onValueChange={setName} /><Input size={size} label="Environment" value={environment} onValueChange={setEnvironment} /></div> : null}
                {sets ? <>
                    {change && change.kind !== null ? null : <div role="group" aria-label="What it is" className="flex flex-wrap gap-2">{KINDS.map((k) => <Pick key={k.kind} on={kind === k.kind} touch={touch} data-kind={k.kind} onPick={() => setKind(k.kind)}><Icon name={k.icon} size="sm" /><span className="text-[13px]">{k.says}</span></Pick>)}</div>}
                    {asked.state === 'no' ? <p role="alert" className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--danger)]"><span className="min-w-40 flex-1 [overflow-wrap:anywhere]">{asked.reason}</span><Button type="button" size={size} variant="ghost" icon="refresh-cw" onClick={asked.again}>Ask again</Button></p> : null}
                    <div aria-busy={asked.state === 'asking'} className="grid grid-cols-2 gap-3 @max-[680px]:grid-cols-1">{needed.map(input)}{startNeeded ? <Input size={size} label="Start command" value={start} onValueChange={setStart} /> : null}</div>
                    <DeployVariables settings={settings} onSettings={setSettings} note={page.providers.find((p) => p.provider === account.provider)?.variables ?? null} touch={touch} />
                    <div><Button type="button" size={size} variant="ghost" icon={more ? 'chevron-down' : 'chevron-right'} aria-expanded={more} data-action="more" onClick={() => setMore((was) => !was)}>More</Button></div>
                    {more ? <div className="grid grid-cols-2 gap-3 @max-[680px]:grid-cols-1"><Input size={size} label="Build command" placeholder={`As ${at} finds it`} value={build} onValueChange={setBuild} />{startNeeded ? null : <Input size={size} label="Start command, if it needs one" placeholder={`As ${at} finds it`} value={start} onValueChange={setStart} />}{extra.map(input)}</div> : null}
                </> : null}
            </Part> : null}
            {press.refused ? <Callout color="red" role="alert" icon={<Icon name="circle-alert" size="sm" />}><p className="text-[13px] [overflow-wrap:anywhere]">{press.refused.reason}</p></Callout> : null}
            {press.says ? <Callout color="blue" role="status" icon={<Icon name="info" size="sm" />}><p className="text-[13px]">{press.says.text}</p></Callout> : null}
            <div className="flex flex-wrap items-center gap-3"><Button type="button" size="md" color="blue" loading={press.busy === 'add'} disabled={missing.length > 0 || nothing || !account || (sets && asked.state !== 'is')} data-action="see-plan" onClick={() => { void send(); }}>See the plan</Button><span className={MUTED}>{missing.length > 0 ? `Still needed: ${missing.join(', ')}` : nothing ? 'Change something first. What you leave empty stays as it is.' : 'You see each step and its price first.'}</span></div>
        </div></Card>
    );
}

/** One field of the provider: from its own list where it has one, else typed. */
function Asked({ field: f, value, picked, account, bridge, workspaceId, size, onValue }: { field: PageField; value: string; picked: Readonly<Record<string, string>>; account: PageAccount; bridge: DeployBridge; workspaceId: string; size: 'sm' | 'md'; onValue: (value: string) => void }) {
    const { [f.field]: _mine, ...rest } = picked;
    const list = useAnswer<readonly PageChoice[] | null>(bridge, workspaceId, f.kind === 'choice' ? { ask: 'choices', accountId: account.id, field: f.field, picked: rest } : null, (a) => ('choices' in a ? a.choices : undefined));
    const choices = f.kind === 'yes-no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : list.state === 'is' ? list.is : null, gone = choices !== null && value !== '' && !choices.some((c) => c.value === value);
    // What was picked for another region or size is no choice here: it is asked again.
    useEffect(() => { if (gone) onValue(''); }, [gone]);
    if (f.kind === 'choice' && list.state === 'asking') return <Select size={size} label={f.label} list={[{ value: '', label: 'Asking' }]} value="" disabled onValueChange={() => undefined} />;
    if (choices !== null) return <Select size={size} label={f.label} list={[{ value: '', label: f.needed ? 'Pick one' : 'As it is' }, ...choices]} value={value} onValueChange={onValue} />;
    return <Input size={size} label={f.label} inputMode={f.kind === 'number' ? 'numeric' : undefined} value={value} onValueChange={(to) => onValue(f.kind === 'number' ? to.replace(/[^0-9]/g, '') : to)} {...(list.state === 'no' && f.kind === 'choice' ? { description: `${CLOUD_NAMES[account.provider]} did not give its list. ${list.reason}` } : {})} />;
}
