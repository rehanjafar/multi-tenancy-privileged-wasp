BEGIN;
CREATE TYPE "ScheduleRequestState" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'CANCELLED', 'FAILED');
CREATE TABLE "ScheduleRequest" (
    id TEXT PRIMARY KEY,
    "orgId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "requesterId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    hours DOUBLE PRECISION NOT NULL CHECK (hours BETWEEN 1 AND 24),
    charged BOOLEAN NOT NULL,
    state "ScheduleRequestState" NOT NULL DEFAULT 'QUEUED',
    attempts INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ScheduleRequest_state_availableAt_idx" ON "ScheduleRequest"(state, "availableAt");
CREATE INDEX "ScheduleRequest_orgId_requesterId_createdAt_idx" ON "ScheduleRequest"("orgId", "requesterId", "createdAt");
COMMIT;
