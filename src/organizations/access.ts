import type { Prisma } from "@prisma/client";
import { HttpError } from "wasp/server";

export async function lockWorkspace(
  db: Prisma.TransactionClient,
  orgId: string,
) {
  // Serialize membership changes, invitation consumption and protected writes per workspace.
  await db.$queryRaw`SELECT id FROM "Organization" WHERE id = ${orgId} FOR UPDATE`;
}

export function findActiveWorkspaceMember(
  db: Prisma.TransactionClient,
  orgId: string,
  userId: string,
) {
  return db.organizationMembership.findFirst({
    where: { orgId, userId, organization: { archived: false } },
  });
}

export async function requireWorkspaceMemberForWrite(
  db: Prisma.TransactionClient,
  orgId: string,
  userId: string,
) {
  await lockWorkspace(db, orgId);
  const member = await findActiveWorkspaceMember(db, orgId, userId);
  if (!member) throw new HttpError(404, "Resource unavailable");
  return member;
}
