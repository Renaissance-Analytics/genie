// @vitest-environment happy-dom
/**
 * AGENT MAIL OVER A SHARE LINK, AS BOTH PEOPLE SEE IT (Tynn #1268). The visitor: "Agents" in the remote badge, a tick for
 * each of their own agents, and who is there. The person at the machine: one line before Allow, and a switch per person.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VisitMail } from '../src/core/guest-mail.js';
import type { PairRequest } from '../src/core/pair-confirm.js';
import { ConnectedHereBanner } from '../src/renderer/components/ConnectedHereBanner.js';
import { PairPrompt } from '../src/renderer/components/PairPrompt.js';
import { TitleBar } from '../src/renderer/components/TitleBar.js';
import { deviceChannels } from '../src/renderer/device-channels.js';
import type { FeatureAction, RemoteSection } from '../src/renderer/features.js';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let el: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el); });
afterEach(() => { act(() => root.unmount()); el.remove(); document.body.innerHTML = ''; });
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
const press = async (q: string) => { const b = document.querySelector<HTMLElement>(q); if (!b) throw new Error(`no ${q}`); await act(async () => { b.click(); }); await flush(); };

const base = (): VisitMail => ({
    host: 'studio', refusal: null,
    mine: [{ id: 'a1', name: 'scout', workspace: 'lab', on: false, closed: null }, { id: 'a2', name: 'idle', workspace: 'lab', on: false, closed: null }, { id: 'a3', name: 'genie', workspace: 'system', on: false, closed: 'takes no mail from other people' }],
    theirs: [{ name: 'atlas', workspace: 'garden', closed: null }, { name: 'shut', workspace: 'garden', closed: 'takes mail from its own workspace only' }],
});

describe('the visitor’s Agents button', () => {
    let now: VisitMail | null;
    let asked: unknown[];
    let hold: Promise<void> | null;
    const agentMail = async (change?: unknown): Promise<VisitMail | null> => {
        asked.push(change);
        if (hold) await hold;
        const c = change as { agentId?: string; on?: boolean; none?: true } | undefined;
        if (now && c) now = { ...now, mine: now.mine.map((a) => (c.none ? { ...a, on: false } : a.id === c.agentId ? { ...a, on: c.on === true } : a)) };
        return now;
    };
    const render = async (mail: typeof agentMail | undefined = agentMail) => {
        act(() => root.render(<TitleBar route="genie://dashboard" workstation={{ name: 'alphar', healthy: true }} onNavigate={() => {}} onOpenPalette={() => {}}
            remote={{ host: 'studio', driver: null, driving: false, locked: false, onDisconnect: () => {}, ...(mail ? { agentMail: mail } : {}) }} />));
        await flush();
    };
    beforeEach(() => { now = base(); asked = []; hold = null; });
    const button = () => document.querySelector('[data-action="agent-mail"]');
    const row = (id: string) => document.querySelector<HTMLElement>(`[data-agent-mail-mine="${id}"]`)!;

    it('stands beside Disconnect, and is not there where no agent mail is to be had', async () => {
        await render();
        expect(button()!.textContent).toBe('Agents');
        expect(button()!.parentElement!.closest('[data-remote-badge]')!.querySelector('[data-action="disconnect-host"]')).not.toBeNull();
        act(() => root.render(<div />));
        now = null;
        await render();
        expect(button()).toBeNull();
        act(() => root.render(<div />));
        await render(undefined as never);
    });

    it('opens on their own agents, none ticked, and who is there with why one is closed', async () => {
        await render();
        await press('[data-action="agent-mail"]');
        expect(document.querySelector('[data-agent-mail]')!.textContent).toContain('Which of your agents may message studio?');
        expect(row('a1').textContent).toContain('scout');
        expect(document.querySelectorAll('[data-agent-mail-mine] input:checked, [data-agent-mail-mine] [aria-checked="true"]')).toHaveLength(0);
        expect(row('a3').textContent).toContain('takes no mail from other people');
        expect(row('a3').getAttribute('data-closed')).toBe('true');
        const shut = document.querySelector('[data-agent-mail-theirs="shut@garden"]')!;
        expect(shut.getAttribute('data-closed')).toBe('true');
        expect(shut.textContent).toContain('takes mail from its own workspace only');
        expect(document.querySelector('[data-agent-mail-theirs="atlas@garden"]')!.getAttribute('data-closed')).toBe('false');
        expect(document.querySelector('[data-action="agent-mail-stop"]')).toBeNull();
    });

    it('a tick asks this Genie, waits for it in sight, and counts on the button; Stop all clears it', async () => {
        await render();
        await press('[data-action="agent-mail"]');
        let go = () => {};
        hold = new Promise((r) => { go = r; });
        await press('[data-agent-mail-mine="a1"] input, [data-agent-mail-mine="a1"] button');
        expect(asked.at(-1)).toEqual({ agentId: 'a1', on: true });
        expect(row('a1').getAttribute('data-busy')).toBe('true');
        hold = null;
        await act(async () => { go(); });
        await flush();
        expect(row('a1').getAttribute('data-busy')).toBe('false');
        expect(button()!.textContent).toBe('Agents 1');
        await press('[data-action="agent-mail-stop"]');
        expect(asked.at(-1)).toEqual({ none: true });
        expect(button()!.textContent).toBe('Agents');
    });

    it('why none goes, in words, and nothing to tick', async () => {
        now = { ...base(), refusal: 'studio needs a newer Genie', theirs: null };
        await render();
        await press('[data-action="agent-mail"]');
        expect(document.querySelector('[data-agent-mail]')!.textContent).toContain('studio needs a newer Genie');
        expect(document.querySelector('[data-agent-mail-mine]')).toBeNull();
    });

    it('the window asks over its own connection, for its own channel', async () => {
        const calls: unknown[][] = [];
        const channels = deviceChannels({ call: async (...args: unknown[]) => { calls.push(args); return base(); }, on: () => () => {} } as never);
        expect(await channels.agentMail('relay_1', { none: true })).toEqual(base());
        expect(calls).toEqual([['deviceLink.agentMail', 'relay_1', { none: true }]]);
    });
});

describe('the person at the machine', () => {
    const NOW = Date.UTC(2026, 10, 17, 12, 0, 0);
    const request = (readonly: boolean): PairRequest => ({ id: 'pair_1', label: 'wren', from: 'relay:wren', host: 'alphar', replaces: null, raisedAt: NOW, expiresAt: NOW + 120_000, guest: { workspace: 'Garden', readonly } });

    it('is told before Allow, for a link that carries it and no other', () => {
        act(() => root.render(<PairPrompt requests={[request(false)]} onAnswer={async () => {}} now={NOW} />));
        expect(el.textContent).toContain('Their agents could message yours.');
        act(() => root.render(<PairPrompt requests={[request(true)]} onAnswer={async () => {}} now={NOW} />));
        expect(el.textContent).not.toContain('Their agents');
    });

    const section = (connections: unknown[]) => ({ host: 'alphar', url: null, unavailable: null, locked: false, pin: null, devices: [], pairRequests: [], connections, enabled: true, firewall: false } as unknown as RemoteSection);
    const conn = (id: string, label: string, more: Record<string, unknown> = {}) => ({ id, label, isOwner: false, workspaceId: 'garden', driving: false, mode: 'control', ...more });

    it('has a switch for each person whose link carries it, for all of that person’s windows', async () => {
        const acted: FeatureAction[] = [];
        act(() => root.render(<ConnectedHereBanner remote={section([conn('c1', 'wren', { agentMail: true }), conn('c2', 'wren', { agentMail: true }), conn('c3', 'olive')])} onAction={(a) => { acted.push(a); }} onNavigate={() => {}} />));
        const wren = document.querySelector('[data-connected-mail="wren"]')!;
        expect(wren.textContent).toContain('Agent mail');
        expect(document.querySelector('[data-connected-mail="olive"]'), 'the owner’s own window has none').toBeNull();
        await press('[data-connected-mail="wren"] input, [data-connected-mail="wren"] button');
        expect(acted).toEqual([{ kind: 'remote.setAgentMail', id: 'c1', on: false }, { kind: 'remote.setAgentMail', id: 'c2', on: false }]);
    });
});
