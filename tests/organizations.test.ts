import { test, expect, vi, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import {
  changeWorkspace,
  workspaceDetails,
} from "../src/organizations/operations";
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("wasp/server/email", () => ({ emailSender: { send } }));
vi.mock("wasp/server", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return {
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
const db = new PrismaClient();
afterAll(async () => {
  await db.$disconnect();
  await (await import("wasp/server")).prisma.$disconnect();
});
test("membership, invitation lifecycle, tenant separation and ownership", async () => {
  if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Use a disposable database ending in _test");
  const account = async () => {
    const u = await db.user.create({
      data: { email: randomUUID() + "@example.test" },
    });
    return {
      user: {
        id: u.id,
        identities: { email: { id: u.email!, isEmailVerified: true } },
      },
    };
  };
  const a = await account(),
    b = await account(),
    c = await account();
  async function create(ctx: typeof a) {
    await changeWorkspace({ op: "create", name: "Northwind" }, ctx);
    return (
      await db.organizationMembership.findFirstOrThrow({
        where: { userId: ctx.user.id },
      })
    ).orgId;
  }
  const orgId = await create(a),
    other = await create(c);
  await changeWorkspace(
    { op: "addProject", orgId: other, name: "Orbit project" },
    c,
  );
  const foreign = (await workspaceDetails({ orgId: other }, c)).projects[0].id;
  await expect(workspaceDetails({ orgId: other }, a)).rejects.toMatchObject({
    statusCode: 404,
  });
  for (const op of ["editProject", "deleteProject"] as const)
    await expect(
      changeWorkspace({ op, orgId, id: foreign, name: "Changed" }, a),
    ).rejects.toMatchObject({ statusCode: 404 });
  const invite = async () => {
    await changeWorkspace(
      {
        op: "invite",
        orgId,
        email: b.user.identities.email.id,
        role: "MEMBER",
      },
      a,
    );
    return /invite=([a-f0-9]{64})/.exec(send.mock.lastCall![0].text)![1];
  };
  const first = await invite(),
    second = await invite();
  const accept = (token: string, ctx = b) =>
    changeWorkspace({ op: "accept", token }, ctx);
  await expect(accept(first)).rejects.toThrow();
  await expect(accept(second, c)).rejects.toThrow();
  await expect(
    accept(second, {
      user: {
        ...b.user,
        identities: {
          email: { ...b.user.identities.email, isEmailVerified: false },
        },
      },
    }),
  ).rejects.toThrow();
  const row = await db.orgInvitation.findFirstOrThrow({ where: { orgId } });
  await changeWorkspace({ op: "revoke", orgId, id: row.id }, a);
  await expect(accept(second)).rejects.toThrow();
  const expired = await invite();
  await db.orgInvitation.update({
    where: { id: row.id },
    data: { expires: new Date(0) },
  });
  await expect(accept(expired)).rejects.toThrow();
  send.mockRejectedValueOnce(new Error("offline"));
  await expect(invite()).rejects.toMatchObject({ statusCode: 503 });
  const token = await invite();
  const results = await Promise.allSettled([accept(token), accept(token)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await expect(
    changeWorkspace({ op: "role", orgId, id: b.user.id, role: "ADMIN" }, b),
  ).rejects.toThrow();
  await expect(
    changeWorkspace({ op: "remove", orgId, id: a.user.id }, a),
  ).rejects.toThrow();
  await changeWorkspace({ op: "transfer", orgId, id: b.user.id }, a);
  await changeWorkspace({ op: "remove", orgId, id: a.user.id }, b);
  await expect(workspaceDetails({ orgId }, a)).rejects.toThrow();
  await changeWorkspace({ op: "archive", orgId }, b);
  await expect(
    changeWorkspace({ op: "addProject", orgId, name: "Closed" }, b),
  ).rejects.toThrow();
});

test("concurrent ownership transfers preserve one owner and a stable link", async () => {
  if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Disposable test database required");
  const actors = await Promise.all(
    Array.from({ length: 3 }, async () => {
      const email = randomUUID() + "@example.test";
      const user = await db.user.create({ data: { email } });
      return {
        user: {
          id: user.id,
          identities: { email: { id: email, isEmailVerified: true } },
        },
      };
    }),
  );
  const [owner, first, second] = actors;
  await changeWorkspace({ op: "create", name: "North Harbour" }, owner);
  const membership = await db.organizationMembership.findFirstOrThrow({
    where: { userId: owner.user.id },
  });
  const orgId = membership.orgId;
  await db.organizationMembership.createMany({
    data: [first, second].map(({ user }) => ({
      orgId,
      userId: user.id,
      role: "MEMBER",
    })),
  });
  const before = await workspaceDetails({ orgId }, owner);
  await changeWorkspace({ op: "rename", orgId, name: "South Harbour" }, owner);
  expect((await workspaceDetails({ orgId }, owner)).slug).toBe(before.slug);
  const outcomes = await Promise.allSettled(
    [first, second].map(({ user }) =>
      changeWorkspace({ op: "transfer", orgId, id: user.id }, owner),
    ),
  );
  expect(outcomes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect(
    await db.organizationMembership.count({ where: { orgId, role: "OWNER" } }),
  ).toBe(1);
  expect(
    await db.orgEvent.count({ where: { orgId, action: "transfer" } }),
  ).toBe(1);
});
