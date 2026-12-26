import type { ReactNode } from 'react';
import type { HostActionName } from '../../core/host-actions.js';

export interface HostChoiceProps<V> { action: HostActionName; of: string; value: V; run: (value: V) => unknown; children: (at: { change: (value: V) => void; busy: boolean }) => ReactNode }

/** Tynn #1285: not written yet. */
export function HostChoice<V>({ run, children }: HostChoiceProps<V>) { return <>{children({ change: (value) => { void run(value); }, busy: false })}</>; }
