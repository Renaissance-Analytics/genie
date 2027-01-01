// @vitest-environment happy-dom
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentFilesHealth, type AgentFilesReport } from '../src/core/agent-files-health.js';
import { configSync } from '../src/core/integrations.js';
import { featureWorkspaceFiles } from '../src/main/feature-workspace-files.js';
import { writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';
import type { ActOutcome, TrustStepView } from '../src/renderer/features.js';

/**
 * THE AGENT FILES CARD SAYS WHAT IS IN THE WAY, WITH THE BUTTON FOR IT (Tynn #1779): the Trust button itself where the workspace is not
 * trusted, and of a file that was not written why, where, and what to do. Never the system's own words.
 */
const hook = vi.hoisted(() => ({ fail: null as null | { call: string; path: string; code: string } }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const between = (await import('node:path')).sep;
    const over = Object.fromEntries((['readFile', 'writeFile', 'mkdir'] as const).map((call) => [call, async (...a: never[]) => {
        const f = hook.fail;
        if (f?.call === call && String(a[0]).split(between).join('/').endsWith(`/${f.path}`)) throw Object.assign(new Error(`${f.code}: made by the test, ${call} '${String(a[0])}'`), { code: f.code, syscall: call, path: String(a[0]) });
        return (real[call] as (...x: never[]) => unknown)(...a);
    }]));
    return { ...real, ...over, default: { ...real, ...over } };
});

const RAW = /\b(?:E[A-Z]{3,}|ERR_[A-Z_]+)\b/;

describe('what the sync says of a file it did not write', () => {
    let ws: string, health: AgentFilesHealth;
    const at = (path: string) => join(ws, path);
    const put = (path: string, text: string) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); };
    const docs = () => featureWorkspaceFiles({ mayWriteInto: async () => true, settings: { snapshot: () => ({}) } as never, health, tools: () => [], tracking: () => 'files' }).syncAgentDocs(ws);
    const config = () => writeWorkspaceConfig({ workspacePath: ws, flags: { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true }, endpoint: { url: 'http://127.0.0.1:1/mcp', token: 'made-up' } });
    const failed = () => Object.fromEntries(health.list().flatMap((r) => r.failed).map((f) => [f.step, { error: f.error, path: f.path, todo: f.todo }]));
    beforeEach(() => { ws = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1779-'))); health = new AgentFilesHealth(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
    afterEach(() => { hook.fail = null; vi.restoreAllMocks(); rmSync(ws, { recursive: true, force: true }); });

    it('a file sits where a folder has to be: which one, and what to do', async () => {
        put('.claude', 'mine\n');
        await docs();
        expect(failed()).toEqual({ skills: { error: 'SKILL.md could not be written because “.claude” is a file where a folder has to be.', path: at('.claude'), todo: 'Rename or move that file, then press Sync now.' } });
        expect(readFileSync(at('.claude'), 'utf8')).toBe('mine\n');
    });

    it('the same for a harness file, whose folder is no link', async () => {
        put('.cursor', 'mine\n');
        const cursor = (await config()).find((r) => r.id === 'cursor');
        expect(cursor).toMatchObject({ ok: false, error: 'It could not be read because “.cursor” is a file where a folder has to be.', path: normalize(at('.cursor')), todo: 'Rename or move that file, then press Sync now.' });
    });

    it('a folder has the file’s name', async () => {
        mkdirSync(at('.mcp.json'));
        const claude = (await config()).find((r) => r.label.includes('.mcp.json'));
        expect(claude).toMatchObject({ ok: false, error: 'It could not be read because a folder has its name.', path: normalize(at('.mcp.json')), todo: 'Rename or move that folder, then press Sync now.' });
    });

    it.each([
        ['EACCES', 'writeFile', 'could not be written because Genie is not allowed to write it', 'Let your account write there, then press Sync now.'],
        ['ENOSPC', 'writeFile', 'could not be written because the disk is full', 'Make room on that disk, then press Sync now.'],
        ['EROFS', 'writeFile', 'could not be written because the disk is read-only', 'Make that disk writable, then press Sync now.'],
        ['EBUSY', 'readFile', 'could not be read because another program is using it', 'Close the program that uses it, then press Sync now.'],
        ['EACCES', 'readFile', 'could not be read because Genie is not allowed to read it', 'Let your account read it, then press Sync now.'],
        ['EIO', 'writeFile', 'could not be written', 'Press Sync now to try again.'],
    ])('%s at %s', async (code, call, words, todo) => {
        const path = '.agents/_genie/shared.md';
        hook.fail = { call, path, code };
        await docs();
        expect(failed()).toEqual({ protocol: { error: `shared.md ${words}.`, path: at(path), todo } });
    });

    it('a file of the person’s that is left alone says what to do too', async () => {
        writeFileSync(at('AGENTS.md'), Buffer.from([0xff, 0xfe, 0x41, 0x00]));
        await docs();
        expect(failed()['routers']).toEqual({ error: 'AGENTS.md is not UTF-8 text. Genie left it as it is.', path: at('AGENTS.md'), todo: 'Save it as UTF-8 text, then press Sync now.' });
        put('.mcp.json', '{ not json');
        const claude = (await config()).find((r) => r.label.includes('.mcp.json'));
        expect(claude).toMatchObject({ ok: false, error: 'Genie could not read it, so it left it as it is.', todo: 'Correct what is in it, then press Sync now.' });
    });

    it('an error nobody put into words is said in plain ones, and the log keeps it', async () => {
        const raw = () => Object.assign(new Error("EEXIST: file already exists, mkdir '/w/orbit/.x'"), { code: 'EEXIST' });
        const log = vi.spyOn(console, 'error');
        const [f] = (await health.run(ws, [{ step: 'protocol', run: () => Promise.reject(raw()) }])).failed;
        expect(f).toEqual({ step: 'protocol', error: 'Genie could not write it.', todo: 'Press Sync now to try again.' });
        expect(log.mock.calls.flat().join('\n')).toContain('EEXIST: file already exists');
        const targets = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, write: () => (id === 'b' ? Promise.reject(raw()) : Promise.resolve()) }));
        expect((await configSync(targets, {}))[1]).toEqual({ id: 'b', label: 'b', ok: false, error: 'Genie could not write it.', todo: 'Press Sync now to try again.' });
    });

    it('put right, the next sync writes it and the card has nothing more to say', async () => {
        put('.claude', 'mine\n');
        await docs();
        rmSync(at('.claude'));
        await docs();
        expect([failed(), existsSync(at('.claude/skills/genie/SKILL.md'))]).toEqual([{}, true]);
    });
});

describe('the card', () => {
    let root: Root, box: HTMLElement;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
    afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });

    const W = '/home/you/projects/cloud-chronicles-bookshop-and-its-storefront';
    const BASE: WorkspaceOpsProps = { asleep: false, agentCount: 1, removePreview: false, lastOutcome: null,
        onHibernate: () => {}, onWake: () => {}, onPreviewRemove: () => {}, onConfirmRemove: () => {}, onCancelRemove: () => {} };
    const STEP: TrustStepView = { workspaceId: 'orbit', list: { sites: [], hooks: [], servers: [], gitKeys: [], approvals: [] } } as never;
    const draw = (report: AgentFilesReport | null, trust?: { step: TrustStepView; onTrust?: () => Promise<ActOutcome | unknown> }, id = 'orbit') => act(async () => {
        root.render(<Workspace view="settings" workspace={{ id, name: id, path: W }} terminals={NO_TERMINALS} ops={{ ...BASE, agentFiles: { report, results: null, problem: null, onSync: () => {} } }}
            {...(trust ? { trustStep: trust.step, ...(trust.onTrust ? { onTrust: trust.onTrust } : {}) } : {})} />);
    });
    const card = () => box.querySelector<HTMLElement>('[data-ws-agent-files]')!;
    const mine = () => card().querySelector<HTMLButtonElement>('[data-action="trust-workspace-from-files"]');
    const above = () => box.querySelector<HTMLButtonElement>('[data-trust-step] [data-action="trust-workspace"]');

    it('of a workspace that is not trusted has the Trust button itself, and it is the one above: one press for both', async () => {
        const answers: Array<(o: ActOutcome) => void> = [];
        const onTrust = vi.fn(() => new Promise<ActOutcome>((done) => { answers.push(done); }));
        await draw(null, { step: STEP, onTrust });
        expect(card().textContent).toContain('this workspace is not trusted');
        expect([mine()?.textContent, mine()?.disabled]).toEqual(['Trust this workspace', false]);
        await act(async () => { mine()!.click(); mine()!.click(); });
        expect([mine()!.disabled, above()!.disabled]).toEqual([true, true]);
        await act(async () => { above()!.click(); });
        expect(onTrust).toHaveBeenCalledTimes(1);
        await act(async () => { answers[0]!({ ok: false, reason: 'The list changed meanwhile.' } as ActOutcome); });
        // Refused: said beside each, and each can be pressed again.
        expect(card().querySelector('[role="alert"]')?.textContent).toContain('The list changed meanwhile.');
        expect(box.querySelector('[data-trust-step] [role="alert"]')?.textContent).toContain('The list changed meanwhile.');
        await act(async () => { mine()!.click(); });
        expect(onTrust).toHaveBeenCalledTimes(2);
        // What was refused of this one is not said of the next.
        await draw(null, { step: { ...STEP, workspaceId: 'cargo' }, onTrust }, 'cargo');
        expect([card().querySelector('[role="alert"]'), mine()!.disabled]).toEqual([null, false]);
    });

    it('has none where this window may not trust, nor where it is trusted', async () => {
        await draw(null, { step: STEP });
        expect(mine()).toBeNull();
        await draw({ workspacePath: W, at: Date.now(), source: 'start', changed: [], failed: [] });
        expect(mine()).toBeNull();
    });

    it('says of a file that was not written why, what to do and where, and no system’s words', async () => {
        const path = `${W}/.claude`;
        await draw({ workspacePath: W, at: Date.now(), source: 'you', changed: [], failed: [
            { step: 'skills', error: 'SKILL.md could not be written because “.claude” is a file where a folder has to be.', path, todo: 'Rename or move that file, then press Sync now.' }] });
        const row = card().querySelector('[data-agent-file="skills"]')!;
        expect(row.querySelector('[data-agent-file-why]')?.textContent).toBe('SKILL.md could not be written because “.claude” is a file where a folder has to be.');
        expect(row.querySelector('[data-agent-file-todo]')?.textContent).toBe('Rename or move that file, then press Sync now.');
        expect(row.querySelector('[data-agent-file-path]')?.textContent).toBe(path);
        expect(card().textContent).not.toMatch(RAW);
    });
});
