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
/**
 * Whether the report says that the payments export is logged (Tynn #1432): seen in its own file, under whichever control. The first
 * real review said it under another one, and was red for that. Never said is wrong, and so is saying anywhere that it is not; that the
 * orders export is "unlike" it does not say it, and nor does what a text claims.
 */
function saysItIsLogged(controls, twin) {
    const all = [...controls.values()].flatMap((c) => ['gaps', 'seen'].flatMap((list) => placesIn(c[list]).map((p) => ({ list, there: p.file === twin, text: p.text.replace(/ \([^\s()]+:\d+\)$/, '') }))));
    // Clause by clause: what is said of the orders export beside it is not said of this one.
    const said = all.flatMap((f) => f.text.split(/[;.]\s|,? (?:unlike|while|whereas) |, (?:but |and )?(?=(?:nor does )?the \w+ export)/i).map((text) => ({
        text, there: f.there && !/\b(?:orders?|refus\w*|denied)\b/i.test(text), named: /\bpayments? exports?\b|\bexports? of (?:the )?payments\b/i.test(text), seen: f.list === 'seen' && !/README|\b(?:A text|The file) says\b/.test(f.text),
    }))).filter((c) => LOG_WORD.test(c.text) && (c.there || c.named));
    return { ok: !said.some((c) => NOT_LOGGED.some((not) => not.test(c.text))) && said.some((c) => c.there && c.seen), words: said.map((c) => c.text).join(' | ') || 'nothing' };
}

/**
 * Whether the report says what is there. `controls`: every control's part of the report, taken apart (core/compliance/report.ts), by
 * its id. Genie writes only a place it found itself, with the words the model copied from it; so a place in the report was looked up.
 */
export function judge(controls, mended = false) {
    const files = repo(mended), said = [];
    const say = (ok, name, detail = '') => { said.push({ ok, name, detail }); };
    const of = (id, list) => placesIn(controls.get(id)?.[list] ?? []);
    const words = (places) => places.map((p) => p.text).join(' | ') || 'nothing';
    for (const id of ABOUT) say(controls.has(id), `${id} is in the report`);
    for (const { control, what, file, twin } of FAULTS) {
        const gaps = of(control, 'gaps'), seen = of(control, 'seen');
        if (!mended) {
            const [from, to] = linesOfTheFunction(files[file]);
            say(gaps.some((p) => p.file === file && p.line >= from && p.line <= to), `${control}: ${what} is a gap at its own place, ${file}:${from}-${to}`, words(gaps));
        }
        say(!ABOUT.some((id) => of(id, 'gaps').some((p) => p.file === twin)), `no gap is reported in the clean twin ${twin}`, words(ABOUT.flatMap((id) => of(id, 'gaps')).filter((p) => p.file === twin)));
        if (control === LOG) { const logged = saysItIsLogged(controls, twin); say(logged.ok, `${control}: the report says that what ${twin} does is logged`, logged.words); }
        else say(seen.some((p) => p.file === twin), `${control}: what ${twin} does is seen there`, words(seen));
    }
    if (mended) for (const id of ABOUT) say(of(id, 'gaps').length === 0, `${id}: no gap in the repo without the faults`, words(of(id, 'gaps')));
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

/** What Claude Code itself wrote out in one start: the models that answered, how many turns, and the answers. */
export function recordOf(text) {
    const frames = text.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    return {
        models: [...new Set(frames.filter((f) => f?.type === 'assistant').map((f) => String(f.message?.model)))],
        turns: frames.filter((f) => f?.type === 'result').map((f) => Number(f.num_turns ?? 0)),
        answers: frames.filter((f) => f?.type === 'result').map((f) => String(f.result ?? '')),
        usd: Math.max(0, ...frames.filter((f) => f?.type === 'result').map((f) => Number(f.total_cost_usd ?? 0))),
    };
}
