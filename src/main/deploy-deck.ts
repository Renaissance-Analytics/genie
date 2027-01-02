import type { DeckItem } from '../core/deck.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import { addressWords, CLOUD_NAMES, DEPLOY_APPROVE, DEPLOY_APPROVE_MANAGE, DEPLOY_DECK_PREFIX, DEPLOY_REJECT, deployLines, deployPlanView, deployTitle, type DeployPlanRead } from '../core/deploy-view.js';
import { managedWords, type DeployRules } from '../core/deploy-rules.js';
import type { CloudAccountBook } from './deploy-accounts.js';
import { mayHoldData, typedNamesNeeded } from './deploy-approval.js';
import type { BudgetNow } from '../core/deploy-budget.js';
import type { DeployItem, DeployRunner } from './deploy-runner.js';
import type { TakeAsk, TakeAsks } from './deploy-take.js';
import type { KeptTarget, TargetBook } from './deploy-targets.js';
import { quote } from '../core/deploy-words.js';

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
    /** The services that agents ask to take over. */
    readonly takes: Pick<TakeAsks, 'items' | 'answer'>;
    /** The person can take it back that Genie manages a service. While they cannot, it is not offered. */
    readonly canStopManaging: boolean;
    rulesFor(target: KeptTarget): DeployRules;
    /** The budget on an account and what is known of its month. Null: it has none. */
    budgetOf(accountId: string): BudgetNow | null;
    /** The asking agent's id, while it is here. */
    agentId(name: string, workspaceId: string): string | null;
    now?(): number;
}
export interface DeployDeck {
    items(): DeckItem[];
    /** Refused in words, thrown. */
    answer(deckId: string, optionId: string, typed: readonly string[]): Promise<void>;
}

const TAKE_PREFIX = `${DEPLOY_DECK_PREFIX}take_`;

/** What the window needs of an item to draw it. */
export function planRead(item: DeployItem, { accounts, targets, rulesFor, budgetOf, canStopManaging }: Pick<DeployDeckPorts, 'accounts' | 'targets' | 'rulesFor' | 'budgetOf' | 'canStopManaging'>): DeployPlanRead {
    const target = targets.get(item.targetId), { provider, accountId, deployedBefore } = item.plan.target;
    // Of one that is destroyed there is nothing left to manage.
    const unmanaged = canStopManaging && target !== null && target.adopted && !target.managed && !item.plan.steps.some((s) => s.kind === 'destroy' && s.resource.providerId === target.service?.id);
    return {
        target: { provider, account: accounts.list().find((account) => account.id === accountId)?.label ?? CLOUD_NAMES[provider], service: target?.name ?? 'a service', environment: target?.environment ?? null, repo: target?.repo ?? null, deployedBefore },
        steps: item.plan.steps, first: item.first, trial: item.trial, why: item.why, keys: item.plan.keys, code: item.plan.code, type: typedNamesNeeded(item.plan), mayHold: mayHoldData(item.plan), budget: budgetOf(accountId),
        ...(unmanaged ? { unmanaged: { means: managedWords(rulesFor(target)) } } : {}),
    };
}

export function deployDeck(ports: DeployDeckPorts): DeployDeck {
    const now = (): number => ports.now?.() ?? Date.now();
    const deckItem = (item: DeployItem): DeckItem => {
        const { by } = item, read = planRead(item, ports), view = deployPlanView(read, now()), who = by.kind === 'agent' ? by.name : 'Genie';
        return {
            id: `${DEPLOY_DECK_PREFIX}${item.id}`, source: 'agent-question', owners: true, agentId: by.kind === 'agent' ? ports.agentId(by.name, by.workspace) : null, agentName: who, workspaceId: item.workspaceId,
            title: deployTitle(read, who, item.cleans !== null && (item.unsure ? 'unknown' : true)), blocking: false, priority: 'high', at: item.at, forwardedFrom: null, noNote: true,
            answer: { kind: 'inline', options: [...(view.manage === null ? [{ id: DEPLOY_APPROVE, label: 'Approve', tone: 'ok' as const }] : [{ id: DEPLOY_APPROVE, label: 'Approve once', tone: 'ok' as const }, { id: DEPLOY_APPROVE_MANAGE, label: 'Approve and manage', tone: 'ok' as const }]), { id: DEPLOY_REJECT, label: 'Reject', tone: 'bad' }] },
            lines: deployLines(view), deploy: view, ...(item.said === null ? {} : { why: item.said }),
        };
    };
    const takeItem = (ask: TakeAsk): DeckItem => ({
        id: `${TAKE_PREFIX}${ask.id}`, source: 'agent-question', owners: true, agentId: ports.agentId(ask.by.name, ask.by.workspace), agentName: ask.by.name, workspaceId: ask.workspaceId,
        title: `${ask.by.name} wants to take over ${quote(ask.service.name)}`, blocking: false, priority: 'high', at: ask.at, forwardedFrom: null, noNote: true,
        answer: { kind: 'inline', options: [{ id: DEPLOY_APPROVE, label: 'Approve', tone: 'ok' }, { id: DEPLOY_REJECT, label: 'Reject', tone: 'bad' }] },
        lines: [
            `${CLOUD_NAMES[ask.provider]}, ${ports.accounts.list().find((account) => account.id === ask.accountId)?.label ?? 'an account'}${ask.environment === null ? '' : `, ${quote(ask.environment)}`}`, `Its repository is ${addressWords(ask.repo.url)}.`,
            'Agents of this workspace can then read its logs, settings and costs.', 'Nothing is changed there now. Each change asks you.',
        ].map((text) => ({ text })),
    });
    return {
        items: () => [...ports.takes.items().map(takeItem), ...ports.runner.items().filter((item) => item.state === 'waiting' && item.by.kind !== 'person').map(deckItem)],
        answer: async (deckId, optionId, typed) => {
            if (deckId.startsWith(TAKE_PREFIX)) {
                if (optionId !== DEPLOY_APPROVE && optionId !== DEPLOY_REJECT) throw new Error('This is no answer to it. Nothing was done.');
                const taken = await ports.takes.answer(deckId.slice(TAKE_PREFIX.length), optionId === DEPLOY_APPROVE);
                if (!taken.ok) throw new Error(taken.reason);
                return;
            }
            const id = deckId.slice(DEPLOY_DECK_PREFIX.length);
            if (!deckId.startsWith(DEPLOY_DECK_PREFIX) || !ports.runner.items().some((item) => item.id === id && item.state === 'waiting')) throw new Error(DECK_ITEM_GONE);
            if (optionId !== DEPLOY_APPROVE && !(optionId === DEPLOY_APPROVE_MANAGE && ports.canStopManaging) && optionId !== DEPLOY_REJECT) throw new Error('This is no answer to a deployment plan. Nothing was done.');
            const done = optionId === DEPLOY_REJECT ? await ports.runner.reject(id, { kind: 'person' }) : ports.runner.approve(id, { kind: 'person' }, typed, optionId === DEPLOY_APPROVE_MANAGE);
            if (!done.ok) throw new Error(done.reason);
        },
    };
}
