import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountStaysNotices } from '../src/core/account-stays.js';
import type { DeckItem } from '../src/core/deck.js';
import { StalledTurnBook } from '../src/core/hung-call.js';
import { mintAgentId } from '../src/core/identity.js';
import { LimitNoticeBook } from '../src/core/limit-alerts.js';
import { devicesLostDeckItem } from '../src/core/paired-devices-notice.js';
import { SecurityNoticeBook } from '../src/core/security-notices.js';
import { DEPLOY_REJECT } from '../src/core/deploy-view.js';
import { deployHost } from '../src/main/deploy-host.js';
import { makePlan } from '../src/main/deploy-plan.js';
import { NotStarted } from '../src/main/not-started.js';
import { PhpPatchNotices } from '../src/main/php-patch-keeper.js';
import { PlaywrightInstaller } from '../src/main/playwright-auto.js';
import { hostRemoteApi, RemoteAccessHost } from '../src/main/remote-access-host.js';
import { TerminalAsks } from '../src/main/terminal-asks.js';
import { TerminalHost } from '../src/main/terminal-host.js';

/**
 * WHAT LEAVES THE DECK IN genie-host LEAVES EVERY SCREEN (Tynn issue #770, #1733). The windows are pushed the Deck; they do not ask for it.
 * So a kind of item needs two things: its owner says when one comes or goes, and genie-host pushes at that word. The notice of a damaged
 * list of paired devices had the first and not the second: Dismiss worked, and it stayed on the screen until something else was pushed.
 */

/** Every kind genie-host puts on the Deck, as it is written there, and what pushes it when it changes. */
const PUSHED: Readonly<Record<string, string>> = {
    'approvals.deckItems()': 'approvals.onChange(phoneTouch)',
    'tynnApprovals.items()': 'tynnApprovals.onChange(() => phoneRegistry.touch())',
    'deployment.deck.items()': 'const deploymentsChanged = (): void => { phoneRegistry.touch();',
    'councilNotices.items()': 'councilNotices.onChange(() => phoneRegistry.touch())',
    '(hostingStack?.trustDeckItems() ?? [])': 'hostingStack?.onFrontDoorChange(() => { phoneTouch(); })',
    'hostingElevation.deckItems()': 'hostingElevation.onChange(() => { phoneTouch(); })',
    'attachHost.items()': 'attachHost.onChange(() => { phoneTouch(); })',
    'limitNotices.items(Date.now())': 'limitNotices.onChange(() => { phoneTouch(); })',
    'playwrightInstaller.items()': 'playwrightInstaller.onChange(() => { phoneTouch(); })',
    'phpPatchNotices.items()': 'phpPatchNotices.onChange(() => phoneRegistry.touch())',
    'deployWatch.items()': 'deployWatch.onChange(() => phoneRegistry.touch())',
    'notStarted.items()': 'notStarted.onChange(() => phoneRegistry.touch())',
    'terminalAsks.items()': 'terminalAsks.onChange(() => phoneRegistry.touch())',
    'cutMoves()': 'workspaceMoves.onCut(() => { phoneTouch(); pokeSummary(); })',
    'movesTold()': 'workspaceMoves.onCut(() => { phoneTouch(); pokeSummary(); })',
    'stalledTurns.items()': 'stalledTurns.onChange(() => { phoneTouch(); })',
    'chatsNotSaved()': 'host.subscribe(() => phoneTouch())',
    'mailClosed()': 'own.inbox.onOpen((open) => { phoneRegistry.touch();',
    'mailLost()': 'own.inbox.onLost(() => phoneRegistry.touch())',
    'pairedDevices()': 'if (now !== devicesSaid) { devicesSaid = now; phoneRegistry.touch(); }',
    'accountStays.items()': 'accountStays.onChange(() => { phoneTouch(); })',
    'agentsWider()': 'onView: (id) => { phoneRegistry.touchAgent(id as AgentId); phoneRegistry.touch(); }',
    'diskNotices()': 'kept.onNotice(() => { phoneTouch(); })',
    'securityNotices.items()': 'securityNotices.onChange(() => phoneRegistry.touch())',
    'complianceHeld.items()': 'complianceHeld.onChange(() => phoneRegistry.touch())',
    'councilNotices.notices()': 'councilNotices.onChange(() => phoneRegistry.touch())',
};

describe('genie-host pushes each kind on the Deck when it changes', () => {
    const code = readFileSync('src/main/genie-host.ts', 'utf8').split(/\r?\n/).filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
    const kinds = ['approvals', 'trust', 'notices'].flatMap((list) => new RegExp(`^        ${list}: \\[\\.\\.\\.(.+)\\],$`, 'm').exec(code)?.[1]?.split(', ...') ?? [`no list of ${list}`]);

    it('every kind is known here, whatever way it is written: a new one is added with what pushes it', () => {
        expect(kinds.toSorted()).toEqual(Object.keys(PUSHED).toSorted());
    });
    it('what pushes the plans of Deployment is what hears of them', () => { expect(code).toContain('deployment.onChange(deploymentsChanged);'); });
    it.each(Object.entries(PUSHED))('%s', (_kind, push) => { expect(code).toContain(push); });
});

describe('an owner says that one is gone, and by then it is', () => {
    let dir = '';
    beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'genie-told-1733-')); });
    afterAll(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    interface Owner { items(): readonly DeckItem[]; onChange(listener: () => void): unknown; go(id: string): unknown }
    interface Book { items(): readonly DeckItem[]; onChange(listener: () => void): unknown; dismiss(id: string): unknown }
    const dismissed = (book: Book): Owner => ({ items: () => book.items(), onChange: (l) => book.onChange(l), go: (id) => book.dismiss(id) });
    const at = 1_760_000_000_000;
    const php = (): PhpPatchNotices => {
        const book = new PhpPatchNotices(() => at);
        book.put({ version: '8.4.9', line: '8.4', replaced: '8.4.8', why: 'a security release', failed: 'no answer', sitesOnLine: [] });
        return book;
    };
    const OWNERS: Readonly<Record<string, () => Owner | Promise<Owner>>> = {
        'a rate-limit notice, dismissed': () => {
            const book = new LimitNoticeBook(() => [{ id: 'genie:limit-alert:a', title: 't', body: 'b', at: Date.now(), expiresAtMs: Date.now() + 3_600_000 }], () => {});
            return { items: () => book.items(Date.now()), onChange: (l) => book.onChange(l), go: (id) => { book.dismiss(id); book.close(); } };
        },
        'agents that stay on an account, dismissed': () => dismissed(new AccountStaysNotices(() => [{ provider: 'claude', to: { id: 'acc_main', label: 'Main' }, from: ['Second'], said: [], count: 1, at }])),
        'browsers that were not installed, dismissed': async () => {
            const book = new PlaywrightInstaller({ install: async () => ({ kind: 'not-installed', reason: 'no room' }), ready: () => [], enabled: () => true, onInstalled: () => {}, now: () => at });
            await book.ensure('1.65.1');
            await new Promise((done) => { setImmediate(done); });
            return dismissed(book);
        },
        'a PHP release, dismissed': () => dismissed(php()),
        'a PHP release that is installed after all': () => { const book = php(); return { ...dismissed(book), go: () => { book.installed(['8.4.9']); } }; },
        'what an update did not start, dismissed': () => {
            const file = join(dir, 'not-started.json');
            writeFileSync(file, JSON.stringify({ what: ['Install Node'], at }));
            return dismissed(new NotStarted(file));
        },
        'a stalled turn that is over': () => {
            const book = new StalledTurnBook(), agentId = mintAgentId();
            book.record({ agentId, agentName: 'atlas', workspaceId: 'w', reason: 'dead', silentMs: 60_000, at });
            return { items: () => book.items(), onChange: (l) => book.onChange(l), go: () => book.clear(agentId) };
        },
        ...Object.fromEntries((['put away', 'that ended'] as const).map((how) => [`a terminal that waits for the person, ${how}`, () => {
            let ended: (id: string, code: number) => void = () => {};
            const host = new TerminalHost({
                open: (o) => ({ id: o.id ?? 'term_1', pid: 3001, shell: 'bash', scrollback: '' }), write: () => true, resize: () => true, kill: () => true, scrollback: () => undefined,
                onData: () => () => {}, onExit: (l) => { ended = l; return () => {}; },
            });
            const book = new TerminalAsks(host, () => at), terminalId = host.open({ workspaceId: 'w', cwd: '/w' }).id;
            book.opened({ terminalId, workspaceId: 'w', agentId: 'agent_atlas', agentName: 'atlas', forPerson: true });
            return { items: () => book.items(), onChange: (l: () => void) => book.onChange(l), go: (id: string) => (how === 'put away' ? book.done(id) : ended(terminalId, 0)) };
        }])),
        'a security alert, dismissed': () => {
            const book = new SecurityNoticeBook({ now: () => at });
            book.add([{ key: 'acme/app:code-scanning:7', kind: 'code-scanning', number: 7, ref: 'acme/app#7', title: 'A title', repo: 'acme/app', severity: 'high', url: 'https://github.com/acme/app/security/code-scanning/7', at, handled: null, github: null }]);
            return dismissed(book);
        },
        'a deployment plan an agent asked for, rejected': () => {
            const home = join(dir, 'deploy-home'), target = { id: 'tgt-1', accountId: 'acc-1', provider: 'digitalocean', deployedBefore: true, adopted: false, managed: true } as const;
            const plan = makePlan({ target, steps: [{ kind: 'deploy', resource: { kind: 'app', name: 'web' }, with: {}, price: { known: false, why: 'x', pricesUrl: 'https://cloud.example/prices' } }], live: null, bill: { notKnown: false, monthly: [], once: [] } });
            const item = { id: 'i-1', at, by: { kind: 'agent', name: 'atlas', workspace: 'w' }, workspaceId: 'w', targetId: 'tgt-1', want: { kind: 'deploy', commit: 'c' }, plan, why: 'The rules here ask', trial: null, first: [], state: 'waiting', said: null, steps: [{ state: 'not-started', reason: null, made: null, stays: [] }], cleans: null, own: [], unsure: false, uses: [], marks: 'm', endedAt: null };
            mkdirSync(join(home, 'deploy'), { recursive: true });
            writeFileSync(join(home, 'deploy', 'plans.json'), JSON.stringify({ version: 1, items: [item] }));
            const host = deployHost({ home, adapters: [], fetch: async () => { throw new Error('nothing is asked here'); }, agentId: () => null, tell: async () => undefined, log: () => undefined, repos: async () => ({ ok: true, repos: [] }), keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }), delete: async () => ({ ok: true }) } });
            return { items: () => host.deck.items(), onChange: (l) => host.onChange(l), go: (id) => host.deck.answer(id, DEPLOY_REJECT, []) };
        },
        'a damaged list of paired devices, dismissed': async () => {
            const home = join(dir, 'home');
            mkdirSync(join(home, 'runtime'), { recursive: true });
            writeFileSync(join(home, 'runtime', 'remote-devices.json'), '{');
            const api = hostRemoteApi({ hostName: 'studio', own: {}, alone: () => null });
            const { remote } = await RemoteAccessHost.open({ home, hostName: 'studio', api, now: () => at, transport: { onConnection: () => () => {} } });
            return { items: () => { const lost = remote.devicesLost(); return lost ? [devicesLostDeckItem(lost, 'studio')] : []; }, onChange: (l) => remote.onChange(l), go: () => remote.dismissDevicesLost() };
        },
    };

    it.each(Object.entries(OWNERS))('%s', async (_what, make) => {
        const owner = await make(), told: number[] = [];
        expect(owner.items()).toHaveLength(1);
        owner.onChange(() => { told.push(owner.items().length); });
        await owner.go(owner.items()[0]!.id);
        expect(told.at(-1)).toBe(0);
    });
});
