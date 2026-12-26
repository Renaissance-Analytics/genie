// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pairKey } from '../src/core/inbox-threads.js';
import { InboxFlyout } from '../src/renderer/components/InboxFlyout.js';
import type { InboxSection } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { pressOn, typeKeys } from './helpers/typing.js';

/** THE INBOX WHILE THE MAIL CANNOT BE OPENED (Tynn #1257): it says why it is empty, and what was typed stays when it cannot be sent. */
registerAppIcons();
const WHY = 'another program is using the file';
const REFUSED = `the agents\u2019 mail cannot be opened now: ${WHY}`;
const KEY = pairKey('human', 'agent_kai');
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    const at = document.createElement('div');
    document.body.appendChild(at);
    root = createRoot(at);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const flush = async () => { for (let k = 0; k < 6; k += 1) await act(async () => { await new Promise((r) => { setTimeout(r, 0); }); }); };
const mailbox = (closed?: string): InboxSection => ({ unread: [], recent: [], threads: [], peers: [{ address: 'kai@garden', agentId: 'agent_kai', name: 'kai', reachable: true }], ...(closed ? { closed } : {}) });

describe('the Inbox while the mail cannot be opened', () => {
    it('says why; a message that is refused stays in its field, and goes once the mail is open', async () => {
        let open = false;
        const loadThread = vi.fn(async () => { if (!open) throw new Error(REFUSED); return { key: KEY, messages: [], more: false, limit: 50, focus: null } as never; });
        const send = vi.fn(async (_to: string, _text: string) => { if (!open) throw new Error(REFUSED); });
        const draw = (inbox: InboxSection) => act(() => root.render(
            <InboxFlyout value={KEY} inbox={inbox} loadThread={loadThread} searchThread={async () => null} loadQuestion={async () => null} send={send}
                attachment={async () => null} markAllRead={() => undefined} deleteThread={() => undefined} onNavigate={() => undefined} />));
        const field = () => document.querySelector<HTMLTextAreaElement>('[data-inbox-composer] textarea')!;
        const press = async () => { pressOn(document.querySelector('[data-action="inbox-send"]')); await flush(); };
        draw(mailbox(WHY));
        await flush();
        expect(document.querySelector('[data-inbox-empty]')?.textContent).toBe(`The agents\u2019 mail cannot be opened now: ${WHY}.`);
        act(() => field().focus());
        typeKeys(field(), 'ship it');
        await press();
        expect(send).toHaveBeenCalledTimes(1);
        expect(field().value).toBe('ship it');
        expect(document.querySelector('[data-inbox-error]')?.textContent).toBe(REFUSED);
        // It opens: the thread is read again by itself, and the words are still there.
        open = true;
        const asked = loadThread.mock.calls.length;
        draw(mailbox());
        await flush();
        expect(loadThread.mock.calls.length).toBe(asked + 1);
        expect(document.querySelector('[data-inbox-empty]')?.textContent).toContain('No mail yet');
        expect(document.querySelector('[data-inbox-error]')).toBeNull();
        expect(field().value).toBe('ship it');
        await press();
        expect(send).toHaveBeenCalledTimes(2);
        expect(field().value).toBe('');
    });
});
