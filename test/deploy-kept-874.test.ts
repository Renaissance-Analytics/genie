import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { targetBook, type KeptTarget } from '../src/main/deploy-targets.js';
import { DeployRunner, type RunnerPorts } from '../src/main/deploy-runner.js';

/**
 * A LIST THAT CANNOT BE READ IS NO EMPTY LIST (Tynn #874). What a workspace deploys to and what waits for the person are in files of Genie's
 * own: another program may hold one for a moment, or it is damaged. What Genie wrote over it then would be all that is left.
 */
const hold = vi.hoisted(() => ({ code: null as string | null }));
vi.mock('node:fs', async (original) => {
    const real = await original<typeof import('node:fs')>();
    const over = { readFileSync: (path: never, ...rest: never[]) => { if (hold.code !== null) throw Object.assign(new Error(hold.code), { code: hold.code }); return real.readFileSync(path, ...rest); } };
    return { ...real, ...over, default: { ...real, ...over } };
});
let dir: string, file: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'deploy-kept-')); file = join(dir, 'list.json'); });
afterEach(() => { hold.code = null; rmSync(dir, { recursive: true, force: true }); });

const target = (id: string): KeptTarget => ({ id, workspaceId: 'ws-1', accountId: 'acc-1', provider: 'render', name: id, environment: null, repo: null, service: null, deployedBefore: false, adopted: false, managed: true });
/** How it is unreadable, and how it is made so: held for now, or damaged for good. */
const WAYS = [['held by another program', () => { hold.code = 'EBUSY'; }], ['not allowed', () => { hold.code = 'EACCES'; }], ['damaged', () => writeFileSync(file, '{ "targets": [')], ['of another form', () => writeFileSync(file, '{ "targets": 1 }')]] as const;

describe('the places of a workspace', () => {
    it.each(WAYS)('%s: nothing is written over it, and it is said', (_how, spoil) => {
        targetBook(file).put(target('t-1'));
        spoil();
        const held = hold.code; hold.code = null; const before = readFileSync(file, 'utf8'); hold.code = held;
        const book = targetBook(file);
        expect([book.forWorkspace('ws-1'), book.get('t-1'), book.update('t-1', { managed: false }), book.put(target('t-2'))]).toEqual([[], null, null, { ok: false, reason: expect.stringContaining(file) as string }]);
        book.remove('t-1');
        expect(book.problem()).toContain('Genie could not read');
        hold.code = null;
        expect(readFileSync(file, 'utf8')).toBe(before);
    });

    it('held only for a moment: the next look has them all', () => {
        targetBook(file).put(target('t-1'));
        hold.code = 'EBUSY';
        const book = targetBook(file);
        expect(book.get('t-1')).toBeNull();
        hold.code = null;
        expect([book.get('t-1')?.id, book.put(target('t-2')), book.problem()]).toEqual(['t-1', { ok: true }, null]);
        expect(targetBook(file).forWorkspace('ws-1').map((t) => t.id)).toEqual(['t-1', 't-2']);
    });

    it('once read, one that is held loses no change', () => {
        const book = targetBook(file);
        book.put(target('t-1'));
        hold.code = 'EBUSY';
        expect(book.update('t-1', { service: { id: 's-1', kind: 'service', name: 'x' } })?.service?.id).toBe('s-1');
        hold.code = null;
        expect(targetBook(file).get('t-1')?.service?.id).toBe('s-1');
    });

    it('CONTROL: no file yet is an empty list, and the first place makes it', () => {
        const book = targetBook(file);
        expect([book.problem(), existsSync(file), book.put(target('t-1')), existsSync(file)]).toEqual([null, false, { ok: true }, true]);
    });

    it('a row that this Genie does not know stays in the file', () => {
        writeFileSync(file, JSON.stringify({ targets: [{ id: 'of-a-newer-genie' }, target('t-1')] }));
        targetBook(file).remove('t-1');
        expect(readFileSync(file, 'utf8')).toContain('of-a-newer-genie');
    });
});

describe('what waits for the person', () => {
    const runner = (log: string[] = []) => new DeployRunner({ file, log: (line: string) => { log.push(line); }, changed: () => undefined, targets: { get: () => null, problem: () => null } } as unknown as RunnerPorts);
    const ask = { workspaceId: 'ws-1', targetId: 't-1', want: { kind: 'deploy', commit: 'c' }, by: { kind: 'person' } } as const;
    it('a list of plans that cannot be read takes no new one, and stays as it is', async () => {
        writeFileSync(file, 'half of a li');
        const r = runner();
        expect([await r.propose(ask), r.items(), r.problem()]).toEqual([{ kind: 'refused', reason: expect.stringContaining(file) as string }, [], expect.stringContaining('Genie could not read') as string]);
        expect(readFileSync(file, 'utf8')).toBe('half of a li');
    });
    it('CONTROL: held only for a moment, it goes on', async () => {
        writeFileSync(file, '{ "items": [] }');
        hold.code = 'EBUSY';
        const r = runner();
        expect(r.problem()).not.toBeNull();
        hold.code = null;
        expect([r.problem(), await r.propose(ask)]).toEqual([null, { kind: 'refused', reason: 'There is no such place to deploy to in this workspace.' }]);
    });
});
