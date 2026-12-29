import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentFilesHealth } from '../src/core/agent-files-health.js';
import { filesTrust, trustWithoutHosting, type FilesTrust, type FilesTrustSource } from '../src/main/agent-files-trust.js';
import { syncWorkspaceFiles } from '../src/main/host-workspace-files.js';
import { ownTrust, type OwnTrust } from '../src/main/hosting-trust.js';

/**
 * GENIE WROTE NOTHING BECAUSE OF TRUST: SAID, AND WRITTEN BY ITSELF ONCE IT MAY (Tynn #1231). The file pass runs once per host
 * start. A workspace not trusted then, or whose trust could not be read, had no files until Genie was restarted, and nothing
 * said so. Here the real trust (hosting-trust.ts) over files this test holds, the real pass (host-workspace-files.ts), and
 * writers that say what they would have written.
 */
const W = join('/__genie1231_fixture__', 'acme');
const MCP = join(W, '.mcp.json');
const COMMAND = JSON.stringify({ mcpServers: { theirs: { command: 'node', args: ['server.js'] } } });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const soon = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 10 });

let own: OwnTrust | null = null; let gate: FilesTrust | null = null; let stop: (() => void) | null = null;
let without: ReturnType<typeof trustWithoutHosting> | null = null; let dir: string | null = null;
afterEach(async () => {
    stop?.(); gate?.close(); await own?.close(); await without?.close();
    stop = null; gate = null; own = null; without = null;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
});

/** The pass, over what `trust` says: each write it makes, in order. */
function pass(trust: FilesTrustSource, hosting = true) {
    const written: string[] = [];
    const health = new AgentFilesHealth();
    const workspaces = () => [{ id: 'acme', path: W }];
    const made = filesTrust({ workspaces, trust, hosting, health, folderThere: async () => true, settleMs: 40 });
    gate = made;
    const docs = async () => { if (await made.may(W, 'docs')) written.push('docs'); };
    const config = async () => { if (!await made.may(W, 'config')) return []; written.push('config'); return []; };
    const lines: string[] = [];
    const begin = () => { stop = syncWorkspaceFiles({ workspaces, everyWorkspace: () => [], removeEarlierHook: async () => false, onWorkspacesChanged: () => () => {}, tynnSignedIn: () => false, onTynnChanged: () => () => {}, onMcpServing: () => () => {},
        onMayWrite: (listener) => made.onMayWrite(listener), tynnProject: () => null, syncAgentDocs: docs, syncConfig: config, log: (line) => { lines.push(line); } }); };
    return { written, health, begin, docs, config, gate: made, held: () => health.list()[0]?.held ?? null, all: () => [...written].sort() };
}
function trustRig(over: { yes?: boolean; command?: boolean } = {}) {
    const book = { carried: [] as string[], workspaces: (over.yes ? { acme: 'as-it-was' } : {}) as Record<string, string> };
    const state = { failuresLeft: 0, reads: 0 };
    own = ownTrust({
        workspaces: () => [{ id: 'acme', path: W }],
        envelopeSites: { trustRecord: () => book, recordWorkspace: async (id, hash) => { book.workspaces[id] = hash; }, forgetWorkspaceTrust: async (id) => { delete book.workspaces[id]; }, approveSites: async () => {} },
        readText: async (path) => {
            if (path !== MCP) return null;
            state.reads++;
            if (state.failuresLeft > 0) { state.failuresLeft--; throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); }
            return over.command ? COMMAND : null;
        },
        watchFolders: false, everyMs: 3_600_000, retryMs: () => 30,
    });
    return { state, trust: own.api, read: () => soon(() => { expect(own!.api.view('acme')).not.toBeNull(); }) };
}

describe('written by itself, without a restart', () => {
    it('not trusted: said, and nothing written; the moment the person trusts it, both parts are', async () => {
        const t = trustRig({ command: true });
        await t.read();
        const p = pass(t.trust);
        p.begin();
        await soon(() => { expect(p.held()).toBe('untrusted'); });
        expect(p.written).toEqual([]);
        await t.trust.trust('acme');
        await soon(() => { expect(p.all()).toEqual(['config', 'docs']); });
        expect(p.held()).toBeNull();
    });

    it('trusted while one part was still being asked for: that part is written then, the held one after it, and neither twice', async () => {
        const t = trustRig({ command: true });
        await t.read();
        // The second part's question is still open when the person says yes.
        let answer = () => {};
        const trusted = new Promise<void>((r) => { answer = r; });
        let asked = 0;
        const p = pass({ ...t.trust, mayWriteInto: async (folder) => { if (++asked === 2) await trusted; return t.trust.mayWriteInto(folder); } });
        p.begin();
        await soon(() => { expect(p.held()).toBe('untrusted'); });
        await t.trust.trust('acme');
        answer();
        await soon(() => { expect(p.all()).toContain('docs'); });
        // Longer than a write is given to finish (20 settle times).
        await sleep(1_200);
        expect(p.all()).toEqual(['config', 'docs']);
        expect(p.held()).toBeNull();
    });

    it('a trust that could not be read at the start: said, and written once it is read', async () => {
        const t = trustRig();
        t.state.failuresLeft = 8;
        const p = pass(t.trust);
        p.begin();
        await soon(() => { expect(p.held()).toBe('unread'); });
        await soon(() => { expect(p.all()).toEqual(['config', 'docs']); });
        expect(p.held()).toBeNull();
    });

    it('the person trusts it already, and the read failed once: the verdict never moves, and the files are written all the same', async () => {
        const t = trustRig({ yes: true, command: true });
        await t.read();
        const moved: string[] = [];
        t.trust.onVerdict((id) => { moved.push(id); });
        t.state.failuresLeft = 6;
        const p = pass(t.trust);
        p.begin();
        await soon(() => { expect(p.held()).toBe('unread'); });
        await soon(() => { expect(p.all()).toEqual(['config', 'docs']); });
        expect(moved).toEqual([]);
        expect(p.held()).toBeNull();
    });

    it('the Trust that writes the files itself is not repeated', async () => {
        const t = trustRig({ command: true });
        await t.read();
        const p = pass(t.trust);
        p.begin();
        // Both parts were asked for and refused: one still being asked for when the trust comes is the pass's own to write (the test above).
        await soon(() => { expect(p.health.heldParts(W)).toHaveLength(2); });
        // As feature-machine.ts does for the person's Trust.
        await t.trust.trust('acme');
        await p.docs();
        // Writing the first part takes a while; the second is asked for after it.
        await sleep(150);
        await p.config();
        await sleep(250);
        expect(p.written).toEqual(['docs', 'config']);
    });

    it('a workspace whose files are written is not written again when its verdict moves', async () => {
        const t = trustRig({ yes: true, command: true });
        await t.read();
        const p = pass(t.trust);
        p.begin();
        await soon(() => { expect(p.all()).toEqual(['config', 'docs']); });
        await t.trust.untrust('acme');
        await t.trust.trust('acme');
        // Longer than a write is given to finish (20 settle times).
        await sleep(1_200);
        expect(p.written).toHaveLength(2);
    });

    it('a folder that is no workspace is not this rule’s', async () => {
        const t = trustRig({ command: true });
        const p = pass(t.trust);
        expect(await p.gate.may('/elsewhere', 'docs')).toBe(true);
        expect(p.health.list()).toEqual([]);
    });
});

describe('hosting did not start', () => {
    const open = async (text: string | null) => {
        dir = await mkdtemp(join(tmpdir(), 'genie-1231-'));
        const recordFile = join(dir, 'workspace-trust.json');
        if (text !== null) writeFileSync(recordFile, text);
        without = trustWithoutHosting({ recordFile, workspaces: () => [{ id: 'acme', path: W }], retryMs: () => 30, watchFolders: false, everyMs: 3_600_000 });
        return { recordFile, p: pass(without.trust, false) };
    };
    const book = (carried: string[]) => JSON.stringify({ version: 1, carried, pendingCarry: [], sites: {}, workspaces: {} });

    it('said for itself; the record of trust is tried again, and the files are written once it can be read', async () => {
        const { recordFile, p } = await open('{ half a rec');
        p.begin();
        await soon(() => { expect(p.held()).toBe('no-hosting'); });
        await sleep(150);
        expect(p.written).toEqual([]);
        // Only read here: a record that cannot be read is left where it is, for hosting to deal with.
        expect(readFileSync(recordFile, 'utf8')).toBe('{ half a rec');
        expect(existsSync(`${recordFile}.unreadable`)).toBe(false);
        writeFileSync(recordFile, book(['acme']));
        await soon(() => { expect(p.all()).toEqual(['config', 'docs']); });
        expect(p.held()).toBeNull();
        expect(readFileSync(recordFile, 'utf8')).toBe(book(['acme']));
    });

    it('no record at all is not a yes', async () => {
        const { recordFile, p } = await open(null);
        p.begin();
        await soon(() => { expect(p.held()).toBe('no-hosting'); });
        await sleep(200);
        expect([p.written, existsSync(recordFile)]).toEqual([[], false]);
    });
});

describe('the record a window reads', () => {
    it('a hold says why, when and by whom; it goes with the last part that may be written, and the earlier record is back', async () => {
        let told = 0;
        const health = new AgentFilesHealth(() => { told += 1; });
        await health.run(W, [{ step: 'protocol', run: async (t) => { t(join(W, 'CLAUDE.md')); } }], 1_000);
        told = 0;
        health.hold(W, 'docs', 'untrusted', 2_000, 'you');
        health.hold(W, 'config', 'untrusted', 3_000, 'you');
        expect(health.list()).toEqual([{ workspacePath: W, at: 3_000, source: 'you', changed: [], failed: [], held: 'untrusted' }]);
        expect(told).toBe(2);
        health.hold(W, 'docs', null);
        expect(health.holds(W)).toBe('untrusted');
        health.hold(W, 'config', null);
        expect(health.holds(W)).toBeNull();
        expect(health.list()).toEqual([expect.objectContaining({ at: 1_000, source: 'start', changed: ['CLAUDE.md'] })]);
        // Nothing held and nothing to let go: nothing to tell.
        told = 0;
        health.hold(W, 'config', null);
        expect(told).toBe(0);
    });

    it('genie-host asks this for both parts, and the pass follows it', () => {
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toContain("mayWriteInto: (folder, source) => agentFilesTrust.may(folder, 'docs', source)");
        expect(host).toContain("if (!await agentFilesTrust.may(workspacePath, 'config', source)) return [];");
        expect(host).toContain('onMayWrite: (listener) => agentFilesTrust.onMayWrite(listener),');
        expect(host).toContain("trustWithoutHosting({ recordFile: join(home, 'runtime', 'workspace-trust.json')");
    });
});
