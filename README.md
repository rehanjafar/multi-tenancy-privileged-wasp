# Organization workspaces for Wasp

An Open SaaS reference implementation for teams that share projects. Each workspace has one owner, any number of admins and members, and its own projects, invitations and activity history. The app uses Wasp 0.26.1, React, Prisma and PostgreSQL. The starting template is wasp-lang/open-saas at commit `5bcfcd949120161fb8d7accba466076efe4309d2`. See LICENSE for the upstream MIT notice.

## Run locally

Use Node 24.22.1 or later in the Node 24 line, Wasp CLI 0.26.1, and an empty PostgreSQL database. Install the CLI with `npm install -g @wasp.sh/wasp-cli@0.26.1`. From the repository root:

```sh
cp .env.client.example .env.client
cp .env.server.example .env.server
wasp install
```

Set DATABASE_URL in .env.server to your local PostgreSQL URL. Alternatively, leave it unset and run `wasp start db` in another terminal with Docker available. Apply the checked-in migrations with `wasp db migrate-dev`, then run `wasp start`. Visit http://localhost:3000/signup and verify your email using the development mail output. After login open **Workspaces**. The example environment settings are for local use. The unrelated template integrations require their respective credentials for actual provider requests.

## Meeting demo

1. Sign in as the first user. Create Harbour, then add an Inventory project.
2. Invite another verified email. In a separate browser profile, sign in with that address, reopen the invitation link and accept. Membership grants access to Harbour.
3. Create Orbit under the second account. Switch workspaces to see different project lists. Promote the second user or transfer ownership from the first account.
4. Remove a member. Their next server request for that workspace is rejected. The integration test also exercises direct requests with other workspaces’ project IDs.

## Authorization and integration

The Wasp declarations and React screen live in src/organizations. The server derives identity from Wasp's authenticated operation context. Reads select the active organization through its membership relation. Detail reads use one repeatable-read snapshot for the resource list, members, invitations and events. Each write takes a PostgreSQL row lock on the workspace before checking the current membership. Membership removal, ownership changes, archival and project writes therefore have an explicit ordering. Keep the same lock order in any new writer.

Members manage projects and can leave. Admins also rename the workspace, invite members and remove ordinary members. The owner controls admin appointments, transfers ownership and archives the workspace. Transfer demotes the previous owner and promotes the successor in one transaction. A partial unique index enforces at most one owner. Creation and the membership operations preserve at least one owner through the application API.

To add another resource, give its model a required organization foreign key and index. Register it in the Wasp operation entities for cache invalidation. Scope every read and mutation by organization and enforce the matching membership and role inside the service. Include a test that uses an ID from another workspace. These guarantees apply to operations using this pattern. Global template features such as personal billing and files retain their own data models.

Invitations use a 256-bit random token with only its SHA-256 digest stored. Acceptance checks the Wasp email identity and verification flag, active organization, expiry, status and recipient. The link uses a URL fragment. Resending rotates the token. Delivery occurs after committing the invitation, and a send failure records a retryable status if the token is still current. Managers can resend manually after interrupted delivery. The workspace permits 30 sends per hour. Dummy mail exposes links in the local development terminal.

## Database integration test

Use a fresh disposable database named with the suffix `_test`. The test creates its own users and workspaces. It uses PostgreSQL and the actual operation functions with injected authentication contexts and a fake email transport.

```sh
export DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/organizations_test
wasp compile
npx prisma migrate deploy --schema=.wasp/out/db/schema.prisma
npx vitest run --config tests/vitest.config.ts
```

## Production build

```sh
WORKSPACE_EMAIL_PROVIDER=SendGrid WORKSPACE_FROM_EMAIL=sender@example.org wasp build
```

Configure a verified sender, SENDGRID_API_KEY and WASP_WEB_CLIENT_URL for deployment. The output is a reference implementation for review. Database row-level security, workspace billing, external identity provisioning and cross-service jobs require separate integration.

Workspace links use a stable slug in the org query parameter. Renaming a workspace preserves existing links. Invitation links open a public landing page. In the same tab, the invitation survives sign-in and becomes available for explicit acceptance. New resource writers can import requireWorkspaceMemberForWrite from src/organizations/access.ts and call it inside their Prisma transaction before accessing organization-owned records. Existing organizations receive an ID-based slug in the metadata migration. Historical invitations have a nullable inviter because the earlier schema did not store one.

## Shared files

Each workspace can store 100 small files totaling 1 MiB, with a maximum of 48 KiB per file. Open **Shared files** to upload, download, replace or delete. This resource stores bytes in PostgreSQL, so content, quota and audit writes commit together. It works locally without S3 keys. Personal files in the starter retain their existing storage.

Each download checks current membership and returns bytes in the operation response. Removing a member blocks future downloads. Copies already downloaded remain available to their recipients. Replace and delete requests include the last observed revision. When two members replace revision 1 concurrently, exactly one advances it to revision 2; the other gets a conflict. Revision numbers support conflict detection; only the latest content is retained.

For the demo, invite a teammate to Harbour, upload a small manifest, and download it in their session. Keep the file list open while the owner removes the teammate. Attempt another download, then show the recorded membership change. Open the database tests to show how concurrent replacements and quota enforcement are checked.
