import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cloudAccountBook, type CloudAccountInput } from '../src/main/deploy-accounts.js';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';

/**
 * DEPLOYMENT D0-1 (Tynn #871; spec §3, decision D2). Cloud accounts: several per provider at once, each a billing
 * boundary. The token goes ONLY to the OS keychain (src/main/keychain.ts) as `deploy/<accountId>`; the account file holds
 * who the account is and what it may do, never the token. With no keychain, connecting is refused and nothing is written.
 */

const TOKEN = `dop_v1_${'5eed'.repeat(16)}`;
const dirs: string[] = [];
const freshDir = () => { const d = mkdtempSync(join(tmpdir(), 'deploy-accounts-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function fakeKeychain(available = true) {
    const store = new Map<string, string>();
    const unavailable = { kind: 'unavailable', reason: 'no keyring answered' } as const;
    return {
        store,
        keychain: {
            get: async (name: SecretName): Promise<KeychainRead> => (!available ? unavailable : store.has(name) ? { kind: 'value', value: store.get(name)! } : { kind: 'missing' }),
            set: async (name: SecretName, value: string): Promise<KeychainResult> => { if (!available) return { ok: false, reason: 'no keyring answered' }; store.set(name, value); return { ok: true }; },
            delete: async (name: SecretName): Promise<KeychainResult> => { if (!available) return { ok: false, reason: 'no keyring answered' }; store.delete(name); return { ok: true }; },
        },
    };
}

const account = (over: Partial<CloudAccountInput> = {}): CloudAccountInput => ({
    id: 'acc-do-1',
    provider: 'digitalocean',
    label: 'Throwaway DO',
    identity: { id: 'team-123', name: 'Test team' },
    how: 'key',
    signIn: 'sign-in-1',
    capabilities: [{ capability: 'read', access: 'allowed', needs: ['app:read'] }, { capability: 'costs', access: 'denied', needs: ['billing:read'] }],
    tooWide: null,
    tooWideKnown: true,
    workspaces: ['ws-1'],
    expiresAt: '2027-01-01T00:00:00Z',
    ...over,
});

function allFileText(dir: string): string {
    return readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
}

describe('connecting a cloud account', () => {
    it('keeps the token in the keychain as deploy/<id>, and the account file never holds it', async () => {
        const dir = freshDir();
        const { keychain, store } = fakeKeychain();
        const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), keychain);
        expect(await book.connect(account(), TOKEN)).toMatchObject({ ok: true, was: null });
        expect(store.get('deploy/acc-do-1')).toBe(TOKEN);
        const text = allFileText(dir);
        expect(text).toContain('acc-do-1'); // positive control: the file was written and is what we searched
        expect(text).not.toContain(TOKEN);
        expect(await book.keptFor('acc-do-1')).toEqual({ kind: 'value', value: TOKEN });
    });

    it('a field smuggled onto the account record (a token in an extra key) is not written', async () => {
        const dir = freshDir();
        const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), fakeKeychain().keychain);
        await book.connect({ ...account(), token: TOKEN } as CloudAccountInput, TOKEN);
        expect(allFileText(dir)).not.toContain(TOKEN);
    });

    it('with no keychain, connecting is refused in words and nothing is written', async () => {
        const dir = freshDir();
        const file = join(dir, 'cloud-accounts.json');
        const book = cloudAccountBook(file, fakeKeychain(false).keychain);
        const result = await book.connect(account(), TOKEN);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason).toMatch(/keyring|keychain/i);
        expect(existsSync(file)).toBe(false);
        expect(book.list()).toEqual([]);
    });

    it('several accounts of one provider live side by side (D2)', async () => {
        const dir = freshDir();
        const { keychain, store } = fakeKeychain();
        const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), keychain);
        await book.connect(account(), TOKEN);
        await book.connect(account({ id: 'acc-do-2', label: 'Client DO', identity: { id: 'team-456', name: 'Client' } }), `${TOKEN}2`);
        expect(book.list().map((a) => a.id).sort()).toEqual(['acc-do-1', 'acc-do-2']);
        expect(store.get('deploy/acc-do-2')).toBe(`${TOKEN}2`);
    });

    it('an account connected through the provider\'s own program keeps nothing in Genie', async () => {
        const dir = freshDir();
        const { keychain, store } = fakeKeychain();
        const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), keychain);
        expect(await book.connect(account({ id: 'acc-aws-1', provider: 'aws', how: 'tool' }), null)).toMatchObject({ ok: true });
        expect(store.size).toBe(0);
        expect(book.list()[0]?.how).toBe('tool');
    });

    it('a stored account survives a restart (a new book on the same file)', async () => {
        const dir = freshDir();
        const { keychain } = fakeKeychain();
        const file = join(dir, 'cloud-accounts.json');
        await cloudAccountBook(file, keychain).connect(account(), TOKEN);
        const again = cloudAccountBook(file, keychain);
        expect(again.list()).toEqual([expect.objectContaining({ id: 'acc-do-1', provider: 'digitalocean', label: 'Throwaway DO', status: 'ok' })]);
        expect(await again.keptFor('acc-do-1')).toEqual({ kind: 'value', value: TOKEN });
    });
});

describe('which workspaces may use it', () => {
    it('a workspace gets those the person gave it, and no other', async () => {
        const book = cloudAccountBook(join(freshDir(), 'cloud-accounts.json'), fakeKeychain().keychain);
        await book.connect(account(), TOKEN);
        await book.connect(account({ id: 'acc-do-2', identity: { id: 'team-456', name: 'Client' }, workspaces: ['ws-2'] }), TOKEN);
        expect(book.forWorkspace('ws-1').map((a) => a.id)).toEqual(['acc-do-1']);
        expect(book.forWorkspace('ws-3')).toEqual([]);
        expect(book.update('acc-do-2', { workspaces: ['ws-1', 'ws-2'] })?.workspaces).toEqual(['ws-1', 'ws-2']);
        expect(book.forWorkspace('ws-1').map((a) => a.id)).toEqual(['acc-do-1', 'acc-do-2']);
    });

    it.each([['no way of connecting', { how: undefined }], ['workspaces that are no list', { workspaces: 'ws-1' }], ['an unknown right', { capabilities: [{ capability: 'read', access: 'yes', needs: [] }] }]])('a row with %s is no account: nothing is guessed of it', async (_what, wrong) => {
        const file = join(freshDir(), 'cloud-accounts.json');
        const { status: _s, ...good } = { ...account(), status: 'ok' };
        writeFileSync(file, JSON.stringify({ accounts: [{ ...good, id: 'wrong', ...wrong }, good] }));
        expect(cloudAccountBook(file, fakeKeychain().keychain).list().map((a) => a.id), 'CONTROL: the good one is there').toEqual(['acc-do-1']);
    });
});

describe('a renewed sign-in', () => {
    it('takes the place of the one it was renewed from, and of no other', async () => {
        const { keychain, store } = fakeKeychain();
        const book = cloudAccountBook(join(freshDir(), 'cloud-accounts.json'), keychain);
        await book.connect(account(), 'first');
        expect(await book.keep('acc-do-1', 'second', 'first')).toEqual({ ok: true });
        expect(store.get('deploy/acc-do-1')).toBe('second');
        expect((await book.keep('acc-do-1', 'third', 'first')).ok).toBe(false);
        expect(store.get('deploy/acc-do-1')).toBe('second');
        expect((await book.keep('gone', 'x', null)).ok).toBe(false);
        expect(store.has('deploy/gone')).toBe(false);
    });

    it.each(['connected again', 'removed'])('the account is %s while the renewed one is being written: the renewed one is not left there', async (what) => {
        const { keychain, store } = fakeKeychain();
        const slow = { ...keychain, get: async (n: Parameters<typeof keychain.get>[0]) => { const found = await keychain.get(n); await new Promise((done) => setTimeout(done, 20)); return found; } };
        const book = cloudAccountBook(join(freshDir(), 'cloud-accounts.json'), slow);
        await book.connect(account(), 'first');
        const renewing = book.keep('acc-do-1', 'second', 'first');
        await (what === 'removed' ? book.remove('acc-do-1') : book.connect(account(), 'of-the-person'));
        await renewing;
        expect(store.get('deploy/acc-do-1')).toBe(what === 'removed' ? undefined : 'of-the-person');
    });

    it('connected through the provider\'s program now: the key it had is taken away', async () => {
        const { keychain, store } = fakeKeychain();
        const book = cloudAccountBook(join(freshDir(), 'cloud-accounts.json'), keychain);
        await book.connect(account(), TOKEN);
        expect(await book.connect(account({ how: 'tool' }), null)).toMatchObject({ ok: true });
        expect(store.size).toBe(0);
        expect(book.list()).toHaveLength(1);
    });
});

describe('removing and re-signing', () => {
    it('removing an account deletes its keychain entry and its row', async () => {
        const dir = freshDir();
        const { keychain, store } = fakeKeychain();
        const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), keychain);
        await book.connect(account(), TOKEN);
        expect(store.has('deploy/acc-do-1')).toBe(true);
        expect(await book.remove('acc-do-1')).toMatchObject({ ok: true, was: { id: 'acc-do-1' } });
        expect(store.has('deploy/acc-do-1')).toBe(false);
        expect(book.list()).toEqual([]);
    });

    it('a locked keychain on remove keeps the row: the secret is still there', async () => {
        const dir = freshDir();
        const file = join(dir, 'cloud-accounts.json');
        await cloudAccountBook(file, fakeKeychain().keychain).connect(account(), TOKEN);
        const locked = cloudAccountBook(file, fakeKeychain(false).keychain);
        expect((await locked.remove('acc-do-1')).ok).toBe(false);
        expect(locked.list().map((a) => a.id)).toEqual(['acc-do-1']);
    });

    it('a 401/403 marks the account "sign in again", never removes it', async () => {
        const dir = freshDir();
        const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), fakeKeychain().keychain);
        await book.connect(account(), TOKEN);
        book.markSignInAgain('acc-do-1', 'an-older-sign-in');
        expect(book.list()[0]!.status, 'only the one that was refused').toBe('ok');
        book.markSignInAgain('acc-do-1', 'sign-in-1');
        expect(book.list()).toEqual([expect.objectContaining({ id: 'acc-do-1', status: 'sign-in-again' })]);
    });
});

describe('a list that cannot be read is not an empty list', () => {
    it.each([['half a file', (file: string) => writeFileSync(file, '{"accounts": [{"id": "acc-do-1"')], ['another shape', (file: string) => writeFileSync(file, '{"accounts": 3}')], ['a file that cannot be opened', (file: string) => mkdirSync(file)]])('%s: nothing is written over it, and no key is kept', async (_what, spoil) => {
        const dir = freshDir(), file = join(dir, 'cloud-accounts.json'), { keychain, store } = fakeKeychain();
        spoil(file);
        const text = () => { try { return readFileSync(file, 'utf8'); } catch { return 'not readable'; } }, before = text();
        const book = cloudAccountBook(file, keychain), said = { ok: false, reason: expect.stringContaining('could not read its list') as string };
        expect(await book.connect(account(), TOKEN)).toMatchObject(said);
        expect(await book.remove('acc-do-1')).toMatchObject(said);
        expect(book.update('acc-do-1', { workspaces: [] })).toBeNull();
        expect([text(), store.size, book.list()]).toEqual([before, 0, []]);
        expect(book.problem()).toContain(file);
        expect(book.signIns()).toBeNull();
    });

    it('CONTROL: no file is an empty list, and there is no problem', async () => {
        const book = cloudAccountBook(join(freshDir(), 'cloud-accounts.json'), fakeKeychain().keychain);
        expect([book.list(), book.problem()]).toEqual([[], null]);
        expect((await book.connect(account(), TOKEN)).ok).toBe(true);
    });

    it('a row of a newer Genie stays in the file when another account changes', async () => {
        const file = join(freshDir(), 'cloud-accounts.json'), newer = { id: 'of-tomorrow', how: 'by-eye' };
        writeFileSync(file, JSON.stringify({ accounts: [newer] }));
        const book = cloudAccountBook(file, fakeKeychain().keychain);
        await book.connect(account(), TOKEN);
        expect(book.list().map((a) => a.id)).toEqual(['acc-do-1']);
        expect((JSON.parse(readFileSync(file, 'utf8')) as { accounts: unknown[] }).accounts).toContainEqual(newer);
    });

    it('which sign-ins are used: those of rows this Genie does not know too; one it cannot read there, and nobody can say', async () => {
        const file = join(freshDir(), 'cloud-accounts.json'), book = cloudAccountBook(file, fakeKeychain().keychain);
        expect(book.signIns()).toEqual([]);
        writeFileSync(file, JSON.stringify({ accounts: [{ id: 'of-tomorrow', how: 'by-eye', signIn: 'sign-in-9' }] }));
        await book.connect(account(), TOKEN);
        expect([...book.signIns()!].sort()).toEqual([book.list()[0]!.signIn, 'sign-in-9'].sort());
        writeFileSync(file, JSON.stringify({ accounts: [{ id: 'of-tomorrow', login: 'sign-in-9' }] }));
        expect(book.signIns()).toBeNull();
    });
});

describe('Genie is stopped between the keychain and the row', () => {
    it('the key that has no row is taken away at the next start, and the others stay', async () => {
        const file = join(freshDir(), 'cloud-accounts.json'), { keychain, store } = fakeKeychain();
        await cloudAccountBook(file, keychain).connect(account(), TOKEN);
        // Its key is kept, and then nothing comes any more.
        const stopped = { ...keychain, set: async (name: SecretName, value: string): Promise<KeychainResult> => { await keychain.set(name, value); return new Promise(() => undefined); } };
        void cloudAccountBook(file, stopped).connect(account({ id: 'acc-do-2', identity: { id: 'team-456', name: 'Client' } }), `${TOKEN}2`);
        await new Promise((done) => { setTimeout(done, 20); });
        expect([...store.keys()], 'CONTROL: it was kept').toEqual(['deploy/acc-do-1', 'deploy/acc-do-2']);
        const next = cloudAccountBook(file, keychain);
        await next.remove('nothing');
        expect([...store.keys()]).toEqual(['deploy/acc-do-1']);
        expect(next.list().map((a) => a.id)).toEqual(['acc-do-1']);
        expect(readFileSync(file, 'utf8')).not.toContain('acc-do-2');
    });
});

it('a workspace that is given while the account is being connected again is not lost', async () => {
    const { keychain } = fakeKeychain(), file = join(freshDir(), 'cloud-accounts.json');
    let during: (() => void) | null = null;
    const book = cloudAccountBook(file, { ...keychain, set: async (name, value) => { during?.(); return keychain.set(name, value); } });
    await book.connect(account(), TOKEN);
    during = () => { book.update('acc-do-1', { workspaces: ['ws-1', 'ws-9'] }); };
    await book.connect(account({ id: 'another', workspaces: ['ws-2'] }), `${TOKEN}2`);
    expect(book.list().map((a) => [a.id, a.workspaces])).toEqual([['acc-do-1', ['ws-1', 'ws-9', 'ws-2']]]);
});
