import { describe, expect, it } from 'vitest';
import { paintedButtons, rendererSources } from './helpers/button-colours-scan.js';

/**
 * A MAIN BUTTON IS NEVER GREY IN THE DARK THEME (Tynn #1357). "Message atlas" was blue by its class and grey on the screen:
 * Fancy's plain Button brings `dark:bg-zinc-800`, which a `bg-…` class does not replace. So its colour is Fancy's (`color="blue"`).
 */

/**
 * Still painted by a class, and not main buttons: they need a dark tint, not a solid colour. How many each file has, and what
 * they are. THIS LIST ONLY GETS SHORTER: a new one is refused, and one that is mended is taken off.
 */
const TINTED: Readonly<Record<string, { readonly count: number; readonly why: string }>> = {
    'components/AddWorkspaceWizard.tsx': { count: 3, why: 'the step you are on, and how to bring a monorepo in: the tint is what is chosen' },
    'components/AgentView.tsx': { count: 4, why: 'log in, try again with an account, move now: a warning’s own tint' },
    'components/AgiRemoteChoice.tsx': { count: 1, why: 'where it is kept: the tint is what is chosen' },
    'components/ChatFlyout.tsx': { count: 5, why: 'the same warnings, in the chat' },
    'components/Dashboard.tsx': { count: 1, why: 'what waits on an agent: one tint for each kind' },
    'components/SaveToRepoDialog.tsx': { count: 2, why: 'mine or theirs: the tint is what is chosen' },
    'components/WorkspaceColorPicker.tsx': { count: 1, why: 'a swatch: the colour is what it offers' },
};
const isTint = (c: string): boolean => /\/\d+$/.test(c) || c === 'bg-[var(--ws)]';
const scan = (source: string) => paintedButtons(new Map([['a.tsx', source]])).map((p) => `${p.what} ${p.classes.join(' ')}`);

describe('a Button’s colour is Fancy’s', () => {
    const painted = paintedButtons(rendererSources());

    it('no Button is given a solid colour by a class', () => {
        expect(painted.filter((p) => p.what === 'background' && !p.classes.every(isTint)).map((p) => `${p.file}:${p.line} ${p.classes.join(' ')}`)).toEqual([]);
    });

    it('no coloured Button is given another text colour', () => {
        expect(painted.filter((p) => p.what === 'text').map((p) => `${p.file}:${p.line} ${p.classes.join(' ')}`)).toEqual([]);
    });

    it('the tinted ones are those on the list, no more and no fewer', () => {
        const found: Record<string, number> = {};
        for (const p of painted) if (p.what === 'background' && p.classes.every(isTint)) found[p.file] = (found[p.file] ?? 0) + 1;
        expect(found).toEqual(Object.fromEntries(Object.entries(TINTED).map(([file, { count }]) => [file, count])));
        expect(Object.values(TINTED).reduce((sum, { count }) => sum + count, 0)).toBeLessThanOrEqual(17);
    });
});

describe('what the scan sees', () => {
    it.each([
        ['a kit colour', '<Button className="bg-blue-600 text-white">a</Button>', 'background bg-blue-600'],
        ['a colour of the theme', '<Button className="bg-[var(--danger)]">a</Button>', 'background bg-[var(--danger)]'],
        ['a constant', 'const p = "bg-[var(--primary)]"; const a = <HostButton className={`m-1 ${p}`}>a</HostButton>;', 'background bg-[var(--primary)]'],
        ['a function that picks', 'const chip = (on) => (on ? "bg-[var(--accent)]/15" : ""); const a = <Button className={chip(true)}>a</Button>;', 'background bg-[var(--accent)]/15'],
        ['a class over Fancy’s own colour', '<Button color="blue" className="bg-[var(--accent)]">a</Button>', 'background bg-[var(--accent)]'],
        ['another text on Fancy’s colour', '<Button color="blue" className="text-[var(--primary-fg)]">a</Button>', 'text text-[var(--primary-fg)]'],
        ['a solid colour that names a dark one too', '<Button className="bg-blue-500 dark:bg-blue-600">a</Button>', 'background bg-blue-500'],
    ])('%s', (_name, source, finding) => {
        expect(scan(source)).toEqual([finding]);
    });

    it.each([
        ['Fancy’s own colour', '<Button color="violet" className="px-3 text-xs text-[12px]">a</Button>'],
        ['a ghost', '<Button variant="ghost" className="bg-[var(--primary)] text-white">a</Button>'],
        ['a plain one', '<Button className="bg-[var(--bg-2)] text-[var(--fg-1)]">a</Button>'],
        ['only while the mouse is on it', '<Button className="hover:bg-[var(--primary)]">a</Button>'],
        ['a tint with its dark side', '<Button className="bg-blue-500/10 dark:bg-blue-500/20">a</Button>'],
        ['no Button', '<span className="bg-[var(--primary)]">a</span>'],
    ])('CONTROL: %s', (_name, source) => {
        expect(scan(source)).toEqual([]);
    });
});
