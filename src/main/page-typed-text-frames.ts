import { hasTypedText, watchTypedText } from './page-typed-text.js';

/**
 * EVERY FRAME OF A PAGE, ASKED FOR UNSAVED TEXT (Tynn #1078): the page itself and each frame inside it, of whichever site.
 * All are asked at once, within one limit, and only a plain "no" from every one of them is a no: a frame that is silent,
 * fails, or was never watched counts as one with text, so nothing typed is closed unasked.
 *
 * The page runs the two scripts of page-typed-text.ts in a world of Genie's own. Electron has no such world for a frame
 * inside a page, so there they run beside the frame's own scripts. They hold nothing of Genie's, and the only thing a
 * frame could do with them is to be asked about, or not, for its own text.
 */

/** Not the page navigation's world (page-navigation-electron.ts NAV_WORLD), nor the page's. */
const TYPED_WORLD = 1002;
const WATCH = `(${watchTypedText})()`;
const ASK = `(${hasTypedText})()`;

/** A frame, as Electron's WebFrameMain is. `parent` null: the page's top frame. */
export interface TypedFrame {
    readonly parent: unknown;
    on(event: 'dom-ready', listener: () => void): unknown;
    executeJavaScript(code: string): Promise<unknown>;
}

/** A page, as Electron's WebContents is. */
export interface TypedPage {
    on(event: 'dom-ready' | 'did-frame-finish-load', listener: () => void): unknown;
    on(event: 'frame-created', listener: (event: unknown, details: { readonly frame: TypedFrame | null }) => void): unknown;
    readonly mainFrame: { readonly framesInSubtree: readonly TypedFrame[] };
    executeJavaScriptInIsolatedWorld(world: number, scripts: Array<{ code: string }>): Promise<unknown>;
}

const inFrame = async (frame: TypedFrame, code: string): Promise<unknown> => frame.executeJavaScript(code);
const quietly = (run: Promise<unknown>): void => { run.catch(() => { /* a frame that went away mid-load */ }); };

/** Only "no" is no; anything else, or nothing by `ms`, is yes. */
const says = (ms: number, answer: Promise<unknown>): Promise<boolean> => new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), ms);
    answer.then((said) => resolve(said !== false), () => resolve(true)).finally(() => clearTimeout(timer));
});

/** Watches `page` from here on; the answer asks whether the person typed something in it that is not saved. */
export function typedTextOf(page: TypedPage, ms: number): () => Promise<boolean> {
    const watch = (frame: TypedFrame): void => { if (frame.parent !== null) quietly(inFrame(frame, WATCH)); };
    page.on('dom-ready', () => { quietly(page.executeJavaScriptInIsolatedWorld(TYPED_WORLD, [{ code: WATCH }])); });
    page.on('frame-created', (_event, { frame }) => {
        if (!frame) return;
        watch(frame);
        frame.on('dom-ready', () => watch(frame));
    });
    // An editor writes its frame's document anew after it was made, and what listened there is gone.
    page.on('did-frame-finish-load', () => { for (const frame of page.mainFrame.framesInSubtree) watch(frame); });
    return async () => {
        const inside = page.mainFrame.framesInSubtree.filter((f) => f.parent !== null);
        const typed = await Promise.all([says(ms, page.executeJavaScriptInIsolatedWorld(TYPED_WORLD, [{ code: ASK }])), ...inside.map((f) => says(ms, inFrame(f, ASK)))]);
        return typed.includes(true);
    };
}
