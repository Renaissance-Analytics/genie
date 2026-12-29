import { describe, expect, it, vi } from 'vitest';
import { PREPARATION_FAILED } from '../src/core/claude-start-failure.js';
import type { DriverEvents, SessionDriver, SessionDriverFactory } from '../src/core/session.js';
import { deferredDriverFactory } from '../src/main/deferred-driver.js';

/**
 * A PROVIDER THAT QUITS THE MOMENT IT IS STARTED (Tynn #1525). Its closed pipe is often noticed before its end is, and the start then said that
 * the agent "could not prepare its private MCP connection", which was not so: everything was prepared, and the program had quit.
 */
function started(provider: (events: DriverEvents) => Promise<void>, prepare: () => void = () => {}) {
    const said: string[] = [];
    const ended: Array<number | null> = [];
    const inner: SessionDriverFactory = ({ events }) => {
        let ready!: Promise<void>;
        const driver = { start: () => { ready = provider(events); void ready.catch(() => {}); }, prompt: () => {}, kill: () => {}, running: true, cliSessionId: null, get ready() { return ready; } };
        return driver as unknown as SessionDriver;
    };
    const driver = deferredDriverFactory(async () => { prepare(); return inner; })({ events: { onProtocolError: (reason: string) => { said.push(reason); }, onExit: (code: number | null) => { ended.push(code); } } } as unknown as Parameters<SessionDriverFactory>[0]);
    driver.start();
    return { said, ended };
}
const pipeClosed = () => Promise.reject(new Error('write EPIPE'));

describe('a provider that quits the moment it is started', () => {
    it('is said to have quit, with its exit code, also when its closed pipe is noticed first', async () => {
        const { said, ended } = started((events) => { setTimeout(() => events.onExit?.(1, null), 40); return pipeClosed(); });
        await vi.waitFor(() => { expect(ended).toHaveLength(1); });
        expect([said, ended]).toEqual([[], [1]]);
    });

    it('CONTROL: one that does not answer as it should and does not quit keeps the fixed words, and is ended once', async () => {
        const { said, ended } = started(pipeClosed);
        await vi.waitFor(() => { expect(ended).toHaveLength(1); }, { timeout: 5_000 });
        expect([said, ended]).toEqual([[PREPARATION_FAILED], [null]]);
    });

    it('CONTROL: what fails before any provider is started is said at once', async () => {
        const provider = vi.fn(pipeClosed);
        const { said } = started(provider, () => { throw new Error('no connection'); });
        await vi.waitFor(() => { expect(said).toEqual([PREPARATION_FAILED]); }, { timeout: 300 });
        expect(provider).not.toHaveBeenCalled();
    });
});
