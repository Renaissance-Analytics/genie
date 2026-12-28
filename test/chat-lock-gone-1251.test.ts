import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileSessionStore } from '@particle-academy/prism-harness';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mintAgentId, threadKeyFor, type AgentId } from '../src/core/identity.js';
import { BOOT_DRIFT_MS, judgeLock, lockHere, onOwnDisk, setLockAside, windowsBootOf, type LockHere } from '../src/core/thread-lock-guard.js';
import { openAgentThread, readWholeHistory, ThreadStore } from '../src/core/thread-store.js';
import { classifyDataPath } from '../src/main/data-root.js';

/**
 * A LOCK NOBODY HOLDS ANY MORE (Tynn #1251). Two agents' chats were not saved for weeks: a Genie that had been killed left its lock on
 * them, the computer had restarted since, and prism-harness 0.10.3 keeps such a lock held for ever. The record in these folders is the
 * harness's own, as it was found on that machine (process, boot and number made up here). Only a lock whose owner is provably gone goes.
 */
const WIN = process.platform === 'win32';
const MINUTE = 60_000;
const NONCE = 'd9a5dca0e8fb548382b58bca2f4e2771';
const OTHER_BOOT = '0f8fad5b-d9cb-469f-a165-70867728950e';
/** What Windows' boot id says for a boot that began at `ms`. */
const ticks = (ms: number) => `cim-utc-ticks:${(BigInt(Math.round(ms)) + 62_135_596_800_000n) * 10_000n}`;

/** What the system says of a process number: `null` = it is in use. */
const whyNoProcess = (pid: number): string | null => { try { process.kill(pid, 0); return null; } catch (error) { return (error as NodeJS.ErrnoException).code ?? ''; } };
let dir: string, here: LockHere, id: AgentId, dead: number, live: ChildProcess;
beforeAll(async () => {
    // A number no process gets. One that has just ended is given out again within a second on a busy Windows: measured, 40 of 40.
    dead = 2_147_483_644;
    expect(whyNoProcess(dead)).toBe('ESRCH');
    live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    await new Promise((resolve) => { live.once('spawn', resolve); });
    // The harness asks Windows about this boot once, before its first lock, and gives it 15 seconds: not in a test's own time.
    const first = await mkdtemp(join(tmpdir(), 'genie-1251-first-'));
    await new FileSessionStore(first).withLock('first', () => undefined, 30, 1);
    await rm(first, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
}, 60_000);
afterAll(() => { live.kill(); });
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1251-')); here = await lockHere(dir); id = mintAgentId(); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const digest = (agent: AgentId) => createHash('sha256').update(threadKeyFor(agent)).digest('hex').slice(0, 32);
const lockOf = (agent: AgentId = id) => join(dir, `${digest(agent)}.json.lock`);
type Boot = 'this' | 'earlier' | 'drifted';
const bootId = (boot: Boot, at: LockHere = here): string => at.platform === 'win32'
    ? ticks(at.bootedAt! + (boot === 'this' ? 0 : boot === 'drifted' ? 10_000 : -3 * 24 * 60 * MINUTE))
    : boot === 'this' ? at.boot! : OTHER_BOOT;
const ownerOf = (pid: number, boot: Boot, at: LockHere = here, over: object = {}) => ({
    version: 2, pid, identity: { platform: at.platform, boot_id: bootId(boot, at), pid_namespace: at.processes }, nonce: NONCE, released: false, expires_at: 1_790_000_000, ...over,
});
/** A lock as its owner leaves it, written an hour before this boot unless the test says when. */
async function lock(owner: object, path = lockOf(), takenAt = (here.bootedAt ?? Date.now()) - 60 * MINUTE): Promise<string> {
    const file = join(path, `owner-${NONCE}.json`);
    await mkdir(path, { recursive: true });
    await writeFile(file, `${JSON.stringify(owner)}\n`, 'utf8');
    await utimes(file, new Date(takenAt), new Date(takenAt));
    return path;
}
const row = (text: string) => ({ kind: 'notice', level: 'info', message: text }) as never;
const said = async (store: ThreadStore) => (await readWholeHistory(store, id)).rows.map((r) => (r.event as { message?: string }).message);
/** A write that waits no longer than it takes to see that the lock is held. */
const tries = (store: ThreadStore) => store.withLock(threadKeyFor(id), () => 'written', 10, 0.1);
const names = async () => (await readdir(dir)).filter((n) => n.includes('.lock')).sort();
const held = async (store: ThreadStore) => {
    const before = [await names(), await readdir(lockOf())];
    await expect(tries(store)).rejects.toMatchObject({ code: 'session_locked' });
    expect([await names(), await readdir(lockOf())]).toEqual(before);
};

describe('on this computer, as it is', () => {
    it('a lock of an earlier boot, its process gone: the row is written, and the whole folder is beside it under another name', async () => {
        await lock(ownerOf(dead, 'earlier'));
        const lines: string[] = [];
        const store = new ThreadStore(dir, { onSlow: (line) => lines.push(line) });
        await openAgentThread(store, id).record([row('saved again')]);
        expect(await said(store)).toEqual(['saved again']);
        expect(await names()).toEqual([`${digest(id)}.json.lock.gone-${NONCE}`]);
        const [kept] = await readdir(join(dir, `${digest(id)}.json.lock.gone-${NONCE}`));
        expect(JSON.parse(await readFile(join(dir, `${digest(id)}.json.lock.gone-${NONCE}`, kept!), 'utf8'))).toMatchObject({ nonce: NONCE, pid: dead });
        expect(lines.filter((l) => l.includes('lock moved aside'))).toEqual([expect.stringContaining(`log=${digest(id)}`)]);
    });

    it('a lock of an earlier boot whose number another process has now: written too', async () => {
        await lock(ownerOf(live.pid!, 'earlier'));
        const store = new ThreadStore(dir);
        await openAgentThread(store, id).record([row('saved again')]);
        expect(await said(store)).toEqual(['saved again']);
    });

    it('a dead process of this boot, the boot id a few seconds off as Windows reads it: written', async () => {
        await lock(ownerOf(dead, WIN ? 'drifted' : 'this'));
        const store = new ThreadStore(dir);
        await openAgentThread(store, id).record([row('saved again')]);
        expect(await said(store)).toEqual(['saved again']);
    });

    it.each([['this boot', 'this'], ['this boot, its id a few seconds off', 'drifted']] as const)('a live process of %s keeps its lock, however long ago its time ran out', async (_name, boot) => {
        await lock(ownerOf(live.pid!, WIN ? boot : 'this'));
        await held(new ThreadStore(dir));
    });

    it('CONTROL: a lock the harness itself has taken is read as a live one, and is there until it is let go', async () => {
        let release!: () => void, taken!: () => void;
        const holding = new Promise<void>((r) => { release = r; }), isTaken = new Promise<void>((r) => { taken = r; });
        const holder = new FileSessionStore(dir).withLock(threadKeyFor(id), async () => { taken(); await holding; }, 30, 1);
        await isTaken;
        const [file] = await readdir(lockOf());
        const written = JSON.parse(await readFile(join(lockOf(), file!), 'utf8')) as { identity: { boot_id: string; pid_namespace: string | null } };
        // Windows does not always answer the harness (a busy start): its lock then names no boot and no processes, and is judged below too.
        if (WIN && written.identity.boot_id === 'unknown') expect(written.identity.pid_namespace).toBeNull();
        else {
            expect(written.identity.pid_namespace).toBe(here.processes);
            if (WIN) expect(Math.abs(windowsBootOf(written.identity.boot_id)! - here.bootedAt!)).toBeLessThan(BOOT_DRIFT_MS);
            else expect(written.identity.boot_id).toBe(here.boot);
        }
        expect(await judgeLock(lockOf(), here)).toMatchObject({ state: 'held', why: 'alive', pid: process.pid });
        await held(new ThreadStore(dir));
        release();
        await holder;
        expect(await tries(new ThreadStore(dir))).toBe('written');
    });

    it('an owner that cannot be read keeps its lock: no JSON, another version, two of them, a strange file beside it', async () => {
        const store = new ThreadStore(dir);
        for (const spoil of [
            () => writeFile(join(lockOf(), `owner-${NONCE}.json`), '{"version":2,"pid":'),
            () => writeFile(join(lockOf(), `owner-${NONCE}.json`), `${JSON.stringify(ownerOf(dead, 'earlier', here, { version: 3 }))}\n`),
            () => writeFile(join(lockOf(), `owner-${'a'.repeat(32)}.json`), '{}'),
            () => writeFile(join(lockOf(), 'something'), ''),
        ]) {
            await lock(ownerOf(dead, 'earlier'));
            await spoil();
            await held(store);
            await rm(lockOf(), { recursive: true });
        }
    });

    it('at a host\'s start every lock left behind goes, and a live one stays', async () => {
        const other = mintAgentId();
        await lock(ownerOf(dead, 'earlier'));
        await lock(ownerOf(live.pid!, 'this'), lockOf(other));
        expect(await new ThreadStore(dir).clearGoneLocks()).toBe(1);
        expect(await names()).toEqual([`${digest(id)}.json.lock.gone-${NONCE}`, `${digest(other)}.json.lock`].sort());
    });

    it('this temporary folder is on the computer\'s own disk; one a sync program keeps is not taken for it', async () => {
        expect(here.local).toBe(true);
        for (const synced of ['OneDrive - Example', 'Dropbox']) { await mkdir(join(dir, synced)); expect(await onOwnDisk(join(dir, synced))).toBe(false); }
        await mkdir(join(dir, 'shared', '.stfolder'), { recursive: true });
        await mkdir(join(dir, 'shared', 'chats'));
        expect(await onOwnDisk(join(dir, 'shared', 'chats'))).toBe(false);
        expect(await onOwnDisk(join(dir, 'not there'))).toBe(false);
    });
});

describe('what proves an owner gone, on either system', () => {
    const BOOTED = Date.UTC(2026, 11, 20, 8);
    const windows = (over: Partial<LockHere> = {}): LockHere => ({ platform: 'win32', boot: null, bootedAt: BOOTED, processes: 'win32:kernel', local: true, pidIsDead: () => true, ...over });
    const linux = (over: Partial<LockHere> = {}): LockHere => ({ platform: 'linux', boot: '7c9e6679-7425-40de-944b-e07fc1f90ae7', bootedAt: null, processes: 'pid:[4026531836]', local: true, pidIsDead: () => true, ...over });
    const alive = { pidIsDead: () => false };
    const judged = async (at: LockHere, boot: Boot, takenAt = BOOTED - 60 * MINUTE, over: object = {}) => {
        const seen = await judgeLock(await lock(ownerOf(4242, boot, at, over), lockOf(), takenAt), at);
        return seen.state === 'held' ? seen.why : seen.state;
    };

    it.each([
        ['Windows', 'earlier boot, dead', windows(), 'earlier', 'gone'],
        ['Windows', 'earlier boot, its number in use again', windows(alive), 'earlier', 'gone'],
        ['Windows', 'drifted boot id, dead', windows(), 'drifted', 'gone'],
        ['Windows', 'drifted boot id, live', windows(alive), 'drifted', 'alive'],
        ['Windows', 'this boot, live', windows(alive), 'this', 'alive'],
        ['Linux', 'earlier boot, dead', linux(), 'earlier', 'gone'],
        ['Linux', 'earlier boot, its number in use again', linux(alive), 'earlier', 'gone'],
        ['Linux', 'this boot, dead', linux(), 'this', 'gone'],
        ['Linux', 'this boot, live', linux(alive), 'this', 'alive'],
        ['Linux', 'this boot, in another container', linux({ processes: 'pid:[4026539999]' }), 'this', 'gone in name only'],
    ] as const)('%s: %s', async (_system, _what, at, boot, verdict) => {
        if (verdict === 'gone in name only') {
            // Its number is not one this process can see: that it reads as dead says nothing.
            const path = await lock({ ...ownerOf(4242, boot, at), identity: { platform: 'linux', boot_id: at.boot, pid_namespace: 'pid:[4026531836]' } });
            expect(await judgeLock(path, at)).toMatchObject({ state: 'held', why: 'unknown' });
        } else expect(await judged(at, boot)).toBe(verdict);
    });

    it('a folder that is shared or synced: another computer may be running, so an earlier boot proves nothing; a lock let go of still goes', async () => {
        for (const at of [windows({ local: false }), linux({ local: false })]) {
            expect(await judged(at, 'earlier')).toBe('shared');
            expect(await judged(at, 'earlier', BOOTED, { released: true })).toBe('gone');
        }
    });

    it('Windows, the clock set back or forward: a live number is not called an earlier boot by the boot id alone', async () => {
        expect(await judged(windows(alive), 'earlier', BOOTED + MINUTE)).toBe('unknown');
    });

    /** What the harness writes when Windows did not answer it in time, or not at all. */
    const nameless = { identity: { platform: 'win32', boot_id: 'unknown', pid_namespace: null } };

    it('Windows did not tell the owner its boot: gone when its process is, or when the computer restarted since; a live one keeps it', async () => {
        expect(await judged(windows(), 'this', BOOTED + MINUTE, nameless)).toBe('gone');
        expect(await judged(windows(alive), 'this', BOOTED - 60 * MINUTE, nameless)).toBe('gone');
        expect(await judged(windows(alive), 'this', BOOTED + MINUTE, nameless)).toBe('alive');
        // The clock may have been set right since: so close to the start of this boot, the time alone does not take it from a live process.
        expect(await judged(windows(alive), 'this', BOOTED - BOOT_DRIFT_MS / 2, nameless)).toBe('alive');
        expect(await judged(windows({ local: false }), 'this', BOOTED - 60 * MINUTE, nameless)).toBe('shared');
    });

    it('Windows did not tell the owner its boot, and it was killed: the chat is saved again by itself', async () => {
        await lock(ownerOf(4242, 'this', windows(), nameless), lockOf(), BOOTED + MINUTE);
        const store = new ThreadStore(dir, { lockHere: async () => windows() });
        await openAgentThread(store, id).record([row('saved again')]);
        expect(await said(store)).toEqual(['saved again']);
        expect(await names()).toEqual([`${digest(id)}.json.lock.gone-${NONCE}`]);
    });

    it('an owner in a Windows container: its number says nothing here, a restart of the computer does', async () => {
        const inContainer = (boot: Boot) => ({ identity: { platform: 'win32', boot_id: bootId(boot, windows()), pid_namespace: null } });
        for (const at of [windows(), windows(alive)]) {
            expect(await judged(at, 'this', BOOTED + MINUTE, inContainer('this'))).toBe('unknown');
            expect(await judged(at, 'this', BOOTED + MINUTE, inContainer('earlier'))).toBe('unknown');
            expect(await judged(at, 'this', BOOTED - 60 * MINUTE, inContainer('earlier'))).toBe('gone');
        }
    });

    it('an owner of another system, and a computer that cannot read its own boot: held', async () => {
        expect(await judged(linux({ boot: null }), 'earlier')).toBe('unknown');
        expect(await judged(windows(), 'this', BOOTED, { identity: { platform: 'linux', boot_id: OTHER_BOOT, pid_namespace: 'pid:[1]' } })).toBe('unknown');
    });
});

describe('no race with a live owner', () => {
    const ownedByLive = () => ({ ...ownerOf(live.pid!, 'this'), nonce: 'b'.repeat(32) });
    /** A live owner takes the lock as the harness does: a folder made beside it, renamed to it. */
    const publish = async () => {
        const candidate = `${lockOf()}.candidate-${'b'.repeat(32)}`;
        await mkdir(candidate);
        await writeFile(join(candidate, `owner-${'b'.repeat(32)}.json`), `${JSON.stringify(ownedByLive())}\n`);
        await rename(candidate, lockOf());
    };

    it('the lock is a live owner\'s by the time it would be moved: nothing is touched', async () => {
        await lock(ownerOf(dead, 'earlier'));
        const seen = await judgeLock(lockOf(), here);
        expect(seen.state).toBe('gone');
        await rm(lockOf(), { recursive: true });
        await publish();
        expect(await setLockAside(lockOf(), `owner-${NONCE}.json`, here)).toBe(false);
        expect(await setLockAside(lockOf(), null, here)).toBe(false);
        expect(await names()).toEqual([`${digest(id)}.json.lock`]);
        expect(await readdir(lockOf())).toEqual([`owner-${'b'.repeat(32)}.json`]);
    });

    it('while it is being moved nobody else can take it; two at once move it once', async () => {
        await lock(ownerOf(dead, 'earlier'));
        await rename(join(lockOf(), `owner-${NONCE}.json`), join(lockOf(), `gone-${NONCE}-${live.pid}-${/\d+/.exec(WIN ? '' : here.processes!)?.[0] ?? '0'}.json`));
        // Another live Genie has claimed it: neither the harness nor this one takes or moves it.
        await expect(publish()).rejects.toThrow();
        await rm(`${lockOf()}.candidate-${'b'.repeat(32)}`, { recursive: true });
        await held(new ThreadStore(dir));
        await rm(lockOf(), { recursive: true });
        await lock(ownerOf(dead, 'earlier'));
        expect((await Promise.all([1, 2, 3].map(() => setLockAside(lockOf(), `owner-${NONCE}.json`, here)))).filter(Boolean)).toHaveLength(1);
    });

    it('one that was cut short half way is finished: claimed by a process that is gone, or left empty', async () => {
        const store = new ThreadStore(dir);
        await lock(ownerOf(dead, 'earlier'));
        await rename(join(lockOf(), `owner-${NONCE}.json`), join(lockOf(), `gone-${NONCE}-${dead}-${/\d+/.exec(WIN ? '' : here.processes!)?.[0] ?? '0'}.json`));
        expect(await tries(store)).toBe('written');
        await mkdir(lockOf());
        expect(await tries(store)).toBe('written');
    });

    // The harness takes an empty folder over by itself on Linux; Windows renames nothing onto a folder, so there it would be held for ever.
    it('a folder left empty is removed by Genie itself, not left for the harness', async () => {
        await mkdir(lockOf());
        expect(await new ThreadStore(dir).clearGoneLocks()).toBe(1);
        expect(await names()).toEqual([]);
    });

    it('sixteen writers find the same dead lock: every row is there once', async () => {
        await lock(ownerOf(dead, 'earlier'));
        const texts = Array.from({ length: 16 }, (_, n) => `row ${n}`);
        await Promise.all(texts.map((text) => openAgentThread(new ThreadStore(dir), id).record([row(text)])));
        expect((await said(new ThreadStore(dir))).sort()).toEqual([...texts].sort());
    }, 60_000);
});

it('a lock moved aside is this machine\'s, not part of the person\'s work that travels', () => {
    expect(classifyDataPath(`runtime/sessions/${'5'.repeat(32)}.json.lock.gone-${NONCE}`)?.kind).toBe('machine');
    expect(classifyDataPath(`runtime/sessions/${'5'.repeat(32)}.jsonl`)?.kind).toBe('state');
});
