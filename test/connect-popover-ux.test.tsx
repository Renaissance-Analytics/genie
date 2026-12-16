import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConnectMenu } from '../src/renderer/components/ConnectMenu.js';

/**
 * "YOUR WORKSTATIONS" READS AT A GLANCE (the owner, 2026-10-28, on beta.50's popover: "the workstation connection UI is
 * ugly"): names were cut ("Foundati…"), every row repeated a full role-change button that wrapped onto two lines, the
 * role was a lone paper-plane glyph nobody could read, and each machine sat in its own boxed card.
 *
 * Genie 1 (v0.7.0-beta.342, renderer/pages/master.tsx HostsPanel :4879-5137): a compact list, one line per machine —
 * its state, its name in bold, a small Open — a ⟳ rescan in the corner, and no other per-row buttons but Forget.
 * Since Tynn #893 a row says no role and offers no role change anywhere: a machine is a host or a client by what it does.
 */

const LIST = { ok: true as const, workstations: [
    { id: 'ws_found', name: 'Foundation-Workstation', active: true, connectable: true, local: true, source: 'owner', mine: true },
    { id: 'ws_aion', name: 'Aionima', active: true, connectable: true, local: true, source: 'owner', mine: true },
] };
const row = (html: string, id: string) => { const at = html.slice(html.indexOf(`data-tynn-workstation-row="${id}"`)); return at.slice(0, at.indexOf('</li>')); };

describe('the popover', () => {
    const html = renderToStaticMarkup(<ConnectMenu workstations={LIST} onOpenWorkstation={() => {}} onOpenSurface={() => {}} onRefresh={() => {}} />);

    it('names are shown in full: never cut with an ellipsis', () => {
        expect(row(html, 'ws_found')).toContain('Foundation-Workstation');
        expect(row(html, 'ws_found')).not.toMatch(/class="[^"]*\btruncate\b[^"]*"[^>]*>Foundation-Workstation/);
    });

    it('no role and no role switch in the popover (Tynn #893)', () => {
        expect(html).not.toContain('data-action="change-role"');
        expect(html).not.toContain('data-workstation-role');
        expect(html).not.toMatch(/\bMake\b/);
    });

    it('rows are a list, not boxed cards', () => {
        expect(row(html, 'ws_found')).not.toMatch(/data-tynn-workstation-row="ws_found"[^>]*class="[^"]*\bborder\b/);
    });

    it('Open is a real button on every machine you may reach', () => {
        expect(row(html, 'ws_found')).toMatch(/<button[^>]*data-action="open-workstation"/);
    });

    it('ask Tynn again from the menu itself (Genie 1’s ⟳): a real button', () => {
        expect(html).toMatch(/<button[^>]*data-action="refresh-workstations"/);
    });
});

    it('CONTROL: TynnWorkstationRows with onSetRole still offers it (what Settings renders)', () => {
        const html = renderToStaticMarkup(<TynnWorkstationRows list={LIST} onOpenWorkstation={() => {}} onSetRole={setRole} />);
        expect(html).toContain('data-action="change-role"');
    });
});

describe('wired: the title bar and ⌘K hand nothing a role switch (Tynn #893)', () => {
    const strip = (text: string): string => text.split(/\r?\n/).map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1')).join('\n');
    const shell = strip(readFileSync(new URL('../src/renderer/Shell.tsx', import.meta.url), 'utf8'));
    const app = strip(readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8'));

    it('Shell’s title-bar connect object carries no onSetRole', () => {
        const connect = /connect=\{remote \|\| scoped \|\| !remoteConnect[^\n]*/.exec(shell)?.[0] ?? '';
        expect(connect).toContain('onOpenWorkstation');
        expect(connect).not.toContain('onSetRole');
    });

    it('the ⌘K dialog is given no onSetRole, and neither is its Other ways view (a ConnectRemote)', () => {
        // To the dialog's own closing `/>` on a line of its own: since Tynn #640 its `other={<ConnectRemote … />}` prop
        // closes a tag first, and a lazy match to the first `/>` stopped inside it.
        const dialog = /<ConnectDialog([^]*?)\n\s*\/>/.exec(app)?.[1] ?? '';
        const other = /\n\s*other=\{<ConnectRemote [^\n]*\/>\}/.exec(dialog)?.[0] ?? '';
        const own = dialog.replace(other, '');
        // CONTROL: both parts were found, so the absence below is read from the dialog's own props.
        expect(other).not.toBe('');
        expect(own).toContain('onOpenWorkstation');
        expect(own).not.toContain('onSetRole');
        expect(other).toContain('onOpenWorkstation');
        expect(other).not.toContain('onSetRole');
    });
});
