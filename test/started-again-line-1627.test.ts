import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backIn, BringBack, type BringBackPorts } from '../src/core/bring-back.js';
import { chatMessages } from '../src/core/chat-view.js';
import { cutWork, keptCut, TEXT_KEPT, type CutWork } from '../src/core/cut-work.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { toStreamEvent, type StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { openAgentThread, openDurableStore, readHistory, readWholeHistory, RUN_FIELD } from '../src/core/thread-store.js';

/**
 * "The agent goes on with its work" opens with what Genie told the agent at THAT restart (Tynn #1627). A saved chat has no row where a
 * run began: read again after a stop, a line got the words of a later restart.
 */
describe('the line of a restart, in a chat read from its file', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1627-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    const agent = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' }), fidelity: 'declared' as const };
    const line = (what: string): StreamEvent => ({ kind: 'notice', level: 'info', message: `Started again after the restart: ${what}. The agent goes on with its work.`, chat: true });
    const told = (text: string): StreamEvent => ({ kind: 'message', speaker: 'peer', peerName: 'genie', text, behind: 'Genie told atlas to go on with its work' });
    const says = (text: string): StreamEvent => ({ kind: 'message', speaker: 'agent', peerName: null, text });

    /** What the chat has of each restart, `live` being the rows of a run that goes on now. */
    async function chat(runs: readonly (readonly [string, readonly StreamEvent[]])[], live: readonly StreamEvent[] = []) {
        const store = openDurableStore(dir), id = mintAgentId();
        for (const [run, rows] of runs) await openAgentThread(store, id).record(rows.map((r) => ({ ...JSON.parse(JSON.stringify(r)), [RUN_FIELD]: run })));
        const saved = await readHistory(store, id, { limit: 100 });
        expect(saved.rows).toEqual((await readWholeHistory(store, id, { limit: 100 })).rows);
        const rows = [...saved.rows.map((r) => ({ id: `h${r.position}`, event: r.event, at: r.at })), ...live.map((event, i) => ({ id: `l${i}`, event, at: null }))];
        return chatMessages({ agent, session: null, rows }).filter((m) => m.who === 'system').map((m) => [m.text.replace(/^.*restart: /, '').replace(/\. The agent.*$/, ''), m.carried]);
    }

    it('after two restarts each line opens with its own words, whichever of the two was written first', async () => {
        expect(await chat([['a', [line('1 helper'), told('Go on, first.'), says('ok')]], ['b', [told('Go on, second.'), line('2 helpers'), says('ok')]]]))
            .toEqual([['1 helper', 'Go on, first.'], ['2 helpers', 'Go on, second.']]);
        expect(await chat([['a', [told('Go on, first.'), line('1 helper')]], ['b', [line('2 helpers'), told('Go on, second.')]]]))
            .toEqual([['1 helper', 'Go on, first.'], ['2 helpers', 'Go on, second.']]);
    });

    it('a line whose words are not known does not open, also when a later restart has words', async () => {
        const later: readonly StreamEvent[] = [told('Go on, second.'), says('ok')];
        expect(await chat([['a', [line('1 helper')]], ['b', later]])).toEqual([['1 helper', undefined], ['Genie told atlas to go on with its work', 'Go on, second.']]);
        // The words of the restart before it are not its own either.
        expect(await chat([['a', later], ['b', [line('2 helpers')]]])).toEqual([['Genie told atlas to go on with its work', 'Go on, second.'], ['2 helpers', undefined]]);
    });

    it('beside a run that goes on now', async () => {
        const began = { kind: 'run', provider: 'claude' } as unknown as StreamEvent;
        expect(await chat([['a', [line('1 helper')]]], [began, told('Go on, now.'), line('2 helpers')])).toEqual([['1 helper', undefined], ['2 helpers', 'Go on, now.']]);
    });

    it('a row of the earlier run that reached the file late still belongs to it', async () => {
        expect(await chat([['a', [line('1 helper')]], ['b', [line('2 helpers')]], ['a', [told('Go on, first.')]], ['b', [told('Go on, second.')]]]))
            .toEqual([['1 helper', 'Go on, first.'], ['2 helpers', 'Go on, second.']]);
    });
});

/**
 * Measured with Claude Code 2.1.358 (2026-12-30): told to run `bash wait-for.sh flag-of-the-helper .`, the helper ran it without the dot,
 * under other words. The whole text was compared, so when the helper's turn was over the line said that it had finished without the
 * command, which ran. In 27 other rounds the text was the same and the line right.
 */
describe('the line of a restart, and a command that the helper wrote a little differently', () => {
    const H = 'a52c0b4e65964a493';
    const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
    const helper = () => task({ event: 'started', taskId: H, toolUseId: 'toolu_h', taskType: 'local_agent', description: 'helper of the build', isBackgrounded: true });
    const over = () => task({ event: 'ended', taskId: H, status: 'completed', summary: 'It waits.' });
    const command = (id: string, line: string, description: string, owner: string | null = H) => [
        { sessionUpdate: 'tool_call', toolCallId: `toolu_${id}`, name: 'Bash', title: 'Bash', status: 'pending' },
        { sessionUpdate: 'tool_call_update', toolCallId: `toolu_${id}`, status: 'completed', rawInput: { command: line, run_in_background: true, description }, rawOutput: 'started' },
        task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_bash', description, isBackgrounded: true, ...(owner === null ? {} : { parentTaskId: owner }) }),
    ];
    const rows = (...updates: Record<string, unknown>[]): TimedEvent[] => updates.flatMap((u, i) => { const event = toStreamEvent(u); return event ? [{ id: `r${i}`, event, at: 1_000 + i }] : []; });
    const cutOf = (line: string, owner: string | null = H): CutWork => cutWork(rows(helper(), ...command('b1', line, 'Run it in background', owner)), 5_000);

    /** What the line says after each of these came, the asking's own turn over. */
    const lines = (cut: CutWork, ...steps: Record<string, unknown>[][]): string[] => run(cut, [], steps).said;
    /** The same, and how often the agent was asked. `during`: what came in the turn of the asking, the helper's own start aside. */
    function run(cut: CutWork, during: Record<string, unknown>[], steps: Record<string, unknown>[][] = []): { said: string[]; asks: number; open: string[] } {
        const said: string[] = [], got: Record<string, unknown>[] = [];
        let asks = 0;
        let ended = 0;
        const ports = {
            ready: () => true, ask: () => { asks += 1; }, release: () => undefined, releaseIntoTurn: () => undefined, say: (words: string) => { said.push(words); }, goesOn: () => false, goOn: () => undefined, letGo: () => undefined,
            keep: () => undefined, rows: () => rows(...got), turnsEnded: () => ended, lastEnd: () => 'replied', lastBegun: () => true, inTurn: () => false, later: () => () => undefined,
        } as unknown as BringBackPorts;
        const bring = new BringBack(cut, 'You were restarted.', ports);
        bring.step();
        got.push(helper(), ...during);
        const open = bring.stillOpen().tasks.map((t) => t.id);
        ended = 1;
        bring.step();
        for (const step of steps) { got.push(...step); bring.taskChanged(); }
        return { said, asks, open };
    }

    it('THE MEASURED CASE: it runs, so it counts as started again, also once the helper is done', () => {
        expect(lines(cutOf('bash wait-for.sh flag-of-the-helper .'), command('b2', 'bash wait-for.sh flag-of-the-helper', 'Restart the wait'), [over()]))
            .toEqual(['Started again after the restart: 1 helper, 1 background command.']);
    });

    it.each([
        ['a full stop at the end', 'npm run build', 'npm run build.'],
        ['quotes', 'tail -f main.log', 'tail -f "main.log"'],
        ['spaces', 'npm run build', 'npm  run build '],
    ])('%s: the same command, in either order, of the helper or of the agent', (_what, before, now) => {
        expect([...backIn(cutOf(before), rows(helper(), ...command('b2', now, 'Again')))].sort()).toEqual([H, 'b1'].sort());
        expect([...backIn(cutOf(now), rows(helper(), ...command('b2', before, 'Again')))].sort()).toEqual([H, 'b1'].sort());
        expect([...backIn(cutOf(before, null), rows(...command('b2', now, 'Again', null)))]).toEqual(['b1']);
    });

    it.each([
        ['the same program with another script', 'bash build.sh', 'bash test.sh'],
        ['the same script with another target', 'bash build.sh linux', 'bash build.sh windows'],
        ['an argument more', 'bash deploy.sh', 'bash deploy.sh staging'],
        ['another folder first', 'npm run build', 'cd /work/other && npm run build'],
        ['the same words in another order', 'cp one two', 'cp two one'],
        ['a word that only begins alike', 'npm run build', 'npm run build-docs'],
        ['a folder above', 'ls', 'ls ..'],
        ['the same command of another helper', 'npm run build', 'npm run build', 'a_other'],
        ['the same command of the agent itself', 'npm run build', 'npm run build', null],
    ])('CONTROL: %s is another command, also under the same description', (_what, before, now, owner?: string | null) => {
        const by = owner === undefined ? H : owner;
        expect([...backIn(cutOf(before), rows(helper(), ...command('b2', now, 'Run it in background', by)))]).toEqual([H]);
        expect([...backIn(cutOf(now), rows(helper(), ...command('b2', before, 'Run it in background', by)))]).toEqual([H]);
    });

    const two = (a: string, b: string): CutWork => cutWork(rows(helper(), ...command('b1', a, 'The first wait'), ...command('b3', b, 'The second wait')), 5_000);

    it('the very same text goes first, and one that was started answers for one', () => {
        expect([...backIn(two('npm test .', 'npm test'), rows(helper(), ...command('n1', 'npm test', 'x')))].sort()).toEqual([H, 'b3'].sort());
        expect([...backIn(two('npm test', 'npm test'), rows(helper(), ...command('n1', 'npm test', 'x')))]).toHaveLength(2);
        expect([...backIn(two('npm test', 'npm test'), rows(helper(), ...command('n1', 'npm test', 'x'), ...command('n2', 'npm test .', 'y')))]).toHaveLength(3);
    });

    it('THE SAME COMMAND TWICE, started once: one is back, and nobody says which of them is lost', () => {
        expect(lines(two('npm test', 'npm test .'), command('n1', 'npm test', 'x'), [over()]))
            .toEqual(['Started again after the restart: 1 helper, 1 of 2 background commands. Not clear: The second wait (one of those with this command was started again).']);
    });

    it('a helper that started another command: that is said, and the old one is called neither lost nor started', () => {
        expect(lines(cutOf('bash steps.sh one'), command('b2', 'bash steps.sh two', 'Another'), [over()]))
            .toEqual(['Started again after the restart: 1 helper. Not clear: Run it in background (its helper started another command after the restart: bash steps.sh two).']);
    });

    it('beside one that is known to be back', () => {
        expect(lines(two('bash steps.sh one', 'npm test'), [...command('b2', 'bash steps.sh two', 'Another'), ...command('b4', 'npm test', 'Again')], [over()]))
            .toEqual(['Started again after the restart: 1 helper, 1 of 2 background commands. Not clear: The first wait (its helper started another command after the restart: bash steps.sh two).']);
    });

    describe('a text that is not known to its end', () => {
        const long = (end: string): string => `node build.mjs ${'--flag '.repeat(400)}${end}`;
        /** As a stored row has a very long command: its beginning, and a mark. */
        const shortened = (text: string): string => `${text.slice(0, 2_400)}…`;
        const started = (line: string, owner: string | null = H) => command('b2', line, 'Run it in background', owner);
        const NOT_CLEAR = 'Not clear: Run it in background (a command that begins the same was started after the restart, and only the beginning is known).';

        it('kept with the chat, it is cut: the same beginning is neither started again nor lost', () => {
            expect(long('one').length).toBeGreaterThan(TEXT_KEPT);
            for (const now of [long('two'), long('one')]) {
                expect([...backIn(keptCut(cutOf(long('one'))), rows(helper(), ...started(now)))]).toEqual([H]);
                expect(lines(keptCut(cutOf(long('one'))), started(now), [over()])).toEqual([`Started again after the restart: 1 helper. ${NOT_CLEAR}`]);
            }
        });

        it('shortened in the row, on either side: the same', () => {
            for (const [before, now] of [[shortened(long('one')), shortened(long('two'))], [long('one'), shortened(long('one'))], [shortened(long('one')), long('one')]] as const) {
                expect([...backIn(cutOf(before), rows(helper(), ...started(now)))]).toEqual([H]);
                expect(lines(cutOf(before), started(now), [over()])).toEqual([`Started again after the restart: 1 helper. ${NOT_CLEAR}`]);
            }
        });

        it('CONTROL: known to its end, a long one is compared to its end', () => {
            expect([...backIn(cutOf(long('one')), rows(helper(), ...started(long('one'))))].sort()).toEqual([H, 'b1'].sort());
            expect([...backIn(cutOf(long('one')), rows(helper(), ...started(long('two'))))]).toEqual([H]);
        });

        it('CONTROL: a short one that is known whole is another command than a long one that begins with it', () => {
            for (const now of [long('one'), shortened(long('one'))]) {
                expect(lines(cutOf('node build.mjs'), started(now), [over()])[0]).toContain('its helper started another command after the restart');
            }
            expect(lines(keptCut(cutOf(long('one'))), started('node build.mjs'), [over()])[0]).toContain('its helper started another command after the restart');
        });

        it('the agent is not asked for it again, which would start it twice; if this process ends first, the next one still is told of it', () => {
            const kept = keptCut(cutWork(rows(...command('b1', long('one'), 'Run it in background', null)), 5_000));
            const got = run(kept, started(long('one'), null));
            expect([got.asks, got.open]).toEqual([1, ['b1']]);
            expect(got.said).toEqual([NOT_CLEAR]);
            expect(run(kept, []).asks, 'CONTROL: with nothing started it is asked for once more').toBe(2);
        });
    });

    it('CONTROL: a helper that ended with nothing started finished without it', () => {
        expect(lines(cutOf('bash steps.sh one'), [over()]))
            .toEqual(['Started again after the restart: 1 helper, 0 of 1 background command. Not started again: Run it in background (its helper finished without it).']);
    });
});
