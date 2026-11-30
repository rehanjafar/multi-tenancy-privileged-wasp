// Reads legacy data before the organization migration.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
try {
  const rows = await db.$queryRaw`
    SELECT u.id AS "ownerId", 'personal-' || u.id AS "workspaceSlug",
           count(t.id)::int AS "tasksToMove"
    FROM "User" u LEFT JOIN "Task" t ON t."authorId" = u.id
    GROUP BY u.id ORDER BY u.id`;
  console.table(rows);
} finally {
  await db.$disconnect();
}
