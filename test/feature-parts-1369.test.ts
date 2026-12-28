import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FeatureState } from '../src/main/feature-ipc.js';
import { answerOf, changedParts, FEATURE_PARTS, same, withChange } from '../src/main/feature-parts.js';

/** ONLY WHAT AN ACTION CHANGED GOES INTO THE VIEW (Tynn #1369): two that run side by side each keep what they did. */
const view = (parts: Partial<FeatureState> = {}): FeatureState => ({ toolStatuses: null, knowledgeQuery: '', ...parts });
const tool = (name: string, installed: string | null) => ({ tool: name, installed }) as never;

describe('two that began from the same view', () => {
    it('each keeps its own part, whichever ends last', () => {
        const began = view(), one = changedParts(began, view({ tynnMessage: 'one' }), 1), two = changedParts(began, view({ firewallOutcome: 'two' }), 2);
        for (const order of [[one, two], [two, one]]) expect(order.reduce((now, change) => withChange(now, change).state, began)).toMatchObject({ tynnMessage: 'one', firewallOutcome: 'two' });
    });
    it('and its own rows of one part: tools, refusals, defaults', () => {
        const began = view({ toolStatuses: [tool('git', '1'), tool('node', '22')], toolchainDefaults: { node: '22', php: '8.3' } as never, toolchainRefusals: [{ tool: 'git', reason: 'old' }] });
        const git = changedParts(began, { ...began, toolStatuses: [tool('git', '2'), tool('node', '22')], toolchainRefusals: [] }, 1);
        const node = changedParts(began, { ...began, toolStatuses: [tool('git', '1'), tool('node', '24')], toolchainDefaults: { node: '24', php: '8.3' } as never, toolchainRefusals: [{ tool: 'git', reason: 'old' }, { tool: 'node', version: '24', reason: 'new' }] }, 2);
        for (const order of [[git, node], [node, git]]) {
            const now = order.reduce((at, change) => withChange(at, change).state, began);
            expect([now.toolStatuses, now.toolchainDefaults, now.toolchainRefusals]).toEqual([[tool('git', '2'), tool('node', '24')], { node: '24', php: '8.3' }, [{ tool: 'node', version: '24', reason: 'new' }]]);
        }
    });
    it('the same row changed by both is read again; one that only one changed is not', () => {
        const began = view({ toolStatuses: [tool('git', '1')], toolchainNode: { managed: [] } as never });
        const one = changedParts(began, { ...began, toolStatuses: [tool('git', '2')], toolchainNode: { managed: ['a'] } as never }, 1), two = changedParts(began, { ...began, toolStatuses: [tool('git', '3')], toolchainNode: { managed: ['b'] } as never }, 2);
        const first = withChange(began, one), second = withChange(first.state, two);
        expect([first.langs, first.tools, second.langs, second.tools]).toEqual([[], [], ['node'], ['git']]);
    });
    it('Composer: a look that read it before an install put it there is read again, not believed', () => {
        const seen = (version: string | null) => ({ version, newest: '2.9', others: [], aliases: [] });
        const looked = changedParts(view(), view({ toolchainComposer: seen(null) }), 1), installed = changedParts(view(), view({ toolchainComposer: seen('2.9') }), 2);
        const first = withChange(view(), installed);
        expect([first.tools, withChange(first.state, looked).tools]).toEqual([[], ['composer']]);
    });
});

describe('what the person opened last stays', () => {
    const began = view(), form = (workspaceId: string) => ({ workspaceId }) as never;
    it('an older press that ends later does not close it', () => {
        const last = new Map(), create = changedParts(view({ siteAdding: form('a') }), view({ siteAdding: null }), 1), open = changedParts(view({ siteAdding: form('a') }), view({ siteAdding: form('b') }), 2);
        const now = withChange(withChange(view({ siteAdding: form('a') }), open, last).state, create, last).state;
        expect(now.siteAdding).toEqual(form('b'));
    });
    it('CONTROL: alone, it closes its own', () => {
        expect(withChange(view({ siteAdding: form('a') }), changedParts(view({ siteAdding: form('a') }), began, 1)).state.siteAdding ?? null).toBeNull();
    });
    it('a later press counts from when it was asked, not from when it ended', () => {
        const last = new Map(), one = changedParts(began, view({ siteAdding: form('a') }), 1), two = changedParts(began, view({ siteAdding: form('b') }), 2);
        expect(withChange(withChange(began, one, last).state, two, last).state.siteAdding).toEqual(form('b'));
    });
});

it('what answers one ask is given to who asked, and never kept', () => {
    const change = changedParts(view(), view({ mailList: { rows: [] } as never, tynnMessage: 'x' }), 1);
    expect([answerOf(change), withChange(view(), change).state.mailList]).toEqual([{ mailList: { rows: [] } }, undefined]);
});

it('every part of the view has its rule, and no rule is left over', () => {
    const source = readFileSync(new URL('../src/main/feature-ipc.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const body = source.slice(source.indexOf('export interface FeatureState {'), source.indexOf('\n}\n', source.indexOf('export interface FeatureState {')));
    const parts = [...body.matchAll(/^ {4}(\w+)\??:/gm)].map((m) => m[1]!);
    expect(parts.length).toBeGreaterThan(50);
    expect(Object.keys(FEATURE_PARTS).sort()).toEqual([...parts].sort());
});

it('nothing and no value are the same; order of keys is not said', () => {
    expect([same(null, undefined), same({ a: 1, b: undefined }, { a: 1 }), same({ a: 1, b: 2 }, { b: 2, a: 1 }), same([1], [1, 2]), same([], {}), same(0, null)]).toEqual([true, true, true, false, false, false]);
});
