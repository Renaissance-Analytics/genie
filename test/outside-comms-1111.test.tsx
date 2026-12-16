import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ALERT_KINDS, alertSound } from '../src/core/alerts.js';
import { flowSummary, GENIE_NODE_KINDS, isTriggerKind, SUPPORTED_KINDS } from '../src/core/flow-canvas.js';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import type { Participant } from '../src/core/inbox.js';
import { mailSignalsOfSend, readMailSignal } from '../src/core/mail-actions.js';
import { addExchange, liveExchanges, matchesOutsideMailTrigger, OUTSIDE_EXCHANGE_MS, OUTSIDE_MAIL_KIND, outsideMailOf, type OutsideMailProps } from '../src/core/outside-comms.js';
import { cueOfAction } from '../src/core/sound-cues.js';
import { createFlowRunner } from '../src/main/flow-runner.js';
import { FlowScheduler } from '../src/main/flow-scheduler.js';
import { FlowStore } from '../src/main/flow-store.js';
import { TitleBar } from '../src/renderer/components/TitleBar.js';

/**
 * MAIL FROM AGENTS ON ANOTHER WORKSTATION IS ITS OWN EVENT (Tynn #1111; the owner, 2026-11-25: "outside communications get
 * their own event for sounds and flows and there is a visual display in the genie header during the exchange on the right
 * side. The right side of the header is for host related data like machine name, and incoming activity").
 *  - its own alert kind, so its own sound row;
 *  - its own flow trigger, `genie/outside_mail`;
 *  - while the exchange is going on, the title bar's right side (beside the machine name) shows it.
 * Names are fixtures (RFC 2606 style), never a person's.
 */
const NOW = 1_760_000_000_000;
const OUTSIDE = { id: 'msg_1', from: 'peer:st_beta:kai@shop' as Participant, to: 'agent_r' as Participant, text: 'the build is green', sentAt: '2026-10-09T08:00:00.000Z', origin: { station: 'st_beta', stationName: 'BetaBox', id: 'msg_there' } };
const LOCAL = { id: 'msg_2', from: 'agent_k' as Participant, to: 'agent_r' as Participant, text: 'hello', sentAt: '2026-10-09T08:00:00.000Z' };
const RECIPIENT = { name: 'rhea', workspaceId: 'ws_docs' };

describe('its own alert kind and sound', () => {
    it('"An agent on another workstation writes here" is a Messages row with a sound of its own', () => {
        const def = ALERT_KINDS.find((k) => k.kind === 'outsidemail');
        expect(def).toMatchObject({ group: 'messages' });
        expect(def!.sound).not.toBe('off');
        const others = ALERT_KINDS.filter((k) => k.kind === 'mail' || k.kind === 'agentmail').map((k) => k.sound);
        expect(others).not.toContain(def!.sound);
        expect(alertSound('outsidemail', {})).not.toBeNull();
    });

    it('a message from another station is said as `outsidemail` on its recipient, naming the sender and the station; not as agentmail', () => {
        const signals = mailSignalsOfSend(OUTSIDE.to, OUTSIDE);
        expect(signals).toContainEqual({ agentId: 'agent_r', kind: 'outsidemail', id: 'msg_1', from: 'kai@shop@BetaBox', station: 'BetaBox' });
        expect(signals.map((s) => s.kind)).not.toContain('agentmail');
    });

    it('CONTROL: mail between agents here is still agentmail, never outsidemail', () => {
        const kinds = mailSignalsOfSend(LOCAL.to, LOCAL).map((s) => s.kind);
        expect(kinds).toContain('agentmail');
        expect(kinds).not.toContain('outsidemail');
    });

    it('main passes it on to the windows (it reads as a signal), and its cue names the recipient', () => {
        const signal = mailSignalsOfSend(OUTSIDE.to, OUTSIDE).find((s) => s.kind === 'outsidemail')!;
        expect(readMailSignal(JSON.parse(JSON.stringify(signal)))).toEqual(signal);
        const cue = cueOfAction({ agentId: 'agent_r', kind: 'outsidemail' }, [{ id: 'agent_r', name: 'rhea', workspaceId: 'ws_docs' }], NOW, 'c1');
        expect(cue).toMatchObject({ kind: 'outsidemail', who: 'rhea', workspaceId: 'ws_docs' });
    });
});

const MAIL: OutsideMailProps = { id: 'msg_1', from: 'kai@shop@BetaBox', to: 'rhea', toAgentId: 'agent_r', workspaceId: 'ws_docs', station: 'BetaBox', text: 'the build is green', sentAt: OUTSIDE.sentAt };

describe('its own flow trigger', () => {
    it('the outside message, as the trigger hands it on; nothing for mail from here', () => {
        expect(outsideMailOf(OUTSIDE, RECIPIENT)).toEqual(MAIL);
        expect(outsideMailOf(LOCAL, RECIPIENT)).toBeNull();
        expect(outsideMailOf(OUTSIDE, null)).toBeNull();
    });

    it('`genie/outside_mail` is a trigger the palette offers and the runner knows', () => {
        const kind = GENIE_NODE_KINDS.find((k) => k.name === OUTSIDE_MAIL_KIND);
        expect(kind).toMatchObject({ category: 'trigger', inputs: [] });
        expect(isTriggerKind(OUTSIDE_MAIL_KIND)).toBe(true);
        expect(SUPPORTED_KINDS).toContain(OUTSIDE_MAIL_KIND);
    });

    it('it matches mail to its own workspace; an agent or sender filter narrows it', () => {
        expect(matchesOutsideMailTrigger({ workspace: 'ws_docs' }, 'ws_docs', MAIL)).toBe(true);
        expect(matchesOutsideMailTrigger({ workspace: 'ws_docs' }, 'ws_shop', MAIL)).toBe(false);
        expect(matchesOutsideMailTrigger({ workspace: 'ws_docs', agent: 'rhea' }, 'ws_docs', MAIL)).toBe(true);
        expect(matchesOutsideMailTrigger({ workspace: 'ws_docs', agent: 'atlas' }, 'ws_docs', MAIL)).toBe(false);
        expect(matchesOutsideMailTrigger({ workspace: 'ws_docs', from: 'betabox' }, 'ws_docs', MAIL)).toBe(true);
        expect(matchesOutsideMailTrigger({ workspace: 'ws_docs', from: 'gamma' }, 'ws_docs', MAIL)).toBe(false);
    });

    const doc = (config: Record<string, unknown>) => ({
        $schema: FLOW_SCHEMA_URL, version: 1,
        graph: {
            nodes: [
                { id: 't', kind: OUTSIDE_MAIL_KIND, position: { x: 0, y: 0 }, config: { workspace: 'ws_docs', ...config } },
                { id: 's', kind: 'genie/terminal_run', position: { x: 240, y: 0 }, config: { workspace: 'ws_docs', command: 'echo {{in.from}} said {{in.text}}' } },
            ],
            edges: [{ id: 't-s', source: 't', target: 's' }],
        },
    });

    it('the runner hands the message to the steps after it', async () => {
        const commands: string[] = [];
        const run = createFlowRunner({ asleep: () => false, ports: () => ({ runCommand: async (_w, command) => { commands.push(command); return { exitCode: 0, output: '' }; }, promptAgent: async () => '', addKnowledge: async () => ({ id: 'k' }) }) });
        const flow = { id: 'f', workspaceId: 'ws_docs', name: 'n', armed: true, document: doc({}), createdBy: { kind: 'user' as const }, createdAt: '', updatedAt: '', refusals: [], runs: [] };
        expect(await run(flow as never, { nodeId: 't', mail: MAIL })).toMatchObject({ outcome: 'ran' });
        expect(commands).toEqual(['echo kai@shop@BetaBox said the build is green']);
    });

    describe('the scheduler', () => {
        let dir = '';
        beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'outside-mail-')); });
        afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
        const user = { kind: 'user' as const };

        it('an armed matching flow runs, recorded as a mail run; a disarmed one and another workspace\'s do not', async () => {
            const store = await FlowStore.open(dir);
            const on = await store.create({ workspaceId: 'ws_docs', name: 'on', document: doc({}), by: user });
            const off = await store.create({ workspaceId: 'ws_docs', name: 'off', document: doc({}), by: user });
            const other = await store.create({ workspaceId: 'ws_shop', name: 'other', document: { ...doc({}), graph: { ...doc({}).graph, nodes: doc({}).graph.nodes.map((n) => ({ ...n, config: { ...n.config, workspace: 'ws_shop' } })) } }, by: user });
            await store.arm(on.id, user);
            await store.arm(other.id, user);
            const ran: string[] = [];
            const scheduler = new FlowScheduler({ store, now: Date.now, schedule: () => () => {}, run: async (flow, trigger) => { ran.push(`${flow.name}:${trigger && 'mail' in trigger ? trigger.mail.from : '-'}`); } });
            expect(scheduler.outsideMail(MAIL)).toBe(true);
            await scheduler.settled();
            expect(ran).toEqual(['on:kai@shop@BetaBox']);
            expect(store.get(on.id)!.runs.at(-1)).toMatchObject({ trigger: 'mail', outcome: 'ran' });
            expect(store.get(off.id)!.runs).toEqual([]);
            expect(store.get(other.id)!.runs).toEqual([]);
        });
    });

    it('the Flows list says what starts it', () => {
        expect(flowSummary(doc({}), NOW).trigger).toBe('When an agent on another workstation writes');
    });
});

describe('the header shows the exchange, on the right (the host side)', () => {
    const ex = { id: 'msg_1', from: 'kai@shop@BetaBox', to: 'rhea', station: 'BetaBox', at: NOW };
    const bar = (outside?: { exchanges: readonly typeof ex[]; onOpen?: () => void }) => renderToStaticMarkup(
        <TitleBar route="genie://dashboard" workstation={{ name: 'AlphaBox', healthy: true }} onNavigate={() => {}} onOpenPalette={() => {}} platform="generic" outside={outside} />,
    );

    it('while it goes on: who wrote from where, to whom, right of the spacer and before the machine name', () => {
        const html = bar({ exchanges: [ex] });
        const chip = html.indexOf('data-title-outside');
        expect(chip).toBeGreaterThan(html.indexOf('data-title-spacer'));
        expect(chip).toBeLessThan(html.indexOf('data-workstation-health'));
        expect(html).toContain('kai@shop@BetaBox');
        expect(html).toContain('rhea');
    });

    it('several at once: the newest, and how many more', () => {
        const html = bar({ exchanges: [ex, { ...ex, id: 'msg_2', from: 'lux@blog@GammaBox', at: NOW + 1 }] });
        expect(html).toContain('lux@blog@GammaBox');
        expect(html).toContain('+1');
    });

    it('CONTROL: nothing going on, nothing drawn', () => {
        expect(bar({ exchanges: [] })).not.toContain('data-title-outside');
        expect(bar()).not.toContain('data-title-outside');
    });

    it('an exchange is "going on" for a while after its last message, then it leaves', () => {
        const list = addExchange([], ex, NOW);
        expect(liveExchanges(list, NOW + OUTSIDE_EXCHANGE_MS - 1)).toHaveLength(1);
        expect(liveExchanges(list, NOW + OUTSIDE_EXCHANGE_MS + 1)).toEqual([]);
    });
});
