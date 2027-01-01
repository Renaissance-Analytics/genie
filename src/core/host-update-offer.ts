import { hasFullControl } from './full-control.js';
import { compareVersions, shownBuild } from './host-version.js';
import { parseTrackBuild, type HostUpdateAnswer, type HostUpdateView } from './protocol-version.js';
import { unsavedOf, unsavedThereWords } from './update-unsaved.js';

/**
 * A CLIENT OFFERS TO UPDATE AN OUT-OF-DATE HOST (Tynn #1108; the owner, 2026-11-18: "clients detect and trigger updates on
 * hosts on first connection and anytime"). Pure. The wire has carried `host.version` and `host.update` since Tynn #894
 * (remote-bridge.ts `checkHost`, `requestHostUpdate`); `host.update` is refused to anyone but the host's owner
 * (main/remote-host.ts), and the host answers it as soon as its install has started (main/launcher-updates.ts). This is
 * the window's side: is the host behind, is the prompt offered, and the update step by step until the host comes back.
 */

export type HostUpdateStep =
    | { readonly kind: 'asking' }
    /** The host started its update: its own words (what it updates to, that its agents pause). */
    | { readonly kind: 'updating'; readonly reason: string }
    /** The link dropped while the host restarts: that is the plan, and the window reconnects. */
    | { readonly kind: 'restarting' }
    /** The host answered again on another build. */
    | { readonly kind: 'done'; readonly build: string | null }
    /** The host answered, and started nothing (it is up to date, or it cannot update from here). */
    | { readonly kind: 'not-started'; readonly reason: string }
    /** It started nothing: so many files there have edits that are only in memory (Tynn #1360). */
    | { readonly kind: 'unsaved'; readonly files: number }
    /** The host refused the call, or it could not be asked. */
    | { readonly kind: 'refused'; readonly reason: string }
    /** It never came back on a new build within the wait. */
    | { readonly kind: 'lost' };

/** The step is under way: nothing asks the host again until it ends. */
export function hostUpdateRunning(step: HostUpdateStep | null | undefined): boolean {
    return step?.kind === 'asking' || step?.kind === 'updating' || step?.kind === 'restarting';
}

/** Two builds placed against each other: semver (`2.0.0-beta.68+hash`) or a track build (`2026.11.18-1.1`); `null` = not placeable. */
function compareBuilds(a: string, b: string): number | null {
    const ta = parseTrackBuild(a.trim());
    const tb = parseTrackBuild(b.trim());
    if (ta && tb) {
        if (ta.schema !== tb.schema) return ta.schema < tb.schema ? -1 : 1;
        if (ta.release !== tb.release) return ta.release - tb.release;
        return ta.hotfix - tb.hotfix;
    }
    if (ta || tb) return null;
    const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
    const sa = shownBuild(a);
    const sb = shownBuild(b);
    if (!VERSION.test(sa) || !VERSION.test(sb)) return null;
    return compareVersions(sa, sb);
}

/** Is the host older than this client? An older wire schema (#894's `needed`), or an older build of the same kind. */
export function hostBehind(host: { readonly hostUpdate?: HostUpdateView | null | undefined; readonly hostBuild?: string | null | undefined }, clientBuild: string | null): boolean {
    if (host.hostUpdate?.needed === true) return true;
    if (!host.hostBuild || !clientBuild) return false;
    const order = compareBuilds(host.hostBuild, clientBuild);
    return order !== null && order < 0;
}

/** An update of this host may be started from this window: with full control of it, and never of a cloud workstation (Tynn #1567). */
export function hostUpdatesFromHere(state: Parameters<typeof hasFullControl>[0] & { readonly hostUpdate?: HostUpdateView | null | undefined }): boolean {
    return hasFullControl(state) && state.hostUpdate?.onTynn !== true;
}

/**
 * THE PROMPT ON CONNECTION: to whoever has full control of the host (it refuses `host.update` to anyone else), when the host is
 * behind, once per host until the person dismisses it. A link outside the support window is not `connected`, and is still
 * open for this one thing (remote-bridge.ts: UPDATE-ONLY), so it is offered there too.
 */
export function hostUpdateOffered(
    state: { readonly connected: boolean; readonly host: string | null; readonly isOwner: boolean; readonly workspaceId: string | null; readonly readonly?: boolean | undefined; readonly viewOnly?: boolean | undefined; readonly hostUpdate?: HostUpdateView | null | undefined; readonly hostBuild?: string | null | undefined },
    clientBuild: string | null,
    dismissed: readonly string[],
): boolean {
    if (!state.host || !hostUpdatesFromHere(state)) return false;
    if (dismissed.includes(state.host)) return false;
    const updateOnly = !state.connected && state.hostUpdate?.compatible === false;
    if (!state.connected && !updateOnly) return false;
    return hostBehind(state, clientBuild);
}

export interface HostUpdatePorts {
    /** `host.update` (remote-bridge.ts `requestHostUpdate`). */
    request(): Promise<{ ok: true; value: HostUpdateAnswer } | { ok: false; reason: string }>;
    /** Where the host stands now: linked and the build it says (`checkHost`), or not linked (the window reconnects meanwhile). */
    read(): Promise<{ connected: boolean; build: string | null }>;
    sleep(ms: number): Promise<void>;
    now(): number;
    onStep(step: HostUpdateStep): void;
    readonly retryMs?: number;
    readonly giveUpMs?: number;
    /** How long one `read` may take (real time) before it counts as "not answering"; a dial that hangs never stalls the flow. */
    readonly readTimeoutMs?: number;
}

/** `read`, bounded: no answer within `ms` is "not linked", and the flow goes on (the late answer is dropped). */
function boundedRead(read: HostUpdatePorts['read'], ms: number): Promise<{ connected: boolean; build: string | null }> {
    const missing = { connected: false, build: null };
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
        read().catch(() => missing),
        new Promise<typeof missing>((resolve) => { timer = setTimeout(() => resolve(missing), ms); }),
    ]).finally(() => clearTimeout(timer));
}

/**
 * Ask the host once, then wait for it to come back on another build. Its install drains its agents first, so the link may
 * stay up for a while before it drops; a read that finds the old build keeps waiting. Each read is bounded
 * (`readTimeoutMs`), so a dial that never settles cannot stall the flow short of `giveUpMs`. Every failure ends in words.
 */
export async function runHostUpdate(ports: HostUpdatePorts, buildBefore: string | null): Promise<HostUpdateStep> {
    const retryMs = ports.retryMs ?? 3_000;
    const giveUpMs = ports.giveUpMs ?? 600_000;
    const readTimeoutMs = ports.readTimeoutMs ?? 15_000;
    const say = (step: HostUpdateStep): HostUpdateStep => { ports.onStep(step); return step; };

    say({ kind: 'asking' });
    let answer: Awaited<ReturnType<HostUpdatePorts['request']>>;
    try {
        answer = await ports.request();
    } catch (error) {
        return say({ kind: 'refused', reason: error instanceof Error ? error.message : String(error) });
    }
    if (!answer.ok) return say({ kind: 'refused', reason: answer.reason });
    const files = unsavedOf(answer.value);
    if (!answer.value.started) return say(files > 0 ? { kind: 'unsaved', files } : { kind: 'not-started', reason: answer.value.reason });
    say({ kind: 'updating', reason: answer.value.reason });

    const started = ports.now();
    let dropped = false;
    while (ports.now() - started < giveUpMs) {
        await ports.sleep(retryMs);
        const now = await boundedRead(() => ports.read(), readTimeoutMs);
        if (!now.connected) {
            if (!dropped) { dropped = true; say({ kind: 'restarting' }); }
            continue;
        }
        if (now.build !== buildBefore) return say({ kind: 'done', build: now.build });
    }
    return say({ kind: 'lost' });
}

/** A step, in words, for the host it updates. */
export function hostUpdateWords(step: HostUpdateStep, host: string): string {
    switch (step.kind) {
        case 'asking': return `Asking ${host} to update…`;
        case 'updating': return step.reason;
        case 'restarting': return `${host} is restarting on its update. This window reconnects by itself.`;
        case 'done': return step.build ? `${host} is updated: it runs Genie ${shownBuild(step.build)}.` : `${host} is updated.`;
        case 'not-started': return step.reason;
        case 'unsaved': return unsavedThereWords(step.files);
        case 'refused': return `Not updated: ${step.reason.replace(/[.\s]+$/, '')}.`;
        case 'lost': return `${host} did not come back on a new build. Check that machine.`;
    }
}
