# Provider account book (Accounts S1)

`genie-host` opens `AccountsHost` before its session host accepts work. The book is
`<GENIE_HOME>/runtime/accounts.json` (`version: 1`, `accounts: AccountRecord[]`).
The existing atomic/durable JSON writer persists each mutation before the new
view is published. Mutations on this single host owner are serialized; callers
await them. An invalid or unreadable book refuses startup, rather than replacing
the person's account records with an empty book.

`src/core/accounts.ts` defines `AccountRecord`: `id`, `provider` (`claude` or
`codex`), `label`, `labelEdited`, absolute `home`, `legacy`, `identity`
(`name`, `email`, `plan`, each `string | null`), and ISO `createdAt`.

`AccountsHost.open({root, legacyHomes, now?, mintId?, provision?})` returns the
one host owner. `list()`, `get(id)` and `defaultFor(provider)` return detached
views. `add({provider, label?})`, `rename(id, label)` and
`recordIdentity(id, {name,email,plan})` are asynchronous durable mutations.
`get`/`defaultFor` return null for an unknown account/provider; mutations refuse
unknown ids or malformed fields. `provision` is a trusted host composition port,
not a renderer or workspace callback.

The default ids are `account_legacy_claude` and `account_legacy_codex`. First boot
records the host's existing `CLAUDE_CONFIG_DIR` / `CODEX_HOME`, falling back to
the OS profile's `.claude` / `.codex`. No provider home is opened or moved, and
later changes to the ambient environment do not rewrite those references.
Managed ids are `account_<32 lowercase hex digits>`; new homes are exclusively
reserved at `<root>/accounts/<provider>/<id>`. Existing directories and links
are refused. Provisioning failure never publishes an account or deletes files
the provider might have created there.

New homes receive native instructions and skills generated from Genie's
canonical protocol/skill owners, an independently generated Genie plugin,
Claude's initially empty settings or Codex's explicit file-store setting. No
existing provider settings, plugins, history or credentials are copied. MCP
servers and caller authority are supplied per launch by SessionHost, never
persisted as a shared account token. Session launch binding belongs to S3.

Identity starts as three nulls. `recordIdentity` performs no provider calls or
credential I/O; S4 supplies only metadata reported by the provider's own status
command. An untouched fallback label (`Account 1`, `Account 2`, ...) adopts a
reported email. A person's explicit add/rename label is preserved. A missing
field stays null; Genie never guesses a plan or derives identity from a token.

S1 introduces no UI, login, account switch or agent reassignment. Real account
isolation remains unmeasured until the owner-arranged VM sign-ins.

## Agent bindings and native threads (Accounts S2)

New and loaded `AgentRecord`s have an explicit `accountId`. Older records bind
to their provider's stable legacy account; their current `threadId` and other
settings stay unchanged. The store persists that migration before exposing its
first read/write. Invalid bindings are reported through the existing dropped
record diagnostics rather than assigned to a different account.

`threadIds` and `leftAt` use `accountThreadKey(provider, accountId)` from the
pure model (`provider:accountId`). Old provider-only entries become entries for
that provider's legacy account, including on an already-bound managed record.
An entry already in the new format takes precedence over an older duplicate.

`Registry` accepts a trusted optional `accountById` port; genie-host supplies its
account book. Its internal `setProvider` primitive accepts an optional explicit
`accountId`. A managed assignment requires a matching account in that book.
Without an explicit account, keeping a provider keeps its current binding;
changing provider selects the destination's legacy default. Leaving parks the
native thread under its exact namespace; returning resumes only that slot.
Provider-switch carry-over uses that destination account's departure time.

These are data/model primitives. No account-switch tool, UI action or guided
login flow is introduced by S2. Launching with the bound home belongs to S3;
person-confirmed switching belongs to the later switch story.

## Provider launch homes (Accounts S3)

`providerAccountEnv(account, parentEnv)` in `src/core/accounts.ts` returns a
fresh environment without credential or filesystem I/O. Its required typed
`ProviderAccountHome` carries `provider`, absolute `home` and `legacy`.
Managed accounts (`legacy: false`) replace both home-variable names
case-insensitively and set the selected provider's stored home. Legacy accounts
(`legacy: true`) preserve the parent's home-variable presence and values exactly,
including leaving them unset. Their recorded resolved directory is a reference,
not an environment override: explicitly setting a default Claude directory
changes its global configuration lookup. No account-book migration is needed.
S4 must carry the `legacy` flag when reusing this helper for provider-owned
identity/status subprocesses.

Production `SessionHost.accountById` resolves the persisted binding before either
immediate or deferred launch, fresh or resumed. The observed Take Over TUI
also resolves that same binding before its terminal opens, keeping its existing
MCP attribution separate from the home. An unknown account, mismatched
provider or invalid home refuses the start. Workspace service variables cannot
choose either provider home. The driver and model-probe allow-lists explicitly
admit the managed or inherited home; all existing trust, MCP and interpreter
options remain.

Provider-only login, Design login and provider-wide health/model probes still
select the legacy account. The existing window gets that persisted legacy home
and its inheritance flag from genie-host, reloads them on reconnect, and never
opens the account book.
Login captures its environment before opening the terminal and uses the same
home for the completion status command. Missing metadata is unknown and a login
refuses visibly. Closing a Design terminal still does not prove authorization.
Genie shows and keeps nothing of it with the accounts (Tynn #1333): an agent whose
tool was refused says so and offers the login. An open Design sign-in window keeps
its account's folder from Sign out and remove.
Per-account login orchestration and person-confirmed switching remain S6/S9.

These tests prove environment selection and host wiring with inert process
ports. They do not prove real subscription isolation or Design authorization;
the owner-arranged VM measurements retain those claims.

## How a switch moves the running agents (Tynn #1084, #1248)

A CLI has its account fixed when it starts, so an agent moves by ending its process and starting it again on the new account, on the
same conversation. `src/core/account-move.ts` says when, `SessionHost` (`#considerMove`, `#moveIfItCan`) does it:

- it goes at the end of the tool call it is in, and 30 seconds after the switch at the latest: a call that is still running then (a
  build, a test) is ended, and the new run is told which one and to check what it left. A file edit gets a minute more;
- a call that waits for the person's approval is waited for however long. The answer goes to the process that asked, and the agent
  moves after that call, which has 30 seconds of its own;
- background agents, shells, session-only scheduled jobs and messages it may not have read end with the process. The new run is told of
  each and how to start it again (`src/core/cut-work.ts`), and carries on with no message from the person. One the person had stopped
  moves too, and is told with their next message;
- agents start moving 1.5 seconds apart on a machine. What the person sends meanwhile goes to the new run;
- the header and the chat say each step: Switching to, Restarting on, Running on. When it does not come up there it is back on the old
  account, and both say why.

## Settings that follow a switch (Tynn #1182)

A Claude account Genie adds has a configuration folder of its own, so Claude Code there does not see the person's settings in the
main folder. `src/main/claude-settings-follow.ts` passes on an allow-list, before each launch and when the choice changes:

- `CLAUDE.md` as one line that imports the main file; `rules/`, `skills/`, `commands/`, `agents/`, `output-styles/` and `workflows/`
  as links to the main folders;
- plugins as records of the account's own (`plugins/installed_plugins.json` and `known_marketplaces.json`) that point at the files
  installed in the main folder, and `enabledPlugins` in the account's own settings. A marketplace's address is passed on without a
  sign-in in it. An update made in the main account is in use at the next start; one made in the account stays the account's;
- permission rules, model and look, hooks and the status line as keys in the account's own `settings.json`. A hook follows with every
  setting Claude Code has for one (`if`, `args`, `shell` and so on), or not at all: without its condition it would run more often.
  One with a setting Genie does not know stays, and so does an HTTP hook; the status line the same. Settings gives the reason.
  With `disableAllHooks` in the main settings, no hook and no status line is passed on. An account with hooks or a status line of its
  own keeps those, and Settings names it.

`settings.json` is never linked or copied. `env`, `apiKeyHelper` and the other key commands, MCP servers, sign-ins and any key not
on the list never follow, and a rule or hook that looks as if it holds a key stays behind; Settings says how many.
`src/core/key-in-text.ts` decides that: what keys look like, and the options programs take a password in (`curl -u me:pw`, `mysql -pSECRET`). A deny or ask
rule that stays behind takes with it the allow rules, and a permission mode, that would run what it names unasked. That makes the
other accounts freer, so it is the one thing the notice after a switch says, and Settings says it too (Tynn #1243).
`keybindings.json` is written from its contexts, keystrokes and actions, never copied. What the account changed is
kept: `.genie-follow.json` in its folder notes what Genie wrote and which allow rules and folders the account took out again, so they
stay out when they stop following for a while. It also notes which rules are the account's own and the main one's too: Genie never
deletes such a rule, and one the person takes out is not written back. The permission mode the same: once the account takes out a mode of its own, the main
one's does not follow there again, a stricter one included, until the person sets one. An allow rule for a program that runs another
one (`timeout *`, `src/main/claude-wrappers.ts`) stays behind too when it may run what a missing deny rule names. A deny or ask rule over 4,000 characters stays behind as one with a key does. The choice is one per provider (`account_settings_follow`); a
provider without a follower has none.

A plugin or a skill that follows brings its own hooks and MCP servers, whatever is chosen for hooks. Claude Code's only switch for
them, `disableAllHooks`, would also turn off the project's hooks, Genie's Stop hook among them, so it is not used and Settings says
so. What a plugin keeps for itself (`plugins/data`), the options set for it and its
MCP sign-ins stay per account, so a plugin that needs them asks again. A plugin installed for one project only does not follow. The text of `CLAUDE.md` and skills is not scanned.
