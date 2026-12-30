import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OwnPids, providerUnderHost, readWithRetries, restoredStream, type ProcessRead } from '../scripts/launcher-row-lib.mjs';

/*
 * THE LAUNCHER ROWS READ THE PROCESS TABLE, AND A READ THAT FAILED IS SAID AS ONE (beta.68 gate, Windows version-skew).
 *
 * Item 1218-011938-54c7a3 failed check 14.5, "the turn streamed back, from ONE provider under the host 4276", while at
 * shutdown the chain was intact: provider 8284 -> prism-acp-supervisor 7164 -> host 4276. On Windows parents() returned an
 * EMPTY map when PowerShell's read failed, and commandLine() answered from a minute-old copy of the table keyed by pid
 * alone (no read was logged before that check, so the copy answered: a pid handed out again since reads as another
 * program). The check's message did not say which part said no.
 *
 * And item 1218-000822-3cac1b failed the cleanup on a pid the machine had handed out again (scripts/end-own-tree.mjs):
 * the row must say WHICH process each pid was when it first saw it.
 */

const read = (rows: Array<[number, number, string, string]>): ProcessRead => ({ ok: true, rows: rows.map(([pid, ppid, name, cmd]) => ({ pid, ppid, created: 1, name, cmd })), error: null, tries: 1 });
const CHAIN: Array<[number, number, string, string]> = [
    [4276, 9080, 'genie-host.exe', 'genie-host.exe app\\dist\\main\\host.js'],
    [7164, 4276, 'prism-acp-supervisor.exe', 'prism-acp-supervisor.exe'],
    [8284, 7164, 'genie-host.exe', 'genie-host.exe D:\\genie\\test\\fixtures\\stub-codex.mjs app-server'],
];

describe('a failed read is retried a bounded number of times, and said', () => {
    it('two failed reads, then a read: the read, after 3 tries, each failure logged', () => {
        const answers: ProcessRead[] = [{ ok: false, rows: [], error: 'PowerShell took over 120 s', tries: 1 }, { ok: false, rows: [], error: 'the read did not finish (no end mark in its output)', tries: 1 }, read(CHAIN)];
        const lines: string[] = [];
        const waits: number[] = [];
        const r = readWithRetries(() => answers.shift()!, { tries: 3, pause: 500, log: (l) => lines.push(l), wait: (ms) => { waits.push(ms); } });
        expect(r.ok).toBe(true);
        expect(r.tries).toBe(3);
        expect(r.rows).toHaveLength(3);
        expect(lines).toEqual([expect.stringMatching(/read 1 of 3 failed: PowerShell took over 120 s/), expect.stringMatching(/read 2 of 3 failed: the read did not finish/)]);
        expect(waits).toEqual([500, 500]);
    });

    it('every read failing: NOT an empty table but a failure naming the last reason, after exactly the bound', () => {
        let calls = 0;
        const r = readWithRetries(() => { calls += 1; return { ok: false, rows: [], error: `failure ${calls}`, tries: 1 }; }, { tries: 3, pause: 0, log: () => {}, wait: () => {} });
        expect(calls).toBe(3);
        expect(r).toMatchObject({ ok: false, rows: [], error: 'failure 3', tries: 3 });
    });
});

describe('check 14.5: a provider under the host, judged on ONE read, and which part said no', () => {
    it('the chain intact and the program stub-codex: yes, and the chain is said', () => {
        const j = providerUnderHost(read(CHAIN), 8284, 4276);
        expect(j.ok).toBe(true);
        expect(j.why).toMatch(/8284 → prism-acp-supervisor\.exe 7164 → genie-host\.exe 4276/);
    });

    it('GATE 54c7a3: the table could not be read: no, and it says the READ failed (never "not under the host")', () => {
        const j = providerUnderHost({ ok: false, rows: [], error: 'PowerShell printed no process', tries: 3 }, 8284, 4276);
        expect(j.ok).toBe(false);
        expect(j.why).toBe('the process table could not be read (3 tries): PowerShell printed no process');
    });

    it('the provider is not in the table: no, and it says so with how many processes were read', () => {
        const j = providerUnderHost(read(CHAIN.slice(0, 2)), 8284, 4276);
        expect(j).toEqual({ ok: false, why: 'pid 8284 is not in the process table (2 processes read)' });
    });

    it('a chain that does not reach the host: no, and the chain it does have is named', () => {
        const j = providerUnderHost(read([[8284, 7164, 'genie-host.exe', 'x stub-codex.mjs'], [7164, 668, 'svchost.exe', 'svchost.exe']]), 8284, 4276);
        expect(j.ok).toBe(false);
        expect(j.why).toMatch(/NOT under the host 4276: genie-host\.exe 8284 → svchost\.exe 7164 → 668/);
    });

    it('under the host but another program (a pid handed out again): no, and its command line is named', () => {
        const j = providerUnderHost(read([...CHAIN.slice(0, 2), [8284, 7164, 'conhost.exe', 'conhost.exe 0xffffffff -ForceV1']]), 8284, 4276);
        expect(j.ok).toBe(false);
        expect(j.why).toMatch(/does NOT run stub-codex: conhost\.exe 0xffffffff -ForceV1/);
    });

    it('no single provider pid: no, and says that', () => {
        expect(providerUnderHost(read(CHAIN), null, 4276)).toEqual({ ok: false, why: 'no single provider pid' });
    });
});

describe('check 14t: a restored agent streams from a NEW provider, told by its identity, not its pid alone', () => {
    /*
     * Item 1218-015619-710676, run 1: "14t. ticker-2, restored under the host NEW, streams into the client OLD — no new
     * provider in its ledger". 14t took "a pid other than the one seen at check 4" for "a new provider". In the same run
     * Windows handed ticker-3's old provider pid (2704) to the new host's spawn host within seconds of the update: a
     * restored provider given its agent's old pid back could never pass.
     */
    const ledger = (size: number, pids: number[], running: boolean | null = true) => ({ running, pids, max: 40, size });
    const seen = { pid: 3340, created: 1_000 };
    const never = (): number | null | undefined => { throw new Error('the identity is read only when the pid is the same'); };

    it('another pid in a ledger that grew: a new provider (as before)', () => {
        expect(restoredStream(ledger(100, []), ledger(180, [8936, 3340]), seen, never)).toMatchObject({ ok: true });
    });

    it('THE SAME PID, handed out again (another creation time), in a ledger that grew: a new provider, and it says so', () => {
        const j = restoredStream(ledger(100, [3340]), ledger(180, [3340]), seen, () => 2_000);
        expect(j.ok).toBe(true);
        expect(j.why).toMatch(/pid 3340 is a NEW process \(created 2000; the provider before the update was created 1000\)/);
    });

    it('the same pid, the same process: the provider from before the update, not a restored one', () => {
        const j = restoredStream(ledger(100, [3340]), ledger(180, [3340]), seen, () => 1_000);
        expect(j.ok).toBe(false);
        expect(j.why).toMatch(/no new provider in its ledger \(.*pid 3340 is still the provider from before the update\)/);
    });

    it('a ledger that did not grow is not a stream, whatever its pids (another process holding the old pid included)', () => {
        const j = restoredStream(ledger(180, [3340]), ledger(180, [3340]), seen, () => 2_000);
        expect(j.ok).toBe(false);
        expect(j.why).toMatch(/its ledger did not grow \(ticks to 40, pids \[3340\], ledger 180 → 180 chars\)/);
    });

    it('not running, or unread: no, and says which', () => {
        expect(restoredStream(ledger(100, []), ledger(180, [8936], false), seen, never).why).toMatch(/^its session is not running/);
        expect(restoredStream(ledger(100, []), null, seen, never)).toEqual({ ok: false, why: 'its ledger could not be read' });
    });

    it('WIRED: 14t judges each agent with restoredStream, from a ledger read before its wait, and the identity seen at check 4', () => {
        const row = readFileSync('scripts/launcher-updates-row.mjs', 'utf8').replace(/\r\n/g, '\n');
        expect(row).toMatch(/const seen = \{ pid: ag\.pid, created: agentPids\.created\(ag\.pid\) \};/);
        expect(row).toMatch(/last = restoredStream\(base, x, seen, identityOf\);/);
        expect(row).toMatch(/check\(t !== null, `14t\. \$\{ag\.name\}, restored under the host \$\{NEW\}, streams into the client \$\{OLD\}`, last\.why\);/);
        expect(row).not.toMatch(/x\.pids\.some\(\(p\) => p !== ag\.pid\)/);
    });
});

describe("the row's own pids: WHICH process each was when the run first saw it", () => {
    it('the identity is read once, at first sight; a later add of the same pid never re-reads it (a reused pid is not ours)', () => {
        const seen: number[] = [];
        let now = 1_000;
        const own = new OwnPids((pid) => { seen.push(pid); return now + pid; });
        own.add(1168);
        now = 9_000; // the provider has gone and the machine has handed 1168 to something else
        own.add(1168);
        own.add(20, 77);
        own.add(Number.NaN as unknown as number);
        expect(seen).toEqual([1168]);
        expect(own.roots()).toEqual([{ pid: 1168, created: 2_168 }, { pid: 20, created: 77 }]);
        expect([...own]).toEqual([1168, 20]);
        expect(own.has(20)).toBe(true);
        expect(own.size).toBe(2);
        expect(own.created(1168)).toBe(2_168);
    });

    it('GATE 1221-060235-7ba372: the old host has gone when its pid names ANOTHER process (6600 was the new host’s pty helper)', () => {
        let now: number | null | undefined = 1_000;
        const own = new OwnPids(() => now);
        own.add(6600);
        expect(own.gone(6600, () => false), 'no process has the pid').toBe(true);
        expect(own.gone(6600, () => true), 'CONTROL: the same process is still there').toBe(false);
        now = 9_000;
        expect(own.gone(6600, () => true), 'the pid was handed out again').toBe(true);
        now = undefined;
        expect(own.gone(6600, () => true), 'which process it is could not be read: not said to have gone').toBe(false);
        // Asked so, but for a number that host.json gives to the next host by then: that one is a later host's (Tynn #1585).
        const row = readFileSync('scripts/launcher-updates-row.mjs', 'utf8');
        expect(row).toContain('check(hostGone(), `14a. the old host pid ${hostPid} is gone`');
        expect(row).toContain('const hostGone = () => { const now = hostRecord(); return (now?.pid === hostPid && newHostSince(hostRun, now, alive) !== null) || hostPids.gone(hostPid); };');
    });

    it("WIRED: version-skew's cleanup passes every pid it learned WITH its identity, and check 14.5 judges one read", () => {
        const row = readFileSync('scripts/launcher-updates-row.mjs', 'utf8').replace(/\r\n/g, '\n');
        for (const set of ['launcherPids', 'hostPids', 'installedClientPids', 'restoredPids', 'agentPids', 'clientPids']) expect(row).toMatch(new RegExp(`const ${set} = new OwnPids\\(\\);`));
        expect(row).toMatch(/const others = \[\.\.\.agentPids\.roots\(\), \.\.\.restoredPids\.roots\(\), \.\.\.launcherPids\.roots\(\), \.\.\.installedClientPids\.roots\(\), \.\.\.hostPids\.roots\(\), \.\.\.clientPids\.roots\(\)\];/);
        expect(row).toMatch(/const judged = providerUnderHost\(readProcesses\(\), pid, host\);/);
        expect(row).not.toMatch(/descends\(pid, host, parents\(\)\) && \/stub-codex\//);
    });
});
