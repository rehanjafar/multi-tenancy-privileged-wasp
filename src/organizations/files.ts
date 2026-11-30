import { HttpError, prisma } from "wasp/server";
import { z } from "zod";
import { requireWorkspaceMemberForWrite } from "./access";

type Session = { user?: { id: string } | null };
const ref = z.object({ orgId: z.uuid(), id: z.uuid() });
const upload = z.object({
  orgId: z.uuid(),
  name: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .regex(/^[^/\\\x00-\x1f]+$/),
  content: z
    .string()
    .max(65536)
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
  replaces: z
    .object({ id: z.uuid(), revision: z.number().int().positive() })
    .optional(),
});
function actor(ctx: Session) {
  if (!ctx.user) throw new HttpError(401);
  return ctx.user.id;
}
export async function downloadWorkspaceFile(
  raw: z.infer<typeof ref>,
  ctx: Session,
) {
  const userId = actor(ctx),
    parsed = ref.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, "Invalid file reference");
  const file = await prisma.workspaceFile.findFirst({
    where: {
      ...parsed.data,
      organization: { archived: false, members: { some: { userId } } },
    },
    select: { content: true, name: true },
  });
  if (!file) throw new HttpError(404, "File unavailable");
  return { name: file.name, content: file.content.toString("base64") };
}
export async function saveWorkspaceFile(
  raw: z.infer<typeof upload>,
  ctx: Session,
) {
  const userId = actor(ctx),
    parsed = upload.safeParse(raw);
  if (!parsed.success)
    throw new HttpError(400, "Invalid file or size exceeds 48 KiB");
  const { orgId, name, replaces } = parsed.data,
    content = Buffer.from(parsed.data.content, "base64");
  await prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    const usage = await db.workspaceFile.aggregate({
      where: { orgId },
      _count: true,
      _sum: { bytes: true },
    });
    const old = replaces
      ? await db.workspaceFile.findFirst({
          where: { orgId, id: replaces.id },
          select: { id: true, revision: true, bytes: true },
        })
      : null;
    if (replaces && !old) throw new HttpError(404, "File unavailable");
    if (old && old.revision !== replaces?.revision)
      throw new HttpError(
        409,
        "This file changed. Refresh and review the current revision.",
      );
    if (
      (!old && usage._count >= 100) ||
      (usage._sum.bytes ?? 0) - (old?.bytes ?? 0) + content.length > 1024 * 1024
    )
      throw new HttpError(409, "Workspace file quota reached");
    const data = { name, content, bytes: content.length };
    const saved = old
      ? await db.workspaceFile.update({
          where: { id: old.id },
          data: { ...data, revision: { increment: 1 } },
          select: { id: true },
        })
      : await db.workspaceFile.create({
          data: { orgId, ...data },
          select: { id: true },
        });
    await db.orgEvent.create({
      data: {
        orgId,
        actor: userId,
        action: old ? "file.replace" : "file.add",
        target: saved.id,
      },
    });
  });
}
export async function deleteWorkspaceFile(
  raw: { orgId: string; id: string; revision: number },
  ctx: Session,
) {
  const userId = actor(ctx),
    parsed = ref
      .extend({ revision: z.number().int().positive() })
      .safeParse(raw);
  if (!parsed.success) throw new HttpError(400, "Invalid revision");
  await prisma.$transaction(async (db) => {
    const { orgId, id } = parsed.data;
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    const result = await db.workspaceFile.deleteMany({ where: parsed.data });
    if (!result.count)
      throw new HttpError(409, "File unavailable or revision changed");
    await db.orgEvent.create({
      data: { orgId, actor: userId, action: "file.delete", target: id },
    });
  });
}
