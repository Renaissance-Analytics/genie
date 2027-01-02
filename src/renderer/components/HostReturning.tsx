import { Icon } from '@particle-academy/react-fancy';
import { endedSentence, lineLost, lostSentence } from '../../core/relay-connect.js';

/**
 * A MACHINE'S WINDOW WHILE ITS CONNECTION COMES BACK BY ITSELF (Tynn #1763): the machine, and what goes on. It connects with
 * what this device holds, so there is no form for a host and a PIN here: that comes back when reconnecting did not help
 * (renderer/remote-redial.ts). In the words of a Tynn workstation's window (RelayConnecting.tsx).
 */
export function HostReturning({ name, reason, restarts = false }: { name: string; reason: string; /** Known: this window had it updated. */ restarts?: boolean }) {
    return (
        <div data-host-returning="" className="flex w-full max-w-sm flex-col items-center gap-5">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-[var(--bg-2)] text-[var(--fg-2)]"><Icon name="monitor" size="md" /></span>
            <h1 className="max-w-full text-center text-base font-semibold [overflow-wrap:anywhere]">{`Connecting to ${name}`}</h1>
            <p role="status" className="flex max-w-full items-center gap-2.5 text-sm text-[var(--fg-2)]">
                <Icon name="loader" size="sm" className="shrink-0 animate-spin" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{lineLost(reason) ? lostSentence(name, restarts) : `${endedSentence(name, reason)} Genie keeps trying.`}</span>
            </p>
        </div>
    );
}
