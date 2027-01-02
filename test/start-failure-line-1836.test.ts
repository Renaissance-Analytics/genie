import { describe, expect, it } from 'vitest';
import { UNKNOWN_HEADER, fitCrashRecord } from '../src/core/crash-record.js';
import { errorKind, errorPlace, saidKind, startFault, startFaultLine } from '../src/core/start-failure-line.js';

/** What the line may hold (Tynn #1836): a class, a code, a line of code. Never what an error brought with it. */
const KEY = ['sk', 'fake', 'never', 'in', 'a', 'log'].join('-');

describe('the kind of error', () => {
    it('is its class and its code, or the code of what caused it', () => {
        expect(errorKind(new Error('x'))).toBe('Error');
        expect(errorKind(Object.assign(new Error('x'), { code: 'ENOENT' }))).toBe('Error/ENOENT');
        expect(errorKind(new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) }))).toBe('TypeError/ECONNREFUSED');
        expect(errorKind('a thrown text')).toBe('not-an-error');
        expect(errorKind(undefined)).toBe('not-an-error');
    });
    it('is never a text somebody put there', () => {
        const error = Object.assign(new Error(KEY), { code: KEY }); error.name = KEY;
        expect(errorKind(error)).toBe('Error');
        expect(errorKind(Object.assign(new Error('x'), { code: 401 }))).toBe('Error');
    });
    it('of a driver that only says a sentence: what stands in its brackets, or how it ended', () => {
        expect(saidKind('failed to spawn Codex (ProcessTreeError)', null)).toBe('ProcessTreeError');
        expect(saidKind('failed to spawn: failed to start the provider (ENOENT)', null)).toBe('ENOENT');
        expect(saidKind(`it said (${KEY})`, { code: 3, signal: null })).toBe('exit-code-3');
        expect(saidKind('it quit', { code: null, signal: 'SIGKILL' })).toBe('SIGKILL');
        expect(saidKind(null, null)).toBe('not-said');
    });
});

describe('where it arose', () => {
    it('is the first line of code of its stack, without its folder', () => {
        expect(errorPlace(new Error('x'))).toMatch(/^(?:\S+ )?start-failure-line-1836\.test\.ts:\d+:\d+$/);
        const at = (line: string) => errorPlace(Object.assign(new Error('x'), { stack: `Error: x\n    at node:internal/process/task_queues:95:5\n${line}` }));
        expect(at(String.raw`    at async prepare (C:\Users\some one\Genie (x86)\genie-host.js:120:7)`)).toBe('prepare genie-host.js:120:7');
        expect(at('    at Object.start (file:///opt/genie/genie-host.js:9:1)')).toBe('Object.start genie-host.js:9:1');
        expect(at('    at /home/someone/genie-host.js:9:1')).toBe('genie-host.js:9:1');
        expect(at('')).toBe('unknown');
    });
    it('is never a line out of the error\'s text, whatever that looks like', () => {
        expect(errorPlace(new Error(`no\n    at ${KEY.replaceAll('-', '')} (a.js:1:1)`))).toMatch(/start-failure-line-1836\.test\.ts:/);
        expect(errorPlace(Object.assign(new Error('x'), { stack: `Error: ${KEY}` }))).toBe('unknown');
    });
});

it('the line names the agent, the run, the step, the kind and the place, and nothing the error said; a crash record holds it', () => {
    const line = startFaultLine('agt_1', 7, startFault('connections', Object.assign(new TypeError(`http://me:${KEY}@192.0.2.1`), { code: 'ECONNREFUSED' })));
    expect(line).toMatch(/^agent start owner=agt_1 run=7 failed step=connections kind=TypeError\/ECONNREFUSED where=(?:\S+ )?start-failure-line-1836\.test\.ts:\d+:\d+$/);
    expect(line).not.toContain(KEY);
    expect(startFaultLine('agt_1', null, { step: 'begin', kind: 'Error', where: 'unknown' })).toBe('agent start owner=agt_1 run=none failed step=begin kind=Error where=unknown');
    const kept = JSON.parse(fitCrashRecord({ ...UNKNOWN_HEADER, kind: 'lost', at: '2027-01-01T00:00:00.000Z', windowPid: 1, lastBeatAt: null, lastRssMb: null, lifecycle: [line], memory: [] })) as { lifecycle: string[] };
    expect(kept.lifecycle).toEqual([line]);
});
