/** THE ADDRESS OF A REPOSITORY, READ (Tynn #874, #875). Only the text of it: nothing here starts git or looks at a folder. */
/** `git@host:team/web.git` and `ssh://git@host/team/web.git`: the usual remote of a person who signs in with a key. No password can stand in it. */
const BY_KEY = /^(?:[a-z][a-z0-9_-]*@[a-z0-9][a-z0-9.-]*:(?![/:])|ssh:[/][/][a-z][a-z0-9_-]*@[a-z0-9][a-z0-9.-]*(?::[0-9]+)?[/])[^:@\s]+$/i;
/** The address as it may stand in a plan: without a sign-in, for a plan is shown and written down. Null: Genie does not read such an address. */
export function repositoryAt(address: string): string | null {
    if (BY_KEY.test(address)) return address;
    let url: URL;
    try { url = new URL(address); } catch { return null; }
    if (url.protocol !== 'https:') return null;
    url.username = ''; url.password = ''; url.search = ''; url.hash = '';
    return url.href;
}

/** Host and path, however it is reached: one for all the addresses of one repository. Null: Genie does not read such an address. */
export function repositoryKey(address: string): string | null {
    const at = repositoryAt(address), m = at === null ? null : /^(?:https:[/][/]|ssh:[/][/][^@]+@|[^@/]+@)([^/:]+)(?::[0-9]+(?=[/]))?[/:](.+?)(?:[.]git)?[/]?$/.exec(at);
    return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** Of these repositories the one at this address, however the address is spelled. */
export const repoAt = <Repo extends { readonly url: string | null }>(repos: readonly Repo[], url: string): Repo | null => {
    const key = repositoryKey(url);
    return key === null ? null : (repos.find((r) => r.url !== null && repositoryKey(r.url) === key) ?? null);
};
