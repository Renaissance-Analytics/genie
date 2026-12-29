import type { SessionDriver, SessionDriverFactory } from '../core/session.js';
import { PREPARATION_FAILED } from '../core/claude-start-failure.js';
import { mcpPreparationMessage } from './mcp-preparation-error.js';

/** How long a provider that was started and is not there any more has to say that it ended (Tynn #1525). */
const ITS_END_MS = 1_000;

/** Preparation and the provider handshake share the session's existing readiness gate and input queue. */
export function deferredDriverFactory(prepare: (signal: AbortSignal) => Promise<SessionDriverFactory>): SessionDriverFactory {
    return (options) => {
        const controller = new AbortController();
        let inner: SessionDriver | undefined;
        let started = false;
        let exited = false;
        let spawned = false;
        let ended!: () => void;
        const end = new Promise<void>((yes) => { ended = yes; });
        let resolve!: () => void;
        let reject!: (error: Error) => void;
        const ready = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
        void ready.catch(() => {});
        const exit = (code: number | null, signal: NodeJS.Signals | null): void => {
            if (exited) return;
            exited = true;
            ended();
            options.events.onExit?.(code, signal);
            reject(new Error('The provider ended before it was ready.'));
        };
        const abort = (): void => { controller.abort(); resolve(); };
        const driver: SessionDriver = {
            start() { driver.startTracked!((spawn) => spawn()); },
            startTracked(aroundSpawn) {
                if (started || controller.signal.aborted) return;
                started = true;
                // Before preparation there is no provider. Stop can verify that empty tree. The second snapshot
                // surrounds only the real spawn, excluding children another agent started during the network wait.
                aroundSpawn(() => {});
                void Promise.resolve().then(() => {
                    if (controller.signal.aborted) return null;
                    return prepare(controller.signal);
                }).then(async (factory) => {
                    if (controller.signal.aborted) return;
                    if (!factory) return;
                    inner = factory({ ...options, events: { ...options.events, onExit: exit } });
                    // Optional capabilities stay optional. In particular, a driver without stop still gets the
                    // session's original endInput/grace path, rather than an invented stop implementation.
                    if (inner.stop) driver.stop = inner.stop.bind(inner);
                    else delete driver.stop;
                    if (inner.endInput) driver.endInput = inner.endInput.bind(inner);
                    if (inner.cancel) driver.cancel = inner.cancel.bind(inner);
                    if (inner.modelState) driver.modelState = inner.modelState.bind(inner);
                    if (inner.setModel) driver.setModel = inner.setModel.bind(inner);
                    if (inner.setShellLines) driver.setShellLines = inner.setShellLines.bind(inner);
                    // LIVENESS (prism-acp 0.44.0, G-314; Tynn #926): the provider's own ping, reached through this wrapper.
                    if (inner.ping) driver.ping = inner.ping.bind(inner);
                    spawned = true;
                    aroundSpawn(() => inner!.start());
                    await inner.ready;
                    if (!controller.signal.aborted && !exited) resolve();
                }).catch(async (error: unknown) => {
                    if (controller.signal.aborted || exited) return;
                    // Credential preparation exceptions can contain a key or an HTTP response. Only this fixed
                    // message or a fixed main-process failure code crosses into the ledger or renderer.
                    const reason = mcpPreparationMessage(error);
                    // Everything was prepared and the program ran: its closed pipe is noticed before its end is, and its end says what happened (Tynn #1525).
                    if (spawned && reason === PREPARATION_FAILED) {
                        let timer: ReturnType<typeof setTimeout> | undefined;
                        await Promise.race([end, new Promise<void>((yes) => { timer = setTimeout(yes, ITS_END_MS); })]);
                        clearTimeout(timer);
                        if (controller.signal.aborted || exited) return;
                    }
                    options.events.onProtocolError?.(reason, { recoverable: false });
                    try { inner?.kill(); } catch { /* the session still owns and records a partial spawn */ }
                    finally { exit(null, null); reject(new Error(reason)); }
                });
            },
            prompt(content) {
                if (!inner || controller.signal.aborted) throw new Error('The agent is still preparing its connection.');
                return inner.prompt(content);
            },
            kill(signal) { abort(); inner?.kill(signal); },
            stop: async () => { abort(); },
            get running() { return !controller.signal.aborted && !exited && (inner?.running ?? true); },
            get cliSessionId() { return inner?.cliSessionId ?? null; },
            get processTree() { return inner?.processTree ?? null; },
            get droppedMarketplaces() { return inner?.droppedMarketplaces ?? []; },
            // When the provider last wrote a frame (G-314); `undefined` before it is up or from a driver without it.
            get lastFrameAt() { return inner?.lastFrameAt; },
            ready,
        };
        return driver;
    };
}
