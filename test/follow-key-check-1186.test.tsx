// @vitest-environment happy-dom
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { followChoiceOf, leftBehind, mayHoldKey, type AccountSettingsFollowView, type FollowPartId } from '../src/core/account-settings-follow.js';
import type { AccountRecord } from '../src/core/accounts.js';
import { SettingsFollow } from '../src/main/account-settings-follow-host.js';
import { applyClaudeFollow, findClaudeSettings } from '../src/main/claude-settings-follow.js';
import { AccountSettingsFollow } from '../src/renderer/components/AccountSettingsFollow.js';

/**
 * A PASSWORD TYPED AS A COMMAND'S OPTION STAYS WITH THE MAIN ACCOUNT, AND AN ORDINARY RULE FOLLOWS (Tynn #1186, issue #863). Also: a
 * deny rule that stays behind takes the allow rules that would run it with it and is said; shortcuts follow by allow-list.
 */
const SAME = followChoiceOf(undefined, 'claude').parts;
const HOOKS: readonly FollowPartId[] = [...SAME, 'hooks'];
const ID = `account_${'b'.repeat(32)}`;
let root: string, main: string, dir: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'follow-1186-')); main = join(root, '.claude'); dir = join(root, 'accounts', ID); mkdirSync(main, { recursive: true }); mkdirSync(dir, { recursive: true }); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const setMain = (value: unknown) => writeFileSync(join(main, 'settings.json'), JSON.stringify(value));
const mine = () => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
const apply = (parts: readonly FollowPartId[] = SAME) => applyClaudeFollow({ main, dir, parts });

/** Each has a password or key typed in it, the way that program takes one. */
const KEYED = [
    'curl -u me:pw https://host', 'curl -ume:pw https://host', 'curl -sSu me:pw https://host', 'curl -fsSL --user me:pw https://host', 'curl --user=me:pw https://host', "curl -u 'me:pw' https://host",
    'curl -U me:pw -x proxy:80 https://host', 'curl -x me:pw@proxy:80 https://host', 'curl --proxy-user me:pw https://host', 'curl -b sid=ab https://host', 'curl --oauth2-bearer ab https://host', 'curl --cert file.pem:pw https://host', '/usr/bin/curl -u me:pw https://host', 'curl.exe -u me:pw https://host',
    'mysql -pSECRET', 'mysql -u root -pSECRET app', 'mysqldump -uroot -pSECRET app', 'mariadb -pSECRET', 'mycli -p ab', 'docker exec db mysql -uroot -pSECRET', 'sudo mysql -pSECRET',
    'sshpass -p x ssh host', 'sshpass -px ssh host', 'sshpass -v -p x ssh host', 'redis-cli -a x ping', 'redis-cli -h host -a x ping', 'redis-cli -u redis://:pw@host', 'mongosh -u me -p x', 'mongodump -p x',
    'sqlcmd -S host -U sa -P x', 'ldapsearch -x -w x', 'ldapsearch -xw x', 'zip -P x a.zip b', 'zip -rP x a.zip b', 'unzip -P x a.zip', '7z a -pSECRET a.7z b', 'rar a -hpSECRET a.rar b', 'plink -pw x host',
    'docker login -u me -p x', 'docker login ghcr.io -u me -px', 'helm registry login -u me -p x host', 'az login --service-principal -u me -p x', 'skopeo copy --src-creds me:pw docker://a docker://b', 'http -a me:pw host', 'smbclient -U me%pw //host/share', 'lftp -u me,pw host',
    'openssl enc -aes-256-cbc -k x', 'openssl rsa -passin pass:x -in a.pem', 'keytool -list -storepass x', 'psexec -u me -p x cmd', 'net use Z: \\\\host\\share x /user:me', 'net user me x', 'cmdkey /add:host /user:me /pass:x', 'schtasks /create /ru me /rp x',
    'gh secret set NAME --body x', 'gh secret set NAME -b x', 'echo x | sudo -S make', 'echo me:x | chpasswd', "printf '%s' x | docker login -u me --password-stdin", 'htpasswd -nb me x', 'ssh-keygen -N x -f key', 'mosquitto_pub -u me -P x -t a',
    'ConvertTo-SecureString "x" -AsPlainText -Force', 'aws configure set aws_secret_access_key x', 'DB_PASS=x make', '$env:DB_PASS = "x"', 'tool --password x', 'tool --db-password=x', 'tool --adminPassword x', 'tool -password x', 'gpg --passphrase x -d a',
    'bash -c "curl -u me:pw https://host"', "ssh host 'mysql -pSECRET'", 'cd /a && curl -u me:pw https://host', 'x=`curl -u me:pw https://host`', "curl -u 'me:$pw' https://host", 'git clone https://abcdefghijklmnopqrst@host/a.git',
];
/** Ordinary rules, some with the same letters: every one must still follow. */
const PLAIN = [
    'mkdir -p build', 'git push -u origin main', 'docker run -p 8080:80 x', 'docker run -u 1000:1000 x', 'docker run --name mongo -p 27017:27017 x', 'docker run --name mysql -p3306:3306 x', 'docker compose -p app up', 'ssh -p 22 host', 'scp -P 22 a host:b',
    'mysql -u root -p app', 'mysql -h db -P 3306', 'mysql -p', 'mysql -p$MYSQL_ROOT -u root', 'sshpass -e ssh -p 2222 host', 'sshpass -f file ssh -p 2222 host', 'curl -u me https://host', 'curl -u me:$PW https://host', 'curl -u "me:${PW}" https://host', 'curl -u me: https://host', 'curl -fsSL https://x', 'curl -XPUT http://localhost:8080', 'curl --url http://localhost:3000', 'curl -b jar.txt https://host', 'curl -o out:put https://host',
    'docker login ghcr.io', 'docker login -u me --password-stdin', 'docker login -u me -p $PW', 'redis-cli -p 6379 ping', 'python -u app.py', 'cp -a a b', 'unzip -p a.zip', 'zip -r a.zip b', '7z x a.7z', 'pytest -p no:cacheprovider', 'npx playwright test -u', 'ps -p 1', 'psql -U me -h host --no-password app', 'psql -p 5432', 'mongosh --port 27017', 'mongosh -p',
    'openssl x509 -in a.pem -noout', 'openssl rsa -passin env:PW -in a.pem', 'net use', 'net user', 'net start spooler', 'gh secret list', 'gh pr create --body x', 'gh secret set NAME', 'echo x | sudo tee a', 'echo done | grep done', 'cat pw.txt | docker login -u me --password-stdin', 'echo $PW | docker login -u me --password-stdin', "ssh-keygen -N '' -f key",
    'skaffold dev', 'npm-check-updates', 'npm run test:e2e', 'aws s3 ls', 'aws configure list', 'git config user.name x', 'BYPASS=1 make', 'NODE_ENV=test npm test', 'make -j8', 'tar -xzf a.tgz', 'psexec -accepteula cmd', 'tool --password-file pw.txt', 'tool --password $PW',
];

describe('whether a rule may hold a key', () => {
    it.each(KEYED)('stays: %s', (command) => {
        expect(mayHoldKey(command)).toBe(true);
        expect(mayHoldKey(`Bash(${command})`)).toBe(true);
        expect(mayHoldKey(`Bash(${command}:*)`)).toBe(true);
    });
    it.each(PLAIN)('follows: %s', (command) => {
        expect(mayHoldKey(command)).toBe(false);
        expect(mayHoldKey(`Bash(${command})`)).toBe(false);
        expect(mayHoldKey(`Bash(${command}:*)`)).toBe(false);
        expect(mayHoldKey(`Bash(${command} *)`)).toBe(false);
    });
    it('a placeholder is no key, nor is a rule of another tool', () => {
        for (const rule of ['Bash(curl -u *:* https://host)', 'Bash(curl -u me:*)', 'Bash(mysql -p*)', 'Bash(sshpass -p *)', 'Bash(tool --password *)', 'Read(./secrets/**)', 'Read(~/.ssh/**)', 'WebFetch(domain:host)', 'mcp__mysql__query', 'Bash', 'Bash(*)']) expect(mayHoldKey(rule), rule).toBe(false);
    });
    it('a long line does not hold Genie up', () => {
        const start = Date.now();
        for (const line of ['-'.repeat(8_000), 'curl '.repeat(1_600), '"'.repeat(7_999), `--${'a-'.repeat(3_900)}`, '('.repeat(8_000), 'a'.repeat(8_000), '" '.repeat(4_000)]) mayHoldKey(line);
        expect(Date.now() - start).toBeLessThan(5_000);
        // Too long to check is not passed on.
        expect(mayHoldKey('true; '.repeat(2_000))).toBe(true);
    });
});

describe('what reaches the other account', () => {
    it('no rule, hook or status line with a password typed in it; every ordinary one', () => {
        const allow = PLAIN.map((c) => `Bash(${c})`);
        const hook = (command: string) => ({ type: 'command', command });
        setMain({ permissions: { allow: [...allow, ...KEYED.map((c) => `Bash(${c})`)] }, hooks: { Stop: [{ hooks: [hook('say done'), ...KEYED.map(hook)] }] }, statusLine: hook("curl -u 'me:pw' https://host") });
        apply(HOOKS);
        expect(mine().permissions).toEqual({ allow });
        expect(mine().hooks).toEqual({ Stop: [{ hooks: [hook('say done')] }] });
        expect(mine().statusLine).toBeUndefined();
        const found = findClaudeSettings(main);
        expect([found.keyedRules, found.keyedHooks]).toEqual([KEYED.length, KEYED.length + 1]);
    });
    it('one an older Genie passed on is taken away again', () => {
        const rule = 'Bash(curl -u me:pw https://host)';
        setMain({ permissions: { allow: ['Bash(git status)', rule] } });
        writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(git status)', rule] } }));
        writeFileSync(join(dir, '.genie-follow.json'), JSON.stringify({ values: {}, lists: { 'permissions/allow': ['Bash(git status)', rule] }, files: {}, plugins: {}, markets: {} }));
        apply();
        expect(mine()).toEqual({ permissions: { allow: ['Bash(git status)'] } });
        expect(readFileSync(join(dir, '.genie-follow.json'), 'utf8')).not.toContain('me:pw');
    });
});

describe('a deny rule that stays behind', () => {
    const DENY = 'Bash(curl -u me:pw *)';
    const permissions = {
        allow: ['Bash(curl *)', 'Bash(curl:*)', 'Bash(cur*)', 'Bash(timeout 5 curl *)', 'Bash(curl https://host/*)', 'Bash(git status)', 'Bash(curlie *)', 'Read(./src/**)', 'WebFetch(domain:host)'],
        deny: [DENY, 'Read(./.env)'], defaultMode: 'bypassPermissions',
    };
    it('its key is not copied, and neither is what would run the denied command unasked', () => {
        setMain({ permissions });
        apply();
        expect(mine().permissions).toEqual({ allow: ['Bash(curl https://host/*)', 'Bash(git status)', 'Bash(curlie *)', 'Read(./src/**)', 'WebFetch(domain:host)'], deny: ['Read(./.env)'] });
        expect(JSON.stringify(mine()) + readFileSync(join(dir, '.genie-follow.json'), 'utf8')).not.toContain('me:pw');
    });
    it('a whole tool allowed, or one denied from its first word on, is held back too', () => {
        setMain({ permissions: { allow: ['Bash', 'Read'], deny: [DENY] } }); apply();
        expect(mine().permissions).toEqual({ allow: ['Read'] });
        setMain({ permissions: { allow: ['Bash(git status)', 'Bash(npm test)', 'Read'], deny: ['Bash(* --password hunter2)'] } }); apply();
        expect(mine().permissions).toEqual({ allow: ['Read'] });
        setMain({ permissions: { allow: ['PowerShell(git status)', 'Bash(git status)'], deny: ['PowerShell(curl -u me:pw *)'] } }); apply();
        expect(mine().permissions).toEqual({ allow: ['Bash(git status)'] });
        setMain({ permissions: { allow: ['Read', 'Grep', 'Edit'], deny: ['Read(//a/token=abcdef/**)'] } }); apply();
        expect(mine().permissions).toEqual({ allow: ['Edit'] });
    });
    it('an ask rule the same; a mode that runs nothing unasked follows; with no such rule everything does', () => {
        setMain({ permissions: { allow: ['Bash(curl *)', 'Bash(git status)'], ask: [DENY], defaultMode: 'plan' } }); apply();
        expect(mine().permissions).toEqual({ allow: ['Bash(git status)'], defaultMode: 'plan' });
        setMain({ permissions: { ...permissions, deny: ['Read(./.env)'] } }); apply();
        expect(mine().permissions).toEqual({ ...permissions, deny: ['Read(./.env)'] });
    });
    it('rules held back and let go again are in main\'s order, after the account\'s own; none is lost or doubled', () => {
        const allow = ['Bash(curl *)', 'Bash(git status)', 'Bash(npm test)'];
        setMain({ permissions: { allow, deny: [DENY] } }); apply();
        writeFileSync(join(dir, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(git status)', 'Bash(own)', 'Bash(npm test)'] } }));
        setMain({ permissions: { allow } }); apply(); apply();
        expect(mine().permissions).toEqual({ allow: ['Bash(own)', ...allow] });
    });
    it('the person is told that it is a deny rule, and what stayed with it', () => {
        const said = (p: Record<string, unknown>) => { setMain({ permissions: p }); return leftBehind({ choice: { mode: 'same', parts: SAME }, found: findClaudeSettings(main), main: 'Main', on: 'Weekly' }); };
        expect(said(permissions)!.words).toBe('1 deny rule that may hold a key stayed with Main: nothing on Weekly stops what it denies. 4 allow rules and the permission mode that would run it unasked stayed too.');
        expect(said({ deny: [DENY, 'Bash(mysql -pSECRET)'] })!.words).toBe('2 deny rules that may hold a key stayed with Main: nothing on Weekly stops what they deny.');
        expect(said({ allow: ['Bash(curl *)'], ask: [DENY] })!.words).toBe('1 ask rule that may hold a key stayed with Main: nothing on Weekly asks first about what it names. 1 allow rule that would run it unasked stayed too.');
        expect(said({ allow: ['Bash(mysql -pSECRET)'], deny: [DENY] })!.words).toBe('1 permission rule that may hold a key stayed with Main, so agents on Weekly run without it. 1 deny rule that may hold a key stayed with Main: nothing on Weekly stops what it denies.');
        // Put away for an allow rule, it comes back when a deny rule stays too.
        expect(said({ allow: ['Bash(mysql -pSECRET)'], deny: [DENY] })!.key).not.toBe(said({ allow: ['Bash(mysql -pSECRET)'] })!.key);
        expect(said({ deny: ['Read(./.env)'] })).toBeNull();
    });
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    it('Settings keeps saying it after the notice is put away, while permission rules follow', async () => {
        setMain({ permissions });
        const stored: Record<string, unknown> = {};
        const account = (id: string, over: Partial<AccountRecord>): AccountRecord => ({ id, provider: 'claude', label: 'Main', labelEdited: true, home: main, legacy: false, identity: { name: null, email: 'main@example.invalid', plan: null }, createdAt: '2026-12-01T00:00:00Z', ...over });
        const host = new SettingsFollow({ main: () => main, accounts: () => [account('account_main', {}), account(ID, { label: 'Weekly', configDir: dir, method: 'subscription' })], activeId: () => ID, setting: (k) => stored[k], save: async (k, v) => { stored[k] = v; }, log: () => {} });
        await host.dismiss('claude', host.view('claude')!.left!.key);
        expect(host.view('claude')!.left).toBeUndefined();
        g.IS_REACT_ACT_ENVIRONMENT = true;
        const place = document.createElement('div'), tree = createRoot(place);
        const text = (view: AccountSettingsFollowView) => { act(() => tree.render(<AccountSettingsFollow provider="claude" view={view} onAct={async () => ({ ok: true })} />)); return place.querySelector('[data-follow-missing]')?.textContent ?? null; };
        expect(text(host.view('claude')!)).toBe('1 deny rule that may hold a key stayed with Main: nothing on your other accounts stops what it denies. 4 allow rules and the permission mode that would run it unasked stayed too.');
        // What a plugin, skill or subagent brings: its MCP servers as well as its hooks.
        expect(place.textContent).toContain('A plugin, skill or subagent that follows can still run hooks and MCP servers of its own.');
        await host.choose('claude', 'choose', ['look']);
        expect(text(host.view('claude')!)).toBeNull();
        expect(place.textContent).not.toContain('MCP servers of its own.');
        act(() => tree.unmount());
    });
});

describe('shortcuts follow by allow-list', () => {
    const keys = () => JSON.parse(readFileSync(join(dir, 'keybindings.json'), 'utf8'));
    const setKeys = (value: unknown) => writeFileSync(join(main, 'keybindings.json'), JSON.stringify(value));
    it('contexts, keystrokes and actions, and nothing else in the file', () => {
        const good = { 'ctrl+e': 'chat:externalEditor', 'ctrl+s': null, 'ctrl+x ctrl+k': 'chat:killAgents', 'shift+tab': 'chat:cycleMode', '?': 'app:help', K: 'app:top', 'ctrl++': 'app:zoom', 'meta+g': 'command:compact', f5: 'command:tools:run-all' };
        setKeys({
            $schema: 'https://example.invalid/PLANTED1', $docs: 'PLANTED2', note: 'PLANTED3',
            bindings: [
                { context: 'Chat', note: 'PLANTED4', bindings: { ...good, 'ctrl+p': 'say PLANTED5', PLANTED6: 'chat:submit', 'ctrl+q': { run: 'PLANTED7' }, 'ctrl+r': 'command:x PLANTED8', 'ctrl+t': 'command:ghp_abcdefghijklmnop1234' } },
                { context: 'PLANTED 9', bindings: good }, { context: 'Global', bindings: 'PLANTED10' }, 'PLANTED11', { context: 'Tabs', bindings: { x: 'PLANTED12' } },
            ],
        });
        apply();
        expect(keys()).toEqual({ bindings: [{ context: 'Chat', bindings: good }] });
    });
    it('nothing to pass on is no file; a whole copy an older Genie wrote is replaced', async () => {
        setKeys({ note: 'x', bindings: [] }); apply();
        expect(existsSync(join(dir, 'keybindings.json'))).toBe(false);
        const { createHash } = await import('node:crypto');
        const whole = '{ "note": "PLANTED", "bindings": [] }\n';
        writeFileSync(join(dir, 'keybindings.json'), whole);
        writeFileSync(join(dir, '.genie-follow.json'), JSON.stringify({ values: {}, lists: {}, files: { 'keybindings.json': createHash('sha256').update(whole).digest('hex') }, plugins: {}, markets: {} }));
        setKeys({ note: 'PLANTED', bindings: [{ context: 'Chat', bindings: { enter: 'chat:submit' } }] }); apply();
        expect(keys()).toEqual({ bindings: [{ context: 'Chat', bindings: { enter: 'chat:submit' } }] });
    });
});
