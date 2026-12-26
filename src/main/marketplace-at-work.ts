import type { AtWork } from '../core/at-work.js';
import { marketplacePress } from '../core/feature-press.js';
import type { MarketplaceApi } from '../core/marketplace.js';

/** Lists a piece of work for every window from when it begins until it has answered (HostFeatures.during). */
export type During = <T>(work: AtWork, run: () => Promise<T>) => Promise<T>;

/**
 * THE MARKETPLACE, SEEN AT WORK (Tynn #1285): a package that is downloaded for its review, or installed, is under way at its button in
 * every window. The host takes one at a time, so the second window's press would only be refused.
 */
export function marketplaceAtWork(api: MarketplaceApi, during: During): MarketplaceApi {
    // Which package a review is of: an install names only the review.
    const reviews = new Map<string, string>();
    return {
        search: (query, cursor) => api.search(query, cursor),
        prepare: (id, version) => during(marketplacePress(id), async () => {
            const review = await api.prepare(id, version);
            reviews.set(review.token, id);
            return review;
        }),
        install: async (token, consent) => {
            const id = reviews.get(token);
            const answer = await (id === undefined ? api.install(token, consent) : during(marketplacePress(id), () => api.install(token, consent)));
            reviews.delete(token);
            return answer;
        },
        discard: async (token) => { reviews.delete(token); await api.discard(token); },
    };
}
