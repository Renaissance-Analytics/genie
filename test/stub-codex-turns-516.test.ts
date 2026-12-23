import { CodexDriver } from '@particle-academy/prism-acp';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

/*
 * TYNN #516: a review of six steps asks one session six times. In the app rows that session is the stub Codex, and the real driver
 * takes the end of a turn once per turn id, as Codex gives each turn its own.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-stub-turns-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

it('the stub Codex ends every turn of one session, not only the first', async () => {
    await writeFile(join(dir, 'genie-stub-codex-reply'), JSON.stringify({ owner: process.pid, text: 'done' }));
    const ends: (string | null)[] = [], problems: string[] = [];
    const driver = new CodexDriver({
        cwd: dir, binary: process.execPath, binaryArgs: [resolve('scripts/stub-codex.mjs')],
        parentEnv: { ...process.env, CODEX_HOME: dir, TMPDIR: dir, TEMP: dir, TMP: dir },
    }, { onProtocolError: (problem) => { problems.push(problem); }, onTurnEnd: (outcome) => { ends.push(outcome.stopReason); } });
    try {
        driver.start();
        await driver.ready;
        for (const turn of [1, 2, 3]) {
            driver.prompt('Look.');
            for (let i = 0; i < 300 && ends.length < turn; i++) await new Promise((r) => setTimeout(r, 10));
            expect(ends, `turn ${turn}`).toEqual(Array.from({ length: turn }, () => 'end_turn'));
        }
        expect(problems).toEqual([]);
    } finally { await driver.stop({ graceMs: 0 }); }
});
