import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * GENIE NEVER SAYS A FOLDER IS TRUSTED ON A PROVIDER'S BEHALF. Each provider CLI keeps its own record of which folders a person has trusted, and what it does with a folder's own config depends on it.
 * That record is the person's, given to that CLI. Nothing in Genie's code may write it, or pass a setting that stands in for it.
 *
 * ONE EXCEPTION, APPROVED (Tynn #1190): a Codex account the person added in Genie runs in a folder GENIE made, with an empty record. The person
 * trusted the workspace in Genie already, and trust is given once, so Genie writes that one line there, for that workspace. The main
 * account's folder is not part of it: what that one trusts stays between the person and Codex.
 */
const THE_ONE_WRITER = { file: 'src/core/codex-config.ts', line: 'return { text: `${before}[projects.${JSON.stringify(folder)}]\\ntrust_level = "trusted"\\n` };' };
const MARKS_A_FOLDER_TRUSTED = /trust_level|trusted_projects|hasTrustDialogAccepted|hasCompletedProjectOnboarding|\[projects[."]|projects\.\s*["'`]|-c\s*projects|'projects\./;

function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name).replaceAll('\\', '/');
        if (statSync(path).isDirectory()) return sources(path);
        return /\.(ts|tsx|mjs|cjs|js)$/.test(name) ? [path] : [];
    });
}

describe('a provider folder trust record', () => {
    it('CONTROL: the guard sees each way of writing one', () => {
        for (const sample of ['[projects."/w/acme"]', 'trust_level = "trusted"', 'hasTrustDialogAccepted: true', "'-c', 'projects.x'", 'trusted_projects: []']) {
            expect(MARKS_A_FOLDER_TRUSTED.test(sample), sample).toBe(true);
        }
        expect(MARKS_A_FOLDER_TRUSTED.test('const projects = list();')).toBe(false);
    });

    it('nothing under src writes one', () => {
        const found = sources('src').flatMap((file) => readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line, at) => (MARKS_A_FOLDER_TRUSTED.test(line) && !(file === THE_ONE_WRITER.file && line.trim() === THE_ONE_WRITER.line) ? [`${file}:${at + 1}`] : [])));
        expect(found).toEqual([]);
    });

    it('the one exception is that line once, reached only through the book, which writes in an added account\'s own folder', () => {
        const all = sources('src').map((file) => ({ file, text: readFileSync(file, 'utf8') }));
        const naming = (name: string) => all.filter(({ text }) => text.includes(name)).map(({ file }) => file).sort();
        expect(all.find(({ file }) => file === THE_ONE_WRITER.file)!.text.split(THE_ONE_WRITER.line)).toHaveLength(2);
        expect(naming('withTrustedFolder')).toEqual(['src/core/codex-config.ts', 'src/main/codex-account-dirs.ts']);
        expect(naming('trustFolderInCodexAccount')).toEqual(['src/main/accounts-host.ts', 'src/main/codex-account-dirs.ts']);
        expect(naming('trustInCodexDir')).toEqual(['src/main/accounts-host.ts', 'src/main/genie-host.ts']);
        // What that writer does with the main account's folder: test/codex-account-1190.test.ts ("is never written").
    });
});
