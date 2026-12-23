import { describe, expect, it } from 'vitest';
import { hostsSince, providerStarts, spawnHostPids } from '../scripts/launcher-row-lib.mjs';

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
