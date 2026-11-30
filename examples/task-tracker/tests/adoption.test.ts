import { test, expect, vi, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addTask, listTasks, setDone } from "../src/tasks";
import { changeWorkspace } from "../src/organizations/operations";

const mail = vi.hoisted(() => vi.fn());
vi.mock("wasp/server/email", () => ({ emailSender: { send: mail } }));
vi.mock("wasp/server", async () => {
  const { PrismaClient } = await import("@prisma/client");
  return {
    prisma: new PrismaClient(),
    HttpError: class extends Error {
      constructor(
        public statusCode: number,
        msg?: string,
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
const cli = resolve("node_modules/.bin/prisma");
const baseline = "20261101000000_personal_tasks";
const migration = "20261130040000_organizations";
test("adopt a populated personal tracker and collaborate across verified memberships", async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (!url.pathname.endsWith("_test"))
    throw Error("Use an empty disposable PostgreSQL database ending in _test");
  const count = await db.$queryRaw<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema=current_schema()`;
  expect(count[0].n, "Test database must be empty").toBe(0);
  const dir = mkdtempSync(join(tmpdir(), "fieldnotes-"));
  try {
    mkdirSync(join(dir, "migrations"));
    cpSync(".wasp/out/db/schema.prisma", join(dir, "schema.prisma"));
    cpSync(
      "migrations/migration_lock.toml",
      join(dir, "migrations/migration_lock.toml"),
    );
    cpSync("migrations/" + baseline, join(dir, "migrations", baseline), {
      recursive: true,
    });
    const deploy = () =>
      execFileSync(
        cli,
        ["migrate", "deploy", "--schema", join(dir, "schema.prisma")],
        { stdio: "pipe" },
      );
    deploy();
    const [alice, ben] = [1, 2].map(() => {
      const id = randomUUID();
      return {
        user: {
          id,
          identities: {
            email: { id: id + "@example.test", isEmailVerified: true },
          },
        },
      };
    });
    for (const { user } of [alice, ben]) {
      await db.$executeRaw`INSERT INTO "User"(id,email) VALUES (${user.id},${user.identities.email.id})`;
      await db.$executeRaw`INSERT INTO "Task"(id,title,done,"authorId") VALUES (${randomUUID()},'Legacy task',true,${
        user.id
      })`;
    }
    const original = await db.$queryRaw<
      { id: string; authorId: string; title: string; done: boolean }[]
    >`SELECT * FROM "Task" ORDER BY id`;
    const preview = execFileSync(process.execPath, ["scripts/preview.mjs"], {
      encoding: "utf8",
    });
    for (const { user } of [alice, ben])
      expect(preview).toContain("personal-" + user.id);
    const sql = readFileSync(
      "migrations/" + migration + "/migration.sql",
      "utf8",
    ).replace(/COMMIT;\s*$/, "SELECT 1/0; COMMIT;");
    expect(() =>
      execFileSync(
        cli,
        ["db", "execute", "--stdin", "--schema", join(dir, "schema.prisma")],
        { input: sql, stdio: "pipe" },
      ),
    ).toThrow();
    const rolledBack = await db.$queryRaw<
      { missing: boolean }[]
    >`SELECT to_regclass('"Organization"') IS NULL AS missing`;
    expect(rolledBack[0].missing).toBe(true);
    cpSync("migrations/" + migration, join(dir, "migrations", migration), {
      recursive: true,
    });
    deploy();
    deploy();
    expect(await db.organization.count()).toBe(2);
    expect(
      await db.organizationMembership.count({ where: { role: "OWNER" } }),
    ).toBe(2);
    const tasks = await db.task.findMany({ orderBy: { id: "asc" } });
    expect(tasks).toEqual(original.map((t) => ({ ...t, orgId: t.authorId })));
    const orgId = alice.user.id;
    expect(await listTasks({ orgId }, ben)).toEqual([]);
    const newTask = await addTask({ orgId, title: "Review inventory" }, alice);
    await changeWorkspace(
      {
        op: "invite",
        orgId,
        email: ben.user.identities.email.id,
        role: "MEMBER",
      },
      alice,
    );
    const token = /invite=([a-f0-9]{64})/.exec(mail.mock.lastCall![0].text)![1];
    await changeWorkspace({ op: "accept", token }, ben);
    expect(await listTasks({ orgId }, ben)).toHaveLength(2);
    await setDone({ orgId, id: newTask.id, done: true }, ben);
    expect(
      (await db.task.findUniqueOrThrow({ where: { id: newTask.id } })).done,
    ).toBe(true);
    await expect(
      setDone({ orgId: ben.user.id, id: newTask.id, done: false }, ben),
    ).rejects.toMatchObject({ statusCode: 404 });
    await changeWorkspace({ op: "remove", orgId, id: ben.user.id }, alice);
    await expect(
      setDone({ orgId, id: newTask.id, done: false }, ben),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(await listTasks({ orgId }, ben)).toEqual([]);
    expect(await listTasks({ orgId: ben.user.id }, ben)).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
