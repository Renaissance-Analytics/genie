import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The rule is driven in host-idle.test.ts; this holds that genie-host.ts asks it, with what the host itself holds. Comments stripped by line. */

const strip = (file: string) => readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');

describe('genie-host.ts', () => {
    const host = () => strip('src/main/genie-host.ts');

    it('the idle exit asks hostIdleStep, with the armed flows and scheduled tasks from its own replicas', () => {
        const src = host();
        // A connection with an agent of a contact holds the host as an agent of its own does (Tynn #1556).
        expect(src).toMatch(/hostIdleStep\(\{ agents: host\.count \+ \(hostContactsNow\?\.connections\(\) \?\? 0\), windows: engine\.clients, ptys: relay\?\.live\(\) \?\? 0, moves: movesNow\?\.running\(\)\.length \?\? 0, \.\.\.onTheClock\(hostFlows\.list\(\), hostBook\.kept\(\)\) \}, lastBusy, Date\.now\(\), idleMs\)/);
    });

    it('the wait is hostIdleMs of GENIE_HOST_IDLE_MS, and with none (0 = never) no idle clock is started (P10.1c)', () => {
        const src = host();
        expect(src).toMatch(/const idleMs = hostIdleMs\(process\.env\.GENIE_HOST_IDLE_MS, managed !== null\);/);
        expect(src).not.toMatch(/Number\(process\.env\.GENIE_HOST_IDLE_MS/);
        expect(src).toMatch(/if \(idleMs !== null\) \{\s*setInterval\(\(\) => \{\s*const step = hostIdleStep\(/);
    });

    it('mail with a contact asks the registry whether an agent is here, away or gone, and looks again when that changes (Tynn #1556)', () => {
        const src = host().replace(/\s+/g, ' ');
        expect(src).toContain('new ContactMail({ inbox: own.inbox, agent: (id) => hostRegistry.mailStanding(id),');
        expect(src).toContain("if (event.store !== 'registry') return; contacts.agentsChanged(); contactMailNow?.agentsChanged(); });");
        expect(src).toContain('refresh: async () => (await hostContactsNow?.book.refresh()) ?? false');
    });

    it('a contact that no longer stands ends what it has open here at once (Tynn #1555)', () => {
        expect(host().replace(/\s+/g, ' ')).toContain('onLost: () => { relayHostService.judge(); },');
    });

    it('the contacts page hears of its account through its own look at it (Tynn #1555)', () => {
        expect(host()).toContain('account.onChange(() => contactsPort.accountChanged());');
    });

    it('no second reading of the clock is left beside it', () => {
        expect(host()).not.toMatch(/Date\.now\(\) - lastBusy/);
    });
});
