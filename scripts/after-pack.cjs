// electron-builder `afterPack` hook — the terminal engine's packaging check, from fancy-term-host.
//
// `fancy-term-host/docs/packaging.md`: every terminal is one fancy-pty helper, a program that has to be on disk for the
// platform and arch this build is for, and executable. The package ships the check (and Linux's executable bit) as a hook,
// so Genie does not reimplement it and inherits every correction Fancy makes to it.
//
// CommonJS because electron-builder loads hooks with `require`.
//
// It never throws on its own; it returns a result, and `ok` — "the terminal should now work" —
// is the signal, NOT the action string: no helper for this target, or no fancy-pty under the packed
// app at all, is `ok: false` (almost always a wrong `asarUnpack` glob). `!ok` is turned into a hard
// failure here, because an installer that silently cannot open a terminal is the exact kind of
// green build this project exists to stop.

const { fancyTermAfterPack } = require('@particle-academy/fancy-term-host/electron');

module.exports = async function afterPack(context) {
    const result = await fancyTermAfterPack(context);
    console.log(`[fancy-term-host] ${result.platform}: ${result.action}${result.detail ? ` — ${result.detail}` : ''}`);
    if (!result.ok) {
        throw new Error(`the terminal engine is not packed (${result.action}): ${result.detail ?? 'no detail'}`);
    }
    if (context.electronPlatformName === 'win32' && context.packager.platformSpecificBuildOptions.signExecutable !== false) {
        require('./retain-signed-uninstaller.cjs')(context);
    }
};
