import { readFileSync } from 'node:fs';
import { contrastRatio, type Theme } from '../../src/core/workspace-color.js';

/**
 * HOW WELL A TEXT READS WHERE IT STANDS (Tynn #1379), worked out from its classes and from tokens.css: every tint under it is
 * laid over what is below, and the text is compared with the colour that comes out.
 */
const css = readFileSync(new URL('../../src/renderer/tokens.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
function block(selector: string): Map<string, string> {
    const at = css.indexOf(`${selector} {`);
    if (at < 0) throw new Error(`tokens.css has no ${selector}`);
    return new Map([...css.slice(at, css.indexOf('}', at)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}
const LIGHT = block(':root');
const TOKENS: Record<Theme, Map<string, string>> = { light: LIGHT, dark: new Map([...LIGHT, ...block('.dark, [data-theme="dark"]')]) };

/** `var(--warning)`, or a hex, as the hex it is in this theme. */
export function hexOf(value: string, theme: Theme): string {
    const name = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    if (name) {
        const next = TOKENS[theme].get(name);
        if (!next) throw new Error(`tokens.css has no ${name}`);
        return hexOf(next, theme);
    }
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`not a colour this reads: ${value}`);
    return value;
}

export interface Layer { colour: string; share: number }

/** A background class as a layer: `bg-[var(--x)]`, `bg-[var(--x)]/10`, or a `color-mix` with transparent (`status` is its agent's colour). */
function layerOf(utility: string, status: string | null): Layer {
    // Fancy's own, where no theme of Fancy's has set another.
    const fancy = /^bg-\[color:var\(--fancy-[a-z-]+,var\(--color-([a-z]+-\d+)\)\)\]$/.exec(utility);
    if (fancy) return { colour: `var(--${fancy[1]})`, share: 1 };
    const plain = /^bg-\[(var\(--[\w-]+\))\](?:\/(\d+))?$/.exec(utility);
    if (plain) return { colour: plain[1]!, share: Number(plain[2] ?? 100) / 100 };
    const mixed = /^bg-\[color-mix\(in_srgb,(var\(--[\w-]+\))_(\d+)%,transparent\)\]$/.exec(utility);
    if (!mixed) throw new Error(`not a background this reads: ${utility}`);
    const colour = mixed[1] === 'var(--agent-status)' ? status : mixed[1]!;
    if (!colour) throw new Error('whose status?');
    return { colour, share: Number(mixed[2]) / 100 };
}

/** One hex laid over another. */
function over(below: string, layer: Layer, theme: Theme): string {
    const top = hexOf(layer.colour, theme);
    return `#${[1, 3, 5].map((i) => Math.round(parseInt(top.slice(i, i + 2), 16) * layer.share + parseInt(below.slice(i, i + 2), 16) * (1 - layer.share)).toString(16).padStart(2, '0')).join('')}`;
}
export const stack = (ground: string, layers: readonly Layer[], theme: Theme): string => layers.reduce((below, l) => over(below, l, theme), hexOf(ground, theme));

/** What Fancy's plain Button brings, which stands wherever the classes name nothing for that theme. */
const FANCY = {
    light: { bg: 'var(--surface)', hover: 'var(--zinc-50)', text: 'var(--zinc-700)' },
    dark: { bg: 'var(--zinc-800)', hover: 'var(--zinc-700)', text: 'var(--zinc-300)' },
} as const;

/** The last class of this kind that names a colour, under exactly this prefix (`dark:hover:` is not `dark:`): ours before Fancy's own. */
const named = (classes: readonly string[], prefix: string, kind: 'bg-[' | 'text-[var('): string | undefined => {
    const all = classes.filter((c) => c.startsWith(prefix + kind)).map((c) => c.slice(prefix.length));
    return all.filter((c) => !c.startsWith('bg-[color:var(--fancy-')).at(-1) ?? all.at(-1);
};

/** Its background, as a layer over what it stands on. */
export function backOf(el: Element, theme: Theme, { hover = false, status = null }: { hover?: boolean; status?: string | null } = {}): Layer {
    const classes = [...el.classList], button = el.tagName === 'BUTTON', dark = theme === 'dark' ? 'dark:' : '';
    const own = (prefix: string) => named(classes, prefix, 'bg-[');
    const said = hover
        ? own(`${dark}hover:`) ?? (button ? null : own('hover:') ?? own(dark) ?? own(''))
        : own(dark) ?? (button && dark ? null : own(''));
    if (said) return layerOf(said, status);
    return { colour: button ? FANCY[theme][hover ? 'hover' : 'bg'] : 'var(--surface)', share: button ? 1 : 0 };
}

/** The colour of its text. */
export function textOf(el: Element, theme: Theme): string {
    const classes = [...el.classList], button = el.tagName === 'BUTTON', dark = theme === 'dark' ? 'dark:' : '';
    const said = named(classes, dark, 'text-[var(') ?? (button && dark ? undefined : named(classes, '', 'text-[var('));
    const colour = said ? /^text-\[(var\(--[\w-]+\))\]$/.exec(said)?.[1] : button ? FANCY[theme].text : undefined;
    if (!colour) throw new Error(`no text colour this reads: ${el.className}`);
    return hexOf(colour, theme);
}

/** The contrast of its text, on the colour it ends up on: 1 to 21. */
export const reads = (el: Element, theme: Theme, ground: string, under: readonly Layer[], hover = false): number =>
    contrastRatio(textOf(el, theme), stack(ground, [...under, backOf(el, theme, { hover })], theme));
