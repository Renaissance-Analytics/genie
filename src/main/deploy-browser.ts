import type { CloudAccountBook, CloudAccount } from './deploy-accounts.js';
import { connectAccount } from './deploy-connect.js';
import { redactSecrets } from './deploy-audit.js';
import type { Loopback, LoopbackAsk } from './deploy-loopback.js';
import { answersOnce, newSignIn } from './deploy-pkce.js';
import { ProviderProblem, type BrowserSignIn, type Failure, type ProviderAdapter, type Reply } from './deploy-provider.js';
import type { ProviderSessions } from './deploy-session.js';

/**
 * DEPLOYMENT: CONNECTING IN THE BROWSER, THE HOST'S HALF (Tynn #874). `state` and PKCE are made here and judged here. The listener and the
 * browser are where the person sits: on this computer, or at a remote client that only passes on what came (`listen`, `open`).
 *
 * The page's address is held to what this sign-in is: the provider's own page, coming back to this listener with this state and challenge.
 * No reason holds anything of it, nor the provider's words.
 */
export interface BrowserAt {
    listen(ask: Pick<LoopbackAsk, 'take' | 'signal'>): Promise<Loopback | null>;
    /** The person's own browser. */
    open(url: string): Promise<void>;
}

const no = (why: Failure['why'], reason: string): Failure => ({ ok: false, why, reason });
const STOPPED = no('refused', 'The sign-in was stopped. Nothing was connected.');

/** Why this is not the page of this sign-in, or null. */
function wrongPage(pageUrl: string, pageHost: string, mine: Pick<BrowserSignIn, 'redirectUri' | 'state' | 'challenge'>): string | null {
    let url: URL;
    try { url = new URL(pageUrl); } catch { return 'it has no address'; }
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '' || url.hostname !== pageHost) return 'it is not the provider\'s sign-in page';
    const is = (name: string, value: string): boolean => { const all = url.searchParams.getAll(name); return all.length === 1 && all[0] === value; };
    return is('state', mine.state) && is('redirect_uri', mine.redirectUri) && is('code_challenge', mine.challenge) && is('code_challenge_method', 'S256') ? null : 'it does not come back to this sign-in alone';
}

export async function connectInBrowser(
    sessions: ProviderSessions, book: CloudAccountBook, adapter: ProviderAdapter, workspaces: readonly string[], at: BrowserAt, signal: AbortSignal,
): Promise<Reply<{ readonly account: CloudAccount }>> {
    const way = adapter.ways.find((w) => w.how === 'browser');
    if (!way) return no('refused', 'Genie cannot connect this provider that way. Pick one of the ways it shows.');
    const mine = newSignIn(), right = answersOnce(mine.state), over = new AbortController(), known: string[] = [mine.state, mine.verifier, mine.challenge];
    const until = AbortSignal.any([signal, over.signal]);
    let came!: (answer: Reply<{ readonly code: string }>) => void;
    const answer = new Promise<Reply<{ readonly code: string }>>((done) => { came = done; });
    let asked = false;
    try {
        const listener = await at.listen({
            signal: until,
            take: async (given) => {
                // Before the page was opened nothing can be its answer.
                if (!asked || !right(given.state)) return false;
                if ('code' in given) { known.push(given.code); came({ ok: true, code: given.code }); } else came(no('refused', 'You did not allow it at the provider. Nothing was connected.'));
                return true;
            },
        });
        if (signal.aborted) return STOPPED;
        if (listener === null) return no('unreachable', 'Genie could not wait for the browser\'s answer on this computer.');
        void listener.ended.then((how) => came(how === 'late' ? no('unreachable', 'The sign-in took too long. Try again.') : STOPPED));
        const page: BrowserSignIn = {
            redirectUri: listener.redirectUri, state: mine.state, challenge: mine.challenge, verifier: mine.verifier,
            ask: async (pageUrl) => {
                if (asked) return no('refused', 'The page of this sign-in was opened already.');
                const wrong = wrongPage(pageUrl, way.pageHost, { redirectUri: listener.redirectUri, state: mine.state, challenge: mine.challenge });
                if (wrong !== null) return no('refused', `Genie did not open the page: ${wrong}.`);
                asked = true;
                try { await at.open(pageUrl); } catch { return no('unreachable', 'Genie could not open your browser. Try again.'); }
                return answer;
            },
        };
        let done: Reply<{ readonly kept: string }>;
        try { done = await way.signIn({ http: sessions.withoutSignIn(adapter, until), now: sessions.now, signal: until, page }); } catch (error) {
            done = signal.aborted ? STOPPED : error instanceof ProviderProblem ? error.failure : no('not-understood', 'The provider answered in a way Genie does not know. Try again later. If it stays so, update Genie.');
        }
        if (!done.ok) return { ...done, reason: String(redactSecrets(done.reason, known)) };
        if (signal.aborted) return STOPPED;
        return await connectAccount(sessions, book, adapter, { how: 'browser', kept: done.kept, workspaces });
    } finally {
        over.abort();
    }
}
