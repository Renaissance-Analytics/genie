import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HostUpdateMenu, HostUpdatePrompt, type HostUpdateControl } from '../src/renderer/components/HostUpdatePrompt.js';
import { TitleBar } from '../src/renderer/components/TitleBar.js';
import type { HostUpdateStep } from '../src/core/host-update-offer.js';

/**
 * THE PROMPT AND THE HOST'S MENU (Tynn #1108). A window connected to a host that runs an older Genie says so under the
 * title bar with an Update host button, to the host's owner only; the REMOTE badge's menu offers the same update at any
 * time after. Progress and the result are said in place of the button.
 */

const noop = () => {};
const prompt = (step: HostUpdateStep | null, hostBuild: string | null = '2.0.0-beta.67+0123abcd') =>
    renderToStaticMarkup(<HostUpdatePrompt host="studio" hostBuild={hostBuild} clientBuild="2.0.0-beta.68" step={step} onUpdate={noop} onDismiss={noop} />);

describe('the prompt on connection', () => {
    it('names the host, both versions, and offers Update host', () => {
        const html = prompt(null);
        expect(html).toContain('data-host-update-prompt');
        expect(html).toContain('studio runs Genie 2.0.0-beta.67, older than this Genie (2.0.0-beta.68).');
        expect(html).not.toContain('0123abcd');
        expect(html).toContain('data-action="update-host"');
        expect(html).toMatch(/>Update host</);
        expect(html).toContain('data-action="dismiss-host-update"');
    });

    it('a host that said no build is still named as older', () => {
        expect(prompt(null, null)).toContain('studio runs an older Genie than this one (2.0.0-beta.68).');
    });

    it('while the update runs: its step in words, and the button busy, so a second click asks nothing', () => {
        const html = prompt({ kind: 'updating', reason: 'studio is updating to 2.0.0-beta.68: its agents pause at a safe moment and come back after.' });
        expect(html).toContain('data-host-update="updating"');
        expect(html).toContain('studio is updating to 2.0.0-beta.68');
        expect(html).toMatch(/data-action="update-host"[^>]*disabled|disabled[^>]*data-action="update-host"/);
    });

    it('the result is said, and a refusal can be tried again', () => {
        const done = prompt({ kind: 'done', build: '2.0.0-beta.68+bbbb' });
        expect(done).toContain('studio is updated: it runs Genie 2.0.0-beta.68.');
        expect(done).not.toContain('data-action="update-host"');
        const refused = prompt({ kind: 'refused', reason: 'only studio’s owner may update it' });
        expect(refused).toContain('Not updated: only studio’s owner may update it.');
        expect(refused).toContain('data-action="update-host"');
    });
});

describe('the host’s menu (the REMOTE badge)', () => {
    const badge = (update?: HostUpdateControl) =>
        renderToStaticMarkup(<TitleBar route="genie://dashboard" workstation={{ name: 'alphar', healthy: true }} remote={{ host: 'studio', driver: null, driving: true, locked: false, ...(update ? { update } : {}) }} onNavigate={noop} onOpenPalette={noop} />);

    it('the owner’s badge opens the host’s menu, and says when the host is behind', () => {
        const html = badge({ behind: true, hostBuild: '2.0.0-beta.67', step: null, onUpdate: noop });
        expect(html).toContain('data-action="host-menu"');
        expect(html).toContain('data-host-behind="true"');
    });

    it('CONTROL: no menu without the owner’s update (a guest’s window, a shared workspace)', () => {
        expect(badge()).not.toContain('data-action="host-menu"');
    });

    it('the menu offers Update host at any time, the host’s version, and where an update stands', () => {
        const current = renderToStaticMarkup(<HostUpdateMenu host="studio" update={{ behind: false, hostBuild: '2.0.0-beta.68+ffff', step: null, onUpdate: noop }} />);
        expect(current).toContain('studio runs Genie 2.0.0-beta.68.');
        expect(current).toContain('data-action="update-host"');
        const behind = renderToStaticMarkup(<HostUpdateMenu host="studio" update={{ behind: true, hostBuild: '2.0.0-beta.67', step: null, onUpdate: noop }} />);
        expect(behind).toContain('older than this Genie');
        const running = renderToStaticMarkup(<HostUpdateMenu host="studio" update={{ behind: true, hostBuild: '2.0.0-beta.67', step: { kind: 'restarting' }, onUpdate: noop }} />);
        expect(running).toContain('studio is restarting on its update.');
    });
});

describe('the window asks the host (wiring)', () => {
    const app = readFileSync('src/renderer/App.tsx', 'utf8');
    const shell = readFileSync('src/renderer/Shell.tsx', 'utf8');

    it('App asks `host.update` and reads `host.version` through the remote client, and hands the update to the Shell', () => {
        expect(app).toContain("c.requestHostUpdate(answer === 'anyway' ? true : undefined)");
        expect(app).toMatch(/\.checkHost\(\)/);
        expect(app).toMatch(/runHostUpdate\(/);
        expect(app).toMatch(/hostUpdateOffered\(/);
    });

    it('the Shell draws the prompt under the title bar, and the bound window draws it while the link is update-only', () => {
        expect(shell).toMatch(/<HostUpdatePrompt\b/);
        expect(app).toMatch(/<HostUpdatePrompt\b/);
    });
});
