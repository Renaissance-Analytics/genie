import { join } from 'node:path';
import { BOARD_DIR, BOARD_INDEX, parseBoard, type BoardPost } from '../core/artboard.js';
import { changePersonsFile, LeftAlone, readPersonsFile } from './persons-file.js';

/** A byte-order mark at the start. */
const MARK = new RegExp(`^${String.fromCharCode(0xfeff)}`);

/**
 * THE ONE PLACE THAT READS AND CHANGES A BOARD'S LIST, `.artboard/index.json` (Tynn #1308): every post with the person's verdicts,
 * pins and trail. Only a list that is not there is an empty board. One that cannot be read is left alone and that is thrown in words:
 * taken for empty, the next post would have been the whole board. A change is made on what the list says at that moment, so an agent
 * that posts while the person decides costs neither.
 */
const inWords = (error: unknown): unknown => (error instanceof LeftAlone ? new Error(`The ArtBoard’s list .artboard/${error.message}`) : error);

/** The posts in the list's text. Thrown: what it is instead of a list. */
export function boardPosts(text: string | null): BoardPost[] {
    const body = (text ?? '').replace(MARK, '');
    if (body.trim() === '') return [];
    let value: unknown;
    try { value = JSON.parse(body); } catch { throw new LeftAlone(BOARD_INDEX, 'is not valid JSON'); }
    if (typeof value !== 'object' || value === null || !Array.isArray((value as { posts?: unknown }).posts)) throw new LeftAlone(BOARD_INDEX, 'is not a list of ArtBoard items');
    return parseBoard(body);
}

/** The posts of the board in `boardDir`; none when it has no list. */
export async function readBoardIndex(boardDir: string): Promise<BoardPost[]> {
    try { return boardPosts((await readPersonsFile(join(boardDir, BOARD_INDEX))).text); } catch (error) { throw inWords(error); }
}

/** `change` is given the posts as they are now and returns what they are to be, or null for "leave it". `root`: the workspace. */
export async function changeBoardIndex(root: string, change: (posts: readonly BoardPost[]) => readonly BoardPost[] | null): Promise<void> {
    try {
        await changePersonsFile(root, join(root, BOARD_DIR, BOARD_INDEX), (before) => {
            const next = change(boardPosts(before));
            return next === null ? null : JSON.stringify({ posts: next }, null, 2);
        });
    } catch (error) { throw inWords(error); }
}
