import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { containerPlan } from '../../src/core/services.js';
import { PersonMail } from '../../src/main/feature-mail.js';
import { MailpitEvents } from '../../src/main/mailpit-events.js';
import { mailpitReader } from '../../src/main/mailpit-reader.js';
import { MAILPIT_MEASURED_IMAGE } from './mailpit-image.js';

/**
 * EMPTYING GENIE MAIL ON THE REAL MAILPIT (Tynn #1431), in a throwaway container of its own.
 *  - An empty list of ids, for deleting and for marking read, is EVERY mail: measured against the bare API, so that the
 *    refusal in main/mailpit-reader.ts stands on what 1.30 does and not on its documentation;
 *  - a list that names a mail which is gone: whether the others go, and whether Mailpit still answers after it;
 *  - Genie's own delete, mark all read and events over it.
 */
const run = promisify(execFile);
const docker = async (...args: string[]) => (await run('docker', args, { maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
const finding = (name: string, value: unknown) => { console.log(`MAILPIT_FINDING ${name} ${JSON.stringify(value)}`); };
const SEND = { user: 'genie', password: ['Empty', 'Measure', '0001'].join('-') };

let name = '';
let base = '';
const api = (path: string, init?: RequestInit) => fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(15_000) });
const held = async () => ((await (await api('/api/v1/messages?limit=500')).json()) as { messages: Array<{ ID: string; Read: boolean; Subject: string }> }).messages;
const send = async (subject: string) => {
    const res = await api('/api/v1/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${SEND.user}:${SEND.password}`).toString('base64')}` },
        body: JSON.stringify({ From: { Email: 'app@example-a.mail.gen' }, To: [{ Email: 'signup@example-a.mail.gen' }], Subject: subject, Text: 'x' }) });
    if (!res.ok) throw new Error(`send answered ${res.status}`);
};
const fill = async (n: number) => { for (let i = 0; i < n; i++) await send(`mail ${i}`); };
const change = (method: 'DELETE' | 'PUT', body: string) => api('/api/v1/messages', { method, headers: { 'Content-Type': 'application/json' }, body });

async function start(): Promise<void> {
    if (name) await docker('rm', '-f', '-v', name).catch(() => '');
    name = `genie-mail-empty-${process.pid}-${Date.now()}`;
    const plan = containerPlan({ engine: 'mailpit', major: '1.30', scope: { kind: 'shared' }, publishedPort: 1, surfacePorts: { ui: 2 }, credentials: SEND });
    await docker('run', '-d', '--name', name, '-p', '127.0.0.1::8025', '-v', '/data', ...Object.entries(plan.env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), MAILPIT_MEASURED_IMAGE);
    base = `http://127.0.0.1:${/:(\d+)\s*$/m.exec(await docker('port', name, '8025/tcp'))![1]}`;
    for (let i = 0; i < 120; i++) {
        try { if ((await api('/readyz')).ok) return; } catch { /* not listening yet */ }
        await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('Mailpit did not become ready');
}

beforeAll(async () => { await docker('pull', MAILPIT_MEASURED_IMAGE); }, 180_000);
// A new one for each: one of these may leave it hanging, which is what is measured.
beforeEach(start, 60_000);
afterAll(async () => { if (name) await docker('rm', '-f', '-v', name).catch(() => ''); });

describe('what Mailpit 1.30 does with an empty list', () => {
    it.each([['{"IDs":[]}'], ['{}'], ['']])('DELETE with %j deletes every mail', async (body) => {
        await fill(3);
        expect(await held()).toHaveLength(3);
        const res = await change('DELETE', body);
        const answer = await res.text(), left = (await held()).length;
        finding('empty-delete', { body, status: res.status, answer, before: 3, left });
        expect({ ok: res.ok, left }).toEqual({ ok: true, left: 0 });
    }, 60_000);

    it('PUT read with no ids marks every mail read', async () => {
        await fill(3);
        expect((await held()).filter((m) => !m.Read)).toHaveLength(3);
        const res = await change('PUT', '{"IDs":[],"Read":true}');
        const answer = await res.text(), unread = (await held()).filter((m) => !m.Read).length;
        finding('empty-read', { status: res.status, answer, unread });
        expect({ ok: res.ok, unread }).toEqual({ ok: true, unread: 0 });
    }, 60_000);

    it('Genie’s reader sends neither: refused, and every mail is still there, unread', async () => {
        await fill(3);
        const reader = mailpitReader(base);
        await expect(reader.remove([])).rejects.toThrow(/every mail/);
        await expect(reader.markRead([])).rejects.toThrow(/every mail/);
        expect((await held()).filter((m) => !m.Read)).toHaveLength(3);
    }, 60_000);
});

describe('a list that names a mail which is gone', () => {
    it('is written down: what is answered, what is left, and whether Mailpit answers after it', async () => {
        await fill(3);
        const ids = (await held()).map((m) => m.ID);
        await change('DELETE', JSON.stringify({ IDs: [ids[0]] }));
        const said = await change('DELETE', JSON.stringify({ IDs: ids })).then(async (r) => `${r.status} ${await r.text()}`, (e: unknown) => String(e));
        const after = await held().then((m) => m.length as number | string, (e: unknown) => String(e));
        const stores = await send('after it').then(() => true, (e: unknown) => String(e));
        const log = await run('docker', ['logs', '--tail', '8', name]).then((r) => `${r.stdout}${r.stderr}`, (e: unknown) => String(e));
        finding('delete-with-a-gone-id', { said, after, stores, log });
        // Whichever it is, Genie never sends one: PersonMail names only what Mailpit still lists.
        expect(said).toBeDefined();
    }, 120_000);

    it('Genie’s own delete over it: the others go, none is left, and Mailpit still takes mail', async () => {
        await fill(4);
        const ids = (await held()).map((m) => m.ID);
        await change('DELETE', JSON.stringify({ IDs: [ids[1]] }));
        const reader = mailpitReader(base);
        const mail = new PersonMail({ reader: () => reader, inboxes: () => [], workspaceName: () => null }, () => {});
        expect(await mail.remove(ids.slice(0, 3))).toEqual({ did: 'delete', asked: 3, left: 0 });
        expect((await held()).map((m) => m.ID)).toEqual([ids[3]]);
        await send('after it');
        expect(await held()).toHaveLength(2);
        mail.close();
    }, 60_000);
});

describe('Genie’s own actions over it', () => {
    it('240 go and the 16 others stay; what arrives in between stays; mark all read leaves none unread', async () => {
        await fill(16);
        const others = (await held()).map((m) => m.ID);
        await fill(240);
        const reader = mailpitReader(base);
        const mail = new PersonMail({ reader: () => reader, inboxes: () => [], workspaceName: () => null }, () => {});
        const asked = (await mail.whose()).all.filter((id) => !others.includes(id));
        expect(asked).toHaveLength(240);
        await send('late');
        const began = Date.now();
        expect(await mail.remove(asked)).toEqual({ did: 'delete', asked: 240, left: 0 });
        finding('delete-240', { ms: Date.now() - began });
        expect((await held()).map((m) => m.Subject).filter((s) => s === 'late')).toHaveLength(1);
        expect(await held()).toHaveLength(17);
        expect(await mail.readAll()).toEqual({ did: 'read', asked: 17, left: 0 });
        expect(mail.section().unread).toBe(0);
        mail.close();
    }, 120_000);

    it('its websocket says when mail is deleted, one by one and all of it', async () => {
        await fill(3);
        const events = new MailpitEvents({ url: () => base });
        let gone = 0;
        const sub = events.subscribe(() => {}, () => { gone += 1; });
        await sub.ready;
        const said = async (n: number) => { for (let i = 0; i < 60 && gone < n; i++) await new Promise((r) => setTimeout(r, 100)); return gone; };
        await mailpitReader(base).remove([(await held())[0]!.ID]);
        expect(await said(1)).toBe(1);
        await change('DELETE', '{"IDs":[]}');
        expect(await said(2)).toBe(2);
        sub.close();
    }, 60_000);
});
