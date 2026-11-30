CREATE TABLE "WorkspaceFile" (
  "id" TEXT PRIMARY KEY,
  "orgId" TEXT NOT NULL REFERENCES "Organization"("id") ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "content" BYTEA NOT NULL,
  "bytes" INTEGER NOT NULL CHECK ("bytes" BETWEEN 0 AND 49152 AND "bytes" = octet_length("content")),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" >= 1),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "WorkspaceFile_orgId_idx" ON "WorkspaceFile"("orgId");
