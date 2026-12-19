import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * THE BRIDGE RELEASE (Tynn #1058 L9; the envelope's .ai/plans/genie-2-host-split-2026-10-31.md, "the migration"). Every
 * installed single-app Genie reads latest.yml / latest-linux.yml through electron-updater, so the bridge is published that
 * way: a `v*` release, its one draft, the same asset names. What it carries is no longer the single app: the launcher and the
 * packages of an approved track round (`tracks-v<build>`, L8), whose manifests were signed in the protected job.
 * docs/releases/v<version>.bridge names that round's build.
 *
 * Since Tynn #1132 the round BUILDS its bridge, in the same run, when its commit names it (one approval for both):
 *
 *   tracks-guard    package.json's version, its .bridge naming this build, all four tracks in the round, the notes; the draft
 *   tracks-release  (Windows, the one protected job) the bridge installer built from the packages and launcher it just
 *                   signed (--signed), every signature verified, the updater files checked, its tag made, uploaded
 *   bridge-linux    (no environment) the round's Linux artifact and the signatures tracks-release made, the AppImage built
 *                   from them (scripts/build-track-packages.mjs bridge), its feed naming the round's host; uploaded
 *
 * The single app is not built again by either job.
 */
const raw = () => readFileSync('.github/workflows/release.yml', 'utf8').replace(/\r\n/g, '\n');
const code = (text = raw()) => text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
function job(id: string, text = code()): string {
    const start = text.indexOf(`\n  ${id}:\n`);
    expect(start, `job ${id}`).toBeGreaterThan(-1);
    const rest = text.slice(start + 1);
    const next = rest.slice(1).search(/\n  [a-z][a-z0-9_-]*:\n/);
    return next === -1 ? rest : rest.slice(0, next + 1);
}
const TRACKS = /for track in client browser host launcher; do/;

describe('the bridge release (Tynn #1058 L9, #1132): the round builds its bridge from the packages it signed', () => {
    it('tracks-guard reads the bridge the round carries: package.json\'s version, whose .bridge names this build', () => {
        const guard = job('tracks-guard');
        expect(guard).toMatch(/named="\$\(tr -d '[^']*' < "docs\/releases\/v\$ver\.bridge"\)"/);
        expect(guard).toMatch(/if \[ "\$named" = "\$build" \]/);
        expect(guard).toMatch(TRACKS);
        expect(guard).toMatch(/::error::[^\n]*carries every track/);
        expect(guard).toMatch(/bridge=\$bridge" >> "\$GITHUB_OUTPUT"/);
        expect(guard).toMatch(/outputs:[\s\S]*\n\s*bridge: \$\{\{ steps\.bridge\.outputs\.bridge \}\}/);
    });

    it('bridge-linux builds the AppImage from the round\'s own Linux artifact and signatures, and uploads it with its feed', () => {
        const linux = job('bridge-linux');
        expect(linux).toMatch(/name: tracks-linux\n\s+path: bridge-packages/);
        expect(linux).toMatch(/name: bridge-signatures\n\s+path: bridge-packages/);
        expect(linux).toMatch(/tar --zstd -xf "bridge-packages\/launcher-\$build-linux-x64\.tar\.zst" -C bridge-launcher genie/);
        expect(linux).toMatch(/tar --zstd -xf "bridge-packages\/host-\$build-linux-x64\.tar\.zst" -C bridge-host app\/dist\/main\/host\.js/);
        expect(linux).toMatch(/node scripts\/build-track-packages\.mjs bridge --version "\$bridge" --launcher bridge-launcher\/genie --from bridge-packages --host-script bridge-host\/app\/dist\/main\/host\.js\n/);
        expect(linux).toMatch(/gh release upload "v\$bridge" --repo "\$GITHUB_REPOSITORY" "release\/tracks\/bridge\/Genie-\$bridge\.AppImage" release\/tracks\/bridge\/latest-linux\.yml --clobber/);
        expect(linux).toMatch(/bridge: \$\{\{ needs\.tracks-guard\.outputs\.bridge \}\}/);
        expect(linux).not.toMatch(/gh release download/);
    });

    it('tracks-release builds the bridge installer from the launcher and packages it signed, signs and verifies it, then uploads', () => {
        const windows = job('tracks-release');
        expect(windows).toMatch(/Expand-Archive "packages\/launcher-\$\{\{ needs\.tracks-guard\.outputs\.build \}\}-win32-x64\.zip" bridge-launcher/);
        expect(windows).toMatch(/Expand-Archive "packages\/host-\$\{\{ needs\.tracks-guard\.outputs\.build \}\}-win32-x64\.zip" bridge-host/);
        expect(windows).toMatch(/node scripts\/build-track-packages\.mjs bridge --version "\$bridge" --launcher bridge-launcher\/Genie\.exe --from packages --host-script bridge-host\/app\/dist\/main\/host\.js --signed/);
        // The installer and the launcher it carries, each Renaissance Analytics' and valid, before anything is uploaded.
        expect(windows).toMatch(/Genie-\*-setup\.exe[\s\S]*bridge-launcher\/Genie\.exe[\s\S]*Get-AuthenticodeSignature \$f\.FullName/);
        expect(windows).toMatch(/Status -ne 'Valid'[\s\S]*Renaissance Analytics/);
        expect(windows).toMatch(/node scripts\/verify-windows-update\.cjs release\/tracks\/bridge release\/signature-evidence\/beta59-release-assets\.json/);
        expect(windows).toMatch(/"release\/tracks\/bridge\/Genie-\$bridge-setup\.exe" "release\/tracks\/bridge\/Genie-\$bridge-setup\.exe\.blockmap" release\/tracks\/bridge\/latest\.yml --clobber/);
        // The order: built, signatures verified, updater files checked, then uploaded.
        const at = (re: RegExp) => windows.search(re);
        expect(at(/build-track-packages\.mjs bridge/)).toBeLessThan(at(/Get-AuthenticodeSignature/));
        expect(at(/Get-AuthenticodeSignature/)).toBeLessThan(at(/verify-windows-update\.cjs/));
        expect(at(/verify-windows-update\.cjs/)).toBeLessThan(at(/gh release upload "v\$bridge"/));
    });

    it('the single app is not built again, and the Linux bridge job never sees the manifest signing key', () => {
        for (const id of ['bridge-linux', 'tracks-release']) expect(job(id)).not.toMatch(/npx electron-builder --publish never/);
        expect(job('bridge-linux')).not.toMatch(/GENIE_MANIFEST_SIGNING_KEY/);
        expect(job('bridge-verify')).not.toMatch(/GENIE_MANIFEST_SIGNING_KEY/);
    });
});
