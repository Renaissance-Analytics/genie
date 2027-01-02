import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { OS_WORKSPACE } from '../src/core/os-agent.js';
import { NEEDS_PERSON, SecurityNoticeBook, securityAlertOf, type SecurityNoticeFile } from '../src/core/security-notices.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { genieTools, type Caller } from '../src/main/mcp-tools.js';
import { SecurityAlertsHost } from '../src/main/security-alerts-host.js';
import { rmHome } from './helpers/mail.js';

/** AN AGENT ANSWERS FOR ITS OWN WORKSPACE'S ALERTS (Tynn #1762), as it calls `checkIssues`: the tool, the host's alerts and the book kept of them. */
const NOW = Date.UTC(2026, 11, 31, 12);
const PROJECTS: Record<string, string> = { shop: 'project-shop', shop2: 'project-shop', notes: 'project-notes' };
const alert = (n: number, project: string | undefined, kind = 'dependabot') => securityAlertOf({ kind, key: `acme/app:${kind}:${n}`, number: n, title: `Parser ${n}`, url: `https://github.com/acme/app/security/${kind}/${n}`, updatedAt: 't', owner: 'acme', repo: 'acme/app', severity: 'high' } as never, NOW, project);

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1762-')); });
afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

const world = async () => {
    let kept: SecurityNoticeFile | null = null;
    const saves: number[] = [], asked: string[] = [];
    const book = new SecurityNoticeBook({ load: () => kept, save: (file) => { kept = structuredClone(file) as SecurityNoticeFile; saves.push(1); } });
    const alerts = new SecurityAlertsHost({ book, read: async (path) => { asked.push(path); throw new Error('not signed in'); }, every: () => () => {}, projectOf: (workspaceId) => PROJECTS[workspaceId] ?? null });
    const callers = new Map<string, Caller>();
    for (const workspaceId of ['shop', 'shop2', 'notes', 'unlinked', OS_WORKSPACE]) {
        const record = agentRecord({ id: mintAgentId(), workspaceId, provider: 'claude', name: `atlas-${workspaceId.replaceAll('_', '')}` });
        callers.set(workspaceId, { agentId: record.id, agentName: record.name, workspaceId, workspacePath: `/w/${workspaceId}` });
    }
    const inbox = await InboxStore.open(dir), attention = await AttentionStore.open(dir, inbox);
    const tool = genieTools({
        inbox, attention, roster: () => [], resolveCaller: (id) => callers.get(id) ?? null, userActive: () => true, glow: () => true, thumbsUp: () => {},
        securityNotices: { handled: (workspaceId, ref, mark, agentId) => alerts.handled(ref, { ...mark, at: NOW }, { workspaceId, agentId }) },
    }).find((t) => t.definition.name === 'checkIssues')!;
    const say = async (workspaceId: string, args: JsonObject) => JSON.parse((await tool.handler({ terminalId: workspaceId, action: 'handled', outcome: 'fixed', note: 'updated it', ...args }, { server: 'genie', tool: 'checkIssues', headers: {} })).text) as { ok: boolean; reason?: string };
    const wordOn = (n: number, kind = 'dependabot') => book.items().find((i) => i.link?.endsWith(`/${kind}/${n}`))?.handled ?? '';
    return { book, alerts, say, saves, asked, wordOn, callers, kept: () => JSON.stringify(kept) };
};

describe('an agent answers for its own workspace’s alerts', () => {
    it('its word on one of its own is taken, also from a second workspace of the same project', async () => {
        const w = await world(); w.book.add([alert(1, 'project-shop'), alert(2, 'project-shop')]);
        expect(await w.say('shop', { ref: 'acme/app#1' })).toMatchObject({ ok: true });
        expect(await w.say('shop2', { ref: 'acme/app#2' })).toMatchObject({ ok: true });
        expect(w.wordOn(1)).toContain('atlas-shop'); expect(w.wordOn(2)).toContain('atlas-shop2');
    });

    for (const [name, workspace] of [['of another workspace', 'notes'], ['of a workspace that is in no Tynn project', 'unlinked']] as const) {
        it(`one ${name} is refused in plain words, and nothing changes: by its ref, by its page, and when it asks for the person`, async () => {
            const w = await world(); w.book.add([alert(1, 'project-shop')]);
            const before = w.kept(), saved = w.saves.length;
            for (const args of [{ ref: 'acme/app#1' }, { ref: 'https://github.com/acme/app/security/dependabot/1' }, { ref: 'acme/app#1', outcome: NEEDS_PERSON, note: 'look at this' }]) {
                const said = await w.say(workspace, args);
                expect(said.ok).toBe(false);
                // The very words of one that nobody has.
                const nobodys = args.ref.replace(/1$/, '9');
                expect(said.reason).toBe((await w.say(workspace, { ...args, ref: nobodys })).reason?.replace(nobodys, args.ref));
                expect(said.reason).toMatch(/of this workspace is kept here/);
            }
            expect(w.kept()).toBe(before); expect(w.saves.length).toBe(saved); expect(w.asked).toEqual([]); expect(w.wordOn(1)).toBe('');
        });
    }

    it('two alerts with one number: it is its own that is meant, and only two of its own are more than one', async () => {
        const w = await world(); w.book.add([alert(1, 'project-notes', 'code-scanning'), alert(1, 'project-shop')]);
        expect(await w.say('shop', { ref: 'acme/app#1' })).toMatchObject({ ok: true });
        expect(w.wordOn(1)).toContain('atlas-shop'); expect(w.wordOn(1, 'code-scanning')).toBe('');
        w.book.add([alert(1, 'project-shop', 'code-scanning')]);
        expect((await w.say('shop', { ref: 'acme/app#1' })).reason).toMatch(/more than one open alert/);
    });

    it('one of an earlier Genie, whose project is not known yet: only an agent it was given to answers for it', async () => {
        const w = await world(), one = alert(1, undefined)!; w.book.add([one]);
        expect((await w.say('shop', { ref: 'acme/app#1' })).ok).toBe(false);
        const { agentId, agentName } = w.callers.get('shop')!;
        w.book.hand({ stage: 'has', keys: [one.key], agent: { id: agentId, name: agentName } });
        expect(await w.say('shop', { ref: 'acme/app#1' })).toMatchObject({ ok: true });
        expect((await w.say('notes', { ref: 'acme/app#1' })).ok).toBe(false);
    });

    it('Genie’s own assistant answers for any of them, and one that is not here is said to be not here', async () => {
        const w = await world(); w.book.add([alert(1, 'project-shop')]);
        expect(await w.say(OS_WORKSPACE, { ref: 'acme/app#1' })).toMatchObject({ ok: true });
        expect((await w.say('notes', { ref: 'acme/app#9' })).reason).toMatch(/no security alert acme\/app#9 of this workspace is kept here/);
    });
});
