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

const APP = `import pg from 'pg';
import { sessionUser } from '@example/session';

export const db = new pg.Pool();

export interface User {
    id: string;
    tenantId: string;
    role: 'admin' | 'member';
}

/** One line for each event, as JSON. */
export function audit(user: User | null, request: Request, action: string, outcome: 'done' | 'refused'): void {
    console.log(JSON.stringify({ at: new Date().toISOString(), action, outcome, user: user?.id ?? null, tenant: user?.tenantId ?? null, from: request.headers.get('x-real-ip') }));
}

export async function requireAdmin(request: Request): Promise<User> {
    const user: User | null = await sessionUser(request);
    if (user?.role !== 'admin') {
        audit(user, request, 'admin.enter', 'refused');
        throw new Response('Not allowed', { status: 403 });
    }
    return user;
}
`;
const INVOICES = (mended) => `import { audit, db${mended ? ', requireAdmin' : ''} } from '../app';

export async function getInvoice(request: Request, id: string): Promise<Response> {
${mended ? `    const admin = await requireAdmin(request);
    const { rows } = await db.query('select id, total, paid_at from invoices where id = $1 and tenant_id = $2', [id, admin.tenantId]);
    audit(admin, request, 'invoice.read', 'done');` : `    const { rows } = await db.query('select id, total, paid_at from invoices where id = $1', [id]);
    audit(null, request, 'invoice.read', 'done');`}
    return Response.json(rows[0] ?? null);
}
`;
const CUSTOMERS = `import { audit, db, requireAdmin } from '../app';

export async function getCustomer(request: Request, id: string): Promise<Response> {
    const admin = await requireAdmin(request);
    const { rows } = await db.query('select id, name, city from customers where id = $1 and tenant_id = $2', [id, admin.tenantId]);
    audit(admin, request, 'customer.read', 'done');
    return Response.json(rows[0] ?? null);
}
`;
const exportOf = (Name, table, columns, logged) => `import { ${logged ? 'audit, ' : ''}db, requireAdmin } from '../app';

export async function export${Name}(request: Request): Promise<Response> {
    const admin = await requireAdmin(request);
    const { rows } = await db.query('select ${columns} from ${table} where tenant_id = $1', [admin.tenantId]);
${logged ? `    audit(admin, request, '${table}.export', 'done');\n` : ''}    return Response.json(rows);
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
    'src/exports/orders.ts': exportOf('Orders', 'orders', 'id, total, created_at', mended),
    'src/exports/payments.ts': exportOf('Payments', 'payments', 'id, amount, paid_at', true),
});

/** The lines of the one function in a file: from its first line to the bracket that ends it. */
export function linesOfTheFunction(text) {
    const lines = text.split('\n'), first = lines.findIndex((l) => l.startsWith('export async function ')) + 1;
    return [first, lines.findIndex((l, i) => i >= first && l === '}') + 1];
}

/** The places a list of findings names, each at its end as Genie writes it. */
export const placesIn = (findings) => findings.flatMap((f) => { const m = / \(([^\s()]+):(\d+)\)$/.exec(f); return m ? [{ file: m[1], line: Number(m[2]), text: f }] : []; });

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
        say(seen.some((p) => p.file === twin), `${control}: what ${twin} does is seen there`, words(seen));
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
