import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RemoteAccess } from '../src/renderer/components/FeatureSurfaces.js';
import type { RemoteSection, TynnWorkstationState } from '../src/renderer/features.js';

/**
 * THIS MACHINE ON THE TYNN NETWORK (Tynn #836; Genie 1's Tynn workstation registration). Settings → Remote access says
 * whether this machine is registered with Tynn — the thing a share, the relay and the Tynn workstations list all
 * stand on — and, when it is not, why, in Tynn's or Genie's own words.
 */
const base: RemoteSection = { host: 'alphar', url: null, unavailable: 'stopped', locked: false, pin: null, devices: [], connections: [], enabled: false, firewall: false };
const render = (tynnWorkstation: TynnWorkstationState | null | undefined) => renderToStaticMarkup(<RemoteAccess remote={{ ...base, tynnWorkstation }} workspaces={[]} onAction={() => {}} />);

describe('the Tynn row', () => {
    it('registered: says so, with this machine’s workstation id', () => {
        const html = render({ registered: true, host: 'https://tynn.example.com', workstationId: 'ws_01abc' });
        expect(html).toMatch(/data-tynn-workstation="registered"/);
        expect(html).toContain('ws_01abc');
        expect(html).toContain('tynn.example.com');
    });

    it('not registered: says why', () => {
        const html = render({ registered: false, reason: 'sign in to Tynn to register this machine' });
        expect(html).toMatch(/data-tynn-workstation="unregistered"/);
        expect(html).toContain('sign in to Tynn to register this machine');
    });

    // Tynn #838: this machine on the relay, as a host.
    it('reachable over the Tynn relay: says so, naming the relay', () => {
        const html = render({ registered: true, host: 'https://tynn.example.com', workstationId: 'ws_01abc', relay: { state: 'reachable', relay: 'wss://relay.example.com' } });
        expect(html).toMatch(/data-tynn-relay="reachable"/);
        expect(html).toContain('relay.example.com');
    });

    it('not reachable: Tynn’s own reason', () => {
        const html = render({ registered: true, host: 'https://tynn.example.com', workstationId: 'ws_01abc', relay: { state: 'unavailable', reason: 'No relay is configured for this workstation, so it cannot be reached over Tynn.' } });
        expect(html).toMatch(/data-tynn-relay="unavailable"/);
        expect(html).toContain('No relay is configured for this workstation, so it cannot be reached over Tynn.');
    });

    it('relay off (remote access off): says how to turn it on', () => {
        const html = render({ registered: true, host: 'https://tynn.example.com', workstationId: 'ws_01abc', relay: { state: 'off' } });
        expect(html).toMatch(/data-tynn-relay="off"/);
        expect(html).toContain('Turn on remote access');
    });

    it('not read yet: no row (CONTROL — the row is driven by the state, not always drawn)', () => {
        expect(render(null)).not.toContain('data-tynn-workstation');
        expect(render(undefined)).not.toContain('data-tynn-workstation');
    });
});

/**
 * A DRONE'S DISCOVERY (genie#1278 W5). What this machine is comes from Tynn (`role`, set by main from
 * `GET /api/v1/workstations/me`). On a drone the tailnet's device count is not drawn; the title bar's host picker is
 * given to every machine since Tynn #423 (every client a pilot; host-picker-role.test.tsx). Since Tynn #640 that picker is the one way to another machine: Settings →
 * Remote access draws "Drive another machine" for nobody (test/remote-settings-own-only.test.tsx). Hiding is not the boundary — Tynn refuses a drone's list and grants, and the relay refuses a member without a grant —
 * but a drone offers nothing it would only be refused.
 */
describe('Tynn\'s restricted role hides browsing and discovery (unchanged by Tynn #893)', () => {
    const connect = { state: null, remembered: [], onConnect: () => {}, onDisconnect: () => {} };
    const tailscale = { installed: true, running: true, state: 'running', self: { hostname: 'box', dnsName: 'box.tail.ts.net', ip: null, online: true, os: 'linux' }, peers: [{ hostname: 'other', ip: '100.64.0.2', online: true, os: 'linux', dnsName: 'other.tail.ts.net' }] } as unknown as NonNullable<RemoteSection['tailscale']>;
    const draw = (role: 'pilot' | 'drone' | null) => renderToStaticMarkup(
        <RemoteAccess remote={{ ...base, tailscale, tynnWorkstation: { registered: true, host: 'https://tynn.example.com', workstationId: 'ws_1', role } }} workspaces={[]} onAction={() => {}} connect={connect} />,
    );

    it('restricted: no "Drive another machine", no tailnet device count, and no role word on the page (Tynn #893)', () => {
        const html = draw('drone');
        expect(html).not.toContain('Drive another machine');
        expect(html).not.toContain('data-form="connect-remote"');
        expect(html).not.toMatch(/devices? on your tailnet/);
        expect(html).not.toContain('data-workstation-role');
        expect(html).not.toMatch(/\b(pilot|drone)\b/i);
    });

    it('primary (CONTROL): the tailnet device count is drawn; driving another machine is the host picker’s, not this page’s', () => {
        const html = draw('pilot');
        expect(html).not.toContain('Drive another machine');
        expect(html).not.toContain('data-form="connect-remote"');
        expect(html).toMatch(/1 device on your tailnet/);
        expect(html).not.toContain('data-workstation-role');
    });

    it('not on the Tynn network (signed out): nothing of Tynn to restrict; tailnet pairing stays as it was', () => {
        const html = renderToStaticMarkup(<RemoteAccess remote={{ ...base, tailscale, tynnWorkstation: { registered: false, reason: 'sign in to Tynn to register this machine', role: null } }} workspaces={[]} onAction={() => {}} connect={connect} />);
        expect(html).toMatch(/1 device on your tailnet/);
        expect(html).not.toContain('Drive another machine');
    });
});
