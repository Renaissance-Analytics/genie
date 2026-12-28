import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProviderWithChats } from '../core/provider-chat.js';
import { CODEX_LOOK_FOLDERS, daysOf } from './codex-threads.js';

/**
 * THE PROVIDER'S OWN FILE OF ONE CONVERSATION (Tynn #1251), found by its name in the provider's folders, or `null`. Only a chat whose id
 * is on an agent's record is ever looked for. Of two copies the one written last is taken. Codex keeps a folder a day: first the day its
 * id names, then at most {@link CODEX_LOOK_FOLDERS} of them, the newest first. As `codexFileIn` (codex-threads.ts) looks, but never on the
 * host's own loop: that one answers a start at once, this one looks in the background, for every agent there is.
 */
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function claudeFile(id: string, home: string): Promise<string | null> {
    const root = join(home, 'projects');
    for (const project of await readdir(root).catch(() => [])) {
        const file = join(root, project, `${id}.jsonl`);
        if ((await stat(file).catch(() => null))?.isFile()) return file;
    }
    return null;
}

async function codexFile(id: string, home: string): Promise<string | null> {
    const wanted = `${id.toLowerCase()}.jsonl`;
    const sessions = join(home, 'sessions');
    for (const day of daysOf(id.toLowerCase())) {
        const name = (await readdir(join(sessions, day)).catch(() => [])).find((n) => n.toLowerCase().endsWith(wanted));
        if (name !== undefined) return join(sessions, day, name);
    }
    let left = CODEX_LOOK_FOLDERS;
    const look = async (dir: string): Promise<string | null> => {
        if (left === 0) return null;
        left -= 1;
        const found = await readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const entry of found.sort((a, b) => (a.name < b.name ? 1 : -1))) {
            if (entry.isFile() && entry.name.toLowerCase().endsWith(wanted)) return join(dir, entry.name);
            const deeper = entry.isDirectory() ? await look(join(dir, entry.name)) : null;
            if (deeper !== null) return deeper;
        }
        return null;
    };
    return (await look(sessions)) ?? look(join(home, 'archived_sessions'));
}

export async function providerChatFile(provider: ProviderWithChats, threadId: string, homes: readonly string[]): Promise<string | null> {
    if (!CHAT_ID.test(threadId)) return null;
    let newest: { file: string; at: number } | null = null;
    for (const home of new Set(homes)) {
        const file = await (provider === 'claude' ? claudeFile(threadId, home) : codexFile(threadId, home));
        const at = file === null ? null : (await stat(file).catch(() => null))?.mtimeMs ?? null;
        if (file !== null && at !== null && (newest === null || at > newest.at)) newest = { file, at };
    }
    return newest?.file ?? null;
}
