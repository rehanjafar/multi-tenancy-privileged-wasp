import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lockWorkspace, requireWorkspaceMemberForWrite } from "./access";
import { HttpError, prisma } from "wasp/server";
import { emailSender } from "wasp/server/email";
import { z } from "zod";

type Session = {
  user?: {
    id: string;
    identities: { email: { id: string; isEmailVerified: boolean } | null };
  } | null;
};
function identity(ctx: Session) {
  if (!ctx.user) throw new HttpError(401, "Sign in first");
  return ctx.user;
}
const denied = () => new HttpError(403, "Access denied");
const missing = () => new HttpError(404, "Resource unavailable");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const id = z.string().uuid();
const name = z.string().trim().min(1).max(100);
const role = z.enum(["MEMBER", "ADMIN"]);
const org = z.object({ orgId: id });
const command = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), name }),
  z.object({
    op: z.literal("accept"),
    token: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  org.extend({ op: z.literal("rename"), name }),
  org.extend({ op: z.literal("archive") }),
  org.extend({
    op: z.literal("invite"),
    email: z.email().trim().toLowerCase().max(254),
    role,
  }),
  org.extend({ op: z.literal("revoke"), id }),
  org.extend({ op: z.literal("remove"), id }),
  org.extend({ op: z.literal("role"), id, role }),
  org.extend({ op: z.literal("transfer"), id }),
  org.extend({ op: z.literal("addProject"), name }),
  org.extend({ op: z.literal("editProject"), id, name }),
  org.extend({ op: z.literal("deleteProject"), id }),
]);
type Command = z.infer<typeof command>;

export async function listWorkspaces(_: void, ctx: Session) {
  return prisma.organization.findMany({
    where: { archived: false, members: { some: { userId: identity(ctx).id } } },
    select: { id: true, name: true, slug: true },
    orderBy: { name: "asc" },
  });
}
export async function workspaceDetails(args: { orgId: string }, ctx: Session) {
  const userId = identity(ctx).id;
  const parsed = org.safeParse(args);
  if (!parsed.success) throw new HttpError(400, "Invalid workspace");
  const { orgId } = parsed.data;
  return prisma.$transaction(
    async (db) => {
      const workspace = await db.organization.findFirst({
        where: {
          id: orgId,
          archived: false,
          members: { some: { userId } },
        },
        include: {
          files: {
            select: {
              id: true,
              name: true,
              bytes: true,
              revision: true,
              updatedAt: true,
            },
            orderBy: { name: "asc" },
          },
          projects: { orderBy: { name: "asc" } },
          members: {
            select: {
              userId: true,
              role: true,
              user: { select: { email: true } },
            },
          },
        },
      });
      if (!workspace) throw missing();
      const manager = workspace.members.some(
        (m) => m.userId === userId && m.role !== "MEMBER",
      );
      const invites = manager
        ? await db.orgInvitation.findMany({
            where: { orgId: orgId, status: { in: ["pending", "failed"] } },
            select: {
              id: true,
              email: true,
              status: true,
              expires: true,
              role: true,
            },
          })
        : [];
      const events = manager
        ? await db.orgEvent.findMany({
            where: { orgId: orgId },
            orderBy: { at: "desc" },
            take: 25,
          })
        : [];
      return { ...workspace, invites, events };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
export async function changeWorkspace(raw: Command, ctx: Session) {
  const user = identity(ctx);
  const parsed = command.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, "Invalid workspace request");
  const c = parsed.data;
  const delivery = await prisma.$transaction(async (db) => {
    const log = (orgId: string, target: string) =>
      db.orgEvent.create({
        data: { orgId, actor: user.id, action: c.op, target },
      });
    if (c.op === "create") {
      const organization = await db.organization.create({
        data: {
          name: c.name,
          slug:
            (c.name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "") || "workspace") +
            "-" +
            randomUUID(),
          members: { create: { userId: user.id, role: "OWNER" } },
        },
      });
      await log(organization.id, user.id);
      return { workspaceId: organization.id };
    }
    if (c.op === "accept") {
      const digest = hash(c.token);
      const candidate = await db.orgInvitation.findUnique({
        where: { digest },
        select: { orgId: true },
      });
      if (!candidate) throw missing();
      await lockWorkspace(db, candidate.orgId);
      const invite = await db.orgInvitation.findFirst({
        where: {
          digest,
          status: "pending",
          expires: { gt: new Date() },
          organization: { archived: false },
        },
      });
      const verified = user.identities.email;
      if (
        !invite ||
        !verified?.isEmailVerified ||
        invite.email !== verified.id.toLowerCase()
      )
        throw missing();
      await db.organizationMembership.upsert({
        where: { orgId_userId: { orgId: invite.orgId, userId: user.id } },
        update: {},
        create: { orgId: invite.orgId, userId: user.id, role: invite.role },
      });
      await db.orgInvitation.update({
        where: { id: invite.id },
        data: { status: "accepted" },
      });
      await log(invite.orgId, user.id);
      return { workspaceId: invite.orgId };
    }
    const { orgId } = c;
    const member = await requireWorkspaceMemberForWrite(db, orgId, user.id);
    const owner = member.role === "OWNER",
      manager = member.role !== "MEMBER";
    let target = orgId;
    switch (c.op) {
      case "addProject":
        target = (await db.orgProject.create({ data: { orgId, name: c.name } }))
          .id;
        break;
      case "editProject":
      case "deleteProject": {
        const where = { orgId, id: c.id };
        const result =
          c.op === "editProject"
            ? await db.orgProject.updateMany({ where, data: { name: c.name } })
            : await db.orgProject.deleteMany({ where });
        if (!result.count) throw missing();
        target = c.id;
        break;
      }
      case "rename":
      case "archive":
        if (c.op === "archive" ? !owner : !manager) throw denied();
        await db.organization.update({
          where: { id: orgId },
          data: c.op === "archive" ? { archived: true } : { name: c.name },
        });
        break;
      case "invite": {
        if (!manager || (c.role === "ADMIN" && !owner)) throw denied();
        const recentInvites = await db.orgEvent.count({
          where: {
            orgId,
            action: "invite",
            at: { gte: new Date(Date.now() - 3600000) },
          },
        });
        if (recentInvites >= 30)
          throw new HttpError(429, "Hourly workspace invitation limit reached");
        const previous = await db.orgInvitation.findUnique({
          where: { orgId_email: { orgId, email: c.email } },
        });
        if (
          previous?.role === "ADMIN" &&
          !owner &&
          previous.status === "pending"
        )
          throw denied();
        const token = randomBytes(32).toString("hex");
        const data = {
          inviterId: user.id,
          role: c.role,
          digest: hash(token),
          expires: new Date(Date.now() + 7 * 86400000),
          status: "pending",
        };
        const invitation = await db.orgInvitation.upsert({
          where: { orgId_email: { orgId, email: c.email } },
          create: { ...data, email: c.email, orgId },
          update: data,
        });
        await log(orgId, invitation.id);
        return { token, email: c.email, digest: data.digest };
      }
      case "revoke": {
        if (!manager) throw denied();
        const changed = await db.orgInvitation.updateMany({
          where: {
            orgId,
            id: c.id,
            ...(!owner ? { role: "MEMBER" as const } : {}),
            status: { in: ["pending", "failed"] },
          },
          data: { status: "revoked" },
        });
        if (!changed.count) throw missing();
        target = c.id;
        break;
      }
      case "role":
      case "remove":
      case "transfer": {
        const where = { orgId_userId: { orgId, userId: c.id } };
        const other = await db.organizationMembership.findUnique({ where });
        if (!other || other.role === "OWNER") throw denied();
        if (c.op === "remove") {
          if (
            c.id !== user.id &&
            !(owner || (manager && other.role === "MEMBER"))
          )
            throw denied();
          await db.organizationMembership.delete({ where });
        } else {
          if (!owner) throw denied();
          if (c.op === "transfer")
            await db.organizationMembership.update({
              where: { orgId_userId: { orgId, userId: user.id } },
              data: { role: "ADMIN" },
            });
          await db.organizationMembership.update({
            where,
            data: { role: c.op === "role" ? c.role : "OWNER" },
          });
        }
        target = c.id;
        break;
      }
    }
    await log(orgId, target);
  });
  if (delivery?.workspaceId) return { workspaceId: delivery.workspaceId };
  if (delivery?.token) {
    try {
      const link = new URL(
        "/workspace-invite",
        process.env.WASP_WEB_CLIENT_URL || "http://localhost:3000",
      );
      link.hash = "invite=" + delivery.token;
      await emailSender.send({
        to: delivery.email,
        subject: "Workspace invitation",
        text: "Sign in with this email and open " + link.href,
        html:
          '<p>Sign in with this email and open your <a href="' +
          link.href +
          '">workspace invitation</a>.</p>',
      });
    } catch {
      await prisma.orgInvitation.updateMany({
        where: { digest: delivery.digest, status: "pending" },
        data: { status: "failed" },
      });
      throw new HttpError(503, "Delivery failed. Resend the invitation.");
    }
  }
}
