import type { DeckItem } from '../core/deck.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import { CLOUD_NAMES, DEPLOY_APPROVE, DEPLOY_APPROVE_MANAGE, DEPLOY_DECK_PREFIX, DEPLOY_REJECT, deployLines, deployPlanView, deployTitle, type DeployPlanRead } from '../core/deploy-view.js';
import { managedWords, type DeployRules } from '../core/deploy-rules.js';
import type { CloudAccountBook } from './deploy-accounts.js';
import { mayHoldData, typedNamesNeeded } from './deploy-approval.js';
import type { DeployItem, DeployRunner } from './deploy-runner.js';
import type { KeptTarget, TargetBook } from './deploy-targets.js';

/**
 * THE PLANS THAT WAIT, ON THE DECK (Tynn #874). Each shows every step, what it costs and where that price is from, and what would be lost.
 *
 * NO AGENT DECIDES. `answer` has one caller, the Deck's own answer (deck-answer.ts), and that is given only to who has full control of this
 * Genie. What the person planned themselves is before them on the Deployment tab, and is no news on the Deck.
 */
export interface DeployDeckPorts {
    readonly runner: Pick<DeployRunner, 'items' | 'approve' | 'reject'>;
    readonly accounts: Pick<CloudAccountBook, 'list'>;
    readonly targets: Pick<TargetBook, 'get'>;
    rulesFor(target: KeptTarget): DeployRules;
    /** The asking agent's id, while it is here. */
    agentId(name: string, workspaceId: string): string | null;
    now?(): number;
}
export interface DeployDeck {
    items(): DeckItem[];
    /** Refused in words, thrown. */
    answer(deckId: string, optionId: string, typed: readonly string[]): Promise<void>;
}

/** What the window needs of an item to draw it. */
export function planRead(item: DeployItem, { accounts, targets, rulesFor }: Pick<DeployDeckPorts, 'accounts' | 'targets' | 'rulesFor'>): DeployPlanRead {
    const target = targets.get(item.targetId), { provider, accountId, deployedBefore } = item.plan.target;
    // Of one that is destroyed there is nothing left to manage.
    const unmanaged = target !== null && target.adopted && !target.managed && !item.plan.steps.some((s) => s.kind === 'destroy' && s.resource.providerId === target.service?.id);
    return {
        target: { provider, account: accounts.list().find((account) => account.id === accountId)?.label ?? CLOUD_NAMES[provider], service: target?.name ?? 'a service', environment: target?.environment ?? null, deployedBefore },
        steps: item.plan.steps, first: item.first, trial: item.trial, why: item.why, keys: item.plan.keys, type: typedNamesNeeded(item.plan), mayHold: mayHoldData(item.plan),
        ...(unmanaged ? { unmanaged: { means: managedWords(rulesFor(target)), commit: item.want.kind === 'deploy' ? item.want.commit : null } } : {}),
    };
}

export function deployDeck(ports: DeployDeckPorts): DeployDeck {
    const now = (): number => ports.now?.() ?? Date.now();
    const deckItem = (item: DeployItem): DeckItem => {
        const { by } = item, read = planRead(item, ports), view = deployPlanView(read, now()), who = by.kind === 'agent' ? by.name : 'Genie';
        return {
            id: `${DEPLOY_DECK_PREFIX}${item.id}`, source: 'agent-question', agentId: by.kind === 'agent' ? ports.agentId(by.name, by.workspace) : null, agentName: who, workspaceId: item.workspaceId,
            title: deployTitle(read, who, item.cleans !== null && (item.unsure ? 'unknown' : true)), blocking: false, priority: 'high', at: item.at, forwardedFrom: null, noNote: true,
            answer: { kind: 'inline', options: [...(view.manage === null ? [{ id: DEPLOY_APPROVE, label: 'Approve', tone: 'ok' as const }] : [{ id: DEPLOY_APPROVE_MANAGE, label: 'Approve and manage', tone: 'ok' as const }, { id: DEPLOY_APPROVE, label: 'Approve once', tone: 'ok' as const }]), { id: DEPLOY_REJECT, label: 'Reject', tone: 'bad' }] },
            lines: deployLines(view), deploy: view, ...(item.said === null ? {} : { why: item.said }),
        };
    };
    return {
        items: () => ports.runner.items().filter((item) => item.state === 'waiting' && item.by.kind !== 'person').map(deckItem),
        answer: async (deckId, optionId, typed) => {
            const id = deckId.slice(DEPLOY_DECK_PREFIX.length);
            if (!deckId.startsWith(DEPLOY_DECK_PREFIX) || !ports.runner.items().some((item) => item.id === id && item.state === 'waiting')) throw new Error(DECK_ITEM_GONE);
            if (optionId !== DEPLOY_APPROVE && optionId !== DEPLOY_APPROVE_MANAGE && optionId !== DEPLOY_REJECT) throw new Error('This is no answer to a deployment plan. Nothing was done.');
            const done = optionId === DEPLOY_REJECT ? await ports.runner.reject(id, { kind: 'person' }) : ports.runner.approve(id, { kind: 'person' }, typed, optionId === DEPLOY_APPROVE_MANAGE);
            if (!done.ok) throw new Error(done.reason);
        },
    };
}
