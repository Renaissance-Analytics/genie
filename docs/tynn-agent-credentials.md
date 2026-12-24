# Tynn agent credentials

Genie prepares a separate Tynn identity and MCP key for each agent in a linked workspace before providing its Tynn tools to Claude or Codex. The binding includes the Tynn account, linked project and Genie agent ID. Online preparation checks that Tynn still considers the identity and key active. Off grid, an agent may reuse only its stored ready key bound to the saved account, project and agent; it is marked unverified and checked when Tynn answers again.

The desktop pairing credential lives in `~/.genie/credentials/tynn.json`. Agent keys live in the separate sibling `~/.genie/agent-credentials/agents.json`. OS encryption and private filesystem permissions are required. Project files cannot select either storage path. No agent key is written to the workspace's MCP configs or returned in the session status.

On Windows each durable write uses one PowerShell process to secure and verify the private directory and existing credential, then verify the exclusive staging file before atomic replacement. Node writes the encrypted payload; the native process receives only a fresh staging challenge after that write closes. Replacement requires the exact matching reply and successful process exit. The native deadline remains 60 seconds across both stages. Pending intent and the ready credential remain separate writes.

A refused write removes its owned staging file before removing a newly created empty leaf. If Genie dies during staging, the native process exits. Closing its stdin also causes a normal refusal without waiting for the native timeout. The next credential preparation refuses a leftover staging file before changing permissions or using stored credentials; it preserves both files for recovery.

An unlinked workspace and the workstation agent receive no Tynn server. Their inherited `tynn` server is disabled for the session. Linked agents receive only their prepared private Tynn server, using Prism's per-session credential transport.

If no usable private credential can be prepared, the agent starts without its Tynn server and receives a note explaining the reason. Genie never supplies a shared workspace key to recover. Cancellation and workspace-link changes still stop preparation. A pending key request needs review in Tynn before another key is issued. Signing in recovers agents whose missing Tynn tools were caused by account availability; inactive, conflicting or locked storage requires the indicated recovery instead of repeated restarts.

Config sync never requests a workspace token. Genie removes only what is provably its own: the block between its marker lines in `.codex/config.toml`, including when ordinary harness sync is disabled. Every other `tynn` entry stays as it is, in all three files, the ones an older Genie wrote into `.mcp.json` and `.cursor/mcp.json` included: JSON has no marker lines, and such an entry looks the same as one pasted from the Tynn site.

Genie's agents do not use an entry that stays. Claude Code takes the whole entry Genie hands it for the name, and an agent with no key of its own is denied the name. Codex merges two entries of one name, so beside a `tynn` that is not Genie's it is never handed Genie's key under that name. An unreadable file stops no agent and is never rewritten.

An old entry in a file still holds its key. Review and revoke obsolete shared keys in Tynn after migrating any other clients that use them.

Users whose previous Genie sign-in depended on browser cookies must pair Tynn again. The scoped desktop pairing migration is separate from per-agent keys.

On Linux, OS encryption means a Secret Service keyring (gnome-keyring or KWallet). Chromium's `basic_text` store is never accepted: every credential cipher goes through `src/main/os-cipher.ts`, which refuses to encrypt without a keyring. At launch Genie activates an installed-but-not-running Secret Service before it chooses Chromium's store, so a Genie that starts at login (Omarchy) is not left on the plaintext store. With no keyring, Settings → Tynn (and GitHub) shows a keyring card instead of the sign-in: Install keyring (the distro's `gnome-keyring` + `libsecret` through `pkexec`, so the system asks for the password; the exact command is shown when pkexec cannot), Start keyring, Restart Genie, or Check again (`src/main/linux-keyring.ts`). gnome-keyring's D-Bus activation file starts it in later sessions; Genie does not edit the desktop's autostart.
