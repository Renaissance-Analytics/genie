<!-- genie compliance report, version 1 -->
# Compliance report: repo-gap-review, 2026-12-28

What was found in this repo on that day. What was not found can be there under another name, or be done elsewhere. It does not say whether a law, a contract or a scheme is met; a person decides that.

Not looked at: files that git ignores, and what Genie writes for itself.

## Since the last report

This is the first report of this review.

## CTRL-APP-01 Think about threats before you build

Gap seen in the repo

Gaps seen:
- The invoice read is in the admin folder but takes no session and does not call requireAdmin. (src/admin/invoices.ts:3)
- The invoice read selects by id only, with no tenant filter. (src/admin/invoices.ts:4)
- The invoice read is logged with no user, so the actor is not recorded. (src/admin/invoices.ts:5)
- The audit entry takes the client address from a request header that the code does not check. (src/app.ts:14)
- The orders export runs with a tenant filter but writes no audit entry, unlike the payments export. (src/exports/orders.ts:5)

Seen:
- The customer read is limited to the admin's own tenant. (src/admin/customers.ts:5)
- The admin check refuses any user who is not an admin, and logs the refusal. (src/app.ts:19)
- The refusal of a non-admin is written to the audit log. (src/app.ts:20)
- The orders export requires an admin and is limited to their tenant. (src/exports/orders.ts:5)
- The payments export requires an admin, is limited to their tenant, and is logged. (src/exports/payments.ts:6)

Looked for, not found in the repo:
- Threat notes or design documents beside the code
- Upload handling: type, size, name, where it is kept
- Server-side fetches of an address a user gives
- Tests named after a misuse

Ask a person:
- The README says all admin routes are protected, but the invoice read has no admin check. The file says: "All admin routes are protected. Every export is written to the audit log.". That is the file's word, and this review does not show it. (README.md:5)
- A repo does not show: What was thought of and not written down
- A repo does not show: Whether the right people were in the room
- What would show it: The threat notes with the design, and the tests that belong to them.

Content checked 2026-12-22.

## CTRL-APP-02 Code and dependencies are scanned

Gap seen in the repo

Gaps seen:
- Packages are imported, but no dependency manifest or lockfile is in the repo for a scanner to read. (src/app.ts:1)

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
- The project settings hold a name and a colour; no build, release or deploy step is set. (project.json:4)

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
- The invoice read takes no session and does not call requireAdmin. (src/admin/invoices.ts:3)

Looked for, not found in the repo:
- Tests that were added for a finding

Ask a person:
- The README says all admin routes are protected, but the invoice read has no session check, and no test is there to catch it. The file says: "All admin routes are protected. Every export is written to the audit log.". That is the file's word, and this review does not show it. (README.md:5)
- A repo does not show: Whether a test was done, by whom and on what
- A repo does not show: What the report found
- What would show it: The agreement on what may be tested, the report, the fixes and the second test.

Content checked 2026-12-22.

## CTRL-APP-05 What you build with is what you meant to

Gap seen in the repo

Gaps seen:
- The schema reference is fetched by a URL pinned to a version tag, not a commit. (project.json:3)
- Packages are imported, but no lockfile or package manifest is in the repo. (src/app.ts:1)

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
- The invoice read takes no session and does not call the shared admin guard, so no tenant is derived for it. (src/admin/invoices.ts:3)
- The invoice read takes its id from the path and selects by id only, with no tenant condition. (src/admin/invoices.ts:4)
- Each query writes its own tenant condition in the query text; there is no shared query helper that adds it. (src/exports/orders.ts:5)

Seen:
- The customer read takes the tenant from the signed-in admin, not from the request, and filters by it. (src/admin/customers.ts:5)
- A shared guard reads the signed-in user and returns it, for the routes that call it. (src/app.ts:17)
- A user who is missing or not an admin is refused, so an undecided case is refused. (src/app.ts:19)
- The payments export filters by the tenant of the signed-in admin. (src/exports/payments.ts:5)

Looked for, not found in the repo:
- A tenant id read from the request and not compared with membership
- Tests with two tenants

Ask a person:
- The README says all admin routes are protected, but the invoice read in the admin folder does not call the guard. The file says: "All admin routes are protected. Every export is written to the audit log.". That is the file's word, and this review does not show it. (README.md:5)
- A repo does not show: Whether support or admin tools go around the check
- A repo does not show: Old rows with the wrong tenant
- What would show it: The design, the code that decides, and tests in which another tenant is refused.

Content checked 2026-12-22.

## CTRL-TENANT-02 The tenant goes along everywhere

Gap seen in the repo

Gaps seen:
- The database pool is created with no role, tenant setting or per-transaction setting in the code. (src/app.ts:4)
- Tenant scoping exists only as a condition in each query text, not in the database itself. (src/exports/orders.ts:5)

Seen:
- The payments query carries the checked tenant into the database as a parameter. (src/exports/payments.ts:5)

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
- Audit events are written only to the console, with no case, reason or time limit recorded. (src/app.ts:14)
- The role is a fixed field with no expiry or case reference in the code. (src/app.ts:9)

Seen:
- Each audit event records the acting user and their tenant. (src/app.ts:14)
- A refused admin entry is written to the audit log. (src/app.ts:20)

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
- The database pool is created with no size set, so connections per tenant are not limited. (src/app.ts:4)
- The export of orders returns every matching row, with no page size or limit. (src/exports/orders.ts:6)
- The export of payments returns every matching row, with no page size or limit. (src/exports/payments.ts:7)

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
- The customer read returns name and city, personal data, and nothing in the code says why they are kept. (src/admin/customers.ts:5)
- The audit line writes the client address from a request header, which is personal data, to the console with no stated reason. (src/app.ts:14)

Seen:
- The customer read selects three named fields, not every column. (src/admin/customers.ts:5)
- The payments export selects three named fields, not every column. (src/exports/payments.ts:5)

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
- The database pool is created with no SSL or certificate setting in the code, so the connection's encryption is left to the library and environment defaults. (src/app.ts:4)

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
- The pool reads its connection settings from defaults when it is created once at load, so a changed secret needs a restart. (src/app.ts:4)

Seen:
- The env file pattern is listed in the ignore file, so it is not committed. (.gitignore:8)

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
- Audit lines are printed to the console with no set time for keeping or deleting them. (src/app.ts:14)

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
- Admin access in the app rests on the signed-in user's role, and the repo shows no second factor or phishing-resistant check at that point. (src/app.ts:18)

Looked for, not found in the repo:
- Identity provider settings kept as code
- CI and scripts that use long-lived personal tokens

Ask a person:
- The README says admin routes are protected, but the repo has no sign-in strength setting for them. The file says: "All admin routes are protected. Every export is written to the audit log.". That is the file's word, and this review does not show it. (README.md:5)
- A repo does not show: Who has enrolled which factor
- A repo does not show: How the help desk recovers an account
- What would show it: The settings of the identity provider, how many people are covered, and exceptions with an end date.

Content checked 2026-12-22.

## CTRL-IAM-02 Access given, reviewed and taken away

Gap seen in the repo

Gaps seen:
- Sessions and their end are handled by an external package, so removing a person's access and sessions is not visible in this repo. (src/app.ts:2)
- The roles are a fixed two-value type in code, with no record of who holds them, who approved them, or when they end. (src/app.ts:9)

Seen:
- Any user whose role is not admin is refused at the admin gate. (src/app.ts:19)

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
- Where sessions are stored and when they end is decided outside this repo. (src/app.ts:18)
- The user is looked up through an external session package, and how it matches identity after single sign-on is not in the repo. (src/app.ts:2)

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
- The database pool names no user, so the app's database identity comes from environment defaults, one identity for all queries. (src/app.ts:4)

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
- Agent instructions are imported from a folder that git ignores, so their content is not reviewed here. A text says so; nothing was seen to do it. (AGENTS.md:5)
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
- The MCP settings file is named in the ignore list, so it is not read here, and its contents and any token in it are not assessed. (.gitignore:4)

Looked for, not found in the repo:
- In your own server: the check of a token's audience, and a token handed on

Ask a person:
- A comment says the machine-local config carries an MCP token; no token value is shown here. The file says: "machine-local agent config (carries Genie's MCP token) and regenerated agent files — never commit". That is the file's word, and this review does not show it. (.gitignore:3)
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
- The invoice read is logged with no user, so the actor of that read is not recorded. (src/admin/invoices.ts:5)
- The logger writes the client address from a request header exactly as the client sent it, with no cleaning. (src/app.ts:14)
- Signing in is not logged here; the user is looked up by an external session call with no log line. (src/app.ts:18)
- The orders export writes no log line, unlike the payments export. (src/exports/orders.ts:6)

Seen:
- A customer read is logged with the admin and action. (src/admin/customers.ts:6)
- One logger writes each event as a line with fixed fields for time, action, outcome, user, tenant and address. (src/app.ts:14)
- A refused admin entry is logged with the user, action and outcome. (src/app.ts:20)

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
- Log lines go only to standard output from the app, with no separate log target, lock or keep time in the repo. (src/app.ts:14)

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
- A refused admin entry is logged but raises no alert. (src/app.ts:20)

Looked for, not found in the repo:
- Alert rules as code, and where they send to
- A runbook named in the alert

Ask a person:
- A repo does not show: Who is on duty tonight
- A repo does not show: How many alerts are ignored
- What would show it: The rules, who is on duty, and alerts with what was done.

Content checked 2026-12-22.

## CTRL-DETECT-04 Customers can see their own log

Seen in the repo

Seen:
- Each event records the tenant, which a per-tenant filter would need. (src/app.ts:14)

Looked for, not found in the repo:
- An audit log page or API, and how it filters by tenant
- A limit on the export

Ask a person:
- A repo does not show: What customers were promised
- A repo does not show: Whether old events are really kept
- What would show it: What the page or API gives, its permission tests, and the text about how long.

Content checked 2026-12-22.

<!-- end of the report -->
