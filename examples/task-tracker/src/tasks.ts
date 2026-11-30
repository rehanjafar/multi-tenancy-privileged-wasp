import { HttpError, prisma } from "wasp/server";
import { z } from "zod";
import { requireWorkspaceMemberForWrite } from "./organizations/access";

type Context = { user?: { id: string } | null };
function actor(ctx: Context) {
  if (!ctx.user) throw new HttpError(401);
  return ctx.user.id;
}
const scope = z.object({ orgId: z.uuid() });
const title = z.string().trim().min(1).max(160);
export function listTasks(input: { orgId: string }, ctx: Context) {
  const userId = actor(ctx);
  const { orgId } = scope.parse(input);
  return prisma.task.findMany({
    where: {
      orgId,
      organization: { archived: false, members: { some: { userId } } },
    },
    orderBy: [{ title: "asc" }, { id: "asc" }],
  });
}
export async function addTask(
  input: { orgId: string; title: string },
  ctx: Context,
) {
  const userId = actor(ctx);
  const { orgId, title: taskTitle } = scope.extend({ title }).parse(input);
  return prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    return db.task.create({
      data: { orgId, authorId: userId, title: taskTitle },
    });
  });
}
export async function setDone(
  input: { orgId: string; id: string; done: boolean },
  ctx: Context,
) {
  const userId = actor(ctx);
  const { orgId, id, done } = scope
    .extend({ id: z.uuid(), done: z.boolean() })
    .parse(input);
  await prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    const result = await db.task.updateMany({
      where: { orgId, id },
      data: { done },
    });
    if (!result.count) throw new HttpError(404, "Task unavailable");
  });
}
