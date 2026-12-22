import consent from './presets/consent.json' with { type: 'json' };
import majority from './presets/majority.json' with { type: 'json' };
import unanimous from './presets/unanimous.json' with { type: 'json' };
import type { SilencePolicy, Workflow } from './types.js';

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

export const PRESETS: readonly Preset[] = [consent as Preset, majority as Preset, unanimous as Preset];
