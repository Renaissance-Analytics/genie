// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { SignalState } from '../src/core/deck.js';
import { LimitNoticeBook, limitNoticeAccountId, type LimitAlertSignal } from '../src/core/limit-alerts.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';

/**
 * EVERY PROVIDER NOTICE SHOWS ITS LOGO (Tynn issue #770, after #2220). The owner's Dashboard showed two rate-limit cards:
 * "95% of the weekly window used" with the Claude logo, and "91% of the 5-hour window used" with none. The second was a
 * notice kept on disk before the provider rode on it, so it had no `provider` and DeckRow drew nothing. Its id still names
 * the account (`genie:limit-alert:<alert>:<account>:<window>:<reset>`), and the account names its provider.
 * Names are RFC 2606 fixtures.
 */
const NOW = 1_760_000_000_000;
const HOUR = 3_600_000;
const noop = () => {};
const QUIET: SignalState = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false };
const PROVIDERS: Readonly<Record<string, string>> = { account_a: 'claude', account_b: 'claude', 'codex:work': 'codex' };
const ROW: AgentRow = {
    id: 'a_meridian', name: 'meridian', provider: 'claude', workspaceId: 'ws_atlas', fidelity: 'declared', state: 'working', duration: null, ask: null,
    reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null,
    commsAgeSeconds: null, contextUsed: null, contextSize: null,
};
const providerOf = (accountId: string): string | undefined => PROVIDERS[accountId];

const fresh: LimitAlertSignal = {
    kind: 'limit-alert', id: `genie:limit-alert:al_1:account_a:7d:${NOW + HOUR}`, at: NOW, expiresAtMs: NOW + HOUR, alertId: 'al_1',
    sound: 'alert-vega', title: '95% of the weekly window used', body: 'b', provider: 'claude',
};
/** As it was written before the provider rode on the notice: no `provider` field. */
const kept = { id: `genie:limit-alert:al_2:account_b:5h:${NOW + HOUR}`, title: '91% of the 5-hour window used', body: 'b', at: NOW, expiresAtMs: NOW + HOUR };

describe('a notice kept without its provider is given the provider of the account it names', () => {
    it('the account id is read back out of the notice id, a colon in the account id included', () => {
        expect(limitNoticeAccountId(kept.id)).toBe('account_b');
        expect(limitNoticeAccountId(`genie:limit-alert:al_3:codex:work:7d opus:${NOW}`)).toBe('codex:work');
        // CONTROL: an id that is not a limit notice's, or too short to name an account, names none.
        expect(limitNoticeAccountId('genie:other:al_1:account_a:7d:1')).toBeNull();
        expect(limitNoticeAccountId('genie:limit-alert:old')).toBeNull();
    });

    it('its Deck item carries the provider, and one that had its own keeps it', () => {
        const book = new LimitNoticeBook(() => [kept], noop, providerOf);
        book.record(fresh);
        const items = book.items(NOW);
        book.close();
        expect(items.map((i) => [i.title, i.provider])).toEqual([
            ['91% of the 5-hour window used', 'claude'],
            ['95% of the weekly window used', 'claude'],
        ]);
    });

    it('an account the host does not know gives no provider, never a guessed one', () => {
        const unknown = { ...kept, id: `genie:limit-alert:al_2:account_gone:5h:${NOW + HOUR}` };
        const book = new LimitNoticeBook(() => [unknown], noop, providerOf);
        const items = book.items(NOW);
        book.close();
        expect(items).toHaveLength(1);
        expect(items[0]!.provider).toBeUndefined();
    });

    it('the Dashboard draws a logo on both cards of the owner’s screenshot', () => {
        const book = new LimitNoticeBook(() => [kept], noop, providerOf);
        book.record(fresh);
        const items = book.items(NOW);
        book.close();
        const html = renderToStaticMarkup(
            <Dashboard
                rows={[ROW]} workspaces={[{ id: 'ws_atlas', path: '/w/atlas.example', name: 'atlas.example' }]} onOpenAgent={noop} onAddAgent={noop}
                waiting={{ items, signals: QUIET, answering: null, onAnswer: noop, onOpenItem: noop, now: NOW }}
            />,
        );
        for (const item of items) {
            const at = html.indexOf(`data-deck-item="${item.id}"`);
            expect(at).toBeGreaterThan(-1);
            const next = html.indexOf('data-deck-item="', at + 1);
            const card = html.slice(at, next === -1 ? undefined : next);
            expect(card, item.title).toMatch(/data-deck-provider="claude"/);
        }
    });

    it('genie-host builds its notice book with the accounts’ providers', async () => {
        const { readFileSync } = await import('node:fs');
        const code = readFileSync('src/main/genie-host.ts', 'utf8');
        const built = /new LimitNoticeBook\(([\s\S]*?)\n    \);/.exec(code)?.[1] ?? '';
        expect(built).not.toBe('');
        expect(built).toMatch(/accounts\.list\(\)[\s\S]*\.provider/);
    });
});
