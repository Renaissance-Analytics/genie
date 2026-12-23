/** The third-party notices of what is really in a package (Tynn #1202). NOT BUILT YET: the tests come first. */
export const THIRD_PARTY_FILE = 'THIRD-PARTY-NOTICES';
export const APP_NOTICES = 'build/third-party/THIRD-PARTY-NOTICES';
export const LAUNCHER_NOTICES = 'build/third-party/launcher/THIRD-PARTY-NOTICES';
export const BROWSER_NOTICES = '';
export const packageOf = () => null;
export const bundled = () => ({ packages: [], helpers: [], unknown: [] });
export const recordBundle = () => ({ name: 'genie-third-party' });
export const satisfied = () => false;
export const kindsIn = () => [];
export const npmParts = () => [];
export const crateParts = () => [];
export const problemsOf = () => [];
export const noticesText = () => '';
export const unlisted = () => [];
export const writeAppNotices = () => [];
export const writeLauncherNotices = () => [];
