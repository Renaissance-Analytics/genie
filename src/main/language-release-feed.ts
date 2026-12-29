import {
    FEED_LANGS, ListUnread, VENDOR, goesBack, isFeedLang, languageList, newestOfLines, offerLine, parseStoredLists, readOffers, readsVersions, setLanguageList, vendorHost,
    type AskVendor, type FeedLang, type FeedMachine, type LanguageList, type LanguageOffer, type ListState,
} from '../core/language-releases.js';
import type { Latest } from '../core/toolchain-indexes.js';
import { isLineBound } from '../core/toolchain-update.js';

/**
 * THE VENDORS' LISTS, FETCHED (Tynn #984): the effectful half of core/language-releases.ts, one per host.
 *
 * Nothing is read by itself: {@link ready} is called where a version is about to be shown or installed. With a list from before
 * it never waits: an old one is read again behind the page, and `changed` says when that came to something. With none at all it
 * waits, all languages together, a few seconds at most. An answer that cannot be used never replaces one that could.
 */

export interface LanguageFeedPorts extends FeedMachine {
    /** That vendor's hosts alone, and no others behind a redirect. */
    readonly fetch: (lang: FeedLang, url: string) => Promise<Response>;
    readonly now: () => number;
    /** Where the lists are kept between runs. */
    readonly store?: { read(): string | null; write(text: string): void };
    readonly log?: (line: string) => void;
    /** A list read behind the page came to something else than it showed. */
    readonly changed?: (lang: FeedLang) => void;
    readonly timeoutMs?: number;
    readonly waitMs?: number;
}

const FRESH_MS = 6 * 3_600_000;
const RETRY_MS = 10 * 60_000;
const REQUEST_MS = 10_000;
const FIRST_WAIT_MS = 5_000;
/** A dead network lets each request run out of time: the rest is read behind the page. */
const READ_WAIT_MS = 20_000;
const MAX_CHARS = 8_000_000;

type Problem = NonNullable<ListState['problem']>;

export class LanguageReleaseFeed {
    readonly #p: LanguageFeedPorts;
    readonly #next = new Map<FeedLang, number>();
    readonly #problems = new Map<FeedLang, Problem>();
    /** What an answer that went back said, and when it first did: the same one again, a while later, counts. */
    readonly #back = new Map<FeedLang, { readonly at: number; readonly said: string }>();
    readonly #reading = new Map<FeedLang, Promise<void>>();
    readonly #waited = new Set<FeedLang>();
    #line: Promise<unknown> = Promise.resolve();
    #waitUntil = 0;

    constructor(ports: LanguageFeedPorts) {
        this.#p = ports;
        let text: string | null = null;
        try { text = ports.store?.read() ?? null; } catch { /* as if never read */ }
        const stored = parseStoredLists(text);
        for (const lang of FEED_LANGS) {
            const list = stored[lang];
            if (!list || (languageList(lang)?.at ?? -1) >= list.at) continue;
            setLanguageList(lang, list);
        }
        for (const lang of FEED_LANGS) {
            const at = languageList(lang)?.at;
            if (at !== undefined && at <= ports.now()) this.#next.set(lang, at + FRESH_MS);
        }
    }

    /** How the page's list of this language stands; `null` where Genie installs none. */
    state(lang: FeedLang): ListState | null {
        if (!readsVersions(lang, this.#p)) return null;
        const problem = this.#problems.get(lang);
        return { from: VENDOR[lang], at: languageList(lang)?.at ?? null, ...(problem ? { problem } : {}) };
    }

    /** Before versions of `lang` are shown or installed. Never rejects. */
    async ready(lang: FeedLang): Promise<void> {
        if (!readsVersions(lang, this.#p)) return;
        if (languageList(lang) !== null) { void this.#due(lang); return; }
        const now = this.#p.now();
        const idle = this.#reading.size === 0;
        const mine = this.#due(lang);
        if (mine === undefined) return;
        // The others that were never read are asked for now: they all wait against one end.
        for (const other of FEED_LANGS) if (languageList(other) === null && readsVersions(other, this.#p)) void this.#due(other);
        if (idle) this.#waitUntil = now + (this.#p.waitMs ?? FIRST_WAIT_MS);
        const left = this.#waitUntil - now;
        if (left <= 0) return;
        this.#waited.add(lang);
        await this.#atMost(mine, left);
        this.#waited.delete(lang);
    }

    async #atMost(work: Promise<unknown>, ms: number): Promise<void> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
        clearTimeout(timer);
    }

    /** Read these again now, however fresh they are: the person's Check for updates and Try again. Answers within a bound; never rejects. */
    async read(langs: readonly string[] = FEED_LANGS): Promise<void> {
        const now = langs.filter(isFeedLang).filter((lang) => readsVersions(lang, this.#p));
        for (const lang of now) this.#waited.add(lang);
        await this.#atMost(Promise.all(now.map((lang) => this.#start(lang))), READ_WAIT_MS);
        for (const lang of now) this.#waited.delete(lang);
    }

    /** The newest of a tool: on the installed one's line, where lines are products of their own. `undefined`: Genie installs none here. */
    async latest(lang: FeedLang, installed: string | null): Promise<Latest | null | undefined> {
        if (!readsVersions(lang, this.#p)) return undefined;
        await this.ready(lang);
        const offers = newestOfLines(lang);
        const found = installed !== null && isLineBound(lang) ? offers.find((o) => o.line === offerLine(lang, installed)) : offers[0];
        return found ? { version: found.version, source: VENDOR[lang] } : null;
    }

    #due(lang: FeedLang): Promise<void> | undefined {
        return this.#reading.get(lang) ?? (this.#p.now() >= (this.#next.get(lang) ?? 0) ? this.#start(lang) : undefined);
    }

    /** One request at a time over all languages: the host serves people while this runs. */
    #start(lang: FeedLang): Promise<void> {
        const running = this.#reading.get(lang);
        if (running) return running;
        const run = this.#line.then(() => this.#once(lang)).catch((error: unknown) => { this.#p.log?.(`toolchain versions: ${lang}: ${String(error)}`); }).finally(() => { this.#reading.delete(lang); });
        this.#line = run;
        this.#reading.set(lang, run);
        return run;
    }

    async #once(lang: FeedLang): Promise<void> {
        const before = languageList(lang), problem = this.#problems.get(lang);
        let offers: LanguageOffer[];
        try {
            offers = await readOffers(lang, this.#ask(lang), this.#p, this.#p.now());
        } catch (error) {
            const unread = error instanceof ListUnread ? error : new ListUnread(VENDOR[lang], 'odd', String(error));
            this.#fail(lang, { why: unread.why, host: unread.host }, RETRY_MS, unread.message);
            this.#told(lang, before, problem);
            return;
        }
        const now = this.#p.now();
        if (before !== null && goesBack(before.offers, offers, now)) {
            const said = JSON.stringify(offers.map((o) => o.version));
            const first = this.#back.get(lang);
            if (first?.said !== said || now - first.at < FRESH_MS) {
                if (first?.said !== said) this.#back.set(lang, { at: now, said });
                this.#fail(lang, { why: 'older', host: VENDOR[lang] }, FRESH_MS, `${VENDOR[lang]}: older versions than before`);
                this.#told(lang, before, problem);
                return;
            }
        }
        this.#back.delete(lang);
        this.#problems.delete(lang);
        this.#next.set(lang, now + FRESH_MS);
        setLanguageList(lang, { at: now, offers });
        this.#keep();
        this.#told(lang, before, problem);
    }

    #fail(lang: FeedLang, problem: Problem, again: number, words: string): void {
        const was = this.#problems.get(lang);
        if (was?.why !== problem.why || was.host !== problem.host) this.#p.log?.(`toolchain versions: ${lang} keeps the list it had; ${words}`);
        this.#problems.set(lang, problem);
        this.#next.set(lang, this.#p.now() + again);
    }

    #told(lang: FeedLang, before: LanguageList | null, problem: Problem | undefined): void {
        const is = this.#problems.get(lang);
        const same = JSON.stringify(before?.offers) === JSON.stringify(languageList(lang)?.offers) && problem?.why === is?.why && problem?.host === is?.host;
        if (!same && !this.#waited.has(lang)) this.#p.changed?.(lang);
    }

    #keep(): void {
        try {
            this.#p.store?.write(JSON.stringify(Object.fromEntries(FEED_LANGS.flatMap((lang) => { const list = languageList(lang); return list ? [[lang, list]] : []; }))));
        } catch (error) {
            this.#p.log?.(`toolchain versions: the lists could not be kept for the next start (${error instanceof Error ? error.message : String(error)})`);
        }
    }

    #ask(lang: FeedLang): AskVendor {
        return async (url) => {
            const host = vendorHost(url);
            let timer: ReturnType<typeof setTimeout> | undefined;
            const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ListUnread(host, 'unread', 'no answer in time')), this.#p.timeoutMs ?? REQUEST_MS); });
            try {
                return await Promise.race([this.#body(lang, url, host), late]);
            } catch (error) {
                throw error instanceof ListUnread ? error : new ListUnread(host, 'unread', error instanceof Error ? error.message : String(error));
            } finally {
                clearTimeout(timer);
            }
        };
    }

    async #body(lang: FeedLang, url: string, host: string): Promise<string | null> {
        const res = await this.#p.fetch(lang, url);
        if (res.status === 404) return null;
        if (!res.ok) throw new ListUnread(host, 'unread', `HTTP ${res.status}`);
        const decoder = new TextDecoder();
        const reader = res.body?.getReader();
        let text = '';
        for (;;) {
            const part = await reader?.read();
            if (!part || part.done) return text + decoder.decode();
            text += decoder.decode(part.value, { stream: true });
            if (text.length > MAX_CHARS) {
                void reader?.cancel().catch(() => undefined);
                throw new ListUnread(host, 'odd', 'its answer is far too long');
            }
        }
    }
}
