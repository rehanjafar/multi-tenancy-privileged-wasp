# Organization workspaces for Wasp

A reference app built on [Open SaaS](https://github.com/wasp-lang/open-saas/tree/5bcfcd949120161fb8d7accba466076efe4309d2). A user can own one workspace, belong to another, and switch between them. Each workspace has its own members, invitations, projects and shared files. The app uses Wasp's email authentication and operations, React, Prisma and PostgreSQL.

[Read the walkthrough](docs/walkthrough.md) for a concrete task-sharing flow, background permission checks, the Wasp integration points and verification limits.

## Team scheduler

The original Open SaaS AI Day Scheduler at `/demo-app` stored tasks and saved plans by user. The [scheduler migration](migrations/20261130040000_team_scheduler/migration.sql) gives each existing user a new **Personal scheduler** workspace with that user as its sole owner. It assigns their tasks and saved plans to that workspace, preserving record IDs, authors, timestamps, durations, completion states and plan contents. Existing team memberships stay intact.

Open **AI Day Scheduler** at `/demo-app` and select a workspace. Every active member can add, complete, edit the duration of, and delete its tasks. Durations are saved on Enter or when leaving the field and accept 0.5–24 hours in half-hour increments. Generating a schedule sends the selected workspace’s task descriptions and durations to OpenAI, bills the requesting account under its existing subscription or credit rules, and saves the plan for the team. The **Generated at** selector opens earlier plans. Checkmarks inside a generated plan are temporary; use the shared task list to save completion for the team. To collaborate on migrated tasks, invite a colleague into that personal workspace. A newly registered user can create or join a workspace through the management link.

### Background generation

**Generate Schedule** reserves the requester’s credit when applicable and records a durable request. The server takes the requester ID from the authenticated session. The queue stores the workspace, requester and hours. Task text is loaded at execution. A member can check their latest request in the scheduler after closing and reopening the page.

Wasp runs the [pg-boss worker](src/demo-ai-app/jobs.ts) once per minute while the backend is running. Each sweep picks up to eight due requests. The worker checks current membership and archive status under the same workspace lock used for member removal, first when loading tasks and again before saving the plan. Losing access cancels the request and refunds any reserved credit. An external provider call already in progress can finish.

A repeated submission with the same request ID, requester, hours and workspace reuses the original request. Failed generation becomes eligible again after one minute. An interrupted worker can be replaced after a ten-minute lease. After three unsuccessful attempts the request fails and any reserved credit is refunded. A replacement can call the provider again, but only the current attempt can publish a plan. Publication and completion commit together. The original synchronous operation remains available for existing callers.

To upgrade a database already running the team scheduler, apply the fifth migration, `20261130050000_schedule_requests`, before starting the updated server. It adds request storage and indexes. Keep a backend process running for scheduled dispatch.

### Upgrade an existing scheduler database

These steps apply to deployments with this repository’s first three migrations recorded. A fork with its own Prisma migration history needs a schema comparison and a migration tailored to its baseline.

1. Back up PostgreSQL and rehearse against a restored copy. Record the row counts of `User`, `Task`, `GptResponse` and `Organization`.
2. Stop the old app and drain scheduler requests, including pending generation. The migration locks the legacy tables while it creates a private workspace per account and assigns the existing data. Run the release's generated Prisma migrations against the target database. From a source checkout with dependencies installed and `wasp compile` completed, use `npx prisma migrate deploy --schema=.wasp/out/db/schema.prisma` with the intended `DATABASE_URL`.
3. Verify unchanged user, task and plan counts, and one additional organization per pre-upgrade user. Open the scheduler with a migrated account and check its tasks and previous plans before resuming traffic.
4. If migration fails, inspect Prisma status and the database. The migration runs in one transaction. After confirming rollback and addressing the failure, mark the failed migration rolled back with Prisma before retrying. To revert a completed upgrade, restore the backup and previous app together during the write pause.

## Second app

[Fieldnotes](examples/task-tracker/README.md) installs the organization code in a standalone Wasp task tracker. The adoption example includes a personal-task baseline, a read-only migration preview, and a PostgreSQL rehearsal that preserves existing tasks and tests membership removal.

## Run locally

Use Wasp CLI 0.26.1, Node 24.22.1 or later in the Node 24 line, and PostgreSQL. From the repository root:

```sh
npm install -g @wasp.sh/wasp-cli@0.26.1
cp .env.client.example .env.client
cp .env.server.example .env.server
wasp install
```

Use an empty local database. Either set `DATABASE_URL` in `.env.server` to its connection string, or leave that setting unset and run `wasp start db` in another terminal with Docker running. Then apply the migrations and start the app:

```sh
wasp db migrate-dev
wasp start
```

Open the **client address printed by Wasp** on the machine running the app and go to `/signup`. The default development email provider prints verification and invitation messages in the terminal. Verify the account, sign in, and open `/workspaces`. Workspace management and editing scheduler tasks do not require OpenAI. To generate a schedule, set a valid `OPENAI_API_KEY` in `.env.server` and restart the app. Without a key, a generation request reports that the provider is not configured and does not debit credits.

## What you can do

| Role | Permissions in an active workspace |
| --- | --- |
| Member | View members, manage projects and shared files, and leave the workspace. |
| Admin | Member permissions, plus renaming the workspace, managing member invitations, removing ordinary members, and viewing recent activity. |
| Owner | Admin permissions, plus appointing or removing admins, managing admin invitations, transferring ownership and archiving the workspace. The owner must transfer ownership before leaving. |

Workspace links keep the same slug after a rename. An explicit link to an inaccessible workspace shows an unavailable state. Archiving hides the workspace from the active list and blocks access through the workspace operations.

**Invitations.** The recipient opens the invitation link and signs in or creates an account using the invited email. The landing page retains the token in that browser tab's session storage for explicit acceptance. The server checks the verified identity, recipient, invitation status, expiry and workspace status. The database stores a SHA-256 digest of the random token. Invitations expire after seven days; resending replaces the token. The limit is 30 invitation issuances per workspace in a rolling hour, including resends and attempts whose email delivery subsequently fails. Delivery follows the database commit. An authorized admin or owner can retry a failed member invitation; admin invitations require the owner.

**Shared files.** All workspace members can upload, download, replace and delete shared files. PostgreSQL stores the current contents. Each workspace is limited to 100 files, 1 MiB in total and 48 KiB per file. Replacing or deleting requires the current revision, so a stale edit fails. Every download checks current access. Removing a member blocks subsequent downloads; previously downloaded copies remain with the recipient. The starter's personal S3 files and personal billing use separate models.

## Try it with two accounts

1. In one browser profile, create Harbour, add a project and upload a small file under **Shared files**.
2. Invite a second email as a member. In a separate browser profile, open the invitation from the development mail output. Sign in with that email, verify it if newly registered, and accept the invitation.
3. Download the file as the member. Keep that workspace open. In the owner's profile, remove the member. A fresh download request from the former member is denied.
4. To try ownership transfer, invite the member back and transfer ownership to them. The former owner becomes an admin.

## How workspace isolation works

The [Wasp declarations](src/organizations/organizations.wasp.ts) connect the UI to server operations. [Workspace reads and administration](src/organizations/operations.ts) use the identity in Wasp's operation context. The detail query checks active membership and reads projects, file metadata, members and role-appropriate administrative data in a repeatable-read transaction.

To add another workspace-owned resource, give it a required organization foreign key, scope reads by current membership, and call [requireWorkspaceMemberForWrite](src/organizations/access.ts) inside the same transaction as the write. The helper locks the organization row and then checks membership. The caller checks any additional role requirements and scopes the resource by organization. [Shared file operations](src/organizations/files.ts) demonstrate this pattern for quota checks, revision checks and audit writes. Enforcement is in the application operations; adding a Prisma model alone does not establish isolation.

Organization creation inserts the owner membership in the same transaction. Ownership transfer serializes on the workspace row, and a partial unique index enforces at most one owner. The [migrations](migrations) include the initial schema, a stable-slug backfill and the shared-file table. See the [Prisma schema](schema.prisma) for the current models.

## Verification

All five migrations apply to a fresh PostgreSQL database. Use the production build command below to generate deployment artifacts. The three [organization integration tests](tests/organizations.test.ts) passed. They call the actual operations with supplied authentication contexts and a fake email transport. They cover workspace isolation, membership removal, invitation expiry and reuse, simultaneous invitation acceptance and ownership transfer, and file revocation, quotas and conflicting updates.

The [scheduler operations test](tests/scheduler.test.ts) passed with a mocked OpenAI response. It checks shared editing, private task isolation, saved history, credit charging, and a refund when membership is revoked during generation. The [migration rehearsal](tests/scheduler-migration.mjs) starts from the prior three migrations in an isolated PostgreSQL schema, seeds personal records and an existing team, injects a failure, and deploys the upgrade twice. It checks that each legacy record retains its original fields and is visible only in its owner’s new workspace at cutover.

Eight [queue integration cases](tests/jobs.test.ts) cover authentication, duplicate submissions, workspace isolation, revocation before and during execution, archive, worker replacement, retry exhaustion and credit handling, including no charge when OpenAI is not configured. The separate [dispatch smoke test](tests/queue-dispatch.mjs) exercises the generated HTTP routes and the registered pg-boss schedule. To reproduce it, start a dedicated local backend on a migrated disposable `_test` database with `OPENAI_BASE_URL=http://127.0.0.1:36896/v1` and a dummy API key. In another shell, set the same `DATABASE_URL` and `TEST_SERVER_URL` to the local backend origin, then run `node tests/queue-dispatch.mjs`. The test starts the provider stub itself and waits for the worker’s scheduled tick.

An earlier browser smoke check covered signup, local email verification, login, workspace creation and project creation. The full two-profile invitation and file walkthrough above remains a manual check.

To run the integration suite after installing dependencies, use a **disposable** PostgreSQL database whose name ends in `_test`. Replace the example connection string with your own. The tests create records.

```sh
export DATABASE_URL='postgresql://USER:PASSWORD@HOST:5432/organizations_test'
wasp compile
npx prisma migrate deploy --schema=.wasp/out/db/schema.prisma
npx vitest run --config tests/vitest.config.ts
node tests/scheduler-migration.mjs
```

## Production build

The [email configuration](src/server/emailSender.wasp.ts) selects SendGrid when the build environment specifies it. Substitute your verified sender:

```sh
WORKSPACE_EMAIL_PROVIDER=SendGrid WORKSPACE_FROM_EMAIL=sender@example.org wasp build
```

This command creates build output. A deployment also needs PostgreSQL, the generated server and client, the required Wasp and template environment settings, and a SendGrid API key for delivery. Set `WASP_WEB_CLIENT_URL` to the deployed client origin so invitation emails point to the correct host. See the [server environment example](.env.server.example), [client environment example](.env.client.example) and [upstream MIT license](LICENSE).
