import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { renameOverSync } from '../core/atomic-rename.js';
import type { DeckItem } from '../core/deck.js';
import { lanesOf } from '../core/feature-press.js';
import { NOT_STARTED_DECK_ID, notStartedItem } from '../core/not-started.js';
import type { FeatureAction } from '../renderer/features.js';
import { toolOfAction } from './feature-toolchain.js';
import { named } from './toolchain-lanes.js';

const OTHERS: Readonly<Record<string, string>> = {
    'toolchain.setDefault': 'Change which version of a language is the default', 'toolchain.machinePath': 'Change your PATH', 'toolchain.composerAlias': 'Take out an old Composer line',
    'toolchain.removeOlder': 'Remove older versions of a language', 'toolchain.repair': 'Repair your tools', 'toolchain.check': 'Check your tools', 'tailscale.install': 'Install Tailscale', 'keyring.fix': 'Set up the keyring',
};
const LANES: Readonly<Record<string, string>> = {
    sites: 'A change of a site', site: 'An action on a site', proc: 'An action on a process', procs: 'A new process', service: 'An action on an engine', engines: 'A change of a workspace’s engines',
    flow: 'An action on a flow', flows: 'A new flow', setting: 'A change of a setting', storage: 'A clean-up of a workspace', 'genie-mail': 'A change of Genie Mail', certificate: 'The certificate work', question: 'An answer to a question', questions: 'A clean-up of your questions',
    knowledge: 'A new note in Knowledge', mail: 'A message to an agent', tynn: 'The Tynn sign-in', github: 'The GitHub sign-in', tailscale: 'A change of Tailscale', firewall: 'The firewall change', remote: 'A change of remote access', plugin: 'A change of a plugin', workspace: 'A change of a workspace',
};

/** What a press asked for, for whoever reads later that it was not started. */
export function askedFor(action: FeatureAction): string {
    const own = OTHERS[action.kind], tool = own === undefined ? toolOfAction(action) : null;
    if (own !== undefined) return own;
    if (tool) {
        const does = action.kind.startsWith('toolchain.remove') ? 'Remove' : action.kind === 'toolchain.update' ? 'Update' : action.kind === 'toolchain.repairCli' ? 'Repair' : action.kind === 'toolchain.startDocker' ? 'Start' : 'Install';
        if (action.kind === 'toolchain.installVcRuntime') return `Install ${named('vcredist')}`;
        return `${does} ${tool.tool === 'playwright' ? 'Playwright’s browsers' : named(tool.tool)}${tool.version !== undefined && tool.version !== 'latest' ? ` ${tool.version}` : ''}`;
    }
    return LANES[lanesOf(action, '')[0]?.split(' ')[0] ?? ''] ?? 'Your last action';
}

/**
 * WHAT WAITED WHEN GENIE STOPPED (Tynn #1535). It is held, not begun, and this process ends with it: so it is written down as it waits,
 * and the next host says it once, until the person puts it away. Called off, it goes on, and nothing is said.
 */
export class NotStarted {
    readonly #listeners = new Set<() => void>();
    /** From hosts before this one. */
    #before: { what: readonly string[]; at: number };

    constructor(private readonly file: string, private readonly now: () => number = Date.now) { this.#before = this.#read(); }

    /** What waits now, the whole list each time; none = it goes on after all, or nothing waits. */
    waiting(what: readonly string[]): void { this.#write(what.length > 0 ? { what: [...this.#before.what, ...what], at: this.now() } : this.#before); }

    items(): DeckItem[] { return this.#before.what.length > 0 ? [notStartedItem(this.#before.what, this.#before.at)] : []; }

    dismiss(id: string): boolean {
        if (id !== NOT_STARTED_DECK_ID || this.#before.what.length === 0) return false;
        this.#before = { what: [], at: 0 };
        this.#write(this.#before);
        for (const listener of this.#listeners) listener();
        return true;
    }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    #write(kept: { what: readonly string[]; at: number }): void {
        const temp = `${this.file}.${process.pid}.tmp`;
        try { if (kept.what.length === 0) rmSync(this.file, { force: true }); else { writeFileSync(temp, JSON.stringify(kept), { mode: 0o600 }); renameOverSync(temp, this.file); } } catch { /* the update goes on */ }
    }

    #read(): { what: readonly string[]; at: number } {
        try {
            const v = JSON.parse(readFileSync(this.file, 'utf8')) as { what?: unknown; at?: unknown };
            if (Array.isArray(v.what) && typeof v.at === 'number') return { what: v.what.filter((one): one is string => typeof one === 'string'), at: v.at };
        } catch { /* nothing was waiting */ }
        return { what: [], at: 0 };
    }
}
