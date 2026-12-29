import { sameProcess, subtreeOf, systemProcessTree, type ProcessInfo, type ProcessTree } from '../../src/core/process-tree.js';

/**
 * The machine's processes, but only this worker's own: a stop here can neither see nor end what another worker started. One seen under
 * this worker once stays its own, so one whose parent ended first is not lost sight of.
 */
export function ownTree(): ProcessTree {
    let seen: ProcessInfo[] = [];
    const own = (table: readonly ProcessInfo[] | null): readonly ProcessInfo[] | null => {
        if (table === null) return null;
        const self = table.filter((p) => p.pid === process.pid);
        seen = subtreeOf(table, [...self, ...seen.filter((s) => table.some((p) => sameProcess(p, s)))]);
        return seen;
    };
    return { ...systemProcessTree, snapshot: () => own(systemProcessTree.snapshot()), read: async () => own(await systemProcessTree.read!()) };
}
