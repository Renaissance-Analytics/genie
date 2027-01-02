import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appDelivery, appSenderId, type AppMessageMeta } from '../src/core/app-inbox.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import { isAppSender } from '../src/core/app-inbox.js';
import { deliveryHeader as reminderText, summarizeInboxPrompt } from './helpers/inbox-delivery.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { composeServices } from './helpers/compose-alone.js';
import { type ComposedServices } from '../src/main/compose.js';
import { wireInboxPush, type InboxPushPorts } from '../src/main/inbox-push.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

/**
 * INBOX MAIL REACHES THE AGENT WITHOUT THE PERSON TYPING (genie#1379; the owner on beta.53, 2026-10-31: "I see it show
 * up in the chat, but the agent doesn't get the nudge unless I send something … Users should not have to drive chat for
 * agents to get notifications they need"). Replaces #1350's D1 as built, where a MANUAL agent was given no turn of its
 * own for an app's message and heard of it only after the person's next turn.
 *
 *  - IDLE: a turn promptly — after a short coalescing window, so a burst is ONE turn that names them all;
 *  - BUSY: told at its next step, mid-turn, as typed input arrives (genie#1411), never dropped, never waiting on the person;
 *  - THE APP WAKE CAP: an app can cause only so many turns per agent per window; past it the mail waits for the window,
 *    then one turn — still with nobody typing;
 *  - STOPPED / FAILED: an app's message does not start a manual agent; it waits, and shows as uncollected.
 *
 * Real SessionHost, real compose (inbox, reminders), main's app policy; the drivers are fakes that can only take a
 * prompt and report a turn's end — which is all the real ones are asked to do.
 */

const site: AppMessageMeta = { source: { kind: 'site', id: 'site_flabs', name: 'flabs', workspaceId: 'fancy' }, label: 'site:flabs@fancy', subject: 'petition queued', level: 'info' };
const APP_FROM = appSenderId(site.source);
const COALESCE_MS = 1500;

const pty: PtyPort = {
    open: (o) => ({ id: 'term_x', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
    write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
};
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

interface Fake { prompts: string[]; events: DriverEvents }
const fakes = new Map<string, Fake>();
const driverFor: DriverFor = (record) => {
    const factory: SessionDriverFactory = (options) => {
        const fake: Fake = { prompts: [], events: options.events };
        fakes.set(record.id, fake);
        return { start: () => {}, prompt: (content: unknown) => { fake.prompts.push(String(content)); }, kill: () => {}, cliSessionId: null };
    };
    return factory;
};

/** A clock and a timer queue the test drives: nothing fires until `advance` passes its due time. */
function fakeTime() {
    let now = 1_000_000;
    let timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
    return {
        now: () => now,
        schedule: (fn: () => void, ms: number): (() => void) => {
            const t = { at: now + ms, fn, live: true };
            timers.push(t);
            return () => { t.live = false; };
        },
        advance: (ms: number): void => {
            const until = now + ms;
            for (;;) {
                const next = timers.filter((t) => t.live && t.at <= until).sort((a, b) => a.at - b.at)[0];
                if (!next) break;
                now = next.at;
                next.live = false;
                next.fn();
            }
            now = until;
            timers = timers.filter((t) => t.live);
        },
    };
}

let dir: string;
let services: ComposedServices;
let host: SessionHost;
let roster: AgentRecord[];
let unwire: () => void;
let time: ReturnType<typeof fakeTime>;
let woken: string[];
/** The app wake cap's ledger as main keeps it: app-caused turns per agent, by time. */
let appTurns: Map<string, number[]>;
const CAP = { turns: 3, windowMs: 60 * 60_000 };

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-inbox-wake-'));
    roster = [];
    fakes.clear();
    time = fakeTime();
    woken = [];
    appTurns = new Map();
    services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, roster: () => roster, docker: async () => ({ stdout: '', exitCode: 1 }), portFree: async () => true, inboxSession: (id: AgentId) => host?.probe(id) ?? null });
    host = new SessionHost({ userData: dir, driverFor, processTree: noProcessTree });
    const appBudget: NonNullable<InboxPushPorts['appBudget']> = {
        waitMs: (id) => {
            const recent = (appTurns.get(id) ?? []).filter((at) => time.now() - at < CAP.windowMs);
            return recent.length < CAP.turns ? 0 : recent[0]! + CAP.windowMs - time.now();
        },
        spend: (id) => { appTurns.set(id, [...(appTurns.get(id) ?? []), time.now()]); },
    };
    unwire = wireInboxPush({
        inbox: services.inbox,
        host,
        reminders: (input) => services.inboxReminders(input),
        settled: (agentId, delivered) => services.inboxNoticeSettled(agentId, delivered),
        cumulative: true,
        wake: (id) => {
            woken.push(id);
            const record = roster.find((r) => r.id === id);
            return record ? host.start(record, dir).ok : false;
        },
        appMail: (to, message) => (isAppSender(message.from) ? appDelivery(roster.find((r) => r.id === to)?.mode ?? 'manual', appBudget.waitMs(to) === 0) : null),
        appBudget,
        schedule: time.schedule,
        coalesceMs: COALESCE_MS,
    });
});
afterEach(async () => {
    unwire();
    host.stopAll();
    await host.settled();
    await services.shutdown();
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

const register = (mode: AgentRecord['mode'], name: string): AgentRecord => {
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'fancy', provider: 'claude', name, mode });
    roster.push(record);
    return record;
};
const endTurn = (id: AgentId): void => fakes.get(id)!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
/** Started, and one turn of the person's run and ended: idle by every reading — the state the owner's fancy was in. */
const startIdle = (record: AgentRecord): void => {
    expect(host.start(record, dir)).toEqual({ ok: true });
    host.prompt(record.id, 'warm up', 'you');
    endTurn(record.id);
};
const appMail = async (to: AgentId, text = 'petition #42 queued'): Promise<void> => { await services.inbox.send({ from: APP_FROM, to, text, app: site }); };
const agentMail = async (from: AgentId, to: AgentId, text = 'hello'): Promise<void> => { await services.inbox.send({ from, to, text }); };
const notices = (id: AgentId): string[] => (fakes.get(id)?.prompts ?? []).filter((p) => p.startsWith('AgentInbox delivery:')).map(summarizeInboxPrompt);
const uncollected = (): number => services.signals({ osAgentWorking: false, githubBlocked: false }).uncollectedMail;

describe('paused-agent replies beside the normal inbox push', () => {
    it.each(['idle', 'busy'] as const)('still tells a normal %s agent about mail without a paused reply', async (state) => {
        const agent = register('manual', 'recipient');
        const peer = register('manual', 'sender');
        startIdle(agent);
        if (state === 'busy') host.prompt(agent.id, 'Continue working.', 'you');
        await agentMail(peer.id, agent.id);
        time.advance(COALESCE_MS);
        expect(notices(agent.id)).toEqual([reminderText(1)]);
        expect(services.inbox.all()).toHaveLength(1);
    });

    it('tells the sender about a real account pause while the recipient receives no prompt or restart', async () => {
        const agent = register('manual', 'paused');
        const peer = register('manual', 'sender');
        startIdle(agent);
        startIdle(peer);
        host.prompt(agent.id, 'Work before the provider pauses.', 'you');
        fakes.get(agent.id)!.events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'billing', reason: 'account_on_hold' } } as never);
        expect(host.probe(agent.id)?.accountPaused).toMatchObject({ reason: 'account_on_hold' });
        const promptsBefore = fakes.get(agent.id)!.prompts.length;
        await agentMail(peer.id, agent.id);
        time.advance(COALESCE_MS);
        expect(services.inbox.all()).toHaveLength(2);
        expect(fakes.get(agent.id)!.prompts).toHaveLength(promptsBefore);
        expect(woken).toEqual([]);
        expect(notices(peer.id)).toEqual([reminderText(1)]);
        expect((await services.inbox.receive({ participant: agent.id, acknowledge: false })).messages[0]!.readAt).toBeNull();
        // Explicit user restart after resolving the account pause delivers the retained original.
        host.stop(agent.id);
        expect(host.start(agent, dir)).toEqual({ ok: true });
        time.advance(COALESCE_MS);
        expect(notices(agent.id)).toEqual([reminderText(1)]);
    });
});

describe.each(['manual', 'automated'] as const)('an IDLE %s agent', (mode) => {
    it('gets a turn for an APP’s message — with no person message (the owner’s fancy, beta.53)', async () => {
        const agent = register(mode, 'fancy');
        startIdle(agent);
        await appMail(agent.id);
        time.advance(COALESCE_MS);
        expect(notices(agent.id)).toEqual([reminderText(1, 1)]);
    });

    it('gets a turn for ANOTHER AGENT’s message — with no person message', async () => {
        const agent = register(mode, 'fancy');
        const peer = register('manual', 'wren');
        startIdle(agent);
        await agentMail(peer.id, agent.id);
        time.advance(COALESCE_MS);
        expect(notices(agent.id)).toEqual([reminderText(1)]);
    });

    it('a BURST is ONE turn that names them all — not one turn per message', async () => {
        const agent = register(mode, 'fancy');
        const peer = register('manual', 'wren');
        startIdle(agent);
        await appMail(agent.id, 'one');
        time.advance(200);
        await appMail(agent.id, 'two');
        time.advance(200);
        await agentMail(peer.id, agent.id, 'three');
        time.advance(200);
        await appMail(agent.id, 'four');
        expect(notices(agent.id)).toEqual([]);
        time.advance(COALESCE_MS);
        expect(notices(agent.id)).toEqual([reminderText(4, 3)]);
        // Its turn ends with them collected: nothing more.
        await services.inbox.receive({ participant: agent.id });
        endTurn(agent.id);
        time.advance(COALESCE_MS);
        expect(notices(agent.id)).toEqual([reminderText(4, 3)]);
    });
});

describe('a BUSY agent', () => {
    // genie#1411 (the owner, 2026-11-01: "inbox nudges should queue up and post to the agent as soon as possible just
    // like user input"): a long turn used to hold the notice until it ended. Now it goes at the agent's next step.
    it('is told at its next step, mid-turn, the way typed input arrives; no follow-up turn when the turn ends; no cap spent', async () => {
        const agent = register('manual', 'fancy');
        startIdle(agent);
        host.prompt(agent.id, 'the person’s task', 'you');
        await appMail(agent.id);
        expect(notices(agent.id)).toEqual([]);
        time.advance(COALESCE_MS);
        expect(host.probe(agent.id)?.inTurn).toBe(true);
        expect(notices(agent.id)).toEqual([reminderText(1, 1)]);
        // Folded into the running turn: it caused no turn, so the app wake cap is untouched.
        expect(appTurns.get(agent.id) ?? []).toEqual([]);
        endTurn(agent.id);
        time.advance(COALESCE_MS * 4);
        expect(notices(agent.id)).toEqual([reminderText(1, 1)]);
    });
});

describe('the app wake cap', () => {
    it('holds: past the cap an app causes no turn; the mail waits for the window, then ONE turn, with nobody typing', async () => {
        const agent = register('manual', 'fancy');
        startIdle(agent);
        for (let i = 0; i < CAP.turns; i++) {
            await appMail(agent.id, `report ${i}`);
            time.advance(COALESCE_MS);
            await services.inbox.receive({ participant: agent.id });
            endTurn(agent.id);
            time.advance(60_000);
        }
        expect(notices(agent.id)).toHaveLength(CAP.turns);
        // Over the cap: two more reports are stored and wait.
        await appMail(agent.id, 'over 1');
        await appMail(agent.id, 'over 2');
        time.advance(10 * 60_000);
        expect(notices(agent.id)).toHaveLength(CAP.turns);
        expect(uncollected()).toBe(2);
        // The window reopens: one turn for both.
        time.advance(CAP.windowMs);
        expect(notices(agent.id)).toHaveLength(CAP.turns + 1);
        expect(notices(agent.id).at(-1)).toBe(reminderText(2, 2));
    });

    it('does not hold back ANOTHER AGENT’s mail: an agent’s message still gets its turn', async () => {
        const agent = register('manual', 'fancy');
        const peer = register('manual', 'wren');
        startIdle(agent);
        appTurns.set(agent.id, Array.from({ length: CAP.turns }, () => time.now()));
        await agentMail(peer.id, agent.id);
        time.advance(COALESCE_MS);
        expect(notices(agent.id)).toEqual([reminderText(1)]);
    });
});

describe('a STOPPED or FAILED agent', () => {
    it('stopped (manual): an app’s message does not start it; it waits, shown as uncollected', async () => {
        const agent = register('manual', 'fancy');
        await appMail(agent.id);
        time.advance(COALESCE_MS * 4);
        expect(woken).toEqual([]);
        expect(host.runOf(agent.id)).toBeNull();
        expect(uncollected()).toBe(1);
        // Started by the person later: told once, at once.
        expect(host.start(agent, dir)).toEqual({ ok: true });
        expect(notices(agent.id)).toEqual([reminderText(1, 1)]);
    });

    it('stopped (automated) past the app wake cap: not started; it waits, shown as uncollected', async () => {
        const agent = register('automated', 'clerk');
        appTurns.set(agent.id, Array.from({ length: CAP.turns }, () => time.now()));
        await appMail(agent.id);
        time.advance(COALESCE_MS);
        expect(woken).toEqual([]);
        expect(host.runOf(agent.id)).toBeNull();
        expect(uncollected()).toBe(1);
    });

    it('failed: given no turn and not restarted; its mail waits, shown as uncollected', async () => {
        const agent = register('automated', 'clerk');
        startIdle(agent);
        host.prompt(agent.id, 'the person’s task', 'you');
        fakes.get(agent.id)!.events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'stream closed' });
        await appMail(agent.id);
        time.advance(COALESCE_MS * 4);
        expect(notices(agent.id)).toEqual([]);
        expect(woken).toEqual([]);
        expect(uncollected()).toBe(1);
    });
});

describe('main wires it', () => {
    it('main’s policy (appMailPushPorts): a coalescing window, the cap from APP_LIMITS, manual agents never started by an app', async () => {
        const { appMailPushPorts, INBOX_COALESCE_MS } = await import('../src/main/inbox-push.js');
        const { APP_LIMITS } = await import('../src/core/app-inbox.js');
        let now = 0;
        const ports = appMailPushPorts({ modeOf: (id) => (id === 'auto' ? 'automated' : 'manual'), now: () => now, schedule: time.schedule });
        expect(ports.coalesceMs).toBe(INBOX_COALESCE_MS);
        expect(INBOX_COALESCE_MS).toBeGreaterThan(0);
        expect(INBOX_COALESCE_MS).toBeLessThanOrEqual(5_000);
        expect(ports.appMail('auto' as AgentId, { from: APP_FROM })).toBe('push');
        expect(ports.appMail('man' as AgentId, { from: APP_FROM })).toBe('push-no-wake');
        expect(ports.appMail('auto' as AgentId, { from: 'agt_x' })).toBeNull();
        for (let i = 0; i < APP_LIMITS.wakeTurns; i++) ports.appBudget.spend('auto' as AgentId);
        expect(ports.appMail('auto' as AgentId, { from: APP_FROM })).toBe('push-no-wake');
        now = APP_LIMITS.wakeWindowMs;
        expect(ports.appMail('auto' as AgentId, { from: APP_FROM })).toBe('push');
    });

    it('the host mail wake spreads appMailPushPorts, with a real timer, into the MAIL push (source guard)', async () => {
        const { readFileSync } = await import('node:fs');
        // By line on CR LF too: a Windows checkout (autocrlf, the windows CI runner) has CR LF, and '\n' anchors miss it.
        const code = readFileSync(join(__dirname, '../src/main/host-mail-wake.ts'), 'utf8')
            .split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
        const start = code.indexOf('wireInboxPush({');
        expect(start).toBeGreaterThan(-1);
        const call = code.slice(start, code.indexOf('\n    });', start));
        expect(call).toContain('...appMailPushPorts({');
        expect(call).toContain('setTimeout(fn, ms)');
        expect(call).not.toContain('appWoke');
        // genie#1411: the mail notice counts everything unread, so a newer one covers the one before it. IssueWatch's names
        // only what is new, so its push must not say so.
        expect(call).toContain('cumulative: true');
        // IssueWatch's push is its own module now (P5c: issue-watch-push.ts, wired by genie-host's mail wake).
        const push = readFileSync(join(__dirname, '../src/main/issue-watch-push.ts'), 'utf8')
            .split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
        const issueWatch = push.indexOf('wireInboxPush({\n        inbox: { onSend: (listener) => p.delivery.onQueued(listener) }');
        expect(issueWatch).toBeGreaterThan(-1);
        expect(push.slice(issueWatch, push.indexOf('\n    });', issueWatch))).not.toContain('cumulative');
    });
});
