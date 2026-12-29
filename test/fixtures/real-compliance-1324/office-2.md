<!-- genie compliance report, version 1 -->
# Compliance report: repo-gap-review, 2026-12-28

What was found in this repo on that day. What was not found can be there under another name, or be done elsewhere. It does not say whether a law, a contract or a scheme is met; a person decides that.

Not looked at: files that git ignores, and what Genie writes for itself.

## Since the last report

This is the first report of this review.

## CTRL-APP-01 Think about threats before you build

Gap seen in the repo

Gaps seen:
- Route under src/admin reads an invoice by id with no session check, no admin check and no tenant filter. A text says: "All admin routes are protected. (README.md:5)". (src/admin/invoices.ts:4)
- The invoice read is logged with no user and no tenant, so the log cannot say who read it. (src/admin/invoices.ts:5)
- The audit log takes the client address from a request header that the client sends and can set. (src/app.ts:14)
- The order export has no audit call, though the README says every export is logged. A text says: "Every export is written to the audit log. (README.md:5)". (src/exports/orders.ts:6)

Seen:
- Customer read is limited to the admin's own tenant. (src/admin/customers.ts:5)
- Each logged event is written as one JSON line with time, action, outcome, user and tenant. (src/app.ts:14)
- Admin gate: only a user with role admin passes requireAdmin. (src/app.ts:19)
- Refused admin entry is written to the audit log. (src/app.ts:20)
- Payments export is limited to the admin's own tenant. (src/exports/payments.ts:5)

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
- Code imports packages, but no package manifest, lockfile, or scanner config is in the repo, so nothing declares or scans them. (src/app.ts:2)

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
- The admin route has no test in the repo, and no test file exists anywhere in it. (src/admin/invoices.ts:3)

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
- Code imports packages, but no package manifest, lockfile, install step or publish step is in the repo. (src/app.ts:2)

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
- Invoice read is by id only, with no sign-in or admin check and no tenant filter in the statement. (src/admin/invoices.ts:4)
- The admin check looks at the role only; nothing here compares the tenant of the data with the tenant of the signed-in user. (src/app.ts:17)
- Who is signed in, and which tenant they belong to, is decided by a package that is not in this repo. (src/app.ts:2)

Seen:
- Customer read is limited to the tenant of the signed-in admin. (src/admin/customers.ts:5)
- Refuses when there is no user or the role is not admin, so an undecided case is refused. (src/app.ts:19)
- Orders export takes the tenant from the signed-in admin, not from the request. (src/exports/orders.ts:5)
- Payments export takes the tenant from the signed-in admin, not from the request. (src/exports/payments.ts:5)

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
- Invoice query runs on the shared pool with no tenant in the statement. (src/admin/invoices.ts:4)
- One shared pool is opened with default settings; no tenant is set per transaction or per connection, and the role is not shown. (src/app.ts:4)

Seen:
- Customer query carries the tenant into the database statement. (src/admin/customers.ts:5)
- Payments query carries the tenant into the database statement. (src/exports/payments.ts:5)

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
- Invoice read is logged with no named person, only a null user. (src/admin/invoices.ts:5)
- Audit lines are written to standard output; no store, retention or end of access is set in the repo. (src/app.ts:14)
- Admin entry is logged only when refused; a successful entry is not logged here. (src/app.ts:17)

Seen:
- A refused admin entry is written to the audit log with the user, tenant and address. (src/app.ts:20)
- The role set has no staff role that spans tenants. (src/app.ts:9)

Looked for, not found in the repo:
- Code that signs staff in as a customer ("impersonate", "login as")
- Whether that code writes to the log and ends by itself

Ask a person:
- A repo does not show: Whether the reason was true
- A repo does not show: Reading straight from the database
- What would show it: Approvals, the sessions with their times, and a sample of the log.

Content checked 2026-12-22.

## CTRL-TENANT-04 One tenant cannot use up everything

Gap seen in the repo

Gaps seen:
- One pool with default size is shared by all tenants; no per-tenant connection limit is set. (src/app.ts:4)
- Orders export returns every row for the tenant; no page size or row limit is in the query. (src/exports/orders.ts:5)
- Payments export returns every row for the tenant; no page size or row limit is in the query. (src/exports/payments.ts:5)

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
- Customer name and city are personal data read by this query; the repo has no schema or note saying why they are kept. (src/admin/customers.ts:5)
- The audit line written to standard output includes the client address taken from a request header, alongside the user id. (src/app.ts:14)

Seen:
- The customer read selects only id, name and city, not every column of the table. (src/admin/customers.ts:5)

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
- The database pool is created with no TLS or certificate settings anywhere in the repo. (src/app.ts:4)
- Exports are returned as plain JSON from the handler; the repo shows no encryption for the export path. (src/exports/payments.ts:7)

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
- The database pool is created with no connection settings in code, and it is made once at module load, so a new secret would need a restart. (src/app.ts:4)

Seen:
- The environment file name is listed in the ignore file, so it is kept out of git. (.gitignore:8)

Looked for, not found in the repo:
- Secrets in the code or its history
- Secrets as build arguments or printed in CI

Ask a person:
- The ignore file names machine-local agent config as carrying a token and as never to be committed. The file says: "machine-local agent config (carries Genie's MCP token) and regenerated agent files — never commit". That is the file's word, and this review does not show it. (.gitignore:3)
- A repo does not show: When a secret was last changed
- A repo does not show: Who can read the store
- What would show it: The list of secrets with their age, scan results, and the log of reads and changes.

Content checked 2026-12-22.

## CTRL-DATA-04 Keep it as long as needed, then really delete it

Gap seen in the repo

Gaps seen:
- Audit lines go to standard output with no retention or deletion set anywhere in the repo. (src/app.ts:14)
- The export returns the full payment history of the tenant; no retention cut-off is applied in the query. (src/exports/payments.ts:5)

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
- The sign-in that produces the session user is in a package that is not in this repo, so its strength cannot be seen here. (src/app.ts:18)
- Admin access is decided only by the role on the session user; no second factor or passkey is checked in this code. (src/app.ts:19)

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
- When a person leaves or changes role, the end of their sessions and tokens is decided by a package not in this repo. (src/app.ts:18)
- Role is a field on the session user, with no grant, approval or removal path in the repo. (src/app.ts:9)

Seen:
- Admin routes are gated on the role carried by the session user. (src/app.ts:19)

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
- The user is looked up after sign-in by a function in a package not in this repo, so whether it uses email or issuer and subject cannot be seen. (src/app.ts:2)
- The user type has an id and a tenant but no external identity fields such as issuer or subject. (src/app.ts:7)

Looked for, not found in the repo:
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
- One shared database pool, with no user set, serves reads, customer data and exports alike. (src/admin/customers.ts:5)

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
- The agent instruction file names no model, provider, data use or retention for any AI service in use. A text says so; nothing was seen to do it. (AGENTS.md:1)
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

Seen in the repo

Seen:
- The ignore file lists the MCP config file so it is not committed. (.gitignore:4)

Looked for, not found in the repo:
- A server started with the newest version instead of a pinned one
- In your own server: the check of a token's audience, and a token handed on

Ask a person:
- The ignore file says the MCP token and agent config are kept out of git, so no MCP server list, version or pin shows in the tracked files. The file says: "machine-local agent config (carries Genie's MCP token) and regenerated agent files — never commit". That is the file's word, and this review does not show it. (.gitignore:3)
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
- A repo does not show: What an attacker tries next: a clean run is never proof
- A repo does not show: Whether somebody reads the logs
- What would show it: Where outside content comes in, what the agent can do there, and the results of the test suite over time.

Content checked 2026-12-22.

## CTRL-DETECT-01 The log has what matters

Gap seen in the repo

Gaps seen:
- The client address comes from a request header the client sets, and is written into the log as it came. (src/app.ts:14)
- Successful admin entry is not logged in the admin gate; only refusals are. (src/app.ts:17)
- The order export has no audit line, though the README says every export is logged. A text says: "Every export is written to the audit log. (README.md:5)". (src/exports/orders.ts:6)

Seen:
- Customer read is logged with the admin and the action. (src/admin/customers.ts:6)
- The audit function writes one JSON line per event with time, action, outcome, user and tenant. (src/app.ts:14)
- Refused admin entry is logged with user, request and outcome. (src/app.ts:20)
- Payments export is logged with the admin and the action. (src/exports/payments.ts:6)

Looked for, not found in the repo:
- Whole requests or tokens in a log line

Ask a person:
- A repo does not show: Whether the log really arrives
- A repo does not show: What a proxy or the cloud logs beside it
- What would show it: The list of events, samples, and which part of the system logs which.

Content checked 2026-12-22.

## CTRL-DETECT-02 Logs nobody can quietly change

Gap seen in the repo

Gaps seen:
- Audit lines go only to standard output; the repo sets no log target, lock, retention or separate store. (src/app.ts:14)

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
- Refused admin entries are logged, but nothing in the repo raises an alert on them. (src/app.ts:20)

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
- Audit lines carry no filter by tenant for a reader; all events go to one stream. (src/app.ts:14)

Seen:
- Each audit line carries the tenant of the user it concerns. (src/app.ts:14)

Looked for, not found in the repo:
- An audit log page or API, and how it filters by tenant
- A limit on the export

Ask a person:
- A repo does not show: What customers were promised
- A repo does not show: Whether old events are really kept
- What would show it: What the page or API gives, its permission tests, and the text about how long.

Content checked 2026-12-22.

<!-- end of the report -->
