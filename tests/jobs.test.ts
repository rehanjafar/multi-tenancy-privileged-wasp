import { afterAll, beforeEach, expect, test, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "wasp/server";
import {
  queueSchedule,
  latestScheduleRequest,
  runScheduleRequest,
} from "../src/demo-ai-app/jobs";
import { generateScheduleWithGpt } from "../src/demo-ai-app/generation";

const providerEnv = vi.hoisted(() => ({ OPENAI_API_KEY: "test" }));

vi.mock("../src/demo-ai-app/generation", async (original) => ({
  ...(await original<typeof import("../src/demo-ai-app/generation")>()),
  generateScheduleWithGpt: vi.fn(),
}));
vi.mock("wasp/server", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return {
    env: providerEnv,
    prisma: new PrismaClient(),
    HttpError: class extends Error {
      constructor(
        public statusCode: number,
        msg: string,
      ) {
        super(msg);
      }
    },
  };
});
const generate = vi.mocked(generateScheduleWithGpt);
const plan = { tasks: [], taskItems: [] };
beforeEach(() => {
  providerEnv.OPENAI_API_KEY = "test";
  if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Use a disposable _test database");
  generate.mockReset().mockResolvedValue(plan);
});
afterAll(() => prisma.$disconnect());

async function fixture() {
  const user = await prisma.user.create({ data: { credits: 2 } });
  const org = await prisma.organization.create({
    data: {
      slug: randomUUID(),
      name: "Planning",
      members: { create: { role: "MEMBER", userId: user.id } },
    },
  });
  const input = { orgId: org.id, requestId: randomUUID(), hours: 5 };
  const enqueue = () => queueSchedule(input, { user });
  const run = () => runScheduleRequest(input.requestId);
  const record = () =>
    prisma.scheduleRequest.findUniqueOrThrow({
      where: { id: input.requestId },
    });
  const credits = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).credits;
  const expire = () =>
    prisma.scheduleRequest.update({
      where: { id: input.requestId },
      data: { availableAt: new Date(0) },
    });
  const revoke = () =>
    prisma.organizationMembership.delete({
      where: { orgId_userId: { orgId: org.id, userId: user.id } },
    });
  const plans = () => prisma.gptResponse.count({ where: { orgId: org.id } });
  return {
    user,
    org,
    input,
    enqueue,
    run,
    record,
    credits,
    expire,
    revoke,
    plans,
  };
}

test("actor binding, input validation, tenant-scoped reads and idempotent submission", async () => {
  const f = await fixture(),
    other = await fixture();
  await expect(queueSchedule(f.input, {})).rejects.toMatchObject({
    statusCode: 401,
  });
  await expect(
    queueSchedule(f.input, { user: other.user }),
  ).rejects.toMatchObject({ statusCode: 404 });
  await expect(
    queueSchedule(
      { ...f.input, requesterId: other.user.id } as typeof f.input,
      { user: f.user },
    ),
  ).rejects.toMatchObject({ statusCode: 400 });
  await Promise.all([f.enqueue(), f.enqueue()]);
  expect(await f.credits()).toBe(1);
  await expect(
    queueSchedule({ ...f.input, hours: 8 }, { user: f.user }),
  ).rejects.toMatchObject({ statusCode: 409 });
  expect(await latestScheduleRequest(f.input, { user: other.user })).toBeNull();
  for (const team of [f, other])
    await prisma.task.create({
      data: {
        userId: team.user.id,
        orgId: team.org.id,
        description: team.org.slug,
      },
    });
  await Promise.all([f.run(), f.run()]);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate.mock.calls[0][0].map((t) => t.description)).toEqual([
    f.org.slug,
  ]);
  expect(await f.record()).toMatchObject({ state: "COMPLETED", attempts: 1 });
  expect(await f.plans()).toBe(1);
  await f.enqueue();
  await f.run();
  expect(await f.credits()).toBe(1);
});

test.each(["remove", "archive"])(
  "%s before dispatch cancels without invoking provider",
  async (mode) => {
    const f = await fixture();
    await f.enqueue();
    if (mode === "remove") await f.revoke();
    else
      await prisma.organization.update({
        where: { id: f.org.id },
        data: { archived: true },
      });
    await Promise.all([f.run(), f.run()]);
    expect(generate).not.toHaveBeenCalled();
    expect(await f.record()).toMatchObject({ state: "CANCELLED", attempts: 0 });
    expect(await f.credits()).toBe(2);
    expect(await latestScheduleRequest(f.input, { user: f.user })).toBeNull();
  },
);

test("revocation during generation discards result and refunds once", async () => {
  const f = await fixture();
  await f.enqueue();
  generate.mockImplementationOnce(async () => {
    await f.revoke();
    return plan;
  });
  await f.run();
  await f.run();
  expect(await f.plans()).toBe(0);
  expect(await f.credits()).toBe(2);
  expect((await f.record()).state).toBe("CANCELLED");
});

test("stale worker cannot overwrite a replacement after lease recovery", async () => {
  const f = await fixture();
  await f.enqueue();
  const entered = Promise.withResolvers<void>(),
    resumed = Promise.withResolvers<void>();
  generate.mockImplementationOnce(async () => {
    entered.resolve();
    await resumed.promise;
    return plan;
  });
  const stale = f.run();
  await entered.promise;
  await f.expire();
  await f.run();
  resumed.resolve();
  await stale;
  expect(await f.record()).toMatchObject({ attempts: 2, state: "COMPLETED" });
  expect(await f.plans()).toBe(1);
  expect(await f.credits()).toBe(1);
});

test("provider failures back off, exhaust attempts and refund once", async () => {
  const f = await fixture();
  await f.enqueue();
  generate.mockRejectedValue(Error("provider down"));
  for (let i = 1; i <= 3; i++) {
    await f.run();
    await f.run();
    expect(generate).toHaveBeenCalledTimes(i);
    await f.expire();
  }
  expect((await f.record()).state).toBe("FAILED");
  expect(await f.credits()).toBe(2);
  expect(await f.plans()).toBe(0);
});

test("insufficient credit rolls back submission; subscribers receive no cancellation credit", async () => {
  const f = await fixture();
  await prisma.user.update({ where: { id: f.user.id }, data: { credits: 0 } });
  await expect(f.enqueue()).rejects.toMatchObject({ statusCode: 402 });
  expect(
    await prisma.scheduleRequest.count({ where: { id: f.input.requestId } }),
  ).toBe(0);
  await prisma.user.update({
    where: { id: f.user.id },
    data: { subscriptionStatus: "active" },
  });
  await f.enqueue();
  await f.revoke();
  await f.run();
  expect(await f.credits()).toBe(0);
});

test("a missing provider does not queue a request or debit credits", async () => {
  const { user, input, enqueue } = await fixture();
  providerEnv.OPENAI_API_KEY = "";
  await expect(enqueue()).rejects.toMatchObject({ statusCode: 503 });
  expect(
    await prisma.scheduleRequest.findUnique({ where: { id: input.requestId } }),
  ).toBeNull();
  expect(
    (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).credits,
  ).toBe(user.credits);
});
