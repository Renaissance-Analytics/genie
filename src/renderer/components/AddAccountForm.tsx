import { Button, Checkbox, Input, MultiSwitch, Select } from '@particle-academy/react-fancy';
import { useState } from 'react';
import type { AccountsAction } from '../../core/account-settings.js';
import type { ClaudeLoginMethodChoice } from '../../core/claude-accounts.js';
import { CLOUD_FIELDS, CLOUD_NAMES, cloudFieldFits, cloudPlaceOf, MODEL_FAMILIES, profileSetUpRefusal, type CloudKind } from '../../core/cloud-accounts.js';
import { AwsProfileFields, typedSetUp, type AwsTyped } from './AwsProfileFields.js';

/**
 * ADD AN ACCOUNT (Tynn #1181; Codex too since #1190), the same form in the Accounts popover and in Settings: its name, who pays (Claude's
 * question only: Codex signs in with ChatGPT), and whether it becomes the active account; then the provider's own sign-in in the browser. An added account used to be "Account 5" until it was
 * renamed. Without a name there is nothing to sign in to, so Sign in waits for one. An account on somebody's cloud (Tynn #752) is the names of
 * a place there: never a key, and no field for one. An AWS profile this machine does not have is set up from four more (Tynn #1462).
 */
type PaidBy = ClaudeLoginMethodChoice | 'cloud';
const PAID_BY: ReadonlyArray<{ value: PaidBy; label: string }> = [
    { value: 'subscription', label: 'Claude subscription' },
    { value: 'console', label: 'Console (paid per use)' },
];
/** Three have no room for that; who is billed is then said under them. */
const PAID_BY_ALL: typeof PAID_BY = [{ value: 'subscription', label: 'Subscription' }, { value: 'console', label: 'Console' }, { value: 'cloud', label: 'Cloud' }];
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

export function AddAccountForm({ provider, clouds = false, awsSetUp = false, onAdd, onCancel }: { provider?: string; /** The host can add one on a cloud. */ clouds?: boolean | undefined; /** And set up the AWS profile one needs. */ awsSetUp?: boolean | undefined; onAdd: (action: AccountsAction) => void; onCancel: () => void }) {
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
    const choices = (clouds ? PAID_BY_ALL : PAID_BY).map((c) => ({ value: c.value, label: c.label })), choose = (v: string) => setMethod(v === 'console' || v === 'cloud' ? v : 'subscription');
    return (
        <form data-add-account="" className="flex max-w-md flex-col gap-3 text-xs" onSubmit={(e) => {
            e.preventDefault();
            const tick = activate ? {} : { activate: false as const };
            if (label === '') return;
            if (!cloud) onAdd({ kind: 'use-another', method: method === 'console' ? 'console' : 'subscription', ...(codex ? { provider: 'codex' as const } : {}), label, ...tick });
            else if (place !== null && !waits) onAdd({ kind: 'add-cloud', label, place, ...(setUp ? { setUp } : {}), ...tick });
        }}>
            <div className="text-sm font-semibold">Add an account</div>
            <div className="flex flex-col gap-1">
                <Input size="sm" label="Name" value={name} onValueChange={setName} maxLength={NAME_MAX} autoComplete="off" autoFocus data-add-account-name="" />
                <span className="text-[var(--fg-3)]">Only you see it. You can rename it later.</span>
            </div>
            {codex ? null : <div data-add-account-method="" className="flex flex-col items-start gap-1">
                <span className="font-medium">Paid by</span>
                {/* More than two do not fit beside each other in a narrow window: a list there. */}
                <div className={clouds ? 'max-sm:hidden' : 'contents'}><MultiSwitch size="sm" list={choices} value={method} onValueChange={choose} aria-label="Paid by" /></div>
                {clouds ? <div className="w-full sm:hidden"><Select size="sm" list={choices} value={method} onValueChange={choose} aria-label="Paid by" data-add-account-paid-by="" /></div> : null}
                {clouds && method !== 'subscription' ? <span data-add-account-billed="" className="text-[var(--fg-3)]">{cloud ? `Paid per use, to ${CLOUD_NAMES[kind]}.` : 'Paid per use, to Anthropic.'}</span> : null}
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
            <div data-add-account-activate=""><Checkbox checked={activate} label="Switch to it once it is signed in" onCheckedChange={setChosen} /></div>
            <div className="flex gap-1.5">
                <Button type="submit" size="sm" icon="log-in" data-action="account-add-sign-in" disabled={label === '' || waits}>{cloud ? 'Sign in' : 'Sign in in browser'}</Button>
                <Button type="button" size="sm" variant="ghost" data-action="account-add-cancel" onClick={onCancel}>Cancel</Button>
            </div>
        </form>
    );
}
