import { Badge, Button, Callout, Card, Checkbox, Icon, Input } from '@particle-academy/react-fancy';
import { useEffect, useState, type ReactNode } from 'react';
import { ACCESS_WORDS, CAPABILITY_WORDS, type Capability, type ConnectHow } from '../../core/deploy-account.js';
import type { DeployPage, PageAccount, PageWay } from '../../core/deploy-page.js';
import { CLOUD_NAMES, type CloudName } from '../../core/deploy-view.js';
import { endOfDay, givenDay } from '../day.js';
import { usePressing, type Deployment } from '../use-deployment.js';
import { CloudMark } from './CloudMark.js';
import { ProviderPicks } from './deploy-parts.js';

/**
 * CONNECTING A CLOUD ACCOUNT (Tynn #872, #883; the pictures c0 to c4): how to sign in, then what that allows and which workspaces may use it.
 *
 * A KEY IS IN ITS FIELD AND IN THE ONE CALL THAT BRINGS IT TO THE HOST, and in no other state of this window; the field is empty again as
 * soon as it is sent. No page of this window shows one, and nobody is asked for one in a chat.
 */
const LINE = 'border-[var(--border-1)]', MUTED = 'text-xs text-[var(--fg-3)]';
const ICON: Readonly<Record<Capability, string>> = { read: 'eye', costs: 'activity', deploy: 'rocket', provision: 'plus', destroy: 'trash-2' };
const Fact = ({ icon, children }: { icon: string; children: ReactNode }) => <p className="flex items-start gap-2 text-[13px] text-[var(--fg-2)]"><Icon name={icon} size="xs" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{children}</span></p>;

/** The workspaces of this Genie, each with a box. `here`: the one it is asked in, which has it in any case. */
export function WorkspacePicks({ workspaces, picked, onPick, here, touch }: { workspaces: DeployPage['workspaces']; picked: readonly string[]; onPick: (ids: readonly string[]) => void; here?: string; touch: boolean }) {
    const all = here === undefined ? workspaces : [...workspaces.filter((w) => w.id === here), ...workspaces.filter((w) => w.id !== here)];
    return (
        <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Which workspaces may use it?</h3>
            <div data-deploy-workspaces="" className={`flex max-h-72 flex-col divide-y divide-[var(--border-1)] overflow-y-auto rounded-md border ${LINE}`}>
                {all.map((w) => <div key={w.id} className={`flex shrink-0 items-center gap-3 px-3 ${touch ? 'min-h-12' : 'min-h-11'}`}><Checkbox size={touch ? 'md' : 'sm'} label={w.name} checked={w.id === here || picked.includes(w.id)} disabled={w.id === here} onCheckedChange={(on) => onPick(on ? [...picked, w.id] : picked.filter((id) => id !== w.id))} />{w.id === here ? <span className={MUTED}>this one</span> : null}</div>)}
            </div>
            <p className={MUTED}>Genie offers it only there.</p>
        </div>
    );
}

export interface DeployConnectProps { page: DeployPage; here: boolean; workspaceId: string; act: Deployment['act']; start: CloudName | null; how?: ConnectHow | undefined; touch: boolean; onClose: () => void }
export function DeployConnect({ page, here, workspaceId, act, start, how: first, touch, onClose }: DeployConnectProps) {
    const press = usePressing(act), [provider, pick] = useState(start), [how, setHow] = useState<ConnectHow | null>(first ?? null), [accountId, setAccount] = useState<string | null>(null);
    // An answer of the browser counts only when this form asked for it: an older one is somebody else's.
    const [asked, setAsked] = useState(page.connecting?.state === 'waiting'), said = asked ? page.connecting : null;
    useEffect(() => { if (said?.state === 'waiting') pick(said.provider); if (said?.state === 'done') setAccount(said.accountId); }, [said]);
    const ways = page.providers.find((p) => p.provider === provider)?.ways ?? [], way = ways.find((w) => w.how === how) ?? ways[0], waits = said?.state === 'waiting', account = page.accounts.find((a) => a.id === accountId);
    const close = (): void => { if (waits) void act({ do: 'stop-connecting' }); onClose(); };
    const frame = (step: string | null, children: ReactNode) => (
        <Card className="max-w-2xl"><div data-deploy-connect={provider ?? ''} className="flex flex-col gap-4">
            <div className="flex items-center gap-3">{provider === null ? null : <CloudMark of={provider} big />}<div className="min-w-0"><h2 className="text-[15px] font-medium">Connect {provider === null ? 'an account' : CLOUD_NAMES[provider]}</h2>{step === null ? null : <p className={MUTED}>{step}</p>}</div><Button type="button" size={touch ? 'md' : 'xs'} variant="ghost" icon="x" aria-label="Close" data-action="close" className="ml-auto self-start" onClick={close} /></div>
            {children}
        </div></Card>
    );
    if (account) return frame('Step 2 of 2', <Connected key={account.id} account={account} page={page} workspaceId={workspaceId} act={act} touch={touch} onClose={onClose} />);
    if (provider === null) return frame(null, <ProviderPicks page={page} touch={touch} onPick={pick} />);
    const refused = press.refused?.reason ?? (said?.state === 'failed' ? said.reason : null);
    return frame('Step 1 of 2', <>
        {ways.length < 2 ? null : (
            <div role="group" aria-label="How to connect" className="flex flex-wrap gap-2">{ways.map((w, i) => <Button key={w.how} type="button" size={touch ? 'md' : 'sm'} icon={w.how === 'key' ? 'key-round' : 'log-in'} aria-pressed={w === way} disabled={waits || press.busy !== null} data-way={w.how} onClick={() => { press.putAway(); setAsked(false); setHow(w.how); }} className={w === way ? 'border-[var(--accent)]! ring-1 ring-[var(--accent)]' : ''}>{w.how === 'key' ? 'With a key' : 'Sign in'}{i === 0 ? <Badge size="sm" variant="soft" color="green" className="ml-2">Recommended</Badge> : null}</Button>)}</div>
        )}
        {way === undefined ? <p className="text-[13px]">Genie cannot connect {CLOUD_NAMES[provider]} yet.</p> : way.how === 'key'
            ? <WithKey key={provider} way={way} at={CLOUD_NAMES[provider]} touch={touch} busy={press.busy !== null} onSend={async (key, expiresAt) => { const done = await press.press('connect', { do: 'connect', provider, how: 'key', key, ...(expiresAt === '' ? {} : { expiresAt }), workspaces: [workspaceId] }); if (done?.ok && done.accountId !== undefined) setAccount(done.accountId); }} />
            : <>
                <Fact icon="shield-check">{way.allows}</Fact>
                <Fact icon="monitor">Kept in this machine’s keychain. Genie gives it to no agent.</Fact>
                {here ? (
                    <div className="flex flex-wrap items-center gap-3">
                        <Button type="button" size="md" color="blue" iconTrailing="external-link" loading={waits || press.busy === 'connect'} data-action="sign-in" onClick={() => { setAsked(false); void press.press('connect', { do: 'connect', provider, how: way.how, workspaces: [workspaceId] }).then((done) => { if (done?.ok) setAsked(true); }); }}>Sign in at {CLOUD_NAMES[provider]}</Button>
                        {waits ? <><span role="status" className="text-[13px] text-[var(--fg-2)]">Say yes in your browser.</span><Button type="button" size="sm" variant="ghost" data-action="stop" onClick={() => { setAsked(false); void act({ do: 'stop-connecting' }); }}>Stop</Button></> : null}
                    </div>
                ) : <p data-deploy-elsewhere="" className="flex items-center gap-2 text-sm font-medium"><Icon name="monitor" size="sm" />Connect {CLOUD_NAMES[provider]} in Genie on a computer.</p>}
            </>}
        {refused === null || waits ? null : <Callout color="red" role="alert" icon={<Icon name="circle-alert" size="sm" />}><p className="text-[13px] [overflow-wrap:anywhere]">{refused}</p></Callout>}
    </>);
}

function WithKey({ way, at, touch, busy, onSend }: { way: Extract<PageWay, { how: 'key' }>; at: string; touch: boolean; busy: boolean; onSend: (key: string, expiresAt: string) => Promise<void> }) {
    const [key, setKey] = useState(''), [ends, setEnds] = useState(''), size = touch ? 'md' : 'sm';
    const send = (): void => { if (busy || key.trim() === '') return; const once = key; setKey(''); void onSend(once, ends === '' ? '' : endOfDay(ends)); };
    return (
        <form className="flex flex-col gap-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <Fact icon="shield-check">{way.allows}</Fact>
            <ol className="flex flex-col gap-3 text-sm">
                <li className="flex flex-wrap items-center gap-3"><span className={MUTED}>1</span><span className="min-w-52 flex-1">Make the key at {at}</span><Button type="button" size={size} href={way.pageUrl} target="_blank" rel="noreferrer" iconTrailing="external-link">Open the page</Button>
                    {way.scopes.length === 0 ? null : <ul className={`flex w-full flex-col gap-1 rounded-md border px-3 py-2 text-[13px] ${LINE}`}>{way.scopes.map((scope) => <li key={scope} className="flex items-start gap-2"><Icon name="check" size="xs" className="mt-0.5 shrink-0" /><span className="[overflow-wrap:anywhere]">{scope}</span></li>)}</ul>}</li>
                <li className="flex flex-wrap items-end gap-3"><span className={`self-center ${MUTED}`}>2</span><span className="min-w-52 flex-1"><Input size={size} type="password" label="Key" placeholder="Paste the key here" autoComplete="off" spellCheck={false} value={key} onValueChange={setKey} /></span>
                    <label className="flex flex-col gap-1.5 text-sm font-medium">Ends on<input type="date" name="key-ends" value={ends} onChange={(e) => setEnds(e.target.value)} className={`rounded-md border bg-[var(--bg-0)] px-2 text-sm font-normal ${touch ? 'h-10' : 'h-8'} ${LINE}`} /></label>
                    <Button type="submit" size={size} color="blue" loading={busy} disabled={key.trim() === '' && !busy} data-action="connect-key">Connect</Button></li>
            </ol>
            <Fact icon="monitor">Kept in this machine’s keychain. Genie gives it to no agent. Never paste it in a chat.</Fact>
        </form>
    );
}

/** What was connected: what it allows, in words, and where it may be used. */
function Connected({ account, page, workspaceId, act, touch, onClose }: { account: PageAccount; page: DeployPage; workspaceId: string; act: Deployment['act']; touch: boolean; onClose: () => void }) {
    const press = usePressing(act), [picked, pick] = useState<readonly string[]>([...new Set([workspaceId, ...account.workspaces])]), what = account.how === 'key' ? 'key' : 'sign-in', wide = account.warnings.find((w) => w.kind === 'too-wide');
    const same = picked.length === account.workspaces.length && picked.every((id) => account.workspaces.includes(id));
    return (
        <>
            <div data-deploy-connected={account.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-sm ${LINE}`}><Icon name="circle-check" size="sm" className="text-[var(--success)]" /><span className="font-medium [overflow-wrap:anywhere]">{account.label}</span><span className={MUTED}>{account.how === 'key' ? 'connected with a key' : 'signed in, in the browser'}{account.expiresAt === null ? '' : `, it ends on ${givenDay(account.expiresAt, { year: true })}`}</span></div>
            {wide ? <Callout color="amber" icon={<Icon name="shield-alert" size="sm" />}><p className="text-[13px]"><span className="font-medium">This {what} may do more than Genie needs.</span> {wide.says}</p></Callout> : null}
            <div className="flex flex-col gap-2">
                <h3 className="text-sm font-medium">What this {what} allows</h3>
                <dl data-deploy-allows="" className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 text-[13px]">{account.may.map((c) => <div key={c.capability} className="contents"><Icon name={ICON[c.capability]} size="xs" /><dt>{CAPABILITY_WORDS[c.capability]}</dt><dd className={c.access === 'allowed' ? '' : 'text-[var(--fg-3)]'}>{ACCESS_WORDS[c.access]}</dd></div>)}</dl>
                <Fact icon="shield-check">You set what agents may do there without asking, under Rules.</Fact>
            </div>
            <WorkspacePicks workspaces={page.workspaces} picked={picked} onPick={pick} here={workspaceId} touch={touch} />
            {press.refused ? <p role="alert" className="text-[13px] text-[var(--danger)]">{press.refused.reason}</p> : null}
            <div className="flex gap-2"><Button type="button" size="md" color="blue" loading={press.busy === 'share'} data-action="done" onClick={() => { if (same) onClose(); else void press.press('share', { do: 'share', accountId: account.id, workspaces: picked }).then((done) => { if (done?.ok) onClose(); }); }}>Done</Button></div>
        </>
    );
}
