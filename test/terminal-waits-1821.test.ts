import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { needsYouCount, noticeClass, type DeckItem } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { isNoticeToast } from '../src/core/genie-notices.js';
import { seenTail } from '../src/core/terminal-surface.js';
import { groupWaiting, waitingBadges, waitingKind } from '../src/core/waiting.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { TerminalAsks } from '../src/main/terminal-asks.js';
import { TerminalHost, type PtyPort } from '../src/main/terminal-host.js';

/**
 * AN AGENT'S TERMINAL THAT WAITS FOR THE PERSON STAYS ON ITS ROW AND IN THE COUNT UNTIL IT IS ANSWERED (Tynn #1821). It was one signal to
 * one window: after a reload, with the window closed or during Do Not Disturb, nothing in Genie showed that it waited.
 * The real terminal host and the real answer of a pressed button; only the process under the terminal is made up.
 */
const NL = '\n', CR = String.fromCharCode(13), ESC = String.fromCharCode(27);

function computer(now: () => number = Date.now) {
    let said: (id: string, data: string) => void = () => {}, ended: (id: string, code: number) => void = () => {}, n = 0;
    const port: PtyPort = {
        open: (o) => ({ id: o.id ?? `term_${++n}`, pid: 3000 + n, shell: 'bash', scrollback: '' }),
        write: () => true, resize: () => true, kill: () => true, scrollback: () => undefined,
        onData: (l) => { said = l; return () => {}; }, onExit: (l) => { ended = l; return () => {}; },
    };
    const host = new TerminalHost(port), asks = new TerminalAsks(host, now);
    let changes = 0;
    asks.onChange(() => { changes += 1; });
    return {
        host, asks, changes: () => changes, prints: (id: string, text: string) => { said(id, text); }, ends: (id: string) => { ended(id, 0); },
        opens: (forPerson = false, agent = 'atlas'): string => {
            const { id } = host.open({ workspaceId: 'ws_1', cwd: '/w' });
            asks.opened({ terminalId: id, workspaceId: 'ws_1', agentId: `agent_${agent}`, agentName: agent, forPerson });
            return id;
        },
        waits: () => asks.items().map((i) => i.terminal),
    };
}
describe('when it waits', () => {
    it('opened for the person: from then until it ends, whatever is typed in it', () => {
        const c = computer(), id = c.opens(true);
        expect(c.waits()).toEqual([id]);
        c.host.write(id, 'yes\r');
        c.prints(id, 'Open this page to sign in.' + NL);
        expect(c.waits()).toEqual([id]);
        c.ends(id);
        expect(c.waits()).toEqual([]);
    });

    it('what it prints asks for a code: then, and not before; one item, however often it asks', () => {
        const c = computer(), id = c.opens();
        c.prints(id, 'Publishing…' + NL);
        expect(c.waits()).toEqual([]);
        c.prints(id, 'Enter one-time ');
        c.prints(id, 'password: ');
        c.prints(id, '\rEnter one-time password: ');
        expect(c.waits()).toEqual([id]);
    });

    it('a line entered in it answers it; letters typed before Enter do not', () => {
        const c = computer(), id = c.opens();
        c.prints(id, 'Password: ');
        c.host.write(id, '12');
        expect(c.waits()).toEqual([id]);
        c.host.write(id, '3456\r');
        expect(c.waits()).toEqual([]);
        // What it says of the answer asks nothing; a prompt that stands open again does.
        c.prints(id, NL + 'Checking the one-time password…' + NL);
        expect(c.waits()).toEqual([]);
        c.prints(id, 'Password: ');
        expect(c.waits()).toEqual([id]);
    });

    it('what it says of the answer comes in pieces: it does not stay waiting for it', () => {
        const c = computer(), id = c.opens();
        c.prints(id, 'Password: ');
        c.host.write(id, '123456' + CR);
        c.prints(id, NL + 'Checking the one-time password');
        c.prints(id, '…' + NL);
        expect(c.waits()).toEqual([]);
        // CONTROL: one that asks again, in pieces too, waits until it is answered.
        c.prints(id, 'Pass');
        c.prints(id, 'word: ');
        expect(c.waits()).toEqual([id]);
    });

    it('it goes on by itself: what it prints next no longer asks', () => {
        const c = computer(), id = c.opens();
        c.prints(id, 'Press Enter to open the browser' + NL);
        expect(c.waits()).toEqual([id]);
        c.prints(id, 'x'.repeat(500) + NL);
        expect(c.waits()).toEqual([]);
    });

    it('a prompt in colours, and a wheel that turned on its line before it, are read as the person sees them', () => {
        const c = computer(), id = c.opens();
        c.prints(id, `${ESC}[2K\r- working\r| working\r${ESC}[1m${ESC}[33mPassword:${ESC}[0m `);
        expect(c.waits()).toEqual([id]);
    });

    it('CONTROL: a terminal the person opened, and one that is closed, ask for nobody', () => {
        const c = computer(), { id } = c.host.open({ workspaceId: 'ws_1', cwd: '/w' });
        c.prints(id, 'Password: ');
        expect(c.waits()).toEqual([]);
        const mine = c.opens(true);
        c.host.close(mine);
        expect(c.waits()).toEqual([]);
    });

    it('whoever shows it is told of each change, and of nothing else', () => {
        const c = computer(), id = c.opens(), before = c.changes();
        c.prints(id, 'Compiling 12 files' + NL);
        expect(c.changes()).toBe(before);
        c.prints(id, 'Password: ');
        expect(c.changes()).toBe(before + 1);
        c.host.write(id, 'x\r');
        expect(c.changes()).toBe(before + 2);
    });
});

describe('what is shown of it', () => {
    const one = (): DeckItem => { const c = computer(); c.opens(true); return c.asks.items()[0]!; };

    it('is on its agent’s row as a terminal, counts once, and comes as a card that stays', () => {
        const item = one();
        expect(item).toMatchObject({ agentId: 'agent_atlas', agentName: 'atlas', workspaceId: 'ws_1', title: 'atlas needs you in a terminal' });
        expect(waitingKind(item)).toBe('terminal');
        expect(waitingBadges([item, { ...item, id: 'terminal-asks:other' }]).map((b) => b.label)).toEqual(['2 terminals']);
        expect(groupWaiting([item], new Set(['agent_atlas'])).byAgent.get('agent_atlas')).toEqual([item]);
        expect(needsYouCount([item])).toBe(1);
        expect(noticeClass(item)).toBe('action');
        expect(isNoticeToast(item, new Set(['agent_atlas']))).toBe(true);
    });

    it('offers Show terminal and Done', () => {
        const { answer } = one();
        expect(answer.kind === 'inline' ? answer.options.map((o) => o.label) : []).toEqual(['Show terminal', 'Done']);
    });

    it('Done puts it away, and it is asked again when the terminal asks again; Show terminal leaves it where it is', async () => {
        const c = computer(), id = c.opens(true), item = c.asks.items()[0]!;
        const ports = { deckItems: () => c.asks.items(), terminalAsks: c.asks } as unknown as DeckAnswerPorts;
        const press = (optionId: string) => answerDeck({ kind: 'deck.answer', item: { id: item.id }, optionId, note: '' } as DeckAnswerAction, ports);
        // Where no window can show it (a phone), it says where it can be, and it waits on.
        await expect(press('show-terminal')).rejects.toThrow('Open this workspace’s Terminals on a computer with Genie.');
        expect(c.waits()).toEqual([id]);
        await press('done');
        expect(c.waits()).toEqual([]);
        await expect(press('done')).rejects.toThrow();
        c.prints(id, NL + 'Password: ');
        expect(c.waits()).toEqual([id]);
        expect(resolveDeckAnswer(item, 'done')).toEqual({ kind: 'terminal-done', id: item.id });
    });
});

describe('Done, and the prompt still stands', () => {
    const PROMPT = 'Enter one-time password: ', AGAIN = `${ESC}[1G${ESC}[0J${PROMPT}${ESC}[26G`;
    const putAway = (forPerson: boolean) => {
        const c = computer(), id = c.opens(forPerson);
        c.prints(id, 'packed file 90' + NL + PROMPT);
        expect(c.waits(), 'CONTROL: it waits').toEqual([id]);
        expect(c.asks.done(`terminal-asks:${id}`)).toBe(true);
        return { c, id, before: c.changes() };
    };

    it.each([[false, 'that asked by what it printed'], [true, 'opened for the person']] as const)('the same line drawn again, as a program does when its terminal gets another size, is no new ask (%s: %s)', (forPerson, _which) => {
        const { c, id, before } = putAway(forPerson);
        c.prints(id, AGAIN);
        c.prints(id, AGAIN);
        // In two pieces, and with what the person has typed of it since.
        c.prints(id, `${ESC}[1G${ESC}[0JEnter one-time password`);
        c.prints(id, `: 12${ESC}[28G`);
        // The whole screen drawn again, where a move of the cursor ends the line before it.
        c.prints(id, `${ESC}[Hpacked file 90${ESC}[2;1H${PROMPT}`);
        expect([c.waits(), c.changes()]).toEqual([[], before]);
    });

    it('once a line was entered the same prompt is a new ask', () => {
        const { c, id } = putAway(false);
        c.prints(id, AGAIN);
        c.host.write(id, '12');
        c.prints(id, AGAIN);
        expect(c.waits()).toEqual([]);
        c.host.write(id, '3456' + CR);
        c.prints(id, NL + 'That one is not right.' + NL + PROMPT);
        expect(c.waits()).toEqual([id]);
    });

    it('another question is a new ask at once', () => {
        const { c, id } = putAway(false);
        c.prints(id, NL + 'Publish it for everyone? (y/n) ');
        expect(c.waits()).toEqual([id]);
    });
});

/** What the console of Windows sends (recorded on a test machine): it draws the whole screen, the empty lines below too, and moves the cursor back up. */
describe('on Windows, where the whole screen is drawn again', () => {
    const PROMPT = 'Enter one-time password:', ROWS = 46;
    /** From the top, or from where the cursor stood; the cursor is then at `row`, `column`. */
    const screen = (lines: readonly string[], row: number, column: number, from = `${ESC}[H`): string =>
        `${ESC}[?25l${from}${[...lines, ...Array<string>(ROWS - lines.length).fill('')].map((l) => `${l}${ESC}[K`).join(CR + NL)}${ESC}[${row};${column}H${ESC}[?25h`;
    const putAway = () => {
        const c = computer(), id = c.opens();
        c.prints(id, `${ESC}[?9001h${ESC}[?1004h`);
        c.prints(id, `${ESC}[?25l${ESC}[2J${ESC}[m${ESC}[H${ESC}]0;C:/Windows/System32/cmd.exe${String.fromCharCode(7)}${ESC}[?25h`);
        c.prints(id, screen([PROMPT], 1, 26, ''));
        c.prints(id, screen([PROMPT], 1, 26, `${ESC}[8;44;98t${ESC}[H`));
        expect(c.waits(), 'CONTROL: it waits').toEqual([id]);
        return { c, id, done: () => { expect(c.asks.done(`terminal-asks:${id}`)).toBe(true); return c.changes(); } };
    };

    it('after Done the prompt drawn again is no new ask; once a line was entered the same prompt is', () => {
        const { c, id, done } = putAway(), before = done();
        c.prints(id, screen([PROMPT], 1, 26));
        c.prints(id, screen([PROMPT], 1, 26));
        // With what was typed of it since.
        c.host.write(id, '12');
        c.prints(id, '12');
        c.prints(id, screen([`${PROMPT} 12`], 1, 28));
        expect([c.waits(), c.changes()]).toEqual([[], before]);
        c.host.write(id, '3456');
        c.host.write(id, CR);
        c.prints(id, '3');
        c.prints(id, `${ESC}[?25l456${CR}${NL}That one is not right.${CR}${NL}${screen([PROMPT], 3, 26, '')}`);
        expect(c.waits()).toEqual([id]);
    });

    it('Done is said with a piece typed already, and that is taken back: no new ask', () => {
        const { c, id, done } = putAway();
        c.prints(id, '12');
        c.prints(id, screen([`${PROMPT} 12`], 1, 28));
        const before = done();
        c.prints(id, screen([`${PROMPT} 12`], 1, 28));
        c.prints(id, screen([`${PROMPT} 1`], 1, 27));
        c.prints(id, screen([PROMPT], 1, 26));
        expect([c.waits(), c.changes()]).toEqual([[], before]);
    });

    it('another question is a new ask at once', () => {
        const { c, id, done } = putAway();
        done();
        c.prints(id, screen([PROMPT, 'Publish it for everyone? (y/n)'], 2, 32));
        expect(c.waits()).toEqual([id]);
    });

    it('CONTROL: a line that is ended asks nothing, when the cursor stands on the empty one below it', () => {
        const { c, id } = putAway();
        c.host.write(id, `123456${CR}`);
        c.prints(id, screen([`${PROMPT} 123456`, 'Checking the one-time password'], 3, 1));
        // And where it stands a little way in on that line.
        c.prints(id, screen([`${PROMPT} 123456`, 'Checking the one-time password'], 3, 5));
        expect(c.waits()).toEqual([]);
    });
});

describe('on Windows, a screen that comes in two parts', () => {
    const PROMPT = 'Enter one-time password:', REST = Array<string>(45).fill(`${CR}${NL}${ESC}[K`).join('');
    const AGAIN = `${ESC}[?25l${ESC}[H${PROMPT}${ESC}[K${REST}${ESC}[1;26H${ESC}[?25h`;
    const ANEW = `${ESC}[?25l456${CR}${NL}That one is not right.${CR}${NL}${PROMPT}${ESC}[K${REST}${ESC}[3;26H${ESC}[?25h`;
    const SIZED = AGAIN.replace(`${ESC}[H`, `${ESC}[8;44;98t${ESC}[H`);
    const fresh = () => { const c = computer(), id = c.opens(); return { c, id }; };
    const waiting = () => { const at = fresh(); at.c.prints(at.id, AGAIN); expect(at.c.waits()).toEqual([at.id]); return at; };
    const putAway = () => { const at = waiting(); expect(at.c.asks.done(`terminal-asks:${at.id}`)).toBe(true); return at; };
    const entered = () => { const at = putAway(); at.c.host.write(at.id, `123456${CR}`); at.c.prints(at.id, '123'); return at; };
    const anew = () => { const at = entered(); at.c.prints(at.id, ANEW); expect(at.c.waits()).toEqual([at.id]); return at; };
    /** Cut at every place, also inside a mark: what waits at the end, and how often that changed on the way. */
    const everyCut = (from: () => { c: ReturnType<typeof computer>; id: string }, text: string) => {
        const seen = new Map<string, number>();
        for (let i = 1; i < text.length; i += 1) {
            const { c, id } = from(), before = c.changes();
            c.prints(id, text.slice(0, i));
            c.prints(id, text.slice(i));
            const is = `${c.waits().length} waits, ${c.changes() - before} changes`;
            seen.set(is, seen.get(is) ?? i);
        }
        return [...seen.entries()];
    };

    it.each([['the first prompt', fresh, AGAIN, '1 waits, 1 changes'], ['the same prompt drawn again while it waits', waiting, SIZED, '1 waits, 0 changes'],
        ['the same prompt drawn again after Done', putAway, SIZED, '0 waits, 0 changes'], ['the prompt that comes after an answer', entered, ANEW, '1 waits, 1 changes'],
        ['that one drawn again', anew, SIZED, '1 waits, 0 changes']] as const)('%s', (_what, from, text, expected) => {
        expect(everyCut(from, text)).toEqual([[expected, 1]]);
    });

    it('Done is pressed between the two parts: the prompt drawn again is still no new ask', () => {
        for (let i = 1; i < AGAIN.length; i += 1) {
            const { c, id } = waiting();
            c.prints(id, AGAIN.slice(0, i));
            expect(c.asks.done(`terminal-asks:${id}`)).toBe(true);
            c.prints(id, AGAIN.slice(i));
            c.prints(id, AGAIN);
            expect(c.waits(), `cut at ${i}`).toEqual([]);
        }
    });
});

/** Recorded too: a program hid the cursor itself. The console then sends no mark for it and no move back up: its drawing ends at the right edge of the last empty line. */
describe('on Windows, when the program hides the cursor itself', () => {
    const PROMPT = 'Enter one-time password:', HIDES = `${ESC}[2J${ESC}[m${ESC}]0;C:/tools/node/node.exe${String.fromCharCode(7)}${ESC}[?25l`;
    const FILES = Array.from({ length: 23 }, (_x, i) => `packed file ${i + 38}`);
    const sized = (lines: readonly string[], rows: number, size = '') => `${size}${ESC}[H${[...lines, ...Array<string>(rows - lines.length).fill('')].map((l) => `${l}${ESC}[K`).join(CR + NL)}${ESC}[98C`;
    const BIGGER = `${ESC}[8;44;98t`, WRONG = `${CR}${NL}That one is not right.${CR}${NL}${PROMPT} `;
    interface Screen { readonly above: readonly string[]; readonly start: string; readonly row: number }
    const few: Screen = { above: [], start: `${ESC}[H${PROMPT} `, row: 1 };
    const full: Screen = { above: FILES, start: `${ESC}[H${FILES.join(CR + NL)}${CR}${NL}${PROMPT}${ESC}[56C`, row: 24 };
    const first = (s: Screen) => { const c = computer(), id = c.opens(); c.prints(id, HIDES); c.prints(id, s.start); expect(c.waits()).toEqual([id]); return { c, id }; };
    const putAway = (s: Screen) => { const at = first(s); expect(at.c.asks.done(`terminal-asks:${at.id}`)).toBe(true); return at; };
    const answered = (s: Screen) => { const at = first(s); at.c.host.write(at.id, `123456${CR}`); at.c.prints(at.id, `${ESC}[${s.row};26H123456`); expect(at.c.waits()).toEqual([]); return at; };
    const second = (s: Screen) => { const at = answered(s); at.c.prints(at.id, WRONG); expect(at.c.waits()).toEqual([at.id]); return at; };
    const before = (s: Screen) => [...s.above, PROMPT], after = (s: Screen) => [...s.above, `${PROMPT} 123456`, 'That one is not right.', PROMPT];

    describe.each([['a screen with one line', few], ['a full screen', full]] as const)('%s', (_what, s) => {
        it('a question after an answer is found, as often as it comes, and goes when the program goes on', () => {
            const { c, id } = first(s), once = c.changes();
            c.prints(id, sized(before(s), 44, BIGGER));
            c.prints(id, sized(before(s), 30));
            expect([c.waits(), c.changes()], 'drawn again, it waits on').toEqual([[id], once]);
            c.host.write(id, `123456${CR}`);
            c.prints(id, `${ESC}[${s.row};26H123456`);
            expect(c.waits()).toEqual([]);
            c.prints(id, WRONG);
            expect(c.waits(), 'the second question').toEqual([id]);
            const twice = c.changes();
            c.prints(id, sized(after(s), 40));
            expect([c.waits(), c.changes()], 'that one drawn again').toEqual([[id], twice]);
            c.host.write(id, `123456${CR}`);
            c.prints(id, `${ESC}[${s.row + 2};26H123456`);
            for (const line of ['Thank you.', 'line 1', 'line 2']) { c.prints(id, `${CR}${NL}${line}`); expect(c.waits()).toEqual([]); }
            c.prints(id, `${CR}${NL}${PROMPT} `);
            expect(c.waits(), 'the third question').toEqual([id]);
        });

        it.each([0, 1, 2])('drawn again %i times and then Done: drawn again it is no new ask, and once a line was entered the same prompt is', (drawn) => {
            const { c, id } = first(s);
            for (let i = 0; i < drawn; i += 1) c.prints(id, sized(before(s), 44));
            expect(c.asks.done(`terminal-asks:${id}`)).toBe(true);
            const was = c.changes();
            c.prints(id, sized(before(s), 44, BIGGER));
            c.prints(id, sized(before(s), 30));
            expect([c.waits(), c.changes()]).toEqual([[], was]);
            c.host.write(id, `123456${CR}`);
            c.prints(id, `${ESC}[${s.row};26H123456`);
            c.prints(id, WRONG);
            expect(c.waits()).toEqual([id]);
        });

        it.each([['while it waits', first, before], ['after Done', putAway, before], ['a second question', second, after]] as const)('drawn again in two parts, cut at every place: %s', (_name, from, lines) => {
            const text = sized(lines(s), 44, BIGGER);
            for (const again of [false, true]) for (let i = 1; i < text.length; i += 1) {
                const { c, id } = from(s), waits = c.waits(), was = c.changes();
                if (again) c.prints(id, text);
                c.prints(id, text.slice(0, i));
                c.prints(id, text.slice(i));
                expect([c.waits(), c.changes() - was], `cut at ${i}, ${again ? 'the second time' : 'the first time'}`).toEqual([waits, 0]);
            }
        });

        it('Done is pressed between the two parts: the prompt drawn again is still no new ask', () => {
            const text = sized(before(s), 44, BIGGER);
            for (let i = 1; i < text.length; i += 1) {
                const { c, id } = first(s);
                c.prints(id, text.slice(0, i));
                expect(c.asks.done(`terminal-asks:${id}`)).toBe(true);
                c.prints(id, text.slice(i));
                c.prints(id, text);
                expect(c.waits(), `cut at ${i}`).toEqual([]);
            }
        });
    });

    it('a program that begins after an answer, hides the cursor and asks on a cleared screen is found', () => {
        const c = computer(), id = c.opens();
        c.prints(id, `${PROMPT} `);
        c.host.write(id, `123456${CR}`);
        c.prints(id, HIDES);
        c.prints(id, few.start);
        expect(c.waits()).toEqual([id]);
    });

    it('a question below lines that were drawn over is found', () => {
        const { c, id } = answered(few);
        c.prints(id, `${ESC}[HPublishing${ESC}[K${CR}${NL}Step 2${ESC}[K${CR}${NL}${PROMPT} `);
        expect(c.waits()).toEqual([id]);
    });
});

describe('what is seen of a terminal on Linux is as it was', () => {
    it.each([
        ['lines and a prompt', `packed file 90${CR}${NL}Enter one-time password: `, 'packed file 90\nEnter one-time password: '],
        ['Node draws its prompt again', `Password: ${ESC}[1G${ESC}[0JPassword: ${ESC}[11G`, 'Password: Password: '],
        ['a wheel, with the cursor hidden', `${ESC}[?25l| wait${CR}/ wait${CR}${ESC}[32m- wait${ESC}[0m`, '- wait'],
        ['empty lines after a question', `Password:${NL}${NL}`, 'Password:\n\n'],
        ['a move to another line', `Password:${NL}${ESC}[5;1HOK`, 'Password:\nOK'],
    ])('%s', (_what, raw, seen) => { expect(seenTail(raw)).toBe(seen); });
});

describe('Genie wires it', () => {
    const source = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*\/\/.*$/, '')).join(NL);
    it('the host keeps it, says it in its list, tells its windows of a change, and gives it to the tool and to the answers', () => {
        const host = source('../src/main/genie-host.ts');
        expect(host).toMatch(/new TerminalAsks\(terminalHost\)/);
        expect(host).toContain('...terminalAsks.items()');
        expect(host.match(/terminalAsks\.onChange\(/g)).toHaveLength(2);
        expect(host.match(/^\s+terminalAsks,$/gm)).toHaveLength(2);
        expect(source('../src/main/host-mcp.ts')).toContain('ports.terminalAsks!.opened(terminal)');
    });
    it('no window is sent a signal of its own for it any more', () => {
        for (const p of ['../src/main/main.ts', '../src/main/host-mcp.ts', '../src/renderer/App.tsx']) expect(source(p)).not.toMatch(/terminal-needs-you|TERMINAL_NEEDS_YOU/);
    });
});
