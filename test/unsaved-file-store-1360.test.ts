import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretFile } from '../src/core/secret-files.js';
import { UnsavedShelf, namesOf, notKeptWords, pauseAfter, readUnsavedFile, type UnsavedEdit, type UnsavedPlace } from '../src/core/unsaved-shelf.js';
import { openUnsavedFiles } from '../src/main/unsaved-file-store.js';
import { registerUnsavedFiles } from '../src/main/unsaved-files-ipc.js';
import { shelfRig } from './helpers/unsaved-shelf.js';

/**
 * WHAT IS TYPED IN A FILE AND NOT SAVED IS KEPT ON DISK (Tynn #1360): it comes back when Genie opens again, two panels never write over
 * each other's, a file that may hold secrets is never written, and what is given up is gone.
 */
const HERE: UnsavedPlace = { machine: '', workspaceId: 'harbour' };
const file = (path: string, text: string, sha = 's1') => ({ path, text, read: { text: 'one', sha } });
let home: string, log: string[];
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-unsaved-')); log = []; });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });
const open = (over: object = {}) => openUnsavedFiles(home, { log: (line) => log.push(line), ...over });
const names = () => { try { return readdirSync(join(home, 'unsaved-files')); } catch { return []; } };

describe('on disk', () => {
    it('Genie is killed after a key was typed: the text comes back, with the read it was typed over', () => {
        open().put(HERE, 'p1', [file('src/a.txt', 'one and more')], []);
        const again = open();
        expect(again.take(HERE, 'p2').files).toEqual([file('src/a.txt', 'one and more')]);
        expect(again.take({ ...HERE, workspaceId: 'orbit' }, 'p2').files).toEqual([]);
        expect(again.take({ ...HERE, machine: 'relay:7' }, 'p2').files).toEqual([]);
    });

    it('saved or discarded, nothing of it is on disk', () => {
        const shelf = open();
        shelf.put(HERE, 'p1', [file('a.txt', 'typed')], []);
        expect(names()).toHaveLength(1);
        shelf.put(HERE, 'p1', [], ['a.txt']);
        expect(names()).toEqual([]);
        expect(open().unsaved('')).toEqual([]);
    });

    it.skipIf(process.platform === 'win32')('only the owner reads it', () => {
        open().put(HERE, 'p1', [file('a.txt', 'typed')], []);
        expect(statSync(join(home, 'unsaved-files')).mode & 0o777).toBe(0o700);
        expect(statSync(join(home, 'unsaved-files', names()[0]!)).mode & 0o777).toBe(0o600);
    });

    it('one that cannot be read is set aside, as it is, and costs none of the others', () => {
        const shelf = open();
        shelf.put(HERE, 'p1', [file('a.txt', 'first')], []);
        const broken = names()[0]!;
        shelf.put(HERE, 'p1', [file('b.txt', 'second')], []);
        writeFileSync(join(home, 'unsaved-files', broken), '{"format":1,"path":"a.txt"');
        expect(open().take(HERE, 'p2').files.map((f) => f.text)).toEqual(['second']);
        const aside = names().find((n) => n.startsWith(`${broken}.unreadable-`));
        expect(aside).toBeDefined();
        expect(readFileSync(join(home, 'unsaved-files', aside!), 'utf8')).toBe('{"format":1,"path":"a.txt"');
        expect(log).toHaveLength(1);
    });

    it('a write that Genie did not finish leaves what was there before', () => {
        open().put(HERE, 'p1', [file('a.txt', 'whole')], []);
        writeFileSync(join(home, 'unsaved-files', `${names()[0]!}.1.tmp`), '{"format":1,"te');
        expect(open().take(HERE, 'p2').files.map((f) => f.text)).toEqual(['whole']);
        expect(names()).toHaveLength(1);
    });

    it('a disk that refuses: the panel is told, the text is still held, and it is tried again', () => {
        writeFileSync(join(home, 'unsaved-files'), 'in the way');
        const shelf = open();
        expect(shelf.put(HERE, 'p1', [file('a.txt', 'typed')], []).notKept).toEqual({ 'a.txt': 'disk' });
        expect(shelf.unsaved('')).toEqual(['a.txt']);
        rmSync(join(home, 'unsaved-files'));
        shelf.flush();
        expect(open().take(HERE, 'p2').files.map((f) => f.text)).toEqual(['typed']);
    });
});

describe('what does not go to disk', () => {
    it('a file that may hold secrets, and one that is renamed to such a name', () => {
        const shelf = open();
        expect(shelf.put(HERE, 'p1', [file('.env', 'KEY=1')], []).notKept).toEqual({ '.env': 'secret' });
        expect(names()).toEqual([]);
        shelf.put(HERE, 'p1', [file('notes.txt', 'KEY=1')], []);
        expect(names()).toHaveLength(1);
        shelf.put(HERE, 'p1', [file('.env.local', 'KEY=1')], ['notes.txt']);
        expect(names()).toEqual([]);
        // Still there for the next panel, as long as Genie runs.
        shelf.leave(HERE, 'p1', [file('.env', 'KEY=1'), file('.env.local', 'KEY=1')]);
        expect(shelf.take(HERE, 'p2').files.map((f) => f.path)).toEqual(['.env', '.env.local']);
    });

    it('one that is too large, and one for which there is no room: each says so, and what fitted before stays', () => {
        const shelf = open({ fileChars: 10, totalChars: 30 });
        shelf.put(HERE, 'p1', [file('a.txt', '1234567890')], []);
        expect(shelf.put(HERE, 'p1', [file('a.txt', '1234567890!')], []).notKept).toEqual({ 'a.txt': 'too-large' });
        shelf.put(HERE, 'p1', [file('b.txt', '1234567890')], []);
        expect(shelf.put(HERE, 'p1', [file('c.txt', '1234567890')], []).notKept).toEqual({ 'a.txt': 'too-large', 'c.txt': 'full' });
        expect(open().take(HERE, 'p2').files.map((f) => f.text).sort()).toEqual(['1234567890', '1234567890']);
        expect(shelf.unsaved('')).toEqual(['a.txt', 'b.txt', 'c.txt']);
    });

    it.each(['.env', '.ENV', 'home/auth.json', 'home/.credentials.json', 'app/.env.production', 'prod.env', '.npmrc', 'keys/server.pem', 'tls/site.key', '.ssh/id_ed25519', 'config/master.key', 'terraform.tfvars', 'secrets.yaml', 'service-account-prod.json', '.docker/config.json', '.aws/credentials', '.dev.vars', '.dev.vars.staging', '.env-production', '.env_local', 'config/credentials.yml', 'credentials.yaml', 'credentials.toml', '.s3cfg', '.boto', 'gcloud/application_default_credentials.json'])('%s may hold secrets', (path) => { expect(secretFile(path)).toBe(true); });
    it.each(['.env.example', '.env-example', '.dev.vars.example', 'credentials.ts', '.envoy.yaml', 'chain.p7b', 'app/.env.sample', 'id_ed25519.pub', 'src/environment.ts', 'keys.md', 'config.json', 'docker/config.json', 'src/secrets.ts', 'monkey.txt'])('CONTROL: %s is an ordinary file', (path) => { expect(secretFile(path)).toBe(false); });

    it.each([
        'service_account.json', 'serviceAccountKey.json', 'keys/client_secret_1234.apps.example.com.json', 'client-secret.json',
        'terraform.tfvars.json', 'x.auto.tfvars.json', 'terraform.tfstate.backup', 'terraform.tfstate.1766.backup',
        'secrets.production.json', 'credentials.production.yml', 'secrets.env.yaml', 'k8s/secrets-staging.yaml', 'secret_prod.toml',
        '.yarnrc.yml', '.terraformrc', 'terraform.rc', '.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json',
        '.ssh/work', 'home/.ssh/keys/deploy', '.ssh/work.bak',
    ])('%s may hold secrets too', (path) => { expect(secretFile(path)).toBe(true); });
    it.each(['server.key.bak', 'server.pem.old', 'id_rsa.old', '.npmrc.bak', '.env~', 'prod.env.orig', 'credentials.json.save', 'server.key.2', 'id_rsa.bak.old', 'server copy.pem', 'server - Copy.key', 'server (1).pem', 'id_rsa copy 2', 'secrets.yaml.backup'])('a copy of one is one: %s', (path) => { expect(secretFile(path)).toBe(true); });
    it.each([
        '.ssh/work.pub', '.ssh/config', '.ssh/config.bak', '.ssh/known_hosts', '.ssh/known_hosts.old', '.ssh/authorized_keys', '.ssh/config.d/work', 'ssh/work',
        'secrets.example.json', 'credentials.sample.yml', 'secrets-template.yaml', '.env.example.bak', 'secret-garden.txt', 'secrets.production.md',
        'notes.txt.bak', 'notes copy.txt', 'notes (1).txt', 'main.old.ts', 'photo.2', 'mcp.json', 'yarnrc.yml', 'terraform.tf', 'main.tf.json', 'auth.config.json', 'service.json', 'accounts.json', 'client.json', 'client-secretary.ts',
    ])('CONTROL: %s is an ordinary file too', (path) => { expect(secretFile(path)).toBe(false); });

    it('an edit that is on disk from before its name was on the list: off the disk at the start, still held, and said', () => {
        open().put(HERE, 'p1', [file('a.txt', 'KEY=1'), file('b.txt', 'stays')], []);
        for (const name of names()) { const at = join(home, 'unsaved-files', name), text = readFileSync(at, 'utf8'); if (text.includes('KEY=1')) writeFileSync(at, text.replace('a.txt', '.env')); }
        const again = open();
        expect(names()).toHaveLength(1);
        const taken = again.take(HERE, 'p2');
        expect(taken.files.map((f) => [f.path, f.text]).sort()).toEqual([['.env', 'KEY=1'], ['b.txt', 'stays']]);
        expect(taken.notKept).toEqual({ '.env': 'secret' });
        again.flush();
        expect(names()).toHaveLength(1);
    });

    it('says so in short words', () => {
        expect(notKeptWords('secret')).toBe('This file may hold secrets. Your edits are not kept if Genie closes.');
        for (const why of ['too-large', 'full', 'disk'] as const) expect(notKeptWords(why)).toMatch(/Your edits are not kept if Genie closes[.]$/);
        expect(namesOf(['a', 'b'])).toBe('a, b');
        expect(namesOf('abcdefghij'.split(''))).toBe('a, b, c, d, e, f, g, h and 2 more');
    });
});

describe('two panels', () => {
    it('the same file typed in both: neither replaces the other, and both come back', () => {
        const shelf = open({ now: (() => { let n = 0; return () => (n += 1); })() });
        shelf.put(HERE, 'p1', [file('a.txt', 'from one')], []);
        shelf.put(HERE, 'p2', [file('a.txt', 'from two')], []);
        const again = open(), first = again.take(HERE, 'p3');
        expect([first.files.map((f) => f.text), first.others]).toEqual([['from two'], ['a.txt']]);
        again.put(HERE, 'p3', [], ['a.txt']);
        expect(again.take(HERE, 'p3', { only: 'a.txt' }).files.map((f) => f.text)).toEqual(['from one']);
    });

    it('what a panel holds is not taken from it, until it goes or its window does', () => {
        const { shelf } = shelfRig();
        shelf.put(HERE, '1:p', [file('a.txt', 'typed')], []);
        expect(shelf.take(HERE, '2:p').files).toEqual([]);
        shelf.release((p) => p.startsWith('1:'));
        expect(shelf.take(HERE, '2:p').files.map((f) => f.text)).toEqual(['typed']);
    });

    it('a panel with its own edits of that file leaves the other one there', () => {
        const { shelf } = shelfRig();
        shelf.leave(HERE, 'p1', [file('a.txt', 'left')]);
        expect(shelf.take(HERE, 'p2', { without: ['a.txt'] }).files).toEqual([]);
        expect(shelf.unsaved('')).toEqual(['a.txt']);
    });

    it('a window that closes says it twice: one edit, also when another panel has it by then', () => {
        const { shelf, disk } = shelfRig();
        shelf.leave(HERE, 'p1', [file('a.txt', 'typed')]);
        shelf.leave(HERE, 'p1', [file('a.txt', 'typed')]);
        expect(disk.size).toBe(1);
        shelf.take(HERE, 'p2');
        shelf.leave(HERE, 'p1', [file('a.txt', 'typed')]);
        expect(disk.size).toBe(1);
    });

    it('a pane of one file takes that file only', () => {
        const { shelf } = shelfRig();
        shelf.leave(HERE, 'p1', [file('a.txt', 'a'), file('b.txt', 'b')]);
        expect(shelf.take(HERE, 'p2', { only: 'b.txt' }).files.map((f) => f.path)).toEqual(['b.txt']);
        expect(shelf.take(HERE, 'p3').files.map((f) => f.path)).toEqual(['a.txt']);
    });
});

describe('while the window goes on typing', () => {
    /** A disk whose slow writes end when the test says so. */
    const slow = () => {
        const asked: string[] = [], now: string[] = [], ends: ((ok: boolean) => void)[] = [], wanted: (() => boolean)[] = [];
        let n = 0;
        const shelf = new UnsavedShelf([], {
            write: (edit: UnsavedEdit) => { now.push(edit.text); return true; },
            writeSoon: (edit: UnsavedEdit, still: () => boolean) => { asked.push(edit.text); wanted.push(still); return new Promise<boolean>((end) => { ends.push(end); }); },
            remove: () => { now.push('removed'); },
        }, { newId: () => `edit-${(n += 1)}` });
        return { shelf, asked, now, ends, wanted };
    };
    const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

    it('one write at a time, never the synchronous one, and the last text is the next', async () => {
        const { shelf, asked, now, ends } = slow();
        const put = (text: string) => shelf.putSoon(HERE, 'p1', [file('a.txt', text)], []);
        const all = [put('1')]; await settle();
        all.push(put('2'), put('3')); await settle();
        expect(asked).toEqual(['1']);
        ends[0]?.(true); await settle();
        expect(asked).toEqual(['1', '3']);
        ends[1]?.(true); await Promise.all(all);
        expect([asked, now]).toEqual([['1', '3'], []]);
    });

    it('a slow write that the disk refuses is told to the panel', async () => {
        const { shelf, ends } = slow(), answer = shelf.putSoon(HERE, 'p1', [file('a.txt', '1')], []);
        await settle(); ends[0]?.(false);
        expect((await answer).notKept).toEqual({ 'a.txt': 'disk' });
    });

    it('the window closes while one is out: what it leaves is written at once, and the older one is not wanted any more', async () => {
        const { shelf, now, wanted } = slow();
        void shelf.putSoon(HERE, 'p1', [file('a.txt', 'older')], []); await settle();
        expect(wanted[0]?.()).toBe(true);
        shelf.leave(HERE, 'p1', [file('a.txt', 'newer')]);
        expect([now, wanted[0]?.()]).toEqual([['newer'], false]);
    });

    it('it is saved, or Genie quits, while one is out', async () => {
        const { shelf, now, wanted } = slow();
        void shelf.putSoon(HERE, 'p1', [file('a.txt', 'typed')], []); await settle();
        shelf.flush();
        expect([now, wanted[0]?.()]).toEqual([['typed'], false]);
        void shelf.putSoon(HERE, 'p1', [file('b.txt', 'typed')], []); await settle();
        void shelf.putSoon(HERE, 'p1', [], ['b.txt']);
        expect(wanted[1]?.()).toBe(false);
    });

    it('a renamed file: the new name is written before the old one goes', async () => {
        const { shelf, now, ends } = slow();
        const first = shelf.putSoon(HERE, 'p1', [file('a.txt', 'typed')], []); await settle(); ends[0]?.(true); await first;
        const second = shelf.putSoon(HERE, 'p1', [file('b.txt', 'typed')], ['a.txt']); await settle();
        expect(now).toEqual([]);
        ends[1]?.(true); await second;
        expect([now, shelf.unsaved('')]).toEqual([['removed'], ['b.txt']]);
    });

    it('a page that is left without another key writes nothing again', () => {
        const { shelf, now } = slow();
        shelf.put(HERE, 'p1', [file('a.txt', 'typed')], []);
        shelf.leave(HERE, 'p1', [file('a.txt', 'typed')]);
        shelf.take(HERE, 'p2');
        shelf.leave(HERE, 'p2', [file('a.txt', 'typed')]);
        expect(now).toEqual(['typed']);
    });

    it('on the real disk: the older one that ends later does not come over the newer, and leaves nothing behind', async () => {
        const shelf = open(), older = shelf.putSoon(HERE, 'p1', [file('a.txt', 'o'.repeat(2_000_000))], []);
        // It is on its way by then.
        await new Promise((done) => { setImmediate(done); });
        shelf.leave(HERE, 'p1', [file('a.txt', 'newer')]);
        await older;
        expect(open().take(HERE, 'p2').files.map((f) => f.text)).toEqual(['newer']);
        expect(names()).toHaveLength(1);
        expect(log).toEqual([]);
    });

    it('the larger the file, the longer the pause; an ordinary one waits 300 ms', () => {
        expect([0, 50_000, 1_000_000].map(pauseAfter)).toEqual([300, 300, 300]);
        expect([2_000_000, 16_000_000].map(pauseAfter)).toEqual([600, 4_800]);
    });
});

describe('given up', () => {
    it('a workspace goes with its edits, and nothing of another workspace or machine does', () => {
        const { shelf, onDisk } = shelfRig();
        shelf.leave(HERE, 'p1', [file('a.txt', 'gone')]);
        shelf.leave({ ...HERE, workspaceId: 'orbit' }, 'p1', [file('a.txt', 'stays')]);
        shelf.leave({ ...HERE, machine: 'relay:7' }, 'p1', [file('a.txt', 'there')]);
        shelf.letGo('', 'harbour');
        expect(onDisk().map((e) => e.text)).toEqual(['stays', 'there']);
        shelf.letGo('relay:7');
        expect(onDisk().map((e) => e.text)).toEqual(['stays']);
    });

    it('a panel that still shows it does not bring it back when it goes; what is typed after it is kept', () => {
        const { shelf, onDisk } = shelfRig();
        shelf.put(HERE, 'p1', [file('a.txt', 'given up')], []);
        shelf.letGo('', 'harbour');
        shelf.leave(HERE, 'p1', [file('a.txt', 'given up')]);
        expect(onDisk()).toEqual([]);
        shelf.put(HERE, 'p1', [file('a.txt', 'given up, and more')], []);
        expect(onDisk().map((e) => e.text)).toEqual(['given up, and more']);
    });
});

describe('the windows’ way to it', () => {
    const wired = () => {
        const { shelf } = shelfRig(), on = new Map<string, (event: never, ...args: unknown[]) => unknown>(), freed: unknown[] = [];
        const ipc = { on: (c: string, l: never) => { on.set(c, l); }, handle: (c: string, l: never) => { on.set(c, l); } };
        registerUnsavedFiles(ipc as never, shelf, (at, from) => freed.push([at, from]));
        const window = (id: number) => {
            const heard = new Map<string, () => void>(), sender = { id, on: (e: string, l: () => void) => { heard.set(e, l); }, once: (e: string, l: () => void) => { heard.set(e, l); } };
            const call = (channel: string, ...args: unknown[]) => {
                // As Electron has it: the first answer is sent as it is set, and a second one goes nowhere.
                const said: unknown[] = [], event = { sender, get returnValue() { return undefined; }, set returnValue(value: unknown) { said.push(structuredClone(value)); } };
                const answer = on.get(channel)!(event as never, ...args);
                return channel.endsWith('take') || channel.endsWith('leave') ? said[0] : answer;
            };
            return { call, ends: (how: string) => heard.get(how)!() };
        };
        return { shelf, freed, window };
    };

    it.each(['render-process-gone', 'destroyed'])('a window that ends by %s: what it had handed over is there for the next', (how) => {
        const { window } = wired(), one = window(1), two = window(2);
        one.call('genie:unsaved-files-put', HERE, 'p', [file('a.txt', 'typed')], []);
        expect((two.call('genie:unsaved-files-take', HERE, 'p', {}) as { files: unknown[] }).files).toEqual([]);
        one.ends(how);
        expect((two.call('genie:unsaved-files-take', HERE, 'p', {}) as { files: unknown[] }).files).toHaveLength(1);
    });

    it('the two a window waits in are answered whatever they are sent', () => {
        const { window, freed } = wired(), one = window(1);
        expect(one.call('genie:unsaved-files-take', null, 7, null)).toEqual({ files: [], notKept: {}, others: [] });
        expect(one.call('genie:unsaved-files-leave', null, 7, null)).toBeNull();
        expect(freed).toEqual([]);
        expect(one.call('genie:unsaved-files-leave', HERE, 'p', [file('a.txt', 'typed'), { path: 'b.txt' }])).toBeNull();
        expect(freed).toEqual([[HERE, 1]]);
    });

    it('a window that leaves is answered once what it had is free: the next that asks has it', () => {
        const { window } = wired(), one = window(1);
        one.call('genie:unsaved-files-leave', HERE, 'p', [file('a.txt', 'typed')]);
        expect((one.call('genie:unsaved-files-take', HERE, 'q', {}) as { files: unknown[] }).files).toEqual([file('a.txt', 'typed')]);
    });

    it('a workspace that is not named rightly never gives up the whole machine', () => {
        const { window, shelf } = wired(), one = window(1);
        one.call('genie:unsaved-files-put', HERE, 'p', [file('a.txt', 'typed')], []);
        expect(() => one.call('genie:unsaved-files-let-go', '', null)).toThrow();
        expect(shelf.unsaved('')).toEqual(['a.txt']);
    });

    it('reads what it is sent', () => {
        expect(readUnsavedFile({ ...file('a.txt', 'x'), more: 1 })).toEqual(file('a.txt', 'x'));
        for (const raw of [null, 'a', {}, { path: '', text: '', read: { text: '', sha: '' } }, { path: 'a', text: 'b', read: null }, { path: 'a', text: 'b', read: { text: 'c' } }]) expect(readUnsavedFile(raw)).toBeNull();
    });
});
