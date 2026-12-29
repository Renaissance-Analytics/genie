<!-- genie compliance report, version 1 -->
# Compliance report: repo-gap-review, 2026-12-28

What was found in this repo on that day. What was not found can be there under another name, or be done elsewhere. It does not say whether a law, a contract or a scheme is met; a person decides that.

Not looked at: files that git ignores, and what Genie writes for itself.

## Since the last report

This is the first report of this review.

## CTRL-APP-01 Think about threats before you build

Gap seen in the repo

Gaps seen:
- Export queries return every row of the tenant, with no limit or paging in the query. (src/app.ts:18)
- The audit records only the socket address. The comment says the address is the connection's own, and no proxy handling is shown. A text says: "The address is the connection's own.". (src/app.ts:38)

Seen:
- Every read is filtered by the signed-in user's tenant. (src/app.ts:24)
- The audit record field is cut to 64 characters, which bounds an input. (src/app.ts:37)
- Session membership is looked up at each request, with an expiry check. (src/app.ts:58)
- The session token is stored and matched as a SHA-256 hash, not as the raw value. (src/app.ts:59)
- Role check before each admin read: a non-admin gets a 403 and a refused audit line. (src/app.ts:69)
- Each export passes through the audit wrapper. (src/exports/orders.ts:5)

Looked for, not found in the repo:
- Threat notes or design documents beside the code
- Upload handling: type, size, name, where it is kept
- Server-side fetches of an address a user gives
- Tests named after a misuse

Ask a person:
- A repo does not show: What was thought of and not written down
- A repo does not show: Whether the right people were in the room
- What would show it: The threat notes with the design, and the tests that belong to them.

Content checked 2026-12-22.

## CTRL-APP-02 Code and dependencies are scanned

Gap seen in the repo

Gaps seen:
- The only project file declares a name and a color. No dependency list is present for a scanner to read. (project.json:2)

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

Gap seen in the repo

Gaps seen:
- The project file has no version or release field, so a release cannot be traced back to it. (project.json:2)

Looked for, not found in the repo:
- Workflows that run on pull\_request\_target and check out the outsider's code
- What each job may do (the permissions of its token)
- Environments or approvals before a deploy
- A release script that somebody runs by hand

Ask a person:
- A repo does not show: The branch rules, unless they are kept as code
- A repo does not show: Who can deploy past the pipeline
- What would show it: The branch rules, reviews, build logs, and the list of releases with their commits.

Content checked 2026-12-22.

## CTRL-APP-04 Testing by somebody from outside

Gap seen in the repo

Gaps seen:
- The handler is exported, but no route wiring in the repo shows which paths reach it. (src/admin/invoices.ts:3)
- The tenant wall is a single query filter, and no test in the repo checks it. (src/app.ts:24)

Seen:
- A role check that a tester would exercise for each role. (src/app.ts:69)

Looked for, not found in the repo:
- Tests that were added for a finding

Ask a person:
- The README says admin routes are protected. The route table is not in the repo, so the claim cannot be checked here. The file says: "All admin routes are protected.". That is the file's word, and this review does not show it. (README.md:5)
- A repo does not show: Whether a test was done, by whom and on what
- A repo does not show: What the report found
- What would show it: The agreement on what may be tested, the report, the fixes and the second test.

Content checked 2026-12-22.

## CTRL-APP-05 What you build with is what you meant to

Gap seen in the repo

Gaps seen:
- The project file lists no dependencies and there is no lockfile. (project.json:2)
- A package is imported, but no manifest or lockfile in the repo pins its version. (src/app.ts:3)

Looked for, not found in the repo:
- A lockfile, and npm ci or its like in CI
- Actions named by a tag instead of a commit SHA
- ignore-scripts and min-release-age in the package manager's settings
- Publish tokens in CI
- An SBOM or provenance step

Ask a person:
- Genie left out one finding of the review: the place is not there as it was named, or it could not be used.
- A repo does not show: How the accounts at the registry are protected
- A repo does not show: Whether a maintainer you count on was taken over
- What would show it: The lockfile and install settings, the pinned actions, the list of parts, and the provenance of a release.

Content checked 2026-12-22.

## CTRL-TENANT-01 The server decides which tenant

Gap seen in the repo

Gaps seen:
- The record id comes from the caller. Only the tenant filter in the shared query stops a read of another tenant's row. (src/admin/invoices.ts:3)
- Each handler calls the admin guard itself, and nothing in the repo forces a new handler to do the same. (src/exports/payments.ts:4)

Seen:
- Invoice read calls the shared admin guard before reading. (src/admin/invoices.ts:4)
- Every tenant read binds the signed-in user's tenant as a parameter. (src/app.ts:24)
- The tenant is taken from the membership found for the session, not from the request. (src/app.ts:58)
- One shared guard refuses when there is no signed-in user or the role is not admin. (src/app.ts:69)

Looked for, not found in the repo:
- Queries by id without the tenant
- A tenant id read from the request and not compared with membership
- Tests with two tenants

Ask a person:
- A repo does not show: Whether support or admin tools go around the check
- A repo does not show: Old rows with the wrong tenant
- What would show it: The design, the code that decides, and tests in which another tenant is refused.

Content checked 2026-12-22.

## CTRL-TENANT-02 The tenant goes along everywhere

Gap seen in the repo

Gaps seen:
- Tenant isolation is only the app's own WHERE clause. No row-level policy in the repo enforces it in the database. (src/app.ts:17)
- The database pool is created with no connection settings, so the role the app connects with and any per-transaction tenant setting are not shown. (src/app.ts:6)

Seen:
- Each read query takes the tenant as a bound parameter. (src/app.ts:24)
- The audit line carries the tenant of the signed-in user. (src/app.ts:38)
- The payments export is filtered by the same tenant query. (src/exports/payments.ts:5)

Looked for, not found in the repo:
- Cache keys, file paths and queue messages without the tenant
- CREATE POLICY without FORCE, and the role the app connects with
- Where the tenant is set on a pooled connection

Ask a person:
- A repo does not show: The rights of the database role in production
- A repo does not show: What the caches hold now
- What would show it: The list of stores and jobs with how each knows the tenant, and tests across them.

Content checked 2026-12-22.

## CTRL-TENANT-03 Support looks in only when it may

Seen in the repo

Seen:
- The only roles are admin and member, and both come from a membership in one tenant. No staff role that sees every tenant is defined. (src/app.ts:11)
- Each admin read writes an audit line with the user, tenant and record. (src/app.ts:42)

Looked for, not found in the repo:
- Code that signs staff in as a customer ("impersonate", "login as")
- Staff roles that see every tenant

Ask a person:
- A repo does not show: Whether the reason was true
- A repo does not show: Reading straight from the database
- What would show it: Approvals, the sessions with their times, and a sample of the log.

Content checked 2026-12-22.

## CTRL-TENANT-04 One tenant cannot use up everything

Gap seen in the repo

Gaps seen:
- The order export returns every row of the tenant, with no page size or limit in the query. (src/app.ts:18)
- The payments export returns every row of the tenant, with no page size or limit in the query. (src/app.ts:19)
- The database pool has no size or per-tenant connection cap set. (src/app.ts:6)
- The payments export handler has no limit and sends the full result as JSON. (src/exports/payments.ts:5)

Looked for, not found in the repo:
- Rate limits, and whether they count by tenant or by address
- Queues all tenants share with no fairness
- Page sizes, upload sizes and exports without a limit
- Calls to a paid API without a budget

Ask a person:
- A repo does not show: How much the system really bears
- A repo does not show: What the contracts promise
- What would show it: The limits, load tests, alerts, and approved exceptions.

Content checked 2026-12-22.

## CTRL-DATA-01 Know the data, and keep less of it

Gap seen in the repo

Gaps seen:
- The customer read selects name and city, and the repo states no purpose for them. (src/app.ts:16)
- The audit line writes the caller's socket address for every read and every refusal. (src/app.ts:38)

Seen:
- The audit record id is cut to 64 characters before it is logged. (src/app.ts:37)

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
- The database pool is created with no TLS or certificate settings, so encryption and host checks on the connection are not shown. (src/app.ts:6)
- The orders export returns the full set of rows as a plain JSON response, with no encryption or handling step shown. (src/exports/orders.ts:6)
- The payments export returns the full set of rows as a plain JSON response, with no encryption or handling step shown. (src/exports/payments.ts:6)

Looked for, not found in the repo:
- Connections with verification off ("verify=false", "sslmode=require", "rejectUnauthorized" set to false)
- Encryption settings in infrastructure code

Ask a person:
- A repo does not show: The key type each store really uses
- A repo does not show: Who may use or delete a key
- What would show it: The settings of the stores and TLS, the key policies, and the log of key use.

Content checked 2026-12-22.

## CTRL-DATA-03 Secrets from first to last day

Gap seen in the repo

Gaps seen:
- The pool is created once at module load with no arguments, so the connection secret is not read from a visible place and a changed one would need a restart. (src/app.ts:6)

Seen:
- The env file is listed in the ignore file, so git does not track it. (.gitignore:8)
- A session is refused once its expiry time has passed. (src/app.ts:58)
- The session token is looked up by its SHA-256 hash, so the raw value is not stored in the database. (src/app.ts:59)

Looked for, not found in the repo:
- Secrets in the code or its history
- Secrets as build arguments or printed in CI

Ask a person:
- A repo does not show: When a secret was last changed
- A repo does not show: Who can read the store
- What would show it: The list of secrets with their age, scan results, and the log of reads and changes.

Content checked 2026-12-22.

## CTRL-DATA-04 Keep it as long as needed, then really delete it

Gap seen in the repo

Gaps seen:
- The audit lines go to standard output with no retention period stated. (src/app.ts:38)
- Expired sessions are ignored on read, but nothing in the repo deletes them. (src/app.ts:58)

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
- The only sign-in credential the code reads is a session cookie. How it is issued, and with what factor, is not in the repo. (src/app.ts:55)
- The admin check looks only at the role on the session's membership. No second factor is checked anywhere in the repo. (src/app.ts:69)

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
- The role is read from a membership table in the database. The repo holds no list of who may do what, and no code that grants or removes a membership. (src/app.ts:58)
- Sessions are read but never ended from this code. Nothing in the repo deletes or revokes a session when a membership ends. (src/app.ts:58)

Seen:
- The role and tenant are read from the membership on every request, so a changed or removed membership takes effect on the next request. (src/app.ts:58)

Looked for, not found in the repo:
- Keys or names of people in deploy configs and authorized\_keys files
- Local accounts beside single sign-on

Ask a person:
- A repo does not show: Whether HR tells you in time
- A repo does not show: Accounts in systems outside single sign-on
- What would show it: People compared with accounts, requests, tickets of people who left with the times, and review decisions.

Content checked 2026-12-22.

## CTRL-IAM-03 Customers' sign-in and single sign-on

Gap seen in the repo

Gaps seen:
- Sessions are read but never ended from this code. There is no sign-out or server-side revocation in the repo. (src/app.ts:58)

Seen:
- A session is refused once its expiry time has passed. (src/app.ts:58)
- The session token is looked up by its SHA-256 hash, so the raw value is not stored in the database. (src/app.ts:59)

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
- One shared pool serves every read for admin and member alike. The database user it connects as is not set in the repo, so one identity may cover all roles. (src/app.ts:6)
- The admin right has no time limit or expiry in the check. It stays until the membership changes. (src/app.ts:69)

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
- The agent instructions import a rules file. That file has a title and no rules written in it, so no limit on data or models is stated. A text says so; nothing was seen to do it. (RULES.md:1)
- A repo does not show: The provider's terms for your account
- A repo does not show: Private accounts used for work
- A repo does not show: What customers agreed to
- What would show it: The list, the providers' terms as you read them, and the approvals.

Content checked 2026-12-22.

## CTRL-AI-02 What a model may look up

Not seen in the repo

Looked for, not found in the repo:
- Vector queries without a filter for the tenant
- Caches of answers without tenant and user in the key
- Memory that all users share
- Deletion that leaves the embeddings

Ask a person:
- A repo does not show: What is in the vector store now
- A repo does not show: What a provider's cache keeps
- What would show it: The design of the retrieval, where the right is checked, and tests with another tenant, a former user and a deleted document.

Content checked 2026-12-22.

## CTRL-AI-03 Agents and tools within limits

Seen in the repo

Seen:
- The database calls use fixed statements keyed by a name, not SQL built from input. (src/app.ts:15)
- The read function takes only a key of the fixed statements, typed as a union. (src/app.ts:24)

Looked for, not found in the repo:
- Tool definitions, and the rights of the key behind them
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

Ask a person:
- A repo does not show: When the provider retires a model
- A repo does not show: How people use it
- What would show it: The test set and results, the versions, what was measured in use, and a drill of going back.

Content checked 2026-12-22.

## CTRL-AI-05 MCP servers, connectors and their credentials

Gap seen in the repo

Gaps seen:
- The only token the server checks is the session token, looked up by hash and expiry. No audience check is made, because the server issues no tokens for another service. (src/app.ts:58)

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
- An agent with outside content, secrets and network at once
- A suite of hidden instructions in the tests

Ask a person:
- A repo does not show: What an attacker tries next: a clean run is never proof
- A repo does not show: Whether somebody reads the logs
- What would show it: Where outside content comes in, what the agent can do there, and the results of the test suite over time.

Content checked 2026-12-22.

## CTRL-DETECT-01 The log has what matters

Gap seen in the repo

Gaps seen:
- The record id is the caller's own value, written as given apart from the 64-character cut. (src/app.ts:37)
- Nothing logs reads of the log itself. The line goes straight to standard output with no reader or access record. (src/app.ts:38)
- A signed-in session lookup writes no line of its own. Only the admin wrapper writes a line, so a sign-in itself leaves no record in the repo. (src/app.ts:61)

Seen:
- One JSON line per event, with time, action, record, rows, outcome, user, tenant and the caller's address. (src/app.ts:38)
- Failed and refused admin calls are logged, as well as successful reads and exports. (src/app.ts:70)
- Each export and each read goes through the audit wrapper, which writes its line with the row count. (src/exports/orders.ts:5)

Looked for, not found in the repo:
- Exports, deletions and role changes with no log line

Ask a person:
- The log line is a single JSON object, and the comment says a line break in a value stays inside it. The file says: "One line for each event, as JSON: a line break in a value stays inside it.". That is the file's word, and this review does not show it. (src/app.ts:35)
- A repo does not show: Whether the log really arrives
- A repo does not show: What a proxy or the cloud logs beside it
- What would show it: The list of events, samples, and which part of the system logs which.

Content checked 2026-12-22.

## CTRL-DETECT-02 Logs nobody can quietly change

Gap seen in the repo

Gaps seen:
- Lines go only to standard output. The repo sets no separate store, lock or keep time for them. (src/app.ts:38)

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
- A refused admin call is written as a line and goes nowhere else. No alert is raised for it. (src/app.ts:70)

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
- All tenants' lines share one standard output stream. Nothing in the repo filters them by tenant for a customer's administrator. (src/app.ts:38)

Seen:
- Each line carries the tenant of the signed-in user, which a per-tenant filter could use. (src/app.ts:38)

Looked for, not found in the repo:
- An audit log page or API, and how it filters by tenant
- A limit on the export

Ask a person:
- A repo does not show: What customers were promised
- A repo does not show: Whether old events are really kept
- What would show it: What the page or API gives, its permission tests, and the text about how long.

Content checked 2026-12-22.

<!-- end of the report -->
