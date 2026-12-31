import { describe, expect, it } from 'vitest';
import { paintedButtons, rendererSources } from './helpers/button-colours-scan.js';

/**
 * A MAIN BUTTON IS NEVER GREY IN THE DARK THEME (Tynn #1357). "Message atlas" was blue by its class and grey on the screen:
 * Fancy's plain Button brings `dark:bg-zinc-800`, which a `bg-…` class does not replace. So its colour is Fancy's (`color="blue"`).
 * A tint, which says that something is chosen or is a warning, is no colour of Fancy's: it names its dark side itself (Tynn #1365).
 */
const scan = (source: string) => paintedButtons(new Map([['a.tsx', source]])).map((p) => `${p.what} ${p.classes.join(' ')}`);

describe('a Button’s colour is Fancy’s', () => {
    const painted = paintedButtons(rendererSources());

    it('no Button is given a solid colour by a class, nor a tint that is lost in the dark theme', () => {
        expect(painted.filter((p) => p.what === 'background').map((p) => `${p.file}:${p.line} ${p.classes.join(' ')}`)).toEqual([]);
    });

    it('a tint keeps its coloured border and text in the dark theme', () => {
        expect(painted.filter((p) => p.what === 'edge').map((p) => `${p.file}:${p.line} ${p.classes.join(' ')}`)).toEqual([]);
    });

    it('no coloured Button is given another text colour', () => {
        expect(painted.filter((p) => p.what === 'text').map((p) => `${p.file}:${p.line} ${p.classes.join(' ')}`)).toEqual([]);
    });
});

describe('what the scan sees', () => {
    it.each([
        ['a kit colour', '<Button className="bg-blue-600 text-white">a</Button>', 'background bg-blue-600'],
        ['a colour of the theme', '<Button className="bg-[var(--danger)]">a</Button>', 'background bg-[var(--danger)]'],
        ['a constant', 'const p = "bg-[var(--primary)]"; const a = <HostButton className={`m-1 ${p}`}>a</HostButton>;', 'background bg-[var(--primary)]'],
        ['a button of a feature action', '<ActButton className="bg-blue-600">a</ActButton>', 'background bg-blue-600'],
        ['a function that picks', 'const chip = (on) => (on ? "bg-[var(--accent)]/15" : ""); const a = <Button className={chip(true)}>a</Button>;', 'background bg-[var(--accent)]/15'],
        ['a class over Fancy’s own colour', '<Button color="blue" className="bg-[var(--accent)]">a</Button>', 'background bg-[var(--accent)]'],
        ['another text on Fancy’s colour', '<Button color="blue" className="text-[var(--primary-fg)]">a</Button>', 'text text-[var(--primary-fg)]'],
        ['a tint with another colour in the dark', '<Button className="bg-[var(--warning)]/10 dark:bg-[var(--danger)]/10">a</Button>', 'background bg-[var(--warning)]/10'],
        ['one of several tints without its dark side', 'const tone = { a: "bg-red-500/10 dark:bg-red-500/10", b: "bg-blue-500/10" }; const x = <Button className={tone[k]}>a</Button>;', 'background bg-blue-500/10'],
        ['a tint whose border is lost', '<Button className="border-[var(--danger)] bg-[var(--danger)]/10 dark:bg-[var(--danger)]/10">a</Button>', 'edge border-[var(--danger)]'],
        ['a tint whose text is lost', '<Button className="bg-[var(--danger)]/10 text-[var(--danger)] dark:bg-[var(--danger)]/10">a</Button>', 'edge text-[var(--danger)]'],
        ['a swatch that is grey in the dark', '<Button className="bg-[var(--ws)]">a</Button>', 'background bg-[var(--ws)]'],
        ['a solid colour on a ghost, which keeps the ghost’s soft text (Tynn #1720)', '<Button variant="ghost" className="bg-[var(--primary)] text-white">a</Button>', 'background bg-[var(--primary)]'],
        ['a solid colour that names a dark one too', '<Button className="bg-blue-500 dark:bg-blue-600">a</Button>', 'background bg-blue-500'],
    ])('%s', (_name, source, finding) => {
        expect(scan(source)).toEqual([finding]);
    });

    it.each([
        ['Fancy’s own colour', '<Button color="violet" className="px-3 text-xs text-[12px]">a</Button>'],
        ['a tinted ghost, which has no dark background of its own', '<Button variant="ghost" className="bg-[var(--accent)]/15 text-[var(--fg-1)]">a</Button>'],
        ['a ghost with a solid colour and its own text in both themes', '<Button variant="ghost" className="bg-[var(--fg-1)] text-[var(--bg-0)] dark:text-[var(--bg-0)]">a</Button>'],
        ['a plain one', '<Button className="bg-[var(--bg-2)] text-[var(--fg-1)]">a</Button>'],
        ['only while the mouse is on it', '<Button className="hover:bg-[var(--primary)]">a</Button>'],
        ['a tint with its dark side', '<Button className="bg-blue-500/10 dark:bg-blue-500/20">a</Button>'],
        ['a tint with its dark side, border and text', '<Button className="border-[var(--danger)] bg-[var(--danger)]/10 text-[var(--fg-1)] dark:border-[var(--danger)] dark:bg-[var(--danger)]/10">a</Button>'],
        ['a swatch in both themes', '<Button className="bg-[var(--ws)] dark:bg-[var(--ws)]">a</Button>'],
        ['no Button', '<span className="bg-[var(--primary)]">a</span>'],
    ])('CONTROL: %s', (_name, source) => {
        expect(scan(source)).toEqual([]);
    });
});
