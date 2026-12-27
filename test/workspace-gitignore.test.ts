import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GENIE_IGNORES, writeAgentGitignore } from '../src/main/agent-gitignore.js';
import { addIgnoreLines } from '../src/main/gitignore-file.js';

/**
 * THE TOKENS GENIE WRITES ARE NEVER COMMITTED (the owner: Genie 2 manages every workspace agent file). The sync puts
 * Genie's MCP bearer token into `.mcp.json`, `.codex/config.toml` and `.cursor/mcp.json`, and regenerates
 * `.agents/_genie/` and the `genie*` skills on every run. Genie 1 appended ignore lines for them; Genie 2 did not, so a
 * workspace first added in Genie 2 had a token in `.mcp.json` and nothing keeping it out of a commit. The sync appends
 * each MISSING line once, under one Genie heading; a person's lines are never reordered or removed.
 */
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
/** A workspace with that `.gitignore`, or none; `run` is one sync, `writes` how often one wrote it. */
function workspace(before: string | null) {
    const root = mkdtempSync(join(tmpdir(), 'genie-ignores-'));
    made.push(root);
    const file = join(root, '.gitignore');
    if (before !== null) writeFileSync(file, before);
    let writes = 0;
    return { root, run: () => writeAgentGitignore({ workspacePath: root, touched: () => { writes++; } }), text: () => readFileSync(file, 'utf8'), writes: () => writes };
}

describe('.gitignore', () => {
    it('a workspace with none gets every Genie line, the token files among them', async () => {
        const w = workspace(null);
        await w.run();
        const lines = w.text().split('\n');
        for (const l of ['.mcp.json', '.codex/config.toml', '.cursor/mcp.json', '.claude/settings.local.json', '.env', '.agents/_genie/', '.agents/skills/genie*/', '.claude/skills/genie*/']) expect(lines).toContain(l);
        // What a write of a token file leaves when Genie is ended in the middle of it.
        for (const l of ['.mcp.json.*.tmp', '.codex/config.toml.*.tmp', '.cursor/mcp.json.*.tmp']) expect(lines).toContain(l);
        expect(GENIE_IGNORES.length).toBe(11);
    });

    it('only the missing lines are appended, once; a person\'s lines and CRLF are kept as they are', async () => {
        const before = 'node_modules/\r\n.mcp.json\r\n.env\r\n';
        const w = workspace(before);
        await w.run();
        const after = w.text();
        expect(after.startsWith(before)).toBe(true);
        expect(after.match(/^\.mcp\.json\r?$/gm)).toHaveLength(1);
        expect(after.match(/^\.env\r?$/gm)).toHaveLength(1);
        expect(after).toContain('.codex/config.toml\r\n');
        expect(after).not.toMatch(/[^\r]\n/);
    });

    it('a .gitignore that already has every line is not written (positive control: the same file minus one line is)', async () => {
        const full = `${GENIE_IGNORES.join('\n')}\n`;
        const a = workspace(full);
        await a.run();
        expect(a.writes()).toBe(0);
        const b = workspace(full.replace('.mcp.json\n', ''));
        await b.run();
        expect(b.writes()).toBe(1);
        await b.run();
        expect(b.writes()).toBe(1);
    });

    it('twenty changes at once are made one after the other: every line is there once (Tynn #1307)', async () => {
        const w = workspace('mine\n');
        const lines = Array.from({ length: 20 }, (_, i) => `line-${i}`);
        await Promise.all(lines.map((line) => addIgnoreLines(w.root, join(w.root, '.gitignore'), { heading: null, lines: [line] })));
        expect(w.text().split('\n').filter(Boolean).sort()).toEqual(['mine', ...lines].sort());
    });
});
