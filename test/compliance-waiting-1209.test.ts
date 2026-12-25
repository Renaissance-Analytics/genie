import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimsIn } from '../src/core/compliance/claims.js';
import type { AgentId } from '../src/core/identity.js';
import { ComplianceFiles } from '../src/main/compliance-files.js';
import { ComplianceHeld } from '../src/main/compliance-held.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { HeldMail } from '../src/main/compliance-mail.js';
import { complianceTools } from '../src/main/mcp-tools-compliance.js';

/* TYNN #1209: a mail claims no more than the tool's answer does, and of one agent one answer to a question waits. */

type Json = Record<string, any>;
const CARD = 'Q-CARD-DATA', SOC2 = 'Q-SOC2-ASKED';
const ON = '2026-12-23';
let dir: string;
const profile = () => join(dir, 'shop', '.ai', 'compliance', 'profile.json');
const put = async (answers: Json) => { await mkdir(join(profile(), '..'), { recursive: true }); await writeFile(profile(), JSON.stringify({ version: 1, answers })); };
const saved = async (): Promise<Json> => JSON.parse(await readFile(profile(), 'utf8')).answers;

/** One run of the host over a public repo. Git and GitHub are stubs, so nothing is asked of either. */
function run() {
    const mails: { to: string; text: string }[] = [];
    const mail = new HeldMail({ file: join(dir, 'home', 'waiting.json'), send: async (to, text) => { mails.push({ to, text }); } });
    const held = new ComplianceHeld({ file: null, workspaceName: () => 'Shop' });
    const files = new ComplianceFiles({ held, mail, gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) });
    const host = new ComplianceHost({ folderOf: () => join(dir, 'shop'), files, today: () => ON });
    const [tool] = complianceTools({ resolveCaller: (key) => ({ agentId: key as AgentId, agentName: key, workspaceId: 'shop', workspacePath: join(dir, 'shop') }), compliance: host });
    const says = (agent: string) => async (answers: Json): Promise<Json> =>
        JSON.parse((await tool!.handler({ action: 'answer', answers } as never, { server: 'genie', tool: 'compliance', headers: { 'genie-session': agent } })).text);
    const waiting = () => { const [item] = held.items(); return item ? held.asked(item.id)!.waiting.length : 0; };
    return { mails, mail, host, waiting, a: says('agent-a'), b: says('agent-b'), press: (option: string) => files.answer(held.items()[0]!.id, option) };
}

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1209-')); for (const d of ['shop/.git', 'home']) await mkdir(join(dir, d), { recursive: true }); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

describe('the mail about a write that was refused', () => {
    it('says what the tool says of the same reason, and repeats no claim out of the file', async () => {
        const g = run();
        await g.a({ [CARD]: 'no' });
        await put({ 'Q-WE-ARE-COMPLIANT': { answer: 'maybe', by: 'person', on: ON } });
        // Control: the reason itself has the word, as the person is told it.
        await expect(g.press('write')).rejects.toThrow('Q-WE-ARE-COMPLIANT');
        expect(g.mails).toEqual([{ to: 'agent-a', text: expect.stringMatching(/not saved: your answers to Q-CARD-DATA/) }]);
        expect(claimsIn(g.mails[0]!.text)).toEqual([]);
        const { error } = await g.a({ [CARD]: 'no' });
        expect(error).toMatch(/cannot be read/);
        expect(g.mails[0]!.text).toContain(error);
    });

    it('gives any other reason in its own words (control)', async () => {
        const g = run();
        await g.a({ [CARD]: 'no' });
        await put({ [CARD]: { answer: 'yes', by: 'person', on: ON } });
        await expect(g.press('write')).rejects.toThrow('A person answered');
        expect(g.mails[0]!.text).toContain('A person answered Q-CARD-DATA, so an agent does not change it');
    });

    it('nor does the mail about a run that ended; one that claims nothing is as it was', async () => {
        const g = run();
        for (const told of ['It ended. The answers name Q-WE-ARE-COMPLIANT. Nothing was saved.', 'It ended, and its report is saved.']) await g.mail.ended(await g.mail.waits('agent-a', 'the run of "Repo gap review"', 'run'), { told });
        expect(claimsIn(g.mails[0]!.text)).toEqual([]);
        expect(g.mails[0]!.text).toMatch(/^Genie: ended: the run of "Repo gap review"\. .*Compliance tab\.$/);
        expect(g.mails[1]!.text).toBe('Genie: ended: the run of "Repo gap review". It ended, and its report is saved.');
    });
});

describe('what one agent has waiting', () => {
    it('is one answer to a question, however it is put together, and there is always room for it', async () => {
        const g = run();
        const sets: Json[] = [{ [CARD]: 'no' }, { [CARD]: 'yes', [SOC2]: 'yes' }, { [SOC2]: 'no' }];
        for (let i = 0; i < 60; i++) {
            expect(await g.a(sets[i % 3]!)).toMatchObject({ ok: true, saved: false, says: expect.stringMatching(/You get a mail/) });
            expect(g.waiting()).toBeLessThanOrEqual(2);
        }
        await g.press('write');
        expect(await saved()).toMatchObject({ [CARD]: { answer: 'yes' }, [SOC2]: { answer: 'no' } });
        expect(g.mails.map((m) => m.text)).toEqual([expect.stringMatching(/saved now.*your answers to Q-CARD-DATA\.$/), expect.stringMatching(/saved now.*your answers to Q-SOC2-ASKED\.$/)]);
    });

    it('is the newer one, with one mail for all it takes the place of, also when Genie stops', async () => {
        const g = run();
        await g.a({ [CARD]: 'no' });
        await g.a({ [SOC2]: 'no' });
        expect(g.waiting()).toBe(2);
        await g.a({ [CARD]: 'yes', [SOC2]: 'yes' });
        expect(g.waiting()).toBe(1);
        const next = run();
        await next.mail.tellLost();
        expect(next.mails).toEqual([{ to: 'agent-a', text: expect.stringMatching(/lost: your answers to Q-CARD-DATA, Q-SOC2-ASKED\./) }]);
        await g.press('write');
        expect(g.mails).toEqual([{ to: 'agent-a', text: expect.stringMatching(/saved now.*your answers to Q-CARD-DATA, Q-SOC2-ASKED\./) }]);
        expect(await saved()).toMatchObject({ [CARD]: { answer: 'yes' }, [SOC2]: { answer: 'yes' } });
    });

    it('keeps the rest of an answer that is replaced in part, and what became of the one is not told of the other', async () => {
        const g = run();
        await g.a({ [CARD]: 'yes', [SOC2]: 'yes' });
        await g.a({ [CARD]: 'no' });
        await put({ [CARD]: { answer: 'yes', by: 'person', on: ON } });
        await expect(g.press('write')).rejects.toThrow('A person answered');
        expect(await saved()).toMatchObject({ [CARD]: { answer: 'yes', by: 'person' }, [SOC2]: { answer: 'yes', by: 'agent' } });
        expect(g.mails.map((m) => m.text)).toEqual([expect.stringMatching(/saved now.*your answers to Q-SOC2-ASKED\.$/), expect.stringMatching(/not saved: your answers to Q-CARD-DATA\./)]);
    });

    it('keeps the rest of an answer, and only that is written: a person who answered the replaced question does not stop it', async () => {
        const g = run();
        await g.a({ [CARD]: 'yes', [SOC2]: 'yes' });
        await g.a({ [CARD]: 'no' });
        await put({ [CARD]: { answer: 'no', by: 'person', on: ON } });
        await g.press('write');
        expect(await saved()).toMatchObject({ [CARD]: { answer: 'no', by: 'person' }, [SOC2]: { answer: 'yes', by: 'agent' } });
        expect(g.mails.map((m) => m.text).filter((text) => text.includes('not saved'))).toEqual([]);
    });

    it('is not another agent\'s: two keep one each, and each hears of its own', async () => {
        const g = run();
        for (let i = 0; i < 5; i++) { await g.a({ [CARD]: 'no' }); await g.b({ [CARD]: 'yes' }); }
        expect(g.waiting()).toBe(2);
        await g.press('drop');
        expect(g.mails.map((m) => m.to)).toEqual(['agent-a', 'agent-b']);
    });

    it('is one of what a review found too, each with its own places, and never in place of what the agent answered', async () => {
        const g = run();
        await g.a({ [CARD]: 'no' });
        for (let i = 0; i < 5; i++) await g.host.fill('shop', new Map([[CARD, ['src/pay.ts:1']], [SOC2, ['src/old.ts:1']]]), 'agent-a');
        await g.host.fill('shop', new Map([[SOC2, ['src/new.ts:2']]]), 'agent-a');
        expect(g.waiting()).toBe(3);
        await g.press('write');
        const now = await saved();
        expect(now[CARD]).toMatchObject({ answer: 'no' });
        expect(now[SOC2]).toMatchObject({ answer: 'yes', seen_in: ['src/new.ts:2'] });
        expect(g.mails).toHaveLength(3);
    });
});
