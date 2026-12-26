import type { revertToolEdit } from '../core/revert-edit.js';
import type { GenieBridge } from './bridge.js';

export async function revertAt(_files: Pick<GenieBridge['files'], 'open' | 'write'>, _workspaceId: string, _path: string, _event: Parameters<typeof revertToolEdit>[1]): Promise<{ ok: true } | { ok: false; reason: string }> {
    return { ok: false, reason: '' };
}
