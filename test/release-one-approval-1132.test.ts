import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * ONE RELEASE, ONE APPROVAL CLICK (Tynn #1132). GitHub asks the `release` environment's reviewers once per job, when that
 * job becomes ready; jobs that wait at the same moment share one click, and an approval never carries over to a later job
 * of the same run. Until #1132 a Genie release (a track round and its bridge) took THREE clicks: tracks-linux and
 * tracks-windows together, tracks-sign after them, and publish-windows in the separate run the bridge's `v*` tag started.
 *
 * Now exactly one job of the whole workflow is in the `release` environment, `tracks-release`, and the round builds its
 * bridge in the same run when the round's commit names it (docs/releases/v<package.json version>.bridge = this build):
 *
 *   - Windows Authenticode (azure/login over OIDC, whose federated credential is bound to the environment), the manifest
 *     signing key (an environment secret), the bridge installer's `--signed` build, and the bridge's tag: all in that job.
 *   - The Linux packages build with no environment: the launcher's public key is the REPOSITORY variable of the same name.
 *   - The Linux bridge AppImage needs no secret: a no-environment job after the signing job builds it from the round's own
 *     Linux artifact and the signatures that job made.
 *   - The bridge's tag is made by that job with GITHUB_TOKEN, which starts no workflow run. A `v*` tag pushed by hand
 *     starts a run that builds nothing and asks no one: one job with no environment, which refuses and says why.
 *
 * Read from the YAML (js-yaml) and as text: a workflow has no runtime short of GitHub, so its shape is what can be held.
 */
const require = createRequire(import.meta.url);
const raw = () => readFileSync('.github/workflows/release.yml', 'utf8').replace(/\r\n/g, '\n');
type Step = { name?: string; uses?: string; run?: string; if?: string; shell?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { name?: string; if?: string; needs?: string | string[]; environment?: string | { name: string }; permissions?: Record<string, string>; outputs?: Record<string, string>; 'runs-on'?: string; steps?: Step[] };
const wf = () => require('js-yaml').load(raw()) as { on: unknown; jobs: Record<string, Job> };
const jobs = () => wf().jobs;
const ids = () => Object.keys(jobs());
const text = (j: Job) => JSON.stringify(j);
const envOf = (j: Job) => (typeof j.environment === 'object' && j.environment ? j.environment.name : j.environment);
const needsOf = (j: Job) => (j.needs === undefined ? [] : Array.isArray(j.needs) ? j.needs : [j.needs]);
const stepIndex = (j: Job, re: RegExp) => (j.steps ?? []).findIndex((s) => re.test(s.run ?? '') || re.test(s.uses ?? '') || re.test(s.name ?? ''));

describe('one release-environment approval per release (Tynn #1132)', () => {
    it('the workflow parses, and every needs names a job that exists', () => {
        const all = jobs();
        expect(Object.keys(all).length).toBeGreaterThan(4);
        for (const [id, j] of Object.entries(all)) for (const n of needsOf(j)) expect(all[n], `${id} needs ${n}`).toBeDefined();
    });

    it('every needs.<job>.outputs.<name> a job reads is a job it needs, and an output that job declares', () => {
        const all = jobs();
        let seen = 0;
        for (const [id, j] of Object.entries(all)) {
            for (const m of text(j).matchAll(/needs\.([a-z][a-z0-9_-]*)\.outputs\.([a-z_]+)/g)) {
                seen++;
                expect(needsOf(j), `${id} reads ${m[0]}`).toContain(m[1]);
                expect(Object.keys(all[m[1]!]?.outputs ?? {}), `${id} reads ${m[0]}`).toContain(m[2]);
            }
        }
        // POSITIVE CONTROL: the scan does find the reads (the round's build, tracks, channel and bridge).
        expect(seen).toBeGreaterThan(10);
    });

    it('EXACTLY ONE job declares an environment, and it is tracks-release in `release`', () => {
        const withEnv = Object.entries(jobs()).filter(([, j]) => j.environment !== undefined).map(([id]) => id);
        expect(withEnv).toEqual(['tracks-release']);
        expect(envOf(jobs()['tracks-release']!)).toBe('release');
        // POSITIVE CONTROL for the count: the text names the environment exactly once as a job key.
        expect(raw().match(/^\s+environment:/gm)).toHaveLength(1);
    });

    it('everything that needs the environment is in that one job: azure/login, --signed, id-token, the signing key, the signers', () => {
        const needEnv = [/azure\/login@/, /--signed\b/, /id-token/, /secrets\.GENIE_MANIFEST_SIGNING_KEY/, /sign-manifest\.mjs/, /sign-windows-files\.mjs/];
        for (const re of needEnv) {
            const using = Object.entries(jobs()).filter(([, j]) => re.test(text(j))).map(([id]) => id);
            expect(using, String(re)).toEqual(['tracks-release']);
        }
        const r = jobs()['tracks-release']!;
        expect(r['runs-on']).toBe('windows-latest');
        expect(r.permissions).toEqual({ contents: 'write', 'id-token': 'write' });
        // No job reads any other secret than the repository's own token and the manifest key.
        const secrets = new Set([...raw().matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]));
        expect(secrets).toEqual(new Set(['GITHUB_TOKEN', 'GENIE_MANIFEST_SIGNING_KEY']));
    });

    it('the Linux packages build with no environment, trusting the repository variable, and refuse to build without it', () => {
        const l = jobs()['tracks-linux']!;
        expect(l.environment).toBeUndefined();
        expect(l['runs-on']).toBe('ubuntu-latest');
        expect(text(l)).not.toMatch(/secrets\./);
        const launcher = (l.steps ?? []).find((s) => /cargo build/.test(s.run ?? ''))!;
        expect(launcher.env?.GENIE_MANIFEST_PUBLIC_KEYS).toBe('${{ vars.GENIE_MANIFEST_PUBLIC_KEY }}');
        const run = launcher.run!;
        const refuse = run.search(/if \[ -z "\$GENIE_MANIFEST_PUBLIC_KEYS" \]; then\n\s*echo "::error::[^\n]*repository[^\n]*GENIE_MANIFEST_PUBLIC_KEY[^\n]*nothing was built"\n\s*exit 1/);
        expect(refuse).toBeGreaterThan(-1);
        // The repository's value must be the key the launcher builds in, or it would build a launcher nobody signs for.
        expect(run).toMatch(/RELEASE_PUBLIC_KEY[^\n]*native\/launcher\/src\/keys\.rs/);
        expect(run).toMatch(/::error::[^\n]*GENIE_MANIFEST_PUBLIC_KEY is not the key built into the launcher[^\n]*nothing was built/);
        expect(run.indexOf('cargo build')).toBeGreaterThan(refuse);
        expect(run.indexOf('cargo build')).toBeGreaterThan(run.indexOf('is not the key built into the launcher'));
    });

    // `gh api` prints GitHub's error text on stdout, `--jq` or not. `|| true` inside the $( ) kept that text, and a tag that
    // does not exist read as one at another commit: the round 2026.12.23-1 stopped there.
    it('a tag that does not exist reads as none: a failed gh api leaves nothing behind, in both places that look', () => {
        const looks = raw().split('\n').filter((l) => l.includes('at="$(gh api "repos/$GITHUB_REPOSITORY/commits/v$'));
        expect(looks).toHaveLength(2);
        for (const line of looks) expect(line).toMatch(/--jq \.sha 2>\/dev\/null\)" \|\| at=""$/);
        expect(raw()).not.toMatch(/\$\(gh api [^\n]*\|\| true\)/);
    });

    it('the round decides its bridge: package.json\'s version, its .bridge naming THIS build, all four tracks, not public', () => {
        const g = jobs()['tracks-guard']!;
        expect(g.environment).toBeUndefined();
        expect(g.outputs?.bridge).toBe('${{ steps.bridge.outputs.bridge }}');
        const step = (g.steps ?? []).find((s) => (s as { id?: string }).id === 'bridge')!;
        expect(step).toBeDefined();
        const run = step.run!;
        expect(run).toMatch(/ver="\$\(node -p "require\('\.\/package\.json'\)\.version"\)"/);
        expect(run).toMatch(/named="\$\(tr -d '[^']*' < "docs\/releases\/v\$ver\.bridge"\)"/);
        expect(run).toMatch(/if \[ "\$named" = "\$build" \]/);
        expect(run).toMatch(/for track in client browser host launcher; do/);
        expect(run).toMatch(/::error::[^\n]*carries every track/);
        expect(run).toMatch(/\[ ! -s "docs\/releases\/v\$ver\.md" \]/);
        expect(run).toMatch(/grep -q "\^## What's new" "docs\/releases\/v\$ver\.md"/);
        expect(run).toMatch(/::error::[^\n]*already public/);
        // A stable bridge (no suffix) reaches every install: it may carry only a stable round, never a dev one.
        expect(run).toMatch(/"\$channel" = dev/);
        expect(run).toMatch(/::error::[^\n]*dev round/);
        // A v tag that already exists elsewhere is refused before anyone is asked to approve.
        expect(run).toMatch(/gh api "repos\/\$GITHUB_REPOSITORY\/commits\/v\$ver" --jq \.sha/);
        expect(run).toMatch(/bridge=\$bridge" >> "\$GITHUB_OUTPUT"/);
        // Its draft is made here with the tracks', before any build, at the round's commit.
        const draft = (g.steps ?? []).find((s) => /gh release create "v\$bridge"/.test(s.run ?? ''))!;
        expect(draft.if).toBe("steps.bridge.outputs.bridge != ''");
        expect(draft.run).toMatch(/gh release create "v\$bridge" --draft --target "\$GITHUB_SHA" \$prerelease[^\n]*--notes-file "docs\/releases\/v\$bridge\.md"/);
    });

    it('a round with a bridge builds the Windows installer in the SAME job, from the bytes it just signed, then uploads', () => {
        const r = jobs()['tracks-release']!;
        const steps = r.steps ?? [];
        const signManifests = stepIndex(r, /node scripts\/sign-manifest\.mjs/);
        const bridge = stepIndex(r, /build-track-packages\.mjs bridge[^\n]*--signed/);
        const authenticode = stepIndex(r, /Get-AuthenticodeSignature/);
        const updater = stepIndex(r, /verify-windows-update\.cjs/);
        const tracksUpload = stepIndex(r, /gh release upload "\$tag"/);
        const tag = stepIndex(r, /git\/refs/);
        const bridgeUpload = stepIndex(r, /gh release upload "v\$bridge"/);
        for (const [n, i] of Object.entries({ signManifests, bridge, authenticode, updater, tracksUpload, tag, bridgeUpload })) expect(i, n).toBeGreaterThan(-1);
        // Everything is built and verified before anything is uploaded; the tag just before the bridge's own upload.
        expect(bridge).toBeGreaterThan(signManifests);
        expect(authenticode).toBeGreaterThan(bridge);
        expect(updater).toBeGreaterThan(authenticode);
        expect(tracksUpload).toBeGreaterThan(updater);
        expect(tag).toBeGreaterThan(tracksUpload);
        expect(bridgeUpload).toBeGreaterThan(tag);
        // The bridge's steps run only for a round that carries one.
        for (const i of [bridge, authenticode, updater, tag, bridgeUpload]) expect(steps[i]!.if, steps[i]!.name).toBe("needs.tracks-guard.outputs.bridge != ''");
        // The installer carries the round's own packages and signed manifests (packages/), never a download of a release.
        expect(steps[bridge]!.run).toMatch(/--from packages /);
        expect(text(r)).not.toMatch(/gh release download/);
        // Azure is signed in again right before the installer is signed: the first sign-in is an hour of builds old.
        const logins = steps.map((s, i) => (s.uses === 'azure/login@v2' ? i : -1)).filter((i) => i >= 0);
        expect(logins).toHaveLength(2);
        expect(logins[1]).toBeLessThan(bridge);
        expect(logins[1]).toBeGreaterThan(signManifests);
        // And it hands the Linux job the signatures it made, as an artifact rooted at packages/.
        const sigs = steps.find((s) => s.uses === 'actions/upload-artifact@v4' && (s.with as { name?: string })?.name === 'bridge-signatures')!;
        expect(sigs.if).toBe("needs.tracks-guard.outputs.bridge != ''");
        expect(sigs.with?.path).toBe('packages/*-linux-x64.manifest.json.sig');
    });

    it('the bridge\'s tag is made over the API with the repository token (no run starts), at the round\'s commit, never pushed', () => {
        const r = jobs()['tracks-release']!;
        const tag = (r.steps ?? []).find((s) => /git\/refs/.test(s.run ?? ''))!;
        expect(tag.env?.GH_TOKEN).toBe('${{ secrets.GITHUB_TOKEN }}');
        expect(tag.run).toMatch(/gh api "repos\/\$GITHUB_REPOSITORY\/git\/tags"[^\n]*-f object="\$GITHUB_SHA" -f type=commit/);
        expect(tag.run).toMatch(/gh api "repos\/\$GITHUB_REPOSITORY\/git\/refs" -f ref="refs\/tags\/v\$bridge"/);
        // A tag already there is accepted only at this very commit.
        expect(tag.run).toMatch(/if \[ "\$at" = "\$GITHUB_SHA" \]/);
        expect(tag.run).toMatch(/::error::[^\n]*v\$bridge[^\n]*another commit/);
        expect(raw()).not.toMatch(/git push/);
    });

    it('the Linux bridge AppImage is built with no environment, after the signing job, from the round\'s own Linux artifact', () => {
        const b = jobs()['bridge-linux']!;
        expect(b.environment).toBeUndefined();
        expect(b['runs-on']).toBe('ubuntu-latest');
        expect(b.permissions).toEqual({ contents: 'write' });
        expect(needsOf(b)).toEqual(['tracks-guard', 'tracks-release']);
        expect(b.if).toBe("needs.tracks-guard.outputs.bridge != ''");
        const downloads = (b.steps ?? []).filter((s) => s.uses === 'actions/download-artifact@v4').map((s) => s.with);
        expect(downloads).toEqual([{ name: 'tracks-linux', path: 'bridge-packages' }, { name: 'bridge-signatures', path: 'bridge-packages' }]);
        expect(text(b)).not.toMatch(/gh release download/);
        // The launcher it carries is the round's Linux launcher package's own `genie`.
        expect(text(b)).toMatch(/tar --zstd -xf \\"bridge-packages\/launcher-\$build-linux-x64\.tar\.zst\\" -C bridge-launcher genie/);
    });

    it('the bridge\'s draft is verified after both its halves, and the tracks\' after the signing job', () => {
        expect(needsOf(jobs()['bridge-verify']!)).toEqual(['tracks-guard', 'tracks-release', 'bridge-linux']);
        expect(needsOf(jobs()['tracks-verify']!)).toEqual(['tracks-guard', 'tracks-release']);
        for (const id of ['bridge-verify', 'tracks-verify']) {
            expect(jobs()[id]!.environment, id).toBeUndefined();
            expect(jobs()[id]!.if, id).toBeUndefined();
        }
        expect(text(jobs()['bridge-verify']!)).toMatch(/scripts\/verify-release-draft\.ts \\"v\$bridge\\" release\.json/);
    });

    it('a v* tag pushed by hand builds nothing and asks no one: one job, no environment, read-only, refusing with the way', () => {
        const forV = Object.entries(jobs()).filter(([, j]) => /startsWith\(github\.ref_name, 'v'\)/.test(j.if ?? '')).map(([id]) => id);
        expect(forV).toEqual(['v-tag']);
        const v = jobs()['v-tag']!;
        expect(v.environment).toBeUndefined();
        expect(v.permissions).toBeUndefined(); // the workflow's own: contents: read
        expect(wf()).toMatchObject({ permissions: { contents: 'read' } });
        expect(needsOf(v)).toEqual([]);
        expect(v.steps).toHaveLength(1);
        const run = v.steps![0]!.run!;
        expect(run).toMatch(/::error::[^\n]*tracks-v<build>[^\n]*nothing was built/);
        expect(run.trim().endsWith('exit 1')).toBe(true);
        // Every other job hangs off the round's guard: nothing else can run for a v* tag.
        for (const [id, j] of Object.entries(jobs())) {
            if (id === 'v-tag' || id === 'tracks-guard') continue;
            expect(needsOf(j), id).toContain('tracks-guard');
        }
        expect(jobs()['tracks-guard']!.if).toBe("startsWith(github.ref_name, 'tracks-')");
    });

    it('the dev channel still rounds: tracks-dev-v* is a trigger, and the plan reads the channel from the tag', () => {
        expect(raw()).toMatch(/- 'tracks-dev-v\*'/);
        expect(jobs()['tracks-guard']!.outputs?.channel).toBe('${{ steps.plan.outputs.channel }}');
        const run = (jobs()['tracks-guard']!.steps ?? []).find((s) => /gh release create "\$tag"/.test(s.run ?? ''))!.run!;
        expect(run).toContain('case "$channel" in dev) prerelease=--prerelease ;; *) prerelease= ;; esac');
    });

    it('the workflow the owner\'s publish starts asks no one either', () => {
        expect(readFileSync('.github/workflows/release-published.yml', 'utf8')).not.toMatch(/environment:/);
    });
});
