/**
 * THE REAL CLAUDE CODE UNDER GENIE, ON A TEST MACHINE (Tynn #1324). For the checks a stand-in cannot make: a real model answers.
 *
 * A machine whose job asked for it holds a token that lives two hours, in a file only its user can read. Genie gives a CLI no
 * credential of its environment, on purpose, and that stays as it is: what Genie is pointed at (GENIE2_CLAUDE_BINARY, as a person's
 * own install elsewhere is) is a few lines of shell that read that file at each start and then BECOME the real program (`exec`: the
 * same process, so a stop or a signal reaches it). The token is in no file this writes, and in no environment but the real program's.
 * With `record`, a folder, what each start of it wrote out is kept there too, a file a start: a review's session keeps none of its own.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';

/** Where a job's machine keeps it. The user's own home, whatever HOME a row gives the app. */
export const TOKEN_FILE = join(userInfo().homedir, '.config', 'genie-test', 'claude-token');
/** The cheapest that answers: these checks ask whether a model answers, not how well. */
export const MODEL = 'claude-haiku-5-5';

const quoted = (path) => `'${path.replaceAll("'", `'"'"'`)}'`;

/** Writes the program to point Genie at, `file`, and gives its path. */
export function writeRealClaude({ file, program, tokenFile = TOKEN_FILE, model = MODEL, record = null }) {
    writeFileSync(file, `#!${record === null ? '/bin/sh' : '/usr/bin/env bash'}
token="$(cat ${quoted(tokenFile)} 2>/dev/null)"
if [ -z "$token" ]; then echo 'no Claude token on this test machine: a job gets one by asking for it (claude=1)' >&2; exit 78; fi
ANTHROPIC_AUTH_TOKEN="$token" ANTHROPIC_MODEL=${quoted(model)} DISABLE_AUTOUPDATER=1 exec ${quoted(program)} "$@"${record === null ? '' : ` > >(unset token ANTHROPIC_AUTH_TOKEN; exec tee ${quoted(record)}/"$$.jsonl")`}
`);
    chmodSync(file, 0o755);
    return file;
}

/** The published Claude Code, installed into `dir` and nowhere on PATH; gives the program's path. */
export function installClaude(dir) {
    const got = spawnSync('npm', ['install', '--prefix', dir, '--no-audit', '--no-fund', '@anthropic-ai/claude-code'], { encoding: 'utf8', timeout: 300_000 });
    if (got.status !== 0) throw new Error(`Claude Code was not installed: ${String(got.stderr).slice(-400)}`);
    return join(dir, 'node_modules', '.bin', 'claude');
}
