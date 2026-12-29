/**
 * THE SAME TERMINAL, IN THE SAME PLACE, IN EVERY RUN OF ui-lag (Tynn #1507). A machine without a GPU draws in software, so
 * what a frame costs follows how much of a window is on the screen. Two things moved that under the row, and neither was
 * Genie drawing slower:
 *
 *  - the terminal's own size. Since Tynn #1306 a narrow window gives the page beside the chat 512 px where it had 352, so the
 *    row's terminal grew from 43 to 64 columns. At one size both draw alike (runs 1229-085439-913e9d, 1229-091545-0b94d0).
 *  - the other windows. Hyprland tiles them, so the row's window had a quarter of the screen when smoke left a second window
 *    open, and a half when it did not (run 1229-094744-438901). And what the others draw is drawn by the same processor: in
 *    one place and at one size, the row was slow beside the window smoke had used and fast beside a new one (run
 *    1229-105240-188e5d).
 *
 * So the row gives its terminals the size they had in 2.0.0-beta.69.1's gate, in columns and rows, and its window the tile it
 * had there, with the windows of other programs put away until it ends. Both are printed. The row's limits are what they were.
 */
export const UI_LAG_SIZES = {
    linux: { main: { cols: 43, rows: 33 }, takeover: { cols: 37, rows: 19 }, tile: { at: [647, 380], size: [621, 328] } },
    win32: { main: { cols: 47, rows: 38 }, takeover: { cols: 139, rows: 42 }, tile: null },
};

/** The windows of other programs that are on the screen: a workspace nobody sees has a name that starts with `special`. */
export const onScreen = (clients) => clients.filter((c) => !String(c.workspace?.name ?? '').startsWith('special'));

/** The title of the empty windows the row opens to take up room. */
export const SPACER = 'ui-lag spacer';

/** The pane's size in px that shows `want` columns and rows, from what it shows now. What is left over beside the text stays. */
export function paneFor({ pane, screen, cols, rows }, want) {
    if (![...pane, ...screen, cols, rows].every((v) => Number.isFinite(v) && v > 0)) throw new Error(`the terminal could not be measured: ${JSON.stringify({ pane, screen, cols, rows })}`);
    return { width: pane[0] + (want.cols - cols) * (screen[0] / cols), height: pane[1] + (want.rows - rows) * (screen[1] / rows) };
}

/**
 * WHAT TO DO so the window of process `pid` gets the tile `want`: 'placed'; 'spacer' (one more empty window, until two others
 * share the screen with it); 'again' (taken off the screen and shown again, so it is the last one and halves the one before
 * it); or why none of these. `clients` is `hyprctl -j clients`,
 * those on the screen.
 */
export function placeStep(clients, pid, want) {
    const window = clients.find((c) => c.pid === pid && c.title !== SPACER), others = clients.filter((c) => c !== window).length;
    if (!window) return { do: 'wait', why: 'its window is not on the screen' };
    const is = (c) => `${c.size.join('x')} at ${c.at.join(',')}`;
    if (is(window) === is(want)) return { do: 'placed', why: is(want) };
    const why = `its window is ${is(window)}, not ${is(want)}, with ${others} other windows`;
    if (others > 2) return { do: 'stop', why };
    return { do: others < 2 ? 'spacer' : 'again', why };
}
