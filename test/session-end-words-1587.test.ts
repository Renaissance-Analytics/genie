import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { asksSignIn, connectEnded, DEVICE_REMOVED, endedView, GRANT_UNANSWERED, LINE_LOST, lineLost, noAnswer, NOT_ALLOWED, overForGood, relayConnectView, TYNN_SILENT } from '../src/core/relay-connect.js';
import { E2E_HOST_WORDS, e2eWords } from '../src/main/relay-e2e.js';
import { UNBOUND_GRANT } from '../src/main/relay-host.js';
import { DeviceLinkService } from '../src/main/device-link-service.js';
import { deviceLinkProtocol } from '../src/main/device-link-protocol.js';
import { mintConnectGrant } from '../src/main/tynn-network.js';
import { HOST_GIVE_UP_MS, hostReconnect, silentDelay, type DialOutcome, type HostHold } from '../src/renderer/host-reconnect.js';

/**
 * EVERY REASON A MACHINE ENDS A CONNECTION WITH HAS ITS OWN WORDS IN THE WINDOW (Tynn #1587). "is restarting, reconnecting…" was
 * said for every reason the window did not know, so it was said when Tynn had been silent for two minutes. Now it is said only
 * for the few ends that are a lost line or a Genie shutting down; anything else, also a reason nobody has thought of yet, is said.
 */
const NAME = 'Aionima';
const strip = (text: string): string => text.replace(/\/\*[^]*?\*\//g, '').split(/\r?\n/).map((l) => l.replace(/(^|[^:'"`])\/\/.*$/, '$1')).join('\n');
const read = (path: string): string => strip(readFileSync(new URL(path, import.meta.url), 'utf8'));
const host = read('../src/main/relay-host.ts'), grants = read('../src/main/relay-grant.ts'), tynn = read('../src/main/tynn-network.ts');

/** What the window says of a connection that ended with `reason`: said for good, or while it dials again. */
const said = (reason: string): string => {
    if (overForGood(reason)) return relayConnectView(NAME, { kind: 'failed', step: 'host', reason }).problem!;
    if (lineLost(reason)) return relayConnectView(NAME, { kind: 'reconnecting' }).notice!;
    return relayConnectView(NAME, { kind: 'reconnecting', because: 'ended', reason, step: 'tynn' }).notice!;
};
const goesOn = (reason: string): string => `The connection to ${NAME} ended: ${reason}. Genie keeps trying.`;

/** Reasons that are constants, by the name the source gives them: the name is looked for there, the words are here. */
const NAMED: Record<string, string> = {
    TYNN_SILENT: 'Tynn did not answer for 2 minutes, so the connection to Aionima ended. Genie keeps trying.',
    // Dialling again cannot help until that Genie is updated: said, and not dialled.
    UNBOUND_GRANT,
    'E2E_HOST_WORDS.oldMember': E2E_HOST_WORDS.oldMember,
    'E2E_HOST_WORDS.notProved': goesOn(E2E_HOST_WORDS.notProved),
    'E2E_HOST_WORDS.changed': goesOn(E2E_HOST_WORDS.changed),
    'E2E_HOST_WORDS.limit': `The connection to ${NAME} had carried as much as one connection may, so it ended. Genie keeps trying.`,
};
const VALUE: Record<string, string> = { TYNN_SILENT, UNBOUND_GRANT, ...Object.fromEntries(Object.entries(E2E_HOST_WORDS).map(([k, v]) => [`E2E_HOST_WORDS.${k}`, v])) };

/** Reasons written out where they are given. */
const WRITTEN: Record<string, string> = {
    'closed by the host': `The connection to ${NAME} was lost. Connecting again…`,
    'missing grant': goesOn('missing grant'),
    'grant validation error': goesOn('grant validation error'),
    'revalidation error': goesOn('revalidation error'),
    'proof-of-possession timeout': goesOn('proof-of-possession timeout'),
    'the encrypted connection was not completed in time': goesOn('the encrypted connection was not completed in time'),
    'grant renewal refused: no grant': goesOn('grant renewal refused: no grant'),
    'grant revoked': `Your access to ${NAME} was taken back, so the connection ended. Genie keeps trying.`,
    'proof key is not an Ed25519 OKP JWK': goesOn('proof key is not an Ed25519 OKP JWK'),
    'proof key does not match the grant binding': goesOn('proof key does not match the grant binding'),
    'missing proof signature': goesOn('missing proof signature'),
    'proof signature invalid': goesOn('proof signature invalid'),
    'proof verification error': goesOn('proof verification error'),
    'not a compact JWS': goesOn('not a compact JWS'),
    'invalid JWS encoding': goesOn('invalid JWS encoding'),
    'unsupported algorithm': goesOn('unsupported algorithm'),
    'not a member grant': goesOn('not a member grant'),
    'unknown signing key': goesOn('unknown signing key'),
    'signature verification failed': goesOn('signature verification failed'),
    'grant expired': `Your access to ${NAME} ran out before it was renewed, so the connection ended. Genie keeps trying.`,
    'grant not yet valid': goesOn('grant not yet valid'),
    'grant audience mismatch': goesOn('grant audience mismatch'),
    'invalid grant claims': goesOn('invalid grant claims'),
    'this workstation has no such contact, so it takes no agent mail from it': goesOn('this workstation has no such contact, so it takes no agent mail from it'),
    "this workstation takes agent mail only from its owner's own workstations": goesOn("this workstation takes agent mail only from its owner's own workstations"),
};
/** What is put together where it is given: how it starts there, and one of each whole. */
const BUILT: Record<string, Record<string, string>> = {
    'grant renewal refused: ': {
        'grant renewal refused: it is for someone else': goesOn('grant renewal refused: it is for someone else'),
        'grant renewal refused: it is bound to a different key': goesOn('grant renewal refused: it is bound to a different key'),
        'grant renewal refused: it changes what this session may reach': `Your access to ${NAME} changed, so the connection ended. Genie keeps trying.`,
        'grant renewal refused: grant expired': goesOn('grant renewal refused: grant expired'),
        'grant renewal refused: invalid': goesOn('grant renewal refused: invalid'),
    },
    'this Genie shares one workspace per link; this grant names ': {
        'this Genie shares one workspace per link; this grant names 2': goesOn('this Genie shares one workspace per link; this grant names 2'),
    },
};

/** Second arguments of every `reject(…)`, and every `reason:` and refusal a check gives. */
function reasonsIn(): { written: string[]; built: string[]; named: string[]; renewals: string[] } {
    const written = new Set<string>(), built = new Set<string>(), named = new Set<string>();
    const text = (s: string) => {
        // Not what a reason is compared with, nor what a template puts in.
        for (const m of s.replace(/=== '[^']*'/g, '').replace(/`[^`]*`/g, '').matchAll(/'((?:[^'\\\n]|\\.)+)'|"([^"\n]+)"/g)) written.add(m[1] ?? m[2]!);
        for (const m of s.matchAll(/`([^`$]*)\$\{/g)) built.add(m[1]!);
        for (const m of s.matchAll(/\b(E2E_HOST_WORDS\.\w+|[A-Z][A-Z_]{4,})\b/g)) named.add(m[1]!);
    };
    // The last argument says that it was the encryption; it is no reason.
    for (const m of host.matchAll(/\breject\((?:\w+\.)?sid, ([^\n]*?)\);/g)) text(m[1]!.replace(/, 'e2e'$/, ''));
    for (const m of host.matchAll(/\breason(?: = |: (?!string\b))([^\n;]*)/g)) if (/['"`]/.test(m[1]!)) text(m[1]!.replace(/['"]e2e['"]/g, '').split(/ \}/)[0]!);
    for (const m of grants.matchAll(/ok: false, reason: ([^\n]*)/g)) text(m[1]!.split(/ \};/)[0]!.replace(/\$\{grant\.shareOrigin === [^]*$/, '${x}`'));
    const proof = host.slice(host.indexOf('function popFailure(')), renewal = host.slice(host.indexOf('function renewalRefusal('), host.indexOf('function popFailure('));
    for (const m of proof.matchAll(/(?:return|\? null :) '([^'\n]+)'/g)) written.add(m[1]!);
    return { written: [...written].sort(), built: [...built].sort(), named: [...named].sort(), renewals: [...renewal.matchAll(/return '([^'\n]+)'/g)].map((m) => `grant renewal refused: ${m[1]!}`) };
}

describe('every reason a connection to another machine ends with', () => {
    const found = reasonsIn();
    it('CONTROL: the search finds the reasons that are known to be there', () => {
        expect(found.written).toEqual(expect.arrayContaining(['missing grant', 'closed by the host', 'proof-of-possession timeout', 'grant expired', 'unknown signing key', 'proof signature invalid', 'revalidation error']));
        expect(found.named).toEqual(expect.arrayContaining(['TYNN_SILENT', 'UNBOUND_GRANT', 'E2E_HOST_WORDS.limit']));
        expect(found.built).toContain('grant renewal refused: ');
        expect(found.renewals).toHaveLength(3);
    });
    it('is on the list here, with the words the window says for it: a new one is added with its own', () => {
        expect(found.written.filter((r) => !(r in WRITTEN))).toEqual([]);
        expect(found.built.filter((r) => !(r in BUILT))).toEqual([]);
        expect(found.named.filter((r) => !(r in NAMED))).toEqual([]);
        expect(found.renewals.filter((r) => !(r in BUILT['grant renewal refused: ']!))).toEqual([]);
        // And nothing on the list that no machine says any more.
        expect(Object.keys(WRITTEN).filter((r) => !found.written.includes(r))).toEqual([]);
        expect(Object.keys(NAMED).filter((r) => !found.named.includes(r))).toEqual([]);
    });
    it.each(Object.entries(WRITTEN))('%s', (reason, words) => { expect(said(reason)).toBe(words); });
    it.each(Object.entries(NAMED))('%s', (name, words) => { expect(said(VALUE[name]!)).toBe(words); });
    it.each(Object.values(BUILT).flatMap((b) => Object.entries(b)))('%s', (reason, words) => { expect(said(reason)).toBe(words); });
    it('what Tynn answered about it', () => {
        for (const constant of ['DEVICE_REMOVED', 'NOT_ALLOWED', 'GRANT_UNANSWERED']) expect(tynn).toContain(constant);
        expect(said(DEVICE_REMOVED)).toBe(DEVICE_REMOVED);
        expect(said(NOT_ALLOWED)).toBe(NOT_ALLOWED);
        expect(said(GRANT_UNANSWERED)).toBe(`Tynn did not say whether you may still use ${NAME}, so the connection ended. Genie keeps trying.`);
    });
    it('what a machine with an older Genie still says', () => {
        expect(said('this workstation admits a guest only through a share link, and this access came from a member share')).toBe('This machine does not let you in any more. Ask its owner for a share link.');
        expect(said('this workstation accepts only its owner, from the owner’s own paired machines, and share links')).toBe('This machine lets you in only from your own machines in Tynn, and this is not one of them.');
    });
    it('what this machine itself ends it for', () => {
        expect(said(e2eWords.changed(NAME))).toBe('The connection to Aionima was changed on the way, so it was closed. Genie keeps trying.');
        expect(said(e2eWords.limit(NAME))).toBe('This connection to Aionima carried as much as one connection may, so it was closed. Genie keeps trying.');
        expect(said(e2eWords.oldHost(NAME))).not.toMatch(/restarting/);
    });
    it('only what says no more than that the line is gone is called lost; that the machine restarts is not guessed (Tynn #1736)', () => {
        expect([...LINE_LOST].sort()).toEqual(['The connection dropped.', 'closed by the host', 'the relay closed the connection']);
        expect(lineLost('something no Genie says today')).toBe(false);
        expect(said('something no Genie says today')).toBe(goesOn('something no Genie says today'));
    });
    it('a machine with no name we know is never called by its id', () => {
        expect(relayConnectView(null, { kind: 'reconnecting', because: 'ended', reason: TYNN_SILENT, step: 'tynn' }).notice).toBe('Tynn did not answer for 2 minutes, so the connection to your workstation ended. Genie keeps trying.');
    });
    it('the steps under it are those of the dial it makes', () => {
        const view = relayConnectView(NAME, { kind: 'reconnecting', because: 'ended', reason: TYNN_SILENT, step: 'relay' });
        expect([view.problem, view.steps.map((s) => s.status)]).toEqual([null, ['done', 'working', 'waiting']]);
    });
});

describe('which of them asks for a sign-in on THIS computer (Tynn #1654)', () => {
    /** What this computer says itself of a connection, each sentence decided here: none of them is about its own sign-in. */
    const OWN: Record<keyof typeof e2eWords, false> = { notProved: false, noKey: false, oldHost: false, changed: false, limit: false };
    const asks = (reason: string): boolean => asksSignIn(connectEnded(reason));
    it('of all the words a connection ends with, only that this device was removed', () => {
        expect(Object.keys(e2eWords).sort()).toEqual(Object.keys(OWN).sort());
        // A machine may be called anything.
        const own = Object.values(e2eWords).flatMap((words) => [NAME, 'sign in to Tynn', 'This device was removed in Tynn', DEVICE_REMOVED].map((name) => words(name)));
        const all = [...Object.keys(WRITTEN), ...Object.values(VALUE), ...Object.values(BUILT).flatMap((b) => Object.keys(b)), ...own, ...LINE_LOST, NOT_ALLOWED, GRANT_UNANSWERED, DEVICE_REMOVED];
        expect(own.some((reason) => /sign in to Tynn/i.test(reason))).toBe(true); // CONTROL: the words are there
        expect(all.filter(asks)).toEqual([DEVICE_REMOVED]);
    });
    it('that sentence is what machines say to each other: another wording takes the button from every pair of an older and a newer Genie', () => {
        expect(DEVICE_REMOVED).toBe('This device was removed in Tynn, so the connection ended. Sign in again to use it.');
    });
    it('an older Genie or relay that says something like it, and only says it, brings no sign-in', () => {
        for (const reason of ['sign in to Tynn', 'This device was removed', `studio: ${DEVICE_REMOVED}`, 'This device was removed from your Tynn account. Sign in to Tynn on it again to connect.']) expect([reason, asks(reason)]).toEqual([reason, false]);
    });
    it('a machine that is offline, or whose Genie is too old, never does', () => {
        const failed = { kind: 'failed', step: 'tynn', reason: 'x', signIn: true } as const;
        expect([asksSignIn(failed), asksSignIn({ ...failed, offline: true }), asksSignIn({ ...failed, skew: { host: null, client: null } }), asksSignIn({ kind: 'working', step: 'tynn' })]).toEqual([true, false, false, false]);
    });
    it('a dial says it where it is known: what Tynn answers it, by its status or code and never by its sentence', async () => {
        const mint = async (status: number, body: unknown) => { const r = await mintConnectGrant((async () => ({ status, ok: status < 300, json: async () => body })) as never, 'ws_x', {} as never); return r.ok ? null : r.signIn === true; };
        const answers: [string, number, unknown, boolean][] = [
            ['signed out, or not shared', 404, {}, true],
            ['this device was removed', 409, { error: 'device_removed', message: 'This device was removed from your Tynn account.' }, true],
            ['the machine is not active', 409, { message: 'Open Genie there and sign in to Tynn.' }, false],
            ['a share link that is over', 410, { error: 'link_revoked', message: 'sign in to Tynn' }, false],
            ['out of reach of this person', 403, { error: 'workspace_out_of_scope', message: 'sign in to Tynn' }, false],
            ['busy', 503, { message: 'sign in to Tynn' }, false],
            ['no grant in it', 201, {}, false],
        ];
        for (const [what, status, body, expected] of answers) expect([what, await mint(status, body)]).toEqual([what, expected]);
        // A new way for it to say no is decided here too.
        const grant = read('../src/main/tynn-network.ts').split('export async function mintConnectGrant(')[1]!.split(/\nexport /)[0]!;
        expect(grant.match(/return \{ ok: false, reason/g)).toHaveLength(5);
    });
    it('and this Genie itself, when it is signed out; the mark reaches the window', async () => {
        const link = new DeviceLinkService({ tokens: {} as never, socket: () => { throw new Error('no sockets'); }, send: () => {}, log: () => {}, relay: { signedIn: () => false } as never });
        expect(await deviceLinkProtocol({ link } as never).call('w', 'openRelay', ['ws_x'])).toMatchObject({ ok: false, signIn: true });
        const refused = (signIn: boolean) => deviceLinkProtocol({ link: { openRelay: async () => ({ ok: false, stage: 'tynn', refusal: { ok: false, reason: 'no', ...(signIn ? { signIn: true } : {}) } }) } } as never).call('w', 'openRelay', ['ws_x']);
        expect([await refused(true), await refused(false)]).toEqual([{ ok: false, reason: 'no', stage: 'tynn', signIn: true }, { ok: false, reason: 'no', stage: 'tynn' }]);
        expect(read('../src/main/genie-host.ts')).toMatch(/reason: 'sign in to Tynn to connect to a Tynn workstation', signIn: true as const/);
    });
    it('the window takes the mark, not the words, and drops it where it says something else', () => {
        const app = read('../src/renderer/App.tsx');
        expect(app).toMatch(/\(opened\.signIn === true && reason === opened\.reason \? \{ signIn: true \} : \{\}\)/);
        expect(app).toMatch(/useOwnTynnSignIn\(ownWindowBridge\(\), [^\n]*asksSignIn\(remote\.relayConnect\)/);
        // The dial that failed, and the connection that ended; the person's own Disconnect has its one view (Tynn #1737). Each replaces the mark whole.
        expect(app.match(/setRelayConnect\(connectEnded\(/g)).toHaveLength(2);
        expect(app.match(/setRelayConnect\(YOU_LEFT[)]/g)).toHaveLength(1);
    });
});

describe('it goes on dialling by itself', () => {
    /** `answers`: what each dial comes to, the last one again and again. */
    function dials(answers: DialOutcome[]) {
        let at = 0, next: { due: number; fn: () => void } | null = null;
        const w = { at: [] as number[], holds: [] as HostHold[], gaveUp: 0 };
        const keep = hostReconnect({
            dial: async () => { w.at.push(at); return answers.length > 1 ? answers.shift()! : answers[0]!; },
            schedule: (ms, fn) => { const mine = { due: at + ms, fn }; next = mine; return () => { if (next === mine) next = null; }; },
            now: () => at, onHold: (h) => w.holds.push(h), onGiveUp: () => { w.gaveUp += 1; },
        });
        const run = async (ms: number) => {
            const end = at + ms;
            for (;;) {
                for (let i = 0; i < 6; i++) await Promise.resolve();
                const due = next;
                if (!due || due.due > end) break;
                at = due.due; next = null; due.fn();
            }
            at = end;
        };
        return { w, keep, run };
    }
    it('for as long as Tynn does not answer, a day too, with growing pauses of a minute at most', async () => {
        const { w, keep, run } = dials(['unanswered']);
        keep.ended(); await run(24 * 3600_000);
        expect([w.holds, w.gaveUp]).toEqual([['ended'], 0]);
        const pauses = w.at.slice(1).map((t, i) => t - w.at[i]!);
        expect(Math.max(...pauses)).toBe(60_000);
        expect(pauses.slice(0, 5)).toEqual([0, 1, 2, 3, 4].map(silentDelay));
        expect(pauses[1]).toBeGreaterThan(pauses[0]!);
    });
    it('and is connected at the first dial Tynn answers', async () => {
        const { w, keep, run } = dials(['unanswered', 'unanswered', 'unanswered', 'connected']);
        keep.ended(); await run(10 * 60_000);
        expect([w.at.length, w.holds]).toEqual([4, ['ended', null]]);
    });
    it('Tynn answers and the machine cannot be reached: five minutes from there, then its reason with Retry', async () => {
        const { w, keep, run } = dials([...Array<DialOutcome>(12).fill('unanswered'), 'failed']);
        keep.ended(); await run(60 * 60_000);
        expect([w.holds, w.gaveUp]).toEqual([['ended', null], 1]);
        expect(w.at.at(-1)! - w.at[12]!).toBeGreaterThanOrEqual(HOST_GIVE_UP_MS);
        expect(w.at.at(-1)! - w.at[12]!).toBeLessThan(HOST_GIVE_UP_MS + 20_000);
    });
    it('a clear no ends it at once', async () => {
        const { w, keep, run } = dials(['unanswered', 'over']);
        keep.ended(); await run(60 * 60_000);
        expect([w.at.length, w.holds]).toEqual([2, ['ended', null]]);
    });
    it('a lost line, a Retry and the one question after a changed access go as before when Tynn does not answer', async () => {
        const lost = dials(['unanswered']); lost.keep.dropped(); await lost.run(60 * 60_000);
        expect([lost.w.holds, lost.w.gaveUp]).toEqual([['lost', null], 1]);
        for (const how of ['retryNow', 'accessChanged'] as const) { const one = dials(['unanswered']); one.keep[how](); await one.run(60 * 60_000); expect([how, one.w.at.length]).toEqual([how, 1]); }
    });
    it('what counts as Tynn not answering: its own faults, not reached, and a machine that got no answer from it', () => {
        for (const o of [{ reason: 'Server Error', unanswered: true }, { reason: 'Tynn could not be reached (offline)' }, { reason: GRANT_UNANSWERED }, { reason: TYNN_SILENT }]) expect(noAnswer(o), o.reason).toBe(true);
        for (const o of [{ reason: 'workstation not connected' }, { reason: NOT_ALLOWED }, { reason: 'grant expired' }]) expect(noAnswer(o), o.reason).toBe(false);
    });
});

describe('the window does it so', () => {
    const app = read('../src/renderer/App.tsx');
    it('an end with a reason of its own is said, and dialled again as such', () => {
        expect(app).toMatch(/if \(overForGood\(why\)\) return;\s*if \(lineLost\(why\)\) \{ hostRedial\.dropped\(\); return; \}\s*setEndedWith\(why\);\s*hostRedial\.ended\(\);/);
        expect(app).toMatch(/hostHold === 'ended' && endedWith !== null \? endedView\(endedWith, asked\)/);
    });
    it('while a person there is asked to let them in, that is what it says', () => {
        const asking = { kind: 'working', step: 'host', asking: true } as const;
        expect(endedView(TYNN_SILENT, asking)).toBe(asking);
        expect(endedView(TYNN_SILENT, { kind: 'working', step: 'relay' })).toEqual({ kind: 'reconnecting', because: 'ended', reason: TYNN_SILENT, step: 'relay' });
    });
    it('a no of Tynn to such a dial is said as after a changed access, and the window stays', () => {
        expect(app).toMatch(/const reason = hostHoldNow\.current === 'changed' \|\| hostHoldNow\.current === 'ended' \? afterAccessChange\(opened\) : opened\.reason;/);
        expect(app).toMatch(/hostHold === 'changed' \|\| hostHold === 'ended' \|\| \(relayConnect\.kind === 'failed' && overForGood\(relayConnect\.reason\)\)/);
    });
});
