import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { chatContext } from '../src/core/chat-view.js';
import { repairAsk, type ClaudeConfigPlan, type ClaudeConfigRepair } from '../src/core/claude-config-repair.js';
import { claudeStartFailure, START_FIXES, startFixOf, type StartFailure } from '../src/core/claude-start-failure.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { repairClaudeConfigFor } from '../src/main/agent-ops-host.js';
import { claudeConfigPlace, repairClaudeConfig, type ClaudeConfigPlace } from '../src/main/claude-config-repair.js';
import { claudeOptionsFor, driverEvents } from '../src/main/session-host.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import type { StartFixAnswer } from '../src/renderer/components/StartFailureCard.js';
import type { FeatureData } from '../src/renderer/features.js';
import { fixStart, type StartFixActions } from '../src/renderer/start-fix.js';

/**
 * THREE MORE REASONS CLAUDE CODE DOES NOT START (Tynn #1226): its own .claude.json is damaged, it refuses the MCP servers it
 * was given, or the conversation's id is not one. Each had only "Claude Code quit as it started" and Try again, which starts
 * the same thing again. Its card is in claude-start-card-1226.test.tsx. The lines are what the real program printed (2.0.10, 2.1.100, 2.1.295, 2.1.357), its folders renamed.
 */
const QUIT = 'Claude Code quit as it started.';
const FILE = '/home/dev/.claude.json';
const DAMAGED = [
    `Claude configuration file at ${FILE} is corrupted: JSON Parse error: Expected '}'`,
    'The corrupted file has been backed up to: /home/dev/.claude/backups/.claude.json.corrupted.1798045627634',
    `Configuration error in ${FILE}: JSON Parse error: Expected '}'`,
    'No backup of this file was found.',
    `Fix the JSON in ${FILE}, or move the file aside to start with default settings.`,
];
const DAMAGED_2_1_295 = [DAMAGED[0]!, DAMAGED[1]!, DAMAGED[2]!, DAMAGED[0]!, 'The corrupted file has already been backed up.'];
const LIST = ['Error: Invalid MCP configuration:', 'MCP config is not a valid JSON'];
const SERVER = ['Error: Invalid MCP configuration:', 'mcpServers.genie: Does not adhere to MCP server configuration schema'];
const ID = ['Error: --resume requires a valid session ID or session title when used with --print. Usage: claude -p --resume <session-id|title>. Provided value "not-a-uuid" is not a UUID and does not match any session title.'];
const ID_2_0_10 = ['Error: --resume requires a valid session ID when used with --print', 'Usage: claude -p --resume <session-id>', 'Session IDs must be in UUID format (e.g., 550e8400-e29b-41d4-a716-446655440000)', 'Provided value "not-a-uuid" is not a valid UUID'];

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const folder = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'genie-start-1226-'))); dirs.push(d); return d; };
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

/** Through prism-acp's real ClaudeDriver, with a stand-in Claude Code that writes `lines` on stderr and ends. */
async function ended(lines: readonly string[]): Promise<{ session: AgentSession; notices: string }> {
    const dir = folder();
    const script = join(dir, 'claude.cjs');
    writeFileSync(script, `process.stderr.write(${JSON.stringify(lines.map((l) => `${l}\n`).join(''))}, () => process.exit(1));\n`);
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' });
    const driverFactory: SessionDriverFactory = (options) => new ClaudeDriver({ ...claudeOptionsFor(record, dir, null), binary: process.execPath, binaryArgs: [script] }, driverEvents(options.events));
    const store = openDurableStore(dir);
    const session = new AgentSession({ agentId: record.id, cwd: dir, store, driverFactory, processTree: noTree });
    session.start();
    await vi.waitFor(() => { expect(session.exit).not.toBeNull(); }, { timeout: 20_000, interval: 50 });
    await session.settled();
    return { session, notices: JSON.stringify(await openAgentThread(store, record.id).messages()) };
}
const quits = async (lines: readonly string[]): Promise<StartFailure | null> => (await ended(lines)).session.startFailure;

/** What is told of the damaged file: the sentences, without the JSON reader's words after its name. */
const TOLD = [`Claude configuration file at ${FILE} is corrupted`, DAMAGED[1]!, `Configuration error in ${FILE}`, DAMAGED[3]!];

describe('each has its own sentence and the step that puts it right', () => {
    it('a damaged .claude.json: names the file, keeps what Claude Code said once, and offers the repair', async () => {
        const failure = await quits(DAMAGED);
        expect(failure).toMatchObject({ repair: 'claude-config', words: 'Claude Code’s own settings file, .claude.json, is damaged, so it did not start.', ended: 'exit code 1' });
        // Its advice to fix the JSON by hand is not passed on: the button does it.
        expect(failure!.said).toEqual(TOLD);
        expect(startFixOf(failure!)).toMatchObject({ fix: 'repair', label: 'Repair it' });
        // 2.1.295 says it twice.
        expect(claudeStartFailure(QUIT, 1, null, DAMAGED_2_1_295)).toMatchObject({ repair: 'claude-config', said: [TOLD[0], TOLD[1], TOLD[2], DAMAGED_2_1_295[4]] });
        // Where its own copy is stays; what to type to put it back by hand does not.
        const copy = 'A backup file exists at: /home/dev/.claude/backups/.claude.json.backup.1798045600000';
        expect(claudeStartFailure(QUIT, 1, null, [DAMAGED[0]!, copy, `You can manually restore it by running: cp "/home/dev/.claude/backups/.claude.json.backup.1798045600000" "${FILE}"`])?.said).toEqual([TOLD[0], copy]);
        // On Windows.
        expect(claudeStartFailure(QUIT, 1, null, [String.raw`Configuration error in C:\Users\dev\.claude.json: JSON Parse error: Expected '}'`])).toMatchObject({ repair: 'claude-config', said: [String.raw`Configuration error in C:\Users\dev\.claude.json`] });
    }, 30_000);

    it('nothing of the file is passed on when the JSON reader quotes it: not on the card, nor in the process log, nor in the ledger', async () => {
        const piece = 'made-up-account-1226';
        const { session, notices } = await ended([
            `Claude configuration file at ${FILE} is corrupted: Unexpected token 'x', "{ "account": "${piece}" x" is not valid JSON`,
            DAMAGED[1]!,
            `Configuration error in ${FILE}: Unexpected token 'x', ..."t": "${piece}`,
            `  "next": "${piece}" }" is not valid JSON`,
        ]);
        expect(session.startFailure).toMatchObject({ repair: 'claude-config', said: [TOLD[0], TOLD[1], TOLD[2]] });
        for (const shown of [JSON.stringify(session.startFailure), session.recentStderr.join('\n'), notices]) {
            expect(shown).toContain('Configuration error in');
            expect(shown).not.toContain('made-up');
            expect(shown).not.toContain('Unexpected token');
        }
    }, 30_000);

    it('a list of MCP servers it cannot read: Genie writes a new one at every start, so Try again is the repair', async () => {
        const failure = await quits(LIST);
        expect(failure).toMatchObject({ words: 'Claude Code could not read the list of MCP servers Genie wrote for this start. Genie writes a new one each time.', said: LIST });
        expect(startFixOf(failure!)).toMatchObject({ fix: 'retry', label: 'Try again' });
    }, 30_000);

    it('an MCP server it does not accept: versions Genie works with do, so the update is the repair', async () => {
        const failure = await quits(SERVER);
        expect(failure).toMatchObject({ words: 'This Claude Code is too old for an MCP server this agent uses, so it did not start.', said: SERVER });
        expect(startFixOf(failure!)).toMatchObject({ fix: 'update', label: 'Update Claude Code' });
    }, 30_000);

    it('an id that is no conversation id, as each version says it: a new conversation is the repair', async () => {
        const words = 'This chat has an id Claude Code does not accept, so it did not start.';
        const failure = await quits(ID);
        expect(failure).toMatchObject({ words, said: ID });
        expect(startFixOf(failure!)).toMatchObject({ fix: 'new-conversation', label: 'Start a new conversation' });
        expect(claudeStartFailure(QUIT, 1, null, ID_2_0_10)).toMatchObject({ words, said: ID_2_0_10 });
    }, 30_000);

    it('a damaged file wins over what follows from it; no two causes share a sentence, and none sends the person to a file', () => {
        expect(claudeStartFailure(QUIT, 1, null, [...DAMAGED, 'Not logged in · Please run /login'])?.repair).toBe('claude-config');
        const said = [DAMAGED, LIST, SERVER, ID, ['TypeError: fetch failed']].map((lines) => claudeStartFailure(QUIT, 1, null, lines)!.words);
        expect(new Set(said).size).toBe(said.length);
        for (const words of said) expect(words).not.toMatch(/\b(?:edit|open|fix|delete|move|rename) (?:the|this|your)\b/i);
    });

    it('a window or phone of an older Genie knows every cause it is sent, and has a button for it', () => {
        // What it looks its button up by: any other value is one it cannot draw.
        const known = ['too-old', 'signed-out', 'no-conversation', 'settings', 'unknown'];
        expect(Object.keys(START_FIXES).sort()).toEqual([...known].sort());
        const words = [DAMAGED, LIST, SERVER, ID].map((lines) => claudeStartFailure(QUIT, 1, null, lines)!);
        for (const failure of words) expect(known, failure.words).toContain(failure.cause);
        expect(words.map((f) => START_FIXES[f.cause].fix)).toEqual(['retry', 'retry', 'update', 'new-conversation']);
        expect(words.every((f) => f.words !== QUIT)).toBe(true);
    });

    it('CONTROL: a damaged file of another name is not this one', () => {
        const failure = claudeStartFailure(QUIT, 1, null, ["Configuration error in /home/dev/orbit/.mcp.json: JSON Parse error: Expected '}'"]);
        expect(failure?.words).toBe(QUIT);
        expect(failure?.repair).toBeUndefined();
    });
});

const GOOD = '{ "theme": "dark", "projects": {} }\n';
const OLDER = '{ "theme": "light" }\n';
const BROKEN = '{ "theme": "dark", ';
const kept = (dir: string) => readdirSync(dir).filter((n) => n.startsWith('.claude.json.damaged-'));

/** An account folder with a damaged .claude.json, and copies as Claude Code names them, oldest first. */
function place(copies: readonly string[] = [], text = BROKEN): ClaudeConfigPlace & { dir: string } {
    const dir = folder();
    writeFileSync(join(dir, '.claude.json'), text, { mode: 0o600 });
    mkdirSync(join(dir, 'backups'));
    copies.forEach((copy, i) => writeFileSync(join(dir, 'backups', `.claude.json.backup.${1_798_045_600_000 + i}`), copy));
    return { ...claudeConfigPlace(dir, '/nowhere'), dir };
}
const planned = async (at: ClaudeConfigPlace): Promise<ClaudeConfigPlan> => {
    const r = await repairClaudeConfig(at, null);
    if (!r.ok || r.done) throw new Error(`no plan: ${JSON.stringify(r)}`);
    return r.plan;
};
const now = (at: ClaudeConfigPlace) => readFileSync(at.file, 'utf8');

describe('the repair of .claude.json on the host', () => {
    it('is of the account in use: its own folder, or the person’s home', () => {
        expect(claudeConfigPlace(join('/acc', 'two'), '/home/dev')).toEqual({ file: join('/acc', 'two', '.claude.json'), copies: [join('/acc', 'two', 'backups'), join('/acc', 'two')] });
        expect(claudeConfigPlace(null, '/home/dev')).toEqual({ file: join('/home/dev', '.claude.json'), copies: [join('/home/dev', '.claude', 'backups'), '/home/dev'] });
    });

    it('asked without a yes: says what it would do and changes nothing', async () => {
        const at = place([OLDER, GOOD]);
        const before = readdirSync(at.dir).sort();
        const plan = await planned(at);
        expect(plan.copiedAt).toBe(1_798_045_600_001);
        expect(plan.kept).toMatch(/^\.claude\.json\.damaged-[0-9a-f]{8}$/);
        expect(now(at)).toBe(BROKEN);
        expect(readdirSync(at.dir).sort()).toEqual(before);
        expect(readdirSync(join(at.dir, 'backups'))).toHaveLength(2);
    });

    it('agreed: the newest copy is put back, and the damaged file is kept as it was', async () => {
        const at = place([OLDER, GOOD]);
        const plan = await planned(at);
        expect(await repairClaudeConfig(at, plan.agreed)).toEqual({ ok: true, done: true, put: 'copy' });
        expect(now(at)).toBe(GOOD);
        expect(kept(at.dir)).toEqual([plan.kept]);
        expect(readFileSync(join(at.dir, plan.kept), 'utf8')).toBe(BROKEN);
        if (process.platform !== 'win32') for (const f of [at.file, join(at.dir, plan.kept)]) expect(statSync(f).mode & 0o777, f).toBe(0o600);
        // Nothing half-written is left beside it.
        expect(readdirSync(at.dir).sort()).toEqual(['.claude.json', plan.kept, 'backups'].sort());
    });

    it('a newest copy that is damaged too is passed over', async () => {
        const at = place([GOOD, BROKEN, '[]']);
        const plan = await planned(at);
        expect(plan.copiedAt).toBe(1_798_045_600_000);
        await repairClaudeConfig(at, plan.agreed);
        expect(now(at)).toBe(GOOD);
    });

    it('a copy an older Claude Code left beside the file is found, by when it was written', async () => {
        const at = place();
        const copy = join(at.dir, '.claude.json.backup');
        writeFileSync(copy, OLDER);
        utimesSync(copy, 1_790_000_000, 1_790_000_000);
        const plan = await planned(at);
        expect(plan.copiedAt).toBe(1_790_000_000_000);
        await repairClaudeConfig(at, plan.agreed);
        expect(now(at)).toBe(OLDER);
    });

    it('no copy: agreed, the damaged file is kept under its new name and Claude Code makes a new one', async () => {
        const at = place();
        const plan = await planned(at);
        expect(plan.copiedAt).toBeNull();
        expect(await repairClaudeConfig(at, plan.agreed)).toEqual({ ok: true, done: true, put: 'defaults' });
        expect(existsSync(at.file)).toBe(false);
        expect(readFileSync(join(at.dir, plan.kept), 'utf8')).toBe(BROKEN);
    });

    it('a yes is for the file and the copy that were shown: either changed since, it asks again and changes nothing', async () => {
        const at = place([GOOD]);
        const plan = await planned(at);
        writeFileSync(at.file, `${BROKEN}"more": `);
        const again = await repairClaudeConfig(at, plan.agreed);
        expect(again).toMatchObject({ ok: true, done: false });
        expect(kept(at.dir)).toEqual([]);
        const second = await planned(at);
        writeFileSync(join(at.dir, 'backups', '.claude.json.backup.1798045600009'), OLDER);
        expect(await repairClaudeConfig(at, second.agreed)).toMatchObject({ ok: true, done: false, plan: { copiedAt: 1_798_045_600_009 } });
        expect(now(at)).toBe(`${BROKEN}"more": `);
        expect(kept(at.dir)).toEqual([]);
    });

    it('a file that can be read, or is not there, needs nothing, whatever was agreed', async () => {
        for (const text of [GOOD, `\ufeff${GOOD}`]) {
            const at = place([OLDER], text);
            expect(await repairClaudeConfig(at, 'anything')).toEqual({ ok: true, done: true, put: null });
            expect(now(at)).toBe(text);
        }
        const gone = place([OLDER]);
        rmSync(gone.file);
        expect(await repairClaudeConfig(gone, null)).toEqual({ ok: true, done: true, put: null });
        expect(existsSync(gone.file)).toBe(false);
    });

    it('the damaged file cannot be kept: refused with the reason, and it is still there', async () => {
        const at = place([GOOD]);
        const plan = await planned(at);
        writeFileSync(join(at.dir, plan.kept), 'something else');
        const r = await repairClaudeConfig(at, plan.agreed);
        expect(r).toMatchObject({ ok: false });
        expect((r as { reason: string }).reason).toContain(plan.kept);
        expect(now(at)).toBe(BROKEN);
        expect(readFileSync(join(at.dir, plan.kept), 'utf8')).toBe('something else');
    });

    it.skipIf(process.platform === 'win32')('a link to a file kept elsewhere stays a link; the file it names is repaired', async () => {
        const at = place([GOOD]);
        const elsewhere = folder();
        writeFileSync(join(elsewhere, 'claude.json'), BROKEN);
        chmodSync(join(elsewhere, 'claude.json'), 0o640);
        rmSync(at.file);
        symlinkSync(join(elsewhere, 'claude.json'), at.file);
        const plan = await planned(at);
        await repairClaudeConfig(at, plan.agreed);
        expect(realpathSync(at.file)).toBe(join(elsewhere, 'claude.json'));
        expect(readFileSync(join(elsewhere, 'claude.json'), 'utf8')).toBe(GOOD);
        expect(statSync(join(elsewhere, 'claude.json')).mode & 0o777).toBe(0o640);
        expect(readFileSync(join(elsewhere, plan.kept), 'utf8')).toBe(BROKEN);
    });
});

describe('who may ask the host for it', () => {
    const claude = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' });
    const codex = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'clio' });
    const ports = (answer: ClaudeConfigRepair) => {
        const asked: (string | null)[] = [], lines: string[] = [], said: string[] = [];
        return { asked, lines, said, ports: { chatNotice: (id: string, words: string) => { said.push(`${id} ${words}`); }, registry: { find: (id: string): AgentRecord | null => [claude, codex].find((r) => r.id === id) ?? null }, repairClaudeConfig: async (agreed: string | null) => { asked.push(agreed); return answer; }, log: (line: string) => { lines.push(line); } } };
    };

    it('a Claude Code agent: the yes is passed on, and a repair is one line of the host’s log, without the file’s place', async () => {
        const p = ports({ ok: true, done: true, put: 'copy' });
        expect(await repairClaudeConfigFor(p.ports, claude.id, 'yes-1')).toEqual({ ok: true, done: true, put: 'copy' });
        expect(p.asked).toEqual(['yes-1']);
        expect(p.lines).toEqual([`claude config repaired agent=${claude.id} put=copy`]);
        // The card goes as the agent starts, so its chat keeps what was done to the person's file.
        expect(p.said).toEqual([`${claude.id} Genie put back Claude Code’s own copy of its settings file, .claude.json. The damaged one is kept beside it.`]);
        const lost = ports({ ok: true, done: true, put: 'defaults' });
        await repairClaudeConfigFor(lost.ports, claude.id, 'yes-1');
        expect(lost.said).toEqual([`${claude.id} Genie put Claude Code’s damaged settings file, .claude.json, aside under a new name beside it. Claude Code starts with default settings.`]);
        const plan = ports({ ok: true, done: false, plan: { kept: 'k', copiedAt: null, agreed: 'a' } });
        await repairClaudeConfigFor(plan.ports, claude.id, null);
        expect([...plan.lines, ...plan.said]).toEqual([]);
    });

    it('another provider’s agent, an unknown one, or a host that cannot: refused, and nothing is asked', async () => {
        const p = ports({ ok: true, done: true, put: null });
        expect(await repairClaudeConfigFor(p.ports, codex.id, null)).toEqual({ ok: false, reason: 'clio does not run on Claude Code.' });
        expect(await repairClaudeConfigFor(p.ports, 'agent_nobody', null)).toMatchObject({ ok: false, reason: 'unknown agent' });
        expect(await repairClaudeConfigFor({ registry: p.ports.registry }, claude.id, null)).toMatchObject({ ok: false, reason: 'This Genie cannot repair it.' });
        expect(p.asked).toEqual([]);
    });

    it('genie-host gives it the folder of the account in use', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toContain("repairClaudeConfig: (agreed) => repairClaudeConfig(claudeConfigPlace(accountLaunchDir(accounts.activeFor('claude')), userHome()), agreed),");
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toContain('chatNotice: (id, words, switchedOff) => { host.chatNotice(id, words, switchedOff); },');
        const api = readFileSync('src/main/host-alone-api.ts', 'utf8') + readFileSync('src/main/agent-ops-api.ts', 'utf8');
        for (const passed of ['...(ports.chatNotice ? { chatNotice: ports.chatNotice } : {}),', '...(wiring.chatNotice ? { chatNotice: wiring.chatNotice } : {}),']) expect(api).toContain(passed);
    });
});

const PLAN: ClaudeConfigPlan = { kept: '.claude.json.damaged-1a2b3c4d', copiedAt: 1_798_045_600_000, agreed: 'yes-1' };
describe('what the button does', () => {
    const actions = (answers: ClaudeConfigRepair[]) => {
        const did: string[] = [];
        const a: StartFixActions = {
            restart: async (id) => { did.push(`restart ${id}`); return { ok: true }; },
            fresh: async () => ({ ok: true }), signIn: async () => ({ ok: true }), act: async () => ({}) as unknown as FeatureData,
            repair: async (id, agreed) => { did.push(`repair ${id} ${String(agreed)}`); return answers.shift()!; },
            switchOff: async () => ({ ok: true, done: true, off: [] }),
        };
        return { did, a };
    };
    const asked = (r: StartFixAnswer) => { if (r.ok || !('ask' in r)) throw new Error(`nothing asked: ${JSON.stringify(r)}`); return r.ask; };

    it('asks first and starts nothing; the yes is for that plan, then the agent starts', async () => {
        const { did, a } = actions([{ ok: true, done: false, plan: PLAN }, { ok: true, done: true, put: 'copy' }]);
        const ask = asked(await fixStart('a1', 'repair', a));
        expect(ask.words).toContain(PLAN.kept);
        expect(did).toEqual(['repair a1 null']);
        expect(await ask.go()).toEqual({ ok: true, done: 'The copy was put back. The agent is starting.' });
        expect(did).toEqual(['repair a1 null', 'repair a1 yes-1', 'restart a1']);
    });

    it('changed since: asks again with the new plan; refused: the reason, and nothing starts', async () => {
        const { did, a } = actions([{ ok: true, done: false, plan: PLAN }, { ok: true, done: false, plan: { ...PLAN, agreed: 'yes-2' } }, { ok: false, reason: 'The disk is full.' }]);
        const second = asked(await asked(await fixStart('a1', 'repair', a)).go());
        expect(await second.go()).toEqual({ ok: false, reason: 'The disk is full.' });
        expect(did).toEqual(['repair a1 null', 'repair a1 yes-1', 'repair a1 yes-2']);
    });

    it('put right already (by another agent’s card): it starts at once', async () => {
        const { did, a } = actions([{ ok: true, done: true, put: null }]);
        expect(await fixStart('a1', 'repair', a)).toEqual({ ok: true, done: 'The file can be read again. The agent is starting.' });
        expect(did).toEqual(['repair a1 null', 'restart a1']);
    });

    it('repaired, and the start is refused: it says both', async () => {
        const { a } = actions([{ ok: true, done: true, put: 'defaults' }]);
        expect(await fixStart('a1', 'repair', { ...a, restart: async () => ({ ok: false, reason: 'Too many agents are running.' }) })).toEqual({ ok: false, reason: 'Claude Code has its default settings again. Too many agents are running.' });
    });

    it('the words say when the copy is from and what the damaged file is called; without a copy, that the settings are lost', () => {
        expect(repairAsk(PLAN, () => '22 Dec 2026, 14:03')).toEqual({ words: 'Genie will put back Claude Code’s own copy from 22 Dec 2026, 14:03. The damaged file is kept beside it as .claude.json.damaged-1a2b3c4d.', yes: 'Put the copy back' });
        expect(repairAsk({ ...PLAN, copiedAt: null })).toEqual({ words: 'There is no copy to put back, so Claude Code will start with default settings and may ask you to sign in again. Genie keeps the damaged file as .claude.json.damaged-1a2b3c4d.', yes: 'Start with default settings' });
    });
});

describe('signed out stays as it is', () => {
    it('CONTROL: the first message is refused for the login: "Signed out" with Log in, and no card', async () => {
        const dir = folder();
        let events: DriverEvents = {};
        const driverFactory: SessionDriverFactory = (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
        const session = new AgentSession({ agentId: mintAgentId(), cwd: dir, store: openDurableStore(dir), driverFactory, processTree: noTree });
        session.start();
        session.prompt('hello');
        // What 2.1.357 answers when nobody is signed in: it starts, and fails the message.
        events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'stop_sequence', failure: { reason: 'authentication_failed', kind: 'auth' } } as never);
        expect(session.signedOut).toBe(true);
        expect(session.startFailure).toBeNull();
        const live = { failure: null, signedOut: session.signedOut, pendingApproval: null, running: true, turnState: session.turnState, plan: null, contextUsed: null, contextSize: null, startedAt: 1 } as unknown as LiveSession;
        const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: live, rows: [] }), messages: [] };
        const html = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onProviderLogin={{ provider: 'claude', run: () => {} }} />);
        expect(html).toContain('Signed out · log in to continue');
        expect(html).toContain('data-action="provider-login"');
        expect(html).not.toContain('data-start-failure');
        await session.stop('SIGTERM', { graceMs: 10 });
    });
});
