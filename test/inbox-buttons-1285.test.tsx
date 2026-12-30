// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inboxThreads, pairKey, type ThreadMail } from '../src/core/inbox-threads.js';
import { hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { InboxFlyout, type InboxFlyoutProps } from '../src/renderer/components/InboxFlyout.js';
import type { InboxSection, InboxThreadView } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/** THE AGENTINBOX SAYS WHAT IT DOES (Tynn #1285): each of its buttons works from the press until its answer, and why not is said where it was pressed. */
registerAppIcons();
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); vi.useRealTimers(); vi.restoreAllMocks(); box.remove(); document.body.innerHTML = ''; });
const find = <E extends HTMLElement = HTMLButtonElement>(selector: string) => document.querySelector<E>(selector);
const text = (selector: string) => find(selector)?.textContent ?? null;
const click = (selector: string) => { const el = find(selector); if (!el) throw new Error(`nothing to press: ${selector}`); return act(async () => { el.click(); }); };
const works = (selector: string) => [find(selector)?.getAttribute('aria-busy') ?? null, find(selector)?.disabled ?? null];
const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const field = (selector: string) => { const at = find<HTMLElement>(selector)!; return (at.matches('input, textarea') ? at : at.querySelector('input, textarea')) as HTMLInputElement | HTMLTextAreaElement; };
const type = (selector: string, value: string) => act(async () => {
    const el = field(selector), kind = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true }));
});
const CLOSED = 'the connection closed';
/** Work that answers when the test says. */
function later<A extends readonly unknown[], R>() {
    const asked: A[] = [], open: { yes: (r: R) => void; no: (e: Error) => void }[] = [];
    return { asked, run: (...args: A) => { asked.push(args); return new Promise<R>((yes, no) => { open.push({ yes, no }); }); }, yes: (r: R, at = 0) => act(async () => { open[at]!.yes(r); }), no: (why: string, at = 0) => act(async () => { open[at]!.no(new Error(why)); }) };
}
type Load = Parameters<InboxFlyoutProps['loadThread']>[0];
const DRAFT = '[data-inbox-draft]', SEND = '[data-action="inbox-send"]', READ = '[data-action="inbox-mark-all-read"]', NEWEST = '[data-action="inbox-back-to-newest"]', ATTACH = '[data-action="attach-files"]';
const DELETE = '[data-action="inbox-delete-thread"]', SURE = '[data-action="inbox-confirm-delete"]', LEAVE = '[data-action="inbox-cancel-delete"]', DIALOG = '[data-inbox-confirm-delete]';
const REFUSED = '[data-action-refused="feature.act"]', NOT_SENT = '[data-action-refused="feature.once"]';
const T = Date.UTC(2026, 9, 20, 12, 0, 0);

/** Each inbox has agents and mail of its own: the window keeps what is under way by them. */
let inboxes = 0;
async function inbox(over: Partial<InboxFlyoutProps> = {}, view: Partial<InboxThreadView> = {}) {
    const n = ++inboxes, ATLAS = `agent_atlas${n}`, WREN = `agent_wren${n}`, names: Record<string, string> = { human: 'you', [ATLAS]: 'atlas', [WREN]: 'wren' };
    let seq = 0;
    const mail: ThreadMail[] = [];
    const comes = (from: string, words: string, attachments: ThreadMail['attachments'] = []) => { seq += 1; mail.push({ seq, id: `msg_${n}_${seq}`, from, to: 'human', text: words, attachments, sentAt: new Date(T + seq * 60_000).toISOString(), readAt: null }); };
    comes(ATLAS, 'The first note'); comes(ATLAS, 'The second note', [{ id: `att_${n}`, name: 'report.txt', size: 3 }]); comes(WREN, 'Another note');
    const atlas = pairKey('human', ATLAS), wren = pairKey('human', WREN);
    const load = later<[Load], InboxThreadView | null>(), asked: Load[] = [], went: (string | null)[] = [], said: { title: string; body: string; stays: true }[] = [];
    const send = later<[string, string, readonly string[]], void>(), file = later<[string], { name: string; base64: string } | null>(), read = later<[], unknown>(), gone = later<[string], unknown>(), picked = later<[], string[]>();
    const answer = (req: Load): InboxThreadView => ({ key: req.key ?? atlas, messages: mail.filter((m) => pairKey(m.from, m.to) === (req.key ?? atlas)) as never, more: false, limit: 50, focus: null, ...view });
    let value: string | null = atlas, held = false, absent: readonly string[] = [];
    const section = (): InboxSection => ({ unread: mail as never, peers: [[ATLAS, 'atlas'], [WREN, 'wren']].filter(([id]) => !absent.includes(id!)).map(([id, name]) => ({ address: `orbit:claude:${id}`, agentId: id!, name: name!, reachable: true })), recent: [], threads: inboxThreads(mail, (p) => names[p] ?? p), uncollected: 0 });
    const draw = () => act(async () => { root.render(
        <InboxFlyout value={value} inbox={section()} loadThread={(req) => { asked.push(req); return held ? load.run(req) : Promise.resolve(answer(req)); }}
            searchThread={async (key, query) => ({ key, query, hits: mail.filter((m) => pairKey(m.from, m.to) === key) as never, total: 2 })} loadQuestion={async () => null}
            send={send.run} attachment={file.run} markAllRead={read.run} deleteThread={gone.run} pickFiles={picked.run} onLater={(s) => { said.push(s); }} onNavigate={(to) => { went.push(to); }} {...over} />); });
    const go = (to: string | null) => { value = to; return draw(); };
    await draw();
    return { atlas, wren, asked, load, answer, went, said, send, file, read, gone, picked, go, draw, comes, ATLAS, hold: () => { held = true; }, without: (id: string) => { absent = [id]; return draw(); }, note: (k: number) => `msg_${n}_${k}`, to: `orbit:claude:${ATLAS}`, attachment: `[data-inbox-attachment="att_${n}"]` };
}
const notes = () => [...document.querySelectorAll('[data-inbox-message]')].map((m) => m.getAttribute('data-inbox-message'));
const enter = () => act(async () => { field(DRAFT).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });

describe('what is read, saved and shown', () => {
    it('Mark all read works until its answer, and says why not', async () => {
        const i = await inbox(); await click(READ); await click(READ); expect([i.read.asked.length, works(READ)]).toEqual([1, ['true', true]]);
        await i.read.yes({ ok: false, reason: 'The mail could not be written.' }); expect([text(REFUSED), works(READ)]).toEqual([expect.stringContaining('The mail could not be written.'), [null, false]]);
        // It stays until it is closed, at its own button.
        await click(`${REFUSED} [data-action="refusal-dismiss"]`); expect(find(REFUSED)).toBeNull();
    });
    it('a file works until it is there, takes one press, and is saved by its name', async () => {
        const saved: string[] = []; vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x'); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) { saved.push(this.download); });
        const i = await inbox(); await click(i.attachment); await click(i.attachment); expect([i.file.asked.length, works(i.attachment)]).toEqual([1, ['true', true]]);
        await i.file.yes({ name: 'report.txt', base64: btoa('one') }); expect([saved, works(i.attachment)]).toEqual([['report.txt'], [null, false]]);
    });
    it('a file that is not there says so at its button', async () => {
        const i = await inbox(); await click(i.attachment); await i.file.yes(null); expect(text(REFUSED)).toContain('That file is not there any more.');
        await click(i.attachment); await i.file.no('It is too large to send to another device.', 1); expect([text(REFUSED), find('[data-inbox-error]')]).toEqual([expect.stringContaining('It is too large'), null]);
    });
    it('a file that could not be saved is said in the window when its thread is no longer there', async () => {
        const i = await inbox(); await click(i.attachment); await i.go(i.wren); await i.file.no('It is too large to send to another device.');
        expect(i.said).toEqual([{ title: 'Not saved: report.txt', body: 'It is too large to send to another device.', stays: true }]);
        await i.go(i.atlas); expect(find(REFUSED)).toBeNull();
    });
    it('Newest works until the newest are there; when they do not come, what was on screen stays', async () => {
        const i = await inbox({}, { newer: true }); i.hold(); await click(NEWEST); expect([works(NEWEST), notes().length]).toEqual([['true', true], 2]);
        await i.load.no('The mail could not be read.'); expect([text(REFUSED), notes().length]).toEqual([expect.stringContaining('The mail could not be read.'), 2]);
        await click(NEWEST); await i.load.yes({ ...i.answer({ key: i.atlas, limit: 50 }), newer: false }, 1); expect([find(NEWEST), notes().length]).toEqual([null, 2]);
    });
    /** The search shows two hits. */
    const searched = async () => { vi.useFakeTimers(); const i = await inbox(); await type('[data-inbox-thread-search]', 'note'); await pass(300); i.hold(); return { ...i, hit: (k: number) => `[data-inbox-search-hit="${i.note(k)}"]` }; };
    it('a hit works until its thread is there, and the search stays until then', async () => {
        const i = await searched(); await click(i.hit(1)); expect([works(i.hit(1)), works(i.hit(2)), find('[data-focus="true"]')]).toEqual([['true', true], [null, false], null]);
        await i.load.no('The mail could not be read.'); expect([text(REFUSED), find(i.hit(1)) !== null]).toEqual([expect.stringContaining('The mail could not be read.'), true]);
        await click(i.hit(1)); await i.load.yes(i.answer({ key: i.atlas, limit: 50 }), 1);
        expect([find(i.hit(1)), find('[data-focus="true"]')?.getAttribute('data-inbox-message'), field('[data-inbox-thread-search]').value]).toEqual([null, i.note(1), '']);
    });
    it('the hit pressed last is the one that shows, whichever answers first', async () => {
        const i = await searched(); await click(i.hit(1)); await click(i.hit(2)); await i.load.yes(i.answer({ key: i.atlas, limit: 50 }), 1); await i.load.yes(i.answer({ key: i.atlas, limit: 50 }));
        expect(find('[data-focus="true"]')?.getAttribute('data-inbox-message')).toBe(i.note(2));
    });
    it('and so when the one pressed first answers first: it is not shown in between', async () => {
        const i = await searched(); await click(i.hit(1)); await click(i.hit(2)); await i.load.yes(i.answer({ key: i.atlas, limit: 50 }));
        expect(find('[data-focus="true"]')).toBeNull();
        await i.load.yes(i.answer({ key: i.atlas, limit: 50 }), 1);
        expect(find('[data-focus="true"]')?.getAttribute('data-inbox-message')).toBe(i.note(2));
    });
    it('a note that comes while Newest is asked for is read again after it', async () => {
        const i = await inbox({}, { newer: true }); i.hold(); const before = i.answer({ key: i.atlas, limit: 50 }); await click(NEWEST);
        i.comes(i.ATLAS, 'The third note'); await i.draw(); const at = i.asked.length; await i.load.yes({ ...before, newer: false });
        expect(i.asked.length).toBe(at + 1); await i.load.yes({ ...i.answer({ key: i.atlas, limit: 50 }), newer: false }, i.load.asked.length - 1); expect(notes()).toContain(i.note(4));
    });
});

describe('a message', () => {
    it('works until it is sent, by the button and by the key alike, and takes one press', async () => {
        const i = await inbox(); await type(DRAFT, 'go on'); await enter(); expect(i.send.asked).toHaveLength(1); await enter(); await click(SEND);
        expect([i.send.asked, works(SEND), text(SEND), field(DRAFT).value]).toEqual([[[i.to, 'go on', []]], ['true', true], 'Sending…', 'go on']);
        await i.send.yes(); expect([field(DRAFT).value, find(SEND)?.getAttribute('aria-busy') ?? null]).toEqual(['', null]);
    });
    it('what is typed while it is sent is kept', async () => {
        const i = await inbox(); await type(DRAFT, 'go on'); await click(SEND); await type(DRAFT, 'go on\nand then stop'); await i.send.yes(); expect(field(DRAFT).value).toBe('and then stop');
        await click(SEND); await type(DRAFT, 'something else'); await i.send.yes(undefined, 1); expect(field(DRAFT).value).toBe('something else');
    });
    it('a no is said at the button, and the words stay', async () => {
        const i = await inbox(); await type(DRAFT, 'go on'); await click(SEND); await i.send.no('That agent takes no mail.');
        expect([text(NOT_SENT), field(DRAFT).value, works(SEND), i.said]).toEqual([expect.stringContaining('That agent takes no mail.'), 'go on', [null, false], []]);
    });
    it('to an agent that is not here any more it is not sent, and the button says why', async () => {
        const i = await inbox(); await i.without(i.ATLAS); await type(DRAFT, 'go on'); await click(SEND);
        expect([i.send.asked, text(NOT_SENT)]).toEqual([[], expect.stringContaining('That agent is not on this workstation any more')]);
    });
    it('each thread keeps its own words, and a yes clears its own alone', async () => {
        const i = await inbox(); await type(DRAFT, 'to atlas'); await click(SEND); await i.go(i.wren); expect([field(DRAFT).value, works(SEND)]).toEqual(['', [null, true]]);
        await type(DRAFT, 'to wren'); await i.send.yes(); expect(field(DRAFT).value).toBe('to wren'); await i.go(i.atlas); expect(field(DRAFT).value).toBe('');
        await i.go(i.wren); expect(field(DRAFT).value).toBe('to wren');
    });
    it('refused after its thread was left: said in the window until it is closed, and the words are there again', async () => {
        const i = await inbox(); await type(DRAFT, 'to atlas'); await click(SEND); await i.go(null); await i.send.no('That agent takes no mail.');
        expect(i.said).toEqual([{ title: 'Your message to atlas was not sent', body: 'That agent takes no mail.', stays: true }]);
        await i.go(i.atlas); expect([field(DRAFT).value, find(NOT_SENT)]).toEqual(['to atlas', null]);
    });
    it('no answer is not a no', async () => {
        const i = await inbox(); await type(DRAFT, 'to atlas'); await click(SEND); await i.go(i.wren); await i.send.no(CLOSED);
        expect(i.said).toEqual([{ title: 'No answer about your message to atlas', body: 'It may have been sent. Look in the thread before you send it again.', stays: true }]);
        await i.go(i.atlas); expect(field(DRAFT).value).toBe('to atlas');
    });
    it('the time to pick files is the person’s, and what is picked goes with the thread it was picked in', async () => {
        vi.useFakeTimers(); const i = await inbox(); await click(ATTACH); expect(works(ATTACH)).toEqual(['true', true]); await pass(NO_ANSWER_MS * 3); expect(works(ATTACH)).toEqual(['true', true]);
        await i.go(i.wren); await i.picked.yes(['/w/orbit/notes.md']); expect(find('[data-attached]')).toBeNull(); await type(DRAFT, 'to wren'); await click(SEND); expect(i.send.asked[0]![2]).toEqual([]);
        await i.go(i.atlas); expect(find('[data-attached="notes.md"]')).not.toBeNull(); await type(DRAFT, 'see this'); await click(SEND); expect(i.send.asked[1]).toEqual([i.to, 'see this', ['/w/orbit/notes.md']]);
        await i.send.yes(undefined, 1); expect(find('[data-attached]')).toBeNull();
    });
    it('files that could not be attached: why not is said at the button', async () => {
        const i = await inbox(); await click(ATTACH); await i.picked.no('Too many files were picked.'); expect([text('[data-action-refused="inbox.attach"]'), works(ATTACH)]).toEqual([expect.stringContaining('Too many files were picked.'), [null, false]]);
    });
});

describe('a thread that is deleted', () => {
    it('works until it is gone, and then the list shows', async () => {
        const i = await inbox(); await click(DELETE); expect(text(LEAVE)).toBe('Cancel'); await click(SURE); await click(SURE);
        expect([i.gone.asked, works(SURE), text(LEAVE), find(LEAVE)?.disabled, i.went]).toEqual([[[i.atlas]], ['true', true], 'Close', false, []]);
        await i.gone.yes({ ok: true }); expect([find(DIALOG), i.went]).toEqual([null, ['']]);
    });
    it('a no is said in the dialog, which stays', async () => {
        const i = await inbox(); await click(DELETE); await click(SURE); await i.gone.yes({ ok: false, reason: 'The mail could not be written.' });
        expect([text(REFUSED), find(DIALOG) !== null, i.went]).toEqual([expect.stringContaining('The mail could not be written.'), true, []]);
    });
    it('closed meanwhile: a no is said in the window, and a yes moves nobody', async () => {
        const i = await inbox(); await click(DELETE); await click(SURE); await click(LEAVE); await i.gone.yes({ ok: false, reason: 'The mail could not be written.' });
        expect([find(DIALOG), i.said]).toEqual([null, [{ title: 'The thread with atlas was not deleted', body: 'The mail could not be written.', stays: true }]]);
        await click(DELETE); await click(SURE); await click(LEAVE); await i.go(i.wren); await i.gone.yes({ ok: true }, 1); expect(i.went).toEqual([]);
    });
});

it('the window passes on what the host answers, and says what comes later', () => {
    const shell = readFileSync('src/renderer/Shell.tsx', 'utf8'), app = readFileSync('src/renderer/App.tsx', 'utf8');
    const at = shell.slice(shell.indexOf('<InboxFlyout'), shell.indexOf('/>', shell.indexOf('<InboxFlyout')));
    for (const passed of ["markAllRead={() => onFeature({ kind: 'inbox.markAllRead' })}", "deleteThread={(key) => onFeature({ kind: 'inbox.deleteThread', key })}", 'pickFiles={pickFiles}', 'onLater={onLater}']) expect(at).toContain(passed);
    expect(app).toMatch(/pickFiles=[{]pickHostPath.*[^]{1,20}onLater=[{]showAlert[}]/);
});
