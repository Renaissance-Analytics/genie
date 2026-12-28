import { offeredVersions, readsVersions, type FeedLang, type FeedMachine } from '../src/core/language-releases.js';
import { LanguageReleaseFeed } from '../src/main/language-release-feed.js';

/** Which versions of a language its vendor offers this machine now (Tynn #984), put in use as Genie's host does; the newest first. */
export async function liveVersions(lang: FeedLang): Promise<readonly string[]> {
    const machine: FeedMachine = { platform: process.platform as FeedMachine['platform'], arch: process.arch === 'arm64' ? 'arm64' : 'x64' };
    if (!readsVersions(lang, machine)) return [];
    const feed = new LanguageReleaseFeed({ ...machine, now: Date.now, fetch: (_lang, url) => fetch(url), log: (line) => { console.log(line); } });
    await feed.read([lang]);
    const versions = offeredVersions(lang).map((o) => o.version);
    if (versions.length === 0) throw new Error(`no version of ${lang} could be read`);
    return versions;
}
