import { negotiate, offerOf, remoteOffer } from '../core/protocol-version.js';
import { parseMessage, type ClientTransport } from '../core/remote-protocol.js';
import { CAP_CROSS_STATION, type CrossStationMethod } from '../core/cross-station.js';
import { StationLater, StationOutdated, StationRefused, type StationLink } from './cross-station-host.js';

/**
 * ONE HOST SPEAKING TO ANOTHER OF THE OWNER'S WORKSTATIONS (P9): over a relay member transport (relay-member.ts, end to
 * end since P9.2), the same protocol a remote window speaks: hello as `relay` (the grant already proved who this is),
 * the welcome, then calls. It is a link only when the other host admits it as its OWNER, or takes its mail grant (Tynn #426): a guest's "wait for Allow" or a
 * non-owner welcome ends it before any call. A DEFINITE refusal by the other host (its result's code: nobody at that
 * address, the recipient's scope, a method it does not know) is a {@link StationRefused}, which a sender settles; any other
 * refusal (a host still booting, a disk error, a lock) and anything else (the link dropped, no answer) is an Error worth a
 * retry; `later` is such a one for its message alone, a {@link StationLater} (the review of #2180, finding 1: a booting host's "carries no mail" settled the message as refused forever).
 */
export async function stationLinkOver(transport: ClientTransport & { closedBecause?(): string | null }, options: { label: string; timeoutMs?: number; build?: string | null }): Promise<StationLink> {
    const timeoutMs = options.timeoutMs ?? 20_000;
    const offer = remoteOffer('host', options.build ?? null, [`${CAP_CROSS_STATION}@1`]);
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    let nextId = 0;
    let closed = false;
    /** The other host's words for the end, when it had some (Tynn #1587). */
    const ended = () => transport.closedBecause?.() ?? 'the connection to that workstation closed';
    let welcomed: ((ok: true) => void) | null = null;
    let failed: ((e: Error) => void) | null = null;
    const endAll = (why: string) => {
        if (closed) return;
        closed = true;
        failed?.(new Error(why));
        for (const [, p] of pending) { clearTimeout(p.timer); p.reject(new Error(why)); }
        pending.clear();
    };
    const offMessage = transport.onMessage((text) => {
        const parsed = parseMessage(text);
        if (!parsed.ok) return;
        const m = parsed.message;
        if (m.kind === 'welcome') {
            // `mail` (Tynn #426): the other host took a mail grant, which carries exactly what this link is for.
            if (m.mail !== true && (!m.isOwner || m.readonly === true)) { failed?.(new Error(`${m.host} admitted this workstation, but not as its owner`)); transport.close(); return; }
            if (m.compatible === false) {
                const said = m.reason ?? `${m.host} runs a Genie outside this one's support window`, both = negotiate(offer, offerOf(m));
                failed?.(!both.ok && both.peerTooOld ? new StationOutdated(said) : new Error(said));
                transport.close();
                return;
            }
            welcomed?.(true);
            return;
        }
        if (m.kind === 'pairing') { failed?.(new Error(`${m.host} would let this workstation in only as a guest its person allows, not as its owner`)); transport.close(); return; }
        if (m.kind === 'refused') { failed?.(new Error(m.reason)); return; }
        if (m.kind === 'result') {
            const p = pending.get(m.id);
            if (!p) return;
            pending.delete(m.id);
            clearTimeout(p.timer);
            if (m.ok) p.resolve(m.value);
            else if (m.code === 'unsupported') p.reject(new StationRefused('that workstation runs an older Genie that carries no mail between workstations; update it', true));
            else if (m.code === 'no-address' || m.code === 'scope') p.reject(new StationRefused(m.reason));
            else if (m.code === 'later') p.reject(new StationLater(m.reason));
            else p.reject(new Error(m.reason));
        }
    });
    const offClose = transport.onClose(() => endAll(ended()));
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { reject(new Error('that workstation did not answer')); transport.close(); }, timeoutMs);
        welcomed = () => { clearTimeout(timer); welcomed = null; failed = null; resolve(); };
        failed = (e) => { clearTimeout(timer); welcomed = null; failed = null; reject(e); };
        transport.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay', label: options.label }, label: options.label, ...(offer.track ? { track: offer.track } : {}), ...(offer.build ? { build: offer.build } : {}), schema: offer.schema, minSchema: offer.minSchema, capabilities: offer.capabilities }));
    }).catch((error: unknown) => { offMessage(); offClose(); throw error; });
    return {
        call(method: CrossStationMethod, arg: unknown): Promise<unknown> {
            if (closed) return Promise.reject(new Error(ended()));
            const id = ++nextId;
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => { pending.delete(id); reject(new Error('that workstation did not answer the call')); }, timeoutMs);
                pending.set(id, { resolve, reject, timer });
                transport.send(JSON.stringify({ kind: 'call', id, method, args: [arg] }));
            });
        },
        close() {
            endAll('the connection to that workstation closed');
            offMessage();
            offClose();
            transport.close();
        },
    };
}
