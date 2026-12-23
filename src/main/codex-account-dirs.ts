import type { PreparedAccountDir } from './claude-account-dirs.js';
/** Stubs (red): every Codex account runs in the one main home, so no folder is made. */
export function prepareCodexAccountDir(_configDir: string, _mainHome: string): PreparedAccountDir { return { ok: true }; }
export function trustFolderInCodexAccount(_configDir: string, _folder: string): 'written' | 'there' | 'left' { return 'left'; }
