//! THE LAUNCHER (Tynn #1058, slice L2). One process per user that installs, verifies, starts and stops Genie's programs.
//! The spec is the envelope's `.ai/plans/genie-2-host-split-2026-10-31.md`, "Launcher build spec".
//!
//! - `version`, `negotiate`: track builds and the protocol's negotiation, held to `test/fixtures/protocol-negotiation.json`
//!   with the TypeScript side (`src/core/protocol-version.ts`), so the two languages cannot drift.
//! - `manifest`, `keys`: the Ed25519-signed track manifest (`contracts/track-manifest.schema.json`).
//! - `layout`, `state`, `folder`, `install`, `archive`: the install layout per OS, `state.json`, verify-before-run and
//!   `install --from`.
//! - `secure`: the code root is the user's only.
//! - `spawn`: the ONLY place a program is started, and only a `layout::Program` (a path inside the code root).
//! - `components`: the registry of what the launcher starts (the host, the client, the browser; GApps later).
//! - `local`, `control`, `host`: the owner-only control wire, and starting and stopping the host.
//! - `logon`: the logon entry the launcher writes, and what its run does (`logonEntry`'s table, held with the TypeScript).
//! - `doctor`: the doctor's own program beside Genie.exe, and its shortcuts (Windows).
//! - `forward`, `entries`: the program above the client's builds, and Windows' own entries made to name it (Windows).
//! - `tray`: the launcher's tray (Shell_NotifyIcon, StatusNotifierItem) and what its menu does (L5).
//! - `ui`: the setup window (direction C) in the platform webview, from assets bundled in `ui/`.
//! - `feed`, `updates` (L6): the feed read with an ETag, updates made ready, and applied per track (client, browser,
//!   host with its drain and rollback); the launcher's own update is `control::self_update`.
//! - `over`: the downloaded installer run over a Genie that is here (Tynn #1532).
//! - `owner_check`: Windows Hello asked for the host, over Genie's window (Windows; Tynn #1193).
//! - `meter`: what every program Genie started costs, counted by a job around each (Windows, Tynn #1439).
//! - `win`: genie-launch.exe's three modes (`detach`, `job`, `pipe-owner-only`), folded in (Windows).

pub mod archive;
pub mod argquote;
pub mod asked;
pub mod components;
pub mod control;
#[cfg(unix)]
pub mod desktop;
pub mod doctor;
pub mod entries;
pub mod feed;
pub mod folder;
pub mod forward;
pub mod host;
pub mod install;
pub mod keys;
pub mod layout;
pub mod local;
pub mod logon;
pub mod manifest;
#[cfg(windows)]
pub mod meter;
pub mod migrate;
pub mod negotiate;
pub mod notices;
pub mod over;
pub mod owner_check;
pub mod panel;
pub mod release;
pub mod secure;
pub mod spawn;
pub mod state;
pub mod tray;
pub mod uninstall;
pub mod updates;
pub mod version;
#[cfg(feature = "ui")]
pub mod ui;
#[cfg(windows)]
pub mod win;

/// The launcher's own track build, stamped from the release tag (`GENIE_TRACK_BUILD` at build time). A build with none
/// is a development build, which no package's `minLauncher` admits.
pub const LAUNCHER_BUILD: &str = match option_env!("GENIE_TRACK_BUILD") {
    Some(b) => b,
    None => "dev",
};

/// The control wire's schema (track `launcher`): the date its frames last changed.
pub const LAUNCHER_SCHEMA: &str = "2026.11.25";

/// The engine protocol genie-host speaks (`src/core/engine-protocol.ts` `ENGINE_PROTOCOL`). A host of another protocol
/// is not adopted.
pub const ENGINE_PROTOCOL: u64 = 4;

/// Exit code for "could not start the child, or set the pipe's DACL" (genie-launch.c's LAUNCH_FAILED, kept).
pub const LAUNCH_FAILED: i32 = 125;
