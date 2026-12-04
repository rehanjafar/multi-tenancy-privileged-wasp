import { afterAll, expect, test, vi } from "vitest";
import { prisma } from "wasp/server";
import { randomUUID } from "node:crypto";
import {
  createTask,
  updateTask,
  deleteTask,
  generateGptResponse,
  getWorkspaceTasks,
  getGptResponses,
} from "../src/demo-ai-app/operations";
const completion = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: completion } };
  },
}));
vi.mock("wasp/server", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return {
    env: { OPENAI_API_KEY: "test" },
    prisma: new PrismaClient(),
    HttpError: class extends Error {
      constructor(
        public statusCode: number,
        message?: string,
      ) {
        super(message);
      }
    },
  };
});
afterAll(() => prisma.$disconnect());
test("team scheduler isolates tasks, shares history and refunds a revoked request", async () => {
  if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Use a disposable _test database");
  const owner = await prisma.user.create({ data: {} }),
    member = await prisma.user.create({ data: {} });
  const team = async (userId: string) =>
    prisma.organization.create({
      data: {
        slug: randomUUID(),
        name: "Planning",
        members: { create: { userId, role: "OWNER" } },
      },
    });
  const { id: orgId } = await team(owner.id),
    other = await team(member.id);
  // The generated Wasp context also includes auth identities and entity delegates.
  const ctx = (user: typeof owner) =>
    ({ user }) as Parameters<typeof createTask>[1];
  const a = ctx(owner),
    b = ctx(member);
  const task = await createTask({ orgId, description: "Shared work" }, a);
  const personal = await createTask(
    { orgId: other.id, description: "Private work" },
    b,
  );
  await expect(getWorkspaceTasks({ orgId }, b)).resolves.toEqual([]);
  await prisma.organizationMembership.create({
    data: { orgId, userId: member.id, role: "MEMBER" },
  });
  for (const time of ["", "0", "1.25", "NaN", "24.5"]) {
    await expect(
      updateTask({ orgId, id: task.id, time }, b),
    ).rejects.toMatchObject({
      statusCode: 400,
    });
  }
  expect(await getWorkspaceTasks({ orgId }, b)).toMatchObject([
    { id: task.id, time: task.time },
  ]);
  await updateTask({ orgId, id: task.id, time: "3.5", isDone: true }, b);
  expect(await getWorkspaceTasks({ orgId }, b)).toMatchObject([
    { id: task.id, userId: owner.id, time: "3.5", isDone: true },
  ]);
  await expect(deleteTask({ orgId, id: personal.id }, b)).rejects.toMatchObject(
    { statusCode: 404 },
  );
  const answer = {
    choices: [
      {
        message: {
          tool_calls: [
            {
              type: "function",
              function: { arguments: '{"tasks":[],"taskItems":[]}' },
            },
          ],
        },
      },
    ],
  };
  completion.mockResolvedValueOnce(answer);
  await generateGptResponse({ orgId, hours: 4 }, b);
  expect(completion.mock.calls[0][0].messages[1].content).toContain(
    "Shared work",
  );
  expect(completion.mock.calls[0][0].messages[1].content).not.toContain(
    "Private work",
  );
  expect(await getGptResponses({ orgId }, a)).toMatchObject([
    { userId: member.id, orgId },
  ]);
  expect(await getGptResponses({ orgId: other.id }, b)).toEqual([]);
  completion.mockImplementationOnce(async () => {
    await prisma.organizationMembership.delete({
      where: { orgId_userId: { orgId, userId: member.id } },
    });
    return answer;
  });
  await expect(
    generateGptResponse({ orgId, hours: 4 }, b),
  ).rejects.toMatchObject({ statusCode: 404 });
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).credits,
  ).toBe(member.credits - 1);
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).credits,
  ).toBe(owner.credits);
  expect(await getGptResponses({ orgId }, b)).toEqual([]);
  expect(await getGptResponses({ orgId }, a)).toHaveLength(1);
  await expect(
    updateTask({ orgId, id: task.id, isDone: false }, b),
  ).rejects.toMatchObject({ statusCode: 404 });
  await deleteTask({ orgId, id: task.id }, a);
});
