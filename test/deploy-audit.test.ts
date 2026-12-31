import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DeployAudit, redactSecrets, withoutSecretTexts, type AuditRecord } from '../src/main/deploy-audit.js';

/**
 * DEPLOYMENT D0-1 (Tynn #871; spec §4.7). The deploy audit log is append-only JSONL in host state. Each record carries the
 * previous record's hash, so editing any past line is detectable. It NEVER holds a token, secret value or env var value:
 * the account's own tokens and known key formats are redacted before a line is written.
 */

// A canary: a string shaped like a DigitalOcean token that must never reach the file.
const CANARY = `dop_v1_${'c4a7'.repeat(16)}`;
const dirs: string[] = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 'deploy-audit-')); dirs.push(d); return join(d, 'deploy-audit.jsonl'); };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const record = (over: Partial<AuditRecord> = {}): AuditRecord => ({
    actor: { kind: 'person' as const },
    accountId: 'acc-1',
    target: 'tgt-1',
    action: 'apply-step',
    planHash: 'a'.repeat(64),
    result: 'ok',
    ...over,
});

describe('redaction', () => {
    it('positive control: the canary really is in the input it is asked to redact', () => {
        const input = { note: `Authorization: Bearer ${CANARY}` };
        expect(JSON.stringify(input)).toContain(CANARY);
        expect(JSON.stringify(redactSecrets(input, []))).not.toContain(CANARY);
    });

    it('removes the account\'s own token wherever it appears, even in a shape no pattern knows', () => {
        const own = 'plain-looking-token-0123456789';
        const out = JSON.stringify(redactSecrets({ error: `request failed for ${own}`, nested: [{ v: own }] }, [own]));
        expect(out).not.toContain(own);
        expect(out).toContain('[redacted]');
    });

    it('removes known key formats: DigitalOcean, Vercel, AWS access keys', () => {
        const aws = 'AKIAABCDEFGHIJKLMNOP';
        const vercel = `vcp_${'Z9'.repeat(12)}`, more = [['gh', 'p_'], ['np', 'm_'], ['xo', 'xb-'], ['AI', 'za']].map(([a, b]) => `${a}${b}${'a1B2c3D4e5'.repeat(4)}`);
        for (const key of more) expect(JSON.stringify(redactSecrets({ note: `it said ${key} twice` }, [])), key.slice(0, 3)).not.toContain(key);
        const out = JSON.stringify(redactSecrets({ a: CANARY, b: `key ${aws} here`, c: vercel }, []));
        for (const s of [CANARY, aws, vercel]) expect(out).not.toContain(s);
    });

    it('drops the values of env vars and secret-named fields entirely', () => {
        const out = redactSecrets({ env: { DB_PASSWORD: 'hunter2', APP_KEY: 'base64:xyz' }, token: 'abc', password: 'p' }, []) as Record<string, unknown>;
        const text = JSON.stringify(out);
        for (const s of ['hunter2', 'base64:xyz', '"abc"', '"p"']) expect(text).not.toContain(s);
        expect(text).toContain('DB_PASSWORD');
    });
});

describe('a value behind a name that says it is secret, in a text (Tynn #874)', () => {
    const clean = (text: string): string => String(redactSecrets(text, []));
    it.each([
        ['token=abc', 'token=[redacted]'], ['DB_PASSWORD=hunter2 npm run build', 'DB_PASSWORD=[redacted] npm run build'], ['key=abc', 'key=[redacted]'], ['password=(a[b', 'password=[redacted]'], ['password=[ab', 'password=[redacted]'],
        ['password: abc', 'password: [redacted]'], ['X-Api-Key: abc', 'X-Api-Key: [redacted]'], ['SecretAccessKey => "a b"', 'SecretAccessKey => "[redacted]"'],
        ['Authorization: Basic YWJj then 401', 'Authorization: [redacted] then 401'], ['authorization: abc', 'authorization: [redacted]'],
        ['https://a.example/x?page=2&signature=0a1b&token=abc#top', 'https://a.example/x?page=2&signature=[redacted]&token=[redacted]'],
        ['https://a.example/?X-Amz-Credential=me/today&X-Amz-Signature=0a', 'https://a.example/?X-Amz-Credential=[redacted]&X-Amz-Signature=[redacted]'],
        ['postgres://app:hunter2@db:5432/app', 'postgres://app:[redacted]@db:5432/app'],
        ['{"client_secret":"a, b","n":1}', '{"client_secret":"[redacted]","n":1}'], ['{\\"token\\":\\"abc\\"}', '{\\"token\\":\\"[redacted]\\"}'], ["{'password': 'abc'}", "{'password': '[redacted]'}"],
        ['{"password":"a\\"b","n":1}', '{"password":"[redacted]","n":1}'], ['APP_KEY=base64:x=', 'APP_KEY=[redacted]'], ['password="not closed', 'password=[redacted] closed'], ['key: 5f3a9c0e7b21', 'key: [redacted]'],
    ])('%s', (text, stands) => {
        expect(clean(text)).toBe(stands);
        // Cleaned twice on its way (the session, then the record): it stays as it is.
        expect(clean(stands)).toBe(stands);
    });

    it.each([
        'key: value pairs', '{"key":"DB_HOST","scope":"RUN_TIME"}', 'commit: 4f2a91c04f2a91c04f2a91c04f2a91c04f2a91c0', 'service id: srv-c9x8y7z6w5v4', 'tokens: 1200 used', 'monkey: business-12345678', '{"secret":false,"token":null}',
        'The sign-in is refused. Give a new key.', 'https://a.example:8080/team/web?page=2', 'git@git.example:team/web.git', 'secret: { }', '{"credentials":[{"id":1}]}',
    ])('CONTROL: ordinary words stay: %s', (text) => { expect(clean(text)).toBe(text); });

    it('a very long line is read in no time', () => {
        const started = performance.now();
        for (const part of ['a', 'token_', 'key-', 'a-', '://a:', 'password="', 'authorization ']) clean(part.repeat(200_000));
        expect(performance.now() - started).toBeLessThan(5_000);
    });

    it('an answer is cleaned text by text: its fields stay, and so does its form', () => {
        const answer = { ok: true, value: 's-1', secret: false, lines: ['Enter password: ', 'token=abc', 'own-canary-1'], 'own-canary-1': null };
        expect(withoutSecretTexts(answer, ['own-canary-1'])).toEqual({ ok: true, value: 's-1', secret: false, lines: ['Enter password: ', 'token=[redacted]', '[redacted]'], '[redacted]': null });
    });
});

describe('the log', () => {
    it('the canary never reaches the file, from any field', async () => {
        const file = fresh();
        const audit = new DeployAudit(file, { knownSecrets: () => [CANARY], now: () => 1 });
        await audit.append(record({ result: `failed: 401 for ${CANARY}`, requestId: CANARY, estimate: { note: CANARY } }));
        const text = readFileSync(file, 'utf8');
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toContain(CANARY);
    });

    it('appends one JSON line per record, each carrying the previous record\'s hash', async () => {
        const file = fresh();
        const audit = new DeployAudit(file, { knownSecrets: () => [], now: () => 5 });
        await audit.append(record({ action: 'plan' }));
        await audit.append(record({ action: 'approve' }));
        await audit.append(record({ action: 'apply-step' }));
        const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { prev: string; hash: string; action: string });
        expect(lines.map((l) => l.action)).toEqual(['plan', 'approve', 'apply-step']);
        expect(lines[1]?.prev).toBe(lines[0]?.hash);
        expect(lines[2]?.prev).toBe(lines[1]?.hash);
        expect(await audit.verify()).toEqual({ ok: true, records: 3 });
    });

    it('a new log instance on an existing file continues the chain', async () => {
        const file = fresh();
        await new DeployAudit(file, { knownSecrets: () => [], now: () => 1 }).append(record({ action: 'one' }));
        const second = new DeployAudit(file, { knownSecrets: () => [], now: () => 2 });
        await second.append(record({ action: 'two' }));
        expect(await second.verify()).toEqual({ ok: true, records: 2 });
    });

    it('editing any past line makes verify() name that line', async () => {
        const file = fresh();
        const audit = new DeployAudit(file, { knownSecrets: () => [], now: () => 9 });
        for (const action of ['plan', 'approve', 'apply-step', 'apply-step']) await audit.append(record({ action }));
        const lines = readFileSync(file, 'utf8').trim().split('\n');
        lines[1] = (lines[1] ?? "").replace('"approve"', '"reject"');
        writeFileSync(file, `${lines.join('\n')}\n`);
        const verdict = await audit.verify();
        expect(verdict.ok).toBe(false);
        if (!verdict.ok) expect(verdict.line).toBe(2);
    });

    it('deleting a past line breaks the chain at the line after it', async () => {
        const file = fresh();
        const audit = new DeployAudit(file, { knownSecrets: () => [], now: () => 9 });
        for (const action of ['a', 'b', 'c']) await audit.append(record({ action }));
        const lines = readFileSync(file, 'utf8').trim().split('\n');
        writeFileSync(file, `${[lines[0], lines[2]].join('\n')}\n`);
        const verdict = await audit.verify();
        expect(verdict.ok).toBe(false);
        if (!verdict.ok) expect(verdict.line).toBe(2);
    });

    it('appends made at once all land, in order, with an unbroken chain', async () => {
        const file = fresh();
        const audit = new DeployAudit(file, { knownSecrets: () => [], now: () => 3 });
        await Promise.all(Array.from({ length: 20 }, (_, i) => audit.append(record({ action: `n${i}` }))));
        expect(await audit.verify()).toEqual({ ok: true, records: 20 });
    });
});
