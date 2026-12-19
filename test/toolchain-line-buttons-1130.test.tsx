import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ToolStatus } from '../src/core/toolchain.js';
import { ToolUpdateActions } from '../src/renderer/components/FeatureSurfaces.js';
import type { FeatureAction } from '../src/renderer/features.js';

/**
 * TOOL UPDATES STAY ON THE INSTALLED LINE (Tynn #1130), on the Toolchain row: the patch is the row's Update; another line
 * (PHP 8.6.0 beside 8.4) is a separate INSTALL, side by side — it never runs the update, which would move `php` and every
 * site and worker on it to a new line.
 */

function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
    const out: ReactElement<Record<string, unknown>>[] = [];
    const walk = (n: ReactNode) => Children.forEach(n, (c) => {
        if (!isValidElement(c)) return;
        out.push(c as ReactElement<Record<string, unknown>>);
        walk((c.props as { children?: ReactNode }).children);
    });
    walk(node);
    return out;
}
const buttons = (t: ToolStatus, sent: FeatureAction[]) =>
    elements((ToolUpdateActions as (p: unknown) => ReactNode)({ t, busy: false, onAction: (a: FeatureAction) => sent.push(a) }))
        .filter((e) => typeof e.props['data-action'] === 'string');
const html = (t: ToolStatus) => renderToStaticMarkup(<ToolUpdateActions t={t} busy={false} onAction={() => {}} />);

const PHP: ToolStatus = { tool: 'php', installed: '8.4.28', latest: '8.4.29', tone: 'update-available', source: 'php.net releases', patch: '8.4.29', upgrade: '8.6.0' };

describe('#1130 — another line is an Install beside the row, never an update', () => {
    it('PHP 8.4.28: “Update to 8.4.29”, and 8.6.0 is “Install 8.6.0”, never “Update to 8.6.0”', () => {
        const markup = html(PHP);
        expect(markup).toContain('Update to 8.4.29');
        expect(markup).toContain('Install 8.6.0');
        expect(markup).not.toContain('Update to 8.6.0');
    });

    it('pressing 8.6.0 installs it side by side (consented), and no button sends an update to another line', () => {
        const sent: FeatureAction[] = [];
        for (const b of buttons(PHP, sent)) (b.props['onClick'] as () => void)();
        expect(sent).toContainEqual({ kind: 'toolchain.update', tool: 'php', version: '8.4.29' });
        expect(sent).toContainEqual({ kind: 'toolchain.installPhp', version: '8.6.0', consent: true });
        expect(sent.filter((a) => a.kind === 'toolchain.update' && a.version !== '8.4.29')).toEqual([]);
    });

    it('PHP 8.4.29 with only 8.6.0 newer: no update button at all; the Install is still there', () => {
        const only: ToolStatus = { tool: 'php', installed: '8.4.29', latest: '8.4.29', tone: 'up-to-date', source: 'php.net releases', upgrade: '8.6.0' };
        const sent: FeatureAction[] = [];
        for (const b of buttons(only, sent)) (b.props['onClick'] as () => void)();
        expect(sent).toEqual([{ kind: 'toolchain.installPhp', version: '8.6.0', consent: true }]);
    });

    it('Node and Python the same: Install for the other line', () => {
        const sent: FeatureAction[] = [];
        const node: ToolStatus = { tool: 'node', installed: '22.20.0', latest: '22.21.1', tone: 'update-available', source: 'genie', patch: '22.21.1', upgrade: '24.12.0' };
        const python: ToolStatus = { tool: 'python', installed: '3.13.15', latest: null, tone: 'update-available', source: null, patch: '3.13.17', upgrade: '3.15.1' };
        for (const b of [...buttons(node, sent), ...buttons(python, sent)]) (b.props['onClick'] as () => void)();
        expect(sent).toContainEqual({ kind: 'toolchain.installNode', version: '24.12.0', consent: true });
        expect(sent).toContainEqual({ kind: 'toolchain.installPython', version: '3.15.1', consent: true });
        expect(sent.filter((a) => a.kind === 'toolchain.update' && (a.version === '24.12.0' || a.version === '3.15.1'))).toEqual([]);
    });
});
