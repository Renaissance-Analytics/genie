// PM GC-3 (Tynn #936) RED STUB: the names the Spikes tests import, with no behaviour yet.
export const SPIKES_API: Readonly<Record<string, { readonly method: string; readonly path: string }>> = {};
export const SPIKES_GAPS: Readonly<Record<string, string>> = {};
export const SPIKES_LIST_QUERY: readonly string[] = [];
export const SPIKE_GROUP_STATES: readonly string[] = [];
export const SPIKES_FIELDS: Readonly<Record<string, readonly string[]>> = {};
export const SPIKES_DECIDE_BODY: readonly string[] = [];
export const SPIKES_STATES: readonly string[] = [];
export const SPIKES_STATE_GAPS: Readonly<Record<string, string>> = {};
export type SpikesView = { groups: never[]; chosen: number | null; group: null; groupRefused: string | null };
export const parseSpikeGroups = (_json: unknown): never[] | null => null;
export const parseSpikeGroup = (_json: unknown): null => null;
export const decideBlockers = (_g: unknown): string[] => [];
export const decideBody = (_raw: unknown): { ok: false; reason: string } => ({ ok: false, reason: 'not built' });
export const spikesActionRequest = (_p: string, _a: string, _id: string | undefined): null => null;
