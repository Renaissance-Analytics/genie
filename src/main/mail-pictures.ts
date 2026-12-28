import type { IncomingMessage } from 'node:http';
import { Agent, request } from 'node:https';
import { MAIL_PICTURE_LIMITS } from '../core/genie-mail-inbox.js';
import type { ProxyRoute } from '../core/proxy-answer.js';
import { rootsOfThisMachine } from './host-https-fetch.js';
import { publicLookup, refusedHost } from './public-address.js';

/**
 * THE PICTURES OF A MAIL (Tynn #1247), as data the window draws: a frame with a mail in it loads nothing itself.
 * A mail is anybody's writing. So a remote picture is fetched only when the person asks, only one the mail names, over https,
 * from an address that is public at the moment it is connected to (public-address.ts), at every redirect too; with no cookie,
 * no account and no word of Genie; and it is a picture only when its bytes say so. An SVG is not one: it is a document.
 */

/** `data:` for a picture by its first bytes, whatever it was called; `null` for anything else. */
export function pictureData(bytes: Uint8Array): string | null {
    const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const text = (from: number, to: number) => b.subarray(from, to).toString('latin1');
    const type = text(0, 8) === '\x89PNG\r\n\x1a\n' ? 'png'
        : text(0, 3) === '\xff\xd8\xff' ? 'jpeg'
            : /^GIF8[79]a/.test(text(0, 6)) ? 'gif'
                : text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' ? 'webp'
                    : null;
    return type === null ? null : `data:image/${type};base64,${b.toString('base64')}`;
}

export type PictureFetch = (url: string) => Promise<Uint8Array>;
const REDIRECTS = 3;

/**
 * One picture from the public internet. Behind a proxy it is refused: there the proxy looks the name up and connects, so
 * Genie could not say to which address.
 */
export function pictureFetch(options: { proxyRoutes(url: string): readonly ProxyRoute[]; env?: NodeJS.ProcessEnv }): PictureFetch {
    let agent: Agent | null = null;
    const proxied = (url: string): boolean => Object.entries(options.env ?? process.env).some(([key, value]) => /^(?:https|all)_proxy$/i.test(key) && !!value) || options.proxyRoutes(url)[0]?.kind !== 'direct';
    const ask = (url: URL, signal: AbortSignal): Promise<IncomingMessage> => new Promise((resolve, reject) => {
        agent ??= new Agent({ ca: [...rootsOfThisMachine()], rejectUnauthorized: true });
        const asking = request(url, { method: 'GET', headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'image/*', 'Accept-Encoding': 'identity' }, agent, rejectUnauthorized: true, lookup: publicLookup(), signal }, resolve);
        asking.on('error', reject);
        asking.end();
    });
    return async (first) => {
        // One clock for all of it: the redirects and the bytes.
        const signal = AbortSignal.timeout(MAIL_PICTURE_LIMITS.oneMs);
        let url = new URL(first);
        for (let hop = 0; hop <= REDIRECTS; hop += 1) {
            if (url.protocol !== 'https:' || url.username || url.password) throw new Error('a picture is fetched over https only');
            if (refusedHost(url)) throw new Error(`${url.hostname} is not on the public internet`);
            if (proxied(url.href)) throw new Error('a picture is not fetched through a proxy');
            const res = await ask(url, signal);
            const status = res.statusCode ?? 0;
            if (status >= 300 && status < 400 && res.headers.location) {
                res.destroy();
                url = new URL(res.headers.location, url);
                continue;
            }
            if (status !== 200) { res.destroy(); throw new Error(`the picture answered ${status}`); }
            const parts: Buffer[] = [];
            let size = 0;
            for await (const part of res) {
                size += (part as Buffer).byteLength;
                if (size > MAIL_PICTURE_LIMITS.each) { res.destroy(); throw new Error('the picture is too large'); }
                parts.push(part as Buffer);
            }
            return Buffer.concat(parts);
        }
        throw new Error('too many redirects');
    };
}

/** Each picture read, a few at a time, held to the caps in number, bytes and time; one that does not come is left out. */
async function readPictures(keys: readonly string[], read: (key: string) => Promise<Uint8Array>): Promise<Record<string, string>> {
    const got = new Map<string, string>();
    const left = keys.slice(0, MAIL_PICTURE_LIMITS.count);
    let total = 0, over = false;
    const work = async (): Promise<void> => {
        for (let key = left.shift(); key !== undefined && !over; key = left.shift()) {
            const bytes = await read(key).catch(() => null);
            if (over || bytes === null || bytes.byteLength > MAIL_PICTURE_LIMITS.each || total + bytes.byteLength > MAIL_PICTURE_LIMITS.total) continue;
            const data = pictureData(bytes);
            if (data === null) continue;
            total += bytes.byteLength;
            got.set(key, data);
        }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
        Promise.all(Array.from({ length: 6 }, work)),
        new Promise<void>((resolve) => { timer = setTimeout(resolve, MAIL_PICTURE_LIMITS.allMs); }),
    ]);
    clearTimeout(timer);
    over = true;
    return Object.fromEntries(got);
}

/** The remote pictures asked for, by the address the mail names them by. One it does not name is not fetched. */
export function remotePictures(html: string, urls: readonly unknown[], fetchPicture: PictureFetch): Promise<Record<string, string>> {
    const named = html.replace(/&(?:amp|#38|#x26);/gi, '&');
    return readPictures([...new Set(urls.filter((u): u is string => typeof u === 'string' && /^https:\/\//i.test(u) && named.includes(u)))], fetchPicture);
}

/** The pictures that came in the mail and that its HTML draws, by their content id. */
export function inlinePictures(html: string, parts: ReadonlyArray<{ readonly PartID: string; readonly ContentID: string; readonly Size: number }>, readPart: (partId: string) => Promise<Uint8Array>): Promise<Record<string, string>> {
    const drawn = new Map(parts.filter((p) => p.ContentID && p.Size <= MAIL_PICTURE_LIMITS.each && (html.includes(`cid:${p.ContentID}`) || html.includes(`cid:${encodeURIComponent(p.ContentID)}`))).map((p) => [p.ContentID, p.PartID]));
    return readPictures([...drawn.keys()], (cid) => readPart(drawn.get(cid)!));
}
