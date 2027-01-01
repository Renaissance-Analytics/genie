import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { OwnWorkstation } from '../src/main/own-workstation-reader.js';
import { RelayHostService, type RelayHostServicePorts } from '../src/main/relay-host-service.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import type { GenieSnapshot } from '../src/renderer/bridge.js';

/*
 * THE HOST PICKER IN THE TITLE BAR (beta.61 as shipped; the owner lost it). It is always there: a dial is genie-host's, and
 * Tynn decides the grant.
 */
const snapshot = { agents: [], osAgent: null, workspaces: [{ id: 'w', path: '/w', name: 'w', agentsKnown: true, asleep: false }], deckItems: [], signals: {}, workstation: { name: 'studio', healthy: true } } as unknown as GenieSnapshot;
const connectProps = { state: null, remembered: [], onConnect: () => {}, onDisconnect: () => {}, tynnWorkstations: { ok: true as const, workstations: [{ id: 'ws_d', name: 'aion' }] }, onOpenWorkstation: () => {}, onOpenLink: () => {}, onRefresh: () => {} };
const titleBar = (tynnWorkstation: unknown): string => renderToStaticMarkup(
    <Shell
        route="genie://dashboard" snapshot={snapshot} servable={['dashboard', 'agent', 'workspace']} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null}
        onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}}
        answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}}
        features={{ ...EMPTY_FEATURES, remote: { host: 'studio', url: null, unavailable: 'stopped', locked: false, pin: null, devices: [], connections: [], enabled: false, firewall: true, tynnWorkstation } } as unknown as FeatureData}
        remoteConnect={connectProps as never}
    />,
);
const PICKER = 'data-system-icon="Connect"';

describe('what the person sees', () => {
    it.each([['registered with Tynn', { registered: true, host: 'https://tynn.ai', workstationId: 'ws_me' }], ['not registered', { registered: false, reason: 'sign in to Tynn to register this machine' }],
        ['genie-host has not said yet', null]])('%s: the host picker is in the title bar', (_name, said) => {
        expect(titleBar(said)).toContain(PICKER);
    });
});

describe('a question to Tynn that got no answer is asked again until it is answered', () => {
    const ANSWERED = { answered: true, words: 'this workstation' } as const, SILENT = { answered: false, words: 'no answer (HTTP 503)' } as const;
    function service(answers: OwnWorkstation[]) {
        const waits: number[] = [];
        let fire: (() => void) | null = null;
        const ports = {
            account: () => ({ host: () => 'https://tynn.test', status: () => ({ signedIn: true }), request: async () => ({}) as never }),
            workstation: { identity: async () => ({ workstationId: 'ws_me', fingerprint: 'fp' }), ensure: async () => ({ ok: true, workstationId: 'ws_me' }) as never, legacyDone: async () => null },
            enabled: () => false,
            readOwn: async () => (answers.length > 1 ? answers.shift()! : answers[0]!),
            start: () => { throw new Error('not started here'); },
            onChange: () => {},
            schedule: (ms: number, fn: () => void) => { waits.push(ms); fire = fn; return () => { fire = null; }; },
        } as unknown as RelayHostServicePorts;
        return { s: new RelayHostService(ports), waits, tick: async () => { const f = fire; fire = null; f?.(); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); } };
    }

    it('no answer, no answer, then one: nobody has to ask, and the waits grow', async () => {
        const r = service([SILENT, SILENT, ANSWERED]);
        await r.s.register();
        expect([r.s.answered(), r.waits.length]).toEqual([false, 1]);
        await r.tick();
        expect(r.waits).toHaveLength(2);
        expect(r.waits[1]!).toBeGreaterThan(r.waits[0]!);
        await r.tick();
        expect([r.s.answered(), r.waits.length]).toEqual([true, 2]);
    });

    it('CONTROL: answered at once, nothing is scheduled', async () => {
        const r = service([ANSWERED]);
        await r.s.register();
        expect(r.waits).toEqual([]);
    });
});
