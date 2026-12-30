// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rules from '../src/core/compliance/review-rules.js';
import type { RunEnd } from '../src/core/compliance/runs.js';
import type { ComplianceBridge } from '../src/core/compliance-view.js';
import type { WindowScope } from '../src/core/workspace-window.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { ComplianceBody } from '../src/renderer/components/CompliancePage.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { Shell, type ShellProps } from '../src/renderer/Shell.js';
import { GAP } from './support/review-flows.js';
import { reviews, type Reviews } from './support/reviews.js';

/*
 * TYNN #1461: A CODEX TOO OLD FOR A REVIEW IS UPDATED IN TOOLCHAIN, and the card that says so leads there. A window's Settings are
 * those of the machine it shows, so in a window on another one it is that machine's Toolchain. A window with no Settings, or that may
 * change nothing there, has no such button.
 */
vi.mock('../src/core/builtin-flows.js', async (original) => {
    const real = await original<typeof import('../src/core/builtin-flows.js')>();
    return { ...real, BUILTIN_FLOWS: (await import('./support/review-flows.js')).reviewFlows(real.RUN_AGENT) };
});
registerAppIcons();

const OLD = 'Codex reviews need Codex 0.180.0 or newer, and this computer has 0.163.0. Update it in Settings, Toolchain.';
const TOO_OLD = { kind: 'no_report', reason: OLD, fix: 'toolchain' } as RunEnd;
const BUTTON = '[data-action="open-toolchain"]';

describe('on the host', () => {
    let dir: string;
    const started: Reviews[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1461t-')); });
    afterEach(async () => { for (const g of started.splice(0)) await g.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
    const genie = async (error?: Error) => { const g = await reviews(dir, error === undefined ? {} : { driver: () => { throw error; } }); started.push(g); return g; };
    const ends = async (g: Reviews) => { const r = await g.host.reviews('shop'); if (!r.ok) throw new Error('not read'); return r.reviews.find((x) => x.id === GAP)!; };
    const ran = async (error: Error) => {
        const g = await genie(error);
        expect(await g.host.runAsPerson('shop', GAP, 'person')).toEqual({ ok: true });
        for (let i = 0; i < 500 && (await ends(g)).last === null; i++) await new Promise((r) => setTimeout(r, 10));
        await g.runs.flushed();
        return (await ends(g)).last!.end;
    };

    it('a run that a too old Codex kept from starting says what mends it, and still does at the next start of Genie', async () => {
        const make = (rules as unknown as { CodexTooOld?: new (words: string) => Error }).CodexTooOld ?? Error;
        expect(await ran(new make(OLD))).toEqual(TOO_OLD);
        expect((await ends(await genie())).last!.end).toEqual(TOO_OLD);
    });

    it('CONTROL: any other reason has nothing to open', async () => {
        expect(await ran(new Error('This computer\'s own Codex settings replace the limits of a review, so it did not start.'))).toEqual({ kind: 'no_report', reason: 'This computer\'s own Codex settings replace the limits of a review, so it did not start.' });
    });
});

describe('on the card', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let root: Root, box: HTMLDivElement, went: string[];
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; went = []; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
    afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

    /** What a host answers whose one review ended so, last. */
    const bridge = (end: RunEnd): ComplianceBridge => {
        const last = { key: 'r1', on: '2026-12-28', started: '2026-12-28T10:00:00.000Z', flow: GAP, title: 'Gap review', by: 'person', end };
        const never = () => new Promise<never>(() => {});
        return {
            scope: never, record: never, answer: never, report: never, guides: never, run: never, stop: never, onRuns: () => () => {},
            reviews: async () => ({ ok: true, agent: 'atlas', reviews: [{ id: GAP, title: 'Gap review', says: 'What is open.', running: null, last, report: null }], history: [last], older: 0, unread: null, lost: false }),
        } as unknown as ComplianceBridge;
    };
    const snapshot: GenieSnapshot = { ...EMPTY_SNAPSHOT, agents: [], deckItems: [], workstation: { name: 'desk', healthy: true }, workspaces: [{ id: 'shop', name: 'Shop', path: '/w/shop', agentsKnown: true }] as GenieSnapshot['workspaces'] };
    const shell = (end: RunEnd, over: Partial<ShellProps> = {}): ReactNode => (
        <Shell route="genie://workspace/shop?view=compliance" windowScope={{ kind: 'workstation' }} snapshot={snapshot} features={EMPTY_FEATURES} servable={['dashboard', 'agent', 'workspace', 'settings']} compliance={bridge(end)}
            agentDetail={null} agentResolved selectedRowId={null} chatThread={null} pinned={null} files={NO_FILES}
            onNavigate={(to: string) => { went.push(to); }} onOpenAgent={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onCloseChat={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}}
            onSend={(async () => ({ kind: 'sent' })) as unknown as ShellProps['onSend']} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} onFeature={(() => {}) as unknown as ShellProps['onFeature']} {...over} />
    );
    const click = (selector: string) => act(async () => { box.querySelector<HTMLElement>(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
    /** The Runs tab, drawn to its history. */
    const runs = async (node: ReactNode) => {
        await act(async () => { root.render(node); });
        await click('[data-compliance-tab="runs"]');
        for (let i = 0; i < 300 && box.querySelector('[data-run]') === null; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    };
    const remote = (over: object): Partial<ShellProps> => ({ remote: { host: 'studio', driver: null, driving: true, locked: false, viewOnly: false, readonly: false, isOwner: true, onTakeControl: () => {}, onDisconnect: () => {}, ...over } as unknown as NonNullable<ShellProps['remote']> });

    it('it leads to Settings, Toolchain, with the message, beside Retry; the history has the words alone', async () => {
        await runs(shell(TOO_OLD));
        expect(box.querySelectorAll(BUTTON)).toHaveLength(1);
        expect(box.querySelector(`[data-review="${GAP}"] ${BUTTON}`)!.textContent).toBe('Open Toolchain');
        expect(box.querySelector('[data-action="run-review"]')!.textContent).toBe('Retry');
        expect(box.querySelector('[data-run]')!.textContent).toContain(OLD);
        await click(BUTTON);
        expect(went).toEqual(['genie://settings/toolchain']);
    });

    it('no other end of a run has it', async () => {
        await runs(shell({ kind: 'no_report', reason: 'Codex\'s sandbox does not run on this computer, so the review did not start.' }));
        expect(box.querySelector('[data-review-ended="no_report"]')).not.toBeNull();
        expect(box.querySelector(BUTTON)).toBeNull();
    });

    it('a window on another machine that it drives: to the Settings of that window, which are that machine\'s', async () => {
        await runs(shell(TOO_OLD, remote({})));
        await click(BUTTON);
        expect(went).toEqual(['genie://settings/toolchain']);
    });

    it.each([
        ['given one workspace, which has no Settings', { ...remote({ isOwner: false }), windowScope: { kind: 'workspace', workspaceId: 'shop', readonly: false } satisfies WindowScope }],
        ['that only watches', remote({ viewOnly: true, driving: false })],
        ['on a machine that is locked', remote({ locked: true, driving: false })],
    ] as const)('a window %s has the words and no button', async (_name, over) => {
        await runs(shell(TOO_OLD, over as Partial<ShellProps>));
        expect(box.querySelector('[data-review-ended="no_report"]')!.textContent).toContain(OLD);
        expect(box.querySelector(BUTTON)).toBeNull();
    });

    it('nor has the phone, which has no Toolchain', async () => {
        await runs(<ComplianceBody bridge={bridge(TOO_OLD)} workspaceId="shop" touch />);
        expect(box.querySelector(BUTTON)).toBeNull();
    });
});
