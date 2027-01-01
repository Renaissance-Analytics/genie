import { describe, expect, it } from 'vitest';
import type { PlanReading, ProviderAdapter, ProviderSession, ProviderStep, Reply, TargetSpec } from '../src/main/deploy-provider.js';
import { notSaid } from './helpers/deploy-says-all.js';

/** WHAT A PROVIDER'S PART SENDS IS WHAT THE PERSON READS (Tynn #875). The parts here are made up: one that says all, and each way not to. */
const spec: TargetSpec = { name: 'web', environment: 'production', repo: { url: 'https://git.example/team/web.git', branch: 'main', folder: null, commit: null }, kind: 'web', build: 'npm ci', start: 'node server.js', fields: { region: 'eu-central' }, resources: [{ kind: 'database', name: 'orders', fields: { size: 's-1' } }], env: [] };
const price = { known: false, why: 'x', pricesUrl: 'https://cloud.example/prices' } as const;
const part = (web: Partial<ProviderStep>, orders: Partial<ProviderStep> = {}): Pick<ProviderAdapter, 'plan'> => ({ plan: async (): Promise<Reply<{ readonly plan: PlanReading }>> => ({ ok: true, plan: { trial: null, first: [], steps: [
    { kind: 'create', resource: { kind: 'app', name: 'web' }, with: { build: 'npm ci', run: 'node server.js', region: 'eu-central' }, gives: [{ of: 'build' }, { of: 'start' }, { of: 'field', field: 'region' }], price, ...web },
    { kind: 'create', resource: { kind: 'database', name: 'orders' }, with: { size: 's-1' }, gives: [{ of: 'field', field: 'size', resource: 'orders' }], price, ...orders },
] } }) });
const said = (adapter: Pick<ProviderAdapter, 'plan'>) => notSaid(adapter, {} as ProviderSession, spec);

describe('a provider\'s part', () => {
    it('CONTROL: one that says all it sends passes', async () => { expect(await said(part({}))).toEqual([]); });
    it('one that leaves a command or a field out does not, also when it sends it in other words', async () => {
        expect(await said(part({ gives: [{ of: 'start' }, { of: 'field', field: 'region' }] }))).toEqual(['build']);
        expect(await said(part({ gives: [{ of: 'build' }, { of: 'start' }], with: { build: 'npm ci', run: 'node server.js', region: 7 } }))).toEqual(['fields.region']);
        expect(await said(part({}, { gives: [] }))).toEqual(['orders.size']);
    });
    it('one that names a field that nobody asked for does not either', async () => { expect(await said(part({ gives: [{ of: 'build' }, { of: 'start' }, { of: 'field', field: 'region' }, { of: 'field', field: 'zone' }] }))).toEqual(['fields.zone']); });
    it('a step that does not say what it gives is no step: the types refuse it', () => {
        // @ts-expect-error `gives` is missing
        const step: ProviderStep = { kind: 'create', resource: { kind: 'app', name: 'web' }, with: {}, price };
        expect(step.gives).toBeUndefined();
    });
});
