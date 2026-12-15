import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { edgePixels, pngOf, panelBounds, parsePpm } from '../scripts/launcher-row-lib.mjs';

/*
 * THE TRAY PANEL STAYS WHOLE, AND ITS EDGE CHECK SAYS SO EVERY TIME (Tynn #788). The launcher-install row's step 7 read the
 * panel's padding bands from the screen and compared them with its #100c28; on run 1214-074538-765e1f it read 2637 of 3276
 * as not the panel's. Measured on the Linux VM (items 1214-091149-0334d1, 1214-100728-9b920f): Hyprland's animations are
 * off in the test image, and WebKitGTK drew the panel whole for ~4 s after it opened and then cut it (its page's backdrop
 * blur on a transparent window), every run; the check, reading at ~3-5 s, saw that only some of the time. Here:
 *   - edgePixels: the check itself, unchanged in what it asks (3% of the bands may differ), red for a cut panel and red
 *     for a window drawn over its edge;
 *   - panelBounds: the panel's drawn bounds read from a frame (the row logs them as they change);
 *   - pngOf / parsePpm: the frame the check read kept as a PNG, so a red result shows exactly what was read;
 *   - the panel's page without the blur, and the row reading the panel only 6 s after it was shown.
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

describe('the panel stays whole, and the row holds it to that (#788)', () => {
    const check = readFileSync('scripts/launcher-launch-check.mjs', 'utf8');
    const panel = readFileSync('native/launcher/ui/panel.html', 'utf8');
    it('the panel\'s page takes back the theme\'s backdrop blur on its menu (WebKitGTK cut the panel ~4 s after it opened)', () => {
        expect(readFileSync('native/launcher/ui/theme-c.css', 'utf8')).toMatch(/\.menu\{backdrop-filter:blur/);
        const css = panel.slice(0, panel.indexOf('</style>'));
        expect(css).toMatch(/\.menu\{-webkit-backdrop-filter:none;backdrop-filter:none\}/);
    });
    it('the edge check reads the panel only after watching it to at least 6 s past the moment it was shown, and keeps that frame', () => {
        expect(check).toMatch(/const HOLD_MS = 6_000;/);
        expect(check).toMatch(/shownAt \+ HOLD_MS/);
        expect(check).toMatch(/watchPanel\(label, seen\);\s+const px = panelPixels\(/);
        expect(check).toMatch(/keepSample\(label, px\)/);
        expect(check).toMatch(/panel-sampled-/);
        // never loosened: still 3% of the bands
        expect(check).toMatch(/px\.off <= px\.n \* 0\.03/);
    });
});
