// @vitest-environment happy-dom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { leavingWords, outlookWords } from '../src/core/agent-archive.js';
import { TynnVersionMismatch } from '../src/core/tynn-api-version.js';
import { TynnTooOldError } from '../src/core/tynn-too-old.js';
import { isNoTynn } from '../src/core/take-over-tynn.js';
import { agentArchive } from '../src/main/agent-archive.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';
import { NO_TERMINALS, NO_UPDATES, type GenieBridge, type UpdateState } from '../src/renderer/bridge.js';
import { TakeOverWindow } from '../src/renderer/components/TakeOverWindow.js';
import { guardMismatch, TynnMismatchNotice } from '../src/renderer/components/TynnMismatchNotice.js';
import { TynnKeyStrip } from '../src/renderer/components/TynnKeyStrip.js';
import { TynnTooOldContext } from '../src/renderer/components/TynnTooOldNotice.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * GENIE AND TYNN TOO FAR APART (Tynn #1313). Then Genie asks Tynn nothing, so "Tynn did not answer" is not why an agent has no
 * Tynn: it is said which of the two is too old, and Genie's own update is a button away. A Tynn that does not answer is still that.
 */
registerAppIcons();
const APART = [
    ['this Tynn is older', () => new TynnVersionMismatch('update-tynn', 'older'), 'update-tynn', /Tynn is too old for this Genie/],
    ['this Tynn is newer', () => new TynnVersionMismatch('update-genie', 'newer'), 'update-genie', /This Genie is too old for Tynn|this Genie is too old for Tynn/],
    ['Tynn no longer takes this Genie', () => new TynnTooOldError({ minGenie: '2.0.0', reason: 'too old' }), 'update-genie', /[Tt]his Genie is too old for Tynn/],
    ['the version could not be checked', () => new TynnVersionMismatch('unchecked-403', 'a page'), 'unchecked-403', /Genie could not check Tynn’s version \(status 403\)/],
] as const;
const NO_ANSWER = /did not answer|could not be reached|does not answer|once Tynn answers/;

let dir: string, box: HTMLDivElement, root: Root;
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    dir = await mkdtemp(join(tmpdir(), 'versions-apart-1313-')); await mkdir(join(dir, 'ws')); await writeFile(join(dir, 'ws', 'project.json'), JSON.stringify({ tynn: { projectId: 'project-42' } }));
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

/** An agent's keys, with a Tynn that `says`: throws, or answers this status and body. */
function keysWith(says: (path: string, method: string) => unknown) {
    const held = new Map<string, string>(), asked: string[] = [];
    const account = { status: () => ({ signedIn: true }), userId: () => 'user-7', savedUserId: () => 'user-7', request: async (path: string, init: { method: string }) => { asked.push(path); return says(path, init.method); } };
    const keys = hostAgentKeys({ vaultFile: join(dir, 'home', 'agents.json'), tynn: () => account as never, workspaces: () => [{ id: 'workspace', path: join(dir, 'ws') }], takeOverWaitMs: 5_000,
        keychain: { probe: async () => ({ ok: true as const }), get: async (name: string) => { const value = held.get(name); return value === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value }; },
            set: async (name: string, value: string) => { held.set(name, value); return { ok: true as const }; }, delete: async (name: string) => { held.delete(name); return { ok: true as const }; } } });
    return { keys, asked, agent: agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }) };
}

describe('an agent with no key', () => {
    it.each(APART)('%s: its Take Over and its chat say which side is too old', async (_name, error, why, words) => {
        const t = keysWith(() => { throw error(); });
        expect(await t.keys.takeOver(t.agent)).toEqual({ server: null, why });
        const chat = await t.keys(t.agent, join(dir, 'ws'));
        expect(chat.servers).toEqual([]);
        expect(chat.note).toMatch(words);
        expect(chat.note).not.toMatch(NO_ANSWER);
    });

    it('the very answer that says so is read as well, before the account refuses by itself', async () => {
        const t = keysWith(() => ({ ok: false, status: 400, json: async () => ({ code: 'version', supported: ['2020-01-01'] }) }));
        expect(await t.keys.takeOver(t.agent)).toEqual({ server: null, why: 'update-tynn' });
    });

    it('CONTROL: a Tynn that does not answer is still said as that', async () => {
        for (const says of [() => { throw new Error('fetch failed'); }, () => { throw Object.assign(new Error('another error, with a kind of its own'), { kind: 'update-tynn' }); }, () => ({ ok: false, status: 503, json: async () => null })]) {
            const t = keysWith(says);
            expect(await t.keys.takeOver(t.agent)).toEqual({ server: null, why: 'offline' });
            expect((await t.keys(t.agent, join(dir, 'ws'))).note).toMatch(NO_ANSWER);
        }
    });

    it.each(APART)('%s: the key an agent already has is used as it is, and it is never made a second time', async (_name, error) => {
        let apart = false, made = 0;
        const row = { id: 'remote-1', name: 'atlas', external_id: '', status: 'active', tokens: [] as { public_id: string; active: boolean }[] };
        const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
        const t = keysWith((path, method) => {
            if (apart) throw error();
            if (path.endsWith('/agents')) return method === 'GET' ? reply({ project_id: 'project-42', agents: row.external_id ? [row] : [] }) : (row.external_id = t.agent.id, reply({ created: true, agent: row }));
            made += 1; row.tokens.push({ public_id: '0'.repeat(26), active: true });
            return reply({ token: `rpk_${'0'.repeat(26)}.${'cd'.repeat(32)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
        });
        const before = await t.keys.takeOver(t.agent);
        expect(before.server).not.toBeNull();
        apart = true;
        expect((await t.keys.takeOver(t.agent)).server).toEqual(before.server);
        expect((await t.keys(t.agent, join(dir, 'ws'))).servers).toHaveLength(1);
        expect(made).toBe(1);
    });

    it('CONTROL: any other refusal is not a version', async () => {
        const t = keysWith(() => ({ ok: false, status: 400, json: async () => ({ code: 'validation' }) }));
        expect(await t.keys.takeOver(t.agent)).toEqual({ server: null, why: 'refused' });
    });
});

const updates = (over: Partial<UpdateState> = {}): GenieBridge['updates'] => ({
    ...NO_UPDATES, state: async () => ({ phase: 'idle', version: null, percent: null, error: null, checkedAt: null, ...over }), check: vi.fn(NO_UPDATES.check), download: vi.fn(async () => true),
});
const show = async (node: React.ReactNode) => { await act(async () => { root.render(node); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = () => box.querySelector<HTMLButtonElement>('[data-tynn-update]');

describe('the Take Over window', () => {
    const open = (noTynn: string, u: GenieBridge['updates'] | undefined) => show(<TakeOverWindow terminalId="term_1" terminals={NO_TERMINALS} noTynn={noTynn as never} updates={u} />);

    it('Genie is the older: one button, and it is Genie’s own update', async () => {
        const u = updates();
        await open('update-genie', u);
        expect(box.textContent).toContain('This agent has no Tynn in this window: this Genie is too old for Tynn.');
        await act(async () => { button()!.click(); });
        expect(u.check).toHaveBeenCalledTimes(1);
    });

    it('an update that is there is downloaded by that button', async () => {
        const u = updates({ phase: 'available', version: '9.9.9' });
        await open('update-genie', u);
        expect(button()!.textContent).toContain('9.9.9');
        await act(async () => { button()!.click(); });
        expect(u.download).toHaveBeenCalledTimes(1);
    });

    it('Tynn is the older: said, with no button, since Genie’s update does not help', async () => {
        await open('update-tynn', updates());
        expect(box.textContent).toContain('This agent has no Tynn in this window: Tynn is too old for this Genie.');
        expect(button()).toBeNull();
    });

    it('the version could not be checked: said with the status, no side is called too old, and there is no button', async () => {
        await open('unchecked-403', updates());
        expect(box.textContent).toContain('Genie could not check Tynn’s version (status 403).');
        expect(box.textContent).not.toMatch(/too old|Update Genie/);
        expect(button()).toBeNull();
    });

    it('CONTROL: only a status is taken from the window’s address', () => {
        expect(['unchecked-403', 'update-tynn', 'offline'].every(isNoTynn)).toBe(true);
        expect(['unchecked-', 'unchecked-4030', 'unchecked-<b>', 'unchecked', 'unchecked-999'].some(isNoTynn)).toBe(false);
    });

    it('CONTROL: no answer has no button, nor has a window with no update of its own', async () => {
        await open('offline', updates());
        expect(box.textContent).toContain('Tynn did not answer');
        expect(button()).toBeNull();
        await open('update-genie', undefined);
        expect(button()).toBeNull();
    });
});

describe('the agent’s page', () => {
    const strip = (state: string) => show(<TynnTooOldContext.Provider value={{ tooOld: null, updates: { state: null, check: () => {}, download: () => {}, install: () => {} } }}><TynnKeyStrip state={state as never} onRenew={async () => ({ ok: true, made: true })} /></TynnTooOldContext.Provider>);

    it('says which side it is; only Genie’s has the button, and no new key is offered', async () => {
        await strip('update-genie');
        expect(box.textContent).toMatch(/This Genie is too old for Tynn/); expect(button()).not.toBeNull();
        expect(box.querySelector('[data-action="renew-tynn-key"]')).toBeNull();
        await strip('update-tynn');
        expect(box.textContent).toMatch(/Tynn is too old for this Genie/); expect(button()).toBeNull();
        expect(box.querySelector('[data-action="renew-tynn-key"]')).toBeNull();
        await strip('unchecked-403');
        expect(box.textContent).toMatch(/could not check Tynn’s version \(status 403\)/); expect(button()).toBeNull();
        expect(box.querySelector('[data-action="renew-tynn-key"]')).toBeNull();
    });
});

it('the Tynn tab: the version could not be checked has its own title, Check again, and no update', async () => {
    const seen: unknown[] = [], shown = { kind: 'unchecked-403' as const, reason: 'Genie could not check Tynn’s version: 403' };
    const host = guardMismatch({ read: async () => ({ ok: false, state: 'mismatch', ...shown }) }, (m) => seen.push(m));
    await host.read();
    expect(seen).toEqual([shown]);
    await show(<TynnMismatchNotice shown={shown} updates={{ state: null, check: () => {}, download: () => {}, install: () => {} }} onRecheck={() => {}} />);
    expect(box.querySelector('h2')!.textContent).toBe('Tynn’s version is not known');
    expect(box.querySelector('[data-tynn-recheck]')).not.toBeNull();
    expect(button()).toBeNull();
});

it('the window is newer than the host that runs the agent: it is the host that is updated, from the Updates window', async () => {
    const openLauncher = vi.fn(), check = vi.fn();
    await show(<TynnTooOldContext.Provider value={{ tooOld: null, hostOlder: { host: '1.0.0', client: '2.0.0' }, updates: { state: null, check, download: () => {}, install: () => {}, openLauncher } }}><TynnKeyStrip state="update-genie" /></TynnTooOldContext.Provider>);
    expect(box.textContent).toContain('The host that runs this agent is Genie 1.0.0; this window is 2.0.0.');
    await act(async () => { button()!.click(); });
    expect(openLauncher).toHaveBeenCalledTimes(1);
    expect(check).not.toHaveBeenCalled();
});

describe('an agent that is deleted', () => {
    const deletedWith = async (says: () => unknown) => {
        const disk: { text: string | null } = { text: null }, tynn = { status: () => ({ signedIn: true }), userId: () => 'user-7', request: async () => says() };
        const archive = agentArchive({
            file: { read: async () => disk.text, write: async (text: string) => { disk.text = text; }, setAside: async () => { disk.text = null; } }, onChange: () => {}, tynn: () => tynn,
            placeOf: async () => ({ userId: 'user-7', projectId: 'project-42', remoteId: 'remote-1' }), placeTaken: async () => false, projectOf: async () => 'project-42',
            registered: () => false, putBack: async () => null, restored: async () => {}, schedule: () => () => {}, now: () => 1_000,
        } as unknown as Parameters<typeof agentArchive>[0]);
        return { outlook: await archive.outlook('agent_a'), restore: await archive.restore('ws', 'remote-1') };
    };

    it.each(APART)('%s: the question before it and a Restore say so', async (_name, error, why, words) => {
        const got = await deletedWith(() => { throw error(); });
        expect(got.outlook).toBe(why);
        expect(outlookWords(got.outlook)).toMatch(words);
        expect(got.restore).toMatchObject({ ok: false, reason: expect.stringMatching(words) });
        expect(leavingWords(why as never)).toMatch(words);
        for (const said of [outlookWords(got.outlook), leavingWords(why as never)]) expect(said).not.toMatch(NO_ANSWER);
    });

    it('CONTROL: no answer is still no answer', async () => {
        const got = await deletedWith(() => { throw new Error('fetch failed'); });
        expect(got.outlook).toBe('no-answer');
        expect(got.restore).toEqual({ ok: false, reason: 'Tynn did not answer. Try again.' });
    });
});
