// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { agentOpsMenu } from '../src/core/agent-ops-menu.js';
import { runControls } from '../src/core/agent-settings-view.js';
import { headerActions } from '../src/core/agent-view.js';
import type { LiveSession } from '../src/core/roster.js';
import { pageWithMenu } from './helpers/agent-page.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { control } from './helpers/control-markup.js';
import { fancyPaint, paintOf } from './helpers/fancy-paint.js';

/**
 * ONE RESTART PER SURFACE (genie#1238; the owner, 2026-10-26: "We have so many restart buttons across so many views and
 * some of them don't even work at all"). The Agent view had a header Restart (drawn ONLY when Broken, where the graceful
 * restart it called always refused), "Restart gracefully" in the ⋯ menu and again in Settings → Run, and "Restart and
 * resume" in the process-ended block; the chat had a "Restart <agent> and send" on every undelivered message. Now:
 *
 * - the Agent view has ONE `Restart` whenever the agent has a session: in its ⋯ menu, and Broken in the row that says so; and `Start`
 *   there when it has none — both the same action (`agents.restart(id, 'graceful')`, main/agent-ops-host.ts);
 * - "Restart fresh" stays in the ⋯ menu and Settings → Run: a different operation (it drops the conversation);
 * - the process-ended block says what ended and offers Open terminal and Copy log — its Restart is the header's;
 * - the chat carries ONE `Restart`, on its latest undelivered message: the restart delivers every owed message, in order.
 */

const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/tynn' };
const session = (over: Partial<LiveSession> = {}): LiveSession =>
    ({ running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, ...over }) as LiveSession;
const STATES: ReadonlyArray<{ name: string; session: LiveSession | null; control: 'restart' | 'start' }> = [
    { name: 'running, mid-turn', session: session({ turnState: 'working', cancelTurn: true }), control: 'restart' },
    { name: 'idle', session: session(), control: 'restart' },
    { name: 'Broken', session: session({ running: false, turnState: 'failed', failure: { reason: 'ACP stream closed · exit 137', fixes: ['Restart'] } as never }), control: 'restart' },
    { name: 'Broken in preparation', session: session({ turnState: 'failed', failure: { reason: 'Preparation failed', fixes: ['Restart'] } as never }), control: 'restart' },
    { name: 'account paused', session: session({ accountPaused: { reason: 'billing', words: 'paused' } as never }), control: 'restart' },
    { name: 'its run ended (exited, kept in the host)', session: session({ running: false, turnState: 'stopped' }), control: 'start' },
    { name: 'stopped / never started', session: null, control: 'start' },
];
const ops: AgentOpsProps = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null, onRestart: () => {}, onSwitchDriver: () => {}, onDiagnose: () => {}, onPreviewDelete: () => {}, onConfirmDelete: () => {}, onCancelDelete: () => {}, onSetMode: () => {}, onSetAccessScope: () => {}, onSetBudget: () => {} } as unknown as AgentOpsProps;
const page = (s: LiveSession | null, tab: 'stream' | 'settings' = 'stream', more: object = {}) =>
    pageWithMenu(<AgentView {...more} agent={agent} session={s} rows={[]} tab={tab} lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 2_000} workspace={{ id: 'tynn', name: 'Tynn.ai', path: '/w/tynn' }} log={['last words']} ops={ops} />);
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe('the Agent view: one Restart (or Start) in every state', () => {
    for (const s of STATES) {
        it(`${s.name}: exactly one ${s.control === 'restart' ? 'Restart' : 'Start'}, and no other restart control`, () => {
            const actions = headerActions(s.session, 'declared');
            expect({ restart: actions.restart, start: actions.start }).toEqual({ restart: s.control === 'restart', start: s.control === 'start' });
            for (const tab of ['stream', 'settings'] as const) {
                const { html: all, menu } = page(s.session, tab), inRow = count(all, /data-action="restart"/g), inMenu = count(menu, /data-menu-item="restart"/g);
                expect(inRow + inMenu).toBe(s.control === 'restart' ? 1 : 0);
                // Broken, it is in sight with no menu to open.
                expect(inRow).toBe(actions.openTerminal ? 1 : 0);
                expect(count(all, /data-action="start"/g)).toBe(s.control === 'start' ? 1 : 0);
                // The duplicates that are gone: the menu's and Run's "Restart gracefully", the process-ended block's own.
                expect(all + menu).not.toContain('restart-graceful');
                expect(all + menu).not.toContain('restart-resume');
            }
        });
    }

    it('Restart of a Broken agent has the colour of Genie’s main buttons, and nothing over it (Tynn #1720)', () => {
        const seen = (name: string) => page(STATES.find((s) => s.name === name)!.session);
        expect(paintOf(control(seen('Broken').html, 'data-action="restart"')!.open)).toEqual(fancyPaint('blue', 'xs'));
        // CONTROL: of an agent that runs it is one line of the menu, and no button in sight.
        expect(control(seen('idle').html, 'data-action="restart"')).toBeNull();
        expect(seen('idle').menu).toContain('data-menu-item="restart"');
    });

    it.each([
        ['its card has the answer', { onFixStart: async () => ({ ok: true as const }) }, 'plain'],
        ['CONTROL: this window may not press it', { onFixStart: async () => ({ ok: true as const }), startInstead: 'Ask who has full control.' }, 'blue'],
        ['CONTROL: the card has no button here', {}, 'blue'],
    ] as const)('one main button (Tynn #1664): a failed start, and %s: Restart is %s there', (_what, more, colour) => {
        const start = { cause: 'unknown' as const, words: 'Claude Code loaded a plugin that is not let in.', said: [], ended: null, without: 'plugin' as const };
        const failed = session({ running: false, turnState: 'failed', failure: { reason: start.words, fixes: ['Restart'], start } as never });
        const { html } = page(failed, 'stream', more), blue = fancyPaint('blue', 'xs'), restart = paintOf(control(html, 'data-action="restart"')!.open);
        const answer = control(html, 'data-action="start-fix"');
        if (colour === 'plain') { expect(paintOf(answer!.open)).toEqual(blue); expect(restart.filter((c) => /blue/.test(c))).toEqual([]); }
        else { expect(answer).toBeNull(); expect(restart).toEqual(blue); }
    });

    it('the operations menu and Settings → Run keep only the different operation: Restart fresh', () => {
        const ids = agentOpsMenu(agent, undefined, { running: true }).map((i) => i.id);
        expect(ids).toContain('restart-fresh');
        expect(ids).not.toContain('restart-graceful');
        expect(runControls(agent, true).map((i) => i.id)).toEqual(['stop-agent', 'restart-fresh', 'diagnose']);
    });

    it('an observed (Take Over) agent is not Genie’s to restart: neither control', () => {
        expect(headerActions(null, 'observed')).toMatchObject({ restart: false, start: false });
    });
});

describe('the chat: one Send all now for every undelivered message (Tynn #702; the one Restart, genie#1238)', () => {
    const thread = (messages: ChatThread['messages']): ChatThread => ({ agentId: 'a1', name: 'lark', fidelity: 'declared', unread: null, context: null, messages });
    const undelivered = (id: string, at: number) => ({ id, who: 'you' as const, from: 'you', text: `message ${id}`, delivered: false, at, resend: 'restart' as const });

    it('two undelivered messages to an agent that is not running: one Send all now, and each its own remove', () => {
        const restarted: string[] = [];
        const html = renderToStaticMarkup(<ChatFlyout thread={thread([undelivered('d1', 1_000), undelivered('d2', 2_000)])} onSend={() => {}} onClose={() => {}} onRestartAndSend={(id) => restarted.push(id)} onDiscardDraft={() => {}} />);
        expect(count(html, /data-action="send-all"/g)).toBe(1);
        expect(control(html, 'data-action="send-all"')).toMatchObject({ tag: 'button', fancy: true, text: 'Send all now' });
        expect(count(html, /data-action="restart"/g)).toBe(0);
        expect(html).not.toContain('restart-and-send');
        // Each is still said to be undelivered, and each can still be removed.
        expect(count(html, /data-chat-undelivered=/g)).toBe(2);
        expect(count(html, /data-action="remove-draft"/g)).toBe(2);
    });
});

describe('every Start and Restart control in the window calls the ONE restart', () => {
    const app = readFileSync(join(__dirname, '..', 'src', 'renderer', 'App.tsx'), 'utf8');
    it('no Start or Restart control starts an agent another way (`openAgent` was Start, the Dashboard lane, the phone and the chat)', () => {
        // Red on main: five calls — four controls whose `openAgent` did nothing for an agent whose run had ended. The one
        // left is NAVIGATION (opening an agent starts or reattaches it, and never restarts a Broken one you came to read).
        expect(app.match(/\.openAgent\(/g) ?? []).toHaveLength(1);
        expect(app).toMatch(/onOpenAgent=\{\(id\) => \{[\s\S]{0,600}?resolvedBridge\?\.openAgent\(id\);/);
        // Both answer the button that asked (Tynn #1285), so what they do has a name.
        expect(app).toMatch(/const startSaid = \(agentId: string\): Promise<void> => \{[^{}]*?overOnDock\([^{}]*?return restartOne\(agentId\)\.then\(/);
        expect(app).toContain('onStartAgent={startSaid}');
        expect(app).toContain('onRestartAgent={startSaid}');
    });
    it('the graceful restart is asked for in one place, which every control goes through', () => {
        expect(app.match(/agents\.restart\([^)]*'graceful'\)/g) ?? []).toHaveLength(2); // the window's, and the phone's
    });
});
