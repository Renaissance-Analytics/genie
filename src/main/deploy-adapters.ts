import { laravelCloud } from './deploy-laravel-cloud.js';
import type { ProviderAdapter } from './deploy-provider.js';

/** The part for each provider of core/deploy-on.ts, in that order. A Genie under test reaches none of them (deploy-test-clouds.ts). */
export const deployAdapters: readonly ProviderAdapter[] = [laravelCloud];
