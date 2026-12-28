import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { modelUsedWords, type CloudPlace } from '../src/core/cloud-accounts.js';
import { mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { MODEL_META } from '../src/core/stream-event.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { cloudSignedIn, signInToCloud, type CloudRun } from '../src/main/cloud-sign-in.js';

/**
 * Tynn #752: whether an account on somebody's cloud is signed in is asked of the provider's own program, by how it ends; what it prints is
 * read by nobody (one of them prints a token). Every name here is made up.
 */
const AWS: CloudPlace = { kind: 'bedrock', profile: 'example-work', region: 'us-west-2' };
const GOOGLE: CloudPlace = { kind: 'vertex', project: 'example-project', region: 'global' };
const AZURE: CloudPlace = { kind: 'foundry', resource: 'example-resource' };
const PLACES = [['Bedrock', AWS, 'aws'], ['Vertex', GOOGLE, 'gcloud'], ['Foundry', AZURE, 'az']] as const;

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A provider's program that ends as told, and what it was asked. */
function program(end: { exitCode: number; stderr?: string } | 'missing' | 'silent') {
    const calls: Array<{ binary: string; args: readonly string[]; env: Readonly<Record<string, string>> }> = [];
    const run: CloudRun = async (binary, args, options) => {
        calls.push({ binary, args, env: options.env });
        if (end === 'missing') throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
        if (end === 'silent') throw Object.assign(new Error('did not answer'), { code: 'ETIMEDOUT' });
        return { exitCode: end.exitCode, stderr: end.stderr ?? '' };
    };
    return { run, calls };
}
const label = 'Work account';

describe('is it signed in (Tynn #752)', () => {
    it.each(PLACES)('%s: its own program is asked, about this place, and is not let print a credential', async (_name, place, binary) => {
        const { run, calls } = program({ exitCode: 0 });
        expect(await cloudSignedIn(place, label, run, {})).toEqual({ state: 'ready' });
        expect(calls).toHaveLength(1);
        expect(calls[0]!.binary).toBe(binary);
        const line = calls[0]!.args.join(' ');
        if (place.kind === 'bedrock') expect(line).toContain('--profile example-work --region us-west-2');
        else expect(line).toMatch(place.kind === 'vertex' ? /--format=none/ : /--output none/);
    });

    it('it is asked as the agents will be: a key in Genie’s own environment does not answer for the account', async () => {
        const { run, calls } = program({ exitCode: 0 });
        await cloudSignedIn(AWS, label, run, { AWS_ACCESS_KEY_ID: 'made-up', aws_session_token: 'made-up', PATH: '/bin' });
        expect(calls[0]!.env).toMatchObject({ AWS_ACCESS_KEY_ID: '', aws_session_token: '', AWS_PROFILE: 'example-work' });
        expect(calls[0]!.env).not.toHaveProperty('PATH');
    });

    it.each(PLACES)('%s: signed out, program missing and no answer are three things, each with what to do and none a file to edit', async (_name, place) => {
        const out = await cloudSignedIn(place, label, program({ exitCode: 1, stderr: 'made-up words' }).run, {});
        const missing = await cloudSignedIn(place, label, program('missing').run, {});
        const silent = await cloudSignedIn(place, label, program('silent').run, {});
        expect([out.state, missing.state, silent.state]).toEqual(['signed-out', 'missing', 'unknown']);
        const said = [out, missing, silent].map((r) => (r.state === 'ready' ? '' : r.reason));
        expect(said[0]).toContain(label);
        expect(said[0]).toContain('Sign in');
        expect(said[1]).toContain('Install');
        expect(said[2]).toContain('Try again');
        expect(new Set(said).size).toBe(3);
        for (const words of said) expect(words).not.toMatch(/made-up|edit|[.]json|credentials file/i);
    });

    it('a profile this machine does not have is said to be that: no sign-in would help', async () => {
        const r = await cloudSignedIn(AWS, label, program({ exitCode: 255, stderr: 'The config profile (example-work) could not be found' }).run, {});
        expect(r).toMatchObject({ state: 'signed-out' });
        expect((r as { reason: string }).reason).toContain('no AWS profile named example-work');
    });

    it('no network is not “signed out”', async () => {
        const r = await cloudSignedIn(AWS, label, program({ exitCode: 255, stderr: 'Could not connect to the endpoint URL: "https://example.invalid/"' }).run, {});
        expect(r.state).toBe('unknown');
    });
});

describe('Sign in (Tynn #752)', () => {
    it.each([['Bedrock', AWS, 'sso login --profile example-work'], ['Vertex', GOOGLE, 'auth application-default login'], ['Foundry', AZURE, 'login --output none']] as const)('%s: the provider’s own sign-in runs, then it is asked whether it worked', async (_name, place, line) => {
        const { run, calls } = program({ exitCode: 0 });
        expect(await signInToCloud(place, label, run, {})).toEqual({ signedIn: true });
        expect(calls).toHaveLength(2);
        expect(calls[0]!.args.join(' ')).toContain(line);
    });

    it('one that fails is not signed in, in Genie’s words', async () => {
        await expect(signInToCloud(AWS, label, program({ exitCode: 1, stderr: 'made-up words' }).run, {})).rejects.toThrow(/Work account/);
        await expect(signInToCloud(AWS, label, program('missing').run, {})).rejects.toThrow(/Install/);
    });

    const id = `account_${'a'.repeat(32)}`;
    const account = { id, provider: 'claude', label, configDir: '/made/up', method: 'cloud', cloud: AWS, identity: { name: null, email: null, plan: null } } as unknown as AccountRecord;
    function signIns(over: Partial<ClaudeSignInPorts> = {}) {
        const said: string[] = [], active: string[] = [];
        let now = 'another';
        const ports = {
            get: () => account, activeId: () => now, setActive: async (to: string) => { now = to; active.push(to); }, activated: () => {}, tell: (words: string) => { said.push(words); }, changed: () => {},
            platform: 'linux', payment: async () => ({ payment: 'perUse', billedTo: null }), agents: () => 1, prepare: () => {}, ended: () => {}, signedInActive: () => {}, signedIn: () => {}, recordIdentity: async () => {},
            login: vi.fn(async () => ({ signedIn: true })), cloudLogin: vi.fn(async () => ({ signedIn: true })), signedInNow: async () => null, cloudState: async () => ({ state: 'signed-out', reason: 'made-up' }), cloudRefusal: () => null, ...over,
        } as unknown as ClaudeSignInPorts;
        return { it: new ClaudeSignIns(ports), ports, said, active };
    }

    it('its provider signs it in, never Claude, and it is not switched to by that', async () => {
        const s = signIns();
        expect(await s.it.signIn(id)).toEqual({ ok: true });
        await vi.waitFor(() => expect(s.said.join()).toContain('is signed in'));
        expect(s.ports.cloudLogin).toHaveBeenCalledTimes(1);
        expect(s.ports.login).not.toHaveBeenCalled();
        expect(s.active).toEqual([]);
    });

    it('a switch asks who is billed; with the person’s yes it signs in and then switches', async () => {
        const s = signIns();
        expect(await s.it.switchTo(id)).toMatchObject({ ok: false, confirm: { label, known: true } });
        expect(s.ports.cloudLogin).not.toHaveBeenCalled();
        expect(await s.it.switchTo(id, undefined, { perUse: true })).toEqual({ ok: true });
        await vi.waitFor(() => expect(s.active).toEqual([id]));
    });

    it('a switch that cannot be asked about says why in its own words, and nothing changes', async () => {
        const s = signIns({ cloudState: async () => ({ state: 'missing', reason: 'made-up: the program is not here' }) });
        expect(await s.it.switchTo(id, undefined, { perUse: true })).toEqual({ ok: false, reason: 'made-up: the program is not here' });
        expect(s.ports.cloudLogin).not.toHaveBeenCalled();
        expect(s.active).toEqual([]);
    });

    it('Genie never switches to it by itself', async () => {
        const s = signIns({ cloudState: async () => ({ state: 'ready' }) });
        expect(await s.it.switchTo(id, undefined, { signIn: false, perUse: true })).toMatchObject({ ok: false });
        expect(s.active).toEqual([]);
    });

    it('settings of a workspace that would change who pays stop the switch, before it is asked for and after a sign-in', async () => {
        const s = signIns({ cloudState: async () => ({ state: 'ready' }), cloudRefusal: () => 'Shop: made-up reason' });
        expect(await s.it.switchTo(id, undefined, { perUse: true })).toEqual({ ok: false, reason: 'Shop: made-up reason' });
        let refusal: string | null = null;
        const later = signIns({ cloudRefusal: () => refusal, cloudLogin: async () => { refusal = 'Shop: made-up reason'; return { signedIn: true }; } });
        await later.it.switchTo(id, undefined, { perUse: true });
        await vi.waitFor(() => expect(later.said.join()).toContain('Shop: made-up reason'));
        expect([s.active, later.active]).toEqual([[], []]);
    });
});

describe('the model that is really used is said (Tynn #752)', () => {
    const named: CloudPlace = { ...AWS, models: { opus: 'us.anthropic.example-opus-9' } };

    it('nothing when it is the one the account names', () => {
        expect(modelUsedWords('opus', 'us.anthropic.example-opus-9', named, label)).toBeNull();
        expect(modelUsedWords('claude-opus-5-6', 'us.anthropic.example-opus-9[1m]', named, label)).toBeNull();
    });

    it('another one than the account names, or than the agent asked for, is a warning; one the account does not name is told', () => {
        expect(modelUsedWords('opus', 'us.anthropic.example-opus-8', named, label)).toEqual({ level: 'warning', message: 'This agent asked for us.anthropic.example-opus-9 on Work account, and Claude Code uses us.anthropic.example-opus-8 instead.' });
        expect(modelUsedWords('opus', 'us.anthropic.example-sonnet-9', AWS, label)).toEqual({ level: 'warning', message: 'This agent asked for opus on Work account, and Claude Code uses us.anthropic.example-sonnet-9 instead.' });
        expect(modelUsedWords('sonnet', 'us.anthropic.example-sonnet-8', AWS, label)).toEqual({ level: 'info', message: 'On Work account this agent uses us.anthropic.example-sonnet-8. The account names no model for sonnet, so Claude Code chose it.' });
        expect(modelUsedWords(undefined, 'us.anthropic.example-sonnet-8', AWS, label)).toEqual({ level: 'info', message: 'On Work account this agent uses us.anthropic.example-sonnet-8. No model was chosen for it, so Claude Code chose it.' });
    });

    it('it stands in the agent’s chat, once, and again only when it changes', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-752-model-')); dirs.push(dir);
        let events: DriverEvents = {};
        const factory: SessionDriverFactory = (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
        const noTree: ProcessTree = { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) };
        const store = openDurableStore(dir), agentId = mintAgentId();
        const session = new AgentSession({ agentId, cwd: dir, store, driverFactory: factory, processTree: noTree, turnsBefore: 0, modelUsed: (model) => modelUsedWords('opus', model, AWS, label) });
        session.start();
        const uses = (model: string) => events.onUpdate?.({ sessionUpdate: 'notice', notice: { level: 'info', message: 'made-up start' }, _meta: { [MODEL_META]: model } } as never);
        const rows = async () => { await session.settled(); return (await openAgentThread(store, agentId).messages()).map((r) => r.message as { kind: string; chat?: true; message?: string }).filter((m) => m.kind === 'notice' && m.chat === true); };
        uses('us.anthropic.example-sonnet-9'); uses('us.anthropic.example-sonnet-9');
        await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
        uses('us.anthropic.example-haiku-9');
        await vi.waitFor(async () => expect(await rows()).toHaveLength(2));
        expect((await rows())[0]!.message).toContain('example-sonnet-9 instead');
    });
});
