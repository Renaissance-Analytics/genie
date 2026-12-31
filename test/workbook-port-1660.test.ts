import { afterEach, expect, it, vi } from 'vitest';
import { WORKBOOK_PORT } from '../src/core/workbook-read.js';
import type { PreloadBridge } from '../src/renderer/bridge.js';

/** The page's end of a workbook's channel goes to main through the preload, while that workbook is read (Tynn #1660). */
const at = vi.hoisted(() => ({ exposed: new Map<string, unknown>(), sent: [] as unknown[][], said: [] as unknown[][], over: null as null | ((end: string) => void) }));
vi.mock('electron', () => ({
    contextBridge: { exposeInMainWorld: (name: string, value: unknown) => { at.exposed.set(name, value); } },
    ipcRenderer: {
        on: () => {}, removeListener: () => {}, send: (...what: unknown[]) => { at.said.push(what); }, sendSync: () => null,
        invoke: () => new Promise((resolve) => { at.over = resolve; }),
        postMessage: (...what: unknown[]) => { at.sent.push(what); },
    },
}));
afterEach(() => { vi.unstubAllGlobals(); });

it('the port of the workbook that is read goes to main; another message, another window’s, or one after its end does not', async () => {
    const heard = new Set<(event: unknown) => void>();
    const page = { addEventListener: (_: string, l: (event: unknown) => void) => { heard.add(l); }, removeEventListener: (_: string, l: (event: unknown) => void) => { heard.delete(l); } };
    await import('../src/main/preload.js');
    vi.stubGlobal('window', page);
    const say = (data: unknown, source: unknown = page) => { for (const l of heard) l({ data, source, ports: ['port'] }); };
    const { workbooks } = at.exposed.get('genie') as PreloadBridge;
    expect(heard.size).toBe(0);
    const over = workbooks!.over('a');
    say(null); say({ [WORKBOOK_PORT]: 'b' }); say({ [WORKBOOK_PORT]: 'a' }, {});
    expect(at.sent).toEqual([]);
    say({ [WORKBOOK_PORT]: 'a' });
    expect(at.sent).toEqual([['genie:workbook-begin', 'a', ['port']]]);
    workbooks!.stop('a', true); workbooks!.stop('b', false);
    expect(at.said).toEqual([['genie:workbook-stop', 'a', true], ['genie:workbook-stop', 'b', false]]);
    at.over?.('stopped');
    expect(await over).toBe('stopped');
    expect(heard.size).toBe(0);
});
