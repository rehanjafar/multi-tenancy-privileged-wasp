import OpenAI from "openai";
import type { GptResponse, Task, User } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";
import type {
  CreateTask,
  DeleteTask,
  GenerateGptResponse,
  GetWorkspaceTasks,
  GetGptResponses,
  UpdateTask,
} from "wasp/server/operations";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { GeneratedSchedule, generatedScheduleSchema } from "./schedule";

import { requireWorkspaceMemberForWrite } from "../organizations/access";

const openAi = new OpenAI({ apiKey: env.OPENAI_API_KEY });

const scope = z.object({ orgId: z.uuid() });
const taskKey = scope.extend({ id: z.string().nonempty() });
const generation = scope.extend({ hours: z.number().min(1).max(24) });
const creation = scope.extend({ description: z.string().trim().nonempty() });
const update = taskKey.extend({
  time: z.string().optional(),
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
    const requester = await db.user.findUniqueOrThrow({
      where: { id: userId },
    });
    const charged = !isUserSubscribed(requester);
    if (charged) {
      const { count } = await db.user.updateMany({
        where: { id: userId, credits: { gt: 0 } },
        data: { credits: { decrement: 1 } },
      });
      if (!count)
        throw new HttpError(
          402,
          "User has no subscription and is out of credits",
        );
    }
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

function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<GeneratedSchedule | null> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const completion = await openAi.chat.completions.create({
    model: "gpt-6-luna",
    reasoning_effort: "none",
    messages: [
      {
        role: "system",
        content:
          "you are an expert daily planner. you will be given a list of main tasks and an estimated time to complete each task. You will also receive the total amount of hours to be worked that day. Your job is to return a detailed plan of how to achieve those tasks by breaking each task down into at least 3 subtasks each. MAKE SURE TO ALWAYS CREATE AT LEAST 3 SUBTASKS FOR EACH MAIN TASK PROVIDED BY THE USER! YOU WILL BE REWARDED IF YOU DO.",
      },
      {
        role: "user",
        content: `I will work ${hours} hours today. Here are the tasks I have to complete: ${JSON.stringify(
          parsedTasks,
        )}. Please help me plan my day by breaking the tasks down into actionable subtasks with time and priority status.`,
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "parseTodaysSchedule",
          description: "parses the days tasks and returns a schedule",
          parameters: z.toJSONSchema(generatedScheduleSchema),
        },
      },
    ],
    tool_choice: {
      type: "function",
      function: {
        name: "parseTodaysSchedule",
      },
    },
    temperature: 1,
  });

  const gptResponse = completion.choices[0].message.tool_calls?.find(
    (call) => call.type === "function",
  )?.function.arguments;

  return gptResponse !== undefined
    ? generatedScheduleSchema.parse(JSON.parse(gptResponse))
    : null;
}
