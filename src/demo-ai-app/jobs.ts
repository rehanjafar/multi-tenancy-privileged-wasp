import type { Prisma } from "@prisma/client";
import { HttpError, prisma } from "wasp/server";
import { z } from "zod";
import {
  findActiveWorkspaceMember,
  lockWorkspace,
  requireWorkspaceMemberForWrite,
} from "../organizations/access";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  generation,
  generateScheduleWithGpt,
  reserveScheduleCredit,
  requireSchedulerProvider,
} from "./generation";

const submission = generation.extend({ requestId: z.uuid() }).strict();
type Session = { user?: { id: string } | null };
function actor(ctx: Session) {
  if (!ctx.user) throw new HttpError(401);
  return ctx.user.id;
}

export async function queueSchedule(
  input: z.infer<typeof submission>,
  ctx: Session,
) {
  const requesterId = actor(ctx);
  const {
    orgId,
    hours,
    requestId: id,
  } = ensureArgsSchemaOrThrowHttpError(submission, input);
  return prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, requesterId);
    const prior = await db.scheduleRequest.findUnique({ where: { id } });
    if (prior) {
      if (
        prior.orgId !== orgId ||
        prior.requesterId !== requesterId ||
        prior.hours !== hours
      )
        throw new HttpError(409, "Request ID unavailable");
      return prior.id;
    }
    requireSchedulerProvider();
    const charged = await reserveScheduleCredit(db, requesterId);
    await db.scheduleRequest.create({
      data: { id, orgId, requesterId, hours, charged },
    });
    return id;
  });
}

export function latestScheduleRequest(input: { orgId: string }, ctx: Session) {
  const requesterId = actor(ctx);
  const { orgId } = ensureArgsSchemaOrThrowHttpError(
    generation.pick({ orgId: true }),
    input,
  );
  return prisma.scheduleRequest.findFirst({
    where: {
      orgId,
      requesterId,
      organization: {
        archived: false,
        members: { some: { userId: requesterId } },
      },
    },
    select: { id: true, state: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

const activeStates = ["QUEUED", "RUNNING"] as const;
const maxAttempts = 3;
const leaseMs = 10 * 60_000;

async function terminate(
  db: Prisma.TransactionClient,
  request: { id: string; charged: boolean; requesterId: string },
  state: "CANCELLED" | "FAILED",
) {
  if (request.charged)
    await db.user.update({
      where: { id: request.requesterId },
      data: { credits: { increment: 1 } },
    });
  await db.scheduleRequest.update({
    where: { id: request.id },
    data: { state },
  });
}

// The database owns requester and workspace identity. All state transitions take
// the same workspace lock as membership changes; attempts fence expired workers.
export async function runScheduleRequest(id: string) {
  const target = await prisma.scheduleRequest.findUnique({
    where: { id },
    select: { orgId: true },
  });
  if (!target) return;
  const { orgId } = target;
  const claim = await prisma.$transaction(async (db) => {
    await lockWorkspace(db, orgId);
    const request = await db.scheduleRequest.findUniqueOrThrow({
      where: { id },
    });
    if (
      (request.state !== "QUEUED" && request.state !== "RUNNING") ||
      request.availableAt > new Date()
    )
      return;
    if (!(await findActiveWorkspaceMember(db, orgId, request.requesterId))) {
      await terminate(db, request, "CANCELLED");
      return;
    }
    if (request.attempts >= maxAttempts) {
      await terminate(db, request, "FAILED");
      return;
    }
    const attempt = request.attempts + 1;
    await db.scheduleRequest.update({
      where: { id },
      data: {
        state: "RUNNING",
        attempts: attempt,
        availableAt: new Date(Date.now() + leaseMs),
      },
    });
    return {
      request,
      attempt,
      tasks: await db.task.findMany({ where: { orgId } }),
    };
  });
  if (!claim) return;
  let schedule: Awaited<ReturnType<typeof generateScheduleWithGpt>>;
  try {
    schedule = await generateScheduleWithGpt(claim.tasks, claim.request.hours);
  } catch {
    schedule = null;
  }
  await prisma.$transaction(async (db) => {
    await lockWorkspace(db, orgId);
    const request = await db.scheduleRequest.findUniqueOrThrow({
      where: { id },
    });
    if (request.state !== "RUNNING" || request.attempts !== claim.attempt)
      return;
    if (!(await findActiveWorkspaceMember(db, orgId, request.requesterId)))
      return terminate(db, request, "CANCELLED");
    if (!schedule) {
      if (request.attempts >= maxAttempts)
        return terminate(db, request, "FAILED");
      await db.scheduleRequest.update({
        where: { id },
        data: { state: "QUEUED", availableAt: new Date(Date.now() + 60_000) },
      });
      return;
    }
    await db.gptResponse.create({
      data: {
        orgId,
        userId: request.requesterId,
        content: JSON.stringify(schedule),
      },
    });
    await db.scheduleRequest.update({
      where: { id },
      data: { state: "COMPLETED" },
    });
  });
}

export async function processScheduleQueue() {
  const due = await prisma.scheduleRequest.findMany({
    where: {
      state: { in: [...activeStates] },
      availableAt: { lte: new Date() },
    },
    orderBy: [{ availableAt: "asc" }, { id: "asc" }],
    take: 8,
    select: { id: true },
  });
  await Promise.all(due.map(({ id }) => runScheduleRequest(id)));
}
