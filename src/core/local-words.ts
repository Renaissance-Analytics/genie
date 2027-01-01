/**
 * HOW A FILE IS CHANGED, IN WORDS THAT ARE TRUE (Tynn #1610). To a model it does not know, Codex 0.180.0 says: use the tool
 * `apply_patch`, and do not read the file again after it. But it does not give that tool. A model then writes patches from memory, some
 * of them wrong and yet applicable, and says "done". Measured 2026-12-30, gpt-oss on LM Studio, one small change in a file: as it comes
 * 0 to 3 of 5 right, with the words below 20 of 20.
 *
 * All or nothing: only when both of Codex's sentences stand there once, word for word, and the tool is not among those it sends.
 * Pure.
 */
const USE = '- Use the `apply_patch` tool to edit files (NEVER try `applypatch` or `apply-patch`, only `apply_patch`): {"command":["apply_patch","*** Begin Patch\\\\n*** Update File: path/to/file.py\\\\n@@ def example():\\\\n- pass\\\\n+ return 123\\\\n*** End Patch"]}';
const ONCE = '- Do not waste tokens by re-reading files after calling `apply_patch` on them. The tool call will fail if it didn\'t work. The same goes for making folders, deleting folders, etc.';
/** Only where it was measured: another system has other tools. */
const NOW: Partial<Record<NodeJS.Platform, string>> = {
    linux: '- To change a file, use the shell tool, for example `sed -i \'s/old/new/\' file`, or write the whole file anew. There is no `apply_patch` tool. Then read the changed lines and compare them with what was asked: a command without an error may still have changed the wrong thing.',
    // Reads the file in its own encoding and writes it in that; a file that is not in Unicode is an error, and stays as it was.
    win32: "- To change a file, use the shell tool. It is PowerShell. Use exactly this, with your file and your words: `$f = (Resolve-Path 'file').Path; $r = [IO.StreamReader]::new($f, [Text.UTF8Encoding]::new($false, $true), $true); $t = $r.ReadToEnd(); $e = $r.CurrentEncoding; $r.Close(); [IO.File]::WriteAllText($f, $t.Replace('old', 'new'), $e)`. Do not use `Set-Content`, `Out-File` or `>` on a file that is there: they change its line ends or its encoding. There is no `apply_patch` tool. Then read the changed lines and compare them with what was asked: a command without an error may still have changed the wrong thing.",
};
const NAME = 'apply_patch';

/** For the person, where Genie has no measured words: beside the model, until it is known better. */
export const changesUntried = (system: NodeJS.Platform): string | undefined => (NOW[system] === undefined ? 'A model may say here that it changed a file when it did not. Look at the file.' : undefined);

/** `note`: its text went on unchanged, because Codex says it in other words by now, or no words were tried on this system. */
export function trueWords(text: string, tools: ReadonlySet<string>, system: NodeJS.Platform): { readonly text: string; readonly note?: string } {
    const now = NOW[system];
    if (tools.has(NAME) || !text.includes(NAME)) return { text };
    if (now === undefined) return { text, note: `Codex tells a local model to use apply_patch and does not give it that tool. Genie has no tried words for ${system}, so its instructions went on unchanged. The model may change files wrongly.` };
    const lines = text.split('\n'), times = (line: string): number => lines.filter((l) => l === line).length;
    if (times(USE) !== 1 || times(ONCE) !== 1) return { text, note: 'Codex describes apply_patch to a local model in other words than Genie knows, so its instructions went on unchanged. The model may change files wrongly.' };
    return { text: lines.filter((l) => l !== ONCE).map((l) => (l === USE ? now : l)).join('\n') };
}
