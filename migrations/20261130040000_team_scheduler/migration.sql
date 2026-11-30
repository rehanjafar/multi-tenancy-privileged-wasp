BEGIN;
LOCK TABLE "User", "Task", "GptResponse" IN SHARE ROW EXCLUSIVE MODE;

-- Allocate isolated workspaces even when the requester already belongs to a team.
CREATE TEMP TABLE scheduler_owners ON COMMIT DROP AS
SELECT id AS user_id, gen_random_uuid()::text AS org_id FROM "User";
INSERT INTO "Organization" (id, name, slug)
SELECT org_id, 'Personal scheduler', 'scheduler-' || org_id FROM scheduler_owners;
INSERT INTO "OrganizationMembership" ("orgId", "userId", role)
SELECT org_id, user_id, 'OWNER' FROM scheduler_owners;

ALTER TABLE "Task" ADD COLUMN "orgId" TEXT REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
ALTER TABLE "GptResponse" ADD COLUMN "orgId" TEXT REFERENCES "Organization"(id) ON UPDATE CASCADE ON DELETE RESTRICT;
UPDATE "Task" t SET "orgId" = s.org_id FROM scheduler_owners s WHERE s.user_id = t."userId";
UPDATE "GptResponse" p SET "orgId" = s.org_id FROM scheduler_owners s WHERE s.user_id = p."userId";
ALTER TABLE "Task" ALTER COLUMN "orgId" SET NOT NULL;
ALTER TABLE "GptResponse" ALTER COLUMN "orgId" SET NOT NULL;
CREATE INDEX "Task_orgId_idx" ON "Task" ("orgId");
CREATE INDEX "GptResponse_orgId_idx" ON "GptResponse" ("orgId");
COMMIT;
