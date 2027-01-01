import { initTheme } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { QuestionMedia } from '../core/question-media.js';
import { extractFileRefs, type AskFileRef } from '../core/ask-file-refs.js';
import type { DeckItem } from '../core/deck.js';
import type { DisplayPost } from '../core/artboard.js';
import { visualRefsOf } from '../core/question-visuals.js';
import { activeQuestion, dropDraft, mergeDrafts, putDraft, questionRead, queueWithLeft, type QuestionDraft, type QuestionDrafts } from '../core/question-drafts.js';
import { QuestionApp } from './components/QuestionApp.js';
import { questionBridge, type QuestionBridge, type QuestionView } from './question-bridge.js';
import { localTransport } from './local-transport.js';
import { connectRemote } from './remote-bridge.js';
import { registerAppIcons } from './icons.js';
import { followLook } from './window-look.js';
import './styles.css';
// The editor's own sheet, for a file the question names: without it a text without colours is not in monospace letters (Tynn #1528).
import '@particle-academy/fancy-code/styles.css';

/**
 * The ForceTheQuestion window's renderer: QuestionApp over its bridge (question-bridge.ts) — the question preload's
 * `genieQuestion` for the window's own calls, and genie-host over the window's own frame port for answers, Dismiss, files
 * and visuals (Tynn #912, 2f-1). Pushed, never polled: main sends the queue to show; the window asks once on load in case
 * it opened before the first push arrived.
 *
 * A push is frequent — every question asked or answered anywhere, by any agent — and it must never cost the person what
 * they are typing (the owner, 2026-10-15). So the drafts live HERE, keyed by question id (core/question-drafts.ts), not in
 * the form: a push merges into them (the window's own copy wins), the question the person picked stays picked while it
 * is asked, and every change is also handed to main, which keeps it if this window closes. A question the person has begun
 * to write in is their pick: whatever leaves or arrives, it stays in front of them (Tynn #1250).
 */
type View = QuestionView;
type Outcome = { ok: true } | { ok: false; reason: string };
type Drawer = { path: string; text?: string; media?: QuestionMedia; line?: number | null; error?: string };

/** The paths the question names, in its own words (core/ask-file-refs.ts). */
const namedPaths = (item: DeckItem): string[] =>
    extractFileRefs((item.answer.kind === 'form' ? item.answer.questions ?? [] : []).map((q) => q.question).join('\n\n')).map((ref) => ref.path);

const queueOf = (v: View): readonly DeckItem[] => (v.queue && v.queue.length > 0 ? v.queue : [v.item]);
const idsOf = (v: View): string[] => queueOf(v).map((q) => q.id);

function Question({ bridge }: { bridge: QuestionBridge }) {
    const [given, setView] = useState<View | null>(null);
    // THE ANSWER IS KEPT (Tynn #1771): its agent was stopped by the person. Said until it is put away or the agent is started.
    const [kept, setKept] = useState<{ id: string; agentId: string; name: string | null } | null>(null);
    const view = given !== null && kept !== null && given.item.id === kept.id ? null : given;
    const [sending, setSending] = useState(false);
    // A refusal belongs to the question it was given for: said with that question, gone when that question is.
    const [refusal, setRefusal] = useState<{ id: string; reason: string } | null>(null);
    const [picked, setPicked] = useState<string | null>(null);
    const [drafts, setDrafts] = useState<QuestionDrafts>({});
    const [existing, setExisting] = useState<{ id: string; set: ReadonlySet<string> | null } | null>(null);
    const [drawer, setDrawer] = useState<(Drawer & { id: string }) | null>(null);
    // The drawer filling the window (core/preview-full.ts): it belongs to the file open, so another file or none puts it back.
    const [drawerFull, setDrawerFull] = useState<{ id: string; path: string } | null>(null);
    // THE WINDOW MAXIMIZED (Tynn #1019): the window's, not a question's — a push, an answer, another question picked leave it.
    const [maximized, setMaximized] = useState(false);
    useEffect(() => {
        const receive = (v: View) => {
            setView(v);
            // The window's drafts win; main's fill only questions this window has none for; a question gone drops its draft.
            setDrafts((local) => mergeDrafts(local, v.drafts ?? {}, idsOf(v)));
        };
        void bridge.current().then((v) => { if (v) receive(v); });
        return bridge.onShow((v) => {
            setRefusal((r) => (r !== null && idsOf(v).includes(r.id) ? r : null));
            receive(v);
        });
    }, [bridge]);
    // Each question's images as last handed to main: they go again only when they change (main/question-window.ts).
    const imagesSent = useRef(new Map<string, QuestionDraft['images']>());
    /** The person is done with it: nothing they wrote is waiting any more. */
    const done = (id: string, says = false) => {
        setDrafts((local) => dropDraft(local, id));
        setPicked((p) => (p === id ? null : p));
        imagesSent.current.delete(id);
        void bridge.done?.(id, says);
    };
    const closeKept = () => { if (kept) { setKept(null); void bridge.done?.(kept.id); } };
    const startKept = kept ? bridge.start?.(kept.agentId, kept.id) ?? null : null;
    const settle = (call: Promise<Outcome>, id: string, answered?: DeckItem) => {
        setSending(true);
        setRefusal(null);
        // A refusal, and a bridge that failed outright, are both said beside the Answer button — never swallowed.
        void call
            .then((r) => {
                if (!r.ok) { setRefusal({ id, reason: r.reason }); return; }
                const waits = answered?.stoppedByYou === true && answered.agentId !== null ? { id, agentId: answered.agentId, name: answered.agentName } : null;
                if (waits) setKept(waits);
                done(id, waits !== null);
            })
            .catch((error: unknown) => { setRefusal({ id, reason: error instanceof Error ? error.message : String(error) }); })
            .finally(() => setSending(false));
    };
    const queue = view ? queueWithLeft(queueOf(view), drafts) : [];
    const shown = view ? activeQuestion({ picked, shown: view.item.id, queue: queue.map((q) => q.id) }) : null;
    const latest = view ? queue.find((q) => q.id === shown) ?? view.item : null;
    // The version in front of the person: its files are the ones it names.
    const shownItem = latest ? questionRead(latest, drafts[latest.id]) : null;
    const named = shownItem ? namedPaths(shownItem).join('\n') : '';
    // Which named files are there — asked when the shown question changes. A failed check offers every one (fails open, as Genie 1).
    useEffect(() => {
        if (!shown || named === '' || !bridge.files) return;
        let live = true;
        bridge.files(shown, named.split('\n'))
            .then((got) => { if (live) setExisting({ id: shown, set: got ? new Set(got) : null }); })
            .catch(() => { if (live) setExisting({ id: shown, set: null }); });
        return () => { live = false; };
    }, [bridge, shown, named]);
    // THE SHOWN QUESTION'S VISUALS (Tynn #835): asked for when the question shown (or its revision) changes and it has any.
    // The host answers for the question as it is now; those of the version in front of the person stay beside them.
    const [visuals, setVisuals] = useState<{ id: string; posts: DisplayPost[]; error?: string } | null>(null);
    const visualKey = latest && latest.answer.kind === 'form' && visualRefsOf(latest.answer.questions ?? []).length > 0 ? `${latest.id}:${latest.revision ?? 0}` : '';
    useEffect(() => {
        if (!shown || visualKey === '' || !bridge.visuals) return;
        let live = true;
        bridge.visuals(shown)
            .then((r) => {
                if (!live) return;
                setVisuals((had) => {
                    const before = had?.id === shown ? had.posts : [];
                    if (!r.ok) return { id: shown, posts: before, error: r.reason };
                    const now = new Set(r.posts.map((p) => p.id));
                    return { id: shown, posts: [...before.filter((p) => !now.has(p.id)), ...r.posts] };
                });
            })
            .catch((error: unknown) => { if (live) setVisuals((had) => ({ id: shown, posts: had?.id === shown ? had.posts : [], error: error instanceof Error ? error.message : String(error) })); });
        return () => { live = false; };
    }, [bridge, shown, visualKey]);
    // The drawer belongs to the question it was opened from: another question shown closes it, and the window narrows back.
    const open = drawer !== null && drawer.id === shown ? drawer : null;
    useEffect(() => {
        if (drawer !== null && drawer.id !== shown) {
            setDrawer(null);
            void bridge.drawer?.(false);
        }
    }, [bridge, drawer, shown]);
    const openFile = (ref: AskFileRef) => {
        if (!shown || !bridge.file) return;
        const id = shown;
        setDrawer({ id, path: ref.path, line: ref.line ?? null });
        void bridge.drawer?.(true);
        bridge.file(id, ref.path)
            .then((r) => setDrawer((d) => (d && d.id === id && d.path === ref.path ? (!r.ok ? { ...d, error: r.reason } : 'media' in r ? { ...d, media: r.media } : { ...d, text: r.text }) : d)))
            .catch((error: unknown) => setDrawer((d) => (d && d.id === id && d.path === ref.path ? { ...d, error: error instanceof Error ? error.message : String(error) } : d)));
    };
    const closeFile = () => {
        setDrawer(null);
        setDrawerFull(null);
        void bridge.drawer?.(false);
    };
    return (
        <QuestionApp
            view={view}
            sending={sending}
            refusal={refusal !== null && refusal.id === shown ? refusal.reason : null}
            picked={picked}
            drafts={drafts}
            existing={existing !== null && existing.id === shown ? existing.set : null}
            drawer={open}
            visuals={visuals !== null && visuals.id === shown ? { posts: visuals.posts, ...(visuals.error ? { error: visuals.error } : {}) } : null}
            drawerFull={open !== null && drawerFull !== null && drawerFull.id === open.id && drawerFull.path === open.path}
            onDrawerFull={(full) => setDrawerFull(full && open ? { id: open.id, path: open.path } : null)}
            maximized={maximized}
            onMaximize={(on) => {
                setMaximized(on);
                void bridge.maximize?.(on);
            }}
            onOpenInFiles={(path) => { if (shown) void bridge.openInFiles?.(shown, path); }}
            {...(bridge.file ? { onOpenFile: openFile, onCloseFile: closeFile } : {})}
            onPick={(id) => {
                setPicked(id);
                void bridge.select?.(id);
            }}
            onDraft={(id, draft) => {
                setDrafts((local) => putDraft(local, id, draft));
                setPicked(id);
                const { images, ...words } = draft;
                const changed = imagesSent.current.get(id) !== images;
                imagesSent.current.set(id, images);
                void bridge.draft?.(id, changed ? { ...words, images: images ?? [] } : words);
            }}
            onAnswer={(selections, notes, id, images, revision) => settle(bridge.answer(selections, notes, id, images, revision), id, queue.find((q) => q.id === id))}
            onLater={() => { setPicked(null); void bridge.later(); }}
            // Said beside the buttons like a refused answer — a Dismiss that did nothing must not look like one that worked.
            // The notes the person wrote in the form go with it — the agent reads why, or what to do instead.
            onDismiss={(notes, id, revision) => settle(bridge.dismiss(notes, id, revision), id)}
            onTell={(text, id, agentId) => settle(bridge.tell(agentId, text), id)}
            onLetGo={(id) => done(id)}
            kept={kept === null ? null : { agentId: kept.agentId, name: kept.name, onClose: closeKept, ...(startKept ? { onStart: async () => { const r = await startKept(); if (r.ok) closeKept(); return r; } } : {}) }}
        />
    );
}

registerAppIcons();
initTheme();
followLook();
const host = document.getElementById('root');
if (!host) throw new Error('#root is missing from question.html');
const bridge = window.genieQuestion && window.genieLocalProtocol
    ? questionBridge(window.genieQuestion, () => connectRemote(localTransport(window.genieLocalProtocol!), { kind: 'local' }, 'the question window'))
    : null;
createRoot(host).render(bridge ? <Question bridge={bridge} /> : <p style={{ padding: 16 }}>The question window’s bridge is missing.</p>);
