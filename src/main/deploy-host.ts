import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AppLevel } from '../core/app-inbox.js';
import { cloudAccountBook, type CloudAccountBook } from './deploy-accounts.js';
import { DeployAudit } from './deploy-audit.js';
import { commitOnBranch, newestCommitAt } from './deploy-branch.js';
import { budgetBook, budgetOf, costBook, type BudgetBook } from './deploy-costs.js';
import { DeployDesk, type DeskPorts } from './deploy-desk.js';
import { deployDeck, type DeployDeck } from './deploy-deck.js';
import { keyLook } from './deploy-keys.js';
import { keptMarkKey } from './deploy-mark-key.js';
import type { CloudProvider } from './deploy-plan.js';
import { providerPrograms, type ProgramPorts } from './deploy-program.js';
import type { ProviderAdapter } from './deploy-provider.js';
import { deployRuleBook, type RuleBook } from './deploy-rule-book.js';
import { DeployRunner, type DeployItem } from './deploy-runner.js';
import { ProviderSessions } from './deploy-session.js';
import { stackAt } from './deploy-stack.js';
import { TakeAsks } from './deploy-take.js';
import { targetBook, type TargetBook } from './deploy-targets.js';
import type { DeployForAgents } from './mcp-tools-deploy.js';
import type { Keychain } from './keychain.js';
import { execInProcess } from './spawn-exec.js';
import type { ReposRead } from './workspace-repos.js';

/** DEPLOYMENT ON THIS HOST (Tynn #874): its accounts, places, rules, record and plans, put together once. All of its files are in one folder. */
export interface DeployHostPorts {
    readonly home: string;
    readonly keychain: Pick<Keychain, 'get' | 'set' | 'delete'>;
    /** The providers this Genie can deploy to. */
    readonly adapters: readonly ProviderAdapter[];
    /** The way to them: deploy-fetch.ts. */
    readonly fetch: typeof fetch;
    /** The repositories of a workspace: workspace-repos.ts. */
    repos(workspaceId: string): Promise<ReposRead>;
    agentId(name: string, workspaceId: string): string | null;
    /** To the agent that asked: how its plan ended. */
    tell(agentId: string, mail: { readonly key: string; readonly subject: string; readonly level: AppLevel; readonly text: string }): Promise<void>;
    log(line: string): void;
    /** A provider's own program as Genie manages it (deploy-program.ts). Absent: this Genie runs none. */
    readonly program?: ProgramPorts['program'];
    now?(): number;
    /** The newest commit of a branch. As it is: asked of the repository itself. */
    readonly newestCommit?: typeof newestCommitAt;
    /** What is in a repository. As it is: read at the repository itself. */
    readonly stackAt?: DeskPorts['stackAt'];
    /** There is a page where the person takes it back that Genie manages a service. */
    readonly canStopManaging?: boolean;
}
export interface DeployHost {
    readonly accounts: CloudAccountBook;
    readonly targets: TargetBook;
    readonly rules: RuleBook;
    readonly budgets: BudgetBook;
    readonly sessions: ProviderSessions;
    readonly runner: DeployRunner;
    readonly deck: DeployDeck;
    readonly desk: DeployDesk;
    readonly forAgents: DeployForAgents;
    /** What was done, for the person's own copy (Tynn #883). */
    readonly record: Pick<DeployAudit, 'append' | 'read'>;
    /** The folders of sign-ins that no account has any more are gone. */
    readonly swept: Promise<void>;
    onChange(listener: () => void): () => void;
    /** Those who are told are here: what ended and was not told is told now. */
    started(): void;
    stop(): void;
}

const ENDED = { done: ['is done', 'success'], failed: ['failed', 'failure'], unknown: ['has an end that Genie does not know', 'failure'], rejected: ['was rejected by the person', 'info'] } as const;

/** What its asker reads. Each step with how it ended, for a plan that stopped on the way has done a part. */
export function endedMail(item: DeployItem, how: keyof typeof ENDED, service: string): { readonly subject: string; readonly level: AppLevel; readonly text: string } {
    const [words, level] = ENDED[how], subject = `The deployment plan for ${service} ${words}`;
    const steps = how === 'rejected' ? [] : item.plan.steps.map((step, i) => `${step.kind} ${step.resource.kind} ${step.resource.name}: ${item.steps[i]?.state ?? 'not-started'}${item.steps[i]?.reason ? ` (${item.steps[i]!.reason})` : ''}`);
    return { subject, level, text: [`${subject}.`, ...(item.said === null || how === 'rejected' ? [] : [item.said]), ...steps].join('\n') };
}

export function deployHost(ports: DeployHostPorts): DeployHost {
    const folder = join(ports.home, 'deploy'), file = (name: string): string => join(folder, name), listeners = new Set<() => void>();
    const accounts = cloudAccountBook(file('accounts.json'), ports.keychain), targets = targetBook(file('targets.json'));
    // What a session knows is taken out of all it answers, before anything is written down (deploy-session.ts).
    const audit = new DeployAudit(file('audit.jsonl'), { knownSecrets: () => [] }), rules = deployRuleBook(file('rules.json'), audit, ports.keychain);
    const adapters = new Map<CloudProvider, ProviderAdapter>(ports.adapters.map((adapter) => [adapter.provider, adapter]));
    const programs = ports.program ? providerPrograms({ root: file('sign-ins'), program: ports.program, run: execInProcess, parent: process.env }) : null;
    const sessions = new ProviderSessions({
        fetch: ports.fetch,
        markKey: () => keptMarkKey(ports.keychain, ports.log),
        run: programs?.run ?? (async () => ({ ok: false, why: 'refused', reason: 'Genie does not have the program of this provider.' })),
        ...(programs ? { leave: programs.leave } : {}),
    });
    const adapter = (provider: CloudProvider): ProviderAdapter | null => adapters.get(provider) ?? null;
    const newestCommit = (repo: { readonly url: string; readonly branch: string }): ReturnType<typeof newestCommitAt> => { mkdirSync(folder, { recursive: true }); return (ports.newestCommit ?? newestCommitAt)(repo, folder); };
    const changed = (): void => { for (const listener of [...listeners]) listener(); };
    const runner = new DeployRunner({
        sessions, accounts, targets, rules, audit, file: file('plans.json'), log: ports.log,
        adapter, newestCommit, onBranch: (repo, commit) => commitOnBranch(repo, commit, folder),
        keys: keyLook(folder), keychain: ports.keychain,
        changed,
        ended: async (item, how) => {
            const agent = item.by.kind === 'agent' ? ports.agentId(item.by.name, item.by.workspace) : null;
            if (agent !== null) await ports.tell(agent, { key: `deploy:${item.id}:${how}`, ...endedMail(item, how, targets.get(item.targetId)?.name ?? 'a service') });
        },
    });
    const now = (): number => ports.now?.() ?? Date.now(), costs = costBook(file('costs.json'), now), budgets = budgetBook(file('budgets.json'));
    const desk = new DeployDesk({ accounts, targets, sessions, runner, adapter, newestCommit, costs, now, stackAt: ports.stackAt ?? ((of) => stackAt(folder, of)) });
    const takes = new TakeAsks({
        desk, audit, file: file('takes.json'), log: ports.log, changed,
        ended: async (ask, yes) => {
            const agent = ports.agentId(ask.by.name, ask.by.workspace), subject = `The person said ${yes ? 'yes' : 'no'}: ${ask.service.name} is ${yes ? 'a place of this workspace now' : 'not taken over'}`;
            if (agent !== null) await ports.tell(agent, { key: `deploy:take:${ask.id}`, subject, level: yes ? 'success' : 'info', text: `${subject}.${yes ? ' It is in `targets`. Each change to it asks the person.' : ''}` });
        },
    });
    return {
        desk, record: audit, forAgents: { desk, takes, audit, repos: (id) => ports.repos(id), rulesFor: (target) => rules.rulesFor(target), setAt: (target, rule) => rules.setAt(target, rule) },
        accounts, targets, rules, budgets, sessions, runner, deck: deployDeck({ runner, accounts, targets, takes, budgetOf: budgetOf({ budgets, desk }), canStopManaging: ports.canStopManaging ?? false, rulesFor: (target) => rules.rulesFor(target), agentId: ports.agentId }),
        swept: programs?.sweep(accounts).catch((error: unknown) => ports.log(`deploy: unused sign-ins were not deleted: ${String(error)}`)) ?? Promise.resolve(),
        onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        started: () => { void runner.tellKept(); },
        stop: () => runner.close(),
    };
}
