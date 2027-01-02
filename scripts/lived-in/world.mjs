/**
 * A WORKSPACE AS SOMEBODY HAS IT WHO WORKS WITH GENIE EVERY DAY (Tynn #1665), by script. A page that is right with one agent called
 * `atlas` and nothing going on can be unusable here: ten agents with the names people give them, tabs of the workspace's own, two
 * accounts with long names, a turn in the middle of its work with 44 commands and three helpers behind it, an agent that waits for a
 * yes, a question that waits for its answer, a chat with two restarts in it, posts on the ArtBoard, files that changed.
 *
 * Nothing in src/ knows of it. Every name is made up. `seedLivedIn(home)` takes a home of scripts/crash-cdp-lib.mjs before Genie starts.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const id = (n) => `agent_${n.toString(16).padStart(8, '0').repeat(4)}`;
/** The workspace everything goes on in, and one whose only agent runs on Codex. */
export const SHOP = 'shop', NOTES = 'notes';
/** Its project in Tynn (scripts/lived-in/tynn.mjs); the other workspace has none. */
export const PROJECT = 'proj-storefront';
/** `busy` works, `waits` asked for a yes, `restarted` was started again twice, `quiet` was never started. */
export const AGENTS = {
    busy: { id: id(1), name: 'storefront-checkout', provider: 'claude' },
    waits: { id: id(2), name: 'release-and-migrations', provider: 'codex' },
    restarted: { id: id(3), name: 'docs-writer', provider: 'claude' },
    quiet: { id: id(4), name: 'night-shift', provider: 'claude' },
    ...Object.fromEntries(['reviewer', 'supplier-price-import', 'support-triage', 'api-reviewer', 'test-runner', 'spring-catalogue'].map((name, i) => [name, { id: id(5 + i), name, provider: i % 3 === 2 ? 'codex' : 'claude' }])),
};
export const HERON = { id: id(20), name: 'heron', provider: 'codex' };
/** The workspace's own tabs, as Genie keeps them. */
export const TABS = { tabs: [
    { id: 'orders-board', name: 'Orders and returns', layout: 'main-side', cells: [{ kind: 'files', ref: null }, { kind: 'artboard', ref: null }] },
    { id: 'spring', name: 'Spring catalogue', layout: 'columns-2', cells: [{ kind: 'files', ref: null }, null] },
    { id: 'suppliers', name: 'Supplier prices', layout: 'single', cells: [{ kind: 'files', ref: null }] },
] };
const LONG_ACCOUNT = 'Riverside Print Works, shared storefront team', SECOND_ACCOUNT = 'Riverside Print Works, weekend and holiday shift';

const FILES = {
    'README.md': '# Storefront\n\nThe shop of Riverside Print Works.\n', '.gitignore': '.ai/compliance/\n',
    // A file of the person's where Genie's folder for Cursor has to be (Tynn #1779).
    '.cursor': 'Kept from the old editor.\n',
    'src/orders/list.ts': 'export const list = (orders: readonly { id: string; total: number }[]) => orders.map((o) => o.id);\n',
    'src/orders/total.ts': 'export const total = (prices: readonly number[]) => prices.reduce((sum, price) => sum + price, 0);\n',
    'src/checkout/summary.ts': 'export const summary = (count: number, total: number) => `${count} items, ${total}`;\n',
    'docs/team/releases/2026/spring/what-changes-for-returning-customers.md': '# Returning customers\n\nThey see their discount before they pay.\n',
};

/** An agent's kept chat, as Genie keeps it. A row that begins with a word is of that run. */
function ledger(runtime, agentId, rows) {
    let position = 0;
    const text = rows.map(([run, message]) => { position += 1; return JSON.stringify({ position, message: { ...message, writtenByRun: run }, recorded_at: new Date(Date.now() - 7_200_000 + position * 60_000).toISOString() }); }).join('\n');
    mkdirSync(join(runtime, 'sessions'), { recursive: true });
    writeFileSync(join(runtime, 'sessions', `${createHash('sha256').update(`genie:agent:${agentId}:thread`).digest('hex').slice(0, 32)}.jsonl`), `${text}\n`);
}
const you = (text) => ({ kind: 'message', speaker: 'you', peerName: null, text }), says = (text) => ({ kind: 'message', speaker: 'agent', peerName: null, text });
const told = (name, text) => ({ kind: 'message', speaker: 'peer', peerName: 'genie', text, behind: `Genie told ${name} to go on with its work` });
const again = (what) => ({ kind: 'notice', level: 'info', message: `Started again after the restart: ${what}. The agent goes on with its work.`, chat: true });
const LONG_WORDS = [
    'Genie was restarted. Your conversation is whole, but what you had running in the background ended with the old process.', '',
    'Your background commands. Start each one again in the background, with the same command, unless what it was for is done:',
    ...Array.from({ length: 9 }, (_, i) => `- command${i}: node scripts/import-supplier-prices.mjs --supplier riverside-print-works --from 2026-0${i + 1} --to 2026-0${i + 1} --write reports/suppliers/2026-0${i + 1}/prices-and-differences.json`),
].join('\n');

/** Writes it all before Genie starts, and says what Genie is started with. */
/** An id in the form Genie gives an account: its host does not start with another (main/accounts-host.ts). */
export const SECOND_ID = 'account_5c1e5c1e5c1e5c1e5c1e5c1e5c1e5c1e';

export function seedLivedIn(home) {
    const runtime = join(home.genie, 'runtime'), shop = join(home.root, 'riverside-print-works-storefront'), notes = join(home.root, 'field-notes'), bin = join(home.root, 'bin');
    for (const [file, text] of Object.entries(FILES)) { mkdirSync(dirname(join(shop, file)), { recursive: true }); writeFileSync(join(shop, file), text); }
    mkdirSync(notes); mkdirSync(bin);
    writeFileSync(join(shop, 'project.json'), `${JSON.stringify({ name: 'Riverside Print Works storefront', repos: [{ name: 'storefront', slug: 'host', path: '.' }], tynn: { projectId: PROJECT } }, null, 2)}\n`);
    writeFileSync(join(notes, 'project.json'), `${JSON.stringify({ name: 'Field notes' }, null, 2)}\n`);
    writeFileSync(join(notes, '.gitignore'), '.ai/compliance/\n');
    for (const at of [shop, notes]) {
        const git = (...args) => execFileSync('git', ['-c', 'user.name=Storefront', '-c', 'user.email=storefront@example.invalid', ...args], { cwd: at, windowsHide: true, stdio: 'ignore' });
        git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'The shop as it is');
    }
    // What the person has not committed yet.
    writeFileSync(join(shop, 'src/orders/total.ts'), 'export const total = (prices: readonly number[], discount = 0) => prices.reduce((sum, price) => sum + price, 0) * (1 - discount);\n');
    writeFileSync(join(shop, 'src/checkout/discount-for-returning-customers.ts'), 'export const discount = 0.05;\n');

    const board = join(shop, '.artboard'), html = '<!doctype html><title>Summary</title><body style="font:16px sans-serif;padding:24px"><h1>Your order</h1><p>3 items, 41.50</p></body>';
    mkdirSync(board);
    for (const n of [1, 2, 3]) writeFileSync(join(board, `summary-${n}.html`), html);
    writeFileSync(join(board, 'index.json'), JSON.stringify({ posts: ['The summary before the address is asked for, with the discount for returning customers', 'Order history on a phone', 'The basket when it is empty'].map((title, i) => ({
        id: `post-${i + 1}`, title, kind: 'html', file: `summary-${i + 1}.html`, createdAt: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(), agentId: AGENTS.busy.id, askVerdict: i === 0,
    })) }));

    const createdAt = new Date(Date.now() - 86_400_000 * 40).toISOString();
    const agent = (workspaceId, a) => ({ ...a, workspaceId, instructions: null, threadId: null, createdAt, lastUsedAt: null, mode: 'manual', accessScope: 'none' });
    writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: SHOP, path: shop }, { id: NOTES, path: notes }], null, 2));
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify([...Object.values(AGENTS).map((a) => agent(SHOP, a)), agent(NOTES, HERON)], null, 2));
    const account = (accountId, provider, label, email, folder, legacy) => ({ id: accountId, provider, legacy, label, labelEdited: true, home: folder, identity: { name: null, email, plan: 'max' }, createdAt, ...(legacy ? {} : { configDir: folder, method: 'subscription' }) });
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: 'account_legacy_claude' }, accounts: [
        account('account_legacy_claude', 'claude', LONG_ACCOUNT, 'storefront-team@example.invalid', join(home.home, '.claude'), true),
        account(SECOND_ID, 'claude', SECOND_ACCOUNT, 'weekend-and-holiday-shift@example.invalid', join(home.genie, 'accounts', 'claude', SECOND_ID), false),
        account('account_legacy_codex', 'codex', 'Account 1', null, join(home.home, '.codex'), true),
    ] }, null, 2));
    writeFileSync(join(runtime, 'attention.json'), JSON.stringify({ lists: [], finished: [], questions: [{
        id: 'q_lived001', key: 'discount', agentId: AGENTS.reviewer.id, agentName: AGENTS.reviewer.name, workspaceId: SHOP, priority: 'normal', askedAt: new Date(Date.now() - 900_000).toISOString(),
        questions: [{ header: 'Discount', question: 'Do returning customers see their discount in the basket already, or only on the checkout page?', options: [{ label: 'In the basket already' }, { label: 'Only on the checkout page' }] }],
    }] }));

    const R = AGENTS.restarted.name, turn = (n) => ({ kind: 'turn', n, by: 'you' });
    ledger(runtime, AGENTS.restarted.id, [
        ['first', turn(1)], ['first', you('Write down what changes for returning customers.')], ['first', says('I read the orders first, then I write it down.')],
        ['second', told(R, 'Genie was restarted. Go on with your work where you were.')], ['second', again('1 helper')], ['second', says('The first half is written.')],
        ['third', told(R, LONG_WORDS)], ['third', again('9 commands')], ['third', says('All nine imports run again. The page is `docs/team/releases/2026/spring/what-changes-for-returning-customers.md`.')],
    ]);
    ledger(runtime, AGENTS.reviewer.id, [['first', turn(1)], ['first', you('Look at the discount before it goes out.')], ['first', says('I have one question about it. It is on your Dashboard.')]]);

    const claude = join(bin, 'stub-claude.mjs'), codex = join(bin, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/lived-in/stub-claude.mjs'), claude);
    copyFileSync(resolve('scripts/stub-codex.mjs'), codex); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(bin, 'provider-ticks.mjs'));
    for (const file of [claude, codex]) chmodSync(file, 0o755);
    Object.assign(home.env, { GENIE2_CLAUDE_BINARY: claude, GENIE2_CODEX_BINARY: codex });
    return { shop, notes };
}

/** How the turns of the stand-in Claude Code go from now on: `works`, `ends`, `signed-out`, `paused`, `limit`, `week` (the same, for days), `plugin`, `breaks`. */
export const next = (home, how) => writeFileSync(join(home.root, 'bin', 'next.json'), JSON.stringify(how));
/** From now on something in this folder runs by itself: until then there is nothing to trust in it, and Genie asks nobody. */
export const runsSomething = (folder) => { mkdirSync(join(folder, '.claude'), { recursive: true }); writeFileSync(join(folder, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node scripts/spell-check.mjs' }] }] } }, null, 2)); };
/** What the stand-in Codex asks a yes for in its next turn. */
export const asksFor = (command) => writeFileSync(join(tmpdir(), 'genie-stub-codex-command'), JSON.stringify({ owner: process.pid, command }));
/** Which version the stand-in Codex is in a review, and a tool its own list does not name. */
export const codexInReview = (version, without = null) => writeFileSync(join(tmpdir(), 'genie-stub-codex-review'), JSON.stringify({ owner: process.pid, version, without }));
