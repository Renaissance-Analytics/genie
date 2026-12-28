// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { shortDateTime } from '../src/core/clock-words.js';
import { rateLimitWarning, type Headroom } from '../src/core/headroom.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { saveNote, saveNoteChoice, SAVE_NOTE_SETTING, type SaveNote, type SaveNoteInput } from '../src/core/save-note.js';
import { sectionOf } from '../src/core/settings-nav.js';
import { SETTINGS } from '../src/core/settings.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import { SessionHost } from '../src/main/session-host.js';
import { AccountsSettings } from '../src/renderer/components/AccountsSettings.js';
import { sourceRateLimitNotice, SOURCE_NOTICE_NOW } from './fixtures/rate-limit-source.js';

/** THE NOTE THAT TELLS AN AGENT TO SAVE ITS LIMIT (Tynn #1441): only when no other account takes over, unless the person chose otherwise. */
const NOW = SOURCE_NOTICE_NOW, H = 3_600_000;
type Win = readonly [window: string, leftPct: number, resetsAtMs: number];
const room = (...windows: Win[]): Headroom => ({
    plan: null, window: windows[0]?.[0] ?? '5h', leftPct: windows[0]?.[1] ?? 0, resetsAtMs: windows[0]?.[2] ?? NOW, over: false,
    windows: windows.map(([window, leftPct, resetsAtMs]) => ({ window, usedPct: 100 - leftPct, leftPct, resetsAtMs, over: false })),
});
const LOW = room(['5h', 6, NOW + 2 * H], ['7d', 40, NOW + 90 * H]);
const SUB = { provider: 'claude', signedIn: true, payment: 'subscription' } as const;
const input = (more: Partial<SaveNoteInput> & { other?: Headroom | null } = {}): SaveNoteInput => ({
    choice: 'no-room', switches: true, provider: 'claude', accountId: 'a', room: LOW, known: [{ id: 'a', ...SUB }, { id: 'b', ...SUB }],
    reading: (id) => (id === 'b' ? more.other ?? null : null), refusedUntil: () => null, now: NOW, ...more,
});
const says = (note: SaveNote): string | null => rateLimitWarning(LOW, NOW, note);
const PLAIN = 'You have 6% until you hit your rate limit. Reduce the size of your work per turn to minimize loss';
const alone = (at: number) => `You have 6% until you hit your rate limit, and no other account can take over: the first limit resets ${shortDateTime(at)}. Reduce the size of your work per turn to minimize loss`;

describe('whether the note goes', () => {
    it('not when another account has more than 10% left in every window and Genie switches by itself', () => {
        expect(says(saveNote(input({ other: room(['5h', 80, NOW + H], ['7d', 11, NOW + 50 * H]) })))).toBeNull();
    });
    it.each([
        ['its 5-hour window is nearly used', room(['5h', 10, NOW + H], ['7d', 90, NOW + 50 * H])],
        ['its week is nearly used', room(['5h', 90, NOW + H], ['7d', 4, NOW + 50 * H])],
        ['a window of one model is nearly used', room(['5h', 90, NOW + H], ['7d', 90, NOW + 50 * H], ['7d opus', 0, NOW + 50 * H])],
        ['its reading is not known', null],
        ['its nearly used window has reset since, and it was not read again', room(['5h', 3, NOW - H])],
    ])('it goes when, on the other account, %s', (_name, other) => {
        expect(says(saveNote(input({ other })))).toMatch(/^You have 6% .*no other account can take over/);
    });
    it('it goes when the other one is signed out, is or may be paid per use, is of another provider, or is refused by the provider', () => {
        const other = room(['5h', 80, NOW + H]);
        for (const b of [{ signedIn: false }, { payment: 'perUse' as const }, { payment: 'unknown' as const }, { provider: 'codex' }]) {
            expect(says(saveNote(input({ other, known: [{ id: 'a', ...SUB }, { id: 'b', ...SUB, ...b }] }))), JSON.stringify(b)).toContain('no other account can take over');
        }
        expect(says(saveNote(input({ other, refusedUntil: (id) => (id === 'b' ? NOW + H : null) })))).toContain('no other account can take over');
        expect(says(saveNote(input({ other })))).toBeNull();
    });
    it('with nobody left it names when the first account can go on: every limit of it that is nearly used has reset by then', () => {
        // The agent's own in 2 h; the other one's 5 hours in 1 h, but its week in 50.
        expect(says(saveNote(input({ other: room(['5h', 0, NOW + H], ['7d', 2, NOW + 50 * H]) })))).toBe(alone(NOW + 2 * H));
        expect(says(saveNote(input({ other: room(['5h', 0, NOW + H], ['7d', 60, NOW + 50 * H]) })))).toBe(alone(NOW + H));
        expect(says(saveNote(input({ other: room(['5h', 70, NOW + H]), refusedUntil: (id) => (id === 'b' ? NOW + H / 2 : null) })))).toBe(alone(NOW + H / 2));
        expect(says(saveNote(input({ known: [{ id: 'a', ...SUB }] })))).toBe(alone(NOW + 2 * H));
    });
    it('switching on ask or off: as before, whatever the other account has', () => {
        for (const other of [room(['5h', 80, NOW + H]), null]) expect(says(saveNote(input({ switches: false, other })))).toBe(PLAIN);
    });
    it('Always and Never do what they say', () => {
        const other = room(['5h', 80, NOW + H]);
        expect(says(saveNote(input({ choice: 'always', other })))).toBe(PLAIN);
        expect(says(saveNote(input({ choice: 'always' })))).toBe(alone(NOW + 2 * H));
        expect(says(saveNote(input({ choice: 'never' })))).toBeNull();
        expect(says(saveNote(input({ choice: 'never', switches: false })))).toBeNull();
    });
    it('CONTROL: with more than 10% left there is no note, whatever was chosen', () => {
        expect(rateLimitWarning(room(['5h', 11, NOW + H]), NOW, { nobody: true, firstResetAtMs: NOW + H })).toBeNull();
    });
});

describe('the setting', () => {
    it('is on the Providers page, and an unset or unknown value is the default', () => {
        const def = SETTINGS.find((s) => s.key === SAVE_NOTE_SETTING);
        expect(def).toMatchObject({ scope: 'host', type: 'enum', options: ['no-room', 'always', 'never'], default: 'no-room' });
        expect(sectionOf(SAVE_NOTE_SETTING)).toBe('providers');
        expect([undefined, 'sometimes', 'always', 'never'].map(saveNoteChoice)).toEqual(['no-room', 'no-room', 'always', 'never']);
    });
    it('Settings shows the three choices with one line of what it does, and sets the one that is pressed', async () => {
        const box = document.body.appendChild(document.createElement('div')), root = createRoot(box), set: string[] = [];
        await act(async () => { root.render(<AccountsSettings snapshot={{ providers: [], offers: [] }} offerWindows="both" onSetOfferWindows={() => {}} saveNote={undefined} onSetSaveNote={(v) => set.push(v)} />); });
        const block = box.querySelector('[data-save-note]')!;
        expect(block.textContent).toContain('Tell agents to save when the limit is nearly used');
        expect(block.querySelectorAll('p')).toHaveLength(1);
        const choice = (label: string) => [...block.querySelectorAll<HTMLElement>('button, [role="radio"], label')].find((e) => e.textContent?.trim() === label)!;
        for (const label of ['Only when no other account has room', 'Always', 'Never']) expect(choice(label), label).toBeTruthy();
        await act(async () => { choice('Never').click(); });
        expect(set).toEqual(['never']);
        await act(async () => { root.unmount(); });
        box.remove();
    });
    it('genie-host reads it as each prompt goes, by the rules and accounts of the automatic switch', () => {
        const host = readFileSync(join(__dirname, '..', 'src/main/genie-host.ts'), 'utf8').replace(/\r\n/g, '\n');
        const wired = /saveNote: \(provider, accountId, room\) => saveNote\(\{[\s\S]*?\}\),\n/.exec(host)?.[0] ?? '';
        expect(wired).toContain('saveNoteChoice(settings.snapshot()[SAVE_NOTE_SETTING])');
        expect(wired).toContain('accountsToSwitchTo()');
        expect(wired).toContain("settings.snapshot()[ACTIVE_OUT_SETTING] === 'switch'");
        expect(wired).toContain('refusedUntil');
        expect(host).toContain('providers: () => SWITCHED_BY_GENIE');
        expect(wired).toContain('SWITCHED_BY_GENIE.includes(provider)');
    });
});

describe('in a running agent', { timeout: 30_000 }, () => {
    const dirs: string[] = [], hosts: SessionHost[] = [];
    afterEach(async () => {
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });
    async function running(note: () => SaveNote) {
        const dir = await mkdtemp(join(tmpdir(), 'genie-1441-'));
        dirs.push(dir);
        const account: AccountRecord = {
            id: `account_${'1'.repeat(32)}`, provider: 'claude', label: 'Account 1', labelEdited: true, home: '/home/.claude', legacy: false,
            identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: '/genie/accounts/claude/1', method: 'subscription',
        };
        const wires: string[] = [], asked: unknown[][] = [];
        let events: DriverEvents = {}, on = false;
        const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
        const host = new SessionHost({
            userData: dir, processTree: tree, stopGraceMs: 0, activeAccount: () => account, threadInAccount: () => 'present',
            saveNote: (...args) => { asked.push(args); return note(); },
            driverFor: () => (o) => {
                events = o.events;
                const driver: SessionDriver = { start: () => { on = true; }, prompt: (p) => { wires.push(typeof p === 'string' ? p : JSON.stringify(p)); }, cancel: () => Promise.resolve(), kill: () => { on = false; }, get running() { return on; }, get cliSessionId() { return null; } };
                return driver;
            },
        });
        hosts.push(host);
        const agent: AgentRecord = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' });
        expect(host.start(agent, dir)).toEqual({ ok: true });
        const turn = (left: number) => { events.onUpdate?.(sourceRateLimitNotice('claude', left, Date.now() + H)); events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }); };
        return { wires, asked, account, turn, send: (text: string) => { host.prompt(agent.id, text); } };
    }

    it('it is asked as the prompt goes, for the account the agent is on, and a note that was due is dropped once another account has room', async () => {
        let now: SaveNote = { nobody: true, firstResetAtMs: null };
        const r = await running(() => now);
        r.send('first'); r.turn(5);
        // The other account was read meanwhile.
        now = null;
        r.send('second');
        expect(r.wires.at(-1)).toBe('second');
        expect(r.asked.at(-1)).toEqual(['claude', r.account.id, expect.objectContaining({ windows: expect.any(Array) })]);
        r.turn(5);
        now = { nobody: true, firstResetAtMs: null };
        r.send('third');
        expect(r.wires.at(-1)).toBe('You have 5% until you hit your rate limit, and no other account can take over. Reduce the size of your work per turn to minimize loss\n\n---\n\nthird');
    });
    it('CONTROL: it is not asked while nothing is due', async () => {
        const r = await running(() => null);
        r.send('first'); r.turn(60); r.send('second');
        expect(r.asked).toEqual([]);
        expect(r.wires).toEqual(['first', 'second']);
    });
});
