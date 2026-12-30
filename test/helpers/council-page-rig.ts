import type { Reading } from '../../src/core/council-uses.js';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NewCouncil, ProposalView } from '../../src/core/council-page.js';
import { PRESETS } from '../../src/core/council/index.js';
import type { CallContext } from '../../src/core/remote-protocol.js';
import { CouncilPage } from '../../src/main/council-page.js';
import type { CouncilOwner, CouncilStore, NewCharter, NewWorkflow } from '../../src/main/council-store.js';
import { HostCouncils } from '../../src/main/host-councils.js';
import type { AskedFrom, OwnerCheck, OwnerProofs } from '../../src/main/owner-proof.js';
import type { KeychainRead, KeychainResult, SecretName } from '../../src/main/keychain.js';

/** The councils page over the real store and desk (Tynn #867). The clock, the keychain, the agents and the sign-in are the test's. */
export const PERSON = 'person-1';
export const PROPOSAL = { project: 'ui', kind: 'convention', title: 'Use tabs', summary: 'Tabs everywhere', approach: 'Replace spaces with tabs.', subjects: ['style'], pros: ['smaller'], cons: ['churn'], evidence: [], links: [], kind_data: {} };
export const BLOCKER = [{ target: 'app', severity: 'blocker' as const, note: 'breaks the diff' }];
export const MADE: NewCouncil = { name: 'UI kit', domain: 'the UI kit', subjects: ['style', 'icons'], project: 'ui', kind: 'convention', members: ['agent-a', 'agent-b'], preset: 'consent', start: 'all_members' };
export const caller = (over: Partial<CallContext> = {}): CallContext => ({ connectionId: 'conn_1', origin: 'local-window', isOwner: true, readonly: false, workspaceId: null, ...over }) as CallContext;
export const charter = (over: Partial<NewCharter> = {}): NewCharter => ({
    owners: [PERSON], admission: { by: 'owner' }, default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_votes: false,
    owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'not_required' }, amendment: 'owners', ...over,
});

/** This machine's own window. */
export const HERE: AskedFrom = { connectionId: 'conn_1', origin: 'local-window', isOwner: true, workspaceId: null, readonly: false };
export const NEVER = { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'not_required' } as const;
/** What a person would read before they confirm, where the test is not about it. */
export const READS = [{ label: 'It', text: 'something' }];
/** A check everybody passes, for what is set up before the test. */
export const PASSES: OwnerCheck = { cannot: async () => null, ask: async ({ challenge }) => ({ method: 'test', evidence: { signed: challenge } }) };
/** Asks a council's owner for a second check from now on: a change that needs one itself. */
export async function switchOn(councils: { store(): CouncilStore; readonly proofs: OwnerProofs }, council: string, owner_step_up: NewCharter['owner_step_up']): Promise<void> {
    const { schema: _s, protocol: _p, council: _c, version: _v, key_id: _k, signature: _g, ...now } = councils.store().charter(council)!;
    const rules = { ...now, owner_step_up }, act = councils.store().toCheck(council, { action: 'set_charter', rules });
    await councils.store().amendCharter(council, rules, undefined, act ? await councils.proofs.prove(act, HERE, 'x', READS) : undefined);
}

const running: HostCouncils[] = [];
/** agent-a makes a package and agent-b uses it. */
export const SHARED = new Map<string, Reading>([
    ['agent-a', { makes: [{ ecosystem: 'npm', name: '@kit/button', file: 'package.json', needs: [] }], uses: [], unread: [] }],
    ['agent-b', { makes: [], uses: [{ ecosystem: 'npm', name: '@kit/button', file: 'package.json', through: null }], unread: [] }],
]);
const dirs: string[] = [];
/** Not the sync `rm`: an answer's mail goes out after the answer, and is saved after it. Its write can only end while this waits. */
export async function endCouncilRigs(): Promise<void> {
    for (const c of running.splice(0)) c.close();
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
}

export async function councilPageRig(over: { charter?: Partial<NewCharter>; workflow?: Partial<NewWorkflow>; empty?: true; check?: OwnerCheck; /** Whether the keychain keeps this one; words are its reason why not. */ keeps?: (name: SecretName) => boolean | string } = {}) {
    const home = mkdtempSync(join(tmpdir(), 'genie-council-page-'));
    dirs.push(home);
    const kept = new Map<string, string>();
    const world = {
        agents: new Map(['a', 'b', 'c', 'd'].map((n) => [`agent-${n}`, { id: `agent-${n}`, name: `name-${n}`, provider: n === 'b' ? 'codex' : 'claude', workspaceId: `ws-${n}` }])),
        owner: { kind: 'person', id: PERSON } as CouncilOwner, now: Date.parse('2026-12-01T10:00:00Z'), stopped: null as string | null, checked: 0,
        env: async (_workspace: string): Promise<readonly (readonly [string, string])[]> => [],
        /** What the members' files say (Tynn #1442); `read`: how often they were looked at. */
        files: new Map<string, Reading>(), read: 0,
        /** A new vote weight on a card that waits (Tynn #1288); a test that has such cards sets it. */
        weigh: async (_item: string, _member: string, _was: number, _weight: number): Promise<void> => { throw new Error('no card waits in this test'); },
    };
    const open = (ownerCheck?: OwnerCheck): HostCouncils => new HostCouncils({
        home, ...(ownerCheck ? { ownerCheck } : {}), registered: (id) => world.agents.has(id), owner: () => world.owner, now: () => world.now, log: () => {}, env: (workspace) => world.env(workspace), uses: (agents) => uses(agents),
        keychain: {
            get: async (name: SecretName): Promise<KeychainRead> => (kept.has(name) ? { kind: 'value', value: kept.get(name)! } : { kind: 'missing' }),
            set: async (name: SecretName, value: string): Promise<KeychainResult> => { const keeps = over.keeps?.(name) ?? true; if (keeps !== true) return { ok: false, reason: keeps || 'it was written, but it is not there when it is read back' }; kept.set(name, value); return { ok: true }; },
            delete: async (name: SecretName): Promise<KeychainResult> => { kept.delete(name); return { ok: true }; },
        },
    });
    const uses = async (agents: readonly string[]) => { world.read += 1; return new Map([...world.files].filter(([id]) => agents.includes(id))); };
    // A council is made without a second check, and asks for it later. What is there after that may be a machine that has none.
    const { owner_step_up: step, ...rules } = over.charter ?? {};
    let councils = open(step ? PASSES : over.check);
    running.push(councils);
    const pageOf = () => new CouncilPage({
        store: () => councils.existing(), create: () => councils.store(), desk: councils.desk, proofs: councils.proofs, owner: () => world.owner, stopped: () => world.stopped, check: async () => { world.checked += 1; world.stopped = null; },
        saveCopy: () => councils.saveCopy(), setAside: () => councils.setAside(),
        agent: (id) => world.agents.get(id) ?? null, agents: () => [...world.agents.values()], uses, weigh: (...args) => world.weigh(...args), workspaces: () => [{ id: 'ws-a', slug: 'ui' }, { id: 'ws-b', slug: 'api' }, { id: 'ws-c', slug: 'docs' }], env: (workspace) => world.env(workspace),
    });
    const store = () => councils.store();
    const council = over.empty ? null : await store().createCouncil({ name: 'UI kit', domain: 'the UI kit', subjects: ['style', 'icons'], charter: charter(rules) });
    if (council) {
        // Another way to decide brings its own rules: consent's threshold and severities are refused beside it.
        const preset = over.workflow?.decision_method ? {} : PRESETS.find((p) => p.id === 'consent')!.workflow;
        await store().setWorkflow(council.id, { ...preset, project: 'ui', kind: 'convention', initiation: 'all_members', escalate_to: { persons: [PERSON] }, ...over.workflow } as NewWorkflow);
        for (const [agent, more] of [['agent-a', { subjects: { ui: ['style'] } }], ['agent-b', { subjects: { ui: ['style', 'icons'] } }], ['agent-c', { watches: { ui: ['style'] } }]] as const) await councils.desk.admit(council.id, { agent, ...more });
        if (step) {
            await switchOn(councils, council.id, step);
            councils.close();
            running.push((councils = open(over.check)));
        }
    }
    const page = pageOf();
    const as = (n: string) => ({ agent: `agent-${n}`, workspaceId: `ws-${n}` });
    const propose = async (more: object = {}) => (await councils.forAgents.propose(as('a'), council!.id, { ...PROPOSAL, ...more })).ref;
    const vote = async (n: string, ref: string, more: object = {}) => {
        const { number: round, digest } = store().round(council!.id, ref)!;
        await councils.forAgents.vote(as(n), ref, { round, digest, verdict: 'approve', ...more } as never);
    };
    /** Stopped by agent-b, and open to a new approach unless the rules give one round. */
    const blocked = async (more: object = {}) => {
        const ref = await propose(more);
        await vote('a', ref); await vote('b', ref, { verdict: 'object', impacts: BLOCKER, reason: 'The diff tool cannot read tabs.' }); await vote('c', ref);
        return ref;
    };
    const see = async (ref: string, who = caller()): Promise<ProposalView> => (await page.proposal(who, 'ui-kit', ref))!;
    /** What the page sends for a decision on what it shows. */
    const decision = async (kind: 'start' | 'approve' | 'reject' | 'revoke', ref: string, more: object = {}) => {
        const v = await see(ref);
        return { kind, council: council!.id, ref, shown: { round: v.round?.round ?? null, digest: v.round?.digest ?? null }, acknowledged: kind === 'approve' ? v.votes.filter((x) => x.blocking).map((x) => x.ballot_id!) : [], reason: 'I have read it.', ...more };
    };
    return { home, kept, world, uses, councils, page, store, council: council!, propose, vote, blocked, see, decision, act: (action: unknown, who = caller()) => page.act(who, action) };
}
