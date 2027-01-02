# Track releases (the launcher's feed)

Tynn #1058 L8. The launcher installs and updates four tracks, each from its own release on this repository:
`launcher-v<build>`, `client-v<build>`, `browser-v<build>` and `host-v<build>`. A build is a date and a release number,
`2026.11.28-1` (a hotfix is `-1.1`). The app's own `v*` releases, read by electron-updater, are unchanged; the bridge (L9)
is one of them.

## A release: one tag, one approval click

Tynn #1132. A release is one round tag, and it asks the owner for exactly ONE approval of the `release` environment. Pushing
the tag is a release action, and like any release it needs the owner's go for that round (RULES.md, "Publishing and release
approval").

| Tag | Channel | Track drafts are |
|---|---|---|
| `tracks-v<build>` | stable | full releases (stable and dev installs read them) |
| `tracks-dev-v<build>` | dev | prereleases (dev installs only) |

GitHub asks an environment's reviewers once per job, when that job is ready to start; jobs waiting at the same moment share
one click, and an approval never carries over to a later job. So exactly one job of `.github/workflows/release.yml` is in
the `release` environment: `tracks-release`. Until #1132 a release took three clicks (the Linux and Windows package jobs,
then the signing job, then the Windows bridge job in the separate run of the `v*` tag).

### The operator's steps

1. **The commit**, on `main`, with the round's notes and, when the round carries the bridge, the bridge's:
   - `docs/releases/<track>-v<build>.md` for each track that changed, each with a `## What's new` section;
   - for a bridge: `package.json` and `package-lock.json` at the bridge's version (`2.0.0`), `docs/releases/v2.0.0.md` with
     a `## What's new` section, and `docs/releases/v2.0.0.bridge` holding this round's build alone (`2026.11.28-1`).
2. **The tag** `tracks-v<build>` (annotated), pushed. That is the only tag anyone pushes.
3. **The click.** The run waits once, at `tracks-release`, for the `release` environment's reviewers. One approval.
4. **Publishing**, after the verify jobs are green and the owner has approved this exact round: first the round's drafts
   (the host's after its client's: the launcher refuses a host whose client is not in the feed), then the bridge:

       gh release edit <track>-v<build> -R Renaissance-Analytics/genie --draft=false
       gh release edit v2.0.0 -R Renaissance-Analytics/genie --draft=false

   Every installed Genie sees the bridge from that moment. Nothing in the workflow publishes.

Do **not** push the `v<version>` tag. The round makes it (below). A `v*` tag pushed by hand starts a run with one job,
`v-tag`, which has no environment, asks no one, builds nothing, and fails with a message naming this page.

### What the run does

1. **tracks-guard** (no environment) builds `dist/` and fingerprints each track (`scripts/track-release-plan.ts`; what each
   covers is in `src/core/track-release-plan.ts`). A track is drafted only when its fingerprint differs from its last
   **published** release's. A changed host brings its client, and a client brings its browser (the browser runs on the
   client build its manifest names). A round that carries the bridge drafts all four, changed or not: the installer is
   built from them. The run stops, naming the file, when a changed track's notes are missing.

   **The bridge** is carried when `docs/releases/v<package.json version>.bridge` names this round's build. The guard then
   refuses, before anyone is asked to approve, when the round does not have all four tracks, the bridge's notes are missing
   or have no `## What's new`, a stable bridge (no `-` suffix) would carry a dev round, the `v` release is already public,
   or a `v<version>` tag already exists at another commit. A `.bridge` file that names another build is not this round's:
   the round carries no bridge, and says so.

   It makes every draft at the round's commit: one per changed track and, with a bridge, the bridge's (`v<version>`, a
   prerelease when its version has a suffix). A track's tag is created only when its draft is published.
2. **tracks-linux** (no environment, no secret) builds the Linux packages and launcher
   (`scripts/build-track-packages.mjs`). The launcher trusts the **repository** variable `GENIE_MANIFEST_PUBLIC_KEY`; the job
   refuses to build without it, or when it is not the key built into the launcher.
3. **tracks-release** (the `release` environment, Windows; the one click). In order:
   - Authenticode first: the launcher is signed (`scripts/sign-windows-files.mjs`, the same Trusted Signing identity as the
     app), the client is built `--signed`, and the trees are verified (`scripts/verify-track-signatures.ps1`) before their
     bytes are packed.
   - The manifests of every planned track, Windows and Linux (the Linux ones from tracks-linux's artifact), are signed
     (`scripts/sign-manifest.mjs`). This is the only step that sees the manifest signing key.
   - With a bridge: the installer (`build/launcher-installer.nsh`) is built `--signed` from the client, browser and host
     packages and the signed launcher (`Genie.exe`, from the launcher package) of this very job, with Azure signed in again
     first. The installer's and the launcher's signatures must be Renaissance Analytics' and valid, and the updater files
     are proven (`scripts/verify-windows-update.cjs`).
   - Only then the uploads: each track's own files into its draft, with its fingerprint. With a bridge, the tag
     `v<version>` is made at the round's commit through the API with `GITHUB_TOKEN` (a tag made with that token starts no
     workflow run, so there is no second run and no second click), then the installer, its `.blockmap` and `latest.yml`
     go into the bridge's draft, and the Linux manifests' signatures are handed on as the `bridge-signatures` artifact.
   Each upload first checks that its release is still a draft.
4. **tracks-verify** (no environment) writes the notes again and checks every track draft (`src/core/release-check.ts`): it
   is still a draft, it has its notes, it has every package with its manifest and signature, it has nothing else, and its
   prerelease flag matches the channel.
5. **bridge-linux** (a bridge only; no environment, no secret) builds the AppImage from the round's own Linux packages
   (the `tracks-linux` artifact, the same bytes that went into the track drafts) and their signatures. The launcher it
   carries is the launcher package's own `genie`, and `latest-linux.yml` names the host package's host (its `host-identity.json`). It uploads
   both into the bridge's draft.
6. **bridge-verify** (no environment) writes the bridge's notes again and reads its draft back: still a draft, its notes,
   every updater asset, and the prerelease flag its version says.

Re-running a failed job asks for an approval only when that job is `tracks-release`. A failed `bridge-linux` or verify job
re-runs with no click.

## The bridge (L9)

Every installed single-app Genie updates only through electron-updater, from a `v*` release's `latest.yml` /
`latest-linux.yml`. The bridge is that release. It moves an install onto the launcher, and it carries the launcher and the
packages of its round, never a second build of them. Since #1132 the round builds it (above); no `v*` tag run builds
anything.

| Asset | What it is | What the outgoing Genie does with it |
|---|---|---|
| `Genie-<version>-setup.exe` (+ `.blockmap`, `latest.yml`) | the launcher's installer (`build/launcher-installer.nsh`), carrying the round's client, browser and host packages | runs it `/S --updated --force-run`: the launcher is put at `Programs\Genie\Genie.exe`, installs the packages, replaces the logon entry, and opens Genie |
| `Genie-<version>.AppImage` (+ `latest-linux.yml`) | an AppImage of the round's launcher and its four Linux packages | puts it at the old AppImage's path and runs it: it installs what it carries, then only ever starts the installed launcher |

Each feed names the round's host (`genieHostHash`, the hash of every file and package the host runs, which the build writes to
`dist/main/host-identity.json`). An outgoing Genie whose host is a different build drains its agents,
installs, and the launcher's host restores each one once. One whose host is the same build keeps its host running, and the
launcher adopts it (`host.current = adopted`).

The single app's own parts (`legacy-host-start.ts`, the `--updater` helper, `materializeHostRuntime`) stay in the tree
for now. Each outgoing Genie uses its own copy to install the bridge, and the dev and CI runs that start Electron without
a launcher still use them. They go in a later slice, once those runs start through the launcher.

## The manifest signing key

- The private key is the secret `GENIE_MANIFEST_SIGNING_KEY` (an Ed25519 PKCS#8 PEM) of the `release` environment.
- Its public half is the variable `GENIE_MANIFEST_PUBLIC_KEY` (the raw 32 bytes, base64) of the same environment, and,
  since #1132, a **repository** variable of the same name with the same value, which the no-environment Linux job reads.
- The same public key is built into every launcher as `RELEASE_PUBLIC_KEY` in `native/launcher/src/keys.rs`
  (`test/release-public-key.test.ts` pins it).

The owner created both on 2026-11-27. With either missing, or with a variable that is not the built-in key, `tracks-release`
stops before it signs or uploads anything and says which. The launcher builds refuse to build without the variable, and the
Linux one also refuses a repository variable that is not the built-in key.

Only the owner holds the private key. No agent creates, reads or prints it. Test runs sign with throwaway keys made inside
the test VM (`scripts/ci/throwaway-manifest-key.mjs`), and their launchers are built to trust that key too.

**Rotation.** A manifest may name `nextKey`, signed by the current key. A launcher that verified it trusts the next key
from then on, with no launcher update. Change `RELEASE_PUBLIC_KEY`, the environment's two values and the repository variable, together.

**Tag rules.** The `release` environment deploys only from tags matching its deployment tag policies: `tracks-v*` (added
2026-11-28 for the first round) and `v*`. Since #1132 only round tags reach the environment; `v*` is no longer needed there.
A `tracks-dev-v*` round needs its own policy first.

**Approvals.** `tracks-release` is the only job in the `release` environment, so a round waits for its reviewers once.
