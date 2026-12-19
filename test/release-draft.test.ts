import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expectedReleaseAssets, expectedTrackAssets, RELEASE_PLATFORMS, releaseDraftProblems, releaseProblems, trackDraftProblems, type ReleaseView } from '../src/core/release-check.js';

/**
 * NO RELEASE IS PUBLIC WITHOUT ITS NOTES (the owner, 2026-10-22, on beta.38's update window saying "No release notes were
 * published for this update": "why the fuck was beta 38 published with no release notes and how was this able to get past
 * our CI?").
 *
 * Measured: each platform job ran `electron-builder --publish always` straight into a PUBLIC prerelease, and the notes
 * job ran after both. beta.38 was public with an empty body for ~7 minutes (ubuntu 02:17:46Z → notes 02:24:21Z) and an
 * updater that looked in that window kept the empty answer. beta.35 and beta.37: the Windows job failed, `notes` was
 * skipped, and both stayed public with empty bodies and Linux-only assets.
 *
 * The flow now: `guard` creates ONE draft (prerelease flag by the tag, notes from docs/releases/<tag>.md); every platform
 * job uploads into that draft (electron-publish returns an existing draft for the tag whatever the publish type, and
 * `EP_DRAFT` makes any release it would CREATE a draft); `verify`, after every platform succeeded, re-writes the notes
 * and checks notes + assets + flags. Nothing un-drafts: publishing is the owner's own step after his approval.
 */
const raw = () => readFileSync('.github/workflows/release.yml', 'utf8').replace(/\r\n/g, '\n');
/** The workflow without its full-line comments: what RUNS (the comments may name the owner's publish command). */
const code = (text = raw()) => text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
/** One job's text, from `  <id>:` to the next job at the same indent. */
function job(id: string, text = code()): string {
    const start = text.indexOf(`\n  ${id}:\n`);
    expect(start, `job ${id}`).toBeGreaterThan(-1);
    const rest = text.slice(start + 1);
    const next = rest.slice(1).search(/\n  [a-z][a-z0-9_-]*:\n/);
    return next === -1 ? rest : rest.slice(0, next + 1);
}
const builder = () => readFileSync('electron-builder.yml', 'utf8').replace(/\r\n/g, '\n');

// Since Tynn #1132 the bridge's draft (the `v*` release every installed single-app Genie reads) is made by the round that
// carries it, in tracks-guard, beside the tracks' drafts; no `v*` tag run builds anything any more
// (test/release-one-approval-1132.test.ts). The rules below are the same rules, held where they now live.
describe('the release workflow publishes a DRAFT first', () => {
    it('tracks-guard creates the bridge\'s one draft — prerelease by its version, notes from its file — with contents: write', () => {
        const guard = job('tracks-guard');
        expect(guard).toMatch(/contents:\s*write/);
        expect(guard).toContain('case "$bridge" in *-*) prerelease=--prerelease ;; *) prerelease= ;; esac');
        expect(guard).toMatch(/gh release create "v\$bridge"[^\n]*--draft/);
        expect(guard).toMatch(/gh release create "v\$bridge"[^\n]*--target "\$GITHUB_SHA"/);
        expect(guard).toMatch(/gh release create "v\$bridge"[^\n]*\$prerelease/);
        expect(guard).toMatch(/gh release create "v\$bridge"[^\n]*--notes-file "docs\/releases\/v\$bridge\.md"/);
    });

    it('tracks-guard reuses a bridge draft that exists and REFUSES one that is already public', () => {
        const guard = job('tracks-guard');
        // A second `gh release create --draft` would make a SECOND draft for the same tag (drafts do not collide).
        expect(guard).toMatch(/gh release view "v\$ver"[^\n]*--json isDraft/);
        expect(guard).toMatch(/gh release view "v\$bridge"[^\n]*--json isDraft/);
        expect(guard).toMatch(/::error::v\$ver already has a release and it is already public/);
    });

    it('the Linux bridge job uploads with EP_DRAFT — electron-publish\'s highest-precedence switch — and nothing turns it off', () => {
        const linux = job('bridge-linux');
        expect(linux).toMatch(/EP_DRAFT:\s*'true'/);
        // Built with publish 'never', its feed told which host it carries, then uploaded with gh into the round's draft,
        // refused when that release is not a draft.
        expect(linux).toMatch(/build-track-packages\.mjs bridge/);
        expect(linux).toMatch(/--json isDraft[\s\S]*::error::Linux upload requires an existing draft release[\s\S]*gh release upload/);
        // EP_PRE_RELEASE would be read AFTER EP_DRAFT, but no step may set it, nor pick a public type on the command line.
        expect(code()).not.toMatch(/EP_PRE_?RELEASE/);
        expect(code()).not.toMatch(/--config\.publish\.releaseType=(?!draft\b)/);
    });

    it('electron-builder.yml itself defaults to a draft — a publish from anywhere else is not public either', () => {
        expect(builder()).toMatch(/^\s*releaseType:\s*draft\s*$/m);
        expect(builder()).not.toMatch(/^\s*releaseType:\s*(prerelease|release)\s*$/m);
    });

    it('NOTHING in the workflow un-drafts — that is the owner\'s step, and the comment names the command', () => {
        expect(code()).not.toMatch(/--draft[= ]false/);
        expect(code()).not.toMatch(/draft["']?\s*:\s*false/);
        expect(code()).not.toMatch(/gh release edit[^\n]*--draft(?!=true)/);
        // POSITIVE CONTROL: the patterns do see an un-draft — the documented command is in the COMMENTS.
        // (`-R`, not `--repo`: test/release-workflow.test.ts refuses `--repo Renaissance-Analytics/` anywhere in the file.)
        expect(raw()).toMatch(/gh release edit <tag> -R Renaissance-Analytics\/genie --draft=false/);
        expect(raw()).toMatch(/--draft=false/);
    });

    it('bridge-verify runs only after BOTH halves of the bridge succeeded — no always(), no continue-on-error', () => {
        const verify = job('bridge-verify');
        expect(verify).not.toMatch(/^\s*if:/m);
        expect(code()).not.toMatch(/continue-on-error/);
        expect(code()).not.toMatch(/always\(\)/);
        // Both halves are dependencies; only the Windows half, in the one protected job, has the signing identity.
        expect(verify).toMatch(/needs:\s*\[tracks-guard, tracks-release, bridge-linux\]/);
        const linux = job('bridge-linux');
        expect(linux).toContain('ubuntu-latest');
        expect(linux).not.toContain('windows-latest');
        const windows = job('tracks-release');
        expect(windows).toContain('windows-latest');
        expect(windows).toMatch(/gh release upload "v\$bridge"/);
    });

    it('bridge-verify writes the notes from the file, then checks notes + assets + flags with the release-check script', () => {
        const verify = job('bridge-verify');
        expect(verify).toMatch(/contents:\s*write/);
        expect(verify).toMatch(/gh release edit "v\$bridge" --repo "\$\{\{ github\.repository \}\}" --notes-file "docs\/releases\/v\$bridge\.md"/);
        expect(verify).toMatch(/gh release view "v\$bridge" --repo "\$\{\{ github\.repository \}\}" --json tagName,isDraft,isPrerelease,body,assets > release\.json/);
        expect(verify).toMatch(/scripts\/verify-release-draft\.ts "v\$bridge" release\.json/);
        expect(verify).toMatch(/bridge: \$\{\{ needs\.tracks-guard\.outputs\.bridge \}\}/);
        // The edit comes BEFORE the read it is checked by.
        expect(verify.indexOf('--notes-file')).toBeLessThan(verify.indexOf('verify-release-draft.ts'));
    });

    it('closing shipped issues waits for the owner\'s publish: release-published.yml, not the draft run', () => {
        expect(code()).not.toMatch(/close-shipped/);
        const pub = readFileSync('.github/workflows/release-published.yml', 'utf8').replace(/\r\n/g, '\n');
        expect(pub).toMatch(/^on:\n\s+release:\n\s+types:\s*\[\s*published\s*\]/m);
        expect(code(pub)).toMatch(/scripts\/close-shipped\.ts "\$\{\{ github\.event\.release\.tag_name \}\}"/);
        expect(pub).toMatch(/issues:\s*write/);
    });
});

describe('releaseDraftProblems — what verify refuses', () => {
    const v = '2.0.0-beta.39';
    const notes = `# Genie ${v}\n\n## What's new\n\n- something\n`;
    const good = (over: Partial<ReleaseView> = {}): ReleaseView => ({
        tagName: `v${v}`,
        isDraft: true,
        isPrerelease: true,
        body: notes,
        assets: expectedReleaseAssets(v).map((name) => ({ name })),
        ...over,
    });

    it('names the five assets the updaters read', () => {
        expect(expectedReleaseAssets(v)).toEqual([
            `Genie-${v}-setup.exe`,
            `Genie-${v}-setup.exe.blockmap`,
            'latest.yml',
            `Genie-${v}.AppImage`,
            'latest-linux.yml',
        ]);
    });

    it('a complete draft passes (POSITIVE CONTROL for every refusal below)', () => {
        expect(releaseDraftProblems(good(), `v${v}`)).toEqual([]);
    });

    it('refuses an empty or whitespace body, and a body without "## What\'s new"', () => {
        expect(releaseDraftProblems(good({ body: '' }), `v${v}`)).toEqual([expect.stringMatching(/notes are empty/)]);
        expect(releaseDraftProblems(good({ body: '  \n' }), `v${v}`)).toEqual([expect.stringMatching(/notes are empty/)]);
        expect(releaseDraftProblems(good({ body: null }), `v${v}`)).toEqual([expect.stringMatching(/notes are empty/)]);
        expect(releaseDraftProblems(good({ body: '# notes\n\nsome text' }), `v${v}`)).toEqual([expect.stringMatching(/What's new/)]);
    });

    it('names every missing asset — the beta.35/37 shape (Linux only) fails with the three Windows files', () => {
        const linuxOnly = good({ assets: [{ name: `Genie-${v}.AppImage` }, { name: 'latest-linux.yml' }] });
        const problems = releaseDraftProblems(linuxOnly, `v${v}`);
        expect(problems).toHaveLength(3);
        for (const f of [`Genie-${v}-setup.exe`, `Genie-${v}-setup.exe.blockmap`, 'latest.yml']) {
            expect(problems.some((p) => p.includes(f))).toBe(true);
        }
    });

    it('refuses a release that is already public — verify never publishes, and finding one public is the incident', () => {
        expect(releaseDraftProblems(good({ isDraft: false }), `v${v}`)).toEqual([expect.stringMatching(/not a draft/)]);
    });

    it('the prerelease flag follows the tag: a suffixed tag is a prerelease, a plain one is not', () => {
        expect(releaseDraftProblems(good({ isPrerelease: false }), `v${v}`)).toEqual([expect.stringMatching(/prerelease/)]);
        const stable = '2.0.0';
        const plain: ReleaseView = { tagName: `v${stable}`, isDraft: true, isPrerelease: false, body: notes, assets: expectedReleaseAssets(stable).map((name) => ({ name })) };
        expect(releaseDraftProblems(plain, `v${stable}`)).toEqual([]);
        expect(releaseDraftProblems({ ...plain, isPrerelease: true }, `v${stable}`)).toEqual([expect.stringMatching(/prerelease/)]);
    });

    it('refuses a release for a different tag', () => {
        expect(releaseDraftProblems(good({ tagName: 'v2.0.0-beta.38' }), `v${v}`)).toEqual([expect.stringMatching(/tag/)]);
    });
});

/**
 * EACH TRACK IS ITS OWN DRAFT (Tynn #1058 L8). A round tag (`tracks-v<build>`, `tracks-dev-v<build>`) builds every track;
 * the tracks that changed (src/core/track-release-plan.ts) each get a DRAFT named by its own tag (`client-v<build>`, ...),
 * made at the round's commit, which the launcher's feed cannot see until the owner publishes it. The Windows programs are
 * Authenticode-signed first and the packages packed from those signed bytes; then, in the SAME protected job (Tynn #1132:
 * the only job in the release environment, so the round asks for one approval), the manifests are signed with the release
 * environment's key and uploaded. Nothing un-drafts, a track's draft never gets another track's files, and with no key the
 * run stops before anything is signed or uploaded, saying so.
 */
describe('the release workflow publishes each TRACK as its own draft', () => {
    const lines = (j: string) => j.split('\n');
    const at = (j: string, re: RegExp) => lines(j).findIndex((l) => re.test(l));

    it('a v* tag runs only its refusal, the track jobs for a round tag only', () => {
        expect(job('v-tag')).toMatch(/^\s*if:\s*startsWith\(github\.ref_name, 'v'\)\s*$/m);
        expect(job('tracks-guard')).toMatch(/^\s*if:\s*startsWith\(github\.ref_name, 'tracks-'\)\s*$/m);
        // Every other job hangs off the round's guard, so a v* tag never builds, signs or uploads anything.
        for (const id of ['tracks-linux', 'tracks-release', 'tracks-verify', 'bridge-linux', 'bridge-verify']) {
            expect(job(id), id).toMatch(/needs:\s*\[?[^\n]*tracks-guard/);
            expect(job(id), id).not.toMatch(/^\s*if:[^\n]*always/m);
        }
    });

    it('tracks-guard plans the round: only the changed tracks, each needing its own notes, refusing a public release', () => {
        const g = job('tracks-guard');
        expect(g).toMatch(/contents:\s*write/);
        expect(g).not.toMatch(/environment:/);
        expect(g).toMatch(/scripts\/track-release-plan\.ts plan/);
        // The notes per track: docs/releases/<track>-v<build>.md, refused by name when missing.
        expect(g).toMatch(/docs\/releases\/\$tag\.md/);
        expect(g).toMatch(/::error::[^\n]*docs\/releases\//);
        expect(g).toMatch(/::error::[^\n]*already public/);
        // Each changed track's draft, at the round's commit; the track's tag itself is made only when the owner publishes.
        expect(g).toMatch(/gh release create "\$tag" --draft --target "\$GITHUB_SHA"[^\n]*--notes-file "docs\/releases\/\$tag\.md"/);
        expect(g).toMatch(/outputs:\s*\n\s+tracks:/);
    });

    it('Authenticode comes first: the launcher and the client are signed and verified BEFORE their packages are packed or their manifests signed', () => {
        const w = job('tracks-release');
        expect(w).toMatch(/environment:\s*release/);
        expect(w).toContain('windows-latest');
        expect(w).toMatch(/azure\/login@v2/);
        const signLauncher = at(w, /scripts\/sign-windows-files\.mjs/);
        const pack = at(w, /scripts\/build-track-packages\.mjs packages[^\n]*--signed/);
        const verify = at(w, /scripts\/verify-track-signatures\.ps1/);
        const signManifests = at(w, /node scripts\/sign-manifest\.mjs/);
        expect(signLauncher).toBeGreaterThan(-1);
        expect(pack).toBeGreaterThan(signLauncher);
        expect(verify).toBeGreaterThan(pack);
        expect(signManifests).toBeGreaterThan(verify);
        // The Linux half arrives as the no-environment job's artifact; nothing is downloaded from a release.
        expect(w).toMatch(/needs:\s*\[tracks-guard, tracks-linux\]/);
        expect(w).not.toMatch(/gh release download/);
    });

    it('the Linux packages are built with no secret and no environment, and upload nothing to a release', () => {
        const l = job('tracks-linux');
        expect(l).toContain('ubuntu-latest');
        expect(l).not.toMatch(/secrets\./);
        expect(l).not.toMatch(/environment:/);
        expect(l).toMatch(/scripts\/build-track-packages\.mjs packages/);
        expect(l).toMatch(/actions\/upload-artifact@v4/);
        expect(l).not.toMatch(/gh release (upload|create|edit)/);
    });

    it('every launcher is built trusting the public key (the repository\'s on Linux, the environment\'s on Windows), and refuses to build with none', () => {
        for (const id of ['tracks-linux', 'tracks-release']) {
            const j = job(id);
            expect(j, id).toMatch(/GENIE_MANIFEST_PUBLIC_KEYS:\s*\$\{\{\s*vars\.GENIE_MANIFEST_PUBLIC_KEY\s*\}\}/);
            expect(j, id).toMatch(/::error::[^\n]*GENIE_MANIFEST_PUBLIC_KEY[^\n]*nothing was built/);
            expect(j, id).toMatch(/GENIE_TRACK_BUILD:/);
        }
        expect(job('tracks-linux')).not.toMatch(/environment:/);
        expect(job('tracks-release')).toMatch(/environment:\s*release/);
    });

    it('the manifest is signed ONLY in the protected job: one job names the key, and it is tracks-release', () => {
        const jobs = [...code().slice(code().indexOf('\njobs:\n')).matchAll(/\n {2}([a-z][a-z0-9_-]*):\n/g)].map((m) => m[1]!);
        expect(jobs).toEqual(['v-tag', 'tracks-guard', 'tracks-linux', 'tracks-release', 'tracks-verify', 'bridge-linux', 'bridge-verify']);
        const naming = jobs.filter((id) => /GENIE_MANIFEST_SIGNING_KEY/.test(job(id)));
        expect(naming).toEqual(['tracks-release']);
        const signers = jobs.filter((id) => /sign-manifest\.mjs/.test(job(id)));
        expect(signers).toEqual(['tracks-release']);
        const s = job('tracks-release');
        expect(s).toMatch(/environment:\s*release/);
        expect(s).toMatch(/GENIE_MANIFEST_SIGNING_KEY:\s*\$\{\{\s*secrets\.GENIE_MANIFEST_SIGNING_KEY\s*\}\}/);
        expect(s).toMatch(/GENIE_MANIFEST_PUBLIC_KEY:\s*\$\{\{\s*vars\.GENIE_MANIFEST_PUBLIC_KEY\s*\}\}/);
        // The key reaches ONE step: the one that signs.
        expect(s.match(/secrets\.GENIE_MANIFEST_SIGNING_KEY/g)).toHaveLength(1);
        // The key's VALUE is never echoed and never written to a file (the refusals name the secret, never print it).
        expect(s).not.toMatch(/(echo|printf|cat)[^\n]*\$\{?GENIE_MANIFEST_SIGNING_KEY/);
        expect(s).not.toMatch(/\$\{?GENIE_MANIFEST_SIGNING_KEY\}?"?\s*>/);
    });

    it('with no key or no public key, tracks-release stops before it signs or uploads anything, and says so plainly', () => {
        const s = job('tracks-release');
        const refuse = at(s, /::error::[^\n]*GENIE_MANIFEST_SIGNING_KEY[^\n]*nothing was signed or uploaded/);
        const refusePub = at(s, /::error::[^\n]*GENIE_MANIFEST_PUBLIC_KEY[^\n]*nothing was signed or uploaded/);
        const sign = at(s, /node scripts\/sign-manifest\.mjs/);
        const upload = at(s, /gh release upload/);
        expect(refuse).toBeGreaterThan(-1);
        expect(refusePub).toBeGreaterThan(-1);
        expect(sign).toBeGreaterThan(Math.max(refuse, refusePub));
        expect(upload).toBeGreaterThan(sign);
        // Every manifest it signed has its signature before anything is uploaded (a signer that did nothing is caught).
        const sigCheck = at(s, /::error::[^\n]*has no signature[^\n]*nothing was uploaded/);
        expect(sigCheck).toBeGreaterThan(sign);
        expect(upload).toBeGreaterThan(sigCheck);
    });

    it('the built-in key is read with Windows line endings taken off (the Windows checkout is CRLF)', () => {
        const s = job('tracks-release');
        expect(s).toContain(String.raw`built_in="$(tr -d '\r' < native/launcher/src/keys.rs | sed -n 's/^pub const RELEASE_PUBLIC_KEY: &str = "\(.*\)";$/\1/p')"`);
    });

    it('tracks-release uploads each planned track into ITS draft only, after checking it is still a draft', () => {
        const s = job('tracks-release');
        expect(s).toMatch(/needs\.tracks-guard\.outputs\.tracks/);
        expect(s).toMatch(/--json isDraft[\s\S]*::error::[^\n]*not a draft[\s\S]*gh release upload "\$tag"/);
        // Its own track's files, by the stem <track>-<build>-: never a glob over every package.
        const upload = /gh release upload "\$tag"[^\n]*/.exec(s)?.[0] ?? '';
        expect(upload).toMatch(/ "packages\/\$\{track\}-\$\{build\}-"\* /);
        expect(upload).toContain('"packages/${track}-${build}.fingerprint.json"');
        // What is signed is that track's per-platform stem, the same one the check before it looks for.
        expect(s).toMatch(/stem="packages\/\$\{track\}-\$\{build\}-\$\{pa%%:\*\}"/);
        expect(s).not.toMatch(/gh release upload[^\n]*packages\/\*/);
    });

    /**
     * Round tracks-v2026.11.28-1 (run 46193911029): tracks-windows uploaded its packages together with
     * release/signature-evidence/track-signatures.json in ONE artifact. upload-artifact roots a multi-path artifact at the
     * paths' least common ancestor, so the Windows files landed in tracks-sign at packages/tracks/packages/*, where
     * `packages/<track>-<build>-*` never looks. The Linux artifact the signing job reads is rooted at release/tracks/packages,
     * and the signing job refuses before it signs when any planned platform is not where it looks.
     */
    it('the Linux package artifact is rooted at release/tracks/packages, so its files land flat in packages/', () => {
        const j = job('tracks-linux');
        const uploads = [...j.matchAll(/uses: actions\/upload-artifact@v4\n\s+with:\n\s+name: (\S+)\n\s+path: \|\n((?: {12}\S[^\n]*\n)+)/g)];
        const mine = uploads.filter((u) => u[1] === 'tracks-linux');
        expect(mine).toHaveLength(1);
        const paths = mine[0]![2]!.trim().split('\n').map((p) => p.trim());
        expect(paths.length).toBeGreaterThan(0);
        for (const p of paths) expect(p).toMatch(/^release\/tracks\/packages\/[^/]+$/);
    });

    it('the Windows packages join the Linux ones in packages/ by name, flat, before anything is signed', () => {
        const s = job('tracks-release');
        const copy = at(s, /cp release\/tracks\/packages\/\*\.zip release\/tracks\/packages\/\*\.manifest\.json packages\//);
        expect(copy).toBeGreaterThan(-1);
        expect(at(s, /node scripts\/sign-manifest\.mjs/)).toBeGreaterThan(copy);
        // It takes the round's tracks-* artifacts (linux, plan), merged into packages/; the evidence is not one of them.
        expect(s).toMatch(/actions\/download-artifact@v4\n\s+with:\n\s+pattern: tracks-\*\n\s+path: packages\n\s+merge-multiple: true\n/);
        const evidence = s.match(/name: (\S+)\n\s+path: release\/signature-evidence\/track-signatures\.json\n/);
        expect(evidence).not.toBeNull();
        expect(evidence![1]!.startsWith('tracks-')).toBe(false);
    });

    it('tracks-release refuses, before it signs anything, when a planned track is missing any platform\'s package or manifest', () => {
        const s = job('tracks-release');
        // The platforms it checks are exactly the ones tracks-verify will require (release-check's RELEASE_PLATFORMS).
        const want = RELEASE_PLATFORMS.map((p) => `${p.platform}-${p.arch}:${p.archive}`).sort();
        const checked = s.match(/for pa in ([^;\n]+); do/)?.[1]?.trim().split(/\s+/).sort();
        expect(checked).toEqual(want);
        const refuse = at(s, /::error::[^\n]*is missing[^\n]*nothing was signed or uploaded/);
        const sign = at(s, /node scripts\/sign-manifest\.mjs/);
        expect(refuse).toBeGreaterThan(-1);
        expect(sign).toBeGreaterThan(refuse);
        expect(s).not.toMatch(/for m in packages\/[^\n]*\*\.manifest\.json/);
    });

    it('tracks-verify writes each track\'s notes, then checks its draft by release-check, after the upload', () => {
        const v = job('tracks-verify');
        expect(v).toMatch(/needs:\s*\[tracks-guard, tracks-release\]/);
        expect(v).not.toMatch(/^\s*if:/m);
        expect(v).toMatch(/gh release edit "\$tag" --repo "\$\{\{ github\.repository \}\}" --notes-file "docs\/releases\/\$tag\.md"/);
        expect(v).toMatch(/scripts\/verify-release-draft\.ts "\$tag" release\.json --channel "\$channel"/);
        expect(v.indexOf('--notes-file')).toBeLessThan(v.indexOf('verify-release-draft.ts'));
    });
});

describe('trackDraftProblems — what tracks-verify refuses', () => {
    const b = '2026.11.28-1';
    const notes = `# Genie client ${b}\n\n## What's new\n\n- something\n`;
    type T = 'client' | 'browser' | 'host' | 'launcher';
    const good = (track: T = 'client', over: Partial<ReleaseView> = {}): ReleaseView => ({
        tagName: `${track}-v${b}`,
        isDraft: true,
        isPrerelease: false,
        body: notes,
        assets: expectedTrackAssets(track, b).map((name) => ({ name })),
        ...over,
    });

    it('names each platform\'s package, its manifest and its signature, and the fingerprint', () => {
        expect(expectedTrackAssets('host', b)).toEqual([
            `host-${b}-win32-x64.zip`,
            `host-${b}-win32-x64.manifest.json`,
            `host-${b}-win32-x64.manifest.json.sig`,
            `host-${b}-linux-x64.tar.zst`,
            `host-${b}-linux-x64.manifest.json`,
            `host-${b}-linux-x64.manifest.json.sig`,
            `host-${b}.fingerprint.json`,
        ]);
    });

    it('a complete draft of each track passes (POSITIVE CONTROL), stable and dev', () => {
        for (const t of ['client', 'browser', 'host', 'launcher'] as const) {
            expect(trackDraftProblems(good(t), `${t}-v${b}`, 'stable'), t).toEqual([]);
            expect(trackDraftProblems(good(t, { isPrerelease: true }), `${t}-v${b}`, 'dev'), t).toEqual([]);
        }
    });

    it('refuses a public release, empty notes, notes with no "What\'s new", another tag', () => {
        expect(trackDraftProblems(good('client', { isDraft: false }), `client-v${b}`, 'stable')).toEqual([expect.stringMatching(/not a draft/)]);
        expect(trackDraftProblems(good('client', { body: '' }), `client-v${b}`, 'stable')).toEqual([expect.stringMatching(/notes are empty/)]);
        expect(trackDraftProblems(good('client', { body: '# x\n' }), `client-v${b}`, 'stable')).toEqual([expect.stringMatching(/What's new/)]);
        expect(trackDraftProblems(good('client', { tagName: `host-v${b}` }), `client-v${b}`, 'stable')).toEqual([expect.stringMatching(/tag/)]);
    });

    it('names every missing file: an unsigned manifest is a missing signature', () => {
        const unsigned = good('host', { assets: expectedTrackAssets('host', b).filter((n) => !n.endsWith('.sig')).map((name) => ({ name })) });
        const p = trackDraftProblems(unsigned, `host-v${b}`, 'stable');
        expect(p).toHaveLength(2);
        expect(p.every((x) => /missing asset host-\S*\.manifest\.json\.sig/.test(x))).toBe(true);
    });

    it('refuses a file that is not this track\'s: another track\'s package, or a stray build file', () => {
        const extra = good('client', { assets: [...expectedTrackAssets('client', b), `host-${b}-linux-x64.tar.zst`, 'asar-files.json'].map((name) => ({ name })) });
        expect(trackDraftProblems(extra, `client-v${b}`, 'stable')).toEqual([
            expect.stringMatching(/host-\S+ is not this track's/),
            expect.stringMatching(/asar-files\.json is not this track's/),
        ]);
    });

    it('the prerelease flag follows the channel: dev is a prerelease, stable is not', () => {
        expect(trackDraftProblems(good('client', { isPrerelease: true }), `client-v${b}`, 'stable')).toEqual([expect.stringMatching(/prerelease/)]);
        expect(trackDraftProblems(good('client'), `client-v${b}`, 'dev')).toEqual([expect.stringMatching(/prerelease/)]);
    });

    it('releaseProblems reads the tag: a track tag by its track, a v* tag as the app (every kind of draft through one door)', () => {
        expect(releaseProblems(good('launcher'), `launcher-v${b}`, 'stable')).toEqual([]);
        const v = '2.0.0';
        const app: ReleaseView = { tagName: `v${v}`, isDraft: true, isPrerelease: false, body: notes, assets: expectedReleaseAssets(v).map((name) => ({ name })) };
        expect(releaseProblems(app, `v${v}`)).toEqual([]);
        // A track tag with no channel is refused, not guessed; a round tag is no release at all.
        expect(releaseProblems(good('launcher'), `launcher-v${b}`)).toEqual([expect.stringMatching(/channel/)]);
        expect(releaseProblems(good('launcher'), 'tracks-v2026.11.28-1', 'stable')).toEqual([expect.stringMatching(/not a release tag/)]);
    });
});
