import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { DesktopNotices, type SystemNotice } from '../src/main/desktop-notices.js';

/**
 * A PRESS ON A DESKTOP NOTICE REACHES GENIE, HOWEVER LONG IT HAS STOOD THERE (Tynn #1817). Electron holds a notice only weakly: one that
 * nothing else held was gone with the next clean-up of the memory, and the press on it did nothing. The desktop here holds them as Electron
 * does, and the clean-up is the real one.
 */
class Notice extends EventEmitter implements SystemNotice {
    shown = 0;
    closed = 0;
    show(): void { this.shown += 1; }
    close(): void { this.closed += 1; }
}
function desktop() {
    const on: Array<WeakRef<Notice>> = [];
    return {
        make: (): Notice => { const n = new Notice(); on.push(new WeakRef(n)); return n; },
        says: (i: number, what: 'click' | 'close' | 'failed', event?: object): boolean => on[i]?.deref()?.emit(what, event) ?? false,
        at: (i: number) => on[i]?.deref(),
    };
}
setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;
const turn = () => new Promise<void>((done) => { setTimeout(done, 0); });
const cleaned = async () => { for (let i = 0; i < 3; i += 1) { await turn(); collect(); } await turn(); };

describe('a notice on the desktop', () => {
    it('CONTROL: one that nothing holds is gone with the clean-up, and its press reaches nobody', async () => {
        const d = desktop();
        let pressed = 0;
        (() => { const n = d.make(); n.on('click', () => { pressed += 1; }); n.show(); })();
        await cleaned();
        expect([d.says(0, 'click'), pressed]).toEqual([false, 0]);
    });

    it('is still there after the clean-up, and its press arrives once', async () => {
        const d = desktop(), notices = new DesktopNotices(d.make);
        let pressed = 0;
        notices.show('A', 'b', () => { pressed += 1; });
        await cleaned();
        expect(notices.held).toBe(1);
        d.says(0, 'click');
        expect([pressed, notices.held]).toEqual([1, 0]);
    });

    it.each([['closed', 'close', {}], ['closed without a word why', 'close', undefined], ['not shown', 'failed', {}]] as const)('%s: it is let go', async (_how, what, event) => {
        const d = desktop(), notices = new DesktopNotices(d.make);
        notices.show('A', 'b', () => {});
        d.says(0, what, event);
        expect(notices.held).toBe(0);
        await cleaned();
        expect(d.at(0)).toBeUndefined();
    });

    it('on Windows it slid into the notification centre: a press there arrives; taken away there, it is let go', async () => {
        const d = desktop(), notices = new DesktopNotices(d.make);
        let pressed = 0;
        notices.show('A', 'b', () => { pressed += 1; });
        d.says(0, 'close', { reason: 'timedOut' });
        await cleaned();
        d.says(0, 'click');
        expect(pressed).toBe(1);
        notices.show('A', 'b');
        d.says(1, 'close', { reason: 'userCanceled' });
        expect(notices.held).toBe(0);
    });

    it('taken off by Genie, it is closed and let go; made and not shown, it is not held', () => {
        const d = desktop(), notices = new DesktopNotices(d.make), one = notices.make('A', 'b')!;
        expect(notices.held).toBe(0);
        one.show();
        expect(notices.held).toBe(1);
        one.close();
        expect([notices.held, d.at(0)?.closed]).toEqual([0, 1]);
    });

    it('a desktop that never says that one is closed: the oldest goes off it, and the list does not grow', () => {
        const all: Notice[] = [], notices = new DesktopNotices(() => { const n = new Notice(); all.push(n); return n; });
        for (let i = 0; i < 103; i += 1) notices.show(String(i), 'b');
        expect(notices.held).toBe(100);
        expect(all.map((n) => n.closed)).toEqual(all.map((_n, i) => (i < 3 ? 1 : 0)));
    });

    it('a system that shows none: nothing happens', () => {
        const notices = new DesktopNotices(() => null);
        notices.show('A', 'b', () => {});
        expect([notices.make('A', 'b'), notices.held]).toEqual([null, 0]);
    });
});

describe('no notice is made anywhere else', () => {
    it('Genie makes one in one line, for DesktopNotices; a window’s own page has the browser’s, which holds it while it stands', () => {
        const made = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).flatMap((f) => readFileSync(join('src', f), 'utf8').split('\n')
            .filter((line) => /new\s+(?:\w+\.)*Notification\(/.test(line)).map((line) => `${f.replaceAll('\\', '/')}: ${/new DesktopNotices\(.*new Notification\(/.test(line) ? 'held' : 'not held'}`));
        expect(made.toSorted()).toEqual(['main/main.ts: held', 'renderer/use-alerts.ts: not held']);
    });
});
