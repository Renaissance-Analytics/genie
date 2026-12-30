import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
        expect(await book.connect(account(), TOKEN)).toEqual({ ok: true });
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
        await book.connect(account({ id: 'acc-do-2', label: 'Client DO' }), `${TOKEN}2`);
        expect(book.list().map((a) => a.id).sort()).toEqual(['acc-do-1', 'acc-do-2']);
        expect(store.get('deploy/acc-do-2')).toBe(`${TOKEN}2`);
    });

    it('an account connected through the provider\'s own program keeps nothing in Genie', async () => {
        const dir = freshDir();
        const { keychain, store } = fakeKeychain();
        const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), keychain);
        expect(await book.connect(account({ id: 'acc-aws-1', provider: 'aws', how: 'tool' }), null)).toEqual({ ok: true });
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
        await book.connect(account({ id: 'acc-do-2', workspaces: ['ws-2'] }), TOKEN);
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
        expect(await book.connect(account({ how: 'tool' }), null)).toEqual({ ok: true });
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
        expect(await book.remove('acc-do-1')).toEqual({ ok: true });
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
        book.markSignInAgain('acc-do-1');
        expect(book.list()).toEqual([expect.objectContaining({ id: 'acc-do-1', status: 'sign-in-again' })]);
    });
});
