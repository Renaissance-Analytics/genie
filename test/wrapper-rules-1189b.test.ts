import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { followChoiceOf, leftBehind } from '../src/core/account-settings-follow.js';
import { applyClaudeFollow, findClaudeSettings, mayAllow } from '../src/main/claude-settings-follow.js';

/**
 * AN ALLOW RULE FOR A PROGRAM THAT RUNS ANOTHER ONE (Tynn #1189). Measured (Claude Code 2.1.356, run 1223-005228-50bf54): a deny rule for
 * `curl` also stops `timeout 5 curl …`, and without it an allow rule for `timeout` alone runs that. So where the deny rule stays behind,
 * such an allow rule stays too, and one that cannot get to `curl` follows. `sudo` the same (run 1223-015519-615fa4).
 */
const DENY = 'Bash(curl -u me:pw *)';
/** Each may run what DENY names. */
const REACH = [
    'timeout *', 'timeout:*', 'timeout 5 *', 'timeout 5*', 'timeout -k 1 5 *', 'timeout --signal=KILL 5 *', 'timeout 5 cur*', 'timeout 5 curl *', 'time *', 'time -p *', 'nice *', 'nice -n 5 *', 'nice -5 *', 'nohup *', 'stdbuf -o0 *', 'stdbuf -o 0 *', 'stdbuf *',
    'xargs *', 'xargs -n 1 *', 'xargs -I {} *', 'xargs -0 -P4 *', 'env *', 'env A=1 *', 'env -i A=1 *', 'env -u B *', 'env -S *', 'command *', 'command -p *', 'A=1 *', 'A=1 B=2 *', 'A=*',
    'timeout 5 env *', 'timeout 5 env curl *', 'env A=1 timeout 5 *', 'nice nohup *', 'A=1 timeout 5 cur*', 'time timeout 5 nice -n 5 cur*', '/usr/bin/timeout *', 'time*', 'ti*', 'xar*',
    'sudo *', 'sudo:*', 'sudo -n *', 'sudo -u root *', 'sudo -u root cur*', 'sudo --user root cur*', 'sudo A=1 *', 'sudo timeout 5 *', 'timeout 5 sudo cur*', 'sud*',
    // Short options in one word: the last one may take the next word, and one before it takes the rest of its own.
    'sudo -nu root *', 'sudo -nu root cur*', 'sudo -uroot *', 'sudo -nuroot cur*', 'xargs -0n 1 *', 'xargs -0n1 cur*', 'timeout -vk 1 5 *', 'timeout -vk1 5 cur*', 'env -iu B cur*', 'env -iS *', 'env -iS npm',
    // Its value only ever comes with it, so the next word is the command.
    'xargs --replace curl -u me:pw http://host', 'xargs -i cur*',
    // Options Genie does not know: it cannot tell where the command is.
    'sudo -nZ x npm *', 'sudo --new-option x npm *', 'timeout --sig KILL 5 npm *',
    // A program Genie does not know, with the denied one named behind it.
    'doas curl *', 'nice doas curl *',
];
/** Each names something else, or runs nothing. */
const ELSEWHERE = [
    'timeout 5 npm test', 'timeout 5 npm *', 'timeout 5 npm run *', 'timeout -k 1 5 npm *', 'time npm *', 'nice -n 5 make *', 'nohup node *', 'stdbuf -o0 grep *', 'xargs rm *', 'xargs -n 1 echo *', 'xargs -I {} cp {} *', 'env', 'env npm *', 'env A=1 npm *', 'A=1 npm *', 'NODE_ENV=test npm test',
    'command -v *', 'command -V *', 'command ls *', 'timeout 5 env npm *', 'env A=1 timeout 5 npm test', 'timeout 5', 'timeout --help', 'git *', 'npm *', 'timeouts *', 'environment *', 'timeout 5 curlie *', 'timeout 5 curl-config *',
    'sudo npm *', 'sudo -u root npm *', 'sudo -n timeout 5 npm test',
    'sudo -nu root npm *', 'sudo -uroot npm *', 'sudo -nuroot npm *', 'sudo -E npm *', 'xargs -0n 1 echo *', 'xargs -0n1 echo *', 'xargs -0I {} cp {} *', 'xargs -i cp {} *', 'xargs --replace cp {} *', 'xargs -i npm *', 'xargs --replace npm *', 'timeout -vk 1 5 npm *', 'timeout -vk1 5 npm *', 'env -iu B npm *', 'nice -n5 make *', 'nice -5 make *', 'command -pv *',
    // Measured: main's deny rule does not stop these, so nothing is lost without it.
    'sh -c *', 'bash -c *', 'npx *', 'npx -y *',
    // Measured: Claude Code does not run what is behind these on an allow rule for them alone.
    'find *', 'watch *',
];

describe('whether an allow rule may run what a deny rule that stayed behind names', () => {
    it.each(REACH)('may: %s', (says) => { expect(mayAllow(`Bash(${says})`, DENY)).toBe(true); });
    it.each(ELSEWHERE)('may not: %s', (says) => { expect(mayAllow(`Bash(${says})`, DENY)).toBe(false); });
    it('a deny rule for a wrapped command, too', () => {
        for (const says of ['nice timeout *', 'nice timeout 5 *', 'nice timeout 5 curl *', 'A=1 *']) expect(mayAllow(`Bash(${says})`, 'Bash(timeout 5 curl -u me:pw *)'), says).toBe(true);
        for (const says of ['nice timeout 9 npm *', 'nice npm *']) expect(mayAllow(`Bash(${says})`, 'Bash(timeout 5 curl -u me:pw *)'), says).toBe(false);
    });
});

describe('what reaches the account', () => {
    let root: string, main: string, dir: string;
    beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'wrapper-1189-')); main = join(root, '.claude'); dir = join(root, 'account'); mkdirSync(main); mkdirSync(dir); });
    afterEach(() => { rmSync(root, { recursive: true, force: true }); });
    const parts = followChoiceOf(undefined, 'claude').parts;
    const follow = (permissions: Record<string, unknown>) => { writeFileSync(join(main, 'settings.json'), JSON.stringify({ permissions })); applyClaudeFollow({ main, dir, parts }); return (JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { permissions: unknown }).permissions; };
    const allow = ['Bash(timeout *)', 'Bash(timeout 5 npm test)', 'Bash(env *)', 'Bash(command -v *)'];
    it.each(['deny', 'ask'])('a %s rule with a password stays, and the wrappers with it; it is said how many', (list) => {
        expect(follow({ allow, [list]: [DENY] })).toEqual({ allow: ['Bash(timeout 5 npm test)', 'Bash(command -v *)'] });
        expect(leftBehind({ choice: { mode: 'same', parts }, found: findClaudeSettings(main), main: 'Main', on: 'Weekly' })!.words).toContain('2 allow rules that would run it unasked stayed too.');
    });
    it('with a deny rule that follows, every wrapper rule follows', () => {
        expect(follow({ allow, deny: ['Bash(curl *)'] })).toEqual({ allow, deny: ['Bash(curl *)'] });
    });
});
