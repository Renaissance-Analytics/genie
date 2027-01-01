import { useEffect, useRef, useState } from 'react';
import type { Draft } from '../core/chat-view.js';
import { SendGrace } from '../core/send-grace.js';
import { UnsentKeeper, type UnsentPort } from '../core/unsent.js';
import { deviceUnsent } from './unsent-device.js';

/** What this window sent to the agents of one machine and that machine does not have yet (Tynn #1718). */
export interface MachineSends {
    readonly machine: string;
    readonly sends: SendGrace;
    readonly keeper: UnsentKeeper | null;
}

/**
 * THE MESSAGES OF THE MACHINE THIS WINDOW SHOWS ('' = its own), each machine's apart: an agent of another one may have the same id. What was
 * unsent when the page or Genie went is in them again; `onKept` has those whose agent did not run.
 */
export function useUnsent(machine: string, onKept?: (drafts: Draft[]) => void): MachineSends {
    const [port] = useState<UnsentPort | null>(deviceUnsent);
    const all = useRef(new Map<string, MachineSends>());
    const told = useRef(onKept);
    told.current = onKept;
    let here = all.current.get(machine);
    if (!here) {
        const keeper = port ? new UnsentKeeper(port, machine) : null;
        here = { machine, keeper, sends: new SendGrace(() => {}, { machine, ...(keeper ? { keep: keeper } : {}) }) };
        all.current.set(machine, here);
    }
    const loaded = useRef(new Set<string>());
    useEffect(() => {
        const at = all.current.get(machine)!;
        if (!at.keeper || loaded.current.has(machine)) return;
        loaded.current.add(machine);
        void at.keeper.load().then(({ sends, kept }) => {
            at.sends.restore(sends);
            if (kept.length > 0) told.current?.(kept.map((k): Draft => ({ id: k.id, machine, agentId: k.chat, text: k.text, at: k.at, ...(k.attachments.length > 0 ? { attachments: k.attachments } : {}) })));
        });
    }, [machine]);
    return here;
}
