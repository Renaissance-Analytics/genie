import { Input } from '@particle-academy/react-fancy';
import { AWS_SET_UP_FIELDS, awsSetUpOf, cloudFieldFits, type AwsSetUp } from '../../core/cloud-accounts.js';

/** The four names an AWS profile is set up from (Tynn #1462): in the Add account form, and where a sign-in found no profile. */
export type AwsTyped = Readonly<Partial<Record<keyof AwsSetUp, string>>>;
const FIELDS: Readonly<Record<keyof AwsSetUp, { readonly label: string; readonly example: string; readonly says: string; readonly wrong: string }>> = {
    startUrl: { label: 'Sign-in start address', example: 'https://d-0000000000.awsapps.com/start', says: 'The address of your company’s AWS sign-in page. Not a secret.', wrong: 'This cannot be a start address. One begins with https://' },
    startRegion: { label: 'Region of that sign-in', example: 'us-east-1', says: 'It can be another one than the region of the models. Not a secret.', wrong: 'This cannot be a region: small letters, digits and dashes only.' },
    accountId: { label: 'AWS account number', example: '123456789012', says: 'The 12 digits of the account you use there. Not a secret.', wrong: 'An account number has 12 digits.' },
    role: { label: 'Role', example: 'ExampleRole', says: 'Its name, as that page lists it under the account. Not a secret.', wrong: 'This cannot be the name of a role.' },
};

/** As it is sent: an account number is often written in three groups. */
const said = (typed: AwsTyped, field: keyof AwsSetUp): string => { const value = (typed[field] ?? '').trim(); return field === 'accountId' ? value.replace(/[ -]/g, '') : value; };
export const typedSetUp = (typed: AwsTyped): AwsSetUp | null => awsSetUpOf(Object.fromEntries(AWS_SET_UP_FIELDS.map((f) => [f, said(typed, f)])));

export function AwsProfileFields({ typed, onTyped }: { typed: AwsTyped; onTyped: (typed: AwsTyped) => void }) {
    return (
        <div data-aws-set-up="" className="flex flex-col gap-3">
            <span className="text-[var(--fg-3)]">You find these on your company’s AWS sign-in page, or ask who looks after it.</span>
            {AWS_SET_UP_FIELDS.map((f) => {
                const { label, example, says, wrong } = FIELDS[f], value = said(typed, f);
                return (
                    <div key={f} className="flex flex-col gap-1">
                        <Input size="sm" label={label} value={typed[f] ?? ''} onValueChange={(v) => onTyped({ ...typed, [f]: v })} placeholder={example} autoComplete="off" spellCheck={false} data-cloud-field={f}
                            {...(value !== '' && !cloudFieldFits(f, value) ? { error: wrong } : {})} />
                        <span data-cloud-field-says={f} className="text-[var(--fg-3)]">{says}</span>
                    </div>
                );
            })}
        </div>
    );
}
