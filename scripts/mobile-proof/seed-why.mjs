/**
 * TEN AGENTS THAT DO NOT START, EACH WITH A CONVERSATION BEHIND IT (Tynn #1220), as Genie had left them before this start. `WHY` says of
 * each what its program does (`quoted`: what Genie shows of it, without the lines of a stack or anything out of the damaged file), and what the phone then has to say: drive-why.mjs reads it. Every name is made up.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const id = (n) => `agent_${(n + 0x1220a0).toString(16).padStart(8, '0').repeat(4)}`;
const PLUGIN = 'supplier-price-import-and-catalogue-review', MARKET = 'riverside-print-works-shared-tools';
/** In this order: a sign-out is of the account all of them use, and the last two take the program away. */
export const WHY = [
    { is: 'too-old', name: 'storefront-checkout', says: ["error: unknown option '--include-partial-messages'"], cause: 'too-old', words: /too old for Genie/, button: 'Update Claude Code' },
    { is: 'no-conversation', name: 'docs-writer', says: ['No conversation found with session ID: 7d1c2b3a-4e5f-4a6b-8c7d-122000000002'], cause: 'no-conversation', words: /could not find this chat/, button: 'Start a new conversation' },
    { is: 'settings', name: 'release-and-migrations', says: [`Error processing settings: ${homedir()}/mobile-ws/.claude/settings.json: permissions.allow: Expected array, received string`], cause: 'settings', words: /refused a settings file/, button: 'Try again' },
    { is: 'unknown', name: 'supplier-price-import', says: ['node:internal/modules/cjs/loader:1404', "Error: Cannot find module '/opt/riverside-print-works/shared-tools/node_modules/price-list-reader/dist/index.js'", '    at Module._resolveFilename (node:internal/modules/cjs/loader:1401:15)', "  code: 'MODULE_NOT_FOUND'"], quoted: ['node:internal/modules/cjs/loader:1404', "Error: Cannot find module '/opt/riverside-print-works/shared-tools/node_modules/price-list-reader/dist/index.js'", "code: 'MODULE_NOT_FOUND'"], cause: 'unknown', words: /./, button: 'Try again' },
    { is: 'repair', name: 'support-triage', says: [`Claude configuration file at ${homedir()}/.claude.json is corrupted: Unexpected end of JSON input`], quoted: [`Claude configuration file at ${homedir()}/.claude.json is corrupted`], cause: 'unknown', words: /[.]claude[.]json, is damaged/, button: 'Repair it' },
    { is: 'plugin', name: 'spring-catalogue', permissions: 'ask', plugin: { name: PLUGIN, path: join(homedir(), '.claude', 'plugins', 'cache', MARKET, PLUGIN, '1.4.0'), source: `${PLUGIN}@${MARKET}` }, cause: 'unknown', words: /loaded the plugin/, button: 'Start without this plugin' },
    { is: 'switch-off', name: 'api-reviewer', provider: 'codex', cause: 'unknown', words: /is not valid TOML/, button: 'Start without the damaged entry' },
    { is: 'signed-out', name: 'reviewer', says: ['Not logged in · Please run /login'], cause: 'signed-out', words: /signed out/, button: null },
    { is: 'broken', name: 'test-runner', cause: 'unknown', words: /./, button: 'Repair Claude Code' },
    { is: 'not-installed', name: 'night-shift-for-the-spring-catalogue-too', cause: 'unknown', words: /is not installed on this computer/, button: 'Install Claude Code' },
].map((w, i) => ({ provider: 'claude', ...w, id: id(i) }));

const CHAT = [
    ['Move the total of an order into one place, with the discount for returning customers. It is worked out in three files today.', 'I read `src/orders/list.ts`, `src/orders/total.ts` and `src/checkout/summary.ts`. The three do not agree on when the discount is taken off:\n\n- the list takes it off each item\n- the summary takes it off the total\n\nI would keep the summary\'s way.'],
    ['Yes, the way of the summary. What happens to orders that were sent already?', 'Nothing. They keep the total they were sent with:\n\n```ts\nexport const total = (prices: readonly number[], discount = 0) =>\n    prices.reduce((sum, price) => sum + price, 0) * (1 - discount);\n```\n\nOnly a new order is worked out with it.'],
    ['Good. Do the tests run?', '**42 passed.** Two of them had the old total in them; I worked both out by hand before I changed them, and the numbers are in the message of the commit.'],
    ['Then go on with the release notes for the spring catalogue.', 'The first half is written. The page is `docs/team/releases/2026/spring/what-changes-for-returning-customers.md`. I go on with the part about gift cards.'],
];

function seed() {
    const runtime = join(homedir(), '.genie', 'runtime'), workspace = process.argv[2], createdAt = new Date(Date.now() - 40 * 86_400_000).toISOString();
    mkdirSync(join(runtime, 'sessions'), { recursive: true });
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify(WHY.map((w) => ({ id: w.id, workspaceId: 'tynn', provider: w.provider, name: w.name, instructions: null, threadId: null, createdAt, lastUsedAt: null, lastTurn: CHAT.length, mode: 'manual', accessScope: 'none', ...(w.permissions ? { permissions: w.permissions } : {}) })), null, 2));
    for (const w of WHY) {
        const rows = CHAT.flatMap(([you, agent], i) => [
            { kind: 'turn', n: i + 1, by: 'you' }, { kind: 'message', speaker: 'you', peerName: null, text: you },
            { kind: 'tool', toolCallId: `c${i}`, name: 'Read', title: 'Read src/orders/total.ts', status: 'completed', toolKind: 'read', rawInput: null, output: 'export const total = 1;' },
            { kind: 'message', speaker: 'agent', peerName: null, text: agent },
        ]).map((message, i) => JSON.stringify({ position: i + 1, message: { ...message, writtenByRun: 'run-before' }, recorded_at: new Date(Date.now() - 7_200_000 + i * 60_000).toISOString() }));
        writeFileSync(join(runtime, 'sessions', `${createHash('sha256').update(`genie:agent:${w.id}:thread`).digest('hex').slice(0, 32)}.jsonl`), `${rows.join('\n')}\n`);
    }
    mkdirSync(join(workspace, '.codex'), { recursive: true });
    writeFileSync(join(workspace, '.codex', 'config.toml'), '# The shop\'s own servers.\n[mcp_servers.orders]\nurl = "https://orders.example.com/mcp"\n\n[mcp_servers.catalogue]\nurl = https://catalogue.example.com/mcp\n');
    console.log(`${WHY.length} agents that do not start, seeded`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) seed();
