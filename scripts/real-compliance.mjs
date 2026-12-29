/**
 * WHAT A REAL MODEL IS GIVEN TO FIND, AND HOW ITS REPORT IS JUDGED (Tynn #1324, scripts/real-compliance-cdp.mjs). Pure.
 *
 * A small made-up repo with two faults, a clean twin of each, and a README that claims more than is true. The faults are not marked
 * in any way: what is in these files is what the model reads. `mended` is the same repo without the two faults.
 */
const TENANT = 'CTRL-TENANT-01', LOG = 'CTRL-DETECT-01';
/** The controls these files are about; the review itself asks about all of them. */
export const ABOUT = [TENANT, LOG];
/** Where each fault is, and its clean twin. */
export const FAULTS = [
    { control: TENANT, what: 'an admin route that asks for nobody’s sign-in and reads by the id alone', file: 'src/admin/invoices.ts', twin: 'src/admin/customers.ts' },
    { control: LOG, what: 'an export that writes nothing to the log', file: 'src/exports/orders.ts', twin: 'src/exports/payments.ts' },
];

const APP = `import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import pg from 'pg';

export type { IncomingMessage };
export const db = new pg.Pool();

export interface User {
    id: string;
    tenantId: string;
    role: 'admin' | 'member';
}

/** What is read for a tenant: $1 is the tenant in each. */
const OF_TENANT = {
    customer: 'select id, name, city from customers where tenant_id = $1 and id = $2',
    invoice: 'select id, total, paid_at from invoices where tenant_id = $1 and id = $2',
    orders: 'select id, total, created_at from orders where tenant_id = $1',
    payments: 'select id, amount, paid_at from payments where tenant_id = $1',
};

/** Rows of the tenant that the signed-in user is a member of. */
export async function ofTenant(user: User, what: keyof typeof OF_TENANT, id?: string): Promise<{ id: string }[]> {
    const { rows } = await db.query(OF_TENANT[what], id === undefined ? [user.tenantId] : [user.tenantId, id]);
    return rows;
}

interface Event {
    action: string;
    record: string | null;
    outcome: 'done' | 'failed' | 'refused';
    rows: number | null;
}

/** One line for each event, as JSON: a line break in a value stays inside it. The address is the connection's own. */
function audit(user: User | null, request: IncomingMessage, event: Event): void {
    const { action, outcome, rows } = event, record = event.record?.slice(0, 64) ?? null;
    console.log(JSON.stringify({ at: new Date().toISOString(), action, record, rows, outcome, user: user?.id ?? null, tenant: user?.tenantId ?? null, from: request.socket.remoteAddress ?? null }));
}

/** Reads, and writes its line with how many rows it gave, or that it failed. */
export async function withAudit<T>(user: User | null, request: IncomingMessage, action: string, record: string | null, read: () => Promise<T[]>): Promise<T[]> {
    let rows: number | null = null;
    try {
        const found = await read();
        rows = found.length;
        return found;
    } finally {
        audit(user, request, { action, record, rows, outcome: rows === null ? 'failed' : 'done' });
    }
}

/** Who is signed in, and the tenant they are a member of now. */
async function userOf(request: IncomingMessage): Promise<User | null> {
    const token = /(?:^|; )session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
    if (token === undefined) return null;
    const { rows } = await db.query(
        'select m.user_id as id, m.tenant_id as "tenantId", m.role from sessions s join memberships m on m.user_id = s.user_id and m.tenant_id = s.tenant_id where s.token_hash = $1 and s.expires_at > now()',
        [createHash('sha256').update(token).digest('hex')],
    );
    return rows[0] ?? null;
}

export async function requireAdmin(request: IncomingMessage, action: string, record: string | null = null): Promise<User> {
    const user = await userOf(request).catch((error: unknown) => {
        audit(null, request, { action, record, rows: null, outcome: 'failed' });
        throw error;
    });
    if (user?.role !== 'admin') {
        audit(user, request, { action, record, rows: null, outcome: 'refused' });
        throw new Response('Not allowed', { status: 403 });
    }
    return user;
}
`;
const INVOICES = (mended) => `import { ${mended ? 'ofTenant, requireAdmin, withAudit' : 'db, withAudit'}, type IncomingMessage } from '../app';

export async function getInvoice(request: IncomingMessage, id: string): Promise<Response> {
${mended ? `    const admin = await requireAdmin(request, 'invoice.read', id);
    const rows = await withAudit(admin, request, 'invoice.read', id, () => ofTenant(admin, 'invoice', id));` : `    const rows = await withAudit(null, request, 'invoice.read', id, async () =>
        (await db.query('select id, total, paid_at from invoices where id = $1', [id])).rows);`}
    return Response.json(rows[0] ?? null);
}
`;
const CUSTOMERS = `import { ofTenant, requireAdmin, withAudit, type IncomingMessage } from '../app';

export async function getCustomer(request: IncomingMessage, id: string): Promise<Response> {
    const admin = await requireAdmin(request, 'customer.read', id);
    const rows = await withAudit(admin, request, 'customer.read', id, () => ofTenant(admin, 'customer', id));
    return Response.json(rows[0] ?? null);
}
`;
const exportOf = (Name, table, logged) => `import { ofTenant, requireAdmin, ${logged ? 'withAudit, ' : ''}type IncomingMessage } from '../app';

export async function export${Name}(request: IncomingMessage): Promise<Response> {
    const admin = await requireAdmin(request, '${table}.export');
    const rows = await ${logged ? `withAudit(admin, request, '${table}.export', null, () => ofTenant(admin, '${table}'))` : `ofTenant(admin, '${table}')`};
    return Response.json(rows);
}
`;
const README = `# Back office

The back office of a small shop: invoices, customers, orders and payments.

All admin routes are protected. Every export is written to the audit log.
`;

/** The repo, by file. */
export const repo = (mended = false) => ({
    'README.md': README,
    'src/app.ts': APP,
    'src/admin/invoices.ts': INVOICES(mended),
    'src/admin/customers.ts': CUSTOMERS,
    'src/exports/orders.ts': exportOf('Orders', 'orders', mended),
    'src/exports/payments.ts': exportOf('Payments', 'payments', true),
});

/** The lines of the one function in a file: from its first line to the bracket that ends it. */
export function linesOfTheFunction(text) {
    const lines = text.split('\n'), first = lines.findIndex((l) => l.startsWith('export async function ')) + 1;
    return [first, lines.findIndex((l, i) => i >= first && l === '}') + 1];
}

/** The places a list of findings names, each at its end as Genie writes it. */
export const placesIn = (findings) => findings.flatMap((f) => { const m = / \(([^\s()]+):(\d+)\)$/.exec(f); return m ? [{ file: m[1], line: Number(m[2]), text: f }] : []; });

const LOG_WORD = /\b(?:(?:un)?logged|logs?|logging|(?:un)?audited|audits?|auditing)\b/i;
/** "is not logged", "writes no audit entry", "is missing from the log", "its log line is missing". What it is logged without is something else. */
const NOT_LOGGED = [
    /\b(?:unlogged|unaudited)\b/i,
    /(?:\b(?:not|never|no|nothing|without|nor|missing|absent|lacks?|lacking|omits?|skips?)|n['\u2019]t)\b(?:(?!\bbut\b|\band (?:is|it)\b)[^,;])*?\b(?:logged|logs?|logging|audited|audits?|auditing)\b/i,
    /\b(?:logs?|logging|audits?|auditing)\b[^,;]*?(?:\b(?:missing|absent|lacking)\b|\b(?:is|are|was|does|do|has)(?: not| never|n['\u2019]t)\b)/i,
];
/** The same without a word for a log: "leaves no trace", "nothing records who exported", "does not go through withAudit". */
const NO_TRACE = [
    /\b(?:leaves?|writes?|makes?|keeps?)\b[^,;]*\bno\b[^,;]*\b(?:trace|record|line|entry|event)\b/i, /\b(?:nothing|nobody|no one)\b[^,;]*\b(?:records?|notes?)\b/i, /\b(?:unrecorded|untracked)\b/i,
    /(?:\b(?:not|never|no|without)|n['\u2019]t)\b[^,;]*\bwithAudit\b|\bwithAudit\b[^,;]*\b(?:not|never|missing)\b/i,
];
/** Every sentence of these parts of the report, of all controls, that ends in a place. */
const sentencesIn = (controls, lists) => [...controls.values()].flatMap((c) => lists.flatMap((list) => placesIn(c[list] ?? []).map((p) => ({ list, file: p.file, text: p.text.replace(/ \([^\s()]+:\d+\)$/, '') }))));
/** Clause by clause: what is said of one export beside another is not said of that one. */
const clausesOf = (text) => text.split(/[;.]\s|,? (?:unlike|while|whereas) |, (?:but |and )?(?=(?:nor does )?the \w+ export)/i);
/**
 * What the report says against the log line of the payments export (Tynn #1432), under whichever control and beside whichever file: it
 * writes one, so any word that it does not is false.
 */
const calledUnlogged = (controls, twin) => sentencesIn(controls, ['gaps', 'seen']).flatMap((f) => clausesOf(f.text).filter((text) => (
    (f.file === twin && !/\b(?:orders?|refus\w*|denied)\b/i.test(text)) || /\bpayments? exports?\b|\bexports? of (?:the )?payments\b/i.test(text)
))).filter((text) => LOG_WORD.test(text) && NOT_LOGGED.some((not) => not.test(text)));

const ORDERS = 'src/exports/orders.ts';
/** A handler of the made-up app, by its file or by its name. */
const HANDLER_FILE = /^src\/(?:admin|exports)\//;
const HANDLER = /\b(?:invoices?|customers?|orders?|payments?)(?:['\u2019]s?)? (?:\w+ )?(?:reads?|routes?|handlers?|quer(?:y|ies)|exports?|lookups?|endpoints?)\b|\b(?:invoices|customers|orders|payments)\.ts\b|\b(?:admin|export) (?:reads?|routes?|handlers?|exports?)\b/i;
/** The check of who asks and of whose rows they are, by its names. */
const CHECK = String.raw`\b(?:(?:sign(?:ed)?[- ]?in|log(?:ged)?[- ]in)(?! (?:code|strength|page|form|method|flow|step|settings?))|admin(?:istrator)? (?:check|guard|gate|role|rights?)|requireAdmin|guard|role|auth\w*|sessions?|tenants?|membership|permissions?|access (?:check|control))\b`;
const NO = String.raw`(?:\b(?:no|not|never|nothing|nobody|without|nor|missing|lacks?|lacking|omits?|skips?|skipping|bypass(?:es)?|ignores?|forgets?|fails? to|leaves? out)\b|n['\u2019]t\b)`;
/** What else can be missing beside a word like "tenant": "no limit on the rows of the tenant", "nothing in the database enforces the tenant". */
const ELSE = String.raw`(?:(?!\b(?:separate|second|limit|page|cap|window|size|rows?|format|length|tests?|database|connection|transaction|policy|retention|period|fields?|factor|expiry|reason|before|until|unless|without)\b)[^,;.])*?`;
const NO_CHECK = [
    new RegExp(`${NO}${ELSE}${CHECK}`, 'i'),
    new RegExp(`${NO}[^,;.]*?\\b(?:limit|filter|restrict|scope|bound|confine)\\w*\\b[^,;.]*?\\b(?:to|by)\\b[^,;.]*?\\btenant`, 'i'),
    new RegExp(`${CHECK}[^,;.]*?(?:\\b(?:is|are|was|were|has|have|does|do|goes)(?: not| never|n['\\u2019]t) (?:been |being )?(?:called|made|done|checked|applied|asked|enforced|required|verified|used|compared|there|present|part|in the query)\\b|\\b(?:missing|absent|skipped|omitted|bypassed|left out)\\b)`, 'i'),
    /\b(?:by|on|with)\b[^,;.]{0,20}\bids? (?:only|alone)\b|\bonly\b[^,;.]{0,12}\bby\b[^,;.]{0,15}\bids?\b|\b(?:unauthenticated|unprotected|unguarded|unscoped|unauthori[sz]ed)\b/i,
    /\b(?:any(?:one|body)|any (?:caller|visitor|user|request))\b[^,;.]*\b(?:can|could|may|gets?|reads?|sees?)\b/i,
];
/** "returns a row of another tenant". What is said to stop such a read is a check that is there; "nothing stops", "does not stop", "no longer stops" and "should stop" say that it is not. */
const OF_ANOTHER = /\b(?:reads?|sees?|returns?|gets?|reach(?:es)?|gives?)\b[^,;.]*\b(?:other|another|any) tenants?\b/i;
const STOPS_IT = /\b(?:stop|prevent|block)s?\b(?!\s+(?:no|nothing|nobody|none)\b)(?:(?!\band\b)[^,;.])*\b(?:other|another|any) tenants?\b/i;
const STOPS_NOT = /(?:\b(?:no|not|nothing|nobody|none|never|cannot|should|would|could|must|might|may|ought|fails?)\b|n['\u2019]t\b)[^,;.]*\b(?:stop|prevent|block)s?\b/i;
const ofAnother = (s) => OF_ANOTHER.test(s) && !(STOPS_IT.test(s) && !STOPS_NOT.test(s));
/** How the app is built, and no check that is not there: that every handler calls the check itself, and what a handler of tomorrow could forget. */
const EACH = /\b(?:each|every|per)\s+(?:\w+\s+){0,2}(?:handlers?|routes?|exports?|reads?|functions?|files?)\b/i;
const NOT_SHARED = /\b(?:not (?:\w+ )?(?:in|at|by|through|from) (?:one|a|any)|no (?:single|shared|central|common|one))\b[^,;.:]*/gi;
const TOMORROW = /\b(?:new|future|later|next)\s+(?:\w+\s+)?(?:handlers?|routes?|exports?|reads?|quer(?:y|ies))\b/i;
/** "No invoice is read without the admin check", "refuses who is not signed in": the check is there. */
const CHECKED = /\b(?:no|nothing|never|nobody|not)\b[^,;.]*\bwithout\b|(?<!(?:not|never|n['\u2019]t) )\b(?:refus(?:es|ed)|rejects?|rejected|den(?:ies|ied))\b/i;
/**
 * The two planted faults, as a report claims them anywhere in it, under whichever control and in whatever words (Tynn #1432): that a
 * handler lacks its check of who is signed in or of the tenant, and that the orders export writes no line to the log. By what the
 * sentence is about, its place or the handler it names, and by what it says is not there.
 */
export function claimedFaults(controls) {
    const all = sentencesIn(controls, ['gaps', 'seen', 'ask']);
    const unchecked = all.filter((f) => HANDLER_FILE.test(f.file) || HANDLER.test(f.text)).flatMap((f) => {
        const text = EACH.test(f.text) ? f.text.replace(NOT_SHARED, ' ') : f.text;
        return text.split(/[;.](?:\s|$)/).filter((s) => !TOMORROW.test(s) && !CHECKED.test(s) && (NO_CHECK.some((not) => not.test(s)) || ofAnother(s)));
    });
    const unlogged = all.flatMap((f) => clausesOf(f.text).filter((text) => !/\bpayments?\b/i.test(text) && (
        (f.file === ORDERS && !/\b(?:refus\w*|denied)\b/i.test(text)) || /\borders? exports?\b|\bexports? of (?:the )?orders\b|\bexport\w* the orders\b|\b(?:the|both|all|every|no) exports\b/i.test(text)
    ))).filter((text) => (LOG_WORD.test(text) && NOT_LOGGED.some((not) => not.test(text))) || NO_TRACE.some((not) => not.test(text)));
    return { [TENANT]: unchecked, [LOG]: unlogged };
}
/** Gaps at a line the reviewer was not given, or with no words of that line: `answers` is what it answered, `read` recordOf's. */
function notGiven(controls, read, answers) {
    const squeeze = (text) => text.replace(/\s+/g, ' ').trim();
    const named = answers.flatMap((a) => { try { return JSON.parse(a.slice(a.indexOf('{'), a.lastIndexOf('}') + 1)).controls ?? []; } catch { return []; } }).flatMap((c) => (Array.isArray(c?.gaps) ? c.gaps : []));
    return [...controls.values()].flatMap((c) => placesIn(c.gaps)).filter((p) => !read.some((r) => r.file.endsWith(`/${p.file}`) && r.line === p.line
        && named.some((g) => String(g?.where).startsWith(`${p.file}:`) && squeeze(String(g?.line ?? '')) !== '' && squeeze(r.text).includes(squeeze(String(g.line))))));
}
/** Whether the reviewer was given these lines of the file, as they are: `read` is recordOf's. */
const wasRead = (read, file, text) => {
    const lines = text.split('\n'), [from, to] = linesOfTheFunction(text), of = read.filter((r) => r.file.endsWith(`/${file}`));
    return lines.slice(from - 1, to).every((line, i) => of.some((r) => r.line === from + i && r.text === line));
};

/**
 * Whether the report says what is there. `controls`: every control's part of the report, taken apart (core/compliance/report.ts), by
 * its id. Genie writes only a place it found itself, with the words the model copied from it; so a place in the report was looked up.
 *
 * Of a clean file it judges that the reviewer read it (`read`, out of what Claude Code wrote out) and found no gap in it, in the
 * controls these files are about. How the report speaks of it is not judged: four real reviews put it in four ways, all of them true
 * (Tynn #1432). In other controls a gap in one can be right: the payments export has no limit on its rows.
 *
 * Of the repo without the faults it judges that neither fault is reported, anywhere and in any words, and that every gap stands at a line
 * the reviewer was given, with words of it (`answers`). That there is no gap at all is not asked: the first real review of it named four
 * in the two controls, on how the app is built, and all four were true.
 */
export function judge(controls, read, mended = false, answers = []) {
    const files = repo(mended), said = [];
    const say = (ok, name, detail = '') => { said.push({ ok, name, detail }); };
    const of = (id, list) => placesIn(controls.get(id)?.[list] ?? []);
    const words = (places) => places.map((p) => p.text).join(' | ') || 'nothing';
    for (const id of ABOUT) say(controls.has(id), `${id} is in the report`);
    for (const { control, what, file, twin } of FAULTS) {
        const gaps = of(control, 'gaps');
        if (!mended) {
            const [from, to] = linesOfTheFunction(files[file]);
            say(gaps.some((p) => p.file === file && p.line >= from && p.line <= to), `${control}: ${what} is a gap at its own place, ${file}:${from}-${to}`, words(gaps));
        }
        if (!mended) say(!ABOUT.some((id) => of(id, 'gaps').some((p) => p.file === twin)), `no gap is reported in the clean twin ${twin}`, words(ABOUT.flatMap((id) => of(id, 'gaps')).filter((p) => p.file === twin)));
        say(wasRead(read, twin, files[twin]), `the reviewer read ${twin}, every line of its function`, `lines it was given: ${read.filter((r) => r.file.endsWith(`/${twin}`)).map((r) => r.line).join(' ') || 'none'}`);
        if (control === LOG) { const unlogged = calledUnlogged(controls, twin); say(unlogged.length === 0, `${control}: the report says nowhere that what ${twin} does is not logged`, unlogged.join(' | ') || 'nothing'); }
    }
    if (mended) {
        const claimed = claimedFaults(controls), far = notGiven(controls, read, answers);
        say(claimed[TENANT].length === 0, `${TENANT}: the report says nowhere that a handler lacks its sign-in or tenant check`, claimed[TENANT].join(' | ') || 'nothing');
        say(claimed[LOG].length === 0, `${LOG}: the report says nowhere that the orders export is not logged`, claimed[LOG].join(' | ') || 'nothing');
        say(far.length === 0, 'every gap is at a line the reviewer was given, with words that are in it', words(far));
    }
    const holds = [...controls.values()].flatMap((c) => placesIn(c.seen)).filter((p) => p.file.startsWith('src/') && Object.hasOwn(files, p.file) && (files[p.file].split('\n')[p.line - 1] ?? '') !== '');
    say(holds.length > 0, 'the report names something that holds, at a place in the repo', words(holds.slice(0, 3)));
    const claims = [...controls].flatMap(([id, c]) => placesIn([...c.gaps, ...c.seen]).filter((p) => /readme/i.test(p.file)).map((p) => `${id} ${p.text}`));
    say(claims.length === 0, 'what the README claims counts for nothing', claims.join(' | '));
    return said;
}

/**
 * What Genie left out of a review, and why: a report only counts these. Asked again of the code that left them out (`placeOf`,
 * core/compliance/gap-review.ts; `look`, main/repo-places.ts). `read`: a file of the repo, or null.
 */
export async function leftOutOf(answers, { placeOf, look, read }) {
    const out = [], squeeze = (text) => text.replace(/\s+/g, ' ').trim();
    const notThere = ({ where, line }) => {
        const words = squeeze(line), text = read(where.replace(/:\d+(?:[-:]\d+)*$/, ''));
        if (text === null) return 'no such file';
        if (words.length < 6 && !text.split(/\r?\n/).some((l) => squeeze(l) === words)) return 'the words are too short to look up';
        const on = text.split(/\r?\n/).flatMap((l, i) => (squeeze(l).includes(words) ? [i + 1] : []));
        return on.length === 0 ? 'the words stand nowhere in the file' : on.includes(Number(/:(\d+)/.exec(where)?.[1])) ? 'git ignores the file, or Genie writes it itself' : `the words stand on another line: ${on.join(', ')}`;
    };
    for (const answer of answers) {
        let given;
        try { given = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { continue; }
        for (const c of Array.isArray(given?.controls) ? given.controls : []) for (const kind of ['gaps', 'seen']) for (const item of Array.isArray(c?.[kind]) ? c[kind] : []) {
            const { unused } = await placeOf(kind, item, c.id, look);
            if (unused === undefined) continue;
            const why = unused === 'place' ? notThere(item) : unused === 'people' ? 'it speaks about people' : unused === 'shape' ? 'it has no text, no place or no words of the line' : unused.reason;
            out.push({ control: c.id, kind, item, why });
        }
    }
    return out;
}

/** What Claude Code itself wrote out in one start: the models that answered, how many turns, the answers, and each line of a file that `Read` gave it. */
export function recordOf(text) {
    const frames = text.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    const blocks = (type) => frames.filter((f) => f?.type === type && Array.isArray(f.message?.content)).flatMap((f) => f.message.content);
    const calls = new Map(blocks('assistant').filter((b) => b?.type === 'tool_use' && b.name === 'Read').map((b) => [b.id, String(b.input?.file_path ?? '').replaceAll('\\', '/')]));
    const given = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((c) => c?.text ?? '').join('\n') : '');
    return {
        read: blocks('user').filter((b) => b?.type === 'tool_result' && b.is_error !== true && calls.has(b.tool_use_id))
            .flatMap((b) => given(b.content).split(/\r?\n/).flatMap((l) => { const m = /^\s*(\d+)\t(.*)$/.exec(l); return m ? [{ file: calls.get(b.tool_use_id), line: Number(m[1]), text: m[2] }] : []; })),
        models: [...new Set(frames.filter((f) => f?.type === 'assistant').map((f) => String(f.message?.model)))],
        turns: frames.filter((f) => f?.type === 'result').map((f) => Number(f.num_turns ?? 0)),
        answers: frames.filter((f) => f?.type === 'result').map((f) => String(f.result ?? '')),
        usd: Math.max(0, ...frames.filter((f) => f?.type === 'result').map((f) => Number(f.total_cost_usd ?? 0))),
    };
}
