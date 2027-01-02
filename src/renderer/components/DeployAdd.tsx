import { Button, Callout, Card, Icon, Input, Select } from '@particle-academy/react-fancy';
import { useState, type ReactNode } from 'react';
import { askForBeside, folderWords, repoWords, runsHere, type DeployBridge, type DeployPage, type FoundService, type FreshKind, type PagePlace, type PageFresh, type ServiceKind } from '../../core/deploy-page.js';
import { byContainer, cannotRunIt, stackWords } from '../../core/deploy-stack.js';
import { CLOUD_NAMES } from '../../core/deploy-view.js';
import { formKey } from '../../core/form-drafts.js';
import { useKeptForm } from '../kept-forms.js';
import { usePressing, type Deployment } from '../use-deployment.js';
import { CloudMark } from './CloudMark.js';
import { Env, Pick, useAnswer, WithLinks } from './deploy-parts.js';
import { DeployBeside, usePicked } from './DeployBeside.js';
import { useFields, type Given } from './DeployFields.js';
import { DeployFresh, DeployWorker, useFreshName, useWorkerWords } from './DeployMore.js';
import { DeployVariables, type Setting } from './DeployVariables.js';

/**
 * DEPLOYING A REPOSITORY (Tynn #883; the pictures f2, f2b): what, where, and as which service. It makes a plan and nothing else; the person
 * sees each step with its price before anything is done.
 *
 * WHAT CAN BE PICKED COMES FROM THE PROVIDER: its services, its fields and their choices. What it has no list of is typed.
 * It starts filled in with what the repository says of itself (#882), and all of that can be changed.
 *
 * WHAT IS TYPED stays when the form is left (kept-forms.tsx), but for the settings of the service, which hold passwords.
 */
const MUTED = 'text-xs text-[var(--fg-3)]', NEW = 'new', OTHER = 'other', NOTHING: Given = {}, FRESH: readonly FreshKind[] = ['database', 'cache'];
const KINDS: readonly { readonly kind: ServiceKind; readonly icon: string; readonly says: string }[] = [{ kind: 'web', icon: 'globe', says: 'Site or API' }, { kind: 'worker', icon: 'cog', says: 'Background worker' }, { kind: 'static', icon: 'file-text', says: 'Files only' }];
const Part = ({ title, wide = false, children }: { title: string; /** Its parts are questions of their own. */ wide?: boolean; children: ReactNode }) => <section className={`flex flex-col ${wide ? 'gap-4' : 'gap-2'}`}><h3 className="text-sm font-medium">{title}</h3>{children}</section>;
export interface DeployAddProps { /** The workspace's agent, for what only an agent can prepare. */ ask?: { readonly name: string; run(text: string, label: string): void } | undefined; /** One that is there, to change what it is set to. Absent: a repository is deployed. */ change?: PagePlace | undefined; page: DeployPage; bridge: DeployBridge; workspaceId: string; act: Deployment['act']; touch: boolean; onConnect: () => void; onClose: () => void }
export function DeployAdd({ ask, change, page, bridge, workspaceId, act, touch, onConnect, onClose }: DeployAddProps) {
    const kept = formKey(workspaceId, change ? 'deploy-change' : 'deploy-add', change?.id ?? ''), form = useKeptForm(kept), press = usePressing(act), size = touch ? 'md' : 'sm';
    const reachable = page.repos.filter((r) => r.url !== null), accounts = page.accounts.filter((a) => a.status === 'ok');
    const [repoName, setRepo] = form.field('repo', reachable[0]?.name ?? ''), repo = reachable.find((r) => r.name === repoName) ?? reachable[0];
    const [folder, setFolder] = form.field('folder', ''), [branch, setBranch] = form.field('branch', repo?.branch ?? '');
    const [accountId, setAccount] = form.field('account', accounts[0]?.id ?? ''), account = accounts.find((a) => a.id === (change?.accountId ?? accountId)) ?? (change ? undefined : accounts[0]);
    const [as, setAs] = form.field<string>('as', NEW), [other, setOther] = form.field('other', '');
    const [name, setName] = form.field('name', folderWords(folder).split('/').at(-1) || repo?.name || ''), [environment, setEnvironment] = form.field('environment', 'production');
    // Looked at once a field is left, not at each letter of it.
    const [typing, setTyping] = useState<{ readonly folder: string; readonly branch: string } | null>(null), looked = typing ?? { folder, branch };
    const code = change ? change.repo && { url: change.repo.url, branch: change.repo.branch, folder: change.repo.folder } : repo && looked.branch.trim() !== '' ? { url: repo.url!, branch: looked.branch.trim(), folder: folderWords(looked.folder) || null } : null;
    const look = useAnswer(bridge, workspaceId, code ? { ask: 'stack', repo: code.url, branch: code.branch, folder: code.folder } : null, (a) => ('stack' in a ? a.stack : undefined)), stack = look.state === 'is' ? look.is : null;
    const typed = { onFocus: () => setTyping({ folder, branch }), onBlur: () => setTyping(null) };
    const [kind, setKind] = form.field<ServiceKind>('kind', change?.kind ?? stack?.kind ?? 'web'), [build, setBuild] = form.field('build', ''), [start, setStart] = form.field('start', '');
    // Never kept: they hold passwords.
    const [settings, setSettings] = useState<readonly Setting[]>([]), [more, setMore] = useState(change !== undefined), [picked, setPicked] = usePicked(kept), [besideAsks, setBesideAsks] = useState<readonly string[]>([]);
    const services = useAnswer(bridge, workspaceId, account && !change ? { ask: 'services', accountId: account.id } : null, (a) => ('services' in a ? a : undefined));
    const found = services.state === 'is' ? services.is.services : [], unseen = services.state === 'is' ? services.is.notRead ?? [] : [], here = repo ? found.filter((s) => runsHere(s, repo.url!, folder)) : [], others = found.filter((s) => !here.includes(s));
    const service: FoundService | null = as === NEW ? null : (as === OTHER ? others.find((s) => s.id === other) : here.find((s) => s.id === as)) ?? null, isNew = !change && (as === NEW || (as !== OTHER && service === null)), at = account ? CLOUD_NAMES[account.provider] : '', first = isNew || change?.made === false;
    // One that runs this folder already is only deployed: there is nothing to set.
    const sets = change !== undefined || isNew || as === OTHER, all = { account, size, form: kept, stack: first ? stack : null } as const, provider = page.providers.find((p) => p.provider === account?.provider);
    const site = useFields(bridge, workspaceId, { ...all, words: 'fields', kind: sets ? kind : null, there: !first });
    const beside = useAnswer(bridge, workspaceId, account && sets ? { ask: 'beside', accountId: account.id } : null, (a) => ('makes' in a ? a : undefined));
    const called = change?.name ?? name.trim(), canWork = sets && kind === 'web' && provider?.workers?.can === true, cannot = sets && kind !== 'static' && stack && provider ? cannotRunIt(stack, provider.provider, provider.cannotRun) : null;
    const [works, setWorks] = form.field('works', first && stack !== null && stack.worker !== null), working = canWork && works, [workerName, setWorkerName, command, setCommand] = useWorkerWords(kept, `${called}-queue`, stack?.worker ?? '');
    const worker = useFields(bridge, workspaceId, { ...all, words: 'worker-fields', kind: working ? 'worker' : null, as: { values: site.values, says: 'As the site' }, there: !first });
    const makes = beside.state === 'is' && sets && kind !== 'static' ? FRESH.filter((k) => beside.is.makes.includes(k)) : [], connected = beside.state === 'is' && beside.is.there.some((b) => b.kind === 'database' && picked[b.id] !== undefined);
    const [newDatabase, setNewDatabase] = form.field('new-database', first && stack !== null && stack.database && !connected), [newCache, setNewCache] = form.field('new-cache', false);
    const [databaseName, setDatabaseName] = useFreshName(kept, 'database', `${called}-db`), [cacheName, setCacheName] = useFreshName(kept, 'cache', `${called}-cache`);
    const on = { database: newDatabase && makes.includes('database'), cache: newCache && makes.includes('cache') }, address = (k: FreshKind): Given => { const variable = stack?.variables[k]; return variable ? { variable } : NOTHING; };
    const fresh = {
        database: { on: on.database, onToggle: () => setNewDatabase((was) => !was), name: databaseName, onName: setDatabaseName, fields: useFields(bridge, workspaceId, { ...all, words: 'database-fields', stack: null, kind: on.database ? 'database' : null, typed: address('database') }) },
        cache: { on: on.cache, onToggle: () => setNewCache((was) => !was), name: cacheName, onName: setCacheName, fields: useFields(bridge, workspaceId, { ...all, words: 'cache-fields', stack: null, kind: on.cache ? 'cache' : null, typed: address('cache') }) },
    };
    const made = FRESH.filter((k) => fresh[k].on), ready = [site, worker, ...FRESH.map((k) => fresh[k].fields)].every((f) => f.ready);
    const needed = first ? site.known.filter((f) => f.needed) : [], extra = site.known.filter((f) => !needed.includes(f)), startNeeded = kind === 'worker' && (!change || first);
    const nothing = change?.made === true && Object.keys(picked).length === 0 && settings.every(([n]) => n.trim() === '') && build.trim() === '' && start.trim() === '' && Object.keys(site.values).length === 0 && !working && made.length === 0;
    const missing = [...(change ? [] : [...(repo ? [] : ['Repository']), ...(branch.trim() === '' ? ['Branch'] : []), ...(account ? [] : ['Account']), ...(as === OTHER && service === null ? ['Service'] : []), ...(isNew && name.trim() === '' ? ['Name'] : []), ...(isNew && environment.trim() === '' ? ['Environment'] : [])]),
        ...(first ? site.missing.map((f) => f.label) : []), ...(sets && startNeeded && start.trim() === '' ? ['Start command'] : []),
        ...(working ? [...(command.trim() === '' ? ['Worker command'] : []), ...(workerName.trim() === '' ? ['Worker name'] : []), ...worker.missing.filter((f) => !needed.some((n) => n.field === f.field)).map((f) => `${f.label} (worker)`)] : []),
        ...made.flatMap((k) => [...(fresh[k].name.trim() === '' ? [`Name of the ${k}`] : []), ...fresh[k].fields.missing.map((f) => `${f.label} (new ${k})`)]), ...(sets ? besideAsks : []), ...(settings.some(([n, v]) => n.trim() === '' && v !== '') ? ['Name of a setting'] : [])];
    const send = async (): Promise<void> => {
        if (!account) return;
        const what = {
            kind, fields: sets ? site.values : {},
            build: sets ? build.trim() || null : null, start: sets ? start.trim() || null : null, beside: sets ? Object.entries(picked).map(([id, given]) => ({ id, fields: given })) : [], variables: sets && !provider?.noVariables ? Object.fromEntries(settings.filter(([n]) => n.trim() !== '').map(([n, v]) => [n.trim(), v])) : {},
            ...(working ? { workers: [{ name: workerName.trim(), start: command.trim(), fields: worker.values }] } : {}), ...(made.length > 0 ? { fresh: made.map((k): PageFresh => ({ kind: k, name: fresh[k].name.trim(), fields: fresh[k].fields.values })) } : {}),
        };
        if (!change && !repo) return;
        const done = await press.press('add', change ? { do: 'change', placeId: change.id, change: what } : { do: 'add', place: { ...what,
            accountId: account.id, repo: repo!.url!, branch: branch.trim(), folder: folderWords(folder) || null, serviceId: service?.id ?? null, name: service?.name ?? name.trim(), environment: service?.environment ?? (environment.trim() || 'production'),
        } });
        if (!done?.ok) return;
        form.drop(); setSettings([]);
        if (done.says === undefined) onClose();
    };
    return (
        <Card className="max-w-2xl"><div data-deploy-add="" className="flex flex-col gap-5">
            <div className="flex items-center gap-3"><h2 className="text-[15px] font-medium">{change ? `${change.made ? 'Change' : 'Set up'} ${change.name}${change.environment === null ? '' : `, ${change.environment}`}` : 'Deploy a repository'}</h2><Button type="button" size={touch ? 'md' : 'xs'} variant="ghost" icon="x" aria-label="Close" data-action="close" className="ml-auto" onClick={onClose} /></div>
            {change ? null : <><Part title="What">
                {repo ? (
                    <div className="grid grid-cols-3 gap-3 @max-[680px]:grid-cols-1">
                        <Select size={size} label="Repository" list={reachable.map((r) => ({ value: r.name, label: r.name }))} value={repo.name} onValueChange={setRepo} />
                        <Input size={size} label="Folder" placeholder="The whole repository" value={folder} onValueChange={setFolder} {...typed} /><Input size={size} label="Branch" value={branch} onValueChange={setBranch} {...typed} />
                    </div>
                ) : null}
                {page.reposProblem === null ? null : <p role="alert" className="text-[13px] text-[var(--danger)]">{page.reposProblem}</p>}
                {code ? <p data-deploy-stack="" role="status" className={`flex min-h-5 flex-wrap items-center gap-x-2 ${MUTED}`}>{look.state === 'asking' ? 'Looking at the repository' : look.state === 'no' ? `Genie could not look into it. ${look.reason}` : stackWords(look.is).map((w) => <span key={w}>{w}</span>)}</p> : null}
                {reachable.length === page.repos.length ? null : <p className={MUTED}>{page.repos.filter((r) => r.url === null).map((r) => r.name).join(', ')}: no address a provider could reach.</p>}
            </Part>
            <Part title="Where"><div className="flex flex-wrap gap-2">
                {accounts.map((a) => <Pick key={a.id} on={a === account} touch={touch} data-account={a.id} onPick={() => { setAccount(a.id); setAs(NEW); setPicked({}); for (const of of [site, worker, fresh.database.fields, fresh.cache.fields]) of.empty(); }}><CloudMark of={a.provider} /><span className="flex min-w-0 flex-col"><span className="text-[13px] font-medium">{CLOUD_NAMES[a.provider]}</span><span className={`[overflow-wrap:anywhere] ${MUTED}`}>{a.label}</span></span></Pick>)}
                <Button type="button" size="sm" variant="ghost" icon="plus" className={touch ? 'min-h-12' : 'min-h-10'} data-action="connect" onClick={onConnect}>{accounts.length === 0 ? 'Connect an account' : 'Connect another'}</Button>
            </div></Part></>}
            {sets && kind !== 'static' && stack && provider?.container && byContainer(stack, provider.provider, provider.cannotRun) ? <p data-deploy-container="" className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="info" size="xs" className="mt-0.5 shrink-0" />{provider.container}</p> : null}
            {cannot === null ? null : <Callout color="red" role="alert" icon={<Icon name="circle-alert" size="sm" />}><p data-deploy-cannot="" className="text-[13px] [overflow-wrap:anywhere]">{cannot}</p></Callout>}
            {change && !account ? <p role="alert" className="text-[13px]">Sign in to its account again first.</p> : null}
            {account ? <Part wide title={change ? `At ${at}` : `Service at ${at}`}>
                {change ? null : <div className="flex flex-col gap-1.5">
                    {here.map((s) => <Pick key={s.id} wide on={as === s.id} touch={touch} data-service={s.id} onPick={() => setAs(s.id)}><span className="flex min-w-0 flex-col gap-1"><span className="font-medium [overflow-wrap:anywhere]">{s.name}</span><span className="flex flex-wrap items-center gap-2">{s.environment === null ? null : <Env of={s.environment} />}<span className={MUTED}>Runs this folder now</span></span></span></Pick>)}
                    <Pick wide on={isNew} touch={touch} data-service={NEW} onPick={() => setAs(NEW)}><Icon name="plus" size="sm" /><span className="font-medium">A new one</span></Pick>
                    {services.state === 'asking' ? <p role="status" className={`flex min-h-8 items-center gap-2 ${MUTED}`}><Icon name="loader-circle" size="xs" className="animate-spin" />Looking at what runs there</p>
                        : services.state === 'no' ? <p className="flex flex-wrap items-center gap-2 text-[13px]"><Icon name="circle-help" size="sm" /><span className="min-w-40 flex-1 [overflow-wrap:anywhere]">Genie does not know what runs there. {services.reason}</span><Button type="button" size={size} variant="ghost" icon="refresh-cw" onClick={services.again}>Ask again</Button></p>
                        : others.length === 0 ? null : as === OTHER ? null : <span><Button type="button" size={size} variant="ghost" icon="ellipsis" data-action="other-service" onClick={() => setAs(OTHER)}>Another service</Button></span>}
                    {unseen.map((says) => <p key={says} data-deploy-not-read="" className={`${MUTED} [overflow-wrap:anywhere]`}>{says}</p>)}
                </div>}
                {change || as !== OTHER ? null : <>
                    <Select size={size} label="Another service" list={[{ value: '', label: 'Pick one' }, ...others.map((s) => ({ value: s.id, label: s.environment === null ? s.name : `${s.name}, ${s.environment}` }))]} value={service?.id ?? ''} onValueChange={setOther} />
                    {service && repo ? <Callout color="red" icon={<Icon name="triangle-alert" size="sm" />} data-deploy-replaces={service.id}><p className="text-[13px] [overflow-wrap:anywhere]"><span className="font-medium">This replaces {service.name}{service.environment === null ? '' : ` in ${service.environment}`}.</span> {service.live ? 'It is live there now. ' : ''}After the deploy, {repoWords({ name: repo.name, url: repo.url!, branch, folder: folderWords(folder) || null })} runs in its place.</p>
                        <Button type="button" size={size} className="mt-2" loading={press.busy === 'take'} data-action="take" onClick={() => { void press.press('take', { do: 'take', accountId: account.id, serviceId: service.id }).then((done) => { if (done?.ok) { form.drop(); onClose(); } }); }}>Leave it as it is, only list it</Button></Callout> : null}
                </>}
                {isNew ? <div className="grid grid-cols-2 gap-3 @max-[680px]:grid-cols-1"><Input size={size} label="Name" value={name} onValueChange={setName} /><Input size={size} label="Environment" value={environment} onValueChange={setEnvironment} /></div> : null}
                {sets ? <>
                    {change && change.kind !== null ? null : <div role="group" aria-label="What it is" className="flex flex-wrap gap-2">{KINDS.map((k) => <Pick key={k.kind} on={kind === k.kind} touch={touch} data-kind={k.kind} onPick={() => setKind(k.kind)}><Icon name={k.icon} size="sm" /><span className="text-[13px]">{k.says}</span></Pick>)}</div>}
                    {site.refused === null ? null : <p role="alert" className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--danger)]"><span className="min-w-40 flex-1 [overflow-wrap:anywhere]">{site.refused}</span><Button type="button" size={size} variant="ghost" icon="refresh-cw" loading={site.asking} onClick={site.again}>Ask again</Button></p>}
                    <div aria-busy={site.asking} className="grid grid-cols-2 gap-3 @max-[680px]:grid-cols-1">{needed.map(site.input)}{startNeeded ? <Input size={size} label="Start command" value={start} onValueChange={setStart} /> : null}</div>
                    {canWork ? <DeployWorker on={working} onToggle={() => setWorks((was) => !was)} name={workerName} onName={setWorkerName} start={command} onStart={setCommand} fields={worker} sites={new Set(site.known.filter((f) => f.needed).map((f) => f.field))} more={more} size={size} touch={touch} />
                        : kind === 'web' && stack?.worker && !(provider?.provider === 'vercel' && stack.vercel.worker) && provider?.workers?.can === false ? <p className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="info" size="xs" className="mt-0.5 shrink-0" />{provider.workers.why}</p> : null}
                    <DeployBeside key={account.id} read={beside} at={at} fresh={makes.map((k) => <DeployFresh key={k} kind={k} {...fresh[k]} size={size} touch={touch} />)} files={kind === 'static'} form={kept} onAsks={setBesideAsks} touch={touch}
                        ask={ask ? { name: ask.name, run: (what) => ask.run(askForBeside(what, {
                            name: change?.name ?? (service?.name ?? name.trim()), environment: change ? change.environment : service ? service.environment : environment.trim() || null, at, accountId: account.id, account: account.label, placeId: change?.id ?? null,
                            repo: change ? change.repo : repo ? { url: repo.url!, branch: branch.trim(), folder: folderWords(folder) || null } : null,
                        }, change ? [] : site.known.flatMap((f): [string, string][] => (site.values[f.field] ? [[f.label, site.values[f.field]!]] : []))), 'Prepare a deployment') } : undefined} />
                    {provider?.noVariables ? <p data-deploy-settings="" className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name="info" size="xs" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]"><WithLinks text={provider.variables ?? ''} /></span></p> : <DeployVariables settings={settings} onSettings={setSettings} note={provider?.variables ?? null} touch={touch} />}
                    <div><Button type="button" size={size} variant="ghost" icon={more ? 'chevron-down' : 'chevron-right'} aria-expanded={more} data-action="more" onClick={() => setMore((was) => !was)}>More</Button></div>
                    {more ? <div className="grid grid-cols-2 gap-3 @max-[680px]:grid-cols-1"><Input size={size} label="Build command" placeholder={`As ${at} finds it`} value={build} onValueChange={setBuild} />{startNeeded ? null : <Input size={size} label="Start command, if it needs one" placeholder={`As ${at} finds it`} value={start} onValueChange={setStart} />}{extra.map(site.input)}</div> : null}
                </> : null}
            </Part> : null}
            {press.refused ? <Callout color="red" role="alert" icon={<Icon name="circle-alert" size="sm" />}><p className="text-[13px] [overflow-wrap:anywhere]">{press.refused.reason}</p></Callout> : null}
            {press.says ? <Callout color="blue" role="status" icon={<Icon name="info" size="sm" />}><p className="text-[13px]">{press.says.text}</p></Callout> : null}
            <div className="flex flex-wrap items-center gap-3"><Button type="button" size="md" color="blue" loading={press.busy === 'add'} disabled={missing.length > 0 || nothing || !account || cannot !== null || !ready} data-action="see-plan" onClick={() => { void send(); }}>See the plan</Button><span className={MUTED}>{missing.length > 0 ? `Still needed: ${missing.join(', ')}` : nothing ? 'Change something first. What you leave empty stays as it is.' : 'You see each step and its price first.'}</span></div>
        </div></Card>
    );
}
