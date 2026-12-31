import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/**
 * Codex writes a note into the conversation when a command runs longer. Genie knows it by its form (src/core/local-request.ts), and only a run with
 * the real Codex shows whether it still has that form. prism-acp decides which Codex versions Genie takes, so its version is where that is asked.
 */
it('Codex\'s note was looked at with the Codex versions of the prism-acp in use (Tynn #1610)', () => {
    const read = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
    const wanted = (read('package.json') as { dependencies: Record<string, string> }).dependencies['@particle-academy/prism-acp'];
    const checked = read('scripts/codex-note-checked.json') as { prismAcp: string; codex: string[] };
    expect(checked.prismAcp, `prism-acp is now ${wanted}. On a test machine, run with the oldest and the newest Codex it takes:
  GENIE_TEST_MACHINE=1 npx tsx scripts/local-note-live.ts codex <program>
and when each line says RIGHT, write both versions into scripts/codex-note-checked.json.`).toBe(wanted);
    expect(checked.codex.length).toBeGreaterThan(1);
});
