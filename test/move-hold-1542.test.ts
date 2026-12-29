import { describe, expect, it } from 'vitest';
import { moveWhen, type MoveState } from '../src/core/account-move.js';
import { HOLD_MS, moveHold, outOfRoom } from '../src/core/move-hold.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';

/**
 * WHAT HOLDS A MOVE TO ANOTHER ACCOUNT (Tynn #1542): the helpers that worked at the switch, until they are done; commands, and what was
 * started after the switch, for 30 minutes. Times are minutes from the switch. Fixtures name no person.
 */
const T0 = 1_800_000_000_000, MIN = 60_000, at = (min: number): number => T0 + min * MIN;
const row = (min: number, event: unknown): TimedEvent => ({ id: `r${min}`, at: at(min), event: event as StreamEvent });
const task = (min: number, event: string, taskId: string, more: Record<string, unknown> = {}): TimedEvent =>
    row(min, { kind: 'notice', task: { event, taskId, toolUseId: `call-${taskId}`, taskType: null, description: null, ambient: false, status: null, summary: null, outputFile: null, endTime: null, ...more } });
const helper = (min: number, id: string, more: Record<string, unknown> = {}) => task(min, 'started', id, { taskType: 'local_agent', ...more });
const command = (min: number, id: string, more: Record<string, unknown> = {}) => task(min, 'started', id, { taskType: 'local_bash', ...more });
const step = (min: number, id: string) => task(min, 'progress', id);
const over = (min: number, id: string, status = 'completed') => task(min, 'ended', id, { status });
const live = (min: number, ...ids: string[]) => row(min, { kind: 'notice', tasks: ids.map((taskId) => ({ taskId, taskType: 'local_agent', description: 'x', ambient: false })) });
const held = (rows: TimedEvent[], now: number) => moveHold(rows, T0, at(now)).hold;

describe('what holds a move', () => {
    it('nothing at work holds nothing', () => {
        expect(moveHold([], T0, T0)).toEqual({ hold: null, next: null });
        expect(held([helper(-9, 'a'), over(-1, 'a')], 0)).toBeNull();
    });

    it('helpers that worked at the switch hold it until they are done, for hours if they go on', () => {
        const rows = [helper(-20, 'a'), helper(-1, 'b')];
        expect(held(rows, 0)).toEqual({ helpers: 2, commands: 0, until: null });
        for (let m = 20; m <= 200; m += 20) rows.push(step(m, 'a'));
        rows.push(over(30, 'b'));
        expect(held(rows, 210)).toEqual({ helpers: 1, commands: 0, until: null });
        rows.push(over(211, 'a'));
        expect(held(rows, 211)).toBeNull();
    });

    it('a helper that shows no step for 30 minutes holds it no longer, and it is known when to look again', () => {
        const rows = [helper(-5, 'a'), step(10, 'a')];
        expect(moveHold(rows, T0, at(39))).toEqual({ hold: { helpers: 1, commands: 0, until: null }, next: at(40) });
        expect(held(rows, 40)).toBeNull();
        // A call of its own, and one of what it started, are steps too.
        expect(held([...rows, row(39, { kind: 'tool', toolCallId: 'x', parentToolCallId: 'call-a', title: 'Read', status: 'completed' })], 60)).not.toBeNull();
        expect(held([...rows, helper(39, 'nested', { parentTaskId: 'a' })], 60)).not.toBeNull();
    });

    it('a helper in the foreground holds it as well; a command its helper or the agent waits on is that one\'s own step', () => {
        expect(held([helper(-1, 'a', { backgrounded: false })], 1)).toEqual({ helpers: 1, commands: 0, until: null });
        expect(held([command(-1, 'c', { backgrounded: false })], 1)).toBeNull();
    });

    it('a command, however long it ran before, holds it for 30 minutes from the switch and no longer', () => {
        const rows = [command(-600, 'server')];
        expect(moveHold(rows, T0, at(29))).toEqual({ hold: { helpers: 0, commands: 1, until: at(30) }, next: at(30) });
        expect(held(rows, 30)).toBeNull();
        expect(held([...rows, over(5, 'server')], 6)).toBeNull();
    });

    it('a command the provider never reported on holds it for the same time', () => {
        const rows = [row(-1, { kind: 'tool', toolCallId: 'sh', name: 'Bash', title: 'Bash', status: 'completed', rawInput: { command: 'npm run watch', run_in_background: true } })];
        expect(held(rows, 1)).toEqual({ helpers: 0, commands: 1, until: at(30) });
        expect(held(rows, 30)).toBeNull();
    });

    it('a helper that has stopped and waits on a command of its own: the command holds it, for 30 minutes', () => {
        const rows = [helper(-9, 'a'), command(-8, 'c', { parentTaskId: 'a' })];
        // While the helper works, its command is no line of its own.
        expect(held(rows, 1)).toEqual({ helpers: 1, commands: 0, until: null });
        rows.push(over(2, 'a'));
        expect(held(rows, 3)).toEqual({ helpers: 0, commands: 1, until: at(30) });
        expect(held(rows, 30)).toBeNull();
    });

    it('new helpers cannot put it off for ever: 30 minutes after the switch, or after the last one from before it', () => {
        const rows = [helper(1, 'n1')];
        expect(held(rows, 29)).toEqual({ helpers: 1, commands: 0, until: at(30) });
        rows.push(over(20, 'n1'), helper(20, 'n2'), step(29, 'n2'));
        expect(held(rows, 30)).toBeNull();
        const later = [helper(-1, 'a'), step(60, 'a'), over(80, 'a'), helper(75, 'n', {}), command(76, 'c')];
        expect(held(later, 81)).toEqual({ helpers: 1, commands: 1, until: at(110) });
        expect(held(later, 110)).toBeNull();
    });

    it('a helper that was done and is continued counts as started then, however often', () => {
        const rows = [helper(-60, 'a'), over(10, 'a')];
        for (let m = 11; m < 60; m += 2) rows.push(helper(m, 'a'), over(m + 1, 'a'));
        rows.push(helper(61, 'a'));
        // 10 is when it was first done; what came after holds it until 40.
        expect(held(rows.filter((r) => r.at! <= at(39)), 39)).toMatchObject({ until: at(40) });
        expect(held(rows, 61)).toBeNull();
        // The provider's list says that it runs again before its own start does.
        expect(held([helper(-60, 'a'), over(-1, 'a'), live(5, 'a'), helper(5, 'a')], 6)).toMatchObject({ until: at(30) });
    });

    it('a new process has none of it, and Claude Code\'s own tasks are nobody\'s work', () => {
        expect(held([helper(-1, 'a'), row(1, { kind: 'run' })], 2)).toBeNull();
        expect(held([helper(-1, 'a', { ambient: true })], 2)).toBeNull();
    });

    it('it is 30 minutes', () => { expect(HOLD_MS).toBe(30 * MIN); });
});

describe('whether the old account has room for it', () => {
    const w = (leftPct: number, resets = 60, over = false) => ({ window: '5h', usedPct: 100 - leftPct, leftPct, resetsAtMs: at(resets), over });
    it('3 % or less in any window is no room; a window past its reset is, and no reading is not a limit', () => {
        expect(outOfRoom([w(4), w(80)], T0)).toBe(false);
        expect(outOfRoom([w(80), w(3)], T0)).toBe(true);
        expect(outOfRoom([w(50, 60, true)], T0)).toBe(true);
        expect(outOfRoom([w(0, -1)], T0)).toBe(false);
        expect(outOfRoom([], T0)).toBe(false);
    });
});

describe('when it moves', () => {
    const s = (over: Partial<MoveState> = {}): MoveState => ({ usable: true, approval: false, accountBusy: false, limitIdle: false, editing: false, starting: false, inTurn: false, inCall: false, begun: true, cooling: false, failedIdle: false, due: false, last: false, ...over });
    it('held, whatever its own turn does and whoever writes; the limit of the old account ends that', () => {
        expect(moveWhen(s({ holds: true }))).toBe('holds');
        expect(moveWhen(s({ holds: true, inTurn: true, inCall: true, due: true, last: true }))).toBe('holds');
        expect(moveWhen(s({ holds: true, idle: true }))).toBe('holds');
        expect(moveWhen(s({ holds: true, limitIdle: true }))).toBe('now');
        expect(moveWhen(s({ holds: false, inTurn: true }))).toBe('now');
    });
    it('Genie\'s own way back waits as it did', () => { expect(moveWhen(s({ holds: true, quiet: false }))).toBe('quiet'); });
});
