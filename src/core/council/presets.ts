import consent from './presets/consent.json' with { type: 'json' };
import majority from './presets/majority.json' with { type: 'json' };
import unanimous from './presets/unanimous.json' with { type: 'json' };
import type { COST_KEYS, SilencePolicy, Workflow } from './types.js';

/**
 * Named starting points, offered as data and never applied: an editor shows them beside a blank workflow with nothing
 * preselected. A preset leaves out what only the owner can say (who may start a proposal, and whom to escalate to), so
 * it is not a valid workflow by itself. `member_silence_policy` is the charter's rule, offered with it.
 */
export interface Preset {
    readonly id: 'consent' | 'majority' | 'unanimous';
    readonly member_silence_policy: SilencePolicy;
    readonly workflow: Omit<Workflow, 'schema' | 'project' | 'kind' | 'version' | 'initiation' | 'escalate_to' | 'key_id' | 'signature'>;
}

/** What a new council's votes cost its members (Tynn #1442). `asks` is this unless it looks after a package (council-uses.ts `asksFit`) or somebody chose. */
export const COST_RULES = { needs: 'vote', asks: 'subject', others: 'nothing', delivery: 'at_once', closes: 'deadline', tells: 'each_vote' } as const satisfies Required<Pick<Workflow, (typeof COST_KEYS)[number]>>;

export const PRESETS: readonly Preset[] = [consent as Preset, majority as Preset, unanimous as Preset];
