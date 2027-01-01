import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Attachment } from '../src/core/prompt-content.js';

/**
 * A SEND THAT FAILS NEVER LOSES THE MESSAGE (react-fancy 5.70.0; since Tynn #1718 it is in the chat from the press on).
 *
 * The chat composer's `onSubmit` used to return nothing and the message was gone when the host refused it. Then the composer kept the
 * draft until the host had answered, and a refusal came back to it. Now the message is in ONE place from the press on: the chat. The
 * composer is empty at once; a refusal stays on the message with its reason, its stored files are kept, and it is sent again from there
 * or goes back into the composer; an agent that is not running keeps it as not delivered in the thread, with its Restart (genie#1238).
 *
 * No DOM (docs/decisions.md D3): the props Genie hands react-fancy are captured and called.
 */
const seen = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('@particle-academy/react-fancy', async (original) => {
    const real = await original<typeof import('@particle-academy/react-fancy')>();
    const PromptInput = (props: Record<string, unknown>) => { seen.push(props); return (real.PromptInput as unknown as { render: (p: unknown, ref: null) => unknown }).render(props, null); };
    return { ...real, PromptInput };
});
const flyout = await import('../src/renderer/components/ChatFlyout.js');
const { ChatFlyout } = flyout;
const { SendGrace } = await import('../src/core/send-grace.js');
type ChatThread = import('../src/renderer/components/ChatFlyout.js').ChatThread;
const chatSend = () => import('../src/core/chat-send.js');

const A: ChatThread = { agentId: 'a_lark', name: 'lark', fidelity: 'declared', unread: null, messages: [] };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const REF = '00000000-0000-4000-8000-000000000001';
const LARK = { v: 1 as const, text: 'half-typed to lark', pills: [], attachments: [{ id: 'f1', name: 'shot.png', type: 'image/png', bytes: 4, ref: REF }] };
const PICKED = [{ id: 'f1', name: 'shot.png', bytes: 4, type: 'image/png', ref: REF }];

async function keeper(stored: Record<string, unknown>) {
    const { ChatDraftKeeper } = await import('../src/core/chat-draft-keeper.js');
    const calls: Array<[string, ...unknown[]]> = [];
    const files = new Map<string, Uint8Array>([[REF, PNG]]);
    const k = new ChatDraftKeeper({
        load: async () => stored,
        save: async (agentId: string, d: unknown) => { calls.push(['save', agentId, d]); },
        putFile: async () => REF,
        readFile: async (ref: string) => files.get(ref) ?? null,
        release: async (refs: readonly string[]) => { calls.push(['release', [...refs]]); },
    }, { setTimer: () => 0, clearTimer: () => {} });
    await k.load();
    return { k, calls };
}

type Outcome = { kind: 'sent' } | { kind: 'kept' } | { kind: 'failed'; reason: string };
type OnSend = (text: string, files?: readonly Attachment[], agentId?: string, sendId?: string) => void | Promise<Outcome>;
type Submit = (text: string, picked: unknown[]) => unknown;

/** The composer of lark's chat, with `onSend` as given; what Genie handed react-fancy. */
async function composer(onSend: OnSend) {
    const { k, calls } = await keeper({ a_lark: LARK });
    seen.length = 0;
    const sends = new SendGrace(() => {});
    renderToStaticMarkup(<ChatFlyout thread={A} drafts={k} sends={sends} onSend={onSend as never} onClose={() => {}} />);
    expect(seen).toHaveLength(1);
    return { props: seen[0]!, submit: seen[0]!.onSubmit as Submit, k, calls, sends, said: () => sends.held('a_lark').map((h) => [h.text, h.stage, h.reason]) };
}

/** A send the test answers when it chooses. */
function deferred() {
    let answer!: (o: Outcome) => void;
    const promise = new Promise<Outcome>((r) => { answer = r; });
    return { promise, answer };
}

const isThenable = (v: unknown): v is PromiseLike<unknown> => v !== null && typeof v === 'object' && typeof (v as { then?: unknown }).then === 'function';

/** Whether a promise has settled after the microtasks queued so far (and a macrotask) have run. */
async function settled(p: PromiseLike<unknown>): Promise<boolean> {
    let done = false;
    void Promise.resolve(p).then(() => { done = true; }, () => { done = true; });
    await new Promise((r) => setTimeout(r, 20));
    return done;
}

describe('a failed send stays in the chat', () => {
    it('the host refuses (a file the provider cannot take): it stays with the reason, and the stored file is NOT released', async () => {
        const { submit, calls, said } = await composer(async () => ({ kind: 'failed', reason: 'Codex cannot take shot.png' }));
        const result = submit('half-typed to lark', PICKED);
        expect(await result, 'the composer is empty: the message is in the chat').toBeUndefined();
        await vi.waitFor(() => expect(said()).toEqual([['half-typed to lark', 'refused', 'Codex cannot take shot.png']]));
        expect(calls.filter((c) => c[0] === 'release')).toEqual([]);
    });

    it('the send THROWS (an IPC error): it stays with the error’s words, never rejects silently', async () => {
        const { submit, calls, said } = await composer(() => Promise.reject(new Error("Error invoking remote method 'genie:prompt': Error: host gone")));
        const result = submit('half-typed to lark', PICKED);
        expect(await result).toBeUndefined();
        await vi.waitFor(() => expect(said()).toEqual([['half-typed to lark', 'refused', 'host gone']]));
        expect(calls.filter((c) => c[0] === 'release')).toEqual([]);
    });

    it('the person sees why: the line on the message names the reason', () => {
        const html = renderToStaticMarkup(<flyout.ComposerSendError chat="a_lark" error="Codex cannot take shot.png" />);
        expect(html).toContain('data-chat-send-error="a_lark"');
        expect(html).toContain('Not sent: Codex cannot take shot.png');
        expect(html.match(/role="alert"/g), 'and is told it, once').toHaveLength(1);
        expect(renderToStaticMarkup(<flyout.ComposerSendError chat="a_lark" error={null} />)).toBe('');
    });

    it('says once that it was not sent, also where the reason says it', () => {
        const words = (error: string, unknown = false) => [...renderToStaticMarkup(<flyout.ComposerSendError chat="a_lark" error={error} unknown={unknown} />).matchAll(/>([^<]*)/g)].map((m) => m[1]).join('');
        expect(words('/nosuch was not sent: this agent offers no slash commands.')).toBe('/nosuch was not sent: this agent offers no slash commands.');
        expect(words('Genie is about to stop, so this command was not sent. Send it again then.')).toBe('Genie is about to stop, so this command was not sent. Send it again then.');
        expect(words('no room there')).toBe('Not sent: no room there');
        expect(words('the connection closed', true)).toBe('Genie cannot tell whether it arrived: the connection closed');
    });
});

describe('a successful send clears it', () => {
    it('resolves to nothing (react-fancy empties the composer), its stored files are released, and the reset clears the kept draft at once', async () => {
        const sent: Array<[string, readonly Attachment[] | undefined, string | undefined]> = [];
        const { props, submit, calls } = await composer(async (text, files, agentId) => { sent.push([text, files, agentId]); return { kind: 'sent' }; });
        const result = submit('half-typed to lark', PICKED);
        expect(isThenable(result)).toBe(true);
        expect(await result).toBeUndefined();
        await vi.waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0]![1]![0]!.bytes).toEqual(PNG);
        await vi.waitFor(() => expect(calls).toContainEqual(['release', [REF]]));
        // react-fancy's reset once the send is acknowledged (5.70 docs: onDraftChange with the empty draft).
        (props.onDraftChange as (d: unknown) => void)({ v: 1, text: '', pills: [], attachments: [] });
        expect(calls).toContainEqual(['save', 'a_lark', null]);
    });

    it('an agent that is NOT RUNNING: the thread keeps the message as not delivered (genie#1238), so the composer empties too', async () => {
        const { submit, said } = await composer(async () => ({ kind: 'kept' }));
        expect(await (submit('to lark', []) as Promise<unknown>)).toBeUndefined();
        await vi.waitFor(() => expect(said(), 'the thread has it, and only once').toEqual([]));
    });
});

describe('text typed during a send is kept', () => {
    it('the composer is free at once, and what is typed while the host has not answered is the draft kept', async () => {
        const host = deferred();
        const { props, submit, k } = await composer(() => host.promise);
        const result = submit('half-typed to lark', PICKED);
        expect(isThenable(result)).toBe(true);
        expect(await settled(result as PromiseLike<unknown>)).toBe(true);
        const newer = { ...LARK, text: 'half-typed to lark, and one more thing' };
        (props.onDraftChange as (d: unknown) => void)(newer);
        host.answer({ kind: 'sent' });
        expect(await result).toBeUndefined();
        // react-fancy clears only the draft that was sent; it changed, so nothing resets it. Genie's store holds the newer.
        expect(k.initial('a_lark')).toEqual(newer);
    });
});

describe('no double submit', () => {
    it('one press, one delivery, under one id', async () => {
        const host = deferred();
        const onSend = vi.fn<OnSend>(() => host.promise);
        const { submit, said, sends } = await composer(onSend);
        const result = submit('to lark', []);
        await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
        expect(onSend.mock.calls[0]![3]).toBe(sends.held('a_lark')[0]!.id);
        host.answer({ kind: 'sent' });
        await result;
        await vi.waitFor(() => expect(said()).toEqual([['to lark', 'sent', undefined]]));
        expect(onSend).toHaveBeenCalledTimes(1);
    });

    it('a refusal with a reason is on the message ONLY: no undelivered bubble beside it', async () => {
        const { deliverChat } = await chatSend();
        const keepUndelivered = vi.fn();
        const out = await deliverChat({ kind: 'prompt' }, 'to lark', [], {
            prompt: async () => ({ ok: false, reason: 'Codex cannot take shot.png' }),
            mail: async () => undefined,
            keepUndelivered,
        });
        expect(out).toEqual({ kind: 'failed', reason: 'Codex cannot take shot.png' });
        expect(keepUndelivered).not.toHaveBeenCalled();
    });

    it('an agent not running: the thread keeps it ONCE (its Restart sends it), so it is not sent twice', async () => {
        const { deliverChat } = await chatSend();
        const keepUndelivered = vi.fn();
        const out = await deliverChat({ kind: 'prompt' }, 'to lark', [], { prompt: async () => ({ ok: false }), mail: async () => undefined, keepUndelivered });
        expect(out).toEqual({ kind: 'kept' });
        expect(keepUndelivered).toHaveBeenCalledTimes(1);
    });

    it('delivered or queued for the turn (genie#1143/#1144): sent, nothing kept in the thread', async () => {
        const { deliverChat } = await chatSend();
        const keepUndelivered = vi.fn();
        expect(await deliverChat({ kind: 'prompt' }, 'to lark', [], { prompt: async () => ({ ok: true }), mail: async () => undefined, keepUndelivered })).toEqual({ kind: 'sent' });
        expect(keepUndelivered).not.toHaveBeenCalled();
    });

    it('not connected to Genie, a Take Over window’s mail failing, or files for one: failed with the reason — never only the console', async () => {
        const { deliverChat } = await chatSend();
        const ports = { prompt: null, mail: async () => undefined, keepUndelivered: vi.fn() };
        expect(await deliverChat({ kind: 'prompt' }, 'x', [], ports)).toEqual({ kind: 'failed', reason: 'Genie is not connected.' });
        const mailFails = { ...ports, mail: () => Promise.reject(new Error("Error invoking remote method 'genie:feature-act': Error: inbox closed")) };
        expect(await deliverChat({ kind: 'inbox', to: 'w:claude:wren' }, 'x', [], mailFails)).toEqual({ kind: 'failed', reason: 'inbox closed' });
        const files: Attachment[] = [{ name: 'a.png', type: 'image/png', bytes: PNG }];
        expect(await deliverChat({ kind: 'inbox', to: 'w:claude:wren' }, 'x', files, ports)).toEqual({ kind: 'failed', reason: 'Files cannot be sent to a Take Over window from here yet.' });
        expect(ports.keepUndelivered).not.toHaveBeenCalled();
    });

    it('the react-fancy Genie runs has the acknowledged send (5.70.0 or later)', () => {
        const pkg = JSON.parse(readFileSync(new URL('../node_modules/@particle-academy/react-fancy/package.json', import.meta.url), 'utf8')) as { version: string };
        const [major, minor] = pkg.version.split('.').map(Number) as [number, number];
        expect(major > 5 || (major === 5 && minor >= 70), pkg.version).toBe(true);
    });
});

describe('wiring', () => {
    const strip = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, '')).join('\n');

    it('the window’s composer send goes through deliverChat and RETURNS its outcome', () => {
        const app = strip('../src/renderer/App.tsx');
        expect(app).toMatch(/deliverChat\(/);
        expect(app).toMatch(/onSend=\{\(id, text, attachments, sendId, machine\) => \(id \? send\(id, text, attachments \?\? \[\], sendId, machine\)/);
        const shell = strip('../src/renderer/Shell.tsx');
        expect(shell).toMatch(/onSend=\{\(text, attachments, agentId, sendId, machine\) => \(scope\.kind !== 'blocked' \? onSend\(agentId \|\| chatThread\?\.agentId \|\| '', text, attachments, sendId, machine\)/);
    });
});
