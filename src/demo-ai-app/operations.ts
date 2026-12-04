import type { GptResponse, Task } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetWorkspaceTasks,
  GetGptResponses,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import {
  generation,
  generateScheduleWithGpt,
  reserveScheduleCredit,
  requireSchedulerProvider,
} from "./generation";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { isTaskDuration, type GeneratedSchedule } from "./schedule";

import { requireWorkspaceMemberForWrite } from "../organizations/access";

const scope = z.object({ orgId: z.uuid() });
const taskKey = scope.extend({ id: z.string().nonempty() });

const creation = scope.extend({ description: z.string().trim().nonempty() });
const update = taskKey.extend({
  time: z.string().refine(isTaskDuration).optional(),
  isDone: z.boolean().optional(),
});
type Session = { user?: { id: string } | null };
function actor(ctx: Session) {
  if (!ctx.user) throw new HttpError(401);
  return ctx.user.id;
}

function visibleWorkspace(input: z.infer<typeof scope>, ctx: Session) {
  const { orgId } = ensureArgsSchemaOrThrowHttpError(scope, input);
  return {
    orgId,
    organization: {
      archived: false,
      members: { some: { userId: actor(ctx) } },
    },
  };
}

export const getWorkspaceTasks: GetWorkspaceTasks<
  z.infer<typeof scope>,
  Task[]
> = (input, ctx) =>
  prisma.task.findMany({
    where: visibleWorkspace(input, ctx),
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });

export const getGptResponses: GetGptResponses<
  z.infer<typeof scope>,
  GptResponse[]
> = (input, ctx) =>
  prisma.gptResponse.findMany({
    where: visibleWorkspace(input, ctx),
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });

export const createTask: CreateTask<z.infer<typeof creation>, Task> = async (
  input,
  ctx,
) => {
  const userId = actor(ctx);
  const { orgId, description } = ensureArgsSchemaOrThrowHttpError(
    creation,
    input,
  );
  return prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    return db.task.create({ data: { orgId, userId, description } });
  });
};

export const updateTask: UpdateTask<z.infer<typeof update>, Task> = async (
  input,
  ctx,
) => {
  const userId = actor(ctx);
  const { orgId, id, ...data } = ensureArgsSchemaOrThrowHttpError(
    update,
    input,
  );
  return prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    const { count } = await db.task.updateMany({ where: { orgId, id }, data });
    if (!count) throw new HttpError(404, "Task unavailable");
    return db.task.findUniqueOrThrow({ where: { id } });
  });
};

export const deleteTask: DeleteTask<z.infer<typeof taskKey>, Task> = async (
  input,
  ctx,
) => {
  const userId = actor(ctx);
  const { orgId, id } = ensureArgsSchemaOrThrowHttpError(taskKey, input);
  return prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    const task = await db.task.findFirst({ where: { orgId, id } });
    if (!task) throw new HttpError(404, "Task unavailable");
    return db.task.delete({ where: { id, orgId } });
  });
};

export const generateGptResponse: GenerateGptResponse<
  z.infer<typeof generation>,
  GeneratedSchedule
> = async (input, ctx) => {
  const userId = actor(ctx);
  const { orgId, hours } = ensureArgsSchemaOrThrowHttpError(generation, input);
  const { tasks, charged } = await prisma.$transaction(async (db) => {
    await requireWorkspaceMemberForWrite(db, orgId, userId);
    requireSchedulerProvider();
    const charged = await reserveScheduleCredit(db, userId);
    return { tasks: await db.task.findMany({ where: { orgId } }), charged };
  });
  try {
    const schedule = await generateScheduleWithGpt(tasks, hours);
    if (!schedule) throw new HttpError(502, "Schedule generation failed");
    await prisma.$transaction(async (db) => {
      await requireWorkspaceMemberForWrite(db, orgId, userId);
      await db.gptResponse.create({
        data: { userId, orgId, content: JSON.stringify(schedule) },
      });
    });
    return schedule;
  } catch (error) {
    if (charged)
      await prisma.user.update({
        where: { id: userId },
        data: { credits: { increment: 1 } },
      });
    throw error;
  }
};
