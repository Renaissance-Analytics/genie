import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as tynnNetwork from '../src/main/tynn-network.js';
import { connectableWorkstations } from '../src/main/tynn-network.js';
import * as connectMenu from '../src/renderer/components/ConnectMenu.js';
import { TynnWorkstationRows } from '../src/renderer/components/ConnectMenu.js';

/**
 * NO ROLE, AND NO ROLE CHANGE, IN GENIE (Tynn #893; coordinator ruling 2026-12-16). A machine is a host or a client by what
 * it does, so a workstation row shows no role badge and offers no "Make …" button, and Genie never asks Tynn to change a
 * role (it replaced genie#1278 W6's switch). Tynn's own role, which still decides who a host admits, is read and never
 * shown (test/admission-unchanged-893.test.ts).
 */
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('the workstation rows', () => {
    // As Tynn lists them: each still says its role.
    const tynnRows = [
        { id: 'ws_desk', name: 'desk', status: 'active', is_local: true, connectable: true, source: 'owner', registered_by_you: true, role: 'pilot' },
        { id: 'ws_cloud', name: 'cloud', status: 'active', is_local: false, connectable: true, source: 'owner', registered_by_you: true, role: 'drone' },
        { id: 'ws_guest', name: 'guest-desk', status: 'active', is_local: true, connectable: true, source: 'invite', role: 'pilot' },
    ];

    it('the list Genie keeps carries no role', async () => {
        const out = await connectableWorkstations(async () => json(200, { workstations: tynnRows }), new Set());
        expect(out.ok).toBe(true);
        expect(out.ok ? out.workstations.length : 0).toBe(3);
        for (const w of out.ok ? out.workstations : []) expect(Object.keys(w)).not.toContain('role');
    });

    it('a row shows no role and no role change, and still opens (control)', async () => {
        const list = await connectableWorkstations(async () => json(200, { workstations: tynnRows }), new Set());
        const html = renderToStaticMarkup(<TynnWorkstationRows list={list} onOpenWorkstation={() => {}} />);
        expect(html).toContain('data-tynn-workstation-row="ws_desk"');
        expect(html).toMatch(/<button[^>]*data-action="open-workstation"/);
        expect(html).not.toContain('data-workstation-role');
        expect(html).not.toContain('data-action="change-role"');
        expect(html).not.toContain('data-form="change-role"');
        expect(html).not.toMatch(/\bMake\b/);
    });
});

describe('nothing left to change a role with', () => {
    it('Tynn is never asked to change a role', () => {
        expect(Object.keys(tynnNetwork)).not.toContain('setWorkstationRole');
        expect(readFileSync(new URL('../src/main/tynn-network.ts', import.meta.url), 'utf8')).not.toMatch(/\/role['`]/);
    });

    it('there is no code prompt for one', () => {
        expect(Object.keys(connectMenu)).not.toContain('RoleChangeForm');
    });
});
