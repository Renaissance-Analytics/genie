import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { ProtocolOffer } from '../../src/core/protocol-version.js';
import { Baton, PairingPins } from '../../src/core/remote.js';
import type { ClientTransport } from '../../src/core/remote-protocol.js';
import type { TimedEvent } from '../../src/core/stream-view.js';
import { TYNN_ROLE_PRIMARY } from '../../src/core/tynn-role.js';
import { DeviceStore } from '../../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../../src/main/remote-host.js';
import { verifyMemberGrant, type TynnJwk } from '../../src/main/relay-grant.js';
import { relayHostLink } from '../../src/main/relay-host.js';
import { openRelayMember, PopKeypair } from '../../src/main/relay-member.js';
import { buildTicketHostHello, type PopJwk } from '../../src/main/relay-wire.js';
import { mintConnectGrant } from '../../src/main/tynn-network.js';
import { connectRemote, type RemoteClient, type RemoteOptions } from '../../src/renderer/remote-bridge.js';
import { fakeRelay } from '../relay-fake.js';
import { allowEveryPairing } from './allow-every-pairing.js';

/**
 * TWO GENIES AND THE RELAY BETWEEN THEM (Tynn #1260): the real RemoteHost behind the real relay-host.ts, the real
 * relay-member.ts in front of the real bridge, frames sealed and capped as in the product. Only the agents and the relay's
 * sockets are stand-ins. Runs on faked timers: `settle` lets everything in flight land without the clock moving.
 */
const WS_ID = 'ws_host_1';
const RELAY = 'wss://relay.example.com';
const tynnKey = generateKeyPairSync('ed25519');
const tynnJwk = { ...(tynnKey.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 'tynn-1', alg: 'EdDSA' } as TynnJwk;
const hostKey = generateKeyPairSync('ed25519');
const spki = hostKey.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
const fingerprint = createHash('sha256').update(spki).digest('hex');
const thumbprint = (jwk: { crv: string; kty: string; x: string }) => createHash('sha256').update(`{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}"}`, 'utf8').digest('base64url');

function signGrant(claims: Record<string, unknown>): string {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const text = `${b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid: 'tynn-1' })}.${b64({ aud: WS_ID, exp: Math.floor(Date.now() / 1000) + 900, name: 'Sam', ...claims })}`;
    return `${text}.${sign(null, Buffer.from(text), tynnKey.privateKey).toString('base64url')}`;
}
const verifyHost = (hello: Record<string, unknown>): string | null => {
    const signed = `genie-relay-host-hello\n${String(hello.workstationId)}.${String(hello.fingerprint)}.${String(hello.nonce)}.${String(hello.ts)}`;
    return verify(null, Buffer.from(signed), hostKey.publicKey, Buffer.from(String(hello.sig), 'base64url')) ? WS_ID : null;
};

/** A share link to one workspace, and the owner from another of their machines. */
export const GUEST_OF_TYNN = { sub: 'guest_1', aud_role: TYNN_ROLE_PRIMARY, src: 'share', share_origin: 'link', cap: 'control', scope: ['workspace:tynn'] };
export const OWNER = { sub: 'user_1', aud_role: TYNN_ROLE_PRIMARY, src: 'owner', cap: 'control', scope: ['host:all'] };

export interface FakeAgent { readonly id: string; readonly name: string; readonly workspaceId: string; rows: TimedEvent[]; pending?: boolean; working?: boolean; comms?: readonly unknown[] }

export async function settle(turns = 60): Promise<void> {
    for (let i = 0; i < turns; i += 1) await vi.advanceTimersByTimeAsync(0);
}
/** Time goes on, and what it starts lands. */
export async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    await settle();
}

export interface Genies {
    readonly agents: Map<string, FakeAgent>;
    /** Every frame the host handed the relay's session, before it was fitted: its size in bytes, and what it was. */
    readonly reads: string[];
    /** Every message that reached the other machine. */
    readonly received: string[];
    snapshot: () => unknown;
    emit(channel: string, payload: unknown): void;
    /** The agent's rows moved: pushed as host-api.ts pushes it, if anyone wants it. */
    changed(id: string): void;
    detail(id: string): unknown;
    connect(grant: Record<string, unknown>, options?: RemoteOptions): Promise<RemoteClient>;
    end(): void;
}

/** `protocol`: what the host says it can do; a host of beta.69 is one that does not say what this release added. */
export async function genies(input: { agents: readonly FakeAgent[]; protocol?: ProtocolOffer; /** What the host answers `features.act`. */ act?: (action: unknown) => unknown }): Promise<Genies> {
    const dir = mkdtempSync(join(tmpdir(), 'genie-relay-genies-'));
    const relay = fakeRelay(verifyHost);
    const link = relayHostLink({
        socket: relay.socket, relayUrl: RELAY, workstationId: WS_ID,
        hello: async () => buildTicketHostHello({ ticket: 'ticket-1', workstationId: WS_ID, fingerprint, sign: (d) => sign(null, d, hostKey.privateKey) }),
        fingerprint, sign: (d) => sign(null, d, hostKey.privateKey), signedInHere: () => 'user_1',
        validateGrant: async (token) => verifyMemberGrant(token, { keys: [tynnJwk], workstationId: WS_ID }),
        revalidateMs: 30_000, reconnect: { minMs: 0, maxMs: 0 }, popTimeoutMs: 1_000, log: () => {},
    });
    const agents = new Map(input.agents.map((a) => [a.id, a]));
    const listeners = new Set<(channel: string, payload: unknown) => void>();
    let wants: (id: string) => boolean = () => true;
    const reads: string[] = [], received: string[] = [];
    const g = {
        agents, reads, received,
        snapshot: (): unknown => ({
            agents: [...agents.values()].map((a) => ({ id: a.id, name: a.name, workspaceId: a.workspaceId, rows: a.rows.length })),
            workspaces: [{ id: 'tynn', path: '/w/tynn', agentsKnown: true }, { id: 'other', path: '/w/other', agentsKnown: true }], deckItems: [], signals: {},
        }),
        emit: (channel: string, payload: unknown): void => { for (const l of [...listeners]) l(channel, payload); },
        detail: (id: string): unknown => {
            const a = agents.get(id);
            return a ? { agent: { id, name: a.name, workspaceId: a.workspaceId, provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: { status: 'running', running: true, turnState: a.working ? 'working' : 'idle' }, rows: a.rows, ...(a.pending ? { rowsPending: true } : {}), comms: a.comms ?? [], turns: 1, cost: null, refusal: null } : null;
        },
        changed: (id: string): void => { if (wants(id)) g.emit(`agent:${id}`, g.detail(id)); },
        connect: async (grant: Record<string, unknown>, options: RemoteOptions = {}): Promise<RemoteClient> => {
            const pop = PopKeypair.generate();
            const request = async (_path: string, init: { method: string; body?: unknown }) => ({ ok: true, status: 201, json: async () => ({
                token: signGrant({ jti: `g${Math.random()}`, cnf: { jkt: thumbprint((init.body as { pop_jwk: PopJwk }).pop_jwk) }, ...grant }), relay_endpoint: RELAY, host_public_key: spki.toString('base64') }) });
            const minted = await mintConnectGrant(request, WS_ID, pop.publicJwk);
            if (!minted.ok) throw new Error(minted.reason);
            const opening = openRelayMember({ socket: relay.socket, relayUrl: minted.relayEndpoint, workstationId: WS_ID, grant: minted.token, hostPublicKey: minted.hostPublicKey, pop });
            await settle();
            const opened = await opening;
            if (!opened.ok) throw new Error(opened.reason);
            const t: ClientTransport = opened.transport;
            t.onMessage((text) => { received.push(text); });
            const client = connectRemote(t, { kind: 'relay', label: 'Sam' }, 'Sam', options);
            await settle();
            const ready = await client.ready;
            if (!ready.ok) throw new Error(ready.reason);
            return client;
        },
        end: (): void => { link.close(); rmSync(dir, { recursive: true, force: true }); },
    } satisfies Genies;
    const api: HostApi = {
        invoke: async (method, args) => {
            reads.push(method);
            if (method === 'snapshot') return g.snapshot();
            if (method === 'agentDetail') return g.detail(String(args[0]));
            if (method === 'features.act' && input.act) return input.act(args[0]);
            return { ok: true };
        },
        onEvent: (listener, options) => {
            listeners.add(listener);
            wants = options?.wantsAgent ?? (() => true);
            const off = options?.onAgentsWanted?.((ids) => { for (const id of ids) g.changed(id); });
            return () => { listeners.delete(listener); off?.(); };
        },
        workspaceOfAgent: (id) => agents.get(id)?.workspaceId ?? null,
    };
    new RemoteHost({
        confirm: allowEveryPairing, api, hostName: 'alphar', baton: new Baton(), pins: new PairingPins({ now: () => Date.now() }), devices: await DeviceStore.open(dir, { now: () => Date.now(), random: () => 'tok' }),
        transport: { onConnection: (l) => link.onConnection(l) }, now: () => Date.now(), ...(input.protocol ? { protocol: input.protocol } : {}),
    });
    link.connect();
    await settle();
    return g;
}
