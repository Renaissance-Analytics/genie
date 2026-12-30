import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SIGNS_IN_BY_ITSELF } from '../src/core/cloud-machine.js';
import { hasEffect, NAV_GROUPS, navGroupsFor, NO_EFFECT_ON_CLOUD, sectionOf, type SectionId } from '../src/core/settings-nav.js';
import { SETTINGS } from '../src/core/settings.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';

/*
 * THE SETTINGS OF A CLOUD WORKSTATION (Tynn #1635): only what does something there. It has no tray and nobody signs in to it as to a
 * computer, its Genie is updated on Tynn, and it signs in to Tynn by itself.
 */
const user = { name: 'Ada', email: 'ada@example.com' };
const page = (section: SectionId, o: { cloud?: boolean; signedIn?: boolean; query?: string; message?: string } = {}) => renderToStaticMarkup(
    <SettingsSurface onAction={() => {}} onNavigate={() => {}} section={section} workspaces={[]} {...(o.query === undefined ? {} : { query: o.query })}
        data={{ ...EMPTY_FEATURES, settings: { values: {} }, remote: (o.cloud === false ? { alwaysOn: undefined, devices: [] } : { alwaysOn: true, devices: [] }) as never,
            integrations: { tynn: { host: 'tynn.ai', user: o.signedIn === false ? null : user, message: o.message ?? null, signInUrl: null }, gated: [], github: { status: 'signed-out', user: null, capabilities: [] } } as never }} />);
const HIDDEN = ['update_channel', 'start_minimized', 'launch_at_login'];

describe('a setting with no effect there', () => {
    it('is not on its page; everything else of the page is', () => {
        const cloud = page('general'), desk = page('general', { cloud: false });
        for (const key of HIDDEN) {
            expect(cloud, key).not.toContain(`data-setting="${key}"`);
            expect(desk, key).toContain(`data-setting="${key}"`);
        }
        const rows = (html: string) => [...html.matchAll(/data-setting="([^"]+)"/g)].map((m) => m[1]!);
        expect(rows(cloud)).toEqual(rows(desk).filter((k) => !HIDDEN.includes(k)));
    });
    it('is not found by a search either', () => {
        for (const query of ['minimized', 'sign-in', 'channel']) {
            expect(page('general', { cloud: false, query })).toMatch(new RegExp(`data-setting="(${HIDDEN.join('|')})"`));
            expect(page('general', { query })).not.toMatch(new RegExp(`data-setting="(${HIDDEN.join('|')})"`));
        }
    });
    it('the page does not speak of what it does when it starts', () => {
        expect(page('general', { cloud: false })).toContain('Startup and focus');
        expect(page('general')).not.toContain('Startup');
    });
    it('each has its reason, and is a setting that is drawn', () => {
        expect(Object.keys(NO_EFFECT_ON_CLOUD).sort()).toEqual([...HIDDEN].sort());
        for (const [key, why] of Object.entries(NO_EFFECT_ON_CLOUD)) { expect(sectionOf(key), key).not.toBeNull(); expect(why.length).toBeGreaterThan(20); }
        for (const s of SETTINGS) { expect(hasEffect(s.key, false), s.key).toBe(true); expect(hasEffect(s.key, true), s.key).toBe(!HIDDEN.includes(s.key)); }
    });
    it('no page is left empty', () => {
        for (const g of navGroupsFor(false)) for (const { id } of g.items) {
            const own = SETTINGS.filter((s) => sectionOf(s.key) === id && !s.hidden);
            if (own.length > 0) expect(own.some((s) => hasEffect(s.key, true)), id).toBe(true);
        }
        expect(NAV_GROUPS.length).toBeGreaterThan(0);
    });
});

describe('its Tynn page', () => {
    it('says who it is signed in as and where that is ended, with no button that does nothing', () => {
        const html = page('tynn');
        expect(html).toContain('ada@example.com');
        expect(html).toContain(SIGNS_IN_BY_ITSELF);
        expect(html).not.toContain('data-action="tynn-sign-out"');
        expect(page('tynn', { cloud: false })).toContain('data-action="tynn-sign-out"');
        expect(page('tynn', { cloud: false })).not.toContain(SIGNS_IN_BY_ITSELF);
    });
    it('not signed in: why, and no way in that a person could take', () => {
        const html = page('tynn', { signedIn: false, message: 'Tynn did not answer.' });
        for (const s of ['data-action="tynn-sign-in"', 'data-form="tynn-code"']) { expect(html).not.toContain(s); expect(page('tynn', { signedIn: false, cloud: false })).toContain(s); }
        expect(html).toContain('Tynn did not answer.');
        expect(html).toContain(SIGNS_IN_BY_ITSELF);
    });
    it('the machine answers the same words to an older window', () => {
        expect(readFileSync('src/main/tynn-account.ts', 'utf8')).toMatch(/reason: SIGNS_IN_BY_ITSELF/);
    });
});
