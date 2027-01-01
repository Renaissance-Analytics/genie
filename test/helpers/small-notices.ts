import type { GenieSnapshot } from '../../src/renderer/bridge.js';
import { useSmallNotices } from '../../src/renderer/small-notices.js';
import { useAlerts, type AlertShown } from '../../src/renderer/use-alerts.js';

/** A snapshot's alerts, said and heard as the window says them: through the one place Do Not Disturb holds them in. */
export function useSaidAlerts(snapshot: GenieSnapshot, values: Readonly<Record<string, boolean | string>> | null, show: (toast: AlertShown) => void): void {
    const raise = useSmallNotices({ at: '', settings: { values }, settingsHere: true, listHere: true, deckItems: snapshot.deckItems, agents: snapshot.agents, show });
    useAlerts(snapshot, raise, undefined);
}
