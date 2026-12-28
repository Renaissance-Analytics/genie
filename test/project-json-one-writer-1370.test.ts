import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRecord } from '../src/core/identity.js';
import { AgentSettingsMoves, nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { agentStart } from '../src/main/agent-start.js';
import { nodeEnvelopeFs } from '../src/main/envelope-sites-host.js';
import { changeProjectJson, type ProjectJsonWrite } from '../src/main/project-json.js';
import { answerProjectJsonWrite, type ProjectJsonWrites } from '../src/main/project-json-write.js';
import { followWorkspaceColors, WorkspaceColors } from '../src/main/workspace-color-host.js';
import { nodeWorkspaceFs } from '../src/main/workspace-fs.js';
import { stampExisting, type WorkspaceOpsPorts } from '../src/main/workspace-ops-host.js';
import { itWithFileSymlinks } from './helpers/file-symlinks.js';

/**
 * ONE PROCESS WRITES A project.json: GENIE-HOST (Tynn #1370). A window's process wrote the colour it gave a workspace and the agents'
 * settings it moved, beside genie-host's own writes, and two processes share no turn. It asks genie-host now. WHEN the two are written is
 * as it was: a host with no window open gives no workspace a colour in its file.
 */
let ws: string;
const at = () => join(ws, 'project.json');
const text = () => readFileSync(at(), 'utf8');
const START = `${JSON.stringify({ $schema: 'https://raw.githubusercontent.com/Civicognita/shared-schemas/v0.5.0/schemas/workspace/project.schema.json', name: 'Shop', last: 'one' }, null, 2)}\n`;
beforeEach(async () => { ws = await mkdtemp(join(tmpdir(), 'genie-pj1-1370-')); writeFileSync(at(), START); });
afterEach(async () => { await rm(ws, { recursive: true, force: true }); });
const settle = () => new Promise((r) => setTimeout(r, 60));

describe('the change is made on what the file says at the write', () => {
    const set = (key: string) => (now: string | null): ProjectJsonWrite => ({ ok: true, text: `${JSON.stringify({ ...JSON.parse(now!) as object, [key]: true }, null, 2)}\n`, changed: true, backup: null });
    it('a hand edit that lands while it is worked out: it is worked out again, and both are there', async () => {
        const saw: string[] = [];
        await changeProjectJson(ws, (now) => {
            saw.push(JSON.parse(now!).last as string);
            if (saw.length === 1) writeFileSync(at(), text().replace('"one"', '"by hand"'));
            return set('mine')(now);
        });
        expect(saw).toEqual(['one', 'by hand']);
        expect(JSON.parse(text())).toMatchObject({ last: 'by hand', mine: true });
    });
    it('one that never stops changing is left alone, and that is said', async () => {
        let n = 0;
        const answer = await changeProjectJson(ws, (now) => { writeFileSync(at(), START.replace('"one"', `"${n += 1}"`)); return set('mine')(now); });
        expect(answer).toEqual({ ok: false, reason: 'project.json kept changing while Genie looked at it. Genie left it as it is.' });
        expect(text()).toBe(START.replace('"one"', `"${n}"`));
    });
    it('twenty at once: all twenty are there', async () => {
        await Promise.all(Array.from({ length: 20 }, (_, i) => changeProjectJson(ws, set(`k${i}`))));
        expect(Object.keys(JSON.parse(text())).filter((k) => /^k\d+$/.test(k))).toHaveLength(20);
    });
    const COPY = 'project.json.pre-schema-v0.5.0.bak';
    const withCopy = (now: string | null): ProjectJsonWrite => ({ ...set('mine')(now) as Extract<ProjectJsonWrite, { ok: true }>, backup: { name: COPY, text: now! } });
    /** What it answers, or that it still waits after two seconds. */
    const answered = <T>(p: Promise<T>) => Promise.race([p, new Promise<string>((r) => setTimeout(() => { r('it waits for itself'); }, 2_000))]);
    const LINK = { ok: false, reason: `${COPY} is a link, so no copy of project.json can be kept there. Genie left it as it is.` };
    for (const [what, to] of [['project.json itself', 'project.json'], ['another file', 'notes.txt'], ['nothing', 'gone.txt']] as const) {
        itWithFileSymlinks(`the copy’s name is a link to ${what}: refused at once, nothing is written, and the next change is made`, async () => {
            writeFileSync(join(ws, 'notes.txt'), 'my notes');
            symlinkSync(to, join(ws, COPY), 'file');
            expect(await answered(changeProjectJson(ws, withCopy))).toEqual(LINK);
            expect([text(), readFileSync(join(ws, 'notes.txt'), 'utf8'), existsSync(join(ws, 'gone.txt')), lstatSync(join(ws, COPY)).isSymbolicLink()]).toEqual([START, 'my notes', false, true]);
            expect(await answered(changeProjectJson(ws, set('after')))).toMatchObject({ ok: true });
            expect(JSON.parse(text())).toMatchObject({ after: true });
        });
    }
    itWithFileSymlinks('project.json is itself a link to the copy’s name: refused too, not waited for', async () => {
        await rm(at());
        writeFileSync(join(ws, COPY), START);
        symlinkSync(COPY, at(), 'file');
        expect(await answered(changeProjectJson(ws, withCopy))).toEqual({ ok: false, reason: `${COPY} is where project.json itself is kept, so no copy of it can be kept there. Genie left it as it is.` });
        expect([text(), lstatSync(at()).isSymbolicLink()]).toEqual([START, true]);
        expect(await answered(changeProjectJson(ws, set('after')))).toMatchObject({ ok: true });
    });
    itWithFileSymlinks('a folder added as a workspace: its copy is not written through a link either', async () => {
        writeFileSync(at(), '{"name":"Shop"}');
        const add = () => stampExisting({ fs: nodeWorkspaceFs() } as unknown as WorkspaceOpsPorts, ws);
        writeFileSync(join(ws, 'notes.txt'), 'my notes');
        const names = (await add(), readdirSync(ws)).filter((n) => n.endsWith('.bak'));
        expect(names, 'CONTROL: with no link it keeps one').toHaveLength(1);
        await rm(join(ws, names[0]!));
        writeFileSync(at(), '{"name":"Shop"}');
        symlinkSync('notes.txt', join(ws, names[0]!), 'file');
        expect(await add()).toMatchObject({ ok: false, reason: expect.stringContaining('is a link, so no copy of project.json can be kept there') });
        expect([text(), readFileSync(join(ws, 'notes.txt'), 'utf8')]).toEqual(['{"name":"Shop"}', 'my notes']);
    });
    it('CONTROL: with no link there the copy is of what was replaced', async () => {
        expect(await answered(changeProjectJson(ws, withCopy))).toMatchObject({ ok: true });
        expect([readFileSync(join(ws, COPY), 'utf8'), JSON.parse(text()).mine]).toEqual([START, true]);
    });
    it('a workspace with none gets none', async () => {
        await rm(at());
        expect(await changeProjectJson(ws, (now) => ({ ok: true, text: 'x', changed: now === null, backup: null }))).toMatchObject({ ok: true });
        expect(readdirSync(ws)).toEqual([]);
    });
});

describe('a colour Genie picks', () => {
    /** genie-host's colours and a window's, over the same folder, as both follow the same list. */
    function pair(over: { asleep?: () => boolean; refuse?: string } = {}) {
        const list = [{ id: 'shop', path: ws }], heard = new Set<(s: { workspaces: typeof list }) => void>(), logs: string[] = [];
        const registry = { snapshot: () => ({ workspaces: list }), subscribe: (l: (s: { workspaces: typeof list }) => void) => { heard.add(l); } };
        const host = new WorkspaceColors({ fs: nodeEnvelopeFs(), change: changeProjectJson, onChanged: () => {}, mayReadFolder: () => over.asleep?.() !== true });
        const asked = vi.fn(async (w: { path: string }, color: string) => (over.refuse ? { ok: false as const, reason: over.refuse } : host.keep(w.path, color)));
        const window = new WorkspaceColors({ fs: nodeEnvelopeFs(), assign: asked, onChanged: () => {}, log: (l) => logs.push(l) });
        return { host, window, asked, logs, follow: (colors: WorkspaceColors) => followWorkspaceColors(registry, colors), say: async () => { for (const l of heard) l({ workspaces: list }); await settle(); } };
    }
    it('with no window open it is shown and the file stays as it is', async () => {
        const p = pair();
        p.follow(p.host);
        await p.say();
        expect(p.host.colorOf(ws)).toMatch(/^#[0-9a-f]{6}$/i);
        expect([text(), readdirSync(ws)]).toEqual([START, ['project.json']]);
    });
    it('a window’s pass has genie-host write it, and both show the one in the file', async () => {
        const p = pair();
        p.follow(p.host);
        p.follow(p.window);
        await p.say();
        const color = JSON.parse(text()).appearance.color as string;
        expect([p.asked.mock.calls.length, p.host.colorOf(ws), p.window.colorOf(ws)]).toEqual([1, color, color]);
    });
    it('one the person chose meanwhile is not written over, and is the one that is shown', async () => {
        const p = pair();
        await p.host.set(ws, '#abcdef');
        expect(await p.host.keep(ws, '#123456')).toEqual({ ok: true, color: '#abcdef' });
        expect(JSON.parse(text()).appearance.color).toBe('#abcdef');
    });
    it.each([['no project.json', null], ['not JSON', '{"name": "Shop",'], ['a newer schema', START.replace('v0.5.0', 'v9.0.0')]])('%s: genie-host is not even asked, and nothing is written', async (_what, is) => {
        if (is === null) await rm(at()); else writeFileSync(at(), is);
        const p = pair();
        p.follow(p.window);
        await p.say();
        expect(p.asked).not.toHaveBeenCalled();
        expect(p.window.colorOf(ws)).toMatch(/^#/);
        expect(readdirSync(ws).map((f) => readFileSync(join(ws, f), 'utf8'))).toEqual(is === null ? [] : [is]);
    });
    it('a workspace put to sleep meanwhile is not written', async () => {
        const p = pair({ asleep: () => true });
        expect(await p.host.keep(ws, '#123456')).toMatchObject({ ok: false });
        expect(text()).toBe(START);
    });
    it('a host that refuses (an older one, one still starting) leaves it shown, said once in the log however often it is asked', async () => {
        const p = pair({ refuse: 'not yet' });
        for (let i = 0; i < 3; i += 1) await p.window.ensure([{ id: 'shop', path: ws }]);
        expect(p.asked).toHaveBeenCalledTimes(3);
        expect(p.logs).toHaveLength(1);
        expect(text()).toBe(START);
    });
});

describe('the agents’ settings are in project.json before the first agent starts', () => {
    const atlas = () => { mkdirSync(join(ws, '.agents', 'atlas'), { recursive: true }); writeFileSync(join(ws, '.agents', 'atlas', 'AGENT.md'), '---\nname: atlas\npurpose: Keeps the maps\n---\n\n# Atlas\n'); };
    const agents = () => (JSON.parse(text()) as { agents?: Record<string, unknown> }).agents;
    const record = { id: 'agent_1', name: 'atlas', workspaceId: 'shop', provider: 'claude', threadId: null } as unknown as AgentRecord;
    const starts = (moves: AgentSettingsMoves, untrusted = false) => {
        const begun: unknown[] = [];
        return { begun, start: agentStart({ start: () => { begun.push(agents()); return { ok: true }; }, running: () => false, find: () => record, stopping: () => false, beforeStart: () => moves.beforeStart({ id: 'shop', path: ws }, untrusted) }).start };
    };
    it('with no window open: they are there when its session starts', async () => {
        atlas();
        const s = starts(new AgentSettingsMoves({ log: () => {} }));
        expect(await s.start(record, ws)).toEqual({ ok: true });
        expect(s.begun).toEqual([{ atlas: { purpose: 'Keeps the maps' } }]);
    });
    it('a workspace that is not trusted is left alone, and its agent starts all the same', async () => {
        atlas();
        const s = starts(new AgentSettingsMoves({ log: () => {} }), true);
        await s.start(record, ws);
        expect([s.begun, text()]).toEqual([[undefined], START]);
    });
    it('one that cannot be moved stops no start, is said once, and is moved the next time', async () => {
        atlas();
        writeFileSync(at(), '{ "name": ');
        const logs: string[] = [], moves = new AgentSettingsMoves({ log: (l) => logs.push(l) });
        for (let i = 0; i < 2; i += 1) await moves.beforeStart({ id: 'shop', path: ws }, false);
        expect(logs).toEqual([expect.stringMatching(/not moved: project\.json is not valid JSON/)]);
        expect(text()).toBe('{ "name": ');
        writeFileSync(at(), START);
        await moves.beforeStart({ id: 'shop', path: ws }, false);
        expect(agents()).toEqual({ atlas: { purpose: 'Keeps the maps' } });
    });
    it('a disk that does not answer holds a start for a moment, not for good', async () => {
        const moves = new AgentSettingsMoves({ log: () => {}, waitMs: 30, fs: { ...nodeAgentConfigFs(), listDirs: () => new Promise(() => {}) } });
        const s = starts(moves);
        expect(await s.start(record, ws)).toEqual({ ok: true });
    });
});

describe('who may ask', () => {
    const writes = () => ({ color: vi.fn(async () => ({ ok: true as const, color: '#123456' })), agentSettings: vi.fn(async () => ({ ok: true as const, moved: [] })) }) satisfies ProjectJsonWrites;
    it('Genie’s own process on this computer, for these two things', async () => {
        const w = writes();
        expect(await answerProjectJsonWrite(w, ['color', 'shop', '#123456'], { own: true })).toEqual({ ok: true, color: '#123456' });
        expect(await answerProjectJsonWrite(w, ['agentSettings', 'shop'], { own: true })).toEqual({ ok: true, moved: [] });
        for (const args of [[], ['color'], ['color', 'shop'], ['color', '', '#123456'], ['color', 'shop', 1], ['color', 'shop', '#123456', 'more'], ['agentSettings', 'shop', 'more'], ['text', 'shop', '{}']]) expect(await answerProjectJsonWrite(w, args, { own: true })).toMatchObject({ ok: false });
        expect([w.color.mock.calls, w.agentSettings.mock.calls]).toEqual([[['shop', '#123456']], [['shop']]]);
    });
    it('no window and no other machine', async () => {
        const w = writes();
        for (const context of [undefined, {}]) await expect(answerProjectJsonWrite(w, ['color', 'shop', '#123456'], context)).rejects.toThrow(/Genie itself/);
        expect(w.color).not.toHaveBeenCalled();
    });
});

describe('the source', () => {
    const src = join(__dirname, '..', 'src');
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
    const lines = files(src).flatMap((file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => ({ file: file.slice(src.length + 1).replace(/\\/g, '/'), line: l.trim() })));
    /** What writes a file, on a line that names project.json or the variable these modules keep its path in. */
    const WRITES = /(?:writeTextAtomic|writeText|writeJson|writeJsonAtomic|writeFile|writeFileSync|writeFileText|writePersonsJson|replacePersonsFile|changePersonsFile|renameOver)\(/;
    const NAMES = /project\.json(?!\.)|manifestPath|\bm\.path\b/;
    it('names every line that writes a project.json: one door for a file that is there, and the ones that make a new workspace', () => {
        const found = lines.filter(({ line }) => WRITES.test(line) && NAMES.test(line)).map(({ file, line }) => `${file}: ${/(\w+)\(/.exec(line.slice(line.search(WRITES)))![1]}`);
        expect(found.sort()).toEqual([
            // A workspace that is being made or added: no other part of Genie knows it yet. Written only while the file says what was read.
            'main/envelope-wizard-host.ts: writeJson',
            'main/project-json.ts: changePersonsFile',
            // Made again on what somebody else wrote.
            'main/repo-ops-host.ts: writeJson',
            ...Array.from({ length: 6 }, () => 'main/workspace-ops-host.ts: writeJson'),
        ]);
        // Every one of them says what it read, or that there was none.
        for (const { line } of lines.filter((l) => /writeJson\(/.test(l.line) && NAMES.test(l.line))) expect(line, line).toMatch(/, (?:manifest|m\.manifest|was|null|current|isRecord\(written\) \? written : null)\);/);
    });
    it('the parts that keep something in it have no other way: their files are read and changed, never written', () => {
        for (const file of ['main/workspace-color-host.ts', 'main/agent-ops-api.ts', 'main/agent-rename.ts', 'main/envelope-sites-host.ts']) {
            const own = lines.filter((l) => l.file === file && /writeTextAtomic\(/.test(l.line)).map((l) => l.line);
            expect(own, file).toEqual(file === 'main/envelope-sites-host.ts' ? [expect.stringContaining('export function nodeEnvelopeFs()')] : []);
        }
    });
    it('a window’s process has no way to write one', () => {
        const main = lines.filter((l) => l.file === 'main/main.ts').map((l) => l.line).join('\n');
        expect(main).not.toMatch(/changeProjectJson|moveAgentFrontmatter|nodeAgentConfigFs|AgentSettingsMoves|createAgent\(\{|new EnvelopeSites\(|workspaceSaveOps\(/);
        expect(main).toMatch(/new WorkspaceColors\(\{ fs: nodeEnvelopeFs\(\), assign: async/);
        const host = lines.filter((l) => l.file === 'main/genie-host.ts').map((l) => l.line).join('\n');
        expect(host).toMatch(/if \(record\) await settingsMoves\.beforeStart\(hostRegistry\.workspace\(record\.workspaceId\), hostUntrustedNow\(record\)\);\nawait agentSettingsNow\?\.beforeStart\(id\);/);
        expect(host).toMatch(/agentSettings: async \(id\) => \{/);
    });
});
