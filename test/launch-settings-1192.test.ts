import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { realDriverFor } from '../src/main/session-host.js';

/** TYNN #1192: what a real Claude launch passes, its settings file included, read by a program that stands in for the CLI. */
let dir = '';
const before = process.env['GENIE2_CLAUDE_BINARY'];
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genie-launch-settings-'));
    for (const d of ['ws', 'home', 'plugin']) mkdirSync(join(dir, d));
    writeFileSync(join(dir, 'prompt.md'), 'words');
    writeFileSync(join(dir, 'cli.cjs'), `const fs=require('fs'),a=process.argv.slice(2),s=a[a.indexOf('--settings')+1];const out=${JSON.stringify(join(dir, 'said.json'))};fs.writeFileSync(out+'.tmp',JSON.stringify({args:a,settings:JSON.parse(s.startsWith('{')?s:fs.readFileSync(s,'utf8'))}));fs.renameSync(out+'.tmp',out);process.stdin.resume();`);
    process.env['GENIE2_CLAUDE_BINARY'] = join(dir, 'cli.cjs');
});
afterEach(() => { if (before === undefined) delete process.env['GENIE2_CLAUDE_BINARY']; else process.env['GENIE2_CLAUDE_BINARY'] = before; rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const ID = '11111111-2222-4333-8444-555555555555';
const untrusted = () => ({ untrusted: { promptFile: join(dir, 'prompt.md'), pluginDir: join(dir, 'plugin') } });
async function launched(extras: object, resume: string | null = null) {
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'one' });
    const driver = realDriverFor(record, join(dir, 'ws'), resume, extras as never)!({ cwd: join(dir, 'ws'), ...(resume ? { resumeSessionId: resume } : {}), events: {} });
    driver.start();
    try {
        for (let i = 0; i < 500 && !existsSync(join(dir, 'said.json')); i++) await new Promise((r) => setTimeout(r, 20));
        return JSON.parse(readFileSync(join(dir, 'said.json'), 'utf8')) as { args: string[]; settings: { disableAllHooks?: unknown; hooks: { PreToolUse: unknown[] } } };
    } finally { await driver.stop?.({ graceMs: 0 }); }
}

it.each([
    ['a trusted workspace', null, () => ({})],
    ['an untrusted workspace', null, untrusted],
    ['an account of its own', null, () => ({ account: { id: 'x', provider: 'claude', legacy: false, configDir: join(dir, 'home') } })],
    ['a session that goes on', ID, () => ({})],
] as const)('the launch says whether hooks run: %s', async (_name, resume, extras) => {
    const { args, settings } = await launched(extras(), resume);
    // The control: a launch with a hook of Genie's in it, and the one that goes on is that one.
    expect([settings.hooks.PreToolUse.length, args.includes('--resume')]).toEqual([1, resume !== null]);
    expect(settings.disableAllHooks).toBe(false);
});

it('an untrusted workspace is launched with the person’s settings only, a trusted one with every source', async () => {
    const after = (args: string[]) => args.flatMap((a, i) => (a === '--setting-sources' ? [args[i + 1]] : a.startsWith('--setting-sources=') ? [a.slice(18)] : []));
    expect(after((await launched(untrusted())).args)).toEqual(['user']);
    rmSync(join(dir, 'said.json'));
    expect(after((await launched({})).args)).toEqual([]);
});
