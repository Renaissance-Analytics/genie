import { offerLine, setLanguageList, type FeedLang, type LanguageOffer } from '../../src/core/language-releases.js';

/**
 * A LIST OF EACH LANGUAGE'S VERSIONS, as if its vendor had just been read (Tynn #984): importing this puts them in use, for tests of
 * what happens to a version once it is offered. Which versions these are means nothing.
 */
const list = <T extends { readonly version: string }>(lang: FeedLang, offers: readonly T[], extra: (o: T) => Partial<LanguageOffer> = () => ({})): readonly T[] => {
    setLanguageList(lang, { at: Date.UTC(2026, 9, 25), offers: offers.map((o) => ({ version: o.version, line: offerLine(lang, o.version), ...extra(o) })) });
    return offers;
};

export const NODE_LTS_DEFAULT = '24.22.1';
export const NODE_RECIPES = list('node', [{ version: NODE_LTS_DEFAULT }]);
export const GO_RECIPES = list('go', [{ version: '1.27.3' }, { version: '1.26.10' }]);
export const PYTHON_RECIPES = list('python', [{ version: '3.15.1', release: 1165 }, { version: '3.14.9', release: 1166 }, { version: '3.13.17', release: 1167 }], (o) => ({ release: o.release }));
export const RUBY_RECIPES = list('ruby', [{ version: '4.0.9' }, { version: '3.4.12' }, { version: '3.3.13' }], () => ({ pkg: 1 }));
export const DOTNET_RECIPES = list('dotnet', [{ version: '10.0.402', channel: '10.0' }, { version: '9.0.319', channel: '9.0' }, { version: '8.0.426', channel: '8.0' }]);
export const RUST_RECIPES = list('rust', [{ version: '1.99.1' }, { version: '1.98.1' }]);
export const JAVA_RECIPES = [
    { line: 25, releases: { win32: 'jdk-25.0.4.1+1', linux: 'jdk-25.0.5+8' } },
    { line: 21, releases: { win32: 'jdk-21.0.12.1+1', linux: 'jdk-21.0.13+9' } },
    { line: 17, releases: { win32: 'jdk-17.0.20.1+1', linux: 'jdk-17.0.21+9' } },
] as const;
export const javaRelease = (recipe: (typeof JAVA_RECIPES)[number], os: 'win32' | 'linux'): string => recipe.releases[os];
/** Adoptium's newest is not the same on each OS: the list this test's machine would have. */
export const useJavaList = (os: 'win32' | 'linux'): void => { setLanguageList('java', null); list('java', JAVA_RECIPES.map((r) => ({ version: javaRelease(r, os).replace(/^jdk-/, '') }))); };
useJavaList('win32');
