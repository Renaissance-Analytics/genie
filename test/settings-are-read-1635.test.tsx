import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseRoute, formatRoute } from '../src/core/route.js';
import { NOT_DRAWN, RETIRED, sectionOf } from '../src/core/settings-nav.js';
import { searchSettings, SETTINGS } from '../src/core/settings.js';
import { runtimeDir } from '../src/main/paths.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { byAgentName } from '../src/renderer/components/ImportedAgents.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';

/*
 * A SETTING THAT IS SHOWN IS READ (Tynn #1635). Every setting must be read by code that acts on it. What does not count: the registry and the
 * menu, a comment, a list of names, saving it, and the control that shows it.
 */
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
/** Names only: the registry, the menu, and the list of what a repo file may not carry. */
const NAMES_ONLY = ['src/core/settings.ts', 'src/core/settings-nav.ts', 'src/core/workspace-save-guard.ts'];
const code = (text: string): string[] => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{(,])\/\/[^\n]*/g, '$1').split('\n')
    // Not a read: which names travel to a repo, a save, a change's name, the press of a control.
    .filter((l) => !/SAFETY_SETTINGS|^\s*\{ key: '\w+', setting: '|^\s*import /.test(l))
    .map((l) => l.replace(/kind: 'settings\.set', key: [\w']+/g, '').replace(/pressOfSetting\([^)]*\)|\bof="\w+"|\bset(For)?\((\w+, )?[\w']+,/g, '').replace(/\bkey [!=]== [\w']+/g, ''));
const SOURCE = sources('src').filter((f) => !NAMES_ONLY.includes(f)).map((f) => code(readFileSync(f, 'utf8')));
/** The lines that read `key`: out of the settings' values, by its name, or through a constant or a table that holds it. */
function readersOf(key: string, source: readonly (readonly string[])[] = SOURCE): string[] {
    const by = (word: string, held = ''): string[] => {
        const read = new RegExp(`(\\.|\\[')${word}\\b(?!\\()|\\bget\\('${word}'\\)|\\bnum\\('${word}'|\\[${word}[\\].[]${held}`);
        return source.flatMap((lines) => lines.filter((l) => l.includes(word) && read.test(l)));
    };
    const holders = source.flat().filter((l) => l.includes(`: '${key}'`) || l.includes(`= '${key}'`)).map((l) => /const (\w+)[^=]*=/.exec(l)?.[1]).filter((n): n is string => n !== undefined);
    return [...by(key), ...holders.flatMap((n) => by(n, `|\\(${n}\\)|\\b${n}\\[`))];
}
/** Read through a table or a pattern the search above cannot follow; each names the line that does it. */
const READ_BY: Readonly<Record<string, readonly [string, RegExp]>> = {
    limit_terminals: ['src/core/shell-limits.ts', /Number\(values\[LIMIT_KEYS\[kind\]\]\)/],
    limit_processes: ['src/core/shell-limits.ts', /Number\(values\[LIMIT_KEYS\[kind\]\]\)/],
};
const isSound = (key: string) => /^sound_/.test(key);

describe('every setting is read by something', () => {
    const live = SETTINGS.filter((s) => !RETIRED.includes(s.key));
    it('none is on a page, or kept, that nothing reads', () => {
        const unread = live.filter((s) => !isSound(s.key) && (READ_BY[s.key] ? !READ_BY[s.key]![1].test(readFileSync(READ_BY[s.key]![0], 'utf8')) : readersOf(s.key).length === 0)).map((s) => s.key);
        expect(unread).toEqual([]);
        expect(live.length).toBeGreaterThan(40);
        // It reads every source file for every setting, which takes more than five seconds on a busy machine.
    }, 30_000);
    it('the sounds are read by their kind', () => {
        expect(readFileSync('src/core/alerts.ts', 'utf8')).toMatch(/settings\[`sound_\$\{kind\}/);
    });
    it('CONTROL: a name in a list, a comment, a save or a control is no reader; a read is one', () => {
        for (const l of ["const SAFETY_SETTINGS = ['some_key'];", '// values.some_key', "onAction({ kind: 'settings.set', key: 'some_key', value: v })", "<X {...pressOfSetting('some_key')} />", "await settings.set('some_key', true)", "    { key: 'some', setting: 'some_key' },", "    'other', 'some_key',"]) expect(readersOf('some_key', [code(l)]), l).toEqual([]);
        for (const l of ["if (values.some_key === true) go();", "const v = settings.snapshot()['some_key'];", "settings.get('some_key')"]) expect(readersOf('some_key', [code(l)]), l).toHaveLength(1);
        expect(readersOf('some_key', [code("export const SOME = 'some_key';")])).toEqual([]);
        expect(readersOf('some_key', [code("export const SOME = 'some_key';"), code('const v = values[SOME];')])).toHaveLength(1);
    });
});

describe('the two settings that did nothing', () => {
    it('are on no page and found by no search', () => {
        expect([...RETIRED].sort()).toEqual(['approval_gates', 'sidebar_width']);
        for (const key of RETIRED) { expect(sectionOf(key), key).toBeNull(); expect(NOT_DRAWN, key).toContain(key); expect(searchSettings(key).map((s) => s.key)).not.toContain(key); }
        for (const q of ['approval gates', 'sidebar width']) expect(searchSettings(q)).toEqual([]);
    });
    it('what is stored of them stays, through a save of something else', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-1635-')), file = join(runtimeDir(dir), 'settings.json');
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify({ approval_gates: 'all', sidebar_width: '300', __workspaces: { w1: { approval_gates: 'none' } } }));
        const s = await SettingsStore.open(dir);
        await s.set('do_not_disturb', true);
        expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ approval_gates: 'all', sidebar_width: '300', do_not_disturb: true, __workspaces: { w1: { approval_gates: 'none' } } });
        await rm(dir, { recursive: true, force: true });
    });
});

const row = (id: string, name: string, provider: string, workspaceId: string, fidelity = 'declared') => ({ id, name, provider, workspaceId, fidelity, state: 'idle' });
const AGENTS = [row('a1', 'atlas', 'claude', 'w1'), row('a2', 'wren', 'codex', 'w1'), row('a3', 'finch', 'claude', 'w2'), row('a4', 'seen', 'claude', 'w1', 'observed')] as never[];
const ops = { asleep: false, agentCount: 2, removePreview: false, lastOutcome: null, onHibernate: () => {}, onWake: () => {}, onPreviewRemove: () => {}, onConfirmRemove: () => {}, onCancelRemove: () => {},
    settings: { values: { agent_cap: '2' }, overridden: [], onSet: () => {}, onReset: () => {} } } as unknown as WorkspaceOpsProps;
const workspacePage = (agents: never[]) => renderToStaticMarkup(<Workspace view="settings" workspace={{ id: 'w1', name: 'shop', path: '/w/shop' }} terminals={NO_TERMINALS} ops={ops} rows={agents} />);
const settingsPage = (section: 'workspace-defaults' | 'general', query?: string) => renderToStaticMarkup(
    <SettingsSurface onAction={() => {}} onNavigate={() => {}} section={section} workspaces={[]} {...(query ? { query } : {})} data={{ ...EMPTY_FEATURES, settings: { values: {} } }} />);
const line = (html: string) => /<(li|div)[^>]*data-tools-setting-is[\s\S]*?<\/\1>/.exec(html)?.[0] ?? '';
const ways = (html: string) => [...line(html).matchAll(/href="#([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));

describe('what a person reads in a choice', () => {
    it('a provider by its name and a layout in words, never the stored value', () => {
        for (const html of [workspacePage(AGENTS), settingsPage('workspace-defaults')]) {
            expect(html).toMatch(/Provider for new agents/);
            expect(html).toContain('Claude Code');
            for (const raw of ['claude', 'codex', 'single']) expect(html, raw).not.toMatch(new RegExp(`>${raw}<`));
        }
        expect(workspacePage(AGENTS)).toContain('One at a time');
        const labels = (key: string) => { const s = SETTINGS.find((d) => d.key === key)!; return s.type === 'enum' ? s.options.map((o) => s.optionLabels?.[o]) : []; };
        expect(labels('default_agent')).toEqual(['Claude Code', 'Codex']);
        expect(labels('panel_layout')).toEqual(['One at a time', 'Two columns', 'Two rows', '2×2 grid']);
    });
});

describe('where it is set instead', () => {
    it('a workspace’s Settings say so, with a way to each of its own Claude agents and to no other', () => {
        const html = workspacePage(AGENTS);
        expect(html).not.toContain('data-ws-setting="approval_gates"');
        expect(line(html)).toMatch(/Settings, Permissions, Tools/);
        expect(line(html)).toMatch(/A Codex agent has no such setting/);
        expect(ways(html)).toEqual(['genie://agent/a1?tab=settings&section=permissions']);
        expect(line(html)).toContain('atlas');
    });
    it('they stand in the order of the Agents list below, however they come', () => {
        const names = ['swift', 'atlas', 'finch', 'Cedar', 'heron', 'cedar-2'];
        const html = workspacePage(names.map((n, i) => row(`a${i}`, n, 'claude', 'w1')) as never[]);
        expect([...line(html).matchAll(/title="Open ([^’]+)’s permissions"/g)].map((m) => m[1])).toEqual(['atlas', 'Cedar', 'cedar-2', 'finch', 'heron', 'swift']);
        expect([...names].map((name) => ({ name })).sort(byAgentName).map((a) => a.name)).toEqual(['atlas', 'Cedar', 'cedar-2', 'finch', 'heron', 'swift']);
        expect(readFileSync('src/renderer/components/ImportedAgents.tsx', 'utf8').match(/\.sort\(byAgentName\)/g)).toHaveLength(2);
    });
    it('a workspace without a Claude agent: the words, and no way to nowhere', () => {
        expect(ways(workspacePage([AGENTS[1]!]))).toEqual([]);
        expect(line(workspacePage([AGENTS[1]!]))).toMatch(/A Codex agent has no such setting/);
    });
    it('the defaults for workspaces: the words alone, no list of agents', () => {
        const html = settingsPage('workspace-defaults');
        expect(line(html)).toMatch(/Settings, Permissions, Tools/);
        expect(ways(html)).toEqual([]);
        expect(line(settingsPage('general'))).toBe('');
    });
    it('a search for approvals finds that line, and no other search does', () => {
        for (const q of ['approval', 'Approval gates']) { expect(line(settingsPage('general', q)), q).toMatch(/Settings, Permissions, Tools/); expect(settingsPage('general', q)).not.toContain('No setting matches'); }
        expect(line(settingsPage('general', 'theme'))).toBe('');
        expect(settingsPage('general', 'zzz')).toContain('No setting matches');
    });
    it('the way there opens Permissions; a link that names no page of them opens the first', () => {
        const at = parseRoute('genie://agent/a1?tab=settings&section=permissions');
        expect(at).toMatchObject({ surface: 'agent', agentId: 'a1', tab: 'settings', section: 'permissions' });
        expect(formatRoute(at)).toContain('section=permissions');
        expect(parseRoute('genie://agent/a1?tab=settings&section=nonsense')).not.toHaveProperty('section');
        expect(parseRoute('genie://agent/a1?tab=stream&section=permissions')).not.toHaveProperty('section');
        const agent = (section?: 'permissions') => renderToStaticMarkup(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }} session={null} rows={[]} tab="settings" {...(section ? { settingsSection: section } : {})} lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} onLanes={() => {}}
            ops={{ permissions: 'all', onSetPermissions: () => {}, accessScope: 'self', onSetAccessScope: () => {}, lastOutcome: null, deletePreview: null } as never} />);
        expect(agent('permissions')).toContain('data-permissions="all"');
        expect(agent()).not.toContain('data-permissions="all"');
    });
    it('and one can go on from there to the other pages', () => {
        expect(readFileSync('src/renderer/components/AgentView.tsx', 'utf8')).toMatch(/settingsSectionShown\(sections, ownSettingsSection \?\? settingsSectionProp\)/);
    });
});
