/**
 * GIT'S OWN FOLDER, BY NAME (Tynn #832) — pure, renderer-safe. Git runs and obeys what is in it, so "Move a file" never puts a
 * file there. A file system can read several spellings as `.git`: another letter case, trailing dots or spaces and a stream
 * (`.git::$INDEX_ALLOCATION`) on Windows, its short name (`GIT~1`), and characters macOS ignores. All of them are the name here,
 * on every machine: a flow can travel. What a folder really is on disk is the move's own check (main/flow-file-move.ts).
 */
const IGNORED_CHARS = /[\u200c-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\ufeff]/g;

/** One part of a path, as the most forgiving file system reads it. */
export const plainName = (segment: string): string => segment.replace(IGNORED_CHARS, '').split(':')[0]!.replace(/[. ]+$/, '').toLowerCase();

function isGitName(segment: string): boolean {
    const name = plainName(segment);
    return name === '.git' || /^git~\d+$/.test(name);
}

/** Whether a path, as written, is Git's own folder or something in it. */
export function namesGitFolder(path: string): boolean {
    return path.split(/[\\/]/).some(isGitName);
}
