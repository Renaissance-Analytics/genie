import { revertToolEdit } from '../core/revert-edit.js';
import type { GenieBridge } from './bridge.js';

/** Puts the text from before an edit back, where the file still holds what the edit wrote, against what was read just now. */
export async function revertAt(files: Pick<GenieBridge['files'], 'open' | 'write'>, workspaceId: string, path: string, event: Parameters<typeof revertToolEdit>[1]): Promise<{ ok: true } | { ok: false; reason: string }> {
    const opened = await files.open(workspaceId, path);
    if (!opened.ok) return { ok: false, reason: opened.error };
    const reverted = revertToolEdit(opened.text, event);
    if (!reverted.ok) return reverted;
    const written = await files.write(workspaceId, path, reverted.text, opened.sha);
    return written.ok ? { ok: true } : { ok: false, reason: written.reason };
}
