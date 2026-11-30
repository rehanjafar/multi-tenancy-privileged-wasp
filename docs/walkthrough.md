# Workspace prototype walkthrough

This project explores adding teams to a Wasp application. It was developed with AI assistance. It has been exercised with test accounts and disposable PostgreSQL databases. There are no customer migrations or production usage results.

## Follow one shared task

An account signs in using Wasp email authentication. In **Workspaces**, it creates a workspace and invites a second verified email. The second account accepts the invitation and opens the same workspace in **AI Day Scheduler**.

Create a task in one account. The other member can read it, mark it complete, change its duration or delete it. The task retains its original author. A third account without membership cannot edit that task.

Remove the second member from the workspace. Their next server operation must check current membership. A page that was already open can still contain information previously delivered to that browser.

The integration tests in [scheduler.test.ts](../tests/scheduler.test.ts) exercise the actual task operations against PostgreSQL. Their authentication contexts are supplied by the tests.

## Follow one background request

Click **Generate Schedule**. The Wasp action takes the requester ID from the authenticated context, checks membership, reserves a credit if required and saves a durable request. It records the workspace, hours and requester. It stores no task text in the queue.

The Wasp pg-boss job runs once per minute. It claims due requests, checks current membership and loads tasks from the specified workspace. After the external provider returns, it checks membership again before publishing. Removing the requester during generation causes cancellation and a refund of any reserved credit. A call already sent to the external provider can finish.

A request ID makes resubmission safe. Worker attempt numbers stop a worker with an expired lease from publishing over a replacement. Only the current attempt can save a result. Refunds and terminal state changes commit together.

The relevant code is in [jobs.ts](../src/demo-ai-app/jobs.ts), with declarations in [demo-ai-app.wasp.ts](../src/demo-ai-app/demo-ai-app.wasp.ts). [jobs.test.ts](../tests/jobs.test.ts) covers revocation, retries, concurrency and credit handling.

## What Wasp provides

| Wasp supplies | This application implements |
| --- | --- |
| Email authentication and the operation's authenticated context | Workspace memberships, invitations and owner/admin/member rules |
| Declared client queries and actions | Resource queries scoped by workspace and membership |
| Prisma integration | Organization models and data migrations |
| Scheduled pg-boss execution | Durable request state, leases, retries and credit accounting |
| Query invalidation for declared entities | Polling for updates made by a background worker |

The write guard in [access.ts](../src/organizations/access.ts) locks the workspace row before checking membership. Membership administration and protected writes use the same lock. Individual operations must also scope resource IDs to the workspace. Using a Prisma model alone does not enforce tenant isolation.

## Evidence and limits

The root app's integration suite checks membership, invitation lifecycle, ownership transfer, shared files, scheduler isolation and background requests. The scheduler migration rehearsal seeds old personal records and an existing team, injects a SQL failure, then deploys the successful upgrade twice. The root and Fieldnotes production builds have been checked separately.

[Fieldnotes](../examples/task-tracker/README.md) is a second app created in this repository. It vendors the same eight organization files and has its own task operations and migrations. Installation is manual. Its adoption test starts with personal tasks, installs organizations and tests collaboration and removal.

[The GitHub workflow](../.github/workflows/verify.yml) runs production builds and PostgreSQL integration tests separately for both apps. For the scheduler it also runs the migration rehearsal. The authenticated HTTP/pg-boss [dispatch smoke test](../tests/queue-dispatch.mjs) is a separate local test requiring a backend and provider stub. The workflow does not exercise browser interactions or live email and AI providers.

## Questions for the Wasp team

- Do users frequently need help turning personal Open SaaS data into shared workspace data? What is the hardest part of those requests?
- Would a maintained Open SaaS example or an adoption guide be a useful way to address that need?
