import type { ReportInput } from './report.js';
import type { LookUp, ReviewStep } from './review-steps.js';
import type { Control } from './types.js';

/** THE REPO GAP REVIEW (Tynn #516): its shape, before it does anything. */
export const gapSteps = (_all: readonly Control[] = []): readonly ReviewStep[] => [];
export async function gapReport(_outputs: Readonly<Record<string, unknown>>, _look: LookUp, _all: readonly Control[] = []): Promise<ReportInput> { return { flow: 'repo-gap-review', controls: [] }; }
