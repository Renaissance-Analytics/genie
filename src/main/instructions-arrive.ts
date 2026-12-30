import type { Forwarder } from './local-forwarder.js';
/** Tynn #1610: not built yet. */
export type Arrival = 'arrived' | 'lost' | 'no-answer';
export const instructionsArrive = (_forwarder: Pick<Forwarder, 'address' | 'key'>, _model: string, _signal: AbortSignal): Promise<Arrival> => Promise.resolve('arrived');
