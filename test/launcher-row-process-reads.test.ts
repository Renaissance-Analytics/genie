import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OwnPids, providerUnderHost, readWithRetries, type ProcessRead } from '../scripts/launcher-row-lib.mjs';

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

    it("WIRED: version-skew's cleanup passes every pid it learned WITH its identity, and check 14.5 judges one read", () => {
        const row = readFileSync('scripts/launcher-updates-row.mjs', 'utf8').replace(/\r\n/g, '\n');
        for (const set of ['launcherPids', 'hostPids', 'installedClientPids', 'restoredPids', 'agentPids', 'clientPids']) expect(row).toMatch(new RegExp(`const ${set} = new OwnPids\\(\\);`));
        expect(row).toMatch(/const others = \[\.\.\.agentPids\.roots\(\), \.\.\.restoredPids\.roots\(\), \.\.\.launcherPids\.roots\(\), \.\.\.installedClientPids\.roots\(\), \.\.\.hostPids\.roots\(\), \.\.\.clientPids\.roots\(\)\];/);
        expect(row).toMatch(/const judged = providerUnderHost\(readProcesses\(\), pid, host\);/);
        expect(row).not.toMatch(/descends\(pid, host, parents\(\)\) && \/stub-codex\//);
    });
});
