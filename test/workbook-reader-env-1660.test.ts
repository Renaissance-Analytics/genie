import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { READER_OPTIONS } from '../src/main/workbook-reads.js';

/**
 * WHAT ENVIRONMENT THE PROCESS THAT READS A WORKBOOK HAS (Tynn #1660), told by a real one: Electron starts it with the options
 * Genie gives, and it says its own `process.env`. What is passed says nothing about that. Only where a test may start Electron:
 * a test machine (its user is genie, as scripts/ci/linux.sh has it), or CI.
 */
const electron = createRequire(import.meta.url)('electron') as string;
const allowed = process.env.GENIE_TEST_MACHINE === '1' || userInfo().username === 'genie' || process.env.CI === 'true';

const APP = `
const { app, utilityProcess } = require('electron');
const { join } = require('node:path');
const told = (options) => new Promise((done) => {
    const child = utilityProcess.fork(join(__dirname, 'child.cjs'), [], options);
    let names = null;
    child.on('error', () => {});
    child.once('message', (said) => { names = said; });
    child.once('exit', (code) => { done({ names, code }); });
});
app.whenReady().then(async () => {
    const { env: _env, ...others } = JSON.parse(process.env.READER_OPTIONS);
    const reader = await told(JSON.parse(process.env.READER_OPTIONS)), control = await told(others);
    console.log('TOLD ' + JSON.stringify({ reader, control }));
    app.exit(0);
});
`;
const CHILD = "process.parentPort.postMessage(Object.keys(process.env)); setTimeout(() => { process.exit(0); }, 200);";

describe.runIf(allowed)('a real one', () => {
    it('has nothing of the environment of Genie', () => {
        const at = mkdtempSync(join(tmpdir(), 'genie-reader-env-'));
        try {
            writeFileSync(join(at, 'main.cjs'), APP); writeFileSync(join(at, 'child.cjs'), CHILD);
            const { ELECTRON_RUN_AS_NODE: _node, ...env } = process.env;
            const run = spawnSync(electron, ['--no-sandbox', ...(process.platform === 'linux' ? ['--ozone-platform=headless'] : []), `--user-data-dir=${join(at, 'profile')}`, join(at, 'main.cjs')], {
                encoding: 'utf8', timeout: 60_000, env: { ...env, GENIE_MARK_OF_THE_PARENT: 'here', READER_OPTIONS: JSON.stringify(READER_OPTIONS) },
            });
            const line = run.stdout.split(/\r?\n/).find((l) => l.startsWith('TOLD '));
            if (!line) throw new Error(`it told nothing: exit ${run.status} ${run.stderr.slice(-800)}`);
            console.log(line);
            const { reader, control } = JSON.parse(line.slice(5)) as Record<'reader' | 'control', { names: string[] | null; code: number }>;
            // CONTROL: started without `env`, it has Genie's.
            expect(control.names).toContain('GENIE_MARK_OF_THE_PARENT');
            expect(reader.code).toBe(0);
            const names = (reader.names ?? ['it said nothing']).map((name) => name.toUpperCase());
            expect(names).toContain('GENIE_PROCESS');
            expect(names).not.toContain('GENIE_MARK_OF_THE_PARENT');
            expect(names.filter((name) => ['PATH', 'HOME', 'USERPROFILE', 'READER_OPTIONS'].includes(name))).toEqual([]);
        } finally { rmSync(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    }, 90_000);
});
