import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import { repoWords, type DeployPage, type PagePlace } from '../../core/deploy-page.js';
import { CLOUD_NAMES, type CloudName } from '../../core/deploy-view.js';
import { CloudMark } from './CloudMark.js';

/** What the pages of the Deployment tab are drawn with (DeployPage.tsx, DeployConnect.tsx, DeployAdd.tsx). */
export const Env = ({ of }: { of: string }) => <Badge size="sm" variant="soft" color={/^prod/i.test(of) ? 'violet' : 'zinc'}>{of}</Badge>;
/** The repository and the folder in it that runs there. */
export const Repo = ({ of }: { of: NonNullable<PagePlace['repo']> }) => <span className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--fg-3)]"><Icon name="folder-git-2" size="xs" className="shrink-0" /><span className="[overflow-wrap:anywhere]">{repoWords(of)}</span></span>;

export function ProviderPicks({ page, touch, onPick }: { page: DeployPage; touch: boolean; onPick: (provider: CloudName) => void }) {
    return (
        <div className="grid grid-cols-3 gap-2 @max-[680px]:grid-cols-2">
            {page.providers.map(({ provider }) => <Button key={provider} type="button" size={touch ? 'lg' : 'md'} labelClassName="contents" data-provider={provider} onClick={() => onPick(provider)} className="h-auto justify-start gap-3 px-3 py-3 @max-[680px]:gap-2 @max-[680px]:px-2"><CloudMark of={provider} big /><span className="text-left text-sm font-medium">{CLOUD_NAMES[provider]}</span></Button>)}
        </div>
    );
}
