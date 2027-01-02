import { Input, Select } from '@particle-academy/react-fancy';
import { useEffect, useState, type ReactNode } from 'react';
import type { DeployBridge, FreshKind, PageAccount, PageChoice, PageField, ServiceKind } from '../../core/deploy-page.js';
import { canStart, startsWith, type Stack } from '../../core/deploy-stack.js';
import { CLOUD_NAMES } from '../../core/deploy-view.js';
import { useKeptForm } from '../kept-forms.js';
import { useAnswer } from './deploy-parts.js';

/**
 * THE PROVIDER'S OWN FIELDS OF ONE THING IT MAKES (Tynn #882): a site, its worker, a new database. What there is to fill in and what can be
 * picked comes from the provider. A field starts with what the repository says, or with what the site has, until the person says otherwise.
 */
export type Given = Readonly<Record<string, string>>;
const NOTHING: Given = {};
export interface FieldsOf {
    readonly known: readonly PageField[];
    /** What is sent: of the fields it has now, those that hold something. */
    readonly values: Given;
    /** The needed ones that hold nothing yet. */
    readonly missing: readonly PageField[];
    /** The provider has said what there is, and each field has what it starts with. With no field that starts with something there is nothing to wait for. */
    readonly ready: boolean;
    readonly asking: boolean;
    readonly refused: string | null;
    again(): void;
    /** Nothing is filled in: it is for another account now. */
    empty(): void;
    input(field: PageField): ReactNode;
}
interface Of {
    account: PageAccount | undefined; size: 'sm' | 'md';
    /** Null: it is not wanted, and nothing is asked. */
    kind: ServiceKind | FreshKind | null;
    /** The form it stands in, by its key, and which of that form's words these are. */
    form: string; words: string;
    stack: Stack | null;
    /** What a field holds that the person has not touched: the same as this. */
    as?: { readonly values: Given; readonly says: string } | undefined;
    /** It is there already: what is left empty stays as it is. Else it is the provider's default. */
    there?: boolean | undefined;
    /** What a typed field starts with. */
    typed?: Given | undefined;
}
export function useFields(bridge: DeployBridge, workspaceId: string, { account, size, kind, form, words, stack, as, there = false, typed = NOTHING }: Of): FieldsOf {
    const [given, onGiven] = useKeptForm(form).field<Given>(words, NOTHING);
    // The fields stay while the next answer comes, so nothing is redrawn under the cursor.
    const [known, setKnown] = useState<readonly PageField[]>([]), [started, setStarted] = useState<{ readonly of: string; readonly values: Given }>({ of: '', values: NOTHING });
    const wants = stack === null || kind === null || !account ? [] : known.filter((f) => f.kind === 'choice' && canStart(stack, f.field)).map((f) => f.field), of = wants.length === 0 ? '' : JSON.stringify([account!.id, kind, wants, stack]);
    const starts: Given = { ...typed, ...(started.of === of ? started.values : NOTHING) }, now = (field: string): string => given[field] ?? (as?.values[field] || starts[field]) ?? '';
    // Only what is picked changes what else there is to pick; a typed number asks nothing anew.
    const picks = Object.fromEntries(known.flatMap((f): [string, string][] => ((f.kind === 'choice' || f.kind === 'yes-no') && now(f.field) !== '' ? [[f.field, now(f.field)]] : [])));
    const asked = useAnswer(bridge, workspaceId, account && kind !== null ? { ask: 'fields', accountId: account.id, kind, picked: picks } : null, (a) => ('fields' in a ? a.fields : undefined));
    useEffect(() => { if (asked.state === 'is') setKnown(asked.is); else if (asked.state === 'no') setKnown([]); }, [asked.state === 'is' ? asked.is : asked.state]);
    useEffect(() => setKnown([]), [account?.id, kind]);
    // A field that is folded away starts with something too, so its list is asked for here and not where it is drawn.
    useEffect(() => {
        if (of === '' || !account || stack === null) return;
        let live = true;
        void Promise.all(wants.map(async (field): Promise<[string, string]> => {
            const answer = await bridge.ask(workspaceId, { ask: 'choices', accountId: account.id, field, picked: {} }).catch(() => null);
            return [field, answer?.ok && 'choices' in answer ? startsWith(stack, field, (answer.choices ?? []).map((c) => c.value)) : ''];
        })).then((all) => { if (live) setStarted({ of, values: Object.fromEntries(all) }); });
        return () => { live = false; };
    }, [bridge, workspaceId, of]);
    // Emptied by the person is empty; but where it follows the site, empty is "as the site".
    const put = (field: string, value: string): void => onGiven((was) => { const { [field]: _was, ...rest } = was; return value === '' && (as !== undefined || (starts[field] ?? '') === '') ? rest : { ...rest, [field]: value }; });
    return {
        known, values: Object.fromEntries(known.flatMap((f): [string, string][] => (now(f.field).trim() === '' ? [] : [[f.field, now(f.field).trim()]]))),
        missing: known.filter((f) => f.needed && now(f.field).trim() === ''), ready: kind === null || (asked.state === 'is' && (of === '' || started.of === of)), asking: kind !== null && asked.state === 'asking', refused: kind !== null && asked.state === 'no' ? asked.reason : null, again: asked.again, empty: () => onGiven(NOTHING),
        input: (f) => <Asked key={f.field} field={f} value={as ? given[f.field] ?? '' : now(f.field)} empty={as && now(f.field) !== '' ? as.says : f.needed ? null : there ? 'As it is' : f.empty ?? 'Default'} picked={picks} account={account!} bridge={bridge} workspaceId={workspaceId} size={size} onValue={(v) => put(f.field, v)} />,
    };
}

/** One field of the provider: from its own list where it has one, else typed. */
function Asked({ field: f, value, empty, picked, account, bridge, workspaceId, size, onValue }: { field: PageField; value: string; /** What it means that nothing is picked. */ empty: string | null; picked: Given; account: PageAccount; bridge: DeployBridge; workspaceId: string; size: 'sm' | 'md'; onValue: (value: string) => void }) {
    const { [f.field]: _mine, ...rest } = picked;
    const list = useAnswer<readonly PageChoice[] | null>(bridge, workspaceId, f.kind === 'choice' ? { ask: 'choices', accountId: account.id, field: f.field, picked: rest } : null, (a) => ('choices' in a ? a.choices : undefined));
    const choices = f.kind === 'yes-no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : list.state === 'is' ? list.is : null, gone = choices !== null && value !== '' && !choices.some((c) => c.value === value);
    // What was picked for another region or size is no choice here: it is asked again.
    useEffect(() => { if (gone) onValue(''); }, [gone]);
    if (f.kind === 'choice' && list.state === 'asking') return <Select size={size} label={f.label} list={[{ value: '', label: 'Asking' }]} value="" disabled onValueChange={() => undefined} />;
    if (choices !== null) return <Select size={size} label={f.label} list={[{ value: '', label: empty ?? 'Pick one' }, ...choices]} value={value} onValueChange={onValue} />;
    return <Input size={size} label={f.label} placeholder={empty ?? undefined} inputMode={f.kind === 'number' ? 'numeric' : undefined} value={value} onValueChange={(to) => onValue(f.kind === 'number' ? to.replace(/[^0-9]/g, '') : to)} {...(list.state === 'no' && f.kind === 'choice' ? { description: `${CLOUD_NAMES[account.provider]} did not give its list. ${list.reason}` } : {})} />;
}
