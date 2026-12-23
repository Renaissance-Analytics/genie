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
 * one click from the rail, with its unread count. Since #1135 it is Genie Mail (the hosted Mailpit), not the AgentInbox mail
 * agents sent the person, and since #1258 a page: test/inbox-page-1258.test.tsx holds the page. Held here: the row and the
 * route value of its old panel.
 */
const noop = () => {};

describe('the route', () => {
    it('`inbox=you` is the Inbox; the threads (``), a thread and a message are the AgentInbox', () => {
        expect(PERSON_INBOX).toBe('you');
        expect(isPersonInbox('you')).toBe(true);
        for (const v of ['', pairKey('human', 'agent_atlas'), 'msg_3', null, undefined]) expect(isPersonInbox(v)).toBe(false);
    });
});

describe('the rail row opens the page (live DOM)', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });

    it('a click goes to it, from another page and from one mail back to the list', () => {
        const went: string[] = [];
        for (const route of ['genie://dashboard', 'genie://mail/m4']) {
            act(() => root.render(<Sidebar route={route} deckCount={0} workspaces={[]} available={['dashboard', 'mail']} onNavigate={(r) => { went.push(r); }} railStorage={null} unreadMail={2} />));
            const el = host.querySelector<HTMLElement>('[data-nav="genie://mail"]');
            if (!el) throw new Error('no row');
            act(() => el.click());
        }
        expect(went).toEqual(['genie://mail', 'genie://mail']);
    });
});

const ws = (id: string): RailItem => ({ id, path: `/w/${id}`, name: id, count: 1, alert: null } as RailItem);
function memory(collapsed: boolean): Pick<Storage, 'getItem' | 'setItem'> {
    const data = new Map<string, string>([['genie.rail.collapsed', collapsed ? '1' : '0']]);
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}
const rail = (unreadMail: number | null, collapsed = false, available: Parameters<typeof Sidebar>[0]['available'] = ['dashboard', 'mail', 'genie', 'workspace', 'settings']) => renderToStaticMarkup(
    <Sidebar route="genie://dashboard" deckCount={0} workspaces={[ws('tynn')]} available={available} onNavigate={noop} railStorage={memory(collapsed)} unreadMail={unreadMail} />,
);

describe('the rail row', () => {
    it('expanded: Inbox, right under the Dashboard, with the unread count', () => {
        const html = rail(3);
        expect(html).toMatch(/data-nav="genie:\/\/dashboard"[\s\S]*data-nav="genie:\/\/mail"[\s\S]*data-nav="genie:\/\/agent\/genie"/);
        expect(html).toContain('data-person-inbox-badge="3"');
        expect(html).toContain('>Inbox<');
    });

    it('no unread (0) or not read yet (null): the row, and no count — never a 0', () => {
        for (const unread of [0, null]) {
            const html = rail(unread);
            expect(html).toContain('data-nav="genie://mail"');
            expect(html).not.toContain('data-person-inbox-badge');
        }
    });

    it('collapsed: still one click, its count said in words', () => {
        const html = rail(2, true);
        expect(html).toContain('data-rail="collapsed"');
        expect(html).toContain('data-nav="genie://mail"');
        expect(html).toContain('2 unread');
    });

    it('CONTROL: a window without the page has no row', () => {
        expect(rail(3, false, ['dashboard', 'genie'])).not.toContain('genie://mail');
    });
});
