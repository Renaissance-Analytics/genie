import type { AtWork } from '../core/at-work.js';
import type { MarketplaceApi } from '../core/marketplace.js';

/** Lists a piece of work for every window from when it begins until it has answered (WorkBook.during). */
export type During = <T>(work: AtWork, run: () => Promise<T>) => Promise<T>;

export function marketplaceAtWork(api: MarketplaceApi, _during: During): MarketplaceApi {
    return api;
}
