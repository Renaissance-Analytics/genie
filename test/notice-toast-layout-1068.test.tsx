// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { SECURITY_NOBODY_MS, SecurityNoticeBook } from '../src/core/security-notices.js';
import { addCue, cueOfAction, NO_CUES } from '../src/core/sound-cues.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { drawNoticeToasts } from './helpers/deck-on-dashboard.js';

/*
 * A TOAST CARD IS READ, NOT CRUSHED (Tynn #1068/#1118; seen on the 1050-wide shots of run 1217-035748-f817de). A toast is
 * 372 px wide: the Deck row's buttons beside its title crushed a security alert's title to a word a line, and covered the
 * "Open … in your browser" title outright. On a toast card the title and why come first, the buttons on a row of their own
 * under them. And the detail a chip opens is a popover out of the chip strip: in the strip the Dashboard's width (it scrolls
 * sideways at 1050) cut its lines off, and the ACTION toasts covered it. Portaled, above the toast column, its width the
 * window's.
 */
const NOW = 1_800_000_000_000;
const ALERT = { key: 'acme/app:code-scanning:7', kind: 'code-scanning' as const, number: 7, ref: 'acme/app#7', title: 'Uncontrolled data used in path expression', repo: 'acme/app', severity: 'high', url: 'https://github.com/acme/app/security/code-scanning/7', at: NOW, handled: null, github: null };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

describe('a toast card', () => {
    it('draws its title and why first, and its buttons on a row of their own under them, never beside the title', () => {
        // No agent was handed it (Tynn #1195), and the minute one may take is over: it asks the person.
        let now = NOW;
        const book = new SecurityNoticeBook({ now: () => now });
        book.add([ALERT]);
        now += SECURITY_NOBODY_MS;
        const item = book.items()[0]!;
        const html = drawNoticeToasts([item], NOW);
        const card = html.slice(html.indexOf(`data-notice-toast="${item.id}"`));
        const title = card.indexOf(`data-deck-title="${item.id}"`);
        const why = card.indexOf(`data-deck-why="${item.id}"`);
        const firstButton = card.indexOf('data-approval-option=');
        expect(title).toBeGreaterThan(-1);
        expect(why).toBeGreaterThan(title);
        expect(firstButton).toBeGreaterThan(why);
        // Both of its buttons are there, under it.
        expect(card).toMatch(/data-approval-option="open"[\s\S]*data-approval-option="dismiss"/);
    });
});

describe('the detail an alert\'s Activity row opens (Tynn #1134; was its chip)', () => {
    it('is a popover out of the row, sized by the window, and says its event once', () => {
        const about = (n: number) => ({ ref: `acme/app#${n}`, title: `${ALERT.title} ${n}`, repo: ALERT.repo, severity: ALERT.severity, url: `https://github.com/acme/app/security/code-scanning/${n}`, deckId: `genie:security:acme/app:code-scanning:${n}` });
        const cues = addCue(NO_CUES, cueOfAction({ agentId: null, kind: 'ghsecurity', alerts: [about(7), about(8), about(9)] }, [], NOW, 'cue-sec')!);
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        act(() => root!.render(<SoundCuesContext.Provider value={{ cues, osAgentId: null }}><ActivityTab /></SoundCuesContext.Provider>));
        act(() => { (host!.querySelector('[data-cue-open]') as HTMLButtonElement).click(); });
        const detail = document.querySelector('[data-cue-detail="cue-sec"]');
        expect(detail).not.toBeNull();
        expect(host.querySelector('[data-cue-detail]')).toBeNull();
        expect(detail!.closest('[data-activity-row]')).toBeNull();
        expect((detail!.getAttribute('class') ?? '').split(/\s+/)).toContain('max-w-[calc(100vw-2rem)]');
        expect(detail!.querySelector('[data-cue-detail-heading]')?.textContent).toBe('Security alert · 3 alerts');
        expect(detail!.querySelectorAll('[data-cue-about]')).toHaveLength(3);
    });
});
