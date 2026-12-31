import { describe, expect, it } from 'vitest';
import { carryRequest } from '../src/core/local-request.js';
import { changesUntried } from '../src/core/local-words.js';
import { startForwarder } from '../src/main/local-forwarder.js';

/* Tynn #1610: Codex 0.180.0 tells a model it does not know to change files with a tool it does not give it, and not to look again. Measured
   2026-12-30 with gpt-oss on LM Studio: 0 to 3 of 5 files right as it comes, 20 of 20 with these words. The sentences here are Codex's own, as they were sent. */

const USE = '- Use the `apply_patch` tool to edit files (NEVER try `applypatch` or `apply-patch`, only `apply_patch`): {"command":["apply_patch","*** Begin Patch\\\\n*** Update File: path/to/file.py\\\\n@@ def example():\\\\n- pass\\\\n+ return 123\\\\n*** End Patch"]}';
const ONCE = '- Do not waste tokens by re-reading files after calling `apply_patch` on them. The tool call will fail if it didn\'t work. The same goes for making folders, deleting folders, etc.';
const NOW = '- To change a file, use the shell tool, for example `sed -i \'s/old/new/\' file`, or write the whole file anew. There is no `apply_patch` tool. Then read the changed lines and compare them with what was asked: a command without an error may still have changed the wrong thing.';
const ON_WINDOWS = "- To change a file, use the shell tool. It is PowerShell. Use exactly this, with your file and your words: `$f = (Resolve-Path 'file').Path; $r = [IO.StreamReader]::new($f, [Text.UTF8Encoding]::new($false, $true), $true); $t = $r.ReadToEnd(); $e = $r.CurrentEncoding; $r.Close(); [IO.File]::WriteAllText($f, $t.Replace('old', 'new'), $e)`. Do not use `Set-Content`, `Out-File` or `>` on a file that is there: they change its line ends or its encoding. There is no `apply_patch` tool. Then read the changed lines and compare them with what was asked: a command without an error may still have changed the wrong thing.";
const text = (...lines: string[]): string => ['# How you work', ...lines, '- Be exact.'].join('\n');
const body = (instructions: string, tools: unknown[] = [{ type: 'function', name: 'exec_command' }], input: unknown[] = []): string => JSON.stringify({ model: 'm', instructions, tools, input: [...input, { type: 'message', role: 'user', content: [{ type: 'input_text', text: USE }] }] });
const carry = (b: string, system: NodeJS.Platform = 'linux') => { const c = carryRequest(b, 'lmstudio', system); if (!c.ok) throw new Error(c.reason); return { first: JSON.parse(c.body).input[0].content[0].text as string, last: JSON.parse(c.body).input.at(-1).content[0].text as string, note: c.note }; };

describe('how a file is changed', () => {
    it('both sentences are there once and the tool is not: the model is told the way that works, and to look again', () => {
        expect(carry(body(text(USE, 'More.', ONCE)))).toEqual({ first: text(NOW, 'More.'), last: USE, note: undefined });
    });

    it('on Windows: the one command that was measured there; it keeps the line ends and the encoding of the file', () => {
        expect(carry(body(text(USE, 'More.', ONCE)), 'win32')).toEqual({ first: text(ON_WINDOWS, 'More.'), last: USE, note: undefined });
    });

    it('also when they come in a later instruction', () => {
        expect(carry(body('Short.', undefined, [{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: text(USE, ONCE) }] }])).first).toBe(`Short.\n\n${text(NOW)}`);
    });

    it.each([
        ['one word is another', text(USE.replace('NEVER', 'Never'), ONCE)], ['only the first', text(USE)], ['only the second', text(ONCE)],
        ['the first twice', text(USE, USE, ONCE)], ['the second twice', text(USE, ONCE, ONCE)], ['inside another sentence', text(`Not so: ${USE}`, ONCE)],
    ])('%s: all stays as Codex wrote it, and that is said', (_name, instructions) => {
        const seen = carry(body(instructions));
        expect(seen.first).toBe(instructions);
        expect(seen.note).toMatch(/apply_patch/);
    });

    it.each([
        ['a tool of that name', [{ type: 'function', name: 'apply_patch' }]], ['one of another kind', [{ type: 'custom', name: 'apply_patch' }]],
        ['one in a group', [{ type: 'namespace', name: 'files', tools: [{ type: 'function', name: 'apply_patch' }] }]],
    ])('Codex does give the tool (%s): nothing is changed, and nothing is said', (_name, tools) => {
        expect(carry(body(text(USE, ONCE), tools))).toEqual({ first: text(USE, ONCE), last: USE, note: undefined });
    });

    it('instructions that never name it: nothing is said', () => { expect(carry(body('Be exact.'))).toMatchObject({ first: 'Be exact.', note: undefined }); });

    it.each(['darwin'] as const)('%s, where no words were measured: Codex writes its own, the log says it, and the person is told', (system) => {
        const seen = carry(body(text(USE, ONCE)), system);
        expect(seen).toMatchObject({ first: text(USE, ONCE), last: USE });
        expect(seen.note).toContain(system);
        expect(changesUntried(system)).toBe('A model may say here that it changed a file when it did not. Look at the file.');
    });

    it.each(['linux', 'win32'] as const)('%s, measured: nothing to tell', (system) => { expect(changesUntried(system)).toBeUndefined(); });
});

it('the forwarder writes the line once for a run, without a word of the request', async () => {
    const said: string[] = [], f = await startForwarder({ to: 'http://127.0.0.1:9', server: 'lmstudio', system: 'linux', log: (line) => { said.push(line); } });
    for (let i = 0; i < 2; i += 1) await (await fetch(`${f.address}/responses`, { method: 'POST', headers: { authorization: `Bearer ${f.key}` }, body: body(text(USE, 'Private words.')) })).text();
    await f.close();
    expect(said).toHaveLength(1);
    expect(said[0]).not.toContain('Private');
});
