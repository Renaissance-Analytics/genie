import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { edgePixels, padEdgePixels, pngOf, panelBounds, parsePpm } from '../scripts/launcher-row-lib.mjs';

/*
 * THE TRAY PANEL STAYS WHOLE, AND ITS EDGE CHECK SAYS SO EVERY TIME (Tynn #788). The launcher-install row's step 7 read the
 * panel's padding bands from the screen and compared them with its #100c28; on run 1214-074538-765e1f it read 2637 of 3276
 * as not the panel's. Measured on the Linux VM: Hyprland's animations are off in the test image (so not its pop-in), and
 * the panel's backdrop blur is not it either (item 1215-081740-cd05e9). The launcher's 2 s ticker calls the page's render()
 * with the same model; render() emptied and rebuilt the items, and WebKitGTK then drew the panel cut (its top 16 px, its
 * right and bottom edges and a strip of its left side showing the window behind), ~4 s after it opened, every run. With
 * render() leaving an unchanged model alone, or the ticker slowed to 60 s, the panel stayed whole (item 1215-091513-ec4dba).
 * The check, reading at ~3-5 s, had seen the cut only some of the time. Here:
 *   - edgePixels: the check itself, unchanged in what it asks (3% of the bands may differ), red for a cut panel and red
 *     for a window drawn over its edge;
 *   - panelBounds: the panel's drawn bounds read from a frame (the row logs them as they change);
 *   - pngOf / parsePpm: the frame the check read kept as a PNG, so a red result shows exactly what was read;
 *   - the row watching the panel until 6 s after it was shown (the pages' in-place updates: launcher-ui-patch-788.test.ts).
 */
const PANEL = [0x10, 0x0c, 0x28];
const BEHIND = [0x35, 0x35, 0x35];
type Img = { w: number; h: number; px: Buffer };
function frame(w: number, h: number, fill = BEHIND): Img {
    const px = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) px.set(fill, i * 3);
    return { w, h, px };
}
function paint(img: Img, x0: number, y0: number, x1: number, y1: number, rgb: number[]) {
    for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(img.w, x1); x++) img.px.set(rgb, (y * img.w + x) * 3);
}
const W = 300;
const H = 406;
/** The panel drawn at `scale` of its window, centred, over the grey of the window behind it. */
function panelAt(scale: number): Img {
    const img = frame(W, H);
    const dw = Math.round(W * scale);
    const dh = Math.round(H * scale);
    const x0 = Math.round((W - dw) / 2);
    const y0 = Math.round((H - dh) / 2);
    paint(img, x0, y0, x0 + dw, y0 + dh, PANEL);
    // its words: lighter strokes inside, never in the padding bands
    paint(img, 40, 60, 260, 80, [230, 230, 240]);
    return img;
}

describe('the edge-pixel check (#788): what it reads, unchanged', () => {
    it('a panel drawn whole reads clean', () => {
        const px = edgePixels(panelAt(1));
        expect(px.n).toBe(3276);
        expect(px.off).toBe(0);
    });
    it('a panel drawn short of its window reads red, as run 1214-074538-765e1f did', () => {
        const px = edgePixels(panelAt(0.95));
        expect(px.off).toBeGreaterThan(px.n * 0.03);
        expect(px.off).toBeGreaterThan(2000);
    });
    it('a window drawn over the panel\'s right edge reads red', () => {
        const img = panelAt(1);
        paint(img, 220, 120, 340, 260, [0xee, 0xee, 0xee]);
        const px = edgePixels(img);
        expect(px.off).toBeGreaterThan(px.n * 0.03);
        expect(px.first).toMatch(/^\(\d+,\d+\) rgb\(238,238,238\)$/);
    });
});

describe('the launch pad\'s edge pixels (#788)', () => {
    // The pad (520x640): its top is the theme's aurora, which moves; from 45% of its height down its window is #0a0820
    // (the theme's .win::after), and its words sit inside its 34 px padding. Those bands are read.
    const PADC = [0x0a, 0x08, 0x20];
    function pad(): Img {
        const img = frame(520, 640, PADC);
        paint(img, 0, 0, 520, 200, [120, 60, 160]);
        paint(img, 60, 400, 460, 600, [200, 200, 220]);
        return img;
    }
    it('a pad drawn whole reads clean, whatever its aurora does above', () => {
        const px = padEdgePixels(pad());
        expect(px.n).toBeGreaterThan(2000);
        expect(px.off).toBe(0);
    });
    it('a pad cut at its right and bottom edges reads red', () => {
        const img = pad();
        paint(img, 512, 0, 520, 640, BEHIND);
        paint(img, 0, 630, 520, 640, BEHIND);
        const px = padEdgePixels(img);
        expect(px.off).toBeGreaterThan(px.n * 0.03);
    });
    it('a window over its left edge reads red', () => {
        const img = pad();
        paint(img, 0, 320, 120, 480, [0xee, 0xee, 0xee]);
        const px = padEdgePixels(img);
        expect(px.off).toBeGreaterThan(px.n * 0.03);
    });
});

describe('the panel\'s drawn bounds (#788)', () => {
    it('read from a frame with a margin around the window: the window\'s own rectangle when drawn whole', () => {
        const img = frame(W + 40, H + 40, [0, 0, 0]);
        paint(img, 20, 20, 20 + W, 20 + H, PANEL);
        expect(panelBounds(img)).toEqual({ x: 20, y: 20, w: W, h: H });
    });
    it('smaller when the panel is drawn short of its window', () => {
        const b = panelBounds(panelAt(0.95))!;
        expect(b.w).toBeLessThan(W - 10);
        expect(b.h).toBeLessThan(H - 10);
        expect(b.x).toBeGreaterThan(4);
    });
    it('null when nothing of the panel\'s colour is there', () => {
        expect(panelBounds(frame(50, 50))).toBeNull();
    });
});

describe('the sampled frame, kept (#788)', () => {
    it('parsePpm reads grim\'s P6 output', () => {
        const body = Buffer.from([1, 2, 3, 4, 5, 6]);
        const img = parsePpm(Buffer.concat([Buffer.from('P6\n2 1\n255\n', 'latin1'), body]));
        expect(img).toMatchObject({ w: 2, h: 1 });
        expect([...img!.px]).toEqual([1, 2, 3, 4, 5, 6]);
        expect(parsePpm(Buffer.from('P5\n1 1\n255\n\0', 'latin1'))).toBeNull();
    });
    it('pngOf writes a PNG of the frame\'s own pixels', () => {
        const img = panelAt(0.95);
        const png: Buffer = pngOf(img);
        expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
        expect(png.toString('latin1', 12, 16)).toBe('IHDR');
        expect(png.readUInt32BE(16)).toBe(W);
        expect(png.readUInt32BE(20)).toBe(H);
        const at = png.indexOf('IDAT', 0, 'latin1');
        const raw = inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
        expect(raw.length).toBe((W * 3 + 1) * H);
        expect([...raw.subarray(1, 4)]).toEqual(BEHIND);
        const mid = (H / 2) * (W * 3 + 1) + 1 + (W / 2) * 3;
        expect([...raw.subarray(mid, mid + 3)]).toEqual(PANEL);
    });
});

describe('the row reads the panel seconds after it opened (#788)', () => {
    const check = readFileSync('scripts/launcher-launch-check.mjs', 'utf8');
    it('every frame watched is judged, not only the last, and the launch pad is watched and judged the same way', () => {
        expect(check).toMatch(/stayed whole on every frame/);
        expect(check).toMatch(/padEdgePixels/);
        expect(check).toMatch(/watchWindow\(label, 'the launch pad'/);
        expect(check).toMatch(/GENIE_ROW_WATCH_MS/);
    });
    it('the edge check reads the panel only after watching it to at least 6 s past the moment it was shown, and keeps that frame', () => {
        expect(check).toMatch(/const HOLD_MS = 6_000;/);
        expect(check).toMatch(/shown \+ HOLD_MS/);
        expect(check).toMatch(/watchWindow\(label, 'the tray panel'[^;]*;\s+const px = panelPixels\(/);
        expect(check).toMatch(/keepSample\(label, px\)/);
        expect(check).toMatch(/panel-sampled-/);
        // never loosened: still 3% of the bands
        expect(check).toMatch(/px\.off <= px\.n \* 0\.03/);
    });
});

describe('the row watches the windows while their model changes every tick (#788)', () => {
    it('the Linux row runs the launcher with the ticking model and watches each window 12 s', () => {
        const row = readFileSync('scripts/vm-launcher-install-linux.sh', 'utf8');
        const at = row.indexOf('scripts/launcher-launch-check.mjs" --code');
        expect(at).toBeGreaterThan(0);
        const before = row.slice(0, at);
        // given to the launcher where it is started (step 1), not exported later: the running launcher never sees that
        // (Azure 1215-123548-f1813c: exported at step 2b, the panel still read "0 agents" 12 s on)
        const start = row.split('\n').find((l) => l.includes('"$H/Downloads/genie" setup'));
        expect(start).toMatch(/\benv\b[^;]* GENIE_LAUNCHER_TICK_PROBE=1 /);
        expect(before).not.toMatch(/export GENIE_LAUNCHER_TICK_PROBE/);
        expect(before).toMatch(/export GENIE_ROW_WATCH_MS="\$\{GENIE_ROW_WATCH_MS:-12000\}"/);
    });
    it('the watch proves the model changed while it watched: the launcher logs each tick, the check counts them', () => {
        // the positive control: a watch whose window never redrew proves nothing (1215-123548-f1813c read "0 agents" 12 s on)
        const ui = readFileSync('native/launcher/src/ui.rs', 'utf8');
        expect(ui).toMatch(/ui_say!\("genie: \{\}: tick probe \{tick\}: \{\}", surface\.name\(\), /);
        const check = readFileSync('scripts/launcher-launch-check.mjs', 'utf8');
        expect(check).toMatch(/model changed while it was watched/);
        expect(check).toMatch(/ticks\.length >= 3/);
    });
});

describe('the tray panel is an opaque window on every OS (#788)', () => {
    // A transparent WebKitGTK window under Hyprland, repainted after ~4 s, is shown with only its damaged region drawn
    // and the rest see-through (Azure 1215-105928-682e82, 1215-120356-c69116 framed-1/2); opaque, it stayed whole
    // on every frame for 12 s with the model changing every tick (1215-120356-c69116 opaque-1/2).
    const ui = readFileSync('native/launcher/src/ui.rs', 'utf8');
    it('neither its window nor its webview is transparent', () => {
        const panel = ui.split('\n').find((l) => l.includes('Surface::Panel => builder.with_title("Genie tray")'));
        expect(panel).toBeDefined();
        expect(panel).not.toMatch(/with_transparent/);
        expect(ui).not.toMatch(/wb\.with_transparent\(true\)/);
        expect(ui).toMatch(/if surface == Surface::Panel \{ wb\.with_background_color\(PANEL_BACKDROP\) \}/);
    });
    it('its page is framed (opaque, square) on every OS', () => {
        const html = readFileSync('native/launcher/ui/panel.html', 'utf8');
        expect(html).toMatch(/<body class="only framed">/);
        expect(ui).not.toMatch(/<body class=\\"only framed\\">/);
    });
});
