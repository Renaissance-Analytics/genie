import type { CloudName } from './deploy-account.js';

/**
 * THE PROVIDERS THIS GENIE DEPLOYS TO (Tynn #875). While it is empty there is nothing to deploy with, so no agent is given the `deploy` tool
 * or reads of it in its guide. main/deploy-adapters.ts has the parts themselves; a test holds the two to be the same.
 */
export const DEPLOY_PROVIDERS: readonly CloudName[] = ['laravel-cloud'];
export const DEPLOYS: boolean = DEPLOY_PROVIDERS.length > 0;
