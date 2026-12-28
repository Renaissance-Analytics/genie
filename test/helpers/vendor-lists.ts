import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** The vendors' own answers, as they gave them on 2026-12-28 (test/fixtures/vendor-lists), under the addresses Genie asks. */
const file = (name: string): string => readFileSync(resolve('test/fixtures/vendor-lists', name), 'utf8');

export const VENDOR_LISTS: Readonly<Record<string, string>> = {
    'https://nodejs.org/dist/index.json': file('node-index.json'),
    'https://raw.githubusercontent.com/nodejs/Release/main/schedule.json': file('node-schedule.json'),
    'https://www.python.org/api/v2/downloads/release/?version=3&is_published=true&pre_release=false': file('python-releases.json'),
    'https://peps.python.org/api/release-cycle.json': file('python-cycle.json'),
    'https://www.python.org/ftp/python/index-windows.json': file('python-windows.json'),
    'https://go.dev/dl/?mode=json': file('go.json'),
    'https://cache.ruby-lang.org/pub/ruby/index.txt': file('ruby-index.txt'),
    'https://raw.githubusercontent.com/ruby/www.ruby-lang.org/master/_data/branches.yml': file('ruby-branches.yml'),
    'https://rubyinstaller.org/downloads/': file('rubyinstaller.html'),
    'https://api.adoptium.net/v3/info/available_releases': file('java-lines.json'),
    ...Object.fromEntries(([['25', 'linux'], ['21', 'linux'], ['17', 'linux'], ['25', 'windows']] as const).map(([line, os]) => [
        `https://api.adoptium.net/v3/assets/latest/${line}/hotspot?architecture=x64&image_type=jdk&os=${os}&vendor=eclipse`, file(`java-${line}-${os}-x64.json`)])),
    'https://builds.dotnet.microsoft.com/dotnet/release-metadata/releases-index.json': file('dotnet-index.json'),
    'https://static.rust-lang.org/dist/channel-rust-stable.toml': file('rust-stable.toml'),
};

/** A web that has those lists and nothing else. `with`: other answers under some addresses, `null` for one that does not answer. */
export function vendorWeb(changed: Readonly<Record<string, string | null>> = {}) {
    const asked: string[] = [];
    const answers = new Map<string, string | null>([...Object.entries(VENDOR_LISTS), ...Object.entries(changed)]);
    return {
        asked,
        set: (url: string, body: string | null): void => { answers.set(url, body); },
        offline: (): void => { for (const url of answers.keys()) answers.set(url, null); },
        download: async (url: string): Promise<Response> => {
            asked.push(url);
            const body = answers.get(url);
            if (body === null) throw new Error('getaddrinfo ENOTFOUND');
            return body === undefined ? new Response('', { status: 404 }) : new Response(body);
        },
    };
}
