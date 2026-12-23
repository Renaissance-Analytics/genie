import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accountSwitchSteps } from '../src/core/provider-login.js';
import { loginRoute, loginTerminalOf } from '../src/main/login-host.js';

/**
 * ACCOUNTS R2 (Tynn #753): switching was the provider's own login in the same home, in a terminal with the steps on screen. No host
 * opens that any more (Claude: Tynn #1011, Codex: Tynn #1190). A window still draws it for another machine whose Genie is older.
 */
const source = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8').replace(/\r\n/g, '\n');

describe('R2: what the person is told to do', () => {
    it('Claude Code: log out, then log in and choose a different account', () => {
        const words = accountSwitchSteps('claude').join('\n');
        expect(words).toContain('/logout');
        expect(words).toContain('/login');
    });
    it('Codex: codex logout, then codex login', () => {
        const words = accountSwitchSteps('codex').join('\n');
        expect(words).toContain('codex logout');
        expect(words).toContain('codex login');
    });
});

describe('R2: the login window for a switch', () => {
    it('the route says it is a switch, and still names its terminal', () => {
        const route = loginRoute('t1', 'claude', true);
        expect(route).toContain('switch=1');
        expect(loginTerminalOf(route)).toBe('t1');
    });
    it('genie-host opens none (Tynn #1011, #1190): a switch signs nobody out, so it is never a logout and a login in a terminal', () => {
        const host = source('src/main/genie-host.ts');
        expect(host).not.toMatch(/startSwitch|AccountSwitchFlow|switchActiveAccount/);
        expect(source('src/main/login-host.ts')).not.toMatch(/startSwitch|logout &&/);
    });
});
