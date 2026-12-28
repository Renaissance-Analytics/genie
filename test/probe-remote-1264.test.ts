import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeRemote, type GenieBridge, type ProbedRemote } from '../src/renderer/bridge.js';

/** A window's connection to another machine is on its page only for a probe that main enabled (Tynn #1264), as `genieTest` is. */
const link: ProbedRemote = { bridge: {} as GenieBridge, state: () => ({ connected: true, isOwner: false, workspaceId: 'w' }) };
afterEach(() => vi.unstubAllGlobals());

describe('the connection to the host, for a probe', () => {
    it('is given in test mode, and taken back when it is gone', () => {
        const page: { genieTestMode: boolean; genieTestRemote?: ProbedRemote } = { genieTestMode: true };
        vi.stubGlobal('window', page);
        probeRemote(link);
        expect(page.genieTestRemote).toBe(link);
        probeRemote(null);
        expect(page.genieTestRemote).toBeUndefined();
    });

    it.each([false, undefined])('is never given without it (%s)', (genieTestMode) => {
        const page = { genieTestMode };
        vi.stubGlobal('window', page);
        probeRemote(link);
        expect(page).toEqual({ genieTestMode });
    });
});
