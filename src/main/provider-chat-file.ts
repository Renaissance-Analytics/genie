import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProviderWithChats } from '../core/provider-chat.js';

/**
 * THE PROVIDER'S OWN FILE OF ONE CONVERSATION (Tynn #1251), found by its name in the provider's folders, or `null`. Only a chat whose id
 * is on an agent's record is ever looked for. Of two copies the one written last is taken. Codex keeps a folder a day: at most
 * {@link LOOK_FOLDERS} of them are looked through, the newest first.
 */
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LOOK_FOLDERS = 800;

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
    let left = LOOK_FOLDERS;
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
    return (await look(join(home, 'sessions'))) ?? look(join(home, 'archived_sessions'));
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
