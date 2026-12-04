import type { Prisma } from "@prisma/client";
import OpenAI from "openai";
import type { Task, User } from "wasp/entities";
import { env, HttpError } from "wasp/server";
import * as z from "zod";
import { SubscriptionStatus } from "../payment/plans";
import { type GeneratedSchedule, generatedScheduleSchema } from "./schedule";

export function requireSchedulerProvider() {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new HttpError(503, "Schedule generation is not configured.");
  }
  return apiKey;
}
export const generation = z.object({
  orgId: z.uuid(),
  hours: z.number().min(1).max(24),
});

export async function reserveScheduleCredit(
  db: Prisma.TransactionClient,
  userId: string,
) {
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
  return charged;
}

function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

export async function generateScheduleWithGpt(
  tasks: Task[],
  hours: number,
): Promise<GeneratedSchedule | null> {
  const parsedTasks = tasks.map(({ description, time }) => ({
    description,
    time,
  }));

  const openAi = new OpenAI({ apiKey: requireSchedulerProvider() });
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
