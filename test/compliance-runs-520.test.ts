import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHIPPED } from '../src/core/compliance/content/index.js';
import { claimsIn } from '../src/core/compliance/claims.js';
import { COMPLIANCE_WRITE_OPTION } from '../src/core/compliance/consent.js';
import type { ReviewsReply, SeenReview } from '../src/core/compliance-view.js';
import { inMemoryPair, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { answerCompliance, complianceOwnAnswers } from '../src/main/compliance-protocol.js';
import { buildHostApi } from '../src/main/host-api.js';
import { complianceTools } from '../src/main/mcp-tools-compliance.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';
import { GAP, TWO } from './support/review-flows.js';
import { findings, reviews, TODAY, type Reviews, type ReviewsOver } from './support/reviews.js';

/*
 * TYNN #520, ON THE HOST: a person runs a review and stops it, and every run is in the history, by how it ended. Genie brings no
 * review yet, so its list has a test's two (support/review-flows.ts); everything that runs them is the real one.
 */
vi.mock('../src/core/builtin-flows.js', async (original) => {
    const real = await original<typeof import('../src/core/builtin-flows.js')>();
    return { ...real, BUILTIN_FLOWS: (await import('./support/review-flows.js')).reviewFlows(real.RUN_AGENT) };
});

let dir: string;
const started: Reviews[] = [];
const genie = async (over: ReviewsOver = {}) => { const g = await reviews(dir, over); started.push(g); return g; };
const until = async (what: string, so: () => boolean | Promise<boolean>) => { for (let i = 0; i < 500; i++) { if (await so()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error(`never: ${what}`); };
const REPORTS = () => join(dir, 'shop', '.ai', 'compliance', 'reports');
const put = async (name: string, text: string) => { await mkdir(REPORTS(), { recursive: true }); await writeFile(join(REPORTS(), name), text); };
const one = findings('gap-review', { id: 'CTRL-GOV-01', state: 'seen', text: 'A list is kept in docs/services.md' });

const seen = async (g: Reviews, workspace = 'shop') => { const r = await g.host.reviews(workspace); if (!r.ok) throw new Error(r.reason); return r as Extract<ReviewsReply, { ok: true }>; };
const gap = async (g: Reviews): Promise<SeenReview> => (await seen(g)).reviews.find((r) => r.id === GAP)!;
const over = async (g: Reviews) => { await until('it is over', async () => (await gap(g)).running === null); return gap(g); };
/** The run of the gap review that is going now, by its own id: what Stop names (Tynn #1201). */
const going = async (g: Reviews): Promise<string> => (await gap(g)).running!.id;
/** A person's run of the gap review, up to where its agent works on it. */
const run = async (g: Reviews) => { const n = g.prompts.length; expect(await g.host.runAsPerson('shop', GAP, 'person')).toEqual({ ok: true }); await until('the prompt', () => g.prompts.length > n); };

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-520-')); });
afterEach(async () => { for (const g of started.splice(0)) await g.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

describe('a person runs a review', () => {
    it('the workspace\'s agent does it, it reads as running, and its report is saved and in the history', async () => {
        const g = await genie();
        expect(await seen(g)).toMatchObject({ agent: 'wren', history: [], older: 0, unread: null, lost: false, reviews: [{ id: GAP, title: 'Gap review', running: null, last: null, report: null }, { id: TWO }] });
        await run(g);
        expect(g.prompts).toEqual([{ to: 'agent-wren', text: expect.stringContaining('Look at the controls.') }]);
        expect((await gap(g)).running).toMatchObject({ by: 'person', agent: 'wren', started: `${TODAY}T10:00:00.000Z`, done: 0, total: 1, stopping: false });
        expect((await seen(g)).history).toEqual([]);
        g.reply('wren', one);
        const after = await over(g);
        const id = `${TODAY}-gap-review`;
        expect(after).toMatchObject({ report: { id, on: TODAY }, last: { by: 'person', on: TODAY, title: 'Gap review', end: { kind: 'report', report: id } } });
        expect((await seen(g)).history).toHaveLength(1);
        expect(await readdir(REPORTS())).toEqual([`${id}.md`]);
        // They look at the page: no agent is woken to be told what it did itself.
        expect(g.mails).toEqual([]);
    });

    it('it says how far it is, step by step, and each step is told', async () => {
        const g = await genie();
        const told: string[] = [];
        g.runs.onChange((id) => { told.push(id); });
        const two = async () => (await seen(g)).reviews.find((r) => r.id === TWO)!.running;
        await g.host.runAsPerson('shop', TWO, 'person');
        await until('the first step', () => g.prompts.length === 1);
        expect(await two()).toMatchObject({ done: 0, total: 2 });
        const before = told.length;
        g.reply('wren', 'done');
        await until('the second step', () => g.prompts.length === 2);
        expect(await two()).toMatchObject({ done: 1, total: 2 });
        expect(told.length).toBeGreaterThan(before);
        expect(new Set(told)).toEqual(new Set(['shop']));
        g.reply('wren', findings('two-steps', { id: 'CTRL-GOV-01', state: 'seen', text: 'A list' }));
        await until('it is over', async () => (await two()) === null);
        expect(await readdir(REPORTS())).toEqual([`${TODAY}-two-steps.md`]);
    });

    it('not without an agent, not twice, not one Genie does not bring, not where Genie may not run; each says so', async () => {
        const none = await genie({ agent: null });
        expect((await seen(none)).agent).toBeNull();
        expect(await none.host.runAsPerson('shop', GAP, 'person')).toEqual({ ok: false, reason: expect.stringMatching(/no agent.*Nothing was run/) });
        expect(await (await genie({ trust: 'untrusted' })).host.runAsPerson('shop', GAP, 'person')).toEqual({ ok: false, reason: expect.stringMatching(/not trusted.*Nothing was run/) });
        const g = await genie();
        await run(g);
        const twice = await g.host.runAsPerson('shop', GAP, 'person');
        expect(twice).toEqual({ ok: false, reason: expect.stringMatching(/running in this workspace already/) });
        // What an agent does with the tool is nothing to a person.
        expect((twice as { reason: string }).reason).not.toContain('`');
        expect(await g.host.runAsPerson('shop', 'flow_1', 'person')).toEqual({ ok: false, reason: expect.stringMatching(/no Flow with that id/) });
        expect(await g.host.runAsPerson('nowhere', GAP, 'person')).toMatchObject({ ok: false });
        expect((await seen(none)).history).toEqual([]);
    });

    it('an agent\'s own run is the same run, with its mail as before; the history says who asked for it', async () => {
        const g = await genie();
        expect(await g.host.run('shop', GAP, { id: 'agent-lark', name: 'lark' })).toMatchObject({ ok: true });
        await until('the prompt', () => g.prompts.length === 1);
        expect((await gap(g)).running).toMatchObject({ by: 'agent', agent: 'lark' });
        g.reply('lark', one);
        expect((await over(g)).last).toMatchObject({ by: 'agent', end: { kind: 'report' } });
        await until('the mail', () => g.mails.length === 1);
        expect(g.mails[0]).toMatchObject({ to: 'agent-lark', text: expect.stringContaining('its report is saved') });
    });
});

describe('a guest runs one, through a link that may write', () => {
    /** As remote-host hands it on: whose client it is comes from the context, never from what the client sends. */
    const GUEST = { connectionId: 'c', origin: 'relay', profile: 'desktop', isOwner: false, workspaceId: 'shop', readonly: false, label: 'pat' } as const;
    const asGuest = async (g: Reviews, ...more: unknown[]) => { const n = g.prompts.length; expect(await answerCompliance(g.host, 'compliance.run', ['shop', GAP, ...more], GUEST)).toEqual({ ok: true }); await until('the prompt', () => g.prompts.length > n); };

    it('it is written down as a guest\'s, whatever the client says, and no agent is promised a mail', async () => {
        const g = await genie();
        await asGuest(g, 'person', { isOwner: true });
        expect((await gap(g)).running).toMatchObject({ by: 'guest', agent: 'wren' });
        g.reply('wren', one);
        expect((await over(g)).last).toMatchObject({ by: 'guest', end: { kind: 'report' } });
        await new Promise((r) => setTimeout(r, 50));
        expect(g.mails).toEqual([]);
        // The owner's own beside it (control).
        await run(g);
        expect((await gap(g)).running).toMatchObject({ by: 'person' });
    });

    it('its report waits for a person as any other, and when it is saved no agent hears of it', async () => {
        const g = await genie({ files: { gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) } });
        await asGuest(g);
        g.reply('wren', one);
        expect((await over(g)).last).toMatchObject({ by: 'guest', end: { kind: 'waits' } });
        await g.door.answer(g.held.items()[0]!.id, COMPLIANCE_WRITE_OPTION);
        await until('it is saved', async () => (await gap(g)).last?.end.kind === 'report');
        await new Promise((r) => setTimeout(r, 50));
        expect(g.mails).toEqual([]);
    });

    it('it is still a guest\'s at the next start, and a file from before, with only a person and an agent, reads as it did', async () => {
        const kept = (by: string, i: number) => ({ id: `r${i}`, flow: GAP, title: 'Gap review', by, agent: 'wren', started: `${TODAY}T10:00:00.000Z`, end: { kind: 'stopped' } });
        const home = join(dir, 'home'); await mkdir(home, { recursive: true });
        const file = (...by: string[]) => writeFile(join(home, 'compliance-runs.json'), JSON.stringify({ version: 1, runs: { shop: by.map(kept) } }));
        const read = async () => (await (await genie()).runs.of('shop')).map((r) => r.by);
        await file('person', 'agent');
        expect(await read()).toEqual(['person', 'agent']);
        await file('guest', 'person', 'pat', 'agent');
        expect(await read()).toEqual(['guest', 'person', 'agent']);
    });
});

describe('a person stops one', () => {
    it('it says a person stopped it, and it leaves no report whatever comes back; the workspace\'s agent was asked nothing, so it is told nothing', async () => {
        const g = await genie();
        await run(g);
        expect(await g.host.stop('shop', await going(g))).toEqual({ ok: true });
        const after = await over(g);
        expect(after).toMatchObject({ report: null, last: { by: 'person', end: { kind: 'stopped' } } });
        g.reply('wren', one);
        await new Promise((r) => setTimeout(r, 50));
        expect([existsSync(REPORTS()), (await seen(g)).history.map((h) => h.end.kind), g.mails]).toEqual([false, ['stopped'], []]);
        // It can be run again at once.
        await run(g);
        expect((await gap(g)).running).not.toBeNull();
    });

    it('an agent\'s too, and that agent gets one mail, not two', async () => {
        const g = await genie();
        await g.host.run('shop', GAP, { id: 'agent-lark', name: 'lark' });
        await until('the prompt', () => g.prompts.length === 1);
        await g.host.stop('shop', await going(g));
        expect((await over(g)).last).toMatchObject({ by: 'agent', end: { kind: 'stopped' } });
        await until('the mail', () => g.mails.length > 0);
        await new Promise((r) => setTimeout(r, 50));
        expect(g.mails).toEqual([{ to: 'agent-lark', text: expect.stringMatching(/A person stopped it/) }]);
    });

    it('pressed as the answer comes: it is stopped, or its report is saved and Stop says it was too late; never both', async () => {
        let writing!: () => void, let_go!: () => void;
        const at = new Promise<void>((r) => { writing = r; }), gate = new Promise<void>((r) => { let_go = r; });
        const g = await genie({ files: { gitIgnored: async () => { writing(); await gate; return 'ignored'; } } });
        await run(g);
        g.reply('wren', one);
        await at;
        const id = await going(g);
        expect(await g.host.stop('shop', id)).toEqual({ ok: false, over: true, reason: expect.stringMatching(/what it found is being saved/) });
        let_go();
        expect((await over(g)).last).toMatchObject({ end: { kind: 'report' } });
        expect(await g.host.stop('shop', id)).toEqual({ ok: false, over: true, reason: expect.stringMatching(/not running/) });
    });

    it('no agent can: the tool has no such action, and only the person\'s own call has the word', () => {
        const [tool] = complianceTools({ resolveCaller: () => null, compliance: {} as never });
        expect(JSON.stringify(tool!.definition)).not.toMatch(/"stop"/);
        expect(readFileSync('src/main/mcp-tools-compliance.ts', 'utf8')).not.toMatch(/runAsPerson|\.stop\(/);
    });
});

describe('the history has every run, by how it ended', () => {
    it('a run without a report says why: the agent stopped, its answer is none, its finding gives a result, another review\'s name', async () => {
        const g = await genie();
        const ends = async (end: () => void) => { await run(g); end(); return (await over(g)).last!.end; };
        expect(await ends(() => g.reply('wren', 'I looked around.'))).toEqual({ kind: 'no_report', reason: expect.stringMatching(/not a report/) });
        expect(await ends(() => g.reply('wren', findings('gap-review', { id: 'CTRL-GOV-01', state: 'seen', text: 'It is compliant' })))).toEqual({ kind: 'no_report', reason: expect.stringMatching(/reads as a result/) });
        expect(await ends(() => g.reply('wren', findings('two-steps', { id: 'CTRL-GOV-01', state: 'seen', text: 'A list' })))).toEqual({ kind: 'no_report', reason: expect.stringMatching(/another review/) });
        expect(await ends(() => g.quits('wren'))).toEqual({ kind: 'no_report', reason: expect.stringMatching(/ended by itself/) });
        expect(await ends(() => g.fails('wren', 'usage limit reached'))).toEqual({ kind: 'no_report', reason: expect.stringMatching(/usage limit reached/) });
        expect((await seen(g)).history.map((h) => h.end.kind)).toEqual(Array(5).fill('no_report'));
        expect(existsSync(REPORTS())).toBe(false);
        // The repo is told nothing of it: a run without a report is this Genie's to know.
        expect(await readdir(join(dir, 'shop'))).toEqual([]);
    });

    it('one that Genie stopped under is interrupted at the next start, never a report, and is kept as that', async () => {
        const first = await genie();
        await run(first);
        await first.runs.flushed();
        const next = await genie();
        expect(await gap(next)).toMatchObject({ running: null, report: null, last: { by: 'person', end: { kind: 'interrupted', reason: expect.stringMatching(/Genie stopped/) } } });
        await next.runs.flushed();
        expect(await gap(await genie())).toMatchObject({ last: { end: { kind: 'interrupted' } } });
    });

    it('nor does a Genie that quits write down how it ended: its session goes, and the next start says interrupted', async () => {
        const g = await genie();
        await run(g);
        g.engine.stop();
        await until('the run is over', () => g.service.builtins()!.inFlightCount() === 0);
        await g.runs.flushed();
        expect(await gap(await genie())).toMatchObject({ running: null, last: { end: { kind: 'interrupted' } } });
    });

    it('a run that handed in answers is kept with how many, and one that does not say how many is no run', async () => {
        const g = await genie();
        const end = (e: unknown) => g.runs.end(g.runs.begin('shop', { flow: GAP, title: 'Gap review', by: 'person', agent: 'wren' }, 1), e as never);
        end({ kind: 'answers', found: 2 }); end({ kind: 'answers', found: 1, asked: 26, not_saved: 7 }); end({ kind: 'answers', found: 1, asked: 26, waits: 'yes' }); end({ kind: 'answers', found: 1, asked: 26 });
        await g.runs.flushed();
        expect((await gap(await genie())).last!.end).toEqual({ kind: 'answers', found: 1, asked: 26 });
        expect(await (await genie()).runs.of('shop')).toHaveLength(1);
    });

    it('a report that waits for a person: then it is there, or says they chose not to save it, or that Genie stopped meanwhile', async () => {
        const waiting = { files: { gitIgnored: async () => 'not-ignored' as const, tracked: async () => false, seen: async () => ({ visibility: 'public' as const, repo: 'r' }) } };
        const g = await genie(waiting);
        const waits = async () => { await run(g); g.reply('wren', one); expect((await over(g)).last!.end).toEqual({ kind: 'waits' }); };
        await waits();
        await g.door.answer(g.held.items()[0]!.id, 'drop');
        expect((await gap(g)).last!.end).toEqual({ kind: 'no_report', reason: expect.stringMatching(/person chose not to save/) });
        await waits();
        await g.door.answer(g.held.items()[0]!.id, 'write');
        expect((await gap(g)).last!.end).toEqual({ kind: 'report', report: `${TODAY}-gap-review` });
        expect((await seen(g)).history.map((h) => h.end.kind)).toEqual(['report', 'no_report']);
        // Nobody was promised a mail about a person's run.
        expect(g.mails).toEqual([]);
        // The first Genie has written its runs before the next one opens the file: two never have it at once.
        await g.runs.flushed();
        const h = await genie(waiting);
        await run(h);
        h.reply('wren', findings('gap-review', { id: 'CTRL-GOV-02', state: 'seen', text: 'Another' }));
        await over(h); await h.runs.flushed();
        const next = await genie();
        // "Write anyway" is remembered by the held store of that Genie, which is not on disk here: so this one waited.
        expect((await gap(next)).last!.end).toEqual({ kind: 'interrupted', reason: expect.stringMatching(/waited for a person/) });
    });

    it('reports that came with the repo are in it too, each run once, the newest first; a deleted report is said, not opened', async () => {
        const g = await genie();
        await run(g); g.reply('wren', one); await over(g);
        const text = await readFile(join(REPORTS(), `${TODAY}-gap-review.md`), 'utf8');
        await put('2026-12-01-gap-review.md', text);
        await put('2026-11-30-older-review.md', text);
        await put('notes.md', 'mine');
        expect((await seen(g)).history.map((h) => [h.on, h.title, h.by, h.flow])).toEqual([[TODAY, 'Gap review', 'person', GAP], ['2026-12-01', 'Gap review', null, GAP], ['2026-11-30', 'older-review', null, null]]);
        await rm(join(REPORTS(), `${TODAY}-gap-review.md`));
        const after = await seen(g);
        expect(after.history[0]).toMatchObject({ on: TODAY, end: { kind: 'no_report', reason: expect.stringMatching(/not in the repo any more/) } });
        expect((await gap(g)).report).toEqual({ id: '2026-12-01-gap-review', on: '2026-12-01' });
    });

    it('reports that cannot be listed are said, and what this Genie knows of its runs stays', async () => {
        const g = await genie();
        await run(g); g.reply('wren', 'no'); await over(g);
        await mkdir(join(dir, 'shop', '.ai', 'compliance'), { recursive: true });
        await writeFile(REPORTS(), 'a file where the folder should be');
        expect(await seen(g)).toMatchObject({ unread: expect.stringMatching(/cannot be read/), history: [{ end: { kind: 'no_report' } }] });
    });

    it('is bounded, one workspace\'s is not another\'s, and a file that cannot be read is put aside and said', async () => {
        const g = await genie();
        for (let i = 0; i < 53; i++) g.runs.end(g.runs.begin('shop', { flow: GAP, title: 'Gap review', by: 'person', agent: 'wren' }, 1), { kind: 'stopped' });
        await g.runs.flushed();
        expect(await g.runs.of('shop')).toHaveLength(50);
        expect((await seen(g, 'other')).history).toEqual([]);
        const next = await genie();
        expect(await next.runs.of('shop')).toHaveLength(50);
        await writeFile(join(dir, 'home', 'compliance-runs.json'), '{ "version": 1, "runs": ');
        const third = await genie();
        expect(await seen(third)).toMatchObject({ lost: true, history: [] });
        await run(third); await third.runs.flushed();
        const home = await readdir(join(dir, 'home'));
        expect(home.filter((n) => /^compliance-runs\.json\.corrupt-\d+$/.test(n))).toHaveLength(1);
        expect(third.logs.join()).toMatch(/could not be read/);
        // Only what is a run is read back.
        const file = join(dir, 'home', 'compliance-runs.json');
        await third.stop();
        await writeFile(file, JSON.stringify({ version: 1, runs: { shop: [{ id: 'x' }, null, { id: 'r1', flow: GAP, title: 'Gap review', by: 'nobody', agent: 'wren', started: `${TODAY}T10:00:00.000Z`, end: null }, { id: 'r2', flow: GAP, title: 'Gap review', by: 'agent', agent: 'wren', started: `${TODAY}T10:00:00.000Z`, end: { kind: 'stopped' } }] } }));
        expect((await (await genie()).runs.of('shop')).map((r) => r.id)).toEqual(['r2']);
    });
});

describe('a report, with what changed', () => {
    it('against the last of the same review, by the controls\' ids: new, changed (and from what), the same, and gone', async () => {
        const g = await genie();
        await g.host.writeReport('shop', JSON.parse(findings('gap-review', { id: 'CTRL-GOV-01', state: 'not_seen', text: 'No list' }, { id: 'CTRL-GOV-02', state: 'seen', text: 'One owner' }, { id: 'CTRL-IAM-01', state: 'seen', text: 'SSO' }, { id: 'CTRL-IAM-02', state: 'seen', text: 'MFA' })));
        await g.host.writeReport('shop', JSON.parse(findings('two-steps', { id: 'CTRL-APP-02', state: 'seen', text: 'Another review' })));
        await g.host.writeReport('shop', JSON.parse(findings('gap-review', { id: 'CTRL-APP-02', state: 'not_assessed', text: 'Who may read it?' }, { id: 'CTRL-GOV-02', state: 'seen', text: 'One owner' }, { id: 'CTRL-IAM-01', state: 'seen', text: 'SSO for all' }, { id: 'CTRL-GOV-01', state: 'seen', text: 'A list' })));
        const first = await g.host.report('shop', `${TODAY}-gap-review`);
        expect(first).toMatchObject({ ok: true, view: { since: { state: 'first' }, gone: [], others: 0, path: `.ai/compliance/reports/${TODAY}-gap-review.md` } });
        if (!first.ok) return;
        expect(new Set(first.view.controls.map((c) => c.change))).toEqual(new Set([null]));
        const next = await g.host.report('shop', `${TODAY}-gap-review.2`);
        if (!next.ok) throw new Error(next.reason);
        const { view } = next;
        expect(view.since).toEqual({ state: 'known', on: TODAY, id: `${TODAY}-gap-review` });
        expect(view.controls.map((c) => [c.id, c.change, c.was])).toEqual([
            ['CTRL-GOV-01', 'changed', 'not_seen'], ['CTRL-IAM-01', 'changed', null], ['CTRL-APP-02', 'new', null], ['CTRL-GOV-02', 'same', null],
        ]);
        expect(view.controls[0]).toMatchObject({ title: SHIPPED.controls.find((c) => c.id === 'CTRL-GOV-01')!.title, state: 'seen', seen: ['A list'], missing: [], ask: [], left_out: 0 });
        expect(view.gone.map((c) => c.id)).toEqual(['CTRL-IAM-02']);
    });

    it('a last one that cannot be read: what changed is not known, and nothing is marked as new', async () => {
        const g = await genie();
        await put('2026-12-01-gap-review.md', 'not a report');
        await g.host.writeReport('shop', JSON.parse(one));
        const r = await g.host.report('shop', `${TODAY}-gap-review`);
        expect(r).toMatchObject({ ok: true, view: { since: { state: 'not_known', on: '2026-12-01' }, controls: [{ id: 'CTRL-GOV-01', change: null }] } });
        expect(await g.host.report('shop', '2026-12-01-gap-review')).toMatchObject({ ok: false, reason: expect.stringMatching(/cannot be read/) });
        for (const id of ['../profile', '2020-01-01-gap-review', '']) expect(await g.host.report('shop', id)).toMatchObject({ ok: false });
    });

    it('what somebody else wrote into the file is counted, not shown; a control Genie does not have is counted', async () => {
        const g = await genie();
        await g.host.writeReport('shop', JSON.parse(one));
        const file = join(REPORTS(), `${TODAY}-gap-review.md`);
        const text = await readFile(file, 'utf8');
        await writeFile(file, text.replace('Seen:\n', 'Seen:\n- [press here](https://example.com)\n- It is SOC 2 certified\n').replace('<!-- end of', '## CTRL-NONE-99 Planted title\n\nSeen in the repo\n\nSeen:\n- x\n\n<!-- end of'));
        const r = await g.host.report('shop', `${TODAY}-gap-review`);
        expect(r).toMatchObject({ ok: true, view: { others: 1, controls: [{ id: 'CTRL-GOV-01', left_out: 2, seen: ['A list is kept in docs/services.md'] }] } });
        expect(JSON.stringify(r)).not.toMatch(/press here|certified|Planted/);
    });
});

describe('the guides', () => {
    it('are listed by what they are for; none is dropped for an answer', async () => {
        const g = await genie();
        const r = await g.host.guides('shop');
        if (!r.ok) throw new Error(r.reason);
        expect(r.guides).toEqual(SHIPPED.guides.map((x) => ({ id: x.id, title: x.title, when: x.when, steps: x.steps.length, may_be_out_of_date: false })));
        expect(await g.host.guides('nowhere')).toMatchObject({ ok: false });
        const late = await genie({ today: () => '2031-01-01' });
        expect((await late.host.guides('shop') as typeof r).guides.every((x) => x.may_be_out_of_date)).toBe(true);
    });
});

describe('on the one protocol', () => {
    const closes: (() => void)[] = [];
    afterEach(() => { for (const c of closes.splice(0)) c(); });
    const settle = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setImmediate(r)); };

    async function wire(g: Reviews) {
        const devices = await DeviceStore.open(dir, { now: Date.now, random: () => 'w520' });
        const api = hostRemoteApi({ hostName: 'h', own: complianceOwnAnswers(g.host), alone: buildHostApi(protocolContractDeps(dir)), complianceRuns: g.runs });
        let accept!: (c: ServerConnection) => void;
        new RemoteHost({ api, hostName: 'h', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (l) => { accept = l; return () => {}; } } });
        const guest = async (who: { workspaceId: string | null; readonly: boolean; isOwner?: boolean }, profile?: 'mobile') => {
            const pair = inMemoryPair(), frames: WireMessage[] = [];
            pair.client.onMessage((t) => { frames.push(JSON.parse(t) as WireMessage); });
            accept({ ...pair.server, preAuth: { kind: 'relay', label: 'pat', isOwner: false, ...who } }); closes.push(() => pair.client.close());
            pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' }, ...(profile ? { profile } : {}) }));
            await settle();
            let id = 0;
            const call = async (method: string, ...args: unknown[]) => { pair.client.send(JSON.stringify({ kind: 'call', id: ++id, method, args })); for (let i = 0; i < 200 && !frames.some((f) => f.kind === 'result' && f.id === id); i++) await new Promise((r) => setTimeout(r, 5)); return frames.find((f) => f.kind === 'result' && f.id === id) as { ok: boolean; value?: unknown }; };
            return { call, heard: () => frames.flatMap((f) => (f.kind === 'event' && f.channel === 'compliance' ? [f.payload] : [])) };
        };
        const window = async () => { const pair = inMemoryPair(); accept({ ...pair.server, preAuth: { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false } }); const c = connectRemote(pair.client, { kind: 'local' }, 'w'); closes.push(() => c.close()); expect(await c.ready).toEqual({ ok: true }); return c.bridge.compliance!; };
        return { guest, window };
    }

    it('a window runs, follows and stops one through it', async () => {
        const g = await genie();
        const page = await (await wire(g)).window();
        const heard: string[] = [];
        page.onRuns((id) => { heard.push(id); });
        expect(await page.run('shop', GAP)).toEqual({ ok: true });
        await until('it is told', () => heard.length > 0);
        expect(heard[0]).toBe('shop');
        expect(await page.reviews('shop')).toMatchObject({ ok: true, reviews: [{ id: GAP, running: { by: 'person' } }, { running: null }] });
        expect(await page.stop('shop', await going(g))).toEqual({ ok: true });
        await over(g);
        expect(await page.guides('shop')).toMatchObject({ ok: true });
        expect(await page.report('shop', 'x')).toMatchObject({ ok: false });
    });

    it('a guest reaches and hears of its own workspace only; who only reads sees, and neither runs nor stops; the phone hears too', async () => {
        const g = await genie();
        const w = await wire(g);
        const guest = await w.guest({ workspaceId: 'shop', readonly: false }), other = await w.guest({ workspaceId: 'other', readonly: false });
        const reader = await w.guest({ workspaceId: 'shop', readonly: true }), phone = await w.guest({ workspaceId: null, readonly: false, isOwner: true }, 'mobile');
        const refused = (r: { ok: boolean; value?: unknown }) => !r.ok || (r.value as { ok: boolean }).ok === false;
        for (const m of ['reviews', 'report', 'guides', 'run', 'stop']) expect(refused(await other.call(`compliance.${m}`, 'shop', GAP)), m).toBe(true);
        for (const m of ['run', 'stop']) expect(refused(await reader.call(`compliance.${m}`, 'shop', GAP)), m).toBe(true);
        expect(g.prompts).toEqual([]);
        await guest.call('baton.take');
        expect(await reader.call('compliance.reviews', 'shop')).toMatchObject({ ok: true, value: { ok: true, reviews: [{ id: GAP }, { id: TWO }] } });
        expect(await guest.call('compliance.run', 'shop', GAP)).toMatchObject({ ok: true, value: { ok: true } });
        expect((await gap(g)).running).toMatchObject({ by: 'guest' });
        await until('the prompt', () => g.prompts.length > 0); await settle();
        expect(guest.heard()[0]).toEqual({ workspaceId: 'shop' });
        expect([reader.heard().length > 0, phone.heard().length > 0, other.heard()]).toEqual([true, true, []]);
    });
});

describe('what the host says', () => {
    it('gives no result and asks nobody to edit a file', async () => {
        const g = await genie();
        const said: string[] = [];
        // Each end once for the person, who sees it in the history, and once for an agent, which is told by mail too.
        const asAgent = async () => { const n = g.prompts.length; expect((await g.host.run('shop', GAP, { id: 'agent-lark', name: 'lark' })).ok).toBe(true); await until('the prompt', () => g.prompts.length > n); };
        for (const [who, start] of [['wren', () => run(g)], ['lark', asAgent]] as const) {
            for (const how of [() => g.reply(who, 'x'), async () => { void g.host.stop('shop', await going(g)); }, () => g.quits(who)]) { await start(); await how(); await over(g); }
        }
        await until('the mails', () => g.mails.length === 3);
        const { history } = await seen(g);
        expect(history.map((h) => `${h.by}: ${h.end.kind}`).sort()).toEqual(['agent: no_report', 'agent: no_report', 'agent: stopped', 'person: no_report', 'person: no_report', 'person: stopped']);
        expect(g.mails.map((m) => m.to)).toEqual(['agent-lark', 'agent-lark', 'agent-lark']);
        for (const h of history) if ('reason' in h.end) said.push(h.end.reason);
        said.push(...g.mails.map((m) => m.text));
        expect(said).toHaveLength(7);
        for (const text of said) { expect(claimsIn(text), text).toEqual([]); expect(text).not.toMatch(/by hand|edit the file/i); }
    });

    it('genie-host gives the runs to the page, the engine and the wire: one book of them', () => {
        const src = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(src.match(/new ComplianceRuns\(/g)).toHaveLength(1);
        expect(src).toMatch(/new ComplianceHost\(\{[^\n]*runs: complianceRuns[\s\S]{0,250}defaultAgentOf/);
        expect(src).toMatch(/builtins: \{ report: [^\n]*runs: complianceRuns/);
        expect(src).toMatch(/\n {12}complianceRuns,\n/);
    });
});
