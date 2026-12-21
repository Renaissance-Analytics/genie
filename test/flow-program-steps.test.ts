import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as builtin from '../src/core/builtin-flow-nodes.js';
import { catalogFlowKinds } from '../src/core/catalog-projections.js';
import type { FileAddedProps } from '../src/core/file-trigger.js';
import { canonicalKind, isTriggerKind, saveProblems } from '../src/core/flow-canvas.js';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { validateFlowForm } from '../src/core/forms.js';
import { mintAgentId } from '../src/core/identity.js';
import type { OutsideMailProps } from '../src/core/outside-comms.js';
import type { FlowPorts } from '../src/main/flow-executors.js';
import { importFlowDocument } from '../src/main/flow-kinds.js';
import { createFlowRunner } from '../src/main/flow-runner.js';
import { FlowScheduler } from '../src/main/flow-scheduler.js';
import { FlowStore } from '../src/main/flow-store.js';
import { ensureFlowToolKinds, FLOW_TOOLS } from '../src/main/flow-tools.js';
import { flowTools } from '../src/main/mcp-tools-flows.js';
import { runtimeDir } from '../src/main/paths.js';

/**
 * ONE RULE FOR TEMPLATED VALUES IN PROGRAM STEPS (Tynn #1144). In a flow that a file or another workstation's mail starts, a
 * step that runs a command or starts a program names no `{{…}}` value: its settings are fixed when the flow is saved. The rule
 * is the same for both triggers and at every door (the canvas, the form, an agent's create, a run), and which steps it covers
 * is declared with the steps themselves (core/builtin-flow-nodes.ts).
 */

const WS = 'ws_docs';
const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0) => ({ id, kind, position: { x, y: 0 }, config });
type N = ReturnType<typeof node>;
const flowDoc = (trigger: N, ...steps: N[]) => ({
    $schema: FLOW_SCHEMA_URL, version: 1,
    graph: { nodes: [trigger, ...steps], edges: steps.map((s, i) => ({ id: `e${i}`, source: i === 0 ? trigger.id : steps[i - 1]!.id, target: s.id })) },
});
const TRIGGERS = { file: node('t', 'genie/file_added', { workspace: WS }), mail: node('t', 'genie/outside_mail', { workspace: WS }) } as const;
const VALUE = { file: '{{in.name}}', mail: '{{in.text}}' } as const;
const scheduled = node('t', 'schedule_trigger', { cron: '0 3 * * *' });

/** Every program step with a value in each place it can sit: a setting, a list, an object, a folder. */
const templatedSteps = (value: string): Array<[string, N]> => [
    ['a command', node('s', 'genie/terminal_run', { workspace: WS, command: `echo ${value}` })],
    ['a command’s folder', node('s', 'genie/terminal_run', { workspace: WS, command: 'ls', cwd: value })],
    ['a background process', node('s', '@genie/processes', { action: 'add', name: 'watch', command: `echo ${value}` })],
    ['a background process’s environment', node('s', '@genie/processes', { action: 'add', name: 'watch', command: 'npm run watch', env: { NAME: value } })],
    ['a terminal', node('s', '@genie/manageTerminals', { action: 'create', command: `echo ${value}` })],
    ['a site', node('s', '@genie/sites', { action: 'add', name: 'docs', mode: 'proxy', devCommand: `npm run dev ${value}` })],
    ['a service', node('s', '@genie/services', { action: 'add', engine: 'custom', image: value })],
    ['a value in a list', node('s', '@genie/services', { action: 'add', engine: 'custom', args: ['--name', value] })],
    ['a tool step by its other name', node('s', 'genie.processes', { action: 'add', name: 'watch', command: `echo ${value}` })],
];
const refusal = (d: unknown): string => { const r = importFlowDocument(d); return r.ok ? '' : r.problems.join('; '); };
/** What Genie says about the RULE: other problems (a field a tool's schema wants) are the engine's and not this file's. */
const ruled = (words: string): boolean => /cannot put a value into a step that runs a command or starts a program/.test(words);

const FILE: FileAddedProps = { workspaceId: WS, path: '/w/in/a.txt', relPath: 'in/a.txt', name: 'a.txt', extension: 'txt', sizeBytes: 1 };
const MAIL: OutsideMailProps = { id: 'msg_1', from: 'kai@shop@BetaBox', to: 'rhea', toAgentId: 'agent_r', workspaceId: WS, station: 'BetaBox', text: 'the build is green', sentAt: '2026-12-20T11:59:00.000Z' };
const fired = { file: { nodeId: 't', file: FILE }, mail: { nodeId: 't', mail: MAIL } } as const;

/** Every effect a run can have, recorded. */
function recorder(): { ports: FlowPorts; did: unknown[][] } {
    const did: unknown[][] = [];
    return {
        did,
        ports: {
            runCommand: async (_w, command, cwd) => { did.push(['command', command, cwd]); return { exitCode: 0, output: 'ok' }; },
            promptAgent: async (address, text) => { did.push(['prompt', address, text]); return 'done'; },
            addKnowledge: async (input) => { did.push(['knowledge', input.title]); return { id: 'k' }; },
            moveFile: async (_w, from, to) => { did.push(['move', from, to]); return { from, to: `${to}/a.txt` }; },
            callTool: async (tool, args) => { did.push(['tool', tool, args]); return { ok: true, result: {} }; },
        },
    };
}
const run = (document: unknown, trigger: keyof typeof fired, ports: FlowPorts) =>
    createFlowRunner({ asleep: () => false, ports: () => ports })({ id: 'f', workspaceId: WS, name: 'n', armed: true, document } as never, fired[trigger]);

let dir = '';
beforeEach(async () => { ensureFlowToolKinds(); dir = await mkdtemp(join(tmpdir(), 'flow-program-steps-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe.each(['file', 'mail'] as const)('a flow the %s trigger starts: a program step takes no templated value', (trigger) => {
    const cases = templatedSteps(VALUE[trigger]);

    it.each(cases)('%s: refused on save, on its node, with the reason', (_name, step) => {
        const document = flowDoc(TRIGGERS[trigger], step);
        expect(refusal(document)).toMatch(/node s: .*cannot put a value into a step that runs a command or starts a program/);
        const onNode = saveProblems(document, { workspaces: [WS], agentProblem: () => null }).filter((p) => ruled(p.message));
        expect(onNode.map((p) => p.nodeId)).toEqual(['s']);
        expect(validateFlowForm({ workspaceId: WS, name: 'n', document, armed: false }).filter((p) => ruled(p.message))).toHaveLength(1);
    });

    it.each(cases)('%s: refused when an agent creates it; nothing is stored', async (_name, step) => {
        const store = await FlowStore.open(dir);
        const [flows] = flowTools({ resolveCaller: () => ({ agentId: mintAgentId(), agentName: 'atlas', workspaceId: WS, workspacePath: dir }), flows: { store, runNow: async () => {} } } as never);
        const r = await flows!.handler({ terminalId: 't', action: 'create', name: 'n', document: flowDoc(TRIGGERS[trigger], step) } as never, { server: 'genie', tool: 'flows', headers: {} } as never);
        expect(r.isError).toBe(true);
        expect(ruled(r.text)).toBe(true);
        expect(store.list(WS)).toEqual([]);
    });

    it.each(cases)('%s: refused at a run; no step starts', async (_name, step) => {
        const { ports, did } = recorder();
        const r = await run(flowDoc(TRIGGERS[trigger], node('p', 'genie/agent_prompt', { agent: 'rhea@docs', prompt: 'hello' }), step), trigger, ports);
        expect(r.outcome).toBe('failed');
        expect(ruled((r as { reason?: string }).reason ?? '')).toBe(true);
        expect(did).toEqual([]);
    });

    it('a value handed on by an earlier step is a value too', () => {
        const steps = [node('p', 'genie/agent_prompt', { agent: 'rhea@docs', prompt: VALUE[trigger], waitForReply: true }), node('s', '@genie/processes', { action: 'add', name: 'x', command: 'echo {{in.reply}}' })];
        expect(refusal(flowDoc(TRIGGERS[trigger], ...steps))).toMatch(/node s: /);
    });

    it('fixed settings are taken, and run as written', async () => {
        const { ports, did } = recorder();
        const document = flowDoc(TRIGGERS[trigger], node('s', 'genie/terminal_run', { workspace: WS, command: 'npm run thumbnails', cwd: 'repos/app' }), node('q', '@genie/processes', { action: 'list' }));
        expect(refusal(document)).toBe('');
        expect(await run(document, trigger, ports)).toMatchObject({ outcome: 'ran' });
        expect(did).toEqual([['command', 'npm run thumbnails', 'repos/app'], ['tool', 'processes', { action: 'list' }]]);
    });

    it('a step that only carries data takes values as before', async () => {
        const { ports, did } = recorder();
        const document = flowDoc(TRIGGERS[trigger], node('s', 'genie/agent_prompt', { agent: 'rhea@docs', prompt: `about ${VALUE[trigger]}` }));
        expect(refusal(document)).toBe('');
        expect(await run(document, trigger, ports)).toMatchObject({ outcome: 'ran' });
        expect(did).toEqual([['prompt', 'rhea@docs', `about ${trigger === 'file' ? 'a.txt' : 'the build is green'}`]]);
    });
});

describe('around the rule', () => {
    it('Move a file takes the file that landed', async () => {
        const { ports, did } = recorder();
        const document = flowDoc(TRIGGERS.file, node('m', 'genie/file_move', { workspace: WS, from: '{{in.path}}', to: '.untracked' }));
        expect(refusal(document)).toBe('');
        expect(await run(document, 'file', ports)).toMatchObject({ outcome: 'ran' });
        expect(did).toEqual([['move', '/w/in/a.txt', '.untracked']]);
    });

    it('a flow on a schedule may template a program step, as before', () => {
        for (const [name, step] of templatedSteps('{{in.firedAt}}')) expect(ruled(refusal(flowDoc(scheduled, step))), name).toBe(false);
    });

    it('a flow already on disk is checked when it runs: the run is recorded failed with the reason, and nothing starts', async () => {
        const at = '2026-10-26T00:00:00.000Z';
        const flow = { id: 'flow_old', workspaceId: WS, name: 'old', armed: true, createdBy: { kind: 'user' }, createdAt: at, updatedAt: at, refusals: [], runs: [], document: flowDoc(TRIGGERS.file, node('s', '@genie/processes', { action: 'add', name: 'x', command: 'echo {{in.name}}' })) };
        await mkdir(runtimeDir(dir), { recursive: true });
        await writeFile(join(runtimeDir(dir), 'flows.json'), JSON.stringify({ flows: [flow] }));
        const store = await FlowStore.open(dir);
        const { ports, did } = recorder();
        const scheduler = new FlowScheduler({ store, now: Date.now, schedule: () => () => {}, run: createFlowRunner({ asleep: () => false, ports: () => ports }) });
        expect(scheduler.fileAdded(FILE)).toBe(true);
        await scheduler.settled();
        const [last] = store.get('flow_old')!.runs.slice(-1);
        expect(last).toMatchObject({ trigger: 'file', outcome: 'failed' });
        expect(ruled(last!.reason ?? '')).toBe(true);
        expect(did).toEqual([]);
    });
});

describe('which steps the rule covers is declared with the steps', () => {
    // Read through the namespace, so a missing declaration is a failing check and not a file that cannot load.
    const declared = () => (builtin as { stepRole?: (kind: string) => string | null }).stepRole!;
    const offered = () => catalogFlowKinds(builtin.builtinFlowPackage().contributions);

    it('every step and every tool Genie offers says what it is: a trigger, data, or a program', () => {
        expect(offered().length).toBeGreaterThan(20);
        expect(offered().filter((k) => !['program', 'data', 'trigger', 'outside trigger'].includes(declared()(k) ?? ''))).toEqual([]);
        expect(FLOW_TOOLS.filter((t) => !['program', 'data'].includes(declared()(`@genie/${t}`) ?? ''))).toEqual([]);
    });

    it('the programs and the outside triggers, by name', () => {
        const are = (role: string) => offered().filter((k) => declared()(k) === role).sort();
        expect(are('program')).toEqual(['@genie/manageTerminals', '@genie/processes', '@genie/services', '@genie/sites', 'genie/terminal_run']);
        expect(are('outside trigger')).toEqual(['genie/file_added', 'genie/outside_mail']);
        expect(offered().filter((k) => /trigger$/.test(declared()(k) ?? '')).sort()).toEqual(offered().filter((k) => isTriggerKind(canonicalKind(k))).sort());
    });

    it('a step nobody declared is treated as a program', () => {
        expect(declared()('@genie/somethingNew')).toBeNull();
        const words = (builtin as { takesNoValues?: (kind: string) => boolean }).takesNoValues!;
        expect(words('@genie/somethingNew')).toBe(true);
        expect(words('@particle-academy/log')).toBe(false);
    });
});
