// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GenieMailSetup } from '../src/core/genie-mail-inbox.js';
import { GenieMailInbox, GenieMailInboxView } from '../src/renderer/components/PersonInbox.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { pressMailSetup } from '../src/renderer/mail-setup.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

/**
 * THE INBOX WHILE GENIE MAIL SETS ITSELF UP (Tynn #1242): what Genie is doing, or ONE button for the one thing in the way; and
 * the list by itself once it is ready. The host half: genie-mail-own-1242.test.ts.
 */
const noop = () => {};
const WORKING: GenieMailSetup = { state: 'working', step: 'download', since: 0 };
const DOCKER: GenieMailSetup = { state: 'docker', how: 'start', reason: 'the daemon is not running' };
const view = (setup: GenieMailSetup | null) => renderToStaticMarkup(<GenieMailInboxView list={{ items: [], total: 0, problem: 'old words' }} openId={null} message={null} now={0} onOpen={noop} onClose={noop} setup={setup} onSetup={noop} />);
const buttons = (html: string) => (html.match(/data-action="mail-setup"/g) ?? []).length;

describe('what it draws', () => {
    it('setting up: its name, the step, how long, and progress; nothing to press', () => {
        const html = view(WORKING);
        expect(html).toContain('data-mail-setup="working"');
        expect(html).toContain('data-mail-step="download"');
        expect(html).toContain('Setting up Genie Mail');
        expect(html).toContain('Downloading');
        expect(html).toMatch(/role="progressbar"|aria-label="Setting up Genie Mail"/);
        expect(html).toContain('data-mail-elapsed');
        expect(buttons(html)).toBe(0);
        expect(html).not.toContain('old words');
    });

    it('anything in the way: what it is, and one button', () => {
        const cases: [GenieMailSetup, string, string][] = [
            [DOCKER, 'Docker is not running', 'Start Docker'],
            [{ ...DOCKER, how: 'password' }, 'Docker is not running', 'Start Docker'],
            [{ ...DOCKER, how: 'install' }, 'Genie Mail needs Docker', 'Get Docker'],
            [{ state: 'stopped' }, 'Genie Mail is stopped', 'Start'],
            [{ state: 'failed', reason: 'no space left on device' }, 'no space left on device', 'Try again'],
        ];
        for (const [setup, says, button] of cases) {
            const html = view(setup);
            expect(html).toContain(says);
            expect(html).toContain(button);
            expect(buttons(html)).toBe(1);
        }
    });

    it('CONTROL: nothing in the way, the list’s own words', () => {
        expect(view(null)).toContain('old words');
        expect(view(null)).not.toContain('data-mail-setup');
    });
});

describe('the drawer, live', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });

    it('follows the host from Docker off to a working, empty inbox; a press that came to nothing says why', async () => {
        const pressed: string[] = [];
        let listed = 0;
        let ready = false;
        const list = async () => { listed += 1; return ready ? { items: [], total: 0 } : { items: [], total: 0, problem: 'old words', setup: DOCKER }; };
        const draw = (setup: GenieMailSetup | null, changed: number) => act(async () => {
            root.render(<GenieMailInbox open changed={changed} setup={setup} list={list} read={async () => { throw new Error('none'); }} onClose={noop} onSetup={async (s) => { pressed.push(s.state); return 'Docker was not started: cancelled'; }} />);
            await settle();
        });
        await draw(null, 1);
        // Before the host's first push: what the list was answered with.
        expect(host.querySelector('[data-mail-setup="docker"]')).not.toBeNull();
        await act(async () => { host.querySelector<HTMLElement>('[data-action="mail-setup"]')!.click(); await settle(); });
        expect(pressed).toEqual(['docker']);
        expect(host.textContent).toContain('Docker was not started: cancelled');
        await draw(WORKING, 1);
        expect(host.querySelector('[data-mail-step="download"]')).not.toBeNull();
        ready = true;
        await draw(null, 2);
        expect(listed).toBe(2);
        expect(host.querySelector('[data-mail-setup]')).toBeNull();
        expect(host.querySelector('[data-mail-empty]')).not.toBeNull();
    });
});

describe('what the button asks for', () => {
    const press = async (setup: GenieMailSetup, answers: Partial<Record<FeatureAction['kind'], FeatureData>> = {}) => {
        const asked: string[] = [], went: string[] = [];
        const said = await pressMailSetup(setup, async (a) => { asked.push(a.kind); return answers[a.kind] ?? EMPTY_FEATURES; }, (r) => { went.push(r); });
        return { asked, went, said };
    };
    it('Docker Desktop by the host, Linux’s with the password, none here in the Toolchain; the rest is the set-up’s own', async () => {
        expect(await press(DOCKER)).toEqual({ asked: ['services.startDocker'], went: [], said: null });
        expect(await press({ ...DOCKER, how: 'password' })).toEqual({ asked: ['toolchain.startDocker', 'mail.setUp'], went: [], said: null });
        expect(await press({ ...DOCKER, how: 'install' })).toEqual({ asked: [], went: ['genie://settings/toolchain'], said: null });
        expect(await press({ state: 'stopped' })).toEqual({ asked: ['mail.setUp'], went: [], said: null });
        expect(await press({ state: 'failed', reason: 'x' })).toEqual({ asked: ['mail.setUp'], went: [], said: null });
        expect(await press(WORKING)).toEqual({ asked: [], went: [], said: null });
    });
    it('a refused password is said, and nothing more is asked', async () => {
        const refused = { ...EMPTY_FEATURES, toolchain: { refusals: [{ tool: 'docker', reason: 'Docker was not started: cancelled' }] } } as unknown as FeatureData;
        expect(await press({ ...DOCKER, how: 'password' }, { 'toolchain.startDocker': refused })).toEqual({ asked: ['toolchain.startDocker'], went: [], said: 'Docker was not started: cancelled' });
    });
});
