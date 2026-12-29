<!-- genie compliance report, version 1 -->
# Compliance report: repo-gap-review, 2026-12-28

What was found in this repo on that day. What was not found can be there under another name, or be done elsewhere. It does not say whether a law, a contract or a scheme is met; a person decides that.

Not looked at: files that git ignores, and what Genie writes for itself.

## Since the last report

This is the first report of this review.

## CTRL-APP-01 Think about threats before you build

Gap seen in the repo

Gaps seen:
- The invoice read route has no sign-in or admin check before it reads. (src/admin/invoices.ts:3)
- The invoice read is logged with no user, because no user is looked up for it. (src/admin/invoices.ts:4)
- The invoice query filters by invoice id only, not by tenant. (src/admin/invoices.ts:5)

Seen:
- The customer query is limited to the signed-in user's tenant and the id. (src/app.ts:16)
- The tenant-scoped reads take the tenant from the signed-in user, not from the request. (src/app.ts:24)
- The session token is checked for its format before use. (src/app.ts:55)
- The session token is hashed before it is looked up. (src/app.ts:59)
- The admin role is checked before the protected reads run. (src/app.ts:69)

Looked for, not found in the repo:
- Threat notes or design documents beside the code
- Upload handling: type, size, name, where it is kept
- Server-side fetches of an address a user gives
- Tests named after a misuse

Ask a person:
- The rules file holds a heading only, with no rules written in it. A text says so; nothing was seen to do it. (RULES.md:1)
- Genie left out one finding of the review: the place is not there as it was named, or it could not be used.
- A repo does not show: What was thought of and not written down
- A repo does not show: Whether the right people were in the room
- What would show it: The threat notes with the design, and the tests that belong to them.

Content checked 2026-12-22.

## CTRL-APP-02 Code and dependencies are scanned

Gap seen in the repo

Gaps seen:
- A database driver is imported, but no package manifest or lockfile is in the repo for it to be scanned from. (src/app.ts:3)

Looked for, not found in the repo:
- Scanner steps in CI, and whether they can fail the build
- An ignore file for findings, with or without reasons
- Dependency update settings
- How old the dependencies are

Ask a person:
- A repo does not show: Whether somebody reads the findings
- A repo does not show: Whether the check is required on the protected branch
- What would show it: The scan settings and results, the list of dependencies, tickets and exceptions with an end date.

Content checked 2026-12-22.

## CTRL-APP-03 Builds and releases under control

Not seen in the repo

Looked for, not found in the repo:
- Workflows that run on pull\_request\_target and check out the outsider's code
- What each job may do (the permissions of its token)
- Environments or approvals before a deploy
- A release script that somebody runs by hand

Ask a person:
- The rules file has no rule on protected branches, review, or releases. A text says so; nothing was seen to do it. (RULES.md:1)
- A repo does not show: The branch rules, unless they are kept as code
- A repo does not show: Who can deploy past the pipeline
- What would show it: The branch rules, reviews, build logs, and the list of releases with their commits.

Content checked 2026-12-22.

## CTRL-APP-04 Testing by somebody from outside

Gap seen in the repo

Gaps seen:
- The invoice read route has no test in the repo. (src/admin/invoices.ts:3)

Looked for, not found in the repo:
- Tests that were added for a finding

Ask a person:
- A repo does not show: Whether a test was done, by whom and on what
- A repo does not show: What the report found
- What would show it: The agreement on what may be tested, the report, the fixes and the second test.

Content checked 2026-12-22.

## CTRL-APP-05 What you build with is what you meant to

Gap seen in the repo

Gaps seen:
- A database driver is imported, but no lockfile or install settings for it are in the repo. (src/app.ts:3)

Looked for, not found in the repo:
- A lockfile, and npm ci or its like in CI
- Actions named by a tag instead of a commit SHA
- ignore-scripts and min-release-age in the package manager's settings
- Publish tokens in CI
- An SBOM or provenance step

Ask a person:
- A repo does not show: How the accounts at the registry are protected
- A repo does not show: Whether a maintainer you count on was taken over
- What would show it: The lockfile and install settings, the pinned actions, the list of parts, and the provenance of a release.

Content checked 2026-12-22.

## CTRL-TENANT-01 The server decides which tenant

Gap seen in the repo

Gaps seen:
- The invoice read is by invoice id alone, with no tenant condition. (src/admin/invoices.ts:5)
- The orders export reads by tenant, but has no audit line and does not check the id it is given, because it takes none. (src/exports/orders.ts:5)

Seen:
- Tenant-scoped reads use the signed-in user's tenant as the parameter. (src/app.ts:24)
- The tenant is taken from the membership row of the signed-in session, not from the request. (src/app.ts:58)
- A request with no valid session gets no user, and the guard refuses it. (src/app.ts:61)
- One shared guard checks that the signed-in user is an admin before the protected reads. (src/app.ts:69)

Looked for, not found in the repo:
- A tenant id read from the request and not compared with membership
- Tests with two tenants

Ask a person:
- Genie left out one finding of the review: the place is not there as it was named, or it could not be used.
- A repo does not show: Whether support or admin tools go around the check
- A repo does not show: Old rows with the wrong tenant
- What would show it: The design, the code that decides, and tests in which another tenant is refused.

Content checked 2026-12-22.

## CTRL-TENANT-02 The tenant goes along everywhere

Gap seen in the repo

Gaps seen:
- The invoice query has no tenant in it, so the tenant does not go along to this read. (src/admin/invoices.ts:5)
- The tenant is kept only by where-clauses in the query text, and no tenant is set on the connection before the query. (src/app.ts:24)
- The database pool is created with no role, tenant setting or row-level policy in the code. (src/app.ts:6)

Seen:
- The tenant is in the where-clause of the customer, invoice, orders and payments queries. (src/app.ts:18)
- The audit line carries the tenant of the signed-in user. (src/app.ts:38)

Looked for, not found in the repo:
- Cache keys, file paths and queue messages without the tenant
- Jobs that take an id and look nothing up
- CREATE POLICY without FORCE, and the role the app connects with
- Where the tenant is set on a pooled connection

Ask a person:
- A repo does not show: The rights of the database role in production
- A repo does not show: What the caches hold now
- What would show it: The list of stores and jobs with how each knows the tenant, and tests across them.

Content checked 2026-12-22.

## CTRL-TENANT-03 Support looks in only when it may

Gap seen in the repo

Gaps seen:
- An invoice read is logged with no user, so the log does not say who read it. (src/admin/invoices.ts:4)
- The audit line is written to standard output only, and nothing in the repo stores or keeps it. (src/app.ts:38)

Seen:
- Each read and each refusal of an admin route writes a line with the user, tenant and address. (src/app.ts:70)

Looked for, not found in the repo:
- Code that signs staff in as a customer ("impersonate", "login as")
- Whether that code writes to the log and ends by itself
- Staff roles that see every tenant

Ask a person:
- A repo does not show: Whether the reason was true
- A repo does not show: Reading straight from the database
- What would show it: Approvals, the sessions with their times, and a sample of the log.

Content checked 2026-12-22.

## CTRL-TENANT-04 One tenant cannot use up everything

Gap seen in the repo

Gaps seen:
- The orders and payments exports return every row of the tenant, with no page size or row limit. (src/app.ts:18)
- The payments query has no page size or row limit either. (src/app.ts:19)
- The database pool has no connection cap set in the code, so the default applies. (src/app.ts:6)
- The export handler returns all rows at once in its response. (src/exports/orders.ts:6)

Looked for, not found in the repo:
- Rate limits, and whether they count by tenant or by address
- Queues all tenants share with no fairness
- Calls to a paid API without a budget

Ask a person:
- A repo does not show: How much the system really bears
- A repo does not show: What the contracts promise
- What would show it: The limits, load tests, alerts, and approved exceptions.

Content checked 2026-12-22.

## CTRL-DATA-01 Know the data, and keep less of it

Gap seen in the repo

Gaps seen:
- The customer read returns name and city, and the repo gives no stated purpose or sensitivity for those fields. (src/app.ts:16)
- The record id from each read is written to the log, up to 64 characters, with no rule on what that id may reveal. (src/app.ts:37)
- The audit line records the client's network address for every read and refusal, and nothing in the repo says why it is kept or for how long. (src/app.ts:38)

Seen:
- The payments read selects only id, amount and paid date, not every column. (src/app.ts:19)
- The session check reads only the user id, tenant and role, not the whole membership row. (src/app.ts:58)

Looked for, not found in the repo:
- Columns with personal data in the schema and migrations
- Seeders and fixtures: made-up data, or a dump
- What is sent to analytics and error tracking
- Scripts that copy production

Ask a person:
- A repo does not show: What is really in the test systems
- A repo does not show: Exports on somebody's laptop
- What would show it: The list of kinds of data, approved schemas, and how test data is made.

Content checked 2026-12-22.

## CTRL-DATA-02 Encryption, and who holds the keys

Gap seen in the repo

Gaps seen:
- The database pool is made with no TLS or certificate setting in the code, so the connection's checks depend on settings outside the repo. (src/app.ts:6)
- The export responses are sent as plain JSON with no encryption step in the app, and the repo has no backup or export storage settings. (src/exports/orders.ts:6)

Seen:
- The session token is stored as a SHA-256 hash, and the plain token is not looked up. (src/app.ts:59)

Looked for, not found in the repo:
- Connections with verification off ("verify=false", "sslmode=require", "rejectUnauthorized" set to false)
- Encryption settings in infrastructure code
- Own cryptography, or a fixed key in the code

Ask a person:
- A repo does not show: The key type each store really uses
- A repo does not show: Who may use or delete a key
- What would show it: The settings of the stores and TLS, the key policies, and the log of key use.

Content checked 2026-12-22.

## CTRL-DATA-03 Secrets from first to last day

Gap seen in the repo

Gaps seen:
- The database pool takes its connection settings from library defaults read once when it is made, and the code has no way to take a new value without a restart. (src/app.ts:6)

Seen:
- The local env file is listed in the ignore file. (.gitignore:8)

Looked for, not found in the repo:
- Secrets in the code or its history
- An env file that is not ignored
- Secrets as build arguments or printed in CI

Ask a person:
- A repo does not show: When a secret was last changed
- A repo does not show: Who can read the store
- What would show it: The list of secrets with their age, scan results, and the log of reads and changes.

Content checked 2026-12-22.

## CTRL-DATA-04 Keep it as long as needed, then really delete it

Gap seen in the repo

Gaps seen:
- The audit lines go to standard output, and the repo sets no length of time to keep them. (src/app.ts:38)
- Expired sessions are refused at read time, but the repo has no code that removes the expired rows. (src/app.ts:58)

Seen:
- A session is refused once its expiry time has passed. (src/app.ts:58)

Looked for, not found in the repo:
- A job that deletes old data, and whether it runs
- Soft deletes that nothing ever clears
- Deletion that leaves files, indexes, caches or embeddings behind

Ask a person:
- A repo does not show: How long backups are kept
- A repo does not show: What suppliers still have
- A repo does not show: Which holds are in force
- What would show it: The schedule, receipts of deletions, the register of holds, and what is done after a restore.

Content checked 2026-12-22.

## CTRL-IAM-01 Strong sign-in for your own people

Gap seen in the repo

Gaps seen:
- Admin access rests on a session cookie that lasts until its expiry time. No sign-in code, second factor or recovery path is in the repo. (src/app.ts:58)
- The admin check passes on the session cookie and role alone. The repo has no second-factor step before admin routes run. (src/app.ts:69)

Seen:
- The session cookie is checked for its expected format before use. (src/app.ts:55)

Looked for, not found in the repo:
- Identity provider settings kept as code
- CI and scripts that use long-lived personal tokens

Ask a person:
- A repo does not show: Who has enrolled which factor
- A repo does not show: How the help desk recovers an account
- What would show it: The settings of the identity provider, how many people are covered, and exceptions with an end date.

Content checked 2026-12-22.

## CTRL-IAM-02 Access given, reviewed and taken away

Gap seen in the repo

Gaps seen:
- When a membership is removed, the session row is not removed in the code. Access ends only when the join stops matching, and no code ends the session or its tokens. (src/app.ts:58)

Seen:
- The roles that can be given are defined in code as a fixed set. (src/app.ts:11)

Looked for, not found in the repo:
- Keys or names of people in deploy configs and authorized\_keys files
- Local accounts beside single sign-on

Ask a person:
- Genie left out one finding of the review: the place is not there as it was named, or it could not be used.
- A repo does not show: Whether HR tells you in time
- A repo does not show: Accounts in systems outside single sign-on
- What would show it: People compared with accounts, requests, tickets of people who left with the times, and review decisions.

Content checked 2026-12-22.

## CTRL-IAM-03 Customers' sign-in and single sign-on

Gap seen in the repo

Gaps seen:
- No sign-out route or code ends a session on the server. The only end is the expiry time in the lookup. (src/app.ts:58)
- The session token is looked up by a hash with no password hashing step beside it, and no password is checked in the repo. (src/app.ts:59)

Seen:
- A session is refused once its expiry time has passed. (src/app.ts:58)
- The session token is stored as a hash and looked up by that hash. (src/app.ts:59)

Looked for, not found in the repo:
- How the user is looked up after single sign-on (by email, or by issuer and subject)
- The SAML library, and whether signature, audience and replay are checked
- The password hash in use

Ask a person:
- A repo does not show: How a customer set up its identity provider
- A repo does not show: Who proved to own a domain
- What would show it: The design of single sign-on, its tests, and the settings a customer has.

Content checked 2026-12-22.

## CTRL-IAM-04 Machine identities and special rights

Gap seen in the repo

Gaps seen:
- All queries, including session lookups and reads, use one pool with no user named in the code, so one database identity serves every operation. (src/app.ts:6)
- The admin role has no time limit or end date in the code, so it lasts as long as the membership row says. (src/app.ts:69)

Looked for, not found in the repo:
- Cloud roles and policies with a wildcard
- CI that signs in with a stored key instead of a short-lived identity

Ask a person:
- A repo does not show: Roles given by hand in the console
- A repo does not show: Whether extra rights were really given back
- What would show it: Role definitions, the list of credentials with their age, requests for extra rights, and the log of their use.

Content checked 2026-12-22.

## CTRL-AI-01 A list of the AI in use

Not seen in the repo

Looked for, not found in the repo:
- SDKs and endpoints of model providers
- Model names and versions in the settings
- What is put into a prompt

Ask a person:
- The second agent instruction file loads the same README, with no list of AI services or their data terms beside it. A text says so; nothing was seen to do it. (AGENTS.md:3)
- The agent instruction file loads the README into agent context, and the repo records no model, purpose or data list for it. A text says so; nothing was seen to do it. (CLAUDE.md:3)
- A repo does not show: The provider's terms for your account
- A repo does not show: Private accounts used for work
- A repo does not show: What customers agreed to
- What would show it: The list, the providers' terms as you read them, and the approvals.

Content checked 2026-12-22.

## CTRL-AI-02 What a model may look up

Not seen in the repo

Looked for, not found in the repo:
- Vector queries without a filter for the tenant
- The filter built from what the model said
- Caches of answers without tenant and user in the key
- Memory that all users share
- Deletion that leaves the embeddings

Ask a person:
- A repo does not show: What is in the vector store now
- A repo does not show: What a provider's cache keeps
- What would show it: The design of the retrieval, where the right is checked, and tests with another tenant, a former user and a deleted document.

Content checked 2026-12-22.

## CTRL-AI-03 Agents and tools within limits

Not seen in the repo

Looked for, not found in the repo:
- Tool definitions, and the rights of the key behind them
- A tool that takes any command, address or SQL
- Whether an approval is enforced by code or only asked for in the prompt
- Limits on steps, tokens and cost

Ask a person:
- A repo does not show: The rights of the key at the outside service
- A repo does not show: Whether people read what they approve
- What would show it: The rules for tools, the log of actions, approvals, and the tests without the model.

Content checked 2026-12-22.

## CTRL-AI-04 A change of model or prompt is a release

Not seen in the repo

Looked for, not found in the repo:
- Prompts and model names under version control, or only in a dashboard
- A model named "latest"
- An evaluation step in CI with a threshold
- A setting to go back

Ask a person:
- The agent instruction files load other files with no version or pin, and the repo records no prompt or model version to roll back to. A text says so; nothing was seen to do it. (CLAUDE.md:3)
- A repo does not show: When the provider retires a model
- A repo does not show: How people use it
- What would show it: The test set and results, the versions, what was measured in use, and a drill of going back.

Content checked 2026-12-22.

## CTRL-AI-05 MCP servers, connectors and their credentials

Not seen in the repo

Looked for, not found in the repo:
- In your own server: the check of a token's audience, and a token handed on

Ask a person:
- A repo does not show: Servers people added on their own machines
- A repo does not show: What a remote server does with what it gets
- What would show it: The list, the rights, the differences between tool definitions, and the consents.

Content checked 2026-12-22.

## CTRL-AI-06 Hidden instructions (prompt injection)

Not seen in the repo

Looked for, not found in the repo:
- Outside content put straight into a prompt
- Model output shown as HTML or markdown with pictures
- A suite of hidden instructions in the tests

Ask a person:
- The second agent instruction file pulls the same README into context with no outside-content mark. A text says so; nothing was seen to do it. (AGENTS.md:3)
- The agent instruction file pulls the README into the agent's context, and the README is not marked as outside content. A text says so; nothing was seen to do it. (CLAUDE.md:3)
- A repo does not show: What an attacker tries next: a clean run is never proof
- A repo does not show: Whether somebody reads the logs
- What would show it: Where outside content comes in, what the agent can do there, and the results of the test suite over time.

Content checked 2026-12-22.

## CTRL-DETECT-01 The log has what matters

Gap seen in the repo

Gaps seen:
- An invoice read is logged with no user and no tenant, so the line cannot say who read it. (src/admin/invoices.ts:4)
- The record id taken from the address is written to the log as the caller sent it, up to 64 characters. (src/app.ts:37)
- A successful sign-in is not logged. The session lookup returns the user with no line written. (src/app.ts:61)

Seen:
- Each log line is one JSON object with fixed fields for time, action, record, rows, outcome, user, tenant and address. (src/app.ts:38)
- Refusals and failures are written as lines with the outcome. (src/app.ts:70)

Looked for, not found in the repo:
- Exports, deletions and role changes with no log line
- Whole requests or tokens in a log line

Ask a person:
- Genie left out 2 findings of the review: the place is not there as it was named, or it could not be used.
- A repo does not show: Whether the log really arrives
- A repo does not show: What a proxy or the cloud logs beside it
- What would show it: The list of events, samples, and which part of the system logs which.

Content checked 2026-12-22.

## CTRL-DETECT-02 Logs nobody can quietly change

Gap seen in the repo

Gaps seen:
- The log lines go to standard output only. The repo has no log target that holds them apart from the app. (src/app.ts:38)

Seen:
- Each line has a time in UTC, written the same way for each event. (src/app.ts:38)

Looked for, not found in the repo:
- A log target in infrastructure code with a lock and a time to keep
- The app's role with the right to delete logs
- An alert for a source that sends nothing

Ask a person:
- A repo does not show: The settings of the store as they are now
- A repo does not show: Whether every source is connected
- What would show it: Where logs go, who can do what there, how long they are kept, and alerts on silence.

Content checked 2026-12-22.

## CTRL-DETECT-03 An alert reaches somebody who acts

Gap seen in the repo

Gaps seen:
- A refused or failed admin request is written to the log, and no code sends it to anyone on duty. (src/app.ts:70)

Looked for, not found in the repo:
- Alert rules as code, and where they send to
- A runbook named in the alert

Ask a person:
- A repo does not show: Who is on duty tonight
- A repo does not show: How many alerts are ignored
- What would show it: The rules, who is on duty, and alerts with what was done.

Content checked 2026-12-22.

## CTRL-DETECT-04 Customers can see their own log

Gap seen in the repo

Gaps seen:
- The audit lines are written to standard output, and the repo has no page or API that a customer's administrators could read them from. (src/app.ts:38)
- The orders export does not appear in the audit lines, so a customer's own log would leave it out. (src/exports/orders.ts:5)

Seen:
- Each audit line carries the tenant id, so lines can be sorted by tenant. (src/app.ts:38)

Looked for, not found in the repo:
- An audit log page or API, and how it filters by tenant
- A limit on the export

Ask a person:
- A repo does not show: What customers were promised
- A repo does not show: Whether old events are really kept
- What would show it: What the page or API gives, its permission tests, and the text about how long.

Content checked 2026-12-22.

<!-- end of the report -->
