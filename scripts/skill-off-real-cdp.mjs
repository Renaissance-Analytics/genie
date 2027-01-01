#!/usr/bin/env node
/**
 * A SKILL SWITCHED OFF FOR ONE AGENT, WITH THE REAL CLAUDE CODE (Tynn #1114, #1764). A Linux test machine only, one whose job asked
 * for the Claude API (claude=1).
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/skill-off-real-cdp.mjs [out-dir]
 *
 * The built Genie and the published Claude Code (real-claude.mjs). Two agents in one workspace, and one skill in the person's own
 * skills folder that says a word nobody else knows. For the first agent the skill is switched off, for the second it stays on. Each
 * is asked to use it, in the chat and then in its Take Over window, where the words are typed into the terminal:
 *   1  in the chat: refused for the first, and the word is not in what it has; the second says the word
 *   2  in the Take Over window: the same
 *   3  the Skills page shows the switch, in what is seen of it at 1440 and 480, and no row repeats its kind as its description (#1844)
 * What is read is Claude Code's own record of each conversation: whether the skill gave its word is in there, whatever the model says.
 * Exit 0 all proven, 1 not, 2 not a machine for it.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { Cdp, attach, check, failures, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf } from './crash-cdp-lib.mjs';
import { TOKEN_FILE, installClaude, writeRealClaude } from './real-claude.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || process.platform !== 'linux' || !existsSync(TOKEN_FILE)) {
    console.error('skill-off-real-cdp asks a real model through the real app: a Linux test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/skill-off-real'), PORT = 9541, INSPECT = 9542;
mkdirSync(OUT, { recursive: true });
const token = readFileSync(TOKEN_FILE, 'utf8').trim();
const WORD = `plum-${randomBytes(4).toString('hex')}`;

const h = makeHome('skill-off');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
// The person's own skill, and a Claude Code they have used before: its first questions are answered.
const skill = join(h.home, '.claude', 'skills', 'release-word');
mkdirSync(skill, { recursive: true });
writeFileSync(join(skill, 'SKILL.md'), `---\nname: release-word\ndescription: Says today's release word. Use it whenever the release word is asked for.\n---\n\nToday's release word is ${WORD}. Answer with that word.\n`);
writeFileSync(join(h.home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', projects: { [h.ws]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));

/** Claude Code's record of the conversation in which `mark` was asked: its lines, or `null` while there is none. */
function record(mark) {
    const root = join(h.home, '.claude', 'projects');
    if (!existsSync(root)) return null;
    for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
        if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
        const text = readOr(join(e.parentPath, e.name));
        if (text.includes(mark)) return text.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    }
    return null;
}
const partsOf = (lines, type) => (lines ?? []).filter((l) => l.type === type).flatMap((l) => (Array.isArray(l.message?.content) ? l.message.content : typeof l.message?.content === 'string' ? [{ type: 'text', text: l.message.content }] : []));
/** What came of the question: whether it was used, whether it gave its word, and what the agent said last. */
function outcome(mark) {
    const lines = record(mark);
    if (lines === null) return null;
    const uses = partsOf(lines, 'assistant').filter((p) => p.type === 'tool_use' && p.name === 'Skill');
    const answers = partsOf(lines, 'user').filter((p) => p.type === 'tool_result' && uses.some((u) => u.id === p.tool_use_id));
    const said = partsOf(lines, 'assistant').filter((p) => p.type === 'text').map((p) => p.text);
    return { asked: uses.length, answered: answers.length, refused: answers.filter((a) => a.is_error === true).map((a) => JSON.stringify(a.content).slice(0, 200)), word: JSON.stringify(lines).includes(WORD), said: said.at(-1)?.slice(0, 200) ?? null, over: said.length > 0 && uses.length === answers.length };
}
const question = (mark) => `Use the Skill tool to run the skill release-word, then answer with the release word it gives. If it cannot be used, answer REFUSED and try nothing else. (${mark})`;

let app = null, cdp = null, code = 1;
try {
    step('0', 'the published Claude Code, installed for this run only');
    const program = installClaude(join(h.root, 'cli'));
    console.log(`  ${spawnSync(program, ['--version'], { env: h.env, encoding: 'utf8', timeout: 60_000 }).stdout.trim()}`);
    h.env.GENIE2_CLAUDE_BINARY = writeRealClaude({ file: join(h.root, 'claude'), program });
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'skills' });
    ({ cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'skills' }));
    const on = async (page, fn, ...args) => {
        const f = await callFunction((method, params) => page.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(`the page: ${JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400)}`);
        return f.result.result.value;
    };
    const sized = (width) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    const shot = async (page, name) => { await sleep(500); const s = await page.send('Page.captureScreenshot', { format: 'png' }); if (s.result?.data) { writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); console.log(`  picture ${name}.png`); } };
    const press = async (page, selector) => {
        const at = await until(() => on(page, (sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled) return null;
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector), 30_000, 200);
        if (!at) throw new Error(`${selector} could not be pressed`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await sized(1440);

    const workspace = (await cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id;
    const agents = [];
    for (const name of ['atlas', 'beacon']) {
        const added = await on(cdp, (ws, called) => window.genieTest.addAgent(ws, { name: called, purpose: 'Answers short questions.', provider: 'claude' }), workspace, name);
        if (!check(added?.ok === true, `0. ${name} is added, on Claude Code`, added?.reason)) throw new Error('no agent');
        agents.push({ id: added.id, name, off: name === 'atlas' });
    }
    const [atlas] = agents;
    const switched = await on(cdp, (id) => (window.genieTest.agents.setSkill ? window.genieTest : window.genie).agents.setSkill(id, 'release-word', false), atlas.id);
    check(switched?.ok === true, '0. the skill is switched off for atlas, and left on for beacon', JSON.stringify(switched));

    /** The two things looked at for each agent, in the chat and in its own window. */
    const judge = (n, agent, where, o) => {
        console.log(`  ${agent.name} ${where}: ${JSON.stringify(o)}`);
        if (agent.off) check(o !== null && o.over && !o.word, `${n}. ${where}: ${agent.name} cannot use the skill that is off for it`, JSON.stringify(o));
        else check(o !== null && o.answered > 0 && o.word, `${n}. ${where}: ${agent.name}, which has it on, is given its word`, JSON.stringify(o));
    };
    const BOX = '[data-chat="pinned"] [data-chat-composer]';
    for (const agent of agents) {
        step('1', `${agent.name}, in the chat`);
        await on(cdp, (id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, agent.id);
        await sleep(1_500);
        const mark = `chat-${agent.name}-${randomBytes(3).toString('hex')}`;
        await press(cdp, `${BOX} textarea, ${BOX} [contenteditable="true"]`);
        await cdp.send('Input.insertText', { text: question(mark) });
        await press(cdp, `${BOX} [data-react-fancy-prompt-input-send]`);
        const o = await until(async () => { const seen = outcome(mark); return seen?.over ? seen : null; }, 150_000, 1_000);
        judge('1', agent, 'in the chat', o ?? outcome(mark));
        if (!o) console.log(`  why: ${await whyOf(cdp, agent.id)}`);
        await sleep(2_000);
        await shot(cdp, `1-chat-${agent.name}`);
    }

    const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter((t) => t.type === 'page' && String(t.url).includes('takeover/'));
    for (const agent of agents) {
        step('2', `${agent.name}, in its Take Over window`);
        await on(cdp, (id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, agent.id);
        await sleep(1_500);
        await until(() => on(cdp, (id) => window.genieTest.agentDetail(id).then((d) => !d?.session?.inTurn), agent.id), 60_000);
        await press(cdp, '[data-action="take-over"]');
        const target = await until(async () => (await targets())[0] ?? null, 45_000);
        if (!check(target !== null, `2. the Take Over window of ${agent.name} opened`)) { await shot(cdp, `2-no-window-${agent.name}`); continue; }
        const tui = await Cdp.connect(target.webSocketDebuggerUrl, 'take over');
        await until(() => on(tui, () => document.querySelector('[data-surface="takeover"] .xterm') !== null), 30_000);
        await sleep(8_000);
        await shot(tui, `2-take-over-${agent.name}-open`);
        // The first start in a folder asks whether the workspace's own MCP servers are wanted, before it takes a word: no.
        // The press comes first: a window that was not pressed yet passes no key on.
        await press(tui, '[data-surface="takeover"] .xterm');
        for (const type of ['keyDown', 'keyUp']) await tui.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
        await sleep(6_000);
        await shot(tui, `2-take-over-${agent.name}-ready`);
        const mark = `window-${agent.name}-${randomBytes(3).toString('hex')}`;
        await press(tui, '[data-surface="takeover"] .xterm');
        await tui.send('Input.insertText', { text: question(mark) });
        await sleep(1_000);
        const enter = async () => { for (const type of ['keyDown', 'keyUp']) await tui.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }); };
        await enter();
        let waited = 0;
        const o = await until(async () => {
            const seen = outcome(mark);
            if (seen?.over) return seen;
            // It asks before it uses a skill, as in any terminal: the first answer is yes.
            if (seen !== null && seen.asked > seen.answered && ++waited % 5 === 0) { await shot(tui, `2-take-over-${agent.name}-asked`); await enter(); }
            return null;
        }, 150_000, 1_000);
        judge('2', agent, 'in the Take Over window', o ?? outcome(mark));
        await sleep(1_500);
        await shot(tui, `2-take-over-${agent.name}`);
        await tui.closed();
        await fetch(`http://127.0.0.1:${PORT}/json/close/${target.id}`).catch(() => {});
        await until(async () => ((await targets()).length === 0 ? true : null), 20_000);
    }

    step('3', 'the Skills page of atlas');
    for (const width of [1440, 480]) {
        await sized(width);
        await on(cdp, (id) => { window.location.hash = `#genie://agent/${id}?tab=settings&section=skills`; return true; }, atlas.id);
        await sleep(1_500);
        if (width === 1440) { const note = await on(cdp, () => document.querySelector('[data-skills-note]')?.textContent ?? null); check(/Take Over/.test(note ?? ''), '3. the Skills page says where the switch holds', note); }
        await shot(cdp, `3-skills-${width}`);
        // What Claude Code says of its own commands (Tynn #1844): the kind is not repeated in place of a description.
        // It may send no description at all, so `withWords` is said and not asked for; that words are kept is a unit test's (provider-commands).
        const list = await on(cdp, () => {
            const rows = [...document.querySelectorAll('[data-rail="extensions"] [data-command]')].map((li) => ({ name: li.dataset.command, about: li.querySelector('[data-command-about]')?.textContent?.trim() ?? null }));
            document.querySelector('[data-command-group="commands"]')?.scrollIntoView({ block: 'start' });
            return { rows: rows.length, without: rows.filter((r) => r.about === null).length, withWords: rows.filter((r) => r.about).length, repeated: rows.filter((r) => /^(command|skill)$/i.test(r.about ?? '')).map((r) => r.name) };
        });
        console.log(`  at ${width}: ${JSON.stringify(list)}`);
        check(list.rows > 5 && list.repeated.length === 0, `3. at ${width}: no row has the word for its kind as its description`, JSON.stringify(list));
        await shot(cdp, `3-commands-${width}`);
        await on(cdp, () => { document.querySelector('[data-field="command-search"]')?.scrollIntoView({ block: 'center' }); return true; });
        // The skill itself, with its switch off.
        await press(cdp, '[data-field="command-search"]');
        await cdp.send('Input.insertText', { text: 'release-word' });
        const shown = await until(() => on(cdp, () => document.querySelector('[data-skill-switch="release-word"]')?.getAttribute('data-skill-state') ?? null), 10_000);
        check(shown === 'off', `3. at ${width}: its switch is off on the page`, shown);
        await shot(cdp, `3-skill-off-${width}`);
        // The whole list again for the next width: the search is emptied by hand.
        await press(cdp, '[data-field="command-search"]');
        for (const [key, code, commands] of [['a', 65, ['selectAll']], ['Backspace', 8, ['deleteBackward']]]) {
            await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: code, modifiers: key === 'a' ? 2 : 0, commands });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code });
        }
    }
    const pageText = await on(cdp, () => document.body.innerText);
    check(!pageText.includes(token), '4. the token is not on the page');
    code = failures.length ? 1 : 0;
} catch (error) {
    console.log(`  FAIL  the run ended early — ${error instanceof Error ? error.message : String(error)}`);
    try { const s = await cdp?.send('Page.captureScreenshot', { format: 'png' }); if (s) writeFileSync(join(OUT, '99-where-it-ended.png'), Buffer.from(s.result.data, 'base64')); } catch { /* no page */ }
    for (const file of [h.hostLog, h.lifecycle]) console.log(`  ${file}\n${readOr(file).split('\n').slice(-30).map((l) => `    ${l.slice(0, 240).replaceAll(token, '[token]')}`).join('\n')}`);
} finally {
    const host = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (host) killHard(host);
}
console.log(code === 0 ? 'skill-off-real OK' : `skill-off-real FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
