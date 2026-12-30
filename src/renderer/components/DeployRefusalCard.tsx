import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import { refusalLines, type DeployRefusal } from '../../core/deploy-refusal.js';
import { personLine } from '../../core/person-text.js';
import { CloudMark } from './CloudMark.js';

/** AN AGENT ASKED FOR WHAT THE PERSON'S RULES KEEP FOR THE PERSON (Tynn #883; picture g4): said in the chat, with the way to do it. */
export function DeployRefusalCard({ id, refusal, onOpen, touch = false }: { id: string; refusal: DeployRefusal; /** Absent = nowhere to open it here. */ onOpen?: ((placeId: string) => void) | undefined; touch?: boolean | undefined }) {
    const { what, why } = refusalLines(refusal), { place } = refusal;
    return (
        <div data-chat-message={id} data-who="system" data-deploy-refusal={refusal.rule} className="flex min-w-0 max-w-[94%] flex-col gap-2 rounded-lg border border-[var(--border-1)] px-3 py-2.5">
            <span className="flex min-w-0 items-start gap-2">
                <CloudMark of={place.provider} />
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[13px] font-medium [overflow-wrap:anywhere]">{personLine(place.name)}</span>
                    <span className="text-xs text-[var(--fg-3)] [overflow-wrap:anywhere]">{personLine(what)}</span>
                </span>
                <Badge size="sm" variant="soft" color="red">Not allowed</Badge>
            </span>
            <p className="flex items-start gap-2 text-[13px]"><Icon name="ban" size="xs" className="mt-0.5 shrink-0 text-[var(--danger)]" /><span className="min-w-0 [overflow-wrap:anywhere]">{personLine(why)}</span></p>
            {onOpen ? <span><Button type="button" size={touch ? 'md' : 'sm'} icon="rocket" data-action="open-deployment" className={touch ? 'min-h-11' : ''} onClick={() => onOpen(place.id)}>Open it in Deployment</Button></span> : null}
        </div>
    );
}
