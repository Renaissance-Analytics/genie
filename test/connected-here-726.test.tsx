import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConnectWatch, connectedHere, connectedWords, connectNotice } from '../src/core/connected-here.js';
import { ConnectedHereBanner } from '../src/renderer/components/ConnectedHereBanner.js';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type FeatureData, type RemoteSection } from '../src/renderer/features.js';
import { Shell, type ShellRemote } from '../src/renderer/Shell.js';

/**
 * SOMEONE IS CONNECTED TO THIS MACHINE, AND IT SAYS SO (Tynn #726, critical: the owner's live trial, 2026-11-16). A Pilot
 * connected to a client's Genie over the relay and the client saw NOTHING: no notice on connect, no banner while connected.
 * genie-host knew (RemoteHost.connections(), pushed to the window as features.remote.connections); the only reader was the
 * "Connected now" list on Settings → Remote access. Now every window of the machine being reached carries a banner while
 * anyone is connected, and main raises a desktop notification for each arrival. Names are fixtures, never real ones.
 */

type Conn = RemoteSection['connections'][number];
const conn = (id: string, label: string, driving = false, isOwner = true): Conn => ({ id, label, isOwner, workspaceId: null, driving });
const PILOT = conn('conn_1', 'Work laptop', true);
// A Take Over window from the same Pilot is a second connection with the same label: one person, said once.
const PILOT_TAKEOVER = conn('conn_2', 'Work laptop');
const GUEST = conn('conn_3', 'Guest tablet', false, false);

describe('who is connected, in few words', () => {
    it('nobody: nothing to show', () => {
        expect(connectedHere([])).toBeNull();
    });

    it('one person with two windows is one name; the driver is named', () => {
        expect(connectedHere([PILOT, PILOT_TAKEOVER])).toEqual({ labels: ['Work laptop'], driver: 'Work laptop', viewOnly: [] });
        expect(connectedWords(connectedHere([PILOT, PILOT_TAKEOVER])!)).toBe('Work laptop is connected · driving');
    });

    it('two people: both named, and who drives', () => {
        expect(connectedWords(connectedHere([GUEST, PILOT])!)).toBe('Guest tablet and Work laptop are connected · Work laptop driving');
        expect(connectedWords(connectedHere([GUEST])!)).toBe('Guest tablet is connected');
    });

    it('the notice names who and where', () => {
        expect(connectNotice('Work laptop', 'client-box')).toEqual({ title: 'Work laptop connected to client-box', body: 'They can see and use this machine. Block changes or manage it in Genie.' });
    });
});

describe('each arrival is noticed once', () => {
    it('a new person is reported; their second window, a status redraw and a drop are not; a reconnect is again', () => {
        const watch = new ConnectWatch();
        expect(watch.next([])).toEqual([]);
        expect(watch.next([PILOT])).toEqual(['Work laptop']);
        expect(watch.next([PILOT])).toEqual([]);
        expect(watch.next([PILOT, PILOT_TAKEOVER])).toEqual([]);
        expect(watch.next([PILOT, PILOT_TAKEOVER, GUEST])).toEqual(['Guest tablet']);
        expect(watch.next([])).toEqual([]);
        expect(watch.next([conn('conn_9', 'Work laptop')])).toEqual(['Work laptop']);
    });

    it('someone already connected when the window comes up is reported (it is still someone on this machine)', () => {
        expect(new ConnectWatch().next([PILOT])).toEqual(['Work laptop']);
    });
});

const remoteSection = (connections: Conn[], locked = false): RemoteSection => ({
    host: 'client-box', url: null, unavailable: null, locked, pin: null, devices: [], pairRequests: [], connections,
    enabled: true, firewall: false, firewallRule: null, firewallOutcome: null, tailscale: null, tailscaleOutcome: null, tynnWorkstation: null,
} as unknown as RemoteSection);

describe('the banner', () => {
    const banner = (connections: Conn[], locked = false) => renderToStaticMarkup(<ConnectedHereBanner remote={remoteSection(connections, locked)} onAction={() => {}} onNavigate={() => {}} />);

    it('nobody connected: no banner (positive control below)', () => {
        expect(banner([])).toBe('');
    });

    it('while connected: who, Block changes, and the way to Remote access', () => {
        const html = banner([PILOT, GUEST]);
        expect(html).toMatch(/role="status"/);
        expect(html).toMatch(/data-connected-here="2"/);
        expect(html).toContain('Work laptop and Guest tablet are connected · Work laptop driving');
        expect(html).toMatch(/data-action="connected-here-lock"[^>]*>[\s\S]*?Block changes</);
        expect(html).toMatch(/data-action="connected-here-manage"/);
    });

    it('changes blocked: offers Allow changes', () => {
        const html = banner([PILOT], true);
        expect(html).toMatch(/data-action="connected-here-unlock"[^>]*>[\s\S]*?Allow changes</);
        expect(html).not.toMatch(/data-action="connected-here-lock"/);
    });
});

describe('composed: on the machine being reached, never on the Pilot', () => {
    const shell = (features: FeatureData, remote?: ShellRemote) => renderToStaticMarkup(
        <Shell
            route="genie://dashboard"
            snapshot={EMPTY_SNAPSHOT}
            features={features}
            servable={['dashboard', 'settings']}
            agentDetail={null}
            agentResolved
            selectedRowId={null}
            chatThread={null}
            pinned={null}
            remote={remote}
            onNavigate={() => {}}
            onOpenAgent={() => {}}
            onAddAgent={() => {}}
            onAddWorkspace={() => {}}
            onOpenPalette={() => {}}
            onSelectRow={() => {}}
            onSend={() => {}}
            onCloseChat={() => {}}
            answeringApproval={null}
            onAnswerApproval={() => {}}
            onAnswerDeckItem={() => {}}
        />,
    );
    const BANNER = /data-connected-here="/g;
    const count = (html: string) => html.match(BANNER)?.length ?? 0;

    it('the client’s own window: one banner while someone is connected, none when nobody is', () => {
        expect(count(shell({ ...EMPTY_FEATURES, remote: remoteSection([PILOT]) }))).toBe(1);
        expect(count(shell({ ...EMPTY_FEATURES, remote: remoteSection([]) }))).toBe(0);
    });

    it('the Pilot’s window reads the host’s list (itself in it) and has its own badge: no banner', () => {
        const driving: ShellRemote = { host: 'client-box', driver: 'Work laptop', driving: true, locked: false };
        expect(count(shell({ ...EMPTY_FEATURES, remote: remoteSection([PILOT]) }, driving))).toBe(0);
    });
});

describe('main raises the desktop notice on each arrival', () => {
    it('main watches remote access with ConnectWatch and shows a notice from connectNotice, whose press brings the window up', () => {
        const main = readFileSync('src/main/main.ts', 'utf8');
        expect(main).toMatch(/new ConnectWatch\(\)/);
        // Since Tynn #997 (2g-4a): from genie-host's remote.watch, on main's own client.
        expect(main).toMatch(/ownProtocol\.watchRemote\([\s\S]{0,1600}\.next\(view\.connections\)[\s\S]{0,600}connectNotice\(label, view\.hostName\)[\s\S]{0,300}desktopNotices\.show\(notice\.title, notice\.body, \(\) => \{ revealMainWindow\(/);
    });
});
