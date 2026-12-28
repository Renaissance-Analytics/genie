import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * THE KEY VAULT'S PERMISSIONS ARE MADE RIGHT ONCE, WHOEVER READS IT FIRST (Tynn #1016). Two that read it at the same moment (the
 * question before an unmount and a key being made) each did it, and the second was still at it while the first wrote the file. On
 * Windows a write's own staged file beside the vault makes that a refusal: "The private Tynn agent vault could not be read".
 */
const at = vi.hoisted(() => ({ calls: 0, fails: 0, hold: null as Promise<void> | null }));
vi.mock('../src/main/private-credentials.js', async (original) => {
    const real = await original<typeof import('../src/main/private-credentials.js')>();
    return { ...real, preparePrivateCredential: async (file: string) => { at.calls++; if (at.fails > 0) { at.fails--; throw new Error('no'); } await at.hold; await real.preparePrivateCredential(file); } };
});
const { tynnAgentIdentities } = await import('../src/main/tynn-agent-identities.js');

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-vault-once-')); Object.assign(at, { calls: 0, fails: 0, hold: null }); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const vault = () => tynnAgentIdentities({ file: join(dir, 'agent-credentials', 'agents.json'), secrets: {} as never });

it('two that read it first at the same moment: once, and both wait for it', async () => {
    let go = () => {};
    at.hold = new Promise((done) => { go = done; });
    const of = vault(), ended: string[] = [];
    const both = [of.bindings('agent_a').then(() => ended.push('a')), of.bindings('agent_b').then(() => ended.push('b'))];
    await new Promise((r) => setTimeout(r, 20));
    expect(at.calls).toBe(1);
    expect(ended).toEqual([]);
    go(); await Promise.all(both);
    await of.bindings('agent_a');
    expect(at.calls).toBe(1);
});
it('one that failed is said to both, and done again by the next', async () => {
    at.fails = 1;
    const of = vault();
    const both = await Promise.allSettled([of.bindings('agent_a'), of.bindings('agent_b')]);
    expect(both.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(await of.bindings('agent_a')).toEqual([]);
    expect(at.calls).toBe(2);
});
