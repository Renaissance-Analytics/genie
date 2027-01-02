import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import * as ops from '../src/main/workspace-ops-host.js';

/**
 * P7.3b — A RESTART IS A START TOO (Tynn #419). A workspace whose folder is gone starts nothing: `startRefusal` holds that
 * for every start a person or a flow asks for. genie-host has one more start that does not go through it: `trustRestart`
 * (a workspace's trust verdict changed, or a sign-in landed, while its agent ran): stop, then start on the same
 * conversation. In a missing workspace that stopped a running agent and then started it in a folder that is not there.
 * It is refused BEFORE the stop, in the same words, and the agent is left as it was.
 */

interface WithMissing { missingFolderRefusal(missing: { pathIfMissing(workspaceId: string): string | null } | undefined, record: { workspaceId: string; name: string }, registry: { nameOf(id: string): string }): string | null }
const missingFolderRefusal = (ops as unknown as WithMissing).missingFolderRefusal;
const record = agentRecord({ id: mintAgentId(), workspaceId: 'ws-gone', provider: 'claude', name: 'builder' });
const missing = { pathIfMissing: (id: string): string | null => (id === 'ws-gone' ? '/mnt/drive/ws-gone' : null) };
const registry = { workspace: (id: string) => ({ id }), nameOf: (id: string) => `Name of ${id}` };

describe('the refusal for a workspace whose folder is gone, on its own', () => {
    it('says the workspace, the folder and the agent; nothing for a workspace that is there, or where no such flag is kept', () => {
        expect(missingFolderRefusal(missing, record, registry)).toBe('Name of ws-gone\'s folder is not there (/mnt/drive/ws-gone): locate it from the Dashboard before starting builder');
        // CONTROL: the same agent in a workspace that is there.
        expect(missingFolderRefusal(missing, { ...record, workspaceId: 'ws-here' }, registry)).toBeNull();
        expect(missingFolderRefusal(undefined, record, registry)).toBeNull();
    });

    it('is the one startRefusal gives: one sentence, one place', () => {
        expect(ops.startRefusal({ registry, missing } as never, record)).toBe(missingFolderRefusal(missing, record, registry));
    });
});

describe('wired: trustRestart refuses before it stops anything', () => {
    // The working tree's line ends are the machine's (CRLF on Windows): read as LF.
    const read = (path: string) => readFileSync(path, 'utf8').split(String.fromCharCode(13)).join('');
    const src = read('src/main/genie-host.ts'), own = read('src/main/trust-restart.ts');
    const start = own.indexOf('export const trustRestart = ');
    const body = own.slice(start, own.indexOf('\n};\n', start));

    it('CONTROL: the slice is the function, and it does stop and start', () => {
        expect(start).toBeGreaterThan(0);
        expect(body).toContain('host.stop(id, { again: true })');
        // By the one start that asks Tynn first (main/agent-start.ts, Tynn #1277).
        expect(body).toMatch(/const started = await ports\.start\(record, /);
        expect(src).toMatch(/trustRestartOf\(\{[\s\S]{0,240}start: \(record, how\) => startAgent\(record, /);
        expect(src).toMatch(/agentStart\(\{\s*start: \(record, cwd, how\) => comesBack\.startedHere\(record\.id, how\?\.why, \(\) => host\.start\(record, cwd, how\)\)/);
        expect(body, 'nothing is started, or asked of Tynn, before the refusal').not.toMatch(/ports\.start\([\s\S]*folderGone/);
    });

    it('asks for the missing-folder refusal with this host’s flag, and returns it, before host.stop', () => {
        expect(src).toMatch(/trustRestartOf\(\{[\s\S]{0,120}folderGone: \(record\) => missingFolderRefusal\(missingWorkspaces, record, hostRegistry\)/);
        const asked = body.indexOf('ports.folderGone(record)');
        expect(asked).toBeGreaterThan(0);
        expect(asked).toBeLessThan(body.indexOf('host.stop(id, { again: true })'));
        expect(body.slice(asked, body.indexOf('host.stop(id, { again: true })'))).toMatch(/return \{ ok: false, reason: \w+ \}/);
    });
});
