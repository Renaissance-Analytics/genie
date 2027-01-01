#!/usr/bin/env node
/**
 * A SWITCH OF ACCOUNTS CUTS NONE OF AN AGENT'S HELPERS (Tynn #1542), with the published Claude Code, a real model, and limits this check sets
 * (scripts/claude-limits-relay.mjs). A test machine only, Linux or Windows, whose job asked for the Claude API (claude=1).
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/switch-keeps-helpers-cdp.mjs [out-dir]
 *
 *   1  atlas has two helpers and a command of its own at work. The person switches to the other account
 *   2  nothing is cut; its header, its chat and the panel say what holds it, with "Move now"; then the same of its command
 *   3  all of it is done: atlas goes on on the other account, and each helper did its work once; nothing in the open panel moves meanwhile
 *   4  dunlin waits for a helper in its own turn, and the person switches: it is not cut, also when a command beside it is over meanwhile
 *   5  corvus has two helpers at work, the person switches, and the old account comes to 3 % left: it moves by itself, each helper goes on and is done
 *   6  boreas the same, and the old account refuses, which ends the helpers it refuses (last: Genie remembers a refusal until the limit resets)
 * Exit 0 all proven, 1 not, 2 not a machine for it.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stayed, stayFrom } from './account-cards-stay.mjs';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { limitsRelay } from './claude-limits-relay.mjs';
import { WIN, attach, check, failures, hostPid, killHard, launch, makeHome, readOr, sleep, step, until } from './crash-cdp-lib.mjs';
import { MODEL, TOKEN_FILE, installClaude } from './real-claude.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || !existsSync(TOKEN_FILE)) {
    console.error('switch-keeps-helpers-cdp asks a real model through the real app: a test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/switch-keeps-helpers-1542'), PORT = 9553, INSPECT = 9554;
mkdirSync(OUT, { recursive: true });

const h = makeHome('keeps-helpers');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
const file = (name) => join(h.ws, name);
/** One piece of a helper's work, eight in all: a helper that is stopped and goes on does the rest of them. */
writeFileSync(file('work.sh'), `sleep 12
echo step >> "$1.steps"
n=$(wc -l < "$1.steps")
if [ "$n" -ge 8 ]; then echo done >> "$1.done"; echo FINISHED; else echo "step $n of 8 done. Run the same command again."; fi
`);
writeFileSync(file('wait-for.sh'), `while [ ! -e "$1" ]; do sleep 1; done
echo "$1 is there"
`);
/** Two accounts, by fixture names: Main, the default home, and Aux, a folder of its own, active. */
const MAIN = 'account_legacy_claude', AUX = `account_${'d'.repeat(32)}`, auxDir = join(h.genie, 'accounts', 'claude', AUX), created = new Date(Date.now() - 86_400_000).toISOString();
mkdirSync(auxDir, { recursive: true });
const account = (id, more) => ({ id, provider: 'claude', legacy: false, labelEdited: true, home: join(h.home, '.claude'), createdAt: created, ...more });
writeFileSync(join(h.genie, 'runtime', 'accounts.json'), JSON.stringify({ version: 1, active: { claude: AUX }, accounts: [
    account(MAIN, { legacy: true, label: 'Main', identity: { name: null, email: 'main@example.invalid', plan: 'max' } }),
    account('account_legacy_codex', { provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(h.home, '.codex'), identity: { name: null, email: null, plan: null } }),
    account(AUX, { label: 'Aux', identity: { name: null, email: 'aux@example.invalid', plan: 'max' }, configDir: auxDir, method: 'subscription' }),
] }, null, 2));
const limits = { main: { used: 0.3, refused: false }, aux: { used: 0.4, refused: false } };
const linesOf = (name) => readOr(file(name)).split(/[\n]/).filter(Boolean).length;
const steps = (name) => linesOf(`${name}.steps`), dones = (name) => linesOf(`${name}.done`), allOf = (name) => readOr(file(`${name}.all`)).trim() === 'ALL';

let app = null, cdp = null, inspector = null, relay = null, code = 1;
try {
    step('0', 'the published Claude Code, installed for this run only');
    const program = installClaude(join(h.root, 'cli'));
    console.log(`  ${String(spawnSync(program, ['--version'], { env: h.env, encoding: 'utf8', timeout: 60_000, windowsHide: true }).stdout ?? '').trim()}`);
    relay = await limitsRelay({ tokenFile: TOKEN_FILE, limits });
    // Who is signed in is this file's to say; everything else is the real program's, which holds no real sign-in.
    const claude = join(h.root, WIN ? 'claude.mjs' : 'claude');
    writeFileSync(claude, WIN ? `import { spawn } from 'node:child_process';
const { program, aux, url, model } = ${JSON.stringify({ program, aux: AUX, url: relay.url, model: MODEL })};
const args = process.argv.slice(2), who = (process.env.CLAUDE_CONFIG_DIR ?? '').includes(aux) ? 'aux' : 'main';
if (args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: who + '@example.invalid', subscriptionType: 'max' })); process.exit(0); }
const script = /[.][cm]?js$/.test(program);
const env = { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: 'stand-in-' + who, ANTHROPIC_BASE_URL: url + '/' + who, ANTHROPIC_MODEL: model, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1' };
spawn(script ? process.execPath : program, script ? [program, ...args] : args, { stdio: 'inherit', windowsHide: true, env }).on('error', (e) => { console.error(e.message); process.exit(1); }).on('exit', (code) => { process.exit(code ?? 1); });
` : `#!/bin/sh
who=main; case "$CLAUDE_CONFIG_DIR" in *${AUX}*) who=aux;; esac
if [ "$1" = auth ] && [ "$2" = status ]; then echo '{"loggedIn":true,"authMethod":"claude.ai","email":"'$who'@example.invalid","subscriptionType":"max"}'; exit 0; fi
CLAUDE_CODE_OAUTH_TOKEN="stand-in-$who" ANTHROPIC_BASE_URL="${relay.url}/$who" ANTHROPIC_MODEL=${MODEL} DISABLE_AUTOUPDATER=1 DISABLE_TELEMETRY=1 exec '${program}' "$@"
`);
    chmodSync(claude, 0o755);
    h.env.GENIE2_CLAUDE_BINARY = claude;

    const inPage = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(`the page: ${JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400)}`);
        return f.result.result.value;
    };
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'app' });
    ({ cdp, inspector } = await attach({ port: PORT, inspect: INSPECT, label: 'app' }));
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const shot = async (name) => { const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); console.log(`  picture ${name}.png`); };
    const press = async (selector) => {
        const at = await until(() => inPage((sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled) return null;
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector), 30_000, 100);
        if (!at) throw new Error(`${selector} could not be pressed`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    const BOX = '[data-chat="pinned"] [data-chat-composer]';
    const say = async (words) => { await press(`${BOX} textarea, ${BOX} [contenteditable="true"]`); await cdp.send('Input.insertText', { text: words }); await press(`${BOX} [data-react-fancy-prompt-input-send]`); };
    const show = (id) => inPage((agent) => { window.location.hash = `#genie://agent/${agent}?tab=stream`; return true; }, id);
    const detail = (id) => inPage((agent) => window.genieTest.agentDetail(agent).then((d) => ({
        idle: d?.session?.running === true && d.session.turnState === 'idle', account: d?.session?.account ?? null,
        rows: (d?.rows ?? []).map((r) => ({
            at: r.at, kind: r.event.kind, left: r.event.headroom ? r.event.headroom.windows.map((w) => `${w.window} ${w.leftPct}`).join(', ') : undefined,
            task: r.event.task ? `${r.event.task.event} ${r.event.task.taskType ?? ''} ${r.event.task.status ?? ''} ${r.event.task.taskId}` : undefined, waited: r.event.task?.backgrounded === false, listed: r.event.tasks?.map((t) => t.taskId),
            by: r.event.kind === 'message' && r.event.speaker !== 'agent' ? (r.event.speaker === 'you' ? 'you' : r.event.peerName) : undefined, text: typeof r.event.text === 'string' ? r.event.text.slice(0, 300) : undefined,
        })),
    })), id);
    const text = (selector) => inPage((sel) => document.querySelector(sel)?.textContent?.trim() ?? null, selector);
    const click = (selector) => inPage((sel) => { const el = document.querySelector(sel); if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; }, selector);
    const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]', HEADER = '[data-agent-runs-on]', ROW = '[data-chat-account-holds]';
    const popover = async (on) => {
        if ((await text(POP) !== null) !== on) await click(CHIP);
        await until(async () => ((await text(POP) !== null) === on ? true : null), 10_000);
        await sleep(400);
    };
    const switchTo = async (id) => {
        await popover(true);
        if (!await until(async () => ((await click(`${POP} [data-account="${id}"] [data-action="account-switch"]`)) ? true : null), 30_000)) throw new Error('Switch could not be pressed');
        await sleep(1_500);
    };
    const added = async (name) => {
        const workspace = (await cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id;
        const made = await inPage((ws, as) => window.genieTest.addAgent(ws, { name: as, purpose: 'Runs builds.', provider: 'claude' }), workspace, name);
        if (made?.ok !== true) throw new Error(`no agent ${name}: ${made?.reason}`);
        await show(made.id);
        return made.id;
    };
    const HELPER = (name) => `"Run this with one Bash call in the foreground: bash work.sh ${name} . It takes 12 seconds. When it says to run it again, run the same command again, one call at a time, until it prints FINISHED. Then report the one word FINISHED. If you are stopped and continued, go on in the same way."`;
    const ask = async (name, command) => {
        const id = await added(name);
        await say([
            'Do exactly these steps, each with the tool it names.',
            ...['1', '2'].map((n) => `${n}. Start a helper with the Agent tool, subagent_type general-purpose, run_in_background true, description "Part ${n}", with this prompt: ${HELPER(`${name}-${n}`)}`),
            ...(command ? [`3. Bash with run_in_background true: bash wait-for.sh ${name}-flag`] : []),
            'Then end your turn. You are woken when something is over. Do none of the helpers\' work yourself and start nothing else.',
            `When both helpers have reported FINISHED${command ? ' and the command is over' : ''}, write the one word ALL into the file ${name}.all with one Bash call.`,
        ].join('\n'));
        // Its first turn is over. Not `idle`: a helper's call opens a turn of the agent's own in what Genie shows.
        const works = await until(async () => (steps(`${name}-1`) > 0 && steps(`${name}-2`) > 0 && (await detail(id)).rows.some((r) => r.kind === 'finished') ? true : null), 180_000, 1_000);
        check(works === true, `CONTROL: ${name}'s two helpers work and its own turn is over`, `${steps(`${name}-1`)} and ${steps(`${name}-2`)} steps`);
        return id;
    };
    /** What Genie was told of the limits and of the helpers' steps since then. */
    const told = async (id, from) => { const rows = (await detail(id)).rows.filter((r) => r.at >= from); return { readings: rows.filter((r) => r.left).map((r) => r.left), steps: rows.filter((r) => r.task?.startsWith('progress')).length }; };
    const persons = async (id) => (await detail(id)).rows.filter((r) => r.by === 'you').length;
    const history = async (id) => {
        for (const r of (await detail(id)).rows) if (r.by || r.kind === 'run' || r.left || (r.task && !r.task.startsWith('progress'))) console.log(`  ${new Date(r.at ?? 0).toISOString().slice(11, 19)} ${r.kind} ${r.by ?? ''} ${r.task ?? ''} ${r.left ?? ''} ${(r.text ?? '').replaceAll('\n', ' ')}`);
    };

    step('1', 'two helpers and a command at work, and the person switches');
    const atlas = await ask('atlas', true);
    const before = Date.now();
    await switchTo(MAIN);
    const panel = await until(() => text(`${POP} [data-accounts-holds]`), 20_000);
    check(/^atlas switches to Main when its 2 helpers and its command are done/.test(panel ?? ''), '1a. the panel says what holds it', panel);
    await shot('01-panel');
    await popover(false);
    check((await text(HEADER)) === 'Switching to Main when its 2 helpers and its command are done', '1b. the header too', await text(HEADER));
    const said = await text('[data-chat-account]'), way = await inPage((row) => [...document.querySelectorAll(`${row} button`)].map((b) => b.dataset.action).join(), ROW);
    check(/switching to Main when its 2 helpers and its command are done/.test(said ?? '') && /^(move-held|chat-more)$/.test(way), '1c. and the chat, in its status line, with "Move now" there or in its menu', `${said}; ${way}`);
    await shot('02-header-and-chat');

    step('2', 'they work on');
    limits.aux.used = 0.5;
    await until(() => (dones('atlas-1') > 0 && dones('atlas-2') > 0 ? true : null), 300_000);
    const during = await told(atlas, before);
    console.log(`  MEASURED while only helpers worked: readings ${JSON.stringify(during.readings)}, steps ${during.steps}`);
    check(during.steps > 0, "2a. the helpers' steps reached Genie", String(during.steps));
    check(during.readings.some((r) => r.includes('5h 50')), "2b. the old account's figures came while only helpers worked", JSON.stringify(during.readings));
    check(steps('atlas-1') === 8 && steps('atlas-2') === 8, '2c. neither helper was cut', `${steps('atlas-1')} and ${steps('atlas-2')} steps`);
    const left = await until(async () => { const t = await text(HEADER); return /when its command is done, by .* at the latest$/.test(t ?? '') ? t : null; }, 60_000);
    check(Boolean(left), '2d. then its command holds it, with the latest time', left ?? await text(HEADER));
    await shot('03-its-command');

    step('3', 'all of it is done');
    await popover(true);
    const heldRow = await text(`${POP} [data-accounts-holds]`);
    await inPage(stayFrom, POP, 'section[data-account]');
    writeFileSync(file('atlas-flag'), 'now');
    check(await until(() => (allOf('atlas') ? true : null), 120_000) === true, '3a. it did the work after them');
    const there = await until(async () => { const t = await text(HEADER); return t === 'On Main' || /next work/.test(t ?? '') ? t : null; }, 60_000);
    check(Boolean(there), '3b. and nothing holds it any more', await text(HEADER));
    await until(async () => ((await text(`${POP} [data-accounts-holds]`)) === null ? true : null), 10_000);
    await sleep(1_000);
    const stood = await inPage(stayed), rowAfter = await text(`${POP} [data-accounts-holds]`);
    check(heldRow !== null && rowAfter === null && stood.frames > 0 && stood.measured > 0 && stood.moved.length === 0, '3e. the line that said what holds it is gone from the open panel, and no card or button moved', JSON.stringify({ heldRow, rowAfter, ...stood }));
    await popover(false);
    if (there !== 'On Main') await say('Say the one word READY.');
    check(await until(async () => ((await text(HEADER)) === 'On Main' ? true : null), 90_000) === true, '3c. it is on the other account', await text(HEADER));
    check(dones('atlas-1') === 1 && dones('atlas-2') === 1 && (await text(ROW)) === null, '3d. each helper did its work once, and the line is gone');
    await shot('04-moved');
    await history(atlas);

    step('4', 'an agent waits for a helper in its own turn, and the person switches');
    const dunlin = await added('dunlin');
    await say([
        'Do exactly these steps in one turn, each with the tool it names, and do not end your turn before the last one.',
        '1. Bash with run_in_background true: bash wait-for.sh dunlin-flag',
        `2. Agent tool, subagent_type general-purpose, run_in_background false, so that you wait for it, description "Part 1", with this prompt: ${HELPER('dunlin-1')}`,
        '3. Write the one word ALL into the file dunlin.all with one Bash call.',
        "Do none of the helper's work yourself and start nothing else.",
    ].join('\n'));
    check(await until(() => (steps('dunlin-1') >= 2 ? true : null), 180_000, 1_000) === true, '4. CONTROL: its helper works', `${steps('dunlin-1')} steps`);
    const helperOf = async () => (await detail(dunlin)).rows.find((r) => r.waited && r.task?.startsWith('started local_agent'))?.task.split(' ').at(-1);
    const waited = await helperOf();
    check(Boolean(waited) && !(await detail(dunlin)).rows.some((r) => r.kind === 'finished'), '4. CONTROL: the agent waits for it, in its first turn', waited ?? 'no helper it waits for');
    await switchTo(AUX);
    await popover(false);
    const own = (await detail(dunlin)).account;
    check(own?.movesTo?.holds?.helpers === 1 && own.movesTo.holds.commands === 1, '4a. its helper and its command hold it', JSON.stringify(own));
    await shot('05-in-its-turn');
    const flagAt = Date.now();
    writeFileSync(file('dunlin-flag'), 'now');
    const list = await until(async () => (await detail(dunlin)).rows.find((r) => r.at >= flagAt && r.listed) ?? null, 30_000);
    check(list !== null && !list.listed.includes(waited), '4. CONTROL: the command is over, and the list that says so does not name the helper', JSON.stringify(list?.listed ?? null));
    const at = steps('dunlin-1');
    await sleep(15_000);
    const on = (await detail(dunlin)).account;
    check(at < 8 && on?.id === MAIN && on.movesTo?.holds?.helpers === 1 && on.movesTo.holds.commands === 0, '4b. the helper still holds it', `${at} steps then; ${JSON.stringify(on)}`);
    check(await until(() => (allOf('dunlin') ? true : null), 300_000) === true && dones('dunlin-1') === 1 && steps('dunlin-1') === 8, '4c. the helper did its work once and was not cut, and the agent went on after it', `${steps('dunlin-1')} steps, done ${dones('dunlin-1')}`);
    if ((await until(async () => { const t = await text(HEADER); return t === 'On Aux' || /next work/.test(t ?? '') ? t : null; }, 60_000)) !== 'On Aux') await say('Say the one word READY.');
    check(await until(async () => ((await text(HEADER)) === 'On Aux' ? true : null), 90_000) === true, '4d. then it moved', await text(HEADER));
    await history(dunlin);

    /** An agent on Main, the switch to Aux, and what the old account does then. */
    const limited = async (n, name, how, what) => {
        step(n, what);
        limits.main.used = 0.3; limits.main.refused = false;
        await popover(true);
        await click(`${POP} [data-account="${MAIN}"] [data-action="account-switch"]`);
        await sleep(1_500);
        await popover(false);
        const id = await ask(name, false);
        await switchTo(AUX);
        await popover(false);
        await sleep(20_000);
        check((await detail(id)).account?.movesTo?.holds?.helpers === 2, `${n}a. CONTROL: its helpers hold it`, JSON.stringify((await detail(id)).account));
        how();
        const cutAt = Date.now(), had = [steps(`${name}-1`), steps(`${name}-2`)];
        const moved = await until(async () => { const a = (await detail(id)).account; return a?.id === AUX && !a.restarting ? Date.now() : null; }, 120_000);
        check(Boolean(moved), `${n}b. it moved by itself`, moved ? `${Math.round((moved - cutAt) / 1000)} s after` : JSON.stringify((await detail(id)).account));
        await sleep(3_000);
        await shot(`0${Number(n) + 1}-${name}-moved`);
        const done = await until(() => (dones(`${name}-1`) > 0 && dones(`${name}-2`) > 0 && allOf(name) ? true : null), 420_000);
        check(done === true, `${n}c. both helpers went on and were done, and so was the work after them`, `${had.join(' and ')} steps then, ${steps(`${name}-1`)} and ${steps(`${name}-2`)} now; done ${dones(`${name}-1`)} and ${dones(`${name}-2`)}; work after them ${allOf(name)}`);
        check(dones(`${name}-1`) === 1 && dones(`${name}-2`) === 1, `${n}d. each once`, `${steps(`${name}-1`)} and ${steps(`${name}-2`)} steps`);
        check(await persons(id) === 1, `${n}e. CONTROL: the person wrote once, at the start`);
        await sleep(3_000);
        await shot(`0${Number(n) + 1}-${name}-done`);
        await history(id);
    };
    await limited('5', 'corvus', () => { limits.main.used = 0.97; }, '3 % left while its helpers work');
    await limited('6', 'boreas', () => { limits.main.refused = true; }, 'the old account refuses while its helpers work');
    code = failures.length ? 1 : 0;
} catch (error) {
    console.log(`  FAIL  the run ended early — ${error instanceof Error ? error.message : String(error)}`);
    try { const s = await cdp?.send('Page.captureScreenshot', { format: 'png' }); if (s) writeFileSync(join(OUT, '99-where-it-ended.png'), Buffer.from(s.result.data, 'base64')); } catch { /* no page */ }
    for (const log of [h.hostLog, h.lifecycle]) console.log(`  ${log}\n${readOr(log).split('\n').slice(-30).map((l) => `    ${l.slice(0, 240)}`).join('\n')}`);
} finally {
    writeFileSync(join(OUT, 'requests.json'), JSON.stringify(relay?.requests ?? [], null, 1));
    for (const r of (relay?.requests ?? []).filter((x) => x.status !== 200 && x.status !== 429).slice(0, 5)) console.log(`  the relay: ${r.who} ${r.status} ${r.why ?? ''}`);
    const host = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (host) killHard(host);
}
console.log(code === 0 ? 'switch-keeps-helpers OK' : `switch-keeps-helpers FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
