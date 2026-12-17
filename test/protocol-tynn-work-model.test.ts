import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { featureWorkspaceFiles } from '../src/main/feature-workspace-files.js';
import { AgentFilesHealth } from '../src/core/agent-files-health.js';
import { writeAgentProtocol, type SyncFs } from '../src/main/config-sync-targets.js';
import { writeGenieInstructions } from '../src/main/genie-instructions.js';
import type { TynnSessionPort } from '../src/main/tynn-agent-token.js';

/**
 * THE TYNN WORK MODEL IN THE PROTOCOL GENIE WRITES (Tynn story #402; the owner, 2026-11-07: "genie needs to be built to
 * optimize work management for users to track and agents to follow so everyone stays in alignment. That is the whole
 * purpose of Tynn ... file based PM is a fallback, not the goto").
 *
 * Signed in to tynn.ai, `.agents/_genie/shared.md` tells every agent how work runs in Tynn — a release is a version; a
 * story is one PR and its tasks are that PR's plan; items move through the workflow as work happens; a go request lists
 * what is NOT in the build; local plan files are only a fallback — points to the Tynn tools for planning and progress,
 * and to Tynn's own `tynn-guidelines` resource, which carries Tynn's canonical text (tynn.ai#441). Not signed in, it says
 * the work lives in local plan files, and that this is the fallback. Read from the files Genie actually writes.
 */
function memFs() {
    const store = new Map<string, string>();
    const fs: SyncFs = {
        read: async (p) => store.get(p) ?? null,
        write: async (p, t) => { store.set(p, t); },
        remove: async (p) => { store.delete(p); },
        list: async (dir) => [...store.keys()].filter((k) => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/')).map((k) => k.slice(dir.length + 1)),
    };
    return { fs, store };
}
const W = '/w/example';
const SHARED = `${W}/.agents/_genie/shared.md`;
const tools = [{ name: 'imDone', description: 'x' }];

/**
 * Tynn's work model, statement by statement, as the protocol must carry it when signed in: the PM cutover's guidance
 * (spec #909 part 7 §5.1, PM GC-5 Tynn #1101). "Work-in-progress limit" is spelled out (coordinator ruling 2026-12-16:
 * "WIP" names the retired page; the guard holds it), and the issue triage door is the `issue` tool's.
 */
const MODEL: ReadonlyArray<[string, RegExp]> = [
    ['work ships in releases, the active ones in flight', /Work ships in releases: the active ones are in flight/],
    ['roadmap releases use the full workflow; a hotfix release has no work-in-progress or tier limits', /Roadmap releases[^\n]*full workflow[^\n]*hotfix release['’]s Slices move through the same states without work-in-progress or tier limits/],
    ['a Slice is one PR proving one user journey; its tasks are the plan', /Slice is one PR that proves one user journey end to end; its tasks are that PR['’]s plan/],
    ['a Spike ends in a decision memo and never merges', /Spike is a time-boxed question that ends in a decision memo; it never merges to a production path/],
    ['a Spike group is closed with decide', /Spike group[^\n]*closed with `decide`/],
    ['pull with next; the Slice verbs through workflow', /Pull work with `next`\. Move it with `workflow`: `propose`[^\n]*`ready`[^\n]*`run` when you start, `submit` with the PR[^\n]*`accept`[^\n]*`reject`/],
    ['accepted only with the gate at the merged commit and an independent review; merged is not done', /gate passing at the merged commit and an independent review; merged is not done/],
    ['evidence goes on the Slice with record', /Record evidence with `record`/],
    ['a refusal names its rule; no retrying around it; rule changes are proposed with the rules tool', /refusal names the rule, tier or work-in-progress limit that stopped you and who can change it\. Do not retry around it\.[^\n]*`rules` tool; it applies once a person approves it/],
    ['an issue is triaged with the issue tool: a linked Slice, resolved or discarded', /triage it with the `issue` tool[^\n]*Slice[^\n]*resolve[^\n]*discard/i],
    ['a go request is Tynn\'s release decision, listing what is NOT in the release', /go request is Tynn['’]s release decision: it lists what is NOT in the release beside what is in it/],
    ['local plan files are only a fallback', /local plan files are only a fallback/i],
];
/** The old model's words, none of which the Tynn section may carry (spec §5.1: start, test, finish, story and VIP). */
const GONE: ReadonlyArray<[string, RegExp]> = [
    ['the old story verbs', /`(start|test|finish|done|restart)`/],
    ['story', /\bstor(y|ies)\b/i],
    ['VIP', /\bvip\b/i],
    ['WIP, the retired page\'s name', /\bwip\b/i],
    ['wish', /\bwish(es|list)?\b/i],
    ['a release called a version', /\bversions?\b/i],
    ['convert or close an issue', /\b(convert|close)\b/i],
];
/** The signed-in section alone: the rest of the file has its own words (a lockfile's Playwright version). */
const tynnSection = (md: string): string => {
    const from = md.indexOf('## Planning and progress: Tynn');
    const to = md.indexOf('\n## ', from + 1);
    return from < 0 ? '' : md.slice(from, to < 0 ? md.indexOf('Workspace rules are in') : to);
};
const FALLBACK = /not signed in to Tynn[\s\S]*local plan files[\s\S]*fallback/i;

describe('the protocol Genie writes', () => {
    it('signed in to tynn.ai: the Tynn work model, the Tynn tools for planning and progress, and Tynn\'s own guidelines', async () => {
        const { fs, store } = memFs();
        await writeAgentProtocol({ workspacePath: W, fs, enabled: true, tools, tracking: 'tynn' });
        const md = store.get(SHARED)!;
        for (const [what, pattern] of MODEL) expect(md, what).toMatch(pattern);
        const section = tynnSection(md);
        expect(section.length, 'the Tynn section is found').toBeGreaterThan(200);
        for (const [what, pattern] of GONE) expect(section, what).not.toMatch(pattern);
        expect(md).toMatch(/`tynn` MCP tools[\s\S]*`next`[\s\S]*`workflow`/);
        expect(md).toContain('`tynn-guidelines`');
        expect(md).not.toMatch(FALLBACK);
    });

    it('not signed in: the work lives in local plan files, and the protocol says that is the fallback', async () => {
        const { fs, store } = memFs();
        await writeAgentProtocol({ workspacePath: W, fs, enabled: true, tools, tracking: 'files' });
        const md = store.get(SHARED)!;
        expect(md).toMatch(FALLBACK);
        expect(md).toContain('.ai/plans/');
        expect(md).not.toMatch(/Slice is one PR/i);
        expect(md).not.toContain('`tynn-guidelines`');
        // Left unsaid, a sync writes the fallback: Genie never claims Tynn it was not told about.
        const unsaid = memFs();
        await writeAgentProtocol({ workspacePath: W, fs: unsaid.fs, enabled: true, tools });
        expect(unsaid.store.get(SHARED)).toBe(md);
    });

    it('signing in or out changes the file on the next sync, and a sync that changes nothing writes nothing', async () => {
        const { fs, store } = memFs();
        await writeAgentProtocol({ workspacePath: W, fs, enabled: true, tools, tracking: 'files' });
        const before = store.get(SHARED);
        await writeAgentProtocol({ workspacePath: W, fs, enabled: true, tools, tracking: 'tynn' });
        expect(store.get(SHARED)).not.toBe(before);
        expect(store.get(SHARED)).toMatch(MODEL[1]![1]);
        let writes = 0;
        const counted: SyncFs = { ...fs, write: async (p, t) => { writes++; await fs.write(p, t); } };
        await writeAgentProtocol({ workspacePath: W, fs: counted, enabled: true, tools, tracking: 'tynn' });
        expect(writes).toBe(0);
    });

    it('an untrusted workspace\'s agent gets the same words, from Genie\'s own copy', async () => {
        const home = await mkdtemp(join(tmpdir(), 'genie2-protocol-untrusted-'));
        try {
            const signedIn = await writeGenieInstructions(home, tools, 'tynn');
            for (const [what, pattern] of MODEL) expect(signedIn.promptText, what).toMatch(pattern);
            const out = await writeGenieInstructions(home, tools);
            expect(out.promptText).toMatch(FALLBACK);
            expect(out.codexPromptText).toMatch(FALLBACK);
        } finally {
            await rm(home, { recursive: true, force: true });
        }
    });
});

describe('the workspace sync takes the sign-in from Genie\'s Tynn account', () => {
    const account = (signedIn: boolean): TynnSessionPort => ({ status: () => ({ signedIn }), request: async () => ({ ok: false, status: 404, json: async () => null }) });
    const opened: string[] = [];
    afterEach(async () => {
        for (const d of opened.splice(0)) await rm(d, { recursive: true, force: true });
    });
    /*
     * The agents' docs are genie-host's to write, from ITS Tynn account (genie-host.ts featureWorkspaceFiles): since Tynn #961
     * (2g-3c) the window's composition holds no account to say signed in. The same writer, with the host's own reading.
     */
    const syncWith = async (tynn: (() => TynnSessionPort | null) | undefined) => {
        const ws = await mkdtemp(join(tmpdir(), 'genie2-protocol-ws-'));
        opened.push(ws);
        const files = featureWorkspaceFiles({ mayWriteInto: async () => true, settings: { snapshot: () => ({}) } as never, health: new AgentFilesHealth(),
            tools: () => [], tracking: () => (tynn?.()?.status().signedIn ? 'tynn' : 'files') });
        await files.syncAgentDocs(ws);
        return readFile(join(ws, '.agents', '_genie', 'shared.md'), 'utf8');
    };

    it('genie-host says which, from its own account', async () => {
        const host = await readFile(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toMatch(/tracking: \(\) => tynnAccountNow\?\.status\(\)\.signedIn \? 'tynn' : 'files'/);
    });

    it('signed in: the Tynn work model; signed out, or no account at all: the fallback', async () => {
        const signedIn = await syncWith(() => account(true));
        for (const [what, pattern] of MODEL) expect(signedIn, what).toMatch(pattern);
        expect(await syncWith(() => account(false))).toMatch(FALLBACK);
        expect(await syncWith(() => null)).toMatch(FALLBACK);
        expect(await syncWith(undefined)).toMatch(FALLBACK);
    });

    // genie-host keeps the workspace agent files since Tynn #898 step 2e-2 (host-workspace-files.ts; its behaviour is held by
    // test/host-workspace-files.test.ts): every protocol is written again on a sign-in or out, BEFORE the signed-in gate.
    it('signing in or out of Tynn writes every workspace\'s protocol again (genie-host), not only at start', async () => {
        const loop = await readFile(new URL('../src/main/host-workspace-files.ts', import.meta.url), 'utf8');
        const hook = loop.match(/ports\.onTynnChanged\(\(\) => \{[\s\S]*?\r?\n {4}\}\);/)?.[0];
        expect(hook).toBeDefined();
        expect(hook).toMatch(/for \(const w of ports\.workspaces\(\)\) docs\(w\);\r?\n\s*if \(!ports\.tynnSignedIn\(\)\) return;/);
        expect(await readFile(new URL('../src/main/main.ts', import.meta.url), 'utf8')).not.toMatch(/composed\.syncAgentDocs\(/);
    });
});
