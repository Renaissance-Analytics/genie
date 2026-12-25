import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOARD_DIR, applyVerdict, isTextKind, resolveBoard, setPinned, verdictMessage, versionsOf, wantsVerdict, type ResolvedBoard, type Review } from '../core/artboard.js';
import { changeBoardIndex, readBoardIndex } from './artboard-index.js';
import { beginArtboardBuildTiming } from './artboard-build-timing.js';

/**
 * THE ARTBOARD, HOST SIDE (beta.33 item 14, Tynn #784; Genie 1 main/artboard/wire.ts + host.ts). The panel asks for the
 * workspace's board resolved for display (each artifact read from `.artboard/` — HTML as text, an image as a data URL), and
 * sends the person's verdict back. The verdict is written onto the post and DELIVERED to the agent that posted it, as an
 * AgentInbox message — only ever that agent (the post recorded who, from the caller): a post with nobody behind it has
 * nobody to tell, and guessing would drop someone else's decision into an unrelated agent's turn.
 */

const MIME_OK = /\.(png|jpe?g|gif|svg|webp)$/i;

const boardOf = (root: string) => readBoardIndex(join(root, BOARD_DIR));
const refused = (error: unknown): { ok: false; error: string } => ({ ok: false, error: error instanceof Error ? error.message : String(error) });

export async function readArtBoard(root: string): Promise<ResolvedBoard> {
    const finish = beginArtboardBuildTiming('native-build', 'async');
    try { return await readResolvedArtBoard(root); } finally { finish(); }
}

async function readResolvedArtBoard(root: string): Promise<ResolvedBoard> {
    let posts;
    try { posts = await boardOf(root); } catch (error) { return { posts: [], error: refused(error).error }; }
    // resolveBoard is synchronous over its reads; the artifacts are read first (bare names only — parseBoard refuses any other).
    const texts = new Map<string, string | null>();
    const images = new Map<string, string | null>();
    for (const p of posts) for (const v of versionsOf(p)) {
        const full = join(root, BOARD_DIR, v.file);
        if (isTextKind(v.kind)) texts.set(v.file, await readFile(full, 'utf8').catch(() => null));
        else if (v.kind === 'pdf' || MIME_OK.test(v.file)) images.set(v.file, await readFile(full).then((b) => b.toString('base64'), () => null));
    }
    const finish = beginArtboardBuildTiming('resolve-board', 'sync');
    try { return resolveBoard(posts, { readText: (f) => texts.get(f) ?? null, readBase64: (f) => images.get(f) ?? null }); } finally { finish(); }
}

export interface ReviewDeps {
    /** Deliver to the agent, as an AgentInbox message from the person. */
    readonly send: (agentId: string, text: string) => Promise<void>;
    readonly now: () => string;
}

export type ReviewResult = { ok: true; delivered: boolean; cleared?: number; trashId?: string | null } | { ok: false; error: string };

export async function reviewArtBoardPost(root: string, postId: string, review: { verdict: Review['verdict']; comment?: string | undefined }, deps: ReviewDeps): Promise<ReviewResult> {
    let board;
    try { board = await boardOf(root); } catch (error) { return refused(error); }
    const post = board.find((p) => p.id === postId);
    if (!post) return { ok: false, error: 'That post is no longer on the board.' };
    // Its card offers no verdict; one arriving anyway (a stale panel, a hand-made call) would message an agent that
    // never asked for one (genie#1275).
    if (!wantsVerdict(post)) return { ok: false, error: 'That post did not ask for a verdict.' };
    const comment = review.comment?.trim();
    const full: Review = { verdict: review.verdict, at: deps.now(), ...(comment ? { comment } : {}) };
    try { await changeBoardIndex(root, (now) => applyVerdict([...now], postId, full)); } catch (error) { return refused(error); }
    if (!post.agentId) return { ok: true, delivered: false };
    await deps.send(post.agentId, verdictMessage(post, full));
    return { ok: true, delivered: true };
}

/**
 * Keep an item in the default view after its verdict, or let it hide again (Tynn #739). Written to the workspace's index, so
 * the pin survives a restart; it tells nobody — it is the person's own view of the board.
 */
export async function pinArtBoardPost(root: string, postId: string, pinned: boolean): Promise<ReviewResult> {
    let there = false;
    try {
        await changeBoardIndex(root, (board) => { there = board.some((p) => p.id === postId); return there ? setPinned([...board], postId, pinned) : null; });
    } catch (error) { return refused(error); }
    return there ? { ok: true, delivered: false } : { ok: false, error: 'That post is no longer on the board.' };
}
