import type { DriverEvents, TurnOutcomeLike } from '../core/session.js';

/**
 * CLAUDE CODE DID NOT GET THROUGH ITS START, UNDER "ALL TOOLS" (Tynn #1192, #1218). Of a session that asks, the driver says so: it ended
 * before it was ready, did not answer in time, or answered with an error. Of one that asks nothing it says only that it ended, so Genie says
 * the rest here, in the driver's own words and shape, and ends one that did not answer as the driver does. Everything that follows from a
 * failed start is then the same whatever the agent's tool setting: the card with its reason and button, the message that is kept, the
 * account it goes back to, and the start after a new sign-in.
 *
 * It got through its start once it answered the driver's first request, or wrote anything of a conversation. Until then it ran no tool.
 */
const QUIT = 'Claude exited before permission-hook initialization completed';
/** The driver's end of a prompt whose session ended under it. */
const UNDER_IT = 'Claude exited before prompt completion';
/** The driver's two errors for a first request with no answer, and with an error as one. Any other comes with an end that is told by itself. */
const NO_ANSWER = /^the Claude CLI did not answer initialize within /, REFUSED = 'the Claude CLI refused the initialize request';
const failure = (code: 'initialize_failed' | 'initialize_timeout') => ({ code, noToolRan: true }) as const;

/** What is needed of the driver: `modelState` settles with the answer to its first request. */
interface Starts { start(): void; kill(signal?: NodeJS.Signals): void; modelState(): Promise<unknown> }

export function sayingFailedStart<D extends Starts>(events: DriverEvents, make: (events: DriverEvents) => D): D {
    // `over`: it is up, it has ended, or the driver or this said what is the matter.
    let over = false;
    const say = (problem: string, code: Parameters<typeof failure>[0]): void => {
        over = true;
        events.onProtocolError?.(problem, { recoverable: false, startFailure: failure(code) });
    };
    const quit = (outcome: TurnOutcomeLike): boolean => !over && outcome.raw === UNDER_IT && outcome.startFailure === undefined;
    const driver = make({
        ...events,
        onUpdate: (update) => { over = true; events.onUpdate?.(update); },
        onProtocolError: (problem, detail) => { if (detail?.recoverable !== true) over = true; events.onProtocolError?.(problem, detail); },
        onTurnEnd: (outcome) => { events.onTurnEnd?.(quit(outcome) ? { ...outcome, raw: QUIT, startFailure: failure('initialize_failed') } : outcome); },
        onExit: (code, signal) => {
            if (!over) say(QUIT, 'initialize_failed');
            events.onExit?.(code, signal);
        },
    });
    const start = driver.start.bind(driver);
    driver.start = () => {
        start();
        void driver.modelState().then(() => { over = true; }, (error: unknown) => {
            const said = error instanceof Error ? error.message : '', late = NO_ANSWER.test(said);
            if (over || (!late && said !== REFUSED)) return;
            say('Claude permission prompts refused: initialize failed', late ? 'initialize_timeout' : 'initialize_failed');
            driver.kill();
        });
    };
    return driver;
}
