import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalize } from '../src/core/jcs.js';
import { APPROVAL_TIMEOUT_MS, ApprovalQueue } from '../src/main/approval-queue.js';
import type { Caller } from '../src/main/mcp-tools.js';
import { ProofOfDone, podKeyId, type PodPorts } from '../src/main/proof-of-done.js';
import { podApproval } from '../src/main/proof-of-done-host.js';

/**
 * NO PER-TASK SIGN, NO TIMER, NO EXPIRY NOTICE (Tynn issue #772; the owner, 2026-11-30: "why does this crap keep happening?
 * why is it expiring?"). An agent finished tasks #1538–#1547 through Tynn's workflow; Genie put ten "sign a Proof-of-Done"
 * lines on the Deck, nobody answered in 30 minutes, and Genie then showed "10 requests to sign a Proof-of-Done expired".
 *
 * Under the PM model a task finished inside a Slice is backed by the Slice's gate run, its merge and an independent review,
 * which Tynn enforces at accept. So:
 *   1. a task an AGENT finished is never put to the person to sign (and Genie never signs a HITL claim alone either);
 *   2. what the person still signs (tasks they finished themselves) is asked ONCE PER SLICE, never expires, and waits until
 *      answered or withdrawn;
 *   3. an expired or withdrawn Proof-of-Done request never leaves a notice.
 */

const genie: Caller = { agentId: 'genie-proof-of-done' as Caller['agentId'], agentName: 'Genie', workspaceId: '', workspacePath: '' };
const flush = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
const MIN = 60_000;

type Task = { number: number; title: string; slice: { id: string; number: number; title: string } };
const SLICE_A = { id: 's-a', number: 1095, title: 'Councils on the Dashboard' };
const SLICE_B = { id: 's-b', number: 1096, title: 'Compliance export' };
const TASKS: Record<string, Task> = Object.fromEntries([
    ...Array.from({ length: 10 }, (_, i) => [`t${1538 + i}`, { number: 1538 + i, title: `C-3 step ${i + 1}`, slice: SLICE_A }] as const),
    ['t1', { number: 1, title: 'Person did this', slice: SLICE_A }],
    ['t2', { number: 2, title: 'Person did that', slice: SLICE_A }],
    ['t3', { number: 3, title: 'Person did one more', slice: SLICE_A }],
    ['t4', { number: 4, title: 'Other slice', slice: SLICE_B }],
]);

const claimFor = (task: string, agent: string | null) => ({
    v: 'pod/1',
    request: { system: 'tynn', project: 'p1', task, slice: TASKS[task]!.slice.id },
    work: { repo: 'acme/widgets', commits: ['a'.repeat(40)] },
    claimant: { user: 'u1', host: null, agent, approval: 'hitl' },
    score: { value: '0.100', checkpoint: 'C2' },
    nonce: `n-${task}`,
});
const hash = (claim: unknown) => createHash('sha256').update(canonicalize(claim), 'utf8').digest().toString('base64url');

function host() {
    let clock = 1_000;
    const queue = new ApprovalQueue({ now: () => clock });
    const secrets = new Map<string, string>();
    let pending: unknown[] = [];
    const signed: string[] = [];
    const logs: string[] = [];
    let keyId = '';
    const ports: PodPorts = {
        keychain: { get: async (n) => (secrets.has(n) ? { kind: 'value', value: secrets.get(n)! } : { kind: 'missing' }), set: async (n, v) => { secrets.set(n, v); return { ok: true }; } },
        tynn: {
            signedIn: () => true,
            userId: () => 'u1',
            request: async (path, init) => {
                if (path === '/api/v1/pod/host-keys') {
                    keyId = podKeyId(Buffer.from((init.body as { public_key: string }).public_key, 'base64url'));
                    return { ok: true, status: 201, json: async () => ({}) };
                }
                if (path === '/api/v1/pod/pending') return { ok: true, status: 200, json: async () => ({ data: pending }) };
                const task = /^\/api\/v1\/projects\/p1\/tasks\/([^/]+)$/.exec(path);
                if (task && init.method === 'GET') {
                    const t = TASKS[task[1]!]!;
                    return { ok: true, status: 200, json: async () => ({ kind: 'task', id: task[1], number: t.number, title: t.title, project: { id: 'p1', name: 'Tynn.ai' }, slice: t.slice }) };
                }
                signed.push(path);
                return { ok: true, status: 200, json: async () => ({ data: { token: 't' } }) };
            },
        },
        approve: podApproval(queue, genie),
        workspaces: () => [],
        git: async () => ({ ok: false, stdout: '' }),
        retry: { load: async () => [], save: async () => {} },
        label: () => 'Desk',
        log: (line) => { logs.push(line); },
        now: () => clock,
    };
    const pod = new ProofOfDone(ports);
    const claim = (id: string, task: string, agent: string | null) => { const c = claimFor(task, agent); return { id, approval: 'hitl', host_key_id: keyId, claim: c, claim_hash: hash(c) }; };
    const poll = async () => { await pod.tick(); await flush(); };
    return { queue, pod, signed, logs, claim, poll, setPending: (p: unknown[]) => { pending = p; }, advance: (ms: number) => { clock += ms; } };
}

describe('Tynn #772: an agent finishing tasks asks the person nothing', () => {
    it('finishing 10 tasks raises NO owner request, and after 30 minutes and more there is NO expiry notice', async () => {
        const h = host();
        await h.poll();
        h.setPending(Array.from({ length: 10 }, (_, i) => h.claim(`pod-${1538 + i}`, `t${1538 + i}`, 'agent-c3')));
        await h.poll();
        expect(h.queue.deckItems()).toEqual([]);
        h.advance(APPROVAL_TIMEOUT_MS + MIN);
        expect(h.queue.sweep()).toBe(0);
        await h.poll();
        h.advance(4 * APPROVAL_TIMEOUT_MS);
        h.queue.sweep();
        expect(h.queue.deckItems()).toEqual([]);
        // Nor does Genie sign a person-approval claim alone: an agent's task is left to its Slice's gate, merge and review.
        expect(h.signed).toEqual([]);
    });

    it('says why in the log, once per claim, however many polls list it', async () => {
        const h = host();
        await h.poll();
        h.setPending([h.claim('pod-1538', 't1538', 'agent-c3')]);
        await h.poll();
        await h.poll();
        await h.poll();
        const lines = h.logs.filter((l) => l.includes('pod-1538'));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/agent finished/i);
        expect(lines[0]).toMatch(/Slice/);
    });
});

describe('Tynn #772: what the person still signs is asked once per Slice and never expires', () => {
    it('three tasks the person finished in one Slice and one in another are TWO lines, one per Slice, naming the Slice', async () => {
        const h = host();
        await h.poll();
        h.setPending([h.claim('pod-1', 't1', null), h.claim('pod-2', 't2', null), h.claim('pod-3', 't3', null), h.claim('pod-4', 't4', null)]);
        await h.poll();
        const items = h.queue.deckItems();
        expect(items).toHaveLength(1);
        const lines = items[0]!.title.split('\n').filter((l) => l.startsWith('• '));
        expect(lines).toHaveLength(2);
        expect(lines.some((l) => l.includes('Slice #1095 Councils on the Dashboard'))).toBe(true);
        expect(lines.some((l) => l.includes('Slice #1096 Compliance export'))).toBe(true);
        expect(items[0]!.title).not.toMatch(/Person did this/);
    });

    it('never expires: hours later it is still the same blocking ask, and no expiry notice appears', async () => {
        const h = host();
        await h.poll();
        h.setPending([h.claim('pod-1', 't1', null)]);
        await h.poll();
        const before = h.queue.deckItems();
        expect(before).toHaveLength(1);
        h.advance(10 * APPROVAL_TIMEOUT_MS);
        expect(h.queue.sweep()).toBe(0);
        await h.poll();
        const after = h.queue.deckItems();
        expect(after).toHaveLength(1);
        expect(after[0]!.id).toBe(before[0]!.id);
        expect(after[0]!.blocking).toBe(true);
        expect(after.some((i) => i.id.startsWith('apprx_'))).toBe(false);
    });

    it('Sign all signs every waiting claim of the Slice, and a later task of a signed Slice is signed WITHOUT asking again', async () => {
        const h = host();
        await h.poll();
        h.setPending([h.claim('pod-1', 't1', null), h.claim('pod-2', 't2', null)]);
        await h.poll();
        h.queue.resolve(h.queue.deckItems()[0]!.id, 'allow');
        await h.pod.idle();
        expect([...h.signed].sort()).toEqual(['/api/v1/pod/pod-1/signature', '/api/v1/pod/pod-2/signature']);
        h.setPending([h.claim('pod-3', 't3', null)]);
        await h.poll();
        await h.pod.idle();
        expect(h.queue.deckItems()).toEqual([]);
        expect(h.signed).toContain('/api/v1/pod/pod-3/signature');
    });

    it('a Slice the person declined is not asked again this run, and nothing of it is signed', async () => {
        const h = host();
        await h.poll();
        h.setPending([h.claim('pod-1', 't1', null)]);
        await h.poll();
        h.queue.resolve(h.queue.deckItems()[0]!.id, 'deny');
        await h.pod.idle();
        h.setPending([h.claim('pod-1', 't1', null), h.claim('pod-2', 't2', null)]);
        await h.poll();
        await h.pod.idle();
        expect(h.queue.deckItems()).toEqual([]);
        expect(h.signed).toEqual([]);
    });

    it('withdrawn (Tynn stops listing every claim of the Slice): the ask leaves, and NO notice is left behind', async () => {
        const h = host();
        await h.poll();
        h.setPending([h.claim('pod-1', 't1', null), h.claim('pod-2', 't2', null)]);
        await h.poll();
        expect(h.queue.deckItems()).toHaveLength(1);
        // One claim of the Slice still listed: the ask stays.
        h.setPending([h.claim('pod-2', 't2', null)]);
        await h.poll();
        expect(h.queue.deckItems()).toHaveLength(1);
        h.setPending([]);
        await h.poll();
        await h.pod.idle();
        expect(h.queue.deckItems()).toEqual([]);
        h.advance(10 * APPROVAL_TIMEOUT_MS);
        h.queue.sweep();
        expect(h.queue.deckItems()).toEqual([]);
        expect(h.signed).toEqual([]);
    });
});

describe('Tynn #772: the approval queue never expires a Proof-of-Done ask', () => {
    it('a pod.sign ask hours old is still waiting; no expired notice, no "expired" verdict', async () => {
        let clock = 1_000;
        const q = new ApprovalQueue({ now: () => clock });
        let verdict: string | null = null;
        void q.gate(genie, 'pod.sign', 'Tynn.ai · Slice #1 One').then((v) => { verdict = v; });
        clock += 24 * 60 * MIN;
        expect(q.sweep()).toBe(0);
        await flush();
        expect(verdict).toBeNull();
        expect(q.deckItems().map((i) => i.id)).toEqual([expect.stringMatching(/^appr_group_/)]);
    });

    it('CONTROL: any other action still expires after 30 minutes, with its notice', async () => {
        let clock = 1_000;
        const q = new ApprovalQueue({ now: () => clock });
        const asked = q.gate(genie, 'agents.create', 'an agent "Docs"');
        clock += APPROVAL_TIMEOUT_MS + 1;
        expect(q.sweep()).toBe(1);
        expect(await asked).toBe('expired');
        expect(q.deckItems().map((i) => i.id)).toEqual([expect.stringMatching(/^apprx_/)]);
    });
});
