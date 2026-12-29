// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GenieMailItem, GenieMailList } from '../src/core/genie-mail-inbox.js';
import { GenieMailPage, type MailCame } from '../src/renderer/components/PersonInbox.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * WHOSE MAIL IS SHOWN CAN BE READ IN BOTH THEMES (Tynn #1447). Fancy's ghost Button brings a `dark:text-…` and a
 * `dark:hover:bg-…` of its own, which a plain `text-…` or `hover:bg-…` class does not replace: the chosen one was light grey on white.
 * Here the classes it ends up with are looked up in tokens.css; scripts/mail-empty-cdp.mjs measures what the real app paints.
 */
const css = readFileSync('src/renderer/tokens.css', 'utf8').split('\r').join('');
const darkAt = css.indexOf('.dark, [data-theme="dark"] {');
const DARK = css.slice(darkAt, css.indexOf('\n}', darkAt));
const said = (text: string, name: string): string | null => new RegExp(`--${name}: *([^;]+);`).exec(text)?.[1]?.trim() ?? null;
/** What a class names (`[var(--fg-1)]`, Fancy's `[color:var(--fancy-x,var(--color-zinc-300))]`) as the hex it is in that theme. */
function hex(value: string, dark: boolean): string {
    if (/^#[0-9a-f]{6}$/i.test(value)) return value;
    const [, name, other] = /^var\(--([\w-]+)(?:,(.+))?\)$/.exec(value.replace(/^\[(?:color:)?(.+)\]$/, '$1')) ?? [];
    const found = name === undefined ? undefined : (dark ? said(DARK, name) : null) ?? said(css, name.replace(/^color-/, '')) ?? other;
    // Never passed over: without a colour this cannot read, the test would look at another one.
    if (!found) throw new Error(`not a colour this test can read: ${value}`);
    return hex(found, dark);
}
function luminance(h: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string): number => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
/** The colour that wins: one for the mouse over one for the theme, that over a plain one. */
function wins(classes: readonly string[], kind: 'text' | 'bg', dark: boolean, hover: boolean): string {
    for (const variant of [...(dark && hover ? ['dark:hover:'] : []), ...(hover ? ['hover:'] : []), ...(dark ? ['dark:'] : []), '']) {
        const start = `${variant}${kind}-`;
        const found = classes.filter((c) => c.startsWith(start)).map((c) => c.slice(start.length)).filter((v) => !/^(?:transparent|xs|sm|base|left|center|right)$/.test(v));
        if (found.length > 0) return hex(found.at(-1)!, dark);
    }
    throw new Error(`no ${kind} colour in: ${classes.join(' ')}`);
}

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('the chosen one of the buttons that say whose mail is shown', () => {
    const item: GenieMailItem = { id: 'm1', from: 'app@example.test', fromName: null, to: [], subject: 's', snippet: '', at: 0, unread: false, attachments: 0, inboxes: [], workspaces: [] };
    const list: GenieMailList = { items: [item], total: 3, unread: 0, show: null, groups: [{ id: 'ws-s', name: 'storefront', count: 2, unread: 0 }, { id: 'ws-b', name: 'billing', count: 1, unread: 0 }] };

    /** The buttons are there for who may also delete and mark as read. */
    const never = (): Promise<MailCame> => new Promise(() => {});

    it.each([['light', false], ['light', true], ['dark', false], ['dark', true]] as const)('%s, the mouse on it: %s', async (theme, hover) => {
        await act(async () => { root.render(<GenieMailPage changed={1} openId={null} now={0} onOpen={() => {}} list={async () => list} read={() => new Promise(() => {})} whose={async () => ({ all: [], none: [], workspaces: [] })} remove={never} readAll={never} />); });
        await act(settle);
        const pill = document.querySelector('[data-mail-show="all"]')!, dark = theme === 'dark';
        expect(pill.getAttribute('aria-pressed')).toBe('true');
        const classes = pill.className.split(/\s+/);
        expect(contrast(wins(classes, 'text', dark, hover), wins(classes, 'bg', dark, hover))).toBeGreaterThan(7);
    });
});
