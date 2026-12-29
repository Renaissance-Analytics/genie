import { Button, Checkbox, Input, MultiSwitch, Select } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { keyProblem, KEY_NOTES } from '../../core/account-key.js';
import { askedOf, type AccountsAction } from '../../core/account-settings.js';
import type { ClaudeLoginMethodChoice } from '../../core/claude-accounts.js';
import { CLOUD_FIELDS, CLOUD_NAMES, cloudFieldFits, cloudPlaceOf, MODEL_FAMILIES, profileSetUpRefusal, type CloudKind } from '../../core/cloud-accounts.js';
import { KeyField, KeyRefused, useKeepKey, type OnKeepKey } from './AccountKey.js';
import { AwsProfileFields, typedSetUp, type AwsTyped } from './AwsProfileFields.js';
import { HostButton, useHostWork } from './HostButton.js';

/**
 * ADD AN ACCOUNT (Tynn #1181; Codex too since #1190), the same form in the Accounts popover and in Settings: its name, who pays (Claude's
 * question only: Codex signs in with ChatGPT), and whether it becomes the active account; then the provider's own sign-in in the browser. An added account used to be "Account 5" until it was
 * renamed. Without a name there is nothing to sign in to, so Sign in waits for one. An account on somebody's cloud (Tynn #752) is the names of
 * a place there. An AWS profile this machine does not have is set up from four more (Tynn #1462). One with an API key (Tynn #1452) has nothing to
 * sign in to: its key goes to the host in a call of its own, and never in an account action. It is at work until `onAdd` has its answer (Tynn #1285).
 */
type PaidBy = ClaudeLoginMethodChoice | 'key' | 'cloud';
const PAID_BY: ReadonlyArray<{ value: PaidBy; label: string }> = [
    { value: 'subscription', label: 'Claude subscription' },
    { value: 'console', label: 'Console (paid per use)' },
];
/** Three or four have no room for that; who is billed is then said under them. */
const PAID_BY_ALL: typeof PAID_BY = [{ value: 'subscription', label: 'Subscription' }, { value: 'console', label: 'Console' }, { value: 'key', label: 'API key' }, { value: 'cloud', label: 'Cloud' }];
/** Two are paid per use, to Anthropic: what tells them apart. */
const DIFFERENCE = ['Console: you sign in in the browser.', 'API key: you paste a key.'];
const CLOUDS = (Object.keys(CLOUD_NAMES) as CloudKind[]).map((kind) => ({ value: kind, label: CLOUD_NAMES[kind] }));
const FIELDS: Readonly<Record<string, { readonly label: string; readonly example: string; readonly wrong: string }>> = {
    profile: { label: 'AWS profile', example: 'my-profile', wrong: 'This cannot be a profile name.' },
    region: { label: 'Region', example: 'us-west-2', wrong: 'This cannot be a region: small letters, digits and dashes only.' },
    project: { label: 'Google project ID', example: 'my-project', wrong: 'This cannot be a project ID.' },
    resource: { label: 'Foundry resource', example: 'my-resource', wrong: 'This cannot be a resource name.' },
    opus: { label: 'Opus', example: '', wrong: 'This cannot be a model name.' },
    sonnet: { label: 'Sonnet', example: '', wrong: 'This cannot be a model name.' },
    haiku: { label: 'Haiku', example: '', wrong: 'This cannot be a model name.' },
};
const NAME_MAX = 60;

export function AddAccountForm({ provider, clouds = false, awsSetUp = false, keys = false, onKeepKey, onAdd, onCancel }: { provider?: string; /** The host can add one on a cloud. */ clouds?: boolean | undefined; /** And set up the AWS profile one needs. */ awsSetUp?: boolean | undefined; /** The host keeps API keys in its computer's keychain. */ keys?: boolean | undefined; onKeepKey?: OnKeepKey | undefined; onAdd: (action: AccountsAction) => unknown; onCancel: () => void }) {
    const [name, setName] = useState('');
    const [method, setMethod] = useState<PaidBy>('subscription');
    const [kind, setKind] = useState<CloudKind>('bedrock');
    const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
    const [missing, setMissing] = useState(false);
    const [names, setNames] = useState<AwsTyped>({});
    // An account paid per use is switched to only when the person asks for it (Tynn #1205).
    const [chosen, setChosen] = useState<boolean | null>(null);
    const activate = chosen ?? method === 'subscription';
    const codex = provider === 'codex';
    const label = name.trim();
    const cloud = !codex && clouds && method === 'cloud';
    // AN API KEY (Tynn #1452): kept first, then the account is there; the tick is the ordinary Switch, which asks who pays.
    const offersKey = !codex && keys && onKeepKey !== undefined, keyed = offersKey && method === 'key';
    const [key, setKey] = useState('');
    const { reason, send } = useKeepKey(onKeepKey, (id) => { if (activate) return onAdd({ kind: 'switch', id }); onCancel(); return undefined; });
    const choices = clouds || offersKey ? PAID_BY_ALL.filter((c) => (c.value !== 'key' || offersKey) && (c.value !== 'cloud' || clouds)) : PAID_BY;
    const said = (field: string): string => (typed[field] ?? '').trim();
    const models = Object.fromEntries(MODEL_FAMILIES.flatMap((f) => (said(f) === '' ? [] : [[f, said(f)]])));
    const place = cloud ? cloudPlaceOf({ kind, ...Object.fromEntries(CLOUD_FIELDS[kind].map((f) => [f, said(f)])), ...(Object.keys(models).length > 0 ? { models } : {}) }) : null;
    const settingUp = cloud && kind === 'bedrock' && awsSetUp && missing;
    const setUp = settingUp ? typedSetUp(names) : null, noSuchName = settingUp && said('profile') !== '' ? profileSetUpRefusal(said('profile')) : null;
    const waits = cloud && (place === null || (settingUp && (setUp === null || noSuchName !== null)));
    const field = (f: string) => {
        const { label: called, example, wrong } = FIELDS[f]!;
        return <Input key={f} size="sm" label={called} value={typed[f] ?? ''} onValueChange={(v) => setTyped((now) => ({ ...now, [f]: v }))} placeholder={example} autoComplete="off" spellCheck={false} data-cloud-field={f}
            {...(said(f) !== '' && !cloudFieldFits(f, said(f)) ? { error: wrong } : f === 'profile' && noSuchName !== null ? { error: noSuchName } : {})} />;
    };
    const ways = choices.map((c) => ({ value: c.value, label: c.label })), choose = (v: string) => { setMethod(choices.find((c) => c.value === v)?.value ?? 'subscription'); setKey(''); };
    const tick = activate ? {} : { activate: false as const };
    const another: AccountsAction = { kind: 'use-another', method: method === 'console' ? 'console' : 'subscription', ...(codex ? { provider: 'codex' as const } : {}), label, ...tick };
    const action: AccountsAction | null = label === '' ? null : !cloud ? another : place === null || waits ? null : { kind: 'add-cloud', label, place, ...(setUp ? { setUp } : {}), ...tick };
    const work = useHostWork('accounts.switch', askedOf(another)), busy = work.theirs || (work.on && !work.late);
    return (
        <form data-add-account="" className="flex max-w-md flex-col gap-3 text-xs" onSubmit={(e) => {
            e.preventDefault();
            // The button's own press sends a key.
            if (action !== null && !keyed && !work.on && !work.theirs) work.start(() => onAdd(action));
        }}>
            <div className="text-sm font-semibold">Add an account</div>
            <div className="flex flex-col gap-1">
                <Input size="sm" label="Name" value={name} disabled={busy} onValueChange={setName} maxLength={NAME_MAX} autoComplete="off" autoFocus data-add-account-name="" />
                <span className="text-[var(--fg-3)]">Only you see it. You can rename it later.</span>
            </div>
            {codex ? null : <div data-add-account-method="" className="flex flex-col items-start gap-1">
                <span className="font-medium">Paid by</span>
                {/* More than two do not fit beside each other in a narrow window: a list there. */}
                <div className={choices !== PAID_BY ? 'max-sm:hidden' : 'contents'}><MultiSwitch size="sm" list={ways} value={method} onValueChange={choose} aria-label="Paid by" /></div>
                {choices !== PAID_BY ? <div className="w-full sm:hidden"><Select size="sm" list={ways} value={method} onValueChange={choose} aria-label="Paid by" data-add-account-paid-by="" /></div> : null}
                {offersKey ? DIFFERENCE.map((line) => <span key={line} data-add-account-difference="" className="text-[var(--fg-3)]">{line}</span>) : null}
                {choices !== PAID_BY && method !== 'subscription' ? <span data-add-account-billed="" className="text-[var(--fg-3)]">{cloud ? `Paid per use, to ${CLOUD_NAMES[kind]}.` : 'Paid per use, to Anthropic.'}</span> : null}
            </div>}
            {cloud ? <div data-add-account-cloud={kind} className="flex flex-col gap-3">
                <Select size="sm" label="Where" list={CLOUDS} value={kind} onValueChange={(v: string) => setKind(CLOUDS.find((c) => c.value === v)?.value ?? 'bedrock')} data-add-account-cloud-kind="" />
                {CLOUD_FIELDS[kind].map(field)}
                {kind === 'bedrock' && awsSetUp ? <div data-aws-set-up-choice=""><Checkbox checked={missing} label="This machine does not have that profile yet. Set it up." onCheckedChange={setMissing} /></div> : null}
                {settingUp ? <AwsProfileFields typed={names} onTyped={setNames} /> : null}
                <div className="flex flex-col gap-2">
                    <span className="text-[var(--fg-3)]">What its models are called there, if you know. Without a name Claude Code chooses one, and the chat says which.</span>
                    {MODEL_FAMILIES.map(field)}
                </div>
            </div> : null}
            {keyed ? <div className="flex flex-col gap-1">
                <KeyField label="API key from the Claude Console" value={key} onValue={setKey} />
                <span className="text-[var(--fg-3)]">Kept only in this computer’s keychain. Genie does not show it again.</span>
                <span data-account-key-readable="">{KEY_NOTES[1]}</span>
            </div> : null}
            <div data-add-account-activate=""><Checkbox checked={activate} label={keyed ? 'Switch to it once it is added' : 'Switch to it once it is signed in'} onCheckedChange={setChosen} /></div>
            {keyed ? <KeyRefused reason={reason} /> : null}
            <div className="flex gap-1.5">
                {keyed ? <HostButton action="accounts.keep-key" of={askedOf({ kind: 'use-another', method: 'console', label })} type="submit" size="sm" data-action="account-add-key" disabled={label === '' || keyProblem(key) !== null} run={() => send({ kind: 'add', label }, key)}>Add account</HostButton>
                : <Button type="submit" size="sm" icon="log-in" data-action="account-add-sign-in" disabled={action === null || work.on} loading={busy} aria-busy={busy ? true : undefined}>{work.late && !work.theirs ? 'No answer yet' : cloud ? 'Sign in' : 'Sign in in browser'}</Button>}
                <Button type="button" size="sm" variant="ghost" data-action="account-add-cancel" onClick={onCancel}>Cancel</Button>
            </div>
        </form>
    );
}
