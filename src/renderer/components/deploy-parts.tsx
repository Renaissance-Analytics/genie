import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useState, type ReactNode } from 'react';
import { repoWords, type DeployAnswer, type DeployBridge, type DeployPage, type DeployQuestion, type PagePlace } from '../../core/deploy-page.js';
import { CLOUD_NAMES, type CloudName } from '../../core/deploy-view.js';
import { CloudMark } from './CloudMark.js';

/** What the pages of the Deployment tab are drawn with (DeployPage.tsx, DeployConnect.tsx, DeployAdd.tsx). */
export const Env = ({ of }: { of: string }) => <Badge size="sm" variant="soft" color={/^prod/i.test(of) ? 'violet' : 'zinc'}>{of}</Badge>;
/** The repository and the folder in it that runs there. */
export const Repo = ({ of }: { of: NonNullable<PagePlace['repo']> }) => <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--fg-3)]"><Icon name="folder-git-2" size="xs" className="shrink-0" /><span className="[overflow-wrap:anywhere]">{repoWords(of)}</span></span>;

export const onlyProvider = (page: DeployPage): string | null => (page.providers.length === 1 ? CLOUD_NAMES[page.providers[0]!.provider] : null);
export function ProviderPicks({ page, touch, onPick }: { page: DeployPage; touch: boolean; onPick: (provider: CloudName) => void }) {
    const only = onlyProvider(page);
    return (
        <div className="flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-2 @max-[680px]:grid-cols-2">
            {page.providers.map(({ provider }) => <Button key={provider} type="button" size={touch ? 'lg' : 'md'} labelClassName="contents" data-provider={provider} onClick={() => onPick(provider)} className="h-auto justify-start gap-3 px-3 py-3 @max-[680px]:gap-2 @max-[680px]:px-2"><CloudMark of={provider} big /><span className="text-left text-sm font-medium">{CLOUD_NAMES[provider]}</span></Button>)}
        </div>
        {only === null ? null : <p data-deploy-only="" className="text-[13px] text-[var(--fg-2)]">{`This version of Genie deploys to ${only} only. A project that runs elsewhere stays as it is.`}</p>}
        </div>
    );
}

export function Pick({ on, wide = false, touch, onPick, children, ...marks }: { on: boolean; wide?: boolean; touch: boolean; onPick: () => void; children: ReactNode; [mark: `data-${string}`]: string }) {
    return <Button type="button" size="sm" aria-pressed={on} labelClassName="contents" onClick={onPick} {...marks} className={`h-auto justify-start gap-2.5 px-3 py-1.5 text-left ${touch ? 'min-h-12' : 'min-h-10'} ${wide ? 'w-full' : ''} ${on ? 'border-[var(--accent)]! ring-1 ring-[var(--accent)]' : ''}`}>{children}{wide ? <Icon name="check" size="sm" className={`ml-auto shrink-0 ${on ? 'text-[var(--accent)]' : 'invisible'}`} /> : null}</Button>;
}

export type Asked<T> = { readonly state: 'asking' } | { readonly state: 'no'; readonly reason: string } | { readonly state: 'is'; readonly is: T };
/** One question to the provider. `question` null: there is none. An answer to an older one is dropped. */
export function useAnswer<T>(bridge: DeployBridge, workspaceId: string, question: DeployQuestion | null, read: (answer: Extract<DeployAnswer, { ok: true }>) => T | undefined): Asked<T> & { again: () => void } {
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

/** A sentence of Genie's own in which a page stands: the page opens in the person's browser. Never for what came from a provider. */
export function WithLinks({ text }: { text: string }) {
    return <>{text.split(/(https:[/][/][^ ]+)/).map((part, i) => (i % 2 === 0 ? part : <Button key={part} variant="ghost" size="xs" href={part} target="_blank" rel="noreferrer" className="inline h-auto break-all p-0 align-baseline text-[13px] text-[var(--accent)] underline">{part.slice('https://'.length)}</Button>))}</>;
}
