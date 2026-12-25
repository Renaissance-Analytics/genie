/**
 * WHICH GENIE-HOST A BUILD CARRIES (Tynn #1318), as it is known today: host.js alone. The tests that need more are red.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const HOST_IDENTITY_FILE = 'host-identity.json';

export function saysFile(code, name) {
    return new RegExp(`["'\`](?:[^"'\`\\n]*/)?${name.replaceAll('.', '[.]')}["'\`]`).test(code);
}

export function sealed(content) {
    return { hash: '', ...content };
}

export function readHostIdentity(hostScript) {
    return JSON.parse(readFileSync(join(dirname(hostScript), HOST_IDENTITY_FILE), 'utf8'));
}

export function hostIdentity({ root = process.cwd() } = {}) {
    return {
        name: 'genie-host-identity',
        apply: 'build',
        writeBundle(options) {
            const dir = resolve(root, options.dir);
            const sum = createHash('sha256').update(readFileSync(join(dir, 'host.js'))).digest('hex');
            writeFileSync(join(dir, HOST_IDENTITY_FILE), JSON.stringify({ hash: sum.slice(0, 12), schema: 1, system: '', entries: ['host.js'], files: { 'host.js': sum }, packages: {}, native: {}, electron: '', caddy: '' }));
        },
    };
}
