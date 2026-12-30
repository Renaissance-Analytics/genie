import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEATURE_PRESSES, goesFirst, isStart, thingOf, listedFeature, pressOfFeature, pressOfSetting } from '../src/core/feature-press.js';
import { HOST_ACTIONS } from '../src/core/host-actions.js';
import type { FeatureAction } from '../src/renderer/features.js';

/** EVERY FEATURE ACTION AS A PRESS (Tynn #1285): a row for each kind, which one it is by a mark, and nothing of what it holds. */
const source = readFileSync(join(__dirname, '..', 'src', 'renderer', 'features.ts'), 'utf8');
const union = source.slice(source.indexOf('export type FeatureAction ='), source.indexOf('export function toolchainRefusalOf'));
const KINDS = [...new Set([...union.matchAll(/\| \{ kind: '([^']+)'/g)].map((m) => m[1]!))] as FeatureAction['kind'][];

/** Every field any action has, each with text nobody may read elsewhere. */
const FIELDS = [...new Set([...union.matchAll(/[;{] (\w+)\??:/g)].map((m) => m[1]!))].filter((f) => f !== 'kind');
const said = (kind: string, change: Record<string, unknown> = {}) => ({
    ...Object.fromEntries(FIELDS.map((f) => [f, `SECRET ${f}`])), item: { id: 'SECRET item id', text: 'SECRET item text' }, target: { page: 'installation', installationId: 'SECRET installation' },
    form: { name: 'SECRET form name', env: 'SECRET env' }, kind, ...change,
}) as unknown as FeatureAction;
/** What a press never depends on: what is written, typed, chosen or found on a disk. */
const VALUES = ['value', 'form', 'code', 'note', 'notes', 'text', 'command', 'query', 'title', 'body', 'selections', 'images', 'document', 'url', 'urls', 'path', 'workspacePath', 'repoPath', 'folder', 'name', 'attachments', 'consent', 'confirmed', 'approval', 'itemIds', 'ids', 'mode', 'on', 'enabled', 'allowed', 'allow', 'schedule', 'restart', 'optionId'];

describe('feature actions as presses', () => {
    it('CONTROL: the kinds and the fields are read from the type', () => {
        expect(KINDS.length).toBeGreaterThan(130);
        expect(FIELDS).toEqual(expect.arrayContaining(['siteId', 'code', 'command', 'value', 'workspacePath', 'form']));
    });
    it('every kind has a row, and there is no row without a kind', () => {
        expect(Object.keys(FEATURE_PRESSES).sort()).toEqual([...KINDS].sort());
    });
    it.each(KINDS)('%s: nothing it holds can be read in its press, and no value changes which press it is', (kind) => {
        const press = pressOfFeature(said(kind)), listed = listedFeature(said(kind));
        expect(HOST_ACTIONS[press.action]).toBeDefined();
        expect(JSON.stringify([press, listed])).not.toMatch(/SECRET/i);
        expect(press.of.length).toBeLessThan(80);
        if (listed) expect(listed.work).toEqual(press);
        // An old Composer alias is known by its line: that is no value somebody gave, and the mark does not say it.
        // The mails that are deleted are what that press is about (Tynn #1547).
        const which: readonly string[] = kind === 'toolchain.composerAlias' ? ['text'] : kind === 'mail.delete' ? ['ids'] : [];
        for (const value of VALUES.filter((v) => !which.includes(v))) expect([value, pressOfFeature(said(kind, { [value]: 'something else' })).of]).toEqual([value, press.of]);
    });
    it('another one is another press, and another action on the same one is too', () => {
        const start = (siteId: string) => pressOfFeature({ kind: 'hosting.startSite', siteId });
        expect(start('a')).toEqual(start('a'));
        expect(start('a')).not.toEqual(start('b'));
        expect(start('a')).not.toEqual(pressOfFeature({ kind: 'hosting.stopSite', siteId: 'a' }));
        const update = (version?: string) => pressOfFeature({ kind: 'toolchain.update', tool: 'php', ...(version ? { version } : {}) });
        expect(update('8.4')).not.toEqual(update('8.5'));
        expect(update('8.4')).not.toEqual(pressOfFeature({ kind: 'toolchain.checkUpdates', tool: 'php' }));
        const install = (browsers: string[]) => pressOfFeature({ kind: 'toolchain.installPlaywright', version: '1.60.0', browsers, consent: true });
        expect(install(['chromium'])).not.toEqual(install(['firefox']));
        const alias = (file: string, text: string) => pressOfFeature({ kind: 'toolchain.composerAlias', file, text, consent: true });
        expect(alias('/h/.bashrc', 'one')).toEqual(alias('/h/.bashrc', 'one'));
        expect([alias('/h/.bashrc', 'two'), alias('/h/.profile', 'one')]).not.toContainEqual(alias('/h/.bashrc', 'one'));
        // Other mails are other presses, in whatever order they were picked; and so is a PIN for another device (Tynn #1547).
        const remove = (...ids: string[]) => pressOfFeature({ kind: 'mail.delete', ids });
        expect(remove('a', 'b')).toEqual(remove('b', 'a'));
        expect([remove('a'), remove('b'), remove('ab')]).not.toContainEqual(remove('a', 'b'));
        const pin = (replaces?: string) => pressOfFeature({ kind: 'remote.issuePin', ...(replaces ? { replaces } : {}) });
        expect(pin('a')).toEqual(pin('a'));
        expect([pin('b'), pin()]).not.toContainEqual(pin('a'));
        // Read as one list, not run together.
        expect(pressOfFeature({ kind: 'services.use', workspaceId: 'ab', serviceId: 'c' })).not.toEqual(pressOfFeature({ kind: 'services.use', workspaceId: 'a', serviceId: 'bc' }));
    });
    it('a setting is one piece of work by its key, however it is saved', () => {
        expect([pressOfFeature({ kind: 'settings.set', key: 'k', value: true }), pressOfFeature({ kind: 'settings.reset', key: 'k' })]).toEqual([pressOfSetting('k'), pressOfSetting('k')]);
        expect(pressOfSetting('k')).not.toEqual(pressOfSetting('l'));
    });
    it('only what may not run twice is refused a second press', () => {
        const again = (action: FeatureAction) => HOST_ACTIONS[pressOfFeature(action).action].again;
        expect([again({ kind: 'toolchain.install', tool: 'go', consent: true }), again({ kind: 'services.update', serviceId: 's' }), again({ kind: 'flows.runNow', flowId: 'f' }), again({ kind: 'hosting.restartSite', siteId: 's' })]).toEqual([false, false, false, false]);
        expect([again({ kind: 'toolchain.stopCheck' }), again({ kind: 'services.stop', serviceId: 's' }), again({ kind: 'settings.set', key: 'k', value: 1 as unknown as string }), again({ kind: 'keyring.cancel' })]).toEqual([true, true, true, true]);
    });
    it('a stop and a cancel go first, and nothing else does', () => {
        expect(KINDS.filter((kind) => goesFirst(said(kind))).sort()).toEqual(['flows.stop', 'hosting.stopProcess', 'hosting.stopSite', 'integrations.githubCancelSignIn', 'keyring.cancel', 'remote.lock', 'services.stop', 'toolchain.stopCheck', 'work.end', 'work.takeBack']);
    });
    it('what is stopped is named, so that what follows on the same one waits, and what it overtook does not start', () => {
        const things = (kinds: readonly string[]) => kinds.filter((kind) => thingOf(said(kind)) !== null).sort();
        const stops = KINDS.filter((kind) => goesFirst(said(kind)));
        expect(things(stops)).toEqual(['flows.stop', 'hosting.stopProcess', 'hosting.stopSite', 'services.stop']);
        expect(thingOf({ kind: 'hosting.startSite', siteId: 'a' })).toBe(thingOf({ kind: 'hosting.stopSite', siteId: 'a' }));
        expect(thingOf({ kind: 'hosting.startSite', siteId: 'a' })).not.toBe(thingOf({ kind: 'hosting.stopSite', siteId: 'b' }));
        expect(thingOf({ kind: 'hosting.startProcess', processId: 'a' })).not.toBe(thingOf({ kind: 'hosting.stopSite', siteId: 'a' }));
        // What only looks waits for no Stop.
        expect([thingOf({ kind: 'services.logs', serviceId: 'a' }), thingOf({ kind: 'hosting.openSite', siteId: 'a' }), thingOf({ kind: 'hosting.editSite', siteId: 'a' })]).toEqual([null, null, null]);
        expect(KINDS.filter((kind) => isStart(said(kind))).sort()).toEqual(['flows.runNow', 'hosting.restartProcess', 'hosting.restartSite', 'hosting.runScheduledNow', 'hosting.startProcess', 'hosting.startSite', 'services.start']);
    });
    it('what only reads, or changes this window alone, is not listed; what takes minutes is listed for longer', () => {
        for (const kind of ['mail.list', 'browser.reload', 'knowledge.search', 'hosting.cancelForm', 'services.logs'] as const) expect(listedFeature(said(kind)), kind).toBeNull();
        const long = listedFeature({ kind: 'toolchain.install', tool: 'go', consent: true })!, short = listedFeature({ kind: 'hosting.stopSite', siteId: 's' })!;
        expect([long.most !== undefined && long.most >= 30 * 60_000, short.most]).toEqual([true, undefined]);
    });
    it('what is no action, or lacks what it is about, is not listed and throws nothing', () => {
        expect([listedFeature({ kind: 'no.such' } as unknown as FeatureAction), listedFeature({ kind: 'toString' } as unknown as FeatureAction), listedFeature({ kind: 'deck.answer' } as unknown as FeatureAction)]).toEqual([null, null, null]);
        expect([goesFirst({ kind: 'no.such' } as unknown as FeatureAction), goesFirst({} as unknown as FeatureAction)]).toEqual([false, false]);
    });
});
