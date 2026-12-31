#!/usr/bin/env node
/**
 * GENIE KNOWS EVERY TOOL OF THE NEWEST CLAUDE CODE (Tynn #1523, #1192). A test machine only: it installs the newest published Claude Code
 * into a folder of its own and has test/live/claude-tools.live.ts read the tools it starts with. No sign-in, nothing sent to a provider.
 *
 *   node scripts/claude-tools-newest.mjs
 *
 * Red names the tool: it goes into src/core/claude-tools.ts, in the list it belongs to.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installClaude } from './real-claude.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this installs a program; a test machine only'); process.exit(2); }
const program = installClaude(mkdtempSync(join(tmpdir(), 'claude-newest-')));
const read = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'test/live/claude-tools.live.ts', program], { stdio: ['ignore', 'inherit', 'inherit'], timeout: 120_000 });
console.log(`${read.status === 0 ? 'PASS' : 'FAIL'} newest-claude-code every tool it starts with is one Genie knows`);
console.log(`CLAUDE_TOOLS_RESULT code=${read.status ?? 1}`);
process.exit(read.status ?? 1);
