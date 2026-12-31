import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clockOff } from '../src/core/tynn-clock.js';
import { relayFetchOver } from '../src/main/host-relay-fetch.js';
import { relayHostPorts, WorkstationRemovedError } from '../src/main/tynn-network.js';

/*
 * THE CLOCK IS WHY A MACHINE IS NOT REACHABLE (Tynn #1574). Tynn takes a key's proof from at most five minutes off its own
 * clock, and answers any other with the 404 it gives a stranger. A person was shown "Not Found"; now the card says it is the
 * clock, by how much, and to set it right, except where nobody can.
 */
const NOW = Date.UTC(2026, 11, 31, 12), MIN = 60_000, HOUR = 60 * MIN;
/** A relay ticket asked of a Tynn that answers `status`, over the fetch genie-host gives; this machine's clock is `aheadMs` ahead. */
const ticket = (status: number, aheadMs: number, { date = new Date(NOW).toUTCString(), body = { message: 'Not Found' }, cloud = false }: { date?: string | null; body?: unknown; cloud?: boolean } = {}) => {
    const send = async () => ({ ok: status < 300, status, headers: { get: (name: string) => (name.toLowerCase() === 'date' ? date : null) }, text: async () => JSON.stringify(body) });
    return relayHostPorts({ tynnHost: 'https://tynn.example.com', workstationId: 'ws_me', authHeader: () => 'Workstation proof', fetch: relayFetchOver(send), cloud, now: () => NOW + aheadMs }).ticket();
};

describe('a machine whose clock is wrong is told so', () => {
    it('by how much, in which direction, and what to do', async () => {
        for (const status of [401, 404]) await expect(ticket(status, 7 * MIN), String(status)).rejects.toThrow("This computer's clock is 7 minutes ahead, so Tynn does not accept its sign-in. Set the clock right.");
        await expect(ticket(404, -7 * MIN)).rejects.toThrow("This computer's clock is 7 minutes behind, so Tynn");
    });
    it('in hours and days once it is that much', async () => {
        await expect(ticket(404, 3 * HOUR)).rejects.toThrow('clock is 3 hours ahead');
        await expect(ticket(404, -72 * HOUR)).rejects.toThrow('clock is 3 days behind');
    });
    it('on a cloud workstation it says only what is wrong: nobody can set a clock there', async () => {
        const said = await ticket(404, 7 * MIN, { cloud: true }).catch((e: Error) => e.message);
        expect(said).toBe("This workstation's clock is 7 minutes ahead, so Tynn does not accept its sign-in.");
    });
    it('CONTROL: a clock that is right, or an answer with no time on it, is not blamed', async () => {
        await expect(ticket(404, MIN)).rejects.toThrow('Not Found');
        await expect(ticket(404, 7 * MIN, { date: null })).rejects.toThrow('Not Found');
        await expect(ticket(404, 7 * MIN, { date: 'no date' })).rejects.toThrow('Not Found');
    });
    it('CONTROL: nor when Tynn says another reason: a fault of its own, or that the machine was removed', async () => {
        await expect(ticket(503, 7 * MIN, { body: { message: 'The relay takes no more machines right now.' } })).rejects.toThrow('takes no more machines');
        await expect(ticket(410, 7 * MIN, { body: { error: 'workstation_removed' } })).rejects.toBeInstanceOf(WorkstationRemovedError);
    });
    it('CONTROL: a ticket that is given is taken, whatever the clock says', async () => {
        await expect(ticket(200, 7 * MIN, { body: { ticket: 't1', relay_endpoint: 'wss://relay.example.com' } })).resolves.toEqual({ ticket: 't1', relayEndpoint: 'wss://relay.example.com' });
    });
    it('genie-host says which kind of machine this is', () => {
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toMatch(/ports: relayHostPorts\(\{[^}]*cloud: managed !== null/);
    });
});

describe('how far off a clock is', () => {
    const at = (offMs: number, status = 404) => clockOff(status, new Date(NOW).toUTCString(), NOW + offMs);
    it('only beyond what Tynn allows, less the part of a second its time does not have', () => {
        expect(at(5 * MIN - 3_000)).toBeNull();
        expect(at(-5 * MIN + 3_000)).toBeNull();
        expect(at(5 * MIN)).toEqual({ by: '5 minutes', ahead: true });
        expect(at(-5 * MIN)).toEqual({ by: '5 minutes', ahead: false });
    });
    it('minutes up to two hours, hours up to two days', () => {
        expect(at(119 * MIN)?.by).toBe('119 minutes');
        expect(at(120 * MIN)?.by).toBe('2 hours');
        expect(at(47 * HOUR)?.by).toBe('47 hours');
        expect(at(48 * HOUR)?.by).toBe('2 days');
    });
    it('only for the answers Tynn gives a proof or a time it does not take', () => {
        for (const status of [401, 404, 422]) expect(at(HOUR, status), String(status)).not.toBeNull();
        for (const status of [200, 403, 410, 426, 429, 500, 503]) expect(at(HOUR, status), String(status)).toBeNull();
    });
});
