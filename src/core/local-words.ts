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
};
const NAME = 'apply_patch';

/** `note`: Codex says it in other words by now, so its text went on unchanged. */
export function trueWords(text: string, tools: ReadonlySet<string>, system: NodeJS.Platform): { readonly text: string; readonly note?: string } {
    const now = NOW[system];
    if (now === undefined || tools.has(NAME) || !text.includes(NAME)) return { text };
    const lines = text.split('\n'), times = (line: string): number => lines.filter((l) => l === line).length;
    if (times(USE) !== 1 || times(ONCE) !== 1) return { text, note: 'Codex describes apply_patch to a local model in other words than Genie knows, so its instructions went on unchanged. The model may change files wrongly.' };
    return { text: lines.filter((l) => l !== ONCE).map((l) => (l === USE ? now : l)).join('\n') };
}
