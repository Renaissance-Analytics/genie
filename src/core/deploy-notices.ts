import type { AccountWarning } from './deploy-account.js';
import type { DeckItem } from './deck.js';
import type { PlaceState } from './deploy-page.js';
import { CLOUD_NAMES, type CloudName } from './deploy-view.js';

/**
 * WHAT IS WRONG WITH A DEPLOYMENT, ONE ITEM ON THE DECK FOR EACH (Tynn #883): a deploy that failed, a service that does not answer, an
 * account whose sign-in ended or soon ends. Its press opens the Deployment tab of that workspace, where the way on is.
 */
export const DEPLOY_NOTICE_PREFIX = 'genie:deployment:';
export const DEPLOY_NOTICE_OPEN = 'open-deployment';
const item = (id: string, workspaceId: string, title: string, detail: string, at: number): DeckItem => ({
    id: `${DEPLOY_NOTICE_PREFIX}${id}`, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId, title, blocking: false, priority: 'high', at, forwardedFrom: null, detail,
    answer: { kind: 'inline', options: [{ id: DEPLOY_NOTICE_OPEN, label: 'Open Deployment', tone: 'ok' }, { id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] },
});
export interface NoticedPlace { readonly id: string; readonly workspaceId: string; readonly name: string; readonly environment: string | null }
/** `incident`: another failed deploy is another one; a service that is down is one until it answers again. */
export const placeNotice = (place: NoticedPlace, incident: string, state: PlaceState, why: string, at: number): DeckItem => {
    const name = place.environment === null ? place.name : `${place.name}, ${place.environment}`;
    return item(`place:${place.id}:${incident}`, place.workspaceId, state.down && !state.failed ? `${name} does not answer` : `The deploy of ${name} failed`, why, at);
};
export const accountNotice = (account: { readonly id: string; readonly provider: CloudName; readonly label: string; readonly how: string }, workspaceId: string, warning: AccountWarning, at: number): DeckItem =>
    item(`account:${account.id}:${warning.kind}`, workspaceId, `${[CLOUD_NAMES[account.provider], account.label].filter((x) => x !== '').join(', ')}: ${warning.kind === 'expires' ? `the ${account.how === 'key' ? 'key' : 'sign-in'} ends soon` : `the ${account.how === 'key' ? 'key does not work any more' : 'sign-in has ended'}`}`, warning.says, at);

/** Where its Open leads. `placeId`: the place it is about. */
export function deployNoticeAt(item: Pick<DeckItem, 'id' | 'workspaceId'>): { readonly workspaceId: string; readonly placeId: string | null } | null {
    if (!item.id.startsWith(DEPLOY_NOTICE_PREFIX) || item.workspaceId === null) return null;
    const [what, id] = item.id.slice(DEPLOY_NOTICE_PREFIX.length).split(':');
    return { workspaceId: item.workspaceId, placeId: what === 'place' && id ? id : null };
}
