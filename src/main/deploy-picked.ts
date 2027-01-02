import { quote } from '../core/deploy-words.js';
import { stop, type Stop } from './deploy-http.js';
import { NAME_TAKEN, type ProviderRef, type WantedResource } from './deploy-provider.js';

/**
 * A database or cache that was PICKED FROM WHAT IS THERE (Tynn #883): found by its id alone, whatever it is called or set to. When it is
 * gone, nothing is made in its place. Without an id a resource is wanted by its name, and made when it is not there.
 */
export const pickedId = (wanted: WantedResource): string | null => wanted.fields[`${wanted.kind}_id`] || null;
export const byId = (ref: ProviderRef): Readonly<Record<string, string>> => ({ [`${ref.kind}_id`]: ref.id });
export const isWanted = (wanted: WantedResource, there: { readonly id: string; readonly name: string }): boolean => {
    const picked = pickedId(wanted);
    return picked === null ? there.name === wanted.name : there.id === picked;
};
/**
 * Several workspaces can use one account. So a database or cache that only HAS THE NAME counts as the wanted one when what is deployed
 * here uses it already, and never for a new place: it may be another workspace's (Tynn #876). Nothing is said of whose it is.
 */
export const mayBeAnothers = (): Stop => stop('refused', NAME_TAKEN);
export const pickedIsGone = (provider: string, wanted: WantedResource): Stop => stop('refused', `The ${wanted.kind} ${quote(wanted.name)} that was picked is not there at ${provider} now. Nothing is made in its place: pick another one.`);
