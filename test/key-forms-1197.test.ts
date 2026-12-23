import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { followChoiceOf, mayHoldKey } from '../src/core/account-settings-follow.js';
import { applyClaudeFollow, mayAllow } from '../src/main/claude-settings-follow.js';

/**
 * MORE RULES THAT ARE RECOGNISED (Tynn #1197): commands with a password in them, and allow rules that can run what a deny rule that
 * stayed behind names. Beside each form are ordinary rules like it, which must still follow: one held back wrongly is a setting lost.
 */
const FORMS: Readonly<Record<string, { readonly stays: readonly string[]; readonly follows: readonly string[] }>> = {
    'WP-CLI': {
        stays: ['wp config create --dbname=app --dbuser=me --dbpass=x', 'wp config create --dbpass x', 'wp user create me me@example.invalid --user_pass=x', 'wp user update 1 --user_pass=x --skip-email', 'php wp-cli.phar user update 1 --user_pass=x'],
        follows: ['wp config create --dbname=app --dbuser=me --dbpass=$PW', 'wp config create --dbname=app --dbuser=me --prompt=dbpass', 'wp user create me me@example.invalid --prompt=user_pass', 'wp user update 1 --user_pass="$PW"', 'wp user list --fields=user_login', 'encode --multi_pass=2 a.mp4', 'tool --bypass=x', 'tool --user_passes=3', 'wp config create --dbpass --skip-check'],
    },
    SQL: {
        stays: [
            `mysql -e "CREATE USER me IDENTIFIED BY 'x'"`, `mysql -e 'ALTER USER me IDENTIFIED BY "x"'`, `mysql -e "GRANT ALL ON app.* TO me IDENTIFIED BY 'x'"`, `mysql -e "ALTER USER me IDENTIFIED WITH caching_sha2_password BY 'x'"`, `mysql -e "create user me identified by 'x y;z'"`,
            `psql -c "ALTER USER me PASSWORD 'x'"`, `psql -c "ALTER USER me WITH PASSWORD 'x'"`, `psql -c "create role me login encrypted password 'x'"`, `sqlcmd -Q "CREATE LOGIN me WITH PASSWORD = 'x'"`, `mysql -e "SET PASSWORD FOR me = PASSWORD('x')"`, `psql --command="ALTER ROLE me PASSWORD 'x'"`,
            `psql -c 'ALTER USER me PASSWORD '\\''x'\\'''`,
            // Still in single quotes, so the shell passes the dollar on: typed out, not a variable.
            `psql -c 'ALTER USER me PASSWORD '\\''$PW'\\'''`,
            `psql -c "ALTER USER me PASSWORD \\"x\\""`, `echo "ALTER ROLE me PASSWORD 'x'" | psql`, `bash -c "mysql -e \\"CREATE USER me IDENTIFIED BY 'x'\\""`,
            `mysql -e "CREATE USER a IDENTIFIED BY ''; CREATE USER b IDENTIFIED BY 'x'"`, `mysql <<EOF\nCREATE USER me IDENTIFIED BY 'x';\nEOF`, `psql <<-'SQL'\nALTER USER me PASSWORD 'x';\nSQL`,
        ],
        follows: [
            `mysql -e "CREATE USER me IDENTIFIED BY '$PW'"`, `mysql -e "CREATE USER me IDENTIFIED BY ''"`, `psql -c "ALTER USER me PASSWORD '\${PW}'"`, `psql -c 'ALTER USER me PASSWORD '\\'"$PW"\\'`, `psql -c "ALTER USER me PASSWORD NULL"`, `psql -c "ALTER USER me PASSWORD '<password>'"`, `psql -c "ALTER USER me PASSWORD :'pw'"`,
            `mysql -e "ALTER USER me PASSWORD EXPIRE"`, `psql -c "SELECT id FROM users WHERE name = 'x'"`, `psql -c "CREATE USER me"`, `psql -c "GRANT ALL ON app TO me"`, `git commit -m "Users are identified by 'id' now"`, `grep -rn "password 'x'" src`, `git commit -m "Let people create users"`,
            `mysql <<EOF\nCREATE USER me IDENTIFIED BY '$PW';\nEOF`, `psql <<EOF\nSELECT 'password';\nEOF`,
        ],
    },
    Composer: {
        stays: ['composer config http-basic.example.org me x', 'composer config --global http-basic.example.org me x', 'composer global config --auth http-basic.example.org me x', 'composer config http-basic.example.org me x --no-interaction', 'php composer.phar config http-basic.example.org me x', 'composer config bearer.example.org x', 'composer config gitlab-token.example.org x'],
        follows: ['composer config http-basic.example.org', 'composer config http-basic.example.org me', 'composer config http-basic.example.org me --global', 'composer config http-basic.example.org me $PW', 'composer config --unset http-basic.example.org', 'composer config bearer.example.org $TOKEN', 'composer config platform.php 8.2', 'composer config repositories.app composer https://example.org', 'composer config --list', 'composer require bearer.app/example 1.2'],
    },
    'a cookie in a header': {
        stays: ['curl -H "Cookie: sid=x" https://host', "curl -H 'Cookie: sid=x' https://host", 'curl -sH "cookie:sid=x" https://host', 'curl -H"Cookie: sid=x" https://host', 'curl --header "Cookie: sid=x" https://host', 'curl --proxy-header "Cookie: sid=x" https://host', 'curl -H "Accept: text/html" -H "Cookie: lang=$L; sid=x" https://host'],
        follows: ['curl -H "Cookie: sid=$SID" https://host', 'curl -H "Cookie: $COOKIE" https://host', 'curl -H "Cookie: a=$A; b=${B}" https://host', 'curl -H "Cookie:" https://host', 'curl -H "Accept: application/json" https://host', 'curl -H "Accept: text/html;level=1" https://host', 'curl -H "X-Cookie-Policy: mode=strict" https://host', 'curl -H @headers.txt https://host', 'curl -o cookie:a=b https://host', 'grep -H "Cookie: sid=x" a.log'],
    },
    'an auth key': {
        stays: ['tailscale up --authkey x', 'tailscale up --authkey=x', 'tailscale up --auth-key x', 'tailscale up --auth-key=x --ssh', 'sudo tailscale up -authkey x'],
        follows: ['tailscale up --authkey $TS_KEY', 'tailscale up --authkey=$TS_KEY', 'tailscale up --authkey file:/run/key', 'tailscale up --authkey', 'tailscale up --ssh', 'git log --author me', 'tool --authkeys-file keys.txt', 'tool --auth-key-id 7', 'tool --auth basic'],
    },
};

describe.each(Object.entries(FORMS))('a password in a command: %s', (_form, { stays, follows }) => {
    it.each(stays)('stays: %s', (command) => {
        for (const text of [command, `Bash(${command})`, `Bash(${command}:*)`]) expect(mayHoldKey(text), text).toBe(true);
    });
    it.each(follows)('follows: %s', (command) => {
        for (const text of [command, `Bash(${command})`, `Bash(${command}:*)`, `Bash(${command} *)`]) expect(mayHoldKey(text), text).toBe(false);
    });
});

it('a long line does not hold Genie up', () => {
    const start = Date.now();
    for (const line of [`"${'create user '.repeat(660)}"`, `"${'grant '.repeat(1_300)}"`, `"create user ${"password '".repeat(880)}"`, `"create user password${' '.repeat(7_900)}"`, `"create user ${'identified with '.repeat(490)}"`, '<<'.repeat(3_900), `curl -H "Cookie: ${'a=;'.repeat(2_600)}"`]) mayHoldKey(line);
    for (const says of [`A="${'x '.repeat(1_900)}`, 'A="x" '.repeat(650), '\\'.repeat(3_900), 'setsid '.repeat(570)]) mayAllow(`Bash(${says})`, 'Bash(curl -u me:pw *)');
    expect(Date.now() - start).toBeLessThan(5_000);
});

/** What the deny rule that stayed behind stops. */
const DENY = 'Bash(curl -u me:pw *)';
const RULES: Readonly<Record<string, { readonly held: readonly string[]; readonly follows: readonly string[] }>> = {
    'a quote or a backslash before the command': {
        held: [
            'A="x y" *', "A='x y' *", 'A=x\\ y *', 'A="x y" cur*', 'A="x y" curl *', 'A="x \\" y" *', 'A="x y" B="z w" *', 'env A="x y" *', 'env A="x y" cur*', 'sudo -p "my prompt" *', "sudo -p 'my prompt' cur*", 'sudo --prompt="my prompt" *', 'time -f "%e s" *', 'A="x y" timeout 5 *',
            // The command itself, or an option, written with them.
            '\\curl *', '"curl" *', "nice 'curl' *", 'sudo "-u" root *', '"timeout" 5 *',
            // Not closed, so nobody can say where the command is.
            'A="x y *', 'env A="x *',
        ],
        follows: ['A="x y" npm *', "A='x y' npm test", 'A=x\\ y npm *', 'env A="x y" npm *', 'sudo -p "my prompt" npm *', 'sudo --prompt="my prompt" npm *', 'time -f "%e s" make *', 'A="x y" timeout 5 npm *', '\\npm *', '"npm" *', 'npm run "my task" *', 'git commit -m "x *', 'echo "x y" *', 'A="x y"', 'A="curlie x" npm *'],
    },
    'setsid, ionice, exec, builtin and doas': {
        held: [
            'setsid *', 'setsid:*', 'setsid -f *', 'setsid --fork --wait cur*', 'setsid -cfw *', '/usr/bin/setsid *', 'sets*',
            'ionice *', 'ionice -c 3 *', 'ionice -c3 *', 'ionice -c 2 -n 7 cur*', 'ionice --class idle *', 'ionice -t *', 'ioni*',
            'exec *', 'exec -a name *', 'exec -cl cur*', 'exe*', 'builtin *', 'builtin command *', 'builtin exec cur*', 'buil*',
            'doas *', 'doas -u root *', 'doas -n cur*', 'doas -nu root *', 'doa*', 'nice setsid *', 'doas ionice -c3 cur*', 'setsid env A=1 *',
            // An option Genie does not know.
            'setsid --new-option npm *', 'ionice -Z npm *', 'doas -Z npm *',
        ],
        follows: [
            'setsid npm *', 'setsid -f npm *', 'setsid --fork npm start', 'ionice -c 3 npm *', 'ionice -c3 make *', 'ionice --class=idle make *', 'ionice -p 123', 'ionice -p *', 'ionice --pid *', 'exec npm *', 'exec -a name node *', 'builtin cd *', 'builtin echo *', 'builtin command npm *',
            'doas npm *', 'doas -u root npm *', 'doas -nu root npm *', 'doas -L', 'nice setsid npm *', 'docker *', 'execute *', 'settings *', 'setsid', 'build *', 'setsid --help',
        ],
    },
};

describe.each(Object.entries(RULES))('an allow rule where a deny rule stayed behind: %s', (_form, { held, follows }) => {
    it.each(held)('is held back: %s', (says) => { expect(mayAllow(`Bash(${says})`, DENY)).toBe(true); });
    it.each(follows)('follows: %s', (says) => { expect(mayAllow(`Bash(${says})`, DENY)).toBe(false); });
});

it('what reaches the account: the ordinary ones, and every one when the deny rule follows', () => {
    const root = mkdtempSync(join(tmpdir(), 'key-forms-1197-')), main = join(root, '.claude'), dir = join(root, 'account');
    mkdirSync(main); mkdirSync(dir);
    try {
        const rules = (by: 'held' | 'follows') => Object.values(RULES).flatMap((r) => r[by]).map((says) => `Bash(${says})`), forms = (by: 'stays' | 'follows') => Object.values(FORMS).flatMap((f) => f[by]).map((c) => `Bash(${c})`);
        const follow = (deny: string) => {
            writeFileSync(join(main, 'settings.json'), JSON.stringify({ permissions: { allow: [...rules('held'), ...rules('follows'), ...forms('stays')], deny: [deny] } }));
            applyClaudeFollow({ main, dir, parts: followChoiceOf(undefined, 'claude').parts });
            return (JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { permissions: { allow: string[] } }).permissions.allow;
        };
        expect(follow(DENY)).toEqual(rules('follows'));
        expect(follow('Bash(curl *)')).toEqual([...rules('held'), ...rules('follows')]);
        writeFileSync(join(main, 'settings.json'), JSON.stringify({ permissions: { allow: forms('follows') } }));
        applyClaudeFollow({ main, dir, parts: followChoiceOf(undefined, 'claude').parts });
        expect((JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) as { permissions: { allow: string[] } }).permissions.allow.sort()).toEqual(forms('follows').sort());
    } finally { rmSync(root, { recursive: true, force: true }); }
});
