import { describe, expect, it } from 'vitest';
import { maskCommand } from '../src/core/command-mask.js';
import { secretIn } from '../src/core/secret-scan.js';

/** Tynn #1439: a command line is shown to find what is burning the computer. No secret in it leaves the host. Every value here is made up. */
const MADE_UP = 'Zq7Rt2Lm9Xv4Bn8Kc3Wd';

describe('a secret in a command line', () => {
    const HIDDEN: Array<[what: string, command: string]> = [
        ['an option with =', `tool --token=${MADE_UP} run`],
        ['an option and its value', `tool --api-key ${MADE_UP} run`],
        ['in quotes', `tool --password "${MADE_UP}" run`],
        ['a short password', 'tool --password abc run --passphrase=x1'],
        ['set for one command', `DB_PASSWORD=${MADE_UP} php artisan migrate`],
        ['set by cmd', `cmd /c "set APP_KEY=${MADE_UP}&& php artisan"`],
        ['set by PowerShell', `powershell -c "$env:MY_SECRET='${MADE_UP}'; node x"`],
        ['curl\'s user', `curl -u someone:${MADE_UP} https://example.test`],
        ['curl\'s long form of it', `curl --user=someone:${MADE_UP} https://example.test`],
        ['a header', `curl -H "Authorization: Bearer ${MADE_UP}" https://example.test`],
        ['a header by another name', `curl -H "X-Api-Key: ${MADE_UP}" https://example.test`],
        ['in an address', `git clone https://someone:${MADE_UP}@example.test/x.git`],
        ['in an address\'s query', `curl https://example.test/x?access_token=${MADE_UP}&y=1`],
        ['mysql\'s, with no space', `mysql -uroot -p${MADE_UP} shop`],
        ['redis-cli\'s', `redis-cli -a ${MADE_UP} ping`],
        ['sshpass\'s', `sshpass -p ${MADE_UP} ssh host`],
        ['docker\'s environment', `docker run -e REDIS_PASSWORD=${MADE_UP} redis`],
        ['a long value nobody types', `tool run ${MADE_UP}${MADE_UP}`],
    ];
    it.each(HIDDEN)('%s: hidden, and the rest can still be read', (_what, command) => {
        const shown = maskCommand(command);
        expect(shown).not.toContain(MADE_UP);
        expect(shown).not.toMatch(/\babc\b|x1/);
        expect(shown).toContain('[hidden]');
        expect(shown.split(/[\s"]/)[0]).toBe(/^DB_/.test(command) ? 'DB_PASSWORD=[hidden]' : command.split(' ')[0]);
        expect(secretIn(shown)).toBeNull();
    });
    it('a value of the workspace\'s env is hidden wherever it stands', () => {
        expect(maskCommand('tool plainlooking-value go', [['SERVICE_TOKEN', 'plainlooking-value']])).toBe('tool [hidden] go');
    });
    it('what is still recognised as a secret after that hides everything but the program', () => {
        const shown = maskCommand(`"C:/Program Files/x/tool.exe" "a -----BEGIN PRIVATE KEY----- b"`);
        expect(shown).toBe('"C:/Program Files/x/tool.exe" [hidden]');
    });
});

describe('what is no secret stays as it is', () => {
    it.each([
        'node node_modules/vitest/vitest.mjs run test/keys.test.ts',
        'git -c core.quotepath=off status --porcelain=v2 --branch',
        'claude --print --output-format stream-json --resume 1ebac9f2-80c8-4b0f-8783-bf72790738cc',
        'git show 086d18b49c1ffbd90d3b1a26a9d2ad6e3a0b7f11 --stat',
        'php -d memory_limit=512M artisan test --filter=TokenTest',
        '/usr/lib/electron/electron --type=renderer --user-data-dir=/home/someone/.config/genie',
        'mkdir -p /srv/app/storage/framework/cache',
        'cp -a build dist',
    ])('%s', (command) => { expect(maskCommand(command)).toBe(command); });
    it('a very long command is cut, after it was hidden and not before', () => {
        const shown = maskCommand(`tool ${'x '.repeat(400)}--token ${MADE_UP}`);
        expect(shown.length).toBeLessThanOrEqual(401);
        expect(shown.endsWith('…')).toBe(true);
        expect(maskCommand(`tool ${'y '.repeat(190)}--token ${MADE_UP}`)).not.toContain(MADE_UP.slice(0, 5));
    });
});
