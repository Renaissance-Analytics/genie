import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { SocketLike } from '../src/main/issue-watch-client.js';
import { IssueWatchService, type HostTynn } from '../src/main/issue-watch-host.js';

/** When Genie's line to Tynn comes back after it was down, what changed meanwhile is looked for (Tynn #1277). */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 0)); };

it('the line was up, broke, and is up again: said once each time, and not for the first time', async () => {
    const sockets: Array<{ emit(frame: unknown): void; close(): void }> = [], retries: Array<() => void> = [];
    let back = 0;
    const tynn: HostTynn = {
        userId: () => '42',
        request: async (path) => ({ ok: true, status: 200, json: async () => (path === '/api/v1/broadcasting-config' ? { key: 'pk_test', cluster: 'us2' } : path.endsWith('/broadcasting-auth') ? { auth: 'pk_test:sig' } : { workspaces: [] }) }),
    };
    const socket = (): SocketLike => {
        const on: Record<string, Array<(e: { data?: unknown }) => void>> = {};
        const s = { send: () => {}, close: () => { for (const l of on.close ?? []) l({}); }, addEventListener: (type: string, l: (e: { data?: unknown }) => void) => { (on[type] ??= []).push(l); }, emit: (frame: unknown) => { for (const l of on.message ?? []) l({ data: JSON.stringify(frame) }); } };
        sockets.push(s);
        return s as unknown as SocketLike;
    };
    const service = new IssueWatchService({ tynn: () => tynn, socket, schedule: (fn) => { retries.push(fn); return () => {}; }, projectFor: () => null, delivery: { agents: () => [], projectFor: () => null, now: () => 0 } as never, onBack: () => { back += 1; } });
    const live = async () => {
        const s = sockets.at(-1)!;
        s.emit({ event: 'pusher:connection_established', data: JSON.stringify({ socket_id: '1.1' }) }); await settle();
        s.emit({ event: 'pusher_internal:subscription_succeeded', channel: 'private-App.Models.User.42', data: '{}' }); await settle();
    };
    service.start(); await settle(); await live();
    expect(back).toBe(0);
    for (const times of [1, 2]) {
        sockets.at(-1)!.close(); await settle();
        const before = sockets.length;
        for (const again of retries.splice(0)) again();
        await settle();
        expect(sockets.length, 'dialled again').toBeGreaterThan(before);
        expect(back).toBe(times - 1);
        await live();
        expect(back).toBe(times);
    }
    service.stop();
});

it('genie-host looks then, and after the machine slept', () => {
    const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    expect(host).toMatch(/new IssueWatchService\(\{\s*onBack: \(\) => \{ void agentSettingsNow\?\.look\('back'\)/);
    expect(host).toMatch(/wallClockJumps\(\(\) => \{ void settingsQueue\.look\('back'\); \}\)/);
});
