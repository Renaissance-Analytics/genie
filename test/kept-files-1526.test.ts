import { describe, expect, it } from 'vitest';
import { amountWords, claudeProcesses, DAY_MS, dueFiles, FIRST_RULE, GB, KEEP_DAYS, kindOf, laterWords, LIMIT_GB, NEARLY_FULL_BYTES, noticeDue, ruleFrom, setWords, unsureVersion, unsureWords, type KeptFile, type KeptPlan } from '../src/core/kept-files.js';

/** WHICH OF THE FILES BESIDE AN AGENT'S CHAT GO, AND THE WORDS (Tynn #1526). */
const NOW = Date.parse('2027-01-10T12:00:00Z');
const helper = (id: string, gb: number, days: number | null): KeptFile => ({ rel: `subagents/agent-${id}.jsonl`, kind: 'helper', bytes: gb * GB, usedAt: days === null ? null : NOW - days * DAY_MS });
const ids = (list: readonly KeptFile[]) => list.map((f) => f.rel.replace(/^.*agent-|\.jsonl$/g, ''));

describe('what goes', () => {
    it('THE OLDEST FIRST, and no more than it takes to be under the limit', () => {
        expect(ids(dueFiles([helper('new', 1, 8), helper('old', 1, 30), helper('mid', 1, 20), helper('mid2', 1, 19)], FIRST_RULE, NOW))).toEqual(['old', 'mid']);
    });
    it('nothing at the limit, and one file for one byte over it', () => {
        const at = [helper('a', 1, 30), helper('b', 1, 20)];
        expect(dueFiles(at, FIRST_RULE, NOW)).toEqual([]);
        expect(ids(dueFiles([...at, { ...helper('c', 0, 10), bytes: 1 }], FIRST_RULE, NOW))).toEqual(['a']);
    });
    it('NOTHING OF THE LAST DAYS, however far over the limit', () => {
        expect(dueFiles([helper('a', 9, 6.99), helper('b', 9, 0)], FIRST_RULE, NOW)).toEqual([]);
        expect(ids(dueFiles([helper('a', 9, 7), helper('b', 9, 0)], FIRST_RULE, NOW))).toEqual(['a']);
        expect(dueFiles([helper('a', 9, 29)], { gb: 2, days: 30 }, NOW)).toEqual([]);
    });
    it('NOTHING WHOSE AGE IS UNKNOWN OR IN THE FUTURE, but it counts in the size', () => {
        expect(ids(dueFiles([helper('unknown', 9, null), helper('future', 9, -3), helper('a', 1, 30)], FIRST_RULE, NOW))).toEqual(['a']);
    });
    it('NO HELPER THAT IS CUT OFF OR WAITED FOR: the next oldest goes in its place', () => {
        expect(ids(dueFiles([helper('cut', 2, 90), helper('a', 2, 30), helper('b', 1, 20)], FIRST_RULE, NOW, new Set(['cut'])))).toEqual(['a', 'b']);
    });
    it('only what Claude Code is known to put there: a helper\'s chat and a long result', () => {
        expect(['subagents/agent-a1b2.jsonl', 'tool-results/b7.txt'].map(kindOf)).toEqual(['helper', 'result']);
        expect(['subagents/agent-a1b2.meta.json', 'subagents/model-calls/calls.jsonl.record', 'subagents/deep/agent-a1.jsonl', 'tool-results/deep/b7.txt', 'agent-a1.jsonl', 'notes.txt', '../x.jsonl', 'subagents/agent-../x.jsonl'].map(kindOf)).toEqual(Array(8).fill(null));
    });
});

describe('the limit', () => {
    it('is one of the steps and nothing else; never under seven days', () => {
        expect(ruleFrom({ gb: 5, days: 30 })).toEqual({ gb: 5, days: 30 });
        for (const bad of [null, undefined, {}, 'x', { gb: 3, days: 7 }, { gb: 2, days: 0 }, { gb: '2', days: 7 }, { gb: 2 }, { gb: 0, days: 7 }]) expect(ruleFrom(bad)).toBeNull();
        expect([LIMIT_GB.includes(FIRST_RULE.gb), KEEP_DAYS.includes(FIRST_RULE.days), Math.min(...KEEP_DAYS)]).toEqual([true, true, 7]);
    });
});

describe('the words', () => {
    const plan = (over: Partial<KeptPlan>): KeptPlan => ({ id: 'p', rule: FIRST_RULE, now: { files: 214, bytes: 1.5 * GB, agents: 1, from: 1, to: 2 }, later: { files: 0, bytes: 0, agents: [] }, ...over });
    it('one file is a file, and nothing is Nothing', () => {
        expect(amountWords({ files: 1, bytes: 2048, agents: 1 })).toBe('1 file, 2.0 KB, of 1 agent');
        expect(amountWords({ files: 3164, bytes: 12.2 * GB, agents: 22 })).toBe('3,164 files, 12.2 GB, of 22 agents');
        expect(amountWords({ files: 0, bytes: 0, agents: 0 })).toBe('Nothing');
    });
    it('what goes later is named by its agents', () => {
        const later = (...agents: string[]) => laterWords({ files: agents.length, bytes: 4 * GB, agents });
        expect(later()).toBeNull();
        expect(later('atlas')).toBe('4.0 GB of atlas, when it next stops');
        expect(later('atlas', 'nova')).toBe('4.0 GB of atlas and nova, when they next stop');
        expect(later('atlas', 'nova', 'orion', 'vega')).toBe('4.0 GB of atlas, nova and 2 more, when they next stop');
    });
    it('the button names what it does, and removes nothing where there is nothing', () => {
        expect(setWords(plan({}))).toBe('Set the limit and remove 1.5 GB');
        expect(setWords(plan({ now: { files: 0, bytes: 0, agents: 0, from: null, to: null } }))).toBe('Set the limit');
    });
});

describe('the notice of a disk that is nearly full', () => {
    const at = { free: NEARLY_FULL_BYTES - 1, kept: GB, rule: null, left: 0, putAwayAt: null, now: NOW } as const;
    it('comes below the size, and not when nothing is known or nothing is kept', () => {
        expect(noticeDue(at)).toBe(true);
        expect([noticeDue({ ...at, free: NEARLY_FULL_BYTES }), noticeDue({ ...at, free: null }), noticeDue({ ...at, kept: 0 })]).toEqual([false, false, false]);
    });
    it('PUT AWAY, IT COMES BACK AFTER A DAY AT THE EARLIEST', () => {
        expect(noticeDue({ ...at, putAwayAt: NOW - DAY_MS + 1 })).toBe(false);
        expect(noticeDue({ ...at, putAwayAt: NOW - DAY_MS })).toBe(true);
    });
    it('NEVER WHEN THE LIMIT IS ON AND NOTHING IS LEFT TO REMOVE', () => {
        expect(noticeDue({ ...at, rule: FIRST_RULE, left: 0 })).toBe(false);
        expect(noticeDue({ ...at, rule: FIRST_RULE, left: 1 })).toBe(true);
    });
});

describe('which chats are open cannot be told', () => {
    it('says why in one line', () => {
        expect([unsureVersion('2.1.310 (Claude Code)'), unsureVersion('2.2.0')]).toEqual([null, null]);
        expect(unsureWords(unsureVersion('2.1.99 (Claude Code)')!)).toBe('Genie removes nothing now, because Claude Code 2.1.99 does not say which chats it has open. Version 2.1.310 and later do.');
        expect(unsureWords(unsureVersion(null)!)).toBe('Genie removes nothing now, because it could not read which version of Claude Code this computer has.');
        expect(unsureWords({ why: 'chats' })).toBe('Genie removes nothing now, because Claude Code is running and does not say which chats it has open.');
    });
    it('knows the processes of Claude Code, and not the desktop app or anything else; an empty list is no answer', () => {
        const mine = [
            { pid: 1, executable: 'C:\\Users\\p\\.local\\bin\\claude.exe' }, { pid: 2, executable: '/home/p/.local/share/claude/versions/2.1.310' },
            { pid: 3, executable: '/usr/bin/node', commandLine: 'node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js' }, { pid: 4, executable: 'C:\\Users\\p\\AppData\\Roaming\\Claude\\claude-code\\2.1.310\\claude.exe' },
        ];
        const others = [{ pid: 5, executable: 'C:\\Users\\p\\AppData\\Local\\AnthropicClaude\\app-1.0\\claude.exe' }, { pid: 6, executable: 'C:\\Program Files\\WindowsApps\\Claude_1.0_x64\\app\\Claude.exe' }, { pid: 7, executable: '/usr/bin/node', commandLine: 'node server.js' }];
        expect(claudeProcesses([...mine, ...others])).toEqual(new Set([1, 2, 3, 4]));
        expect([claudeProcesses(others), claudeProcesses([])]).toEqual([new Set(), null]);
    });
});
