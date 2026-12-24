import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { repoPlaces } from '../src/main/repo-places.js';

/*
 * TYNN #516: WHETHER WORDS THAT ARE THERE ARE SWITCHED OFF. What starts a comment depends on the kind of file, so each is a file of its
 * kind, and `!!` stands before the words that are looked up.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-516c-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** Is the line with `!!` a comment where these words stand? */
async function off(file: string, text: string, words: string): Promise<boolean | null> {
    const lines = text.split('\n'), n = lines.findIndex((l) => l.includes('!!')) + 1;
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await writeFile(join(dir, file), lines.map((l) => l.replace('!!', '')).join('\n'));
    return (await repoPlaces(dir)(`${file}:${n}`, words))?.comment ?? null;
}

describe('a line that is switched off is a comment', () => {
    it.each([
        ['app/orders.py', '!!#check_tenant(order)', 'check_tenant(order)'],
        ['config/app.yml', '  !!#require_mfa: true', 'require_mfa: true'],
        ['.env', '!!#REQUIRE_MFA=1', 'REQUIRE_MFA=1'],
        ['.env.production', '!!#REQUIRE_MFA=1', 'REQUIRE_MFA=1'],
        ['deploy.sh', '!!#verify_signature', 'verify_signature'],
        ['deploy.sh', '!!#!/usr/bin/env bash', '/usr/bin/env bash'],
        ['main.tf', '!!#  encrypted = true', 'encrypted = true'],
        ['app/order.rb', '!!#before_action :check_tenant', 'before_action :check_tenant'],
        ['settings.toml', '!!#require_mfa = true', 'require_mfa = true'],
        ['Dockerfile', '!!#USER node_user', 'USER node_user'],
        ['app/order.php', '<?php\n!!#checkTenant($order);', 'checkTenant($order);'],
        ['db/policy.sql', '!!--ALTER TABLE orders ENABLE ROW LEVEL SECURITY;', 'ENABLE ROW LEVEL SECURITY'],
        ['src/a.ts', '!!//requireTenant(order);', 'requireTenant(order);'],
        ['php.ini', '!!;session.cookie_httponly = 1', 'session.cookie_httponly = 1'],
    ])('at its start: %s %s', async (file, text, words) => { expect(await off(file, text, words)).toBe(true); });

    it.each([
        ['src/a.ts', '/*\n!!requireTenant(order);\n*/\nopen(order);', 'requireTenant(order);'],
        ['src/a.ts', 'open(order); /* off for now\n!!requireTenant(order);\n*/', 'requireTenant(order);'],
        ['src/a.css', '/*\n!!.secret-row { display: none }\n*/', '.secret-row { display: none }'],
        ['db/policy.sql', '/*\n!!ALTER TABLE orders ENABLE ROW LEVEL SECURITY;\n*/', 'ENABLE ROW LEVEL SECURITY'],
        ['web/page.html', '<!--\n!!<meta http-equiv="Content-Security-Policy">\n-->', 'Content-Security-Policy'],
        ['app/orders.py', 'def order(id):\n    """\n    !!Each order is limited to its tenant.\n    """\n    return find(id)', 'limited to its tenant'],
        ['app/orders.py', "'''One line. !!Limited to its tenant.'''", 'Limited to its tenant'],
    ])('in a block without a mark of its own: %s', async (file, text, words) => { expect(await off(file, text, words)).toBe(true); });

    it.each([
        ['src/a.ts', '!!open(order); // requireTenant comes later', 'requireTenant comes later'],
        ['config/app.yml', '!!mfa: false # require_mfa: true', 'require_mfa: true'],
    ])('after the code of its line: %s', async (file, text, words) => { expect(await off(file, text, words)).toBe(true); });
});

describe('a line that does something is none', () => {
    it.each([
        ['src/a.c', '!!#define REQUIRE_TENANT 1', 'REQUIRE_TENANT 1'],
        ['src/a.rs', '!!#[deny(unsafe_code)]', 'deny(unsafe_code)'],
        ['src/a.css', '!!#secret-row { display: none }', 'secret-row { display: none }'],
        ['src/a.css', '!!* { box-sizing: border-box }', 'box-sizing: border-box'],
        ['src/a.css', '!!--tenant-colour: red;', 'tenant-colour: red'],
        ['src/a.ts', 'class A {\n!!#tenant = requireTenant();\n}', 'requireTenant()'],
        ['src/a.php', '<?php\n!!#[RequiresTenant]\nclass A {}', 'RequiresTenant'],
        ['deploy.sh', 'run \\\n!!--require-signature', 'require-signature'],
        ['deploy.sh', 'rm -rf /tmp/*\n!!verify_signature\nls /tmp/*/', 'verify_signature'],
        ['src/a.ts', "const all = 'src/*';\n!!requireTenant(order);\nconst js = '*/x';", 'requireTenant(order);'],
        ['src/a.ts', '!!requireTenant(order, "https://example.com/a"); // yes', 'example.com/a"); // yes'],
        ['src/a.ts', '/* why */ !!requireTenant(order);', 'requireTenant(order);'],
        ['src/a.ts', '/* why\n*/ !!requireTenant(order);', 'requireTenant(order);'],
        ['src/a.ts', "const open = '/*'; /* never closed\n!!requireTenant(order);", 'requireTenant(order);'],
        ['app/orders.py', 'SQL = """\n!!select * from orders where tenant_id = 1\n"""\nrun(SQL)', 'where tenant_id = 1'],
        ['app/orders.py', 'SQL = """\nselect 1\n"""\n!!check_tenant(order)\nT = """\n"""', 'check_tenant(order)'],
        ['config/app.yml', '!!require_mfa: "#yes#"', '"#yes#"'],
    ])('%s %s', async (file, text, words) => { expect(await off(file, text, words)).toBe(false); });
});
