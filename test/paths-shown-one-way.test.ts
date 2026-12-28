import { normalize } from 'node:path';
import { describe, expect, it } from 'vitest';
import { registerExisting, readSource } from '../src/main/envelope-wizard-host.js';
import { addWorkspace, createWorkspace, previewAddWorkspace, stampExisting, type WorkspaceOpsPorts } from '../src/main/workspace-ops-host.js';

/**
 * A FOLDER IS NAMED AS THIS SYSTEM WRITES IT (follow-up of Tynn #1308): never with both kinds of slash on Windows, nor with a slash twice.
 * What Genie looks up and keeps is the path it was given.
 */
const plain = (path: string) => path.replaceAll(String.fromCharCode(92), '/').replace(/[/]+/g, '/');
function ports(folders: Record<string, readonly string[]>, manifest: unknown = null, here: { id: string; path: string }[] = []) {
    return {
        fs: { exists: async (p: string) => plain(p) in folders, entries: async (p: string) => [...(folders[plain(p)] ?? [])], readJson: async () => manifest },
        registry: { workspace: () => null, list: () => here },
    } as unknown as WorkspaceOpsPorts;
}
const GIVEN = '/work//maps/site.agi', SHOWN = normalize(GIVEN);
const reason = async (answer: Promise<unknown>) => (await answer as { reason?: string }).reason ?? '';

describe('a refusal names the folder', () => {
    it('that is not there', async () => {
        expect(SHOWN).not.toBe(GIVEN);
        expect(await reason(previewAddWorkspace(ports({}), GIVEN))).toBe(`${SHOWN} does not exist; pick a folder that does`);
        expect(await reason(readSource(ports({}), {} as never, GIVEN))).toBe(`${SHOWN} does not exist; pick a folder that does`);
        expect(await reason(createWorkspace(ports({}), 'maps', GIVEN))).toBe(`${SHOWN} does not exist; pick a folder that does`);
    });
    it('that is a whole drive', async () => {
        expect(await reason(previewAddWorkspace(ports({}), '//'))).toBe(`${normalize('//')} is a whole drive; pick a folder on it`);
        expect(await reason(readSource(ports({}), {} as never, '//'))).toBe(`${normalize('//')} is a whole drive; pick a folder on it`);
    });
    it('that is a workspace already, by both doors', async () => {
        const p = () => ports({ [plain(GIVEN)]: ['project.json', 'repos', '.ai'] }, {}, [{ id: 'maps', path: GIVEN }]);
        expect(await reason(previewAddWorkspace(p(), GIVEN))).toBe(`${SHOWN} is already the workspace maps. Open that workspace instead.`);
        expect(await reason(registerExisting(p(), GIVEN))).toBe(`${SHOWN} is already the workspace maps. Open that workspace instead.`);
    });
    it('that has no project.json, or one that is no object', async () => {
        expect(await reason(registerExisting(ports({}), GIVEN))).toBe(`${SHOWN} has no project.json; it is not a workspace yet`);
        expect(await reason(stampExisting(ports({}), GIVEN))).toBe(`${SHOWN} has no project.json; it is not a workspace yet`);
        expect(await reason(addWorkspace(ports({ [plain(GIVEN)]: ['project.json', 'notes.txt'] }, ['a list']), GIVEN))).toContain(`project.json in ${SHOWN} is not a JSON object`);
    });
});

it('what would be written there names it the same way', async () => {
    const plan = await previewAddWorkspace(ports({ [plain(GIVEN)]: [] }), GIVEN);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.path, 'the path itself is kept as given').toBe(GIVEN);
    expect(new Set(plan.steps.map((s) => s.path))).toEqual(new Set([SHOWN]));
});
