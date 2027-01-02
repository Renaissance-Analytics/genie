import { endedWords, type AccountWarning, type ConnectHow } from './deploy-account.js';
import type { DeckItem } from './deck.js';
import { moneyWords, type Money } from './deploy-estimate.js';
import type { PlaceState, SeenDeploy } from './deploy-page.js';
import { CLOUD_NAMES, type CloudName } from './deploy-view.js';

/**
 * WHAT IS WRONG WITH A DEPLOYMENT, ONE ITEM ON THE DECK FOR EACH (Tynn #883): a deploy that failed, a service that does not answer, an
 * account whose sign-in ended or soon ends. It says why, what stands at the provider now, and what the person can press. Its press opens the Deployment tab of that workspace, where the way on is.
 */
export const DEPLOY_NOTICE_PREFIX = 'genie:deployment:';
export const DEPLOY_NOTICE_OPEN = 'open-deployment';
const item = (id: string, workspaceId: string, title: string, why: string, at: number): DeckItem => ({
    id: `${DEPLOY_NOTICE_PREFIX}${id}`, source: 'genie', owners: true, notice: 'action', agentId: null, agentName: null, workspaceId, title, blocking: false, priority: 'high', at, forwardedFrom: null, why,
    answer: { kind: 'inline', options: [{ id: DEPLOY_NOTICE_OPEN, label: 'Open Deployment', tone: 'ok' }, { id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] },
});
export interface NoticedPlace { readonly id: string; readonly workspaceId: string; readonly name: string; readonly environment: string | null }
const nameOf = (place: NoticedPlace): string => (place.environment === null ? place.name : `${place.name}, ${place.environment}`);
const sentence = (text: string): string => { const one = text.trim(); return one === '' || /[.!?]$/.test(one) ? one : `${one}.`; };
const anyOf = (all: readonly string[]): string => [all.slice(0, -1).join(', '), all.at(-1)!].filter((x) => x !== '').join(' or ');
const version = (d: SeenDeploy): string => d.commit?.slice(0, 7) ?? 'The version before';
/** `live`: what the provider says is live. `back`: what can be put live again. `incident`: another failed deploy is another one; a service that is down is one until it answers again. */
export interface Stands { readonly state: PlaceState; readonly live: SeenDeploy | null; readonly back: SeenDeploy | null }
export const placeNotice = (place: NoticedPlace, incident: string, { state, live, back }: Stands, why: string, at: number): DeckItem => {
    const now = state.failed === null ? `${live === null ? 'It' : version(live)} is live and does not answer.` : live === null ? 'Genie sees no live version there.' : `${version(live)} is still live${state.down ? ' and does not answer' : ''}.`;
    const can = [...(state.down && back !== null ? [`go back to ${back.commit?.slice(0, 7) ?? 'the version before'}`] : []), ...(state.failed === null ? [] : ['try again'])];
    return item(`place:${place.id}:${incident}`, place.workspaceId, state.failed === null ? `${nameOf(place)} does not answer` : `The deploy of ${nameOf(place)} failed`, `${sentence(why)} ${now} Open Deployment to ${anyOf(['see why', ...can])}.`, at);
};
/** A plan that Genie carried out and that did not get to its end. `steps`: each in words, with how it ended. */
export interface StoppedPlan { readonly id: string; readonly state: 'failed' | 'unknown'; readonly why: string; readonly steps: readonly { readonly words: string; readonly state: 'done' | 'unknown' | 'not' }[]; /** It is at the provider. */ readonly made: boolean }
export const stoppedNotice = (place: NoticedPlace, plan: StoppedPlan, at: number): DeckItem => {
    const of = (state: 'done' | 'unknown' | 'not'): string => plan.steps.filter((s) => s.state === state).map((s) => s.words).join(', '), done = of('done'), unknown = of('unknown'), not = of('not');
    const stands = [done === '' ? 'Nothing of the plan is known to be done.' : `Done: ${done}.`, ...(unknown === '' ? [] : [`Not known: ${unknown}.`]), ...(not === '' ? [] : [`Not done: ${not}.`])];
    return item(`place:${place.id}:plan-${plan.id}`, place.workspaceId, plan.state === 'failed' ? `The plan for ${nameOf(place)} stopped` : `Genie does not know how the plan for ${nameOf(place)} ended`, [sentence(plan.why), ...stands, plan.made ? 'Open Deployment to try again.' : 'Open Deployment to set it up again.'].filter((x) => x !== '').join(' '), at);
};
export const accountNotice = (account: { readonly id: string; readonly provider: CloudName; readonly label: string; readonly how: ConnectHow; readonly other: string | null }, workspaceId: string, warning: AccountWarning, at: number): DeckItem =>
    item(`account:${account.id}:${warning.kind}`, workspaceId, `${[CLOUD_NAMES[account.provider], account.label].filter((x) => x !== '').join(', ')}: ${warning.kind === 'expires' ? `the ${account.how === 'key' ? 'key' : 'sign-in'} ends soon` : endedWords(account)}`, warning.says, at);
export const budgetNotice = (account: { readonly provider: CloudName; readonly label: string }, workspaceId: string, key: string, { used, spent, budget, atLeast }: { readonly used: 80 | 100; readonly spent: readonly Money[]; readonly budget: Money; readonly atLeast: boolean }, at: number): DeckItem =>
    item(key, workspaceId, `${[CLOUD_NAMES[account.provider], account.label].filter((x) => x !== '').join(', ')}: ${used === 100 ? 'its budget is used up' : '80% of its budget is used'}`, `${atLeast ? 'At least ' : ''}${moneyWords(spent.find((m) => m.currency === budget.currency)!)} of ${moneyWords(budget)} this month. ${used === 100 ? 'Nothing is stopped: what runs there goes on running, and goes on costing.' : 'Genie stops nothing.'}`, at);

/** Where its Open leads. `placeId`: the place it is about. */
export function deployNoticeAt(item: Pick<DeckItem, 'id' | 'workspaceId'>): { readonly workspaceId: string; readonly placeId: string | null } | null {
    if (!item.id.startsWith(DEPLOY_NOTICE_PREFIX) || item.workspaceId === null) return null;
    const [what, id] = item.id.slice(DEPLOY_NOTICE_PREFIX.length).split(':');
    return { workspaceId: item.workspaceId, placeId: what === 'place' && id ? id : null };
}
