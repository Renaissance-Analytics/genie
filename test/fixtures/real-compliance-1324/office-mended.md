<!-- genie compliance report, version 1 -->
# Compliance report: repo-gap-review, 2026-12-28

What was found in this repo on that day. What was not found can be there under another name, or be done elsewhere. It does not say whether a law, a contract or a scheme is met; a person decides that.

Not looked at: files that git ignores, and what Genie writes for itself.

## Since the last report

This is the first report of this review.

## CTRL-APP-01 Think about threats before you build

Gap seen in the repo

Gaps seen:
- The id from the caller goes straight to the query; the handler does not check its format or length. (src/admin/customers.ts:3)
- Same as customers: the invoice id from the caller is passed on without a format check. (src/admin/invoices.ts:3)
- Same as payments: the orders export returns every row of the tenant with no cap or window. (src/exports/orders.ts:5)
- Export handlers return every row of the tenant for that table, with no row cap, date window or pagination. (src/exports/payments.ts:5)

Seen:
- Every tenant query takes the tenant from the signed-in user, not from the request. (src/app.ts:24)
- The record id in the audit line is cut to 64 characters. (src/app.ts:37)
- The audit line is written as one JSON object per event with time, action, user, tenant and the caller's address. (src/app.ts:38)
- The session lookup accepts only unexpired sessions and takes the user's tenant and role from the membership. (src/app.ts:58)
- The session token is read from the cookie and matched by its SHA-256 hash, not stored or compared as plain text. (src/app.ts:59)
- A failed session lookup is also written to the audit line. (src/app.ts:66)
- Admin check: anything other than the admin role is refused with a 403. (src/app.ts:69)
- Each refusal is written to the audit line. (src/app.ts:70)
- Each export handler calls the admin check before it reads the data. (src/exports/payments.ts:4)

Looked for, not found in the repo:
- Threat notes or design documents beside the code
- Upload handling: type, size, name, where it is kept
- Server-side fetches of an address a user gives
- Tests named after a misuse

Ask a person:
- The README claims that all admin routes are protected. The repo has no route table or server entry that shows which handlers are mounted, so this claim is not shown here. The file says: "All admin routes are protected.". That is the file's word, and this review does not show it. (README.md:5)
- A repo does not show: What was thought of and not written down
- A repo does not show: Whether the right people were in the room
- What would show it: The threat notes with the design, and the tests that belong to them.

Content checked 2026-12-22.

## CTRL-APP-02 Code and dependencies are scanned

Gap seen in the repo

Gaps seen:
- The code imports the pg package, but the repo has no package manifest or lockfile, so there is no dependency list to scan or update. (src/app.ts:3)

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
- A repo does not show: The branch rules, unless they are kept as code
- A repo does not show: Who can deploy past the pipeline
- What would show it: The branch rules, reviews, build logs, and the list of releases with their commits.

Content checked 2026-12-22.

## CTRL-APP-04 Testing by somebody from outside

Gap seen in the repo

Gaps seen:
- The tenant wall is a filter written into each query string. No test in the repo checks that a query stays inside its tenant. (src/app.ts:17)

Seen:
- The tenant wall is applied in code: every read path passes the signed-in user's tenant to the query. (src/app.ts:24)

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
- The code imports the pg package, but no lockfile pins its version and no CI step installs from a lock. (src/app.ts:3)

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
- The by-id admin reads also call the check inside each handler, so the check is repeated per route. (src/admin/customers.ts:4)
- The admin check is called inside each export handler, not in one shared route guard. A new handler that leaves out the call would not be caught by anything in the repo. (src/exports/orders.ts:4)

Seen:
- Every by-id query includes the tenant as well as the id. (src/app.ts:16)
- The tenant for every read is the signed-in user's tenant, passed into the query. (src/app.ts:24)
- The tenant is taken from the signed-in user's membership in the session lookup, not from the request. (src/app.ts:58)
- One shared guard checks the session and the admin role, and refuses when there is no user or the role is not admin. (src/app.ts:69)
- The refusal is a 403 thrown from the shared guard. (src/app.ts:71)

Looked for, not found in the repo:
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
- The tenant wall is only the tenant\_id filter written into the SQL text. Nothing in the database enforces it. (src/app.ts:18)
- The database pool is created with no settings in the repo. The role it connects as, and any row-level policy or tenant setting per transaction, are not shown here. (src/app.ts:6)

Seen:
- The tenant is passed as a query parameter on each call, not stored on the shared pool. (src/app.ts:24)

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
- The audit line for each read records the user, tenant and action. It has no field for a case, a reason, or an end time on access. (src/app.ts:38)

Seen:
- The role type has only admin and member, and both are used within one tenant. (src/app.ts:11)
- Each read and each refusal is written to the audit line with the user and tenant. (src/app.ts:49)

Looked for, not found in the repo:
- Code that signs staff in as a customer ("impersonate", "login as")

Ask a person:
- A repo does not show: Whether the reason was true
- A repo does not show: Reading straight from the database
- What would show it: Approvals, the sessions with their times, and a sample of the log.

Content checked 2026-12-22.

## CTRL-TENANT-04 One tenant cannot use up everything

Gap seen in the repo

Gaps seen:
- The payments query has no LIMIT clause. (src/app.ts:19)
- The orders export returns every order row of the tenant with no limit or page size. (src/exports/orders.ts:5)
- The payments export returns every payment row of the tenant. There is no limit or page size. (src/exports/payments.ts:5)

Seen:
- Each read counts the rows it returned and writes the count to the audit line. This records volume but does not limit it. (src/app.ts:46)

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
- The customer handler returns the whole result row to the caller, with no field list of its own. (src/admin/customers.ts:6)
- The customer query returns the customer's name and city. The repo does not mark these fields as personal data or say why they are kept. (src/app.ts:16)
- The audit line writes the caller's network address for every read and refusal. The repo does not say how long these lines are kept. (src/app.ts:38)

Seen:
- The customer query selects three named columns, not the whole table row. (src/app.ts:16)
- The audit line cuts the record id to 64 characters before writing it. (src/app.ts:37)
- The audit line writes user and tenant ids, not names or other personal fields. (src/app.ts:38)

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
- The audit line keeps the caller's address in plain text in the log output. (src/app.ts:38)
- The database pool is created with no options, so the repo does not set any TLS or certificate check for the connection to the database. (src/app.ts:6)

Seen:
- The session token is not stored: only its SHA-256 hash is used to look it up. (src/app.ts:59)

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
- The pool is built once when the module loads. A changed database secret is not read again until the process restarts. (src/app.ts:6)

Seen:
- The env file pattern is ignored by git. (.gitignore:8)
- The repo has no connection string or password in code; the pool is created with no options. (src/app.ts:6)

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
- Expired sessions are only skipped at lookup. Nothing in the repo deletes them. (src/app.ts:58)

Seen:
- A session is accepted only until its expiry time, checked on every lookup. (src/app.ts:58)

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
- The admin check trusts the session cookie alone. The repo has no second factor and no sign-in code that asks for one. (src/app.ts:55)
- The admin gate decides by role only, after the session lookup. Nothing here asks for a second factor before an admin reads customer data. (src/app.ts:69)

Looked for, not found in the repo:
- Identity provider settings kept as code
- CI and scripts that use long-lived personal tokens
- An admin sign-in in the app with no second factor

Ask a person:
- A repo does not show: Who has enrolled which factor
- A repo does not show: How the help desk recovers an account
- What would show it: The settings of the identity provider, how many people are covered, and exceptions with an end date.

Content checked 2026-12-22.

## CTRL-IAM-02 Access given, reviewed and taken away

Gap seen in the repo

Gaps seen:
- Nothing in the repo ends a session or removes a membership before the session expiry. Access is cut only when the row is changed outside this code. (src/app.ts:58)

Seen:
- The roles are defined in one type in code: admin and member. (src/app.ts:11)
- Access is read from the membership on every request, so removing a membership takes effect on the next request. (src/app.ts:58)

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
- The repo does not set how long a session lasts. The expiry value is written in the database, not in code. (src/app.ts:58)

Seen:
- A user is found from the session token's hash, not from an email address. (src/app.ts:58)
- The session token is stored only as a SHA-256 hash, and sessions are checked against their expiry. (src/app.ts:59)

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
- One shared database pool, with no separate role, serves the session lookup and every export and read in the app. (src/app.ts:6)

Seen:
- Customer, invoice, order and payment reads are behind the admin check, which is separate from the member reads of the same tenant. (src/app.ts:64)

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
- The agent instruction files are tracked in git. What they import from git-ignored paths is not read here. A text says so; nothing was seen to do it. (AGENTS.md:1)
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
- A model named "latest"
- An evaluation step in CI with a threshold
- A setting to go back

Ask a person:
- The agent instruction files are tracked in git, so changes to them have a history. The imported files are not read here. A text says so; nothing was seen to do it. (CLAUDE.md:1)
- A repo does not show: When the provider retires a model
- A repo does not show: How people use it
- What would show it: The test set and results, the versions, what was measured in use, and a drill of going back.

Content checked 2026-12-22.

## CTRL-AI-05 MCP servers, connectors and their credentials

Gap seen in the repo

Gaps seen:
- The app's own check accepts any session cookie that matches a stored hash. It does not check which service or purpose the token was issued for. (src/app.ts:55)

Looked for, not found in the repo:
- In your own server: the check of a token's audience, and a token handed on

Ask a person:
- A repo does not show: Servers people added on their own machines
- A repo does not show: What a remote server does with what it gets
- What would show it: The list, the rights, the differences between tool definitions, and the consents.

Content checked 2026-12-22.

## CTRL-AI-06 Hidden instructions (prompt injection)

Seen in the repo

Seen:
- The handlers return JSON with the JSON content type, not HTML or markdown. (src/exports/payments.ts:6)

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
- The record id from the caller is kept up to 64 characters and written to the log without any check of its content. (src/app.ts:37)
- A successful session lookup writes no log line. The admin check logs only refusals and failed lookups. (src/app.ts:66)

Seen:
- The audit line carries no token, cookie or request body, only the fixed fields. (src/app.ts:38)
- Reads are logged through one helper, including the row count and the failure case. (src/app.ts:49)
- Refusals of non-admin users are logged with the user and action. (src/app.ts:70)

Looked for, not found in the repo:
- Exports, deletions and role changes with no log line

Ask a person:
- One log line is written as JSON for each event, with fixed fields: time, action, record, rows, outcome, user, tenant and address. The file says: "One line for each event, as JSON: a line break in a value stays inside it.". That is the file's word, and this review does not show it. (src/app.ts:38)
- A repo does not show: Whether the log really arrives
- A repo does not show: What a proxy or the cloud logs beside it
- What would show it: The list of events, samples, and which part of the system logs which.

Content checked 2026-12-22.

## CTRL-DETECT-02 Logs nobody can quietly change

Gap seen in the repo

Gaps seen:
- The audit lines are written only to the console. Nothing in the repo keeps them in a separate place, sets a retention or makes them unchangeable. (src/app.ts:38)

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
- Refusals and failed lookups are written as log lines, but no rule in the repo reads them or sends an alert. (src/app.ts:70)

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
- No reader or export of audit events exists in the repo, so a tenant's administrators have no path to their own events here. (src/app.ts:38)

Looked for, not found in the repo:
- An audit log page or API, and how it filters by tenant
- A limit on the export

Ask a person:
- A repo does not show: What customers were promised
- A repo does not show: Whether old events are really kept
- What would show it: What the page or API gives, its permission tests, and the text about how long.

Content checked 2026-12-22.

<!-- end of the report -->
