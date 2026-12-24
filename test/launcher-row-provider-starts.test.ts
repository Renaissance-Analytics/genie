import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hostBootPids, hostsSince, providerStarts, spawnHostPids } from '../scripts/launcher-row-lib.mjs';

/*
 * WHICH NEW stub-codex PROCESSES ARE AGENTS' PROVIDERS (beta.68 gate 1217-093159-cf9bd4, linux/host-update-rollback 15c).
 * The row counts the stub-codex processes it saw start while a host update ran, and wants one per agent. The gate saw four
 * for three agents: the fourth was pid 31776, a DIRECT child of the new host 31720, seen once, 1 s before the first restore.
 * That is the host's read of who is signed in to Codex (src/main/account-identity.ts, `accountIdentity.refreshAll()` at
 * every host start): the configured Codex — the stub — run as `app-server --listen stdio://`, answering `account/read`
 * and exiting. An agent's provider is never a host's direct child: prism-acp starts it under its supervisor.
 *
 * So a read is told apart by BOTH its parent (a host of the run) and its arguments (the App Server's), and nothing else is:
 * an agent started twice is a supervised App Server, and counts.
 */
const HOST = 31720;
const APP_SERVER = '/usr/bin/node /work/scripts/stub-codex.mjs app-server --listen stdio://';
const seen = (pid: number, ppid: number, cmd: string) => ({ pid, ppid, key: `${pid}@${pid * 10}`, cmd });

describe('providerStarts: agents\' providers, and the host\'s identity reads apart', () => {
    it('the gate\'s four: the host\'s direct App Server child is an identity read; the three supervised ones are the agents\'', () => {
        const read = seen(31776, HOST, APP_SERVER);
        const agents = [seen(32150, 32131, APP_SERVER), seen(32377, 32365, APP_SERVER), seen(32475, 32463, APP_SERVER)];
        const split = providerStarts([read, ...agents], new Set([29692, HOST]));
        expect(split.providers.map((p) => p.pid)).toEqual([32150, 32377, 32475]);
        expect(split.identityReads.map((p) => p.pid)).toEqual([31776]);
    });

    it('an agent started TWICE still counts twice: a second supervised App Server is never taken for a read', () => {
        const twice = [seen(32150, 32131, APP_SERVER), seen(32160, 32155, APP_SERVER)];
        expect(providerStarts(twice, new Set([HOST])).providers).toHaveLength(2);
    });

    it('a host\'s direct child that is not the App Server counts; so does an App Server under no host of the run', () => {
        const other = seen(40001, HOST, '/usr/bin/node /work/scripts/stub-codex.mjs');
        const stray = seen(40002, 1, APP_SERVER);
        const split = providerStarts([other, stray], new Set([HOST]));
        expect(split.providers.map((p) => p.pid)).toEqual([40001, 40002]);
        expect(split.identityReads).toEqual([]);
    });

    it('a read made once the host\'s spawn hosts are up is run by one of them (run 1222-005029-e13129: pid 13014 under 12100); an agent under a supervisor of it still counts', () => {
        const log = '[genie-host] 2026-12-22T01:10:35.221Z spawn host ready pid=12100 profile=supervised (a child of genie-host)\n[genie-host] 2026-12-22T01:10:35.035Z spawn host ready pid=12091 profile=processes (a child of genie-host)\n';
        expect([...spawnHostPids(log)]).toEqual([12100, 12091]);
        const split = providerStarts([seen(13014, 12100, APP_SERVER), seen(13090, 13078, APP_SERVER)], new Set([12042, ...spawnHostPids(log)]));
        expect(split.identityReads.map((p) => p.pid)).toEqual([13014]);
        expect(split.providers.map((p) => p.pid)).toEqual([13090]);
    });

    it('an agent whose supervisor got the OLD host’s pid still counts (run 1223-211101-23c770: 7112 under 8908, the host before the update)', () => {
        const before = '[genie-host] 2026-12-23T21:41:03.925Z spawn host ready pid=5704 profile=supervised (a child of genie-host)\n';
        const log = `${before}[genie-host] 2026-12-23T21:44:00.963Z spawn host ready pid=7940 profile=supervised (a child of genie-host)\n`;
        const newHosts = hostsSince(6784, log, before.length);
        expect([...newHosts]).toEqual([6784, 7940]);
        const seenNow = [seen(7112, 8908, APP_SERVER), seen(5252, 5704, APP_SERVER), seen(9500, 8200, APP_SERVER), seen(9900, 7940, APP_SERVER), seen(9901, 6784, APP_SERVER)];
        const split = providerStarts(seenNow, newHosts);
        expect(split.providers.map((p) => p.pid)).toEqual([7112, 5252, 9500]);
        expect(split.identityReads.map((p) => p.pid)).toEqual([9900, 9901]);
        // Over the whole update the old host's reads are reads still; what is known to be a provider stays one.
        const whole = providerStarts([...seenNow, seen(4000, 8908, APP_SERVER)], new Set([8908, 5704, ...newHosts]), new Set(split.providers.map((p) => p.key)));
        expect(whole.providers.map((p) => p.pid)).toEqual([7112, 5252, 9500]);
        expect(whole.identityReads.map((p) => p.pid)).toEqual([9900, 9901, 4000]);
        // A log begun anew is read whole.
        expect([...hostsSince(6784, log, 9_999)]).toEqual([6784, 5704, 7940]);
    });

    it('a process seen without its command line is never excused', () => {
        const blind = { pid: 40003, ppid: HOST, key: '40003@1' };
        expect(providerStarts([blind], new Set([HOST])).providers).toHaveLength(1);
    });

    it('Windows\' command line, quoted, is read the same way', () => {
        const read = seen(5120, HOST, '"C:\\genie\\genie-host.exe" "D:\\work\\scripts\\stub-codex.mjs" app-server --listen stdio://');
        expect(providerStarts([read], new Set([HOST])).identityReads).toHaveLength(1);
    });
});

/*
 * A NEW HOST THAT NEVER SERVED (Tynn #1272; gate 1224-011248-77d6fb, linux/host-update-rollback-hung 15c): the hung host wrote no
 * host.json, so the row did not know its pid, 39895, and took its read of who is signed in to Codex, 39941, for a fourth agent
 * whenever the watch happened to see it. Every host names itself in lifecycle.log as it boots, before it reads anything.
 */
describe('a host that booted and never served', () => {
    const OLD = 37600, HUNG = 39895, BACK = 40400;
    const boot = (pid: number, build: string, end = '\n') => `2026-12-24T01:40:12.101Z host boot pid=${pid} build=${build} endpoint=/run/host.sock${end}`;
    const before = boot(OLD, '2026.12.24-900');
    const log = `${before}${boot(HUNG, '2026.12.24-901')}2026-12-24T01:40:12.300Z stub read\n${boot(BACK, '2026.12.24-900')}`;
    const read = seen(39941, HUNG, APP_SERVER);
    const agents = [seen(40470, 40460, APP_SERVER), seen(40570, 40560, APP_SERVER), seen(40670, 40660, APP_SERVER)];
    const served = [OLD, BACK];

    it('its own Codex read is a read, and the three agents are three', () => {
        const split = providerStarts([read, ...agents], new Set([...served, ...hostBootPids(log, before.length)]));
        expect(split.identityReads.map((p) => p.pid)).toEqual([39941]);
        expect(split.providers.map((p) => p.pid)).toEqual([40470, 40570, 40670]);
        // CONTROL: by the hosts that served alone it is a fourth, as the gate had it.
        expect(providerStarts([read, ...agents], new Set(served)).providers).toHaveLength(4);
    });

    it('an agent it started, under its supervisor, still counts: that is a fourth', () => {
        const early = seen(39990, 39980, APP_SERVER);
        const split = providerStarts([read, early, ...agents], new Set([...served, ...hostBootPids(log, before.length)]));
        expect(split.providers.map((p) => p.pid)).toEqual([39990, 40470, 40570, 40670]);
    });

    it('the hosts that booted since the update began, by their own line alone', () => {
        expect([...hostBootPids(log, before.length)]).toEqual([HUNG, BACK]);
        expect([...hostBootPids(log)]).toEqual([OLD, HUNG, BACK]);
        // A log begun anew is read whole.
        expect([...hostBootPids(log, 99_999)]).toEqual([OLD, HUNG, BACK]);
        expect([...hostBootPids(`${boot(8276, '2026.12.24-901', '\r\n')}${boot(8300, '2026.12.24-900', '\r\n')}`)]).toEqual([8276, 8300]);
        // The window's own boot, a line that quotes one, and one cut short name no host.
        expect([...hostBootPids(`2026-12-24T01:40:12.101Z boot pid=71 version=2.0.0\n2026-12-24T01:40:12.101Z agent said: host boot pid=72 build=x\n2026-12-24T01:40:12.101Z host boot pid=73`)]).toEqual([]);
    });

    it('the row reads them for 15c, from where the log ended before the update', () => {
        const row = readFileSync(new URL('../scripts/launcher-updates-row.mjs', import.meta.url), 'utf8');
        expect(row).toMatch(/const bootedHosts = \(\) => hostBootPids\(readOr\(LIFECYCLE_LOG\), lifecycleAt\);/);
        expect(row).toMatch(/const withSpawnHosts = \(\) => new Set\(\[\.\.\.hostPids, \.\.\.bootedHosts\(\), \.\.\.spawnHostPids\(readOr\(HOST_LOG\)\)\]\);/);
    });
});
