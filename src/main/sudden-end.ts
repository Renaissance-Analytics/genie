import type { ComingBack } from '../core/safe-mode.js';
import type { BeatPorts } from './safe-mode-beat.js';
import type { SessionHost } from './session-host.js';
import type { Store } from './store.js';

/**
 * What the host's sign of life says of its agents. `unattended`: a cloud workstation, which goes on by itself after a sudden end, also with
 * those that were just being restarted (Tynn #1745). On a person's own computer it names what ran.
 */
export function lifeOf(host: Pick<SessionHost, 'startedIds' | 'goesOn'>, unattended: boolean): Pick<BeatPorts, 'started' | 'midTurn'> {
    return unattended ? { started: () => host.goesOn().ids, midTurn: () => host.goesOn().midTurn } : { started: () => host.startedIds() };
}

/**
 * WHO COMES BACK AFTER A SUDDEN END of a cloud workstation (Tynn #1618). A stop writes down who ran before it ends the first; a
 * kill cannot. So the next host puts those of the last sign of life on the same two lists, and the one restore there is starts
 * each once (relaunch-restore.ts). What a stop that was cut short had already written stays on them.
 */
export async function comeBackAfterSuddenEnd(lists: Pick<Store, 'addToAtQuit'>, back: ComingBack | null): Promise<void> {
    if (back === null) return;
    for (const id of back.running) await lists.addToAtQuit(id, back.midTurn.includes(id));
}
