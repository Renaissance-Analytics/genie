// @vitest-environment happy-dom
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentFilesHealth, agentFilesNote, type AgentFilesReport } from '../src/core/agent-files-health.js';
import { leftByPrivateWrite } from '../src/main/store.js';
import { writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';
import { AgentFilesCard } from '../src/renderer/components/AgentFilesCard.js';

/**
 * AN AGENT SETTINGS FILE THAT COULD NOT BE MADE PRIVATE IS SAID in the workspace's Settings: the file is written, so agents have their
 * tools, and the sync is no failure. It used to be a line in the log only.
 */
/** The files a drive that keeps no permissions holds: none of them can be made the person's only. */
const drive = vi.hoisted(() => ({ holds: (_path: string): boolean => false, asked: 0 }));
vi.mock('../src/main/private-credentials.js', async (original) => {
    const real = await original<typeof import('../src/main/private-credentials.js')>();
    return {
        ...real,
        isOwnerOnlyFile: async (path: string) => { drive.asked += 1; return !drive.holds(path) && real.isOwnerOnlyFile(path); },
        // Only Windows refuses here; elsewhere the file is made, and its mode does not hold.
        createPrivateFile: async (path: string) => { if (process.platform === 'win32' && drive.holds(path)) throw new Error('refused'); await real.createPrivateFile(path); },
    };
});
const holds = (...files: string[]) => (path: string) => files.some((f) => basename(path) === f || leftByPrivateWrite(basename(path), f));
const EVERY = ['.mcp.json', 'mcp.json', 'config.toml'];
const flags = { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true };
const endpoint = { url: 'http://127.0.0.1:4100/mcp', token: 'tok-0123456789abcdef' };
let ws: string;
const sync = (token = endpoint.token, on = flags) => writeWorkspaceConfig({ workspacePath: ws, endpoint: { ...endpoint, token }, flags: on });
const noted = (results: Awaited<ReturnType<typeof sync>>) => results.flatMap((r) => (r.notPrivate === undefined ? [] : [[r.id, r.notPrivate]]));

describe('the sync of a workspace’s agent settings files', () => {
    beforeEach(async () => { ws = await mkdtemp(join(tmpdir(), 'genie-files-note-')); drive.holds = () => false; vi.spyOn(console, 'error').mockImplementation(() => {}); });
    afterEach(async () => { vi.restoreAllMocks(); await rm(ws, { recursive: true, force: true }); });

    it('says nothing of files that are the person’s only', async () => {
        expect(noted(await sync())).toEqual([]);
        expect(noted(await sync())).toEqual([]);
    }, 60_000);

    it('names a new file that could not be made private, which is written all the same', async () => {
        drive.holds = holds(...EVERY);
        const results = await sync();
        expect(results.filter((r) => !r.ok)).toEqual([]);
        expect(noted(results)).toEqual([['claude', '.mcp.json'], ['cursor', '.cursor/mcp.json'], ['codex', '.codex/config.toml']]);
        for (const file of ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml']) expect(await readFile(join(ws, file), 'utf8'), file).toContain(endpoint.token);
    }, 60_000);

    it('names one whose text is what it was, at every sync, and only that one', async () => {
        await sync();
        drive.holds = holds('.mcp.json');
        for (const _ of [1, 2]) {
            const results = await sync();
            expect(results.filter((r) => !r.ok)).toEqual([]);
            expect(noted(results)).toEqual([['claude', '.mcp.json']]);
        }
    }, 60_000);

    it('names one that got a new text', async () => {
        await sync();
        drive.holds = holds('config.toml');
        expect(noted(await sync('tok-fedcba9876543210'))).toEqual([['codex', '.codex/config.toml']]);
    }, 60_000);

    it('says nothing more of it once it is the person’s only', async () => {
        drive.holds = holds(...EVERY);
        await sync();
        drive.holds = () => false;
        expect(noted(await sync())).toEqual([]);
    }, 60_000);

    it('says nothing of a file Genie does not write, its setting being off', async () => {
        drive.holds = holds(...EVERY);
        expect(noted(await sync(endpoint.token, { ...flags, mcp_sync_claude: false }))).toEqual([['cursor', '.cursor/mcp.json'], ['codex', '.codex/config.toml']]);
    }, 60_000);

    it('asks no more than once about a file that is as it was', async () => {
        await sync();
        drive.asked = 0;
        await sync();
        expect(drive.asked).toBe(3);
    }, 60_000);
});

const W = '/w/orbit', CLAUDE = 'Claude Code (.mcp.json)';
describe('the record of it', () => {
    it('is kept with the sync, is no failure, and goes with the next good one', () => {
        const health = new AgentFilesHealth();
        health.config(W, [{ label: CLAUDE, ok: true, notPrivate: '.mcp.json' }, { label: 'Cursor (.cursor/mcp.json)', ok: true }], 1);
        expect(health.list()).toEqual([{ workspacePath: W, at: 1, source: 'start', changed: [], failed: [], notPrivate: ['.mcp.json'] }]);
        health.config(W, [{ label: CLAUDE, ok: true }], 2);
        expect(health.list()).toEqual([{ workspacePath: W, at: 2, source: 'start', changed: [], failed: [] }]);
    });
    it('stays when the instructions are written after it', async () => {
        const health = new AgentFilesHealth();
        health.config(W, [{ label: CLAUDE, ok: true, notPrivate: '.mcp.json' }], 1);
        expect((await health.run(W, [], 2)).notPrivate).toEqual(['.mcp.json']);
    });
});

describe('what the person reads', () => {
    const SAID = 'Genie could not make .mcp.json private, so other accounts on this computer may be able to read it, with the key to Genie that is in it.';
    const card = async (report: Partial<AgentFilesReport>): Promise<HTMLElement> => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const box = document.createElement('div'), root = createRoot(box);
        await act(async () => { root.render(<AgentFilesCard workspaceId="w1" report={{ workspacePath: W, at: Date.now(), source: 'start', changed: [], failed: [], ...report }} results={null} problem={null} onSync={() => {}} held={null} trust={null} />); });
        return box;
    };
    it('is one sentence that names the files and says what it means', () => {
        expect(agentFilesNote(['.mcp.json'])).toBe(SAID);
        expect(agentFilesNote(['.mcp.json', '.codex/config.toml'])).toBe('Genie could not make .mcp.json and .codex/config.toml private, so other accounts on this computer may be able to read them, with the key to Genie that is in them.');
        expect(agentFilesNote(['.mcp.json', '.cursor/mcp.json', '.codex/config.toml'])).toContain('make .mcp.json, .cursor/mcp.json and .codex/config.toml private');
    });
    it('is on the card, as no failure and no alert', async () => {
        const box = await card({ notPrivate: ['.mcp.json'] });
        expect(box.querySelector('[data-agent-files-note]')?.textContent).toBe(SAID);
        expect(box.querySelector('[role="alert"]')).toBeNull();
        expect(box.querySelector('[data-ws-agent-files-state]')?.getAttribute('data-ws-agent-files-state')).toBe('current');
    });
    it('is not there without such a file', async () => {
        expect((await card({})).querySelector('[data-agent-files-note]')).toBeNull();
    });
});
