// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pairKey } from '../src/core/inbox-threads.js';
import { isPersonInbox, PERSON_INBOX } from '../src/core/person-inbox.js';
import type { RailItem } from '../src/core/rail-view.js';
import { Sidebar } from '../src/renderer/components/Sidebar.js';

/**
 * THE SIDEBAR'S INBOX ROW (Tynn #742; what it opens changed in Tynn #1135). #742 put an Inbox row under the Dashboard,
 * one click from the rail, with its unread count. Since #1135 the drawer it opens is Genie Mail (the hosted Mailpit),
 * not the AgentInbox mail agents sent the person: test/inbox-genie-mail-1135.test.tsx holds what is in it. Held here:
 * the row and its route value.
 */
const noop = () => {};

describe('the route', () => {
    it('`inbox=you` is the Inbox drawer; the threads (``), a thread and a message are the AgentInbox', () => {
        expect(PERSON_INBOX).toBe('you');
        expect(isPersonInbox('you')).toBe(true);
        for (const v of ['', pairKey('human', 'agent_atlas'), 'msg_3', null, undefined]) expect(isPersonInbox(v)).toBe(false);
    });
});

describe('the rail row toggles the drawer (live DOM)', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });

    it('a click toggles it', () => {
        let toggled = 0;
        act(() => root.render(<Sidebar route="genie://dashboard" deckCount={0} workspaces={[]} available={['dashboard']} onNavigate={noop} railStorage={null}
            personInbox={{ unread: 2, open: false, onToggle: () => { toggled += 1; } }} />));
        const el = host.querySelector<HTMLElement>('[data-person-inbox-row]');
        if (!el) throw new Error('no row');
        act(() => el.click());
        expect(toggled).toBe(1);
    });
});

const ws = (id: string): RailItem => ({ id, path: `/w/${id}`, name: id, count: 1, alert: null } as RailItem);
function memory(collapsed: boolean): Pick<Storage, 'getItem' | 'setItem'> {
    const data = new Map<string, string>([['genie.rail.collapsed', collapsed ? '1' : '0']]);
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}
const rail = (personInbox: Parameters<typeof Sidebar>[0]['personInbox'], collapsed = false) => renderToStaticMarkup(
    <Sidebar route="genie://dashboard" deckCount={0} workspaces={[ws('tynn')]} available={['dashboard', 'genie', 'workspace', 'settings']} onNavigate={noop} railStorage={memory(collapsed)}
        {...(personInbox ? { personInbox } : {})} />,
);

describe('the rail row', () => {
    it('expanded: Inbox, right under the Dashboard, with the unread count', () => {
        const html = rail({ unread: 3, open: false, onToggle: noop });
        expect(html).toMatch(/data-nav="genie:\/\/dashboard"[\s\S]*data-person-inbox-row="closed"[\s\S]*data-nav="genie:\/\/agent\/genie"/);
        expect(html).toContain('data-person-inbox-badge="3"');
        expect(html).toContain('>Inbox<');
        expect(rail({ unread: 3, open: true, onToggle: noop })).toContain('data-person-inbox-row="open"');
    });

    it('no unread (0) or not read yet (null): the row, and no count — never a 0', () => {
        for (const unread of [0, null]) {
            const html = rail({ unread, open: false, onToggle: noop });
            expect(html).toContain('data-person-inbox-row');
            expect(html).not.toContain('data-person-inbox-badge');
        }
    });

    it('collapsed: still one click, its count said in words', () => {
        const html = rail({ unread: 2, open: false, onToggle: noop }, true);
        expect(html).toContain('data-rail="collapsed"');
        expect(html).toContain('data-person-inbox-row');
        expect(html).toContain('2 unread');
    });

    it('CONTROL: no inbox wired, no row', () => {
        expect(rail(undefined)).not.toContain('data-person-inbox-row');
    });
});
